import crypto from "node:crypto";
import { getSettings, getLead, updateLead, addSend, sendsToday, getDb, updateAccount, getLeadReplyTarget, lastRealSend } from "../db/index.mjs";
import { listChats, followUser, openProfile, openProfileDm, sendChat, replyComment } from "../../lib/dy.mjs";
import { ensureHiddenDyBrowser, stopDyBrowser } from "../../lib/qr-login.mjs";
import { pickAccount, accountRuntime, xhsReplyComment, xhsFollowUser, dailyLimitOf, PLATFORM_ACTIONS, ACTION_NAMES, PLATFORM_NAMES } from "./accounts.mjs";
import { humanizeError } from "./error-text.mjs";

const PROFILE_LOAD_TRANSIENT_RE = /selector_changed|Expected one user profile header/i;

function isProfileLoadTransientError(error) {
  if (!error) return false;
  if (typeof error === "object" && error.code === "selector_changed") return true;
  const text = typeof error === "string" ? error : String(error.message || "");
  return PROFILE_LOAD_TRANSIENT_RE.test(text);
}

export function messageTextForAction(lead, action = "dm") {
  if (!lead) return "";
  if (action === "reply") return String(lead.replyDraft || lead.draft || "").trim();
  return String(lead.draft || "").trim();
}

const BROWSER_TRANSIENT_CODES = new Set(["browser_not_running", "browser_unavailable", "chrome_not_found", "busy", "timeout"]);
const BROWSER_LOST_CODES = new Set(["browser_not_running", "browser_unavailable"]);
const BROWSER_LOST_RE = /browser_not_running|browser_unavailable|no longer reachable|后台浏览器已断开|后台浏览器暂时连不上/i;
const DM_NOT_ALLOWED_RE =
  /无法发私信|无法发送私信|不能给.{0,8}发私信|隐私设置|仅互关|已关闭私信|暂不支持私信|未开放私信|对方设置了隐私|已将你拉黑|不接受私信|无法发送消息|未开放私信入口/;

export function isDmNotAllowedError(error) {
  if (!error) return false;
  if (typeof error === "object" && error.code === "DM_NOT_ALLOWED") return true;
  if (typeof error === "object" && ["verification_required", "login_required", ...BROWSER_TRANSIENT_CODES].includes(error.code)) {
    return false;
  }
  const text = typeof error === "string" ? error : String(error.message || "");
  if (BROWSER_LOST_RE.test(text)) return false;
  return DM_NOT_ALLOWED_RE.test(text);
}

const LOGIN_ERROR = /未登录|登录已失效|登录过期|重新扫码|login_required|not\s+logged\s+in|please\s+login|need\s+login/i;
const CIRCUIT_BREAKER_PATTERNS = [
  /验证码/i,
  /滑块/i,
  /captcha/i,
  /verification_required/i,
  /限流/i,
  /频繁/i,
  /风控/i,
  /封禁/i,
  /rate\s*limit/i,
  /429/,
  LOGIN_ERROR,
];

export function isDyBrowserLostError(error) {
  if (!error) return false;
  if (typeof error === "object" && BROWSER_LOST_CODES.has(error.code)) return true;
  const text = typeof error === "string" ? error : String(error.message || "");
  return BROWSER_LOST_RE.test(text);
}

export function isLoginExpiredError(errorOrMessage = "") {
  if (errorOrMessage && typeof errorOrMessage === "object") {
    if (errorOrMessage.code === "login_required") return true;
    if (BROWSER_TRANSIENT_CODES.has(errorOrMessage.code)) return false;
  }
  const text = typeof errorOrMessage === "string" ? errorOrMessage : String(errorOrMessage?.message || "");
  if (BROWSER_LOST_RE.test(text)) return false;
  return LOGIN_ERROR.test(text);
}

export function isCircuitBreakerError(errorOrMessage = "") {
  if (errorOrMessage && typeof errorOrMessage === "object") {
    if (BROWSER_TRANSIENT_CODES.has(errorOrMessage.code)) return false;
    if (["login_required", "verification_required"].includes(errorOrMessage.code)) return true;
  }
  const text = typeof errorOrMessage === "string" ? errorOrMessage : String(errorOrMessage?.message || "");
  if (BROWSER_LOST_RE.test(text)) return false;
  return CIRCUIT_BREAKER_PATTERNS.some((re) => re.test(text));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class SendCancelledError extends Error {
  constructor() {
    super("已手动取消发送");
    this.code = "CANCELLED";
  }
}

export function accountLabel(a) {
  if (!a) return "";
  return a.alias || a.nickname || (a.uid ? `ID …${a.uid.slice(-4)}` : `第 ${a.slot} 个号`);
}

/**
 * 人在回路安全触达队列引擎：演练模式、30-90s 随机间隔、按号按动作分开算日上限、
 * 用满自动换下一个已登录的号、限流自动熔断。
 * 动作：dm 私信（只有抖音）/ reply 在客户那条评论下回复（抖音、小红书）。
 */
export class SendQueueEngine {
  constructor(deps = {}) {
    this.queue = [];
    this.waiting = []; // 所有号额度都满了，等明天或登记新号
    this.history = [];
    this.running = false;
    this.paused = false;
    this.pauseReason = "";
    this.pausedAt = null;
    this.lastSendAt = 0;
    this.notice = null; // 最近一次自动换号的提示
    this.authAlert = null; // 掉登录 / 今日额度满额时的前端弹窗提醒
    this.waitWakers = new Map(); // item.id -> 立即唤醒取消等待的回调
    this.deps = {
      getSettings: deps.getSettings || getSettings,
      getLead: deps.getLead || getLead,
      updateLead: deps.updateLead || updateLead,
      addSend: deps.addSend || addSend,
      sendsToday: deps.sendsToday || sendsToday,
      pickAccount: deps.pickAccount || pickAccount,
      updateAccount: deps.updateAccount || updateAccount,
      getReplyTarget: deps.getReplyTarget || getLeadReplyTarget,
      lastRealSend: deps.lastRealSend || lastRealSend,
      runtime: deps.runtime || accountRuntime,
      ensureDyBrowser: deps.ensureDyBrowser || ensureHiddenDyBrowser,
      stopDyBrowser: deps.stopDyBrowser || stopDyBrowser,
      openProfile: deps.openProfile || openProfile,
      openProfileDm: deps.openProfileDm || openProfileDm,
      followUser: deps.followUser || followUser,
      listChats: deps.listChats || listChats,
      sendChat: deps.sendChat || sendChat,
      dyReply: deps.dyReply || replyComment,
      xhsFollow: deps.xhsFollow || xhsFollowUser,
      xhsReply: deps.xhsReply || xhsReplyComment,
      sleep: deps.sleep || sleep,
    };
  }

  getState() {
    return {
      queue: this.queue,
      waiting: this.waiting,
      recent: this.history,
      running: this.running,
      paused: this.paused,
      pauseReason: this.pauseReason,
      pausedAt: this.pausedAt,
      lastSendAt: this.lastSendAt,
      notice: this.notice,
      authAlert: this.authAlert,
    };
  }

  clearAlert() {
    this.authAlert = null;
  }

  enqueue({ leadId, nickname, dryRun, action = "dm", platform = "douyin" }) {
    if (!(PLATFORM_ACTIONS[platform] || []).includes(action)) {
      throw new Error(`${PLATFORM_NAMES[platform] || platform}不支持${ACTION_NAMES[action] || action}。`);
    }
    // 防竞态重复入队：同一位客户同一动作已在排队/等待中，直接复用不再叠加
    const dup =
      this.queue.find((q) => q.leadId === leadId && q.action === action && ["queued", "running"].includes(q.status)) ||
      this.waiting.find((q) => q.leadId === leadId && q.action === action);
    if (dup && Boolean(dup.dryRun) === Boolean(dryRun)) return dup;
    const item = {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      leadId,
      nickname,
      platform,
      action,
      dryRun: Boolean(dryRun),
      requestId: crypto.randomUUID(),
      status: "queued",
      phase: this.paused ? "等待解除熔断" : "排队",
      progress: 8,
      stepIndex: 0,
      waitEndsAt: null,
      waitTotalSec: 0,
      enqueuedAt: new Date().toISOString(),
      accountId: "",
      accountName: "",
      cancelRequested: false,
      error: null,
      code: null,
    };
    this.queue.push(item);
    if (!this.paused) this.process();
    return item;
  }

  checkCancelled(item) {
    if (item?.cancelRequested) throw new SendCancelledError();
  }

  /** 支持随时被 cancel() 瞬间唤醒的等待，取消后立即清掉计时器无泄漏 */
  waitInterruptible(item, ms) {
    if (item?.cancelRequested) return Promise.resolve();
    let timer = null;
    let settled = false;
    return new Promise((resolve) => {
      const done = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this.waitWakers.delete(item.id);
        resolve();
      };
      this.waitWakers.set(item.id, done);
      if (this.deps.sleep === sleep) {
        timer = setTimeout(done, ms);
      } else {
        Promise.resolve(this.deps.sleep(ms)).then(done, done);
      }
    });
  }

  /** 安全取消队列中或等待中的发送任务（按任务 id 或 leadId 匹配） */
  cancel(idOrLeadId) {
    const key = String(idOrLeadId || "").trim();
    if (!key) return { ok: false, message: "缺少任务编号" };
    const match = (x) => x.id === key || x.leadId === key;

    const wIdx = this.waiting.findIndex(match);
    if (wIdx >= 0) {
      const [item] = this.waiting.splice(wIdx, 1);
      item.cancelRequested = true;
      item.status = "cancelled";
      this.setProgress(item, "已取消，未发送", 0, 0);
      this.archive(item);
      return { ok: true, cancelled: true, immediate: true, item };
    }

    const qIdx = this.queue.findIndex(match);
    if (qIdx >= 0) {
      const item = this.queue[qIdx];
      item.cancelRequested = true;
      if (item.status === "queued") {
        this.queue.splice(qIdx, 1);
        item.status = "cancelled";
        this.setProgress(item, "已取消，未发送", 0, 0);
        this.archive(item);
        return { ok: true, cancelled: true, immediate: true, item };
      }
      // 正在执行中：若在随机等待阶段则瞬间唤醒中止，否则标记并在下个步骤边界安全停下
      const wake = this.waitWakers.get(item.id);
      if (wake) {
        item.phase = "已中止等待，正在安全取消…";
        wake();
      } else {
        item.phase = "正在安全取消（绝不发出消息）…";
      }
      return { ok: true, cancelling: true, immediate: Boolean(wake), item };
    }

    const hist = this.history.find(match);
    if (hist && hist.status === "done") {
      return { ok: false, alreadyDone: true, message: "消息刚刚已经发出，无法撤回" };
    }
    if (hist && hist.status === "cancelled") {
      return { ok: true, cancelled: true, immediate: true, item: hist };
    }
    return { ok: false, message: "队列里没有这条发送任务" };
  }

  removeFromQueue(item) {
    const idx = this.queue.indexOf(item);
    if (idx >= 0) this.queue.splice(idx, 1);
  }

  setProgress(item, phase, progress, stepIndex, extra = {}) {
    item.phase = phase;
    item.progress = progress;
    item.stepIndex = stepIndex;
    item.waitEndsAt = extra.waitEndsAt ?? null;
    item.waitTotalSec = extra.waitTotalSec ?? 0;
  }

  pause(reason = "已手动暂停队列") {
    this.paused = true;
    this.pauseReason = reason;
    this.pausedAt = new Date().toISOString();
    return this.getState();
  }

  resume() {
    this.paused = false;
    this.pauseReason = "";
    this.pausedAt = null;
    this.authAlert = null;
    this.retryWaiting();
    this.process();
    return this.getState();
  }

  /** 登记了新号或过了 0 点：把等额度的条目放回队列 */
  retryWaiting() {
    if (this.authAlert?.kind === "quota_full") this.authAlert = null;
    if (!this.waiting.length) return;
    for (const item of this.waiting) {
      item.status = "queued";
      item.phase = "排队";
      this.queue.push(item);
    }
    this.waiting = [];
    if (!this.paused) this.process();
  }

  /** 过了 0 点额度恢复时才放回（给 /api/state 轮询用，避免同一天反复排队） */
  retryWaitingIfNewDay() {
    const today = new Date().toLocaleDateString("sv-SE");
    if (this.waiting.some((i) => i.waitDay !== today)) this.retryWaiting();
  }

  archive(item) {
    this.history.unshift(item);
    if (this.history.length > 50) this.history.pop();
  }

  async process() {
    if (this.running || this.paused) return;
    this.running = true;
    try {
      while (this.queue.length && !this.paused) {
        const item = this.queue[0];
        if (item.status !== "queued") {
          this.queue.shift();
          continue;
        }
        item.status = "running";
        const lead = this.deps.getLead(item.leadId);
        if (!lead) {
          item.status = "error";
          item.error = "客户记录不存在";
          this.queue.shift();
          this.archive(item);
          continue;
        }
        const actionName = ACTION_NAMES[item.action];
        let account = null;
        try {
          if (item.dryRun) {
            this.dryRun(item, lead);
          } else {
            const pick = this.deps.pickAccount(item.platform, item.action);
            if (!pick.account) {
              item.status = "waiting";
              item.phase = pick.reason;
              item.waitDay = new Date().toLocaleDateString("sv-SE");
              this.queue.shift();
              this.waiting.push(item);
              if (pick.alert) {
                this.authAlert = {
                  id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                  ...pick.alert,
                  pending: this.waiting.length + this.queue.length,
                  at: new Date().toISOString(),
                };
              }
              continue;
            }
            account = pick.account;
            item.accountId = account.id;
            item.accountName = accountLabel(account);
            if (pick.switchedFrom) {
              this.notice = {
                at: new Date().toISOString(),
                platform: item.platform,
                text: `「${accountLabel(pick.switchedFrom)}」今天用不了了，已自动换成「${item.accountName}」接着发，不用你动手。`,
              };
              if (item.platform === "douyin") {
                this.deps.stopDyBrowser(this.deps.runtime("douyin", pick.switchedFrom.slot).home).catch(() => {});
              }
            }
            if (this.lastSendAt) {
              const settings = this.deps.getSettings();
              const min = Math.max(1, Number(settings.delayMin) || 30);
              const max = Math.max(min, Number(settings.delayMax) || 90);
              const wait = Math.round((min + Math.random() * (max - min)) * 1000);
              const waitSec = Math.max(1, Math.round(wait / 1000));
              this.setProgress(item, `拟人化随机等待 ${waitSec} 秒`, 18, 0, {
                waitEndsAt: Date.now() + wait,
                waitTotalSec: waitSec,
              });
              await this.waitInterruptible(item, wait);
              item.waitEndsAt = null;
              item.waitTotalSec = 0;
              this.checkCancelled(item);
            }
            this.checkCancelled(item);
            if (this.paused) {
              item.status = "queued";
              this.setProgress(item, "已暂停", 10, 0);
              break;
            }
            // 等待期结束后重读最新客户资料，感知改稿 / 改不联系
            const freshLead = this.deps.getLead(item.leadId);
            const sendText = messageTextForAction(freshLead, item.action);
            if (!freshLead || freshLead.status === "ignored" || !sendText) {
              item.status = "done";
              this.setProgress(
                item,
                !freshLead ? "客户已删除，已跳过" : freshLead.status === "ignored" ? "已标记不联系，已跳过" : "发送内容已清空，已跳过",
                100,
                4,
              );
              this.removeFromQueue(item);
              this.archive(item);
              continue;
            }
            const sendOutcome = await this.sendReal(item, freshLead, account);
            const result = typeof sendOutcome === "string" ? sendOutcome : sendOutcome.result;
            const actualAction = typeof sendOutcome === "object" && sendOutcome?.actualAction ? sendOutcome.actualAction : item.action;
            const actualActionName = ACTION_NAMES[actualAction] || actionName;
            const actualText = messageTextForAction(freshLead, actualAction);
            this.lastSendAt = Date.now();
            this.deps.addSend({
              id: `send_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              leadId: freshLead.id,
              platform: item.platform,
              accountAlias: account.id,
              action: actualAction,
              nickname: freshLead.nickname,
              at: new Date().toISOString(),
              mode: "real",
              text: actualText,
              result,
              error: typeof sendOutcome === "object" && sendOutcome?.note ? sendOutcome.note : "",
            });
            // 已回复 / 已成交的客户再发一条，状态保持不变，不降回「已联系」
            const keep = ["replied", "won"].includes(freshLead.status);
            this.deps.updateLead(freshLead.id, { sendStatus: "sent", sentAt: new Date().toISOString(), status: keep ? freshLead.status : "contacted" });
            item.status = "done";
            item.actualAction = actualAction;
            const donePhase =
              typeof sendOutcome === "object" && sendOutcome?.note
                ? sendOutcome.note
                : result === "uncertain"
                  ? `${actualActionName}已发出，平台还没确认送达`
                  : `${actualActionName}已发出`;
            this.setProgress(item, donePhase, 100, 4);
          }
          this.removeFromQueue(item);
          this.archive(item);
        } catch (error) {
          if (error?.code === "CANCELLED" || item.cancelRequested) {
            item.status = "cancelled";
            item.error = null;
            item.code = "CANCELLED";
            this.setProgress(item, "已安全取消，未发送", 0, 0);
            this.removeFromQueue(item);
            this.archive(item);
            continue;
          }
          const breaker = !item.dryRun && isCircuitBreakerError(error);
          const cleanError = humanizeError(error, { context: "server", fallback: error?.message || "发送失败，请重试" });
          const failText = messageTextForAction(lead, item.action);
          this.deps.addSend({
            id: `send_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            leadId: lead.id,
            platform: item.platform,
            accountAlias: account?.id || "default",
            action: item.action,
            nickname: lead.nickname,
            at: new Date().toISOString(),
            mode: item.dryRun ? "dry" : "real",
            text: failText,
            result: breaker ? "blocked" : "failed",
            error: cleanError,
          });
          this.deps.updateLead(lead.id, { sendStatus: `error:${item.action}:${cleanError}` });

          if (breaker) {
            // 触发熔断时把当前未发出的客户留在队头，重登/换号解除熔断后自动续发不丢单
            item.status = "queued";
            item.error = cleanError;
            item.code = error.code || null;
            this.setProgress(item, "已熔断暂停，重登或解除后自动续发", item.progress || 20, item.stepIndex || 0);
            const loginLost = isLoginExpiredError(error);
            if (account) {
              this.deps.updateAccount(
                account.id,
                loginLost
                  ? { loginStatus: "expired" }
                  : { limitedAt: new Date().toISOString(), limitedReason: cleanError.slice(0, 200) },
              );
            }
            this.paused = true;
            this.pauseReason = `触发自动熔断（${item.accountName || "当前号"}）：${cleanError}`;
            this.pausedAt = new Date().toISOString();
            if (loginLost) {
              const slot = account?.slot || 1;
              this.authAlert = {
                id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                kind: "expired",
                reasonCode: "ACCOUNT_EXPIRED",
                platform: item.platform,
                action: item.action,
                slot,
                accountId: account?.id || `${item.platform}:${slot}`,
                accountName: item.accountName || `${PLATFORM_NAMES[item.platform] || item.platform}第 ${slot} 个号`,
                pending: this.queue.length + this.waiting.length,
                message: cleanError,
                at: new Date().toISOString(),
              };
            }
            break;
          }
          item.status = "error";
          item.error = cleanError;
          item.code = error.code || null;
          item.waitEndsAt = null;
          item.waitTotalSec = 0;
          this.removeFromQueue(item);
          this.archive(item);
        }
      }
    } finally {
      this.running = false;
    }
  }

  dryRun(item, lead) {
    const text = messageTextForAction(lead, item.action);
    const plan =
      item.action === "dm"
        ? [
            `1. 打开 ${lead.profileUrl || "对方主页"}`,
            "2. 关注对方",
            `3. 找到和「${lead.nickname}」的私信会话（没有就先手动点一次私信）`,
            `4. 发送：${text}`,
          ]
        : item.platform === "xhs"
          ? [
              `1. 打开「${lead.nickname}」主页并关注对方`,
              `2. 打开来源笔记「${lead.videoTitle || lead.videoId}」`,
              `3. 找到「${lead.nickname}」的评论「${lead.comment}」并回复：${text}`,
            ]
          : [`1. 打开来源视频「${lead.videoTitle || lead.videoId}」`, `2. 找到「${lead.nickname}」的评论「${lead.comment}」`, `3. 回复：${text}`];
    this.deps.addSend({
      id: `send_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      leadId: lead.id,
      platform: item.platform,
      action: item.action,
      nickname: lead.nickname,
      at: new Date().toISOString(),
      mode: "dry",
      text,
      result: "planned",
    });
    this.deps.updateLead(lead.id, { sendStatus: "dry-run" });
    item.status = "done";
    this.setProgress(item, "演练完成，没有真的发", 100, 4);
    item.plan = plan;
  }

  /** 执行单个抖音步骤：若中途专用浏览器失联，自动重拉后台浏览器并重试 1 次 */
  async runDyStep(rt, fn) {
    try {
      return await fn();
    } catch (error) {
      if (!isDyBrowserLostError(error)) throw error;
      await this.deps.ensureDyBrowser(rt.home, { requireDy: true });
      return await fn();
    }
  }

  findChatForLead(chats, lead) {
    const secKey = lead.secUid ? `secuid:${lead.secUid}` : "";
    const nick = String(lead.nickname || "").trim();
    return (
      (secKey && chats.find((c) => c.id === secKey)) ||
      (nick && nick !== "匿名" && chats.find((c) => c.name && c.name === nick)) ||
      null
    );
  }

  /** 对方不接受私信时，自动兜底到原评论区回复（严守单号每日回评上限） */
  async fallbackReplyComment(item, lead, rt, reason, account) {
    const target = this.deps.getReplyTarget(lead.id) || {};
    if (!target.workId) {
      throw new Error(`${reason || "对方不接受私信"}，且这条客户没有来源视频可以自动回复评论。`);
    }
    const alreadyReplied = this.deps.lastRealSend?.(lead.id, "reply");
    if (alreadyReplied) {
      throw new Error(`${reason || "对方不接受私信"}，且之前已经在评论区回复过这位客户了。`);
    }
    if (account) {
      const limit = dailyLimitOf(this.deps.getSettings());
      const usedReply = this.deps.sendsToday?.(account.id, "reply") || 0;
      if (usedReply >= limit) {
        throw new Error(`${reason || "对方不接受私信"}，且当前号今天的评论回复额度已满（${usedReply}/${limit}），为防风控已停止兜底。`);
      }
    }
    this.checkCancelled(item);
    this.setProgress(item, "对方不接私信，自动改回评论", 80, 2);
    const replyText = messageTextForAction(lead, "reply");
    this.checkCancelled(item);
    const data = await this.runDyStep(rt, () =>
      this.deps.dyReply(
        target.workId,
        { platformCommentId: target.commentId, author: target.author, text: target.text },
        replyText,
        crypto.randomUUID(),
        rt.stateDir,
      ),
    );
    const result = /uncertain/i.test(JSON.stringify(data || {})) ? "uncertain" : "sent";
    return {
      result,
      actualAction: "reply",
      note: result === "uncertain" ? "对方不接私信，已自动改为评论区回复（待平台确认）" : "对方不接私信，已自动改为评论区回复",
    };
  }

  /** 真发一条，返回 send_logs.result（字符串）或 { result, actualAction, note } */
  async sendReal(item, lead, account) {
    this.checkCancelled(item);
    const rt = this.deps.runtime(item.platform, account.slot);
    if (item.platform === "xhs") {
      const target = this.deps.getReplyTarget(lead.id) || {};
      const followTarget = { authorUid: target.authorUid || lead.secUid || "", profileUrl: lead.profileUrl || "" };
      let followNote = "";
      if (followTarget.authorUid || followTarget.profileUrl) {
        this.setProgress(item, "关注对方", 46, 1);
        try {
          const f = await this.deps.xhsFollow(account, followTarget);
          if (f?.ok) {
            this.deps.updateLead(lead.id, { followStatus: "followed" });
            followNote = f.already ? "已关注对方，" : "已关注对方并";
          }
        } catch (error) {
          if (isCircuitBreakerError(error)) {
            this.deps.updateLead(lead.id, { followStatus: `failed: ${error.message}` });
            throw error;
          }
          this.deps.updateLead(lead.id, { followStatus: `failed: ${error.message}` });
          followNote = "关注未成功，仍已完成";
        }
      }
      this.checkCancelled(item);
      this.setProgress(item, "正在发出公开回复…", 84, 3);
      await this.deps.xhsReply(account, target, messageTextForAction(lead, "reply"));
      return {
        result: "sent",
        actualAction: "reply",
        note: followNote ? `${followNote}回复评论` : "回复评论已发出",
      };
    }
    this.setProgress(item, "准备抖音号", 36, 1);
    await this.deps.ensureDyBrowser(rt.home, { requireDy: true });
    this.checkCancelled(item);
    if (item.action === "reply") {
      const target = this.deps.getReplyTarget(lead.id) || {};
      if (!target.workId) throw new Error("这位客户的来源视频没存下来，没法回复。");
      this.setProgress(item, "正在跳回原视频并定位评论…", 68, 2);
      const replyText = messageTextForAction(lead, "reply");
      this.checkCancelled(item);
      const data = await this.runDyStep(rt, () =>
        this.deps.dyReply(
          target.workId,
          { platformCommentId: target.commentId, author: target.author, text: target.text },
          replyText,
          item.requestId,
          rt.stateDir,
        ),
      );
      this.setProgress(item, "正在确认回复发出…", 92, 3);
      return /uncertain/i.test(JSON.stringify(data || {})) ? "uncertain" : "sent";
    }
    if (!lead.secUid) throw new Error("这条客户记录没有用户 ID，没法关注和私信。");
    if (lead.followStatus === "followed") {
      this.setProgress(item, "已关注过对方，跳过关注", 50, 1);
    } else {
      this.setProgress(item, "正在打开主页并关注对方", 48, 1);
      const runFollow = async () => {
        this.checkCancelled(item);
        await this.runDyStep(rt, () => this.deps.openProfile(lead.secUid, rt.stateDir));
        this.checkCancelled(item);
        await this.runDyStep(rt, () => this.deps.followUser(lead.secUid, rt.stateDir));
      };
      try {
        try {
          await runFollow();
        } catch (firstErr) {
          if (firstErr?.code === "CANCELLED" || item.cancelRequested) throw firstErr;
          if (!isProfileLoadTransientError(firstErr)) throw firstErr;
          this.setProgress(item, "对方主页加载较慢，自动重试一次…", 52, 1);
          await this.waitInterruptible(item, 2000);
          this.checkCancelled(item);
          await runFollow();
        }
        this.deps.updateLead(lead.id, { followStatus: "followed" });
      } catch (error) {
        if (error?.code === "CANCELLED" || item.cancelRequested) throw error;
        this.deps.updateLead(lead.id, { followStatus: `failed: ${error.message}` });
        const cleanReason = humanizeError(error, { context: "server", fallback: error.message });
        const wrapped = new Error(`关注失败：${cleanReason}`);
        wrapped.code = error.code || null;
        throw wrapped;
      }
    }
    this.checkCancelled(item);
    this.setProgress(item, "正在查找私信会话", 66, 2);
    let chats = await this.runDyStep(rt, () => this.deps.listChats(rt.stateDir));
    this.checkCancelled(item);
    let chat = this.findChatForLead(chats, lead);
    if (!chat) {
      this.setProgress(item, "正在主页点私信建立会话", 74, 2);
      try {
        await this.runDyStep(rt, () => this.deps.openProfileDm(lead.secUid, rt.home));
      } catch (error) {
        if (error?.code === "CANCELLED" || item.cancelRequested) throw error;
        if (isDmNotAllowedError(error)) {
          return this.fallbackReplyComment(item, lead, rt, error.message, account);
        }
        throw error;
      }
      this.checkCancelled(item);
      this.setProgress(item, "正在核验新建私信会话", 82, 2);
      chats = await this.runDyStep(rt, () => this.deps.listChats(rt.stateDir));
      this.checkCancelled(item);
      chat = this.findChatForLead(chats, lead);
      if (!chat) {
        // 新建会话同步到列表偶发有延迟，等 1.5 秒复查一次再决定是否兜底回评论
        await this.waitInterruptible(item, 1500);
        this.checkCancelled(item);
        chats = await this.runDyStep(rt, () => this.deps.listChats(rt.stateDir));
        this.checkCancelled(item);
        chat = this.findChatForLead(chats, lead);
      }
      if (!chat) {
        return this.fallbackReplyComment(item, lead, rt, "对方暂无法建立私信会话", account);
      }
    }
    this.checkCancelled(item);
    this.setProgress(item, "正在发送私信内容…", 90, 3);
    try {
      await this.runDyStep(rt, () => this.deps.sendChat(chat.id, messageTextForAction(lead, "dm"), item.requestId, rt.stateDir));
      return "sent";
    } catch (error) {
      if (isDmNotAllowedError(error)) {
        return this.fallbackReplyComment(item, lead, rt, error.message, account);
      }
      throw error;
    }
  }
}

function csvCell(value) {
  let text = String(value ?? "").replace(/\r?\n/g, " ");
  // 防 Excel / 表格公式注入
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildSendReportCsv() {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM send_logs ORDER BY created_at DESC LIMIT 1000").all();
  const headers = ["时间", "平台", "账号", "动作", "模式", "客户昵称", "结果", "错误/熔断说明", "发送内容"];
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.created_at,
        r.platform,
        r.account_alias,
        r.action === "reply" ? "回复评论" : "私信",
        r.mode === "dry" ? "演练" : "真实发送",
        r.nickname,
        r.result,
        r.error_message || "",
        r.message_text,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}
