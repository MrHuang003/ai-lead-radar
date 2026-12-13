/**
 * 发信账号（多账号轮流发）。
 * - 每个平台最多 10 个位置，位置顺序就是轮换顺序。
 * - 第 1 个位置沿用原来的登录（抖音 ~/.dy、小红书程序目录的 cookies.json），搜作品、采评论也用它。
 * - 第 2 个位置起，每个号单独一份登录：抖音 data/accounts/douyin/slot-N，小红书 data/accounts/xhs/slot-N/cookies.json + 单独端口。
 * - 每个号每天私信、回复评论各自单独算额度（默认各 20 条）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getSettings,
  setSettings,
  listAccounts,
  getAccount,
  upsertAccount,
  updateAccount,
  deleteAccount,
  sendsToday,
} from "../db/index.mjs";
import { dyStatus } from "../../lib/dy.mjs";
import { stopProcessOnPort } from "../../lib/exec-safe.mjs";
import {
  DY_HOME,
  dyQrState,
  xhsQrState,
  ensureXhsService,
  ensureHiddenDyBrowser,
  dyLoginByCookie,
  xhsCall,
  stopDyBrowser,
  startXhsBrowserLogin,
  xhsBrowserLoginState,
  clearXhsBrowserLogin,
  xhsDefaultCookiesPath,
  xhsFollowUserBrowser,
} from "../../lib/qr-login.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ACCOUNTS_DIR = path.resolve(rootDir, process.env.RADAR_ACCOUNTS_DIR || path.join("data", "accounts"));
const XHS_PORT_BASE = 18160; // 第 N 个小红书号用 18160+N，避开默认的 18060

export const PLATFORMS = ["douyin", "xhs"];
export const PLATFORM_NAMES = { douyin: "抖音", xhs: "小红书" };
export const ACTION_NAMES = { dm: "私信", reply: "回复评论" };
/** 小红书工具没有私信，只能回复评论 */
export const PLATFORM_ACTIONS = { douyin: ["dm", "reply"], xhs: ["reply"] };
export const MAX_SLOTS = 10;

export function clampSlots(n) {
  return Math.max(1, Math.min(MAX_SLOTS, Math.round(Number(n)) || 1));
}

/** 这个位置的号用哪份登录 */
export function accountRuntime(platform, slot, settings = getSettings()) {
  const n = Number(slot);
  if (platform === "douyin") {
    if (n === 1) return { stateDir: "", home: DY_HOME };
    const dir = path.join(ACCOUNTS_DIR, "douyin", `slot-${n}`);
    return { stateDir: dir, home: dir };
  }
  if (n === 1) {
    return { endpoint: String(settings.xhsMcpUrl || "http://127.0.0.1:18060/mcp").trim(), cookiesPath: "" };
  }
  return {
    endpoint: `http://127.0.0.1:${XHS_PORT_BASE + n}/mcp`,
    cookiesPath: path.join(ACCOUNTS_DIR, "xhs", `slot-${n}`, "cookies.json"),
  };
}

/** 扫码登记：返回二维码或已登录；已登录就写进账号表 */
export async function loginQr(platform, slot, { refresh = false } = {}) {
  const settings = getSettings();
  const n = clampSlots(slot);
  const rt = accountRuntime(platform, n, settings);
  if (platform === "douyin") {
    if (rt.home !== DY_HOME) fs.mkdirSync(rt.home, { recursive: true });
    const state = await dyQrState({ refresh, home: rt.home });
    if (!state.loggedIn) return state;
    const st = await dyStatus(rt.stateDir);
    const account = upsertAccount({ platform, slot: n, uid: st.userId || "", loginStatus: "ok" });
    return { loggedIn: true, account };
  }
  // 用浏览器登录成功的：消费一次后立刻清掉缓存，避免以后 Cookie 过期再扫码时被旧成功态死锁
  const viaBrowser = xhsBrowserLoginState(xhsCookiesFile(n));
  if (viaBrowser && viaBrowser.state === "ok" && !viaBrowser.registered && !refresh) {
    viaBrowser.registered = true;
    await restartXhsService(rt);
    clearXhsBrowserLogin(xhsCookiesFile(n));
    const account = upsertAccount({ platform, slot: n, loginStatus: "ok" });
    return { loggedIn: true, account };
  }
  const state = await xhsQrState(settings, { refresh, endpoint: rt.endpoint, cookiesPath: rt.cookiesPath });
  if (!state.loggedIn) return state;
  const account = upsertAccount({ platform, slot: n, nickname: state.nickname || "", loginStatus: "ok" });
  return { loggedIn: true, account };
}

function xhsCookiesFile(slot) {
  return slot === 1 ? xhsDefaultCookiesPath(getSettings()) : accountRuntime("xhs", slot).cookiesPath;
}

/** 工具启动时才读登录文件：换了文件要重启这个号的小红书服务（跨平台 Windows/macOS/Linux） */
async function restartXhsService(rt) {
  try {
    const port = new URL(rt.endpoint).port || "18060";
    stopProcessOnPort(port);
  } catch {
    /* 没在跑 */
  }
  await ensureXhsService(getSettings(), rt);
}

/** 小红书被拦（安全验证）：打开真浏览器让人自己过验证、扫码登录，成功后存成这个号的登录文件 */
export async function startXhsLoginBrowser(slot) {
  const n = clampSlots(slot);
  const profile = path.join(ACCOUNTS_DIR, "xhs", `slot-${n}`, "browser");
  const run = await startXhsBrowserLogin({ profile, cookiesPath: xhsCookiesFile(n) });
  return { state: run.state, message: run.message };
}

export async function xhsLoginBrowserStatus(slot) {
  const n = clampSlots(slot);
  const run = xhsBrowserLoginState(xhsCookiesFile(n));
  if (!run) return { state: "none" };
  if (run.state === "ok" && !run.registered) {
    run.registered = true;
    await restartXhsService(accountRuntime("xhs", n));
    upsertAccount({ platform: "xhs", slot: n, loginStatus: "ok" });
    clearXhsBrowserLogin(xhsCookiesFile(n));
  }
  return { state: run.state, message: run.message };
}

/** 现在去平台查一次这个号还登没登着，结果写回账号表 */
export async function checkAccountLogin(id) {
  const account = getAccount(id);
  if (!account) throw new Error("这个号没登记");
  const rt = accountRuntime(account.platform, account.slot);
  let ok = false;
  if (account.platform === "douyin") {
    // 优先按后台浏览器登录 Cookie 判断（不受滑块/验证码页干扰），避免把好号误判成 expired
    let byCookie = await dyLoginByCookie(rt.home).catch(() => null);
    if (!byCookie) {
      await ensureHiddenDyBrowser(rt.home).catch(() => {});
      byCookie = await dyLoginByCookie(rt.home).catch(() => null);
    }
    if (byCookie) {
      ok = Boolean(byCookie.authenticated);
    } else {
      const st = await dyStatus(rt.stateDir);
      if (!st.ok && ["browser_not_running", "browser_unavailable", "busy", "timeout"].includes(st.code)) {
        throw new Error(st.error || "抖音后台浏览器暂时连不上，未修改账号状态，请稍后重试。");
      }
      ok = Boolean(st.ok && st.authenticated);
    }
  } else {
    const endpoint = await ensureXhsService(getSettings(), rt);
    const text = (await xhsCall(endpoint, "check_login_status", {}, 30_000)).map((c) => c.text || "").join("\n");
    ok = /已登录/.test(text) && !/未登录/.test(text);
  }
  return updateAccount(id, { loginStatus: ok ? "ok" : "expired" });
}

/** 解除登记：第 2 个号起连本地登录文件一起删；第 1 个号的登录还要给搜作品用，只解除登记 */
export async function removeAccount(id) {
  const account = getAccount(id);
  if (!account) return;
  deleteAccount(id);
  if (account.slot === 1) return;
  const rt = accountRuntime(account.platform, account.slot);
  if (account.platform === "douyin") {
    await stopDyBrowser(rt.home);
    fs.rmSync(rt.home, { recursive: true, force: true });
  } else {
    try {
      const port = new URL(rt.endpoint).port;
      if (port) stopProcessOnPort(port);
    } catch {
      /* ignore */
    }
    fs.rmSync(path.dirname(rt.cookiesPath), { recursive: true, force: true });
  }
}

export function setAccountSlots(platform, count) {
  const settings = getSettings();
  const slots = { ...(settings.accountSlots || {}), [platform]: clampSlots(count) };
  return setSettings({ accountSlots: slots }).accountSlots;
}

export function dailyLimitOf(settings = getSettings()) {
  return Math.max(1, Number(settings.dailyLimit) || 20);
}

function usage(account) {
  return { dm: sendsToday(account.id, "dm"), reply: sendsToday(account.id, "reply") };
}

function usableFor(account, action, limit) {
  return account.loginStatus === "ok" && !account.limitedToday && sendsToday(account.id, action) < limit;
}

/** 找当前平台下一个可扫码的新位置（1..MAX_SLOTS）；全部 10 个位置都登着且有效时返回 0 */
export function findNextScanSlot(platform) {
  const existing = new Map(listAccounts(platform).map((a) => [a.slot, a]));
  for (let s = 1; s <= MAX_SLOTS; s++) {
    const a = existing.get(s);
    if (!a || a.loginStatus !== "ok") return s;
  }
  return 0;
}

/**
 * 轮换：当前号还能发就用当前号；用满、被限流或登录过期就按位置顺序换下一个能用的号。
 * 返回 { account, switchedFrom } 或 { account: null, reason, alert }。
 */
export function pickAccount(platform, action) {
  const settings = getSettings();
  const limit = dailyLimitOf(settings);
  const slots = clampSlots(settings.accountSlots?.[platform] || 1);
  const accounts = listAccounts(platform).filter((a) => a.slot <= slots);
  if (!accounts.length) {
    const reason = `${PLATFORM_NAMES[platform]}还没登记发信号，先去「设置 → 平台接入」扫码。`;
    return {
      account: null,
      reason,
      alert: {
        kind: "quota_full",
        reasonCode: "NO_ACCOUNT",
        platform,
        action,
        nextSlot: 1,
        limit,
        maxSlots: MAX_SLOTS,
        message: reason,
      },
    };
  }
  const currentId = settings.currentAccount?.[platform] || "";
  const current = accounts.find((a) => a.id === currentId);
  if (current && usableFor(current, action, limit)) return { account: current, switchedFrom: null };
  const startIdx = current ? accounts.indexOf(current) : -1;
  for (let k = 1; k <= accounts.length; k++) {
    const a = accounts[(startIdx + k + accounts.length) % accounts.length];
    if (usableFor(a, action, limit)) {
      setSettings({ currentAccount: { ...(settings.currentAccount || {}), [platform]: a.id } });
      return { account: a, switchedFrom: current || null };
    }
  }
  const expired = accounts.find((a) => a.loginStatus !== "ok");
  if (expired && accounts.every((a) => a.loginStatus !== "ok")) {
    const accountName = expired.alias || expired.nickname || `${PLATFORM_NAMES[platform]}第 ${expired.slot} 个号`;
    const reason = `${accountName}登录已失效，请重新扫码。`;
    return {
      account: null,
      reason,
      alert: {
        kind: "expired",
        reasonCode: "ACCOUNT_EXPIRED",
        platform,
        action,
        slot: expired.slot,
        accountId: expired.id,
        accountName,
        limit,
        message: reason,
      },
    };
  }
  const nextSlot = findNextScanSlot(platform);
  const reason = `${PLATFORM_NAMES[platform]}所有已登录的号今天的${ACTION_NAMES[action]}额度都用完了（每号 ${limit} 条），明天 0 点自动恢复，或者去登记更多号。`;
  return {
    account: null,
    reason,
    alert: {
      kind: "quota_full",
      reasonCode: "QUOTA_FULL",
      platform,
      action,
      nextSlot,
      limit,
      maxSlots: MAX_SLOTS,
      message: reason,
    },
  };
}

/** 看板数据：每个平台每个位置的号、今日用量、状态 */
export function accountsOverview() {
  const settings = getSettings();
  const limit = dailyLimitOf(settings);
  const all = listAccounts();
  const out = {};
  for (const platform of PLATFORMS) {
    const slots = clampSlots(settings.accountSlots?.[platform] || 1);
    const currentId = settings.currentAccount?.[platform] || "";
    const accounts = all
      .filter((a) => a.platform === platform && a.slot <= slots)
      .map((a) => ({ ...a, used: usage(a), current: a.id === currentId }));
    // 没设过当前号时，第一个能用的号就是当前号
    if (!accounts.some((a) => a.current)) {
      const first = accounts.find((a) => a.loginStatus === "ok" && !a.limitedToday);
      if (first) first.current = true;
    }
    out[platform] = { slots, actions: PLATFORM_ACTIONS[platform], accounts };
  }
  return { limit, platforms: out };
}

/** 小红书：网页自动点关注（复用该号的 cookies.json） */
export async function xhsFollowUser(account, target = {}) {
  const userId = String(target.authorUid || "").trim();
  const profileUrl = String(target.profileUrl || "").trim();
  if (!userId && !profileUrl) return { ok: false, skipped: true, reason: "缺少用户 ID" };
  return xhsFollowUserBrowser({
    userId,
    profileUrl,
    cookiesPath: xhsCookiesFile(account.slot),
  });
}

/** 小红书：在客户那条评论下回复 */
export async function xhsReplyComment(account, target, text) {
  if (!target.workId) throw new Error("这位客户的来源笔记没存下来，没法回复。");
  if (!target.xsecToken) throw new Error("这篇笔记没存访问令牌（xsec_token），重新搜一次这篇笔记再回复。");
  if (!target.commentId) throw new Error("这位客户的评论 ID 没存下来，没法定位到那条评论。");
  const endpoint = await ensureXhsService(getSettings(), accountRuntime("xhs", account.slot));
  const content = await xhsCall(
    endpoint,
    "reply_comment_in_feed",
    { feed_id: target.workId, xsec_token: target.xsecToken, comment_id: target.commentId, user_id: target.authorUid, content: text },
    120_000,
  );
  const msg = content.map((c) => c.text || "").join("\n");
  if (/失败|错误|error|未登录/i.test(msg) && !/成功/.test(msg)) throw new Error(msg.slice(0, 120) || "小红书回复失败");
  return msg;
}
