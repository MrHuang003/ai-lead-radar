import crypto from "node:crypto";
import { getSettings, getLead, updateLead, addSend, sendsToday, getDb } from "../db/index.mjs";
import { listChats, followUser, openProfile, sendChat } from "../../lib/dy.mjs";

const CIRCUIT_BREAKER_PATTERNS = [
  /验证码/i,
  /滑块/i,
  /captcha/i,
  /限流/i,
  /频繁/i,
  /风控/i,
  /封禁/i,
  /rate\s*limit/i,
  /429/,
  /未登录/i,
  /login/i,
  /到上限/,
];

export function isCircuitBreakerError(message = "") {
  const text = String(message || "");
  return CIRCUIT_BREAKER_PATTERNS.some((re) => re.test(text));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 人在回路安全触达队列引擎（支持演练模式、30-90s 随机间隔、日上限与限流自动熔断）。
 */
export class SendQueueEngine {
  constructor(deps = {}) {
    this.queue = [];
    this.history = [];
    this.running = false;
    this.paused = false;
    this.pauseReason = "";
    this.pausedAt = null;
    this.lastSendAt = 0;
    this.deps = {
      getSettings: deps.getSettings || getSettings,
      getLead: deps.getLead || getLead,
      updateLead: deps.updateLead || updateLead,
      addSend: deps.addSend || addSend,
      sendsToday: deps.sendsToday || sendsToday,
      openProfile: deps.openProfile || openProfile,
      followUser: deps.followUser || followUser,
      listChats: deps.listChats || listChats,
      sendChat: deps.sendChat || sendChat,
      sleep: deps.sleep || sleep,
    };
  }

  getState() {
    return {
      queue: this.queue,
      recent: this.history,
      running: this.running,
      paused: this.paused,
      pauseReason: this.pauseReason,
      pausedAt: this.pausedAt,
      lastSendAt: this.lastSendAt,
    };
  }

  enqueue({ leadId, nickname, dryRun }) {
    const item = {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      leadId,
      nickname,
      dryRun: Boolean(dryRun),
      requestId: crypto.randomUUID(),
      status: "queued",
      phase: this.paused ? "等待解除熔断" : "排队",
      enqueuedAt: new Date().toISOString(),
      error: null,
      code: null,
    };
    this.queue.push(item);
    if (!this.paused) this.process();
    return item;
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
    this.process();
    return this.getState();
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

        const settings = this.deps.getSettings();
        try {
          if (!item.dryRun) {
            const sent = this.deps.sendsToday();
            if (sent >= settings.dailyLimit) {
              throw new Error(`今天已经发了 ${sent} 条，到上限 ${settings.dailyLimit} 条了。`);
            }
            if (this.lastSendAt) {
              const min = Math.max(1, Number(settings.delayMin) || 30);
              const max = Math.max(min, Number(settings.delayMax) || 90);
              const wait = Math.round((min + Math.random() * (max - min)) * 1000);
              item.phase = `拟人化等待 ${Math.round(wait / 1000)} 秒`;
              await this.deps.sleep(wait);
            }
            if (this.paused) {
              item.status = "queued";
              item.phase = "已暂停";
              break;
            }
            item.phase = "关注对方";
            if (!lead.secUid) throw new Error("这条客户记录没有用户 ID，没法关注和私信。");
            try {
              await this.deps.openProfile(lead.secUid);
              await this.deps.followUser(lead.secUid);
              this.deps.updateLead(lead.id, { followStatus: "followed" });
            } catch (error) {
              this.deps.updateLead(lead.id, { followStatus: `failed: ${error.message}` });
              throw new Error(`关注失败：${error.message}`);
            }

            item.phase = "找会话";
            const chats = await this.deps.listChats();
            const chat =
              chats.find((c) => c.name && lead.nickname && c.name === lead.nickname) ||
              chats.find((c) => c.name && lead.nickname && c.name.includes(lead.nickname)) ||
              null;
            if (!chat) {
              const error = new Error("对方还没和你建立私信会话。请点「打开主页」手动点一下私信，再回来重试。");
              error.code = "NEED_CHAT";
              throw error;
            }

            item.phase = "发私信";
            await this.deps.sendChat(chat.id, lead.draft, item.requestId);
            this.lastSendAt = Date.now();
            this.deps.addSend({
              id: `send_${Date.now()}`,
              leadId: lead.id,
              platform: lead.platform || "douyin",
              nickname: lead.nickname,
              at: new Date().toISOString(),
              mode: "real",
              text: lead.draft,
              result: "sent",
            });
            this.deps.updateLead(lead.id, { sendStatus: "sent", sentAt: new Date().toISOString(), status: "contacted" });
            item.status = "done";
            item.phase = "已发送";
          } else {
            item.phase = "演练";
            const plan = [
              `1. 打开 ${lead.profileUrl || "对方主页"}`,
              `2. 关注对方`,
              `3. 找到和「${lead.nickname}」的私信会话（没有就先手动点一次私信）`,
              `4. 发送：${lead.draft}`,
            ];
            this.deps.addSend({
              id: `send_${Date.now()}`,
              leadId: lead.id,
              platform: lead.platform || "douyin",
              nickname: lead.nickname,
              at: new Date().toISOString(),
              mode: "dry",
              text: lead.draft,
              result: "planned",
            });
            this.deps.updateLead(lead.id, { sendStatus: "dry-run" });
            item.status = "done";
            item.phase = "演练完成，没有真的发";
            item.plan = plan;
          }
          this.queue.shift();
          this.archive(item);
        } catch (error) {
          item.status = "error";
          item.error = error.message;
          item.code = error.code || null;
          this.deps.addSend({
            id: `send_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            leadId: lead.id,
            platform: lead.platform || "douyin",
            nickname: lead.nickname,
            at: new Date().toISOString(),
            mode: item.dryRun ? "dry" : "real",
            text: lead.draft,
            result: isCircuitBreakerError(error.message) ? "blocked" : "failed",
            error: error.message,
          });
          this.deps.updateLead(lead.id, { sendStatus: `error: ${error.message}` });
          this.queue.shift();
          this.archive(item);

          if (!item.dryRun && isCircuitBreakerError(error.message)) {
            this.paused = true;
            this.pauseReason = `触发自动熔断：${error.message}`;
            this.pausedAt = new Date().toISOString();
            break;
          }
        }
      }
    } finally {
      this.running = false;
    }
  }
}

function csvCell(value) {
  const text = String(value ?? "").replace(/\r?\n/g, " ");
  if (/[",]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildSendReportCsv() {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM send_logs ORDER BY created_at DESC LIMIT 1000").all();
  const headers = ["时间", "平台", "账号", "模式", "客户昵称", "结果", "错误/熔断说明", "私信内容"];
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.created_at,
        r.platform,
        r.account_alias,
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
