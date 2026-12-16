import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSafe, killProcessTree } from "./exec-safe.mjs";

const DEFAULT_TIMEOUT = 180_000;

function decode(chunk) {
  return chunk.toString("utf8");
}

let chain = Promise.resolve();

function serialize(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

export function runDy(args, options = {}) {
  return serialize(() => runDyRaw(args, options));
}

const DY_ERROR_MESSAGES = {
  browser_not_running: "抖音后台浏览器已断开（browser_not_running），请稍后重试。",
  browser_unavailable: "抖音后台浏览器暂时连不上（browser_unavailable），请稍后重试。",
  chrome_not_found: "本机没找到 Chrome 或微软 Edge 浏览器（chrome_not_found），请先安装 Chrome 或 Edge。",
  login_required: "抖音号未登录或登录已失效（login_required），请重新扫码。",
  verification_required: "抖音弹出安全验证（verification_required），请点顶栏抖音状态过一下滑块。",
  busy: "抖音后台浏览器正忙（busy），请稍后再试。",
  timeout: "抖音页面响应超时（timeout），请稍后再试。",
  identity_mismatch: "抖音页面还没切到目标视频（identity_mismatch），请重试。",
  selector_changed: "抖音主页加载偏慢，未识别到页面元素，请重试。",
  draft_conflict: "抖音输入框残留草稿或文本校验不一致（draft_conflict），已拦截防错发，请重试。",
};

function parseDyJson(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    /* 逐行尝试，再兜底首尾括号 */
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).reverse();
  for (const line of lines) {
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    try {
      return JSON.parse(line);
    } catch {
      /* 继续试上一行 */
    }
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function buildDyError(errObj, fallback, stdout = "", stderr = "") {
  const code = errObj?.code || null;
  const reason =
    (code && DY_ERROR_MESSAGES[code]) ||
    errObj?.message ||
    code ||
    fallback;
  const error = new Error(reason);
  error.code = code;
  error.details = errObj || null;
  error.retryable = Boolean(errObj?.retryable);
  error.stdout = stdout;
  error.stderr = stderr;
  return error;
}

function runDyRaw(args, options = {}) {
  const timeout = options.timeout || DEFAULT_TIMEOUT;
  return new Promise((resolve, reject) => {
    // stateDir：指定哪个号的登录目录（多账号）；空 = 默认 ~/.dy
    const env = options.stateDir ? { ...process.env, DY_STATE_DIR: options.stateDir } : process.env;
    const child = spawnSafe("dy", args, { env });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(child.pid);
      reject(new Error(`dy 超过 ${Math.round(timeout / 1000)} 秒没返回，已停掉。`));
    }, timeout);

    child.stdout.on("data", (d) => (stdout += decode(d)));
    child.stderr.on("data", (d) => (stderr += decode(d)));
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`启动 dy 失败：${error.message}`));
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // dy 正常结果写 stdout，错误 JSON 写 stderr，两边都解析
      const json = parseDyJson(stdout) || parseDyJson(stderr);
      if (code !== 0) {
        const fallback =
          stderr.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(" ") ||
          `dy 退出码 ${code}`;
        reject(buildDyError(json?.error, fallback, stdout, stderr));
        return;
      }
      if (!json) {
        reject(new Error(stderr.trim() || "dy 返回的内容不是 JSON。"));
        return;
      }
      if (json.ok === false) {
        reject(buildDyError(json.error, "dy 执行失败", stdout, stderr));
        return;
      }
      resolve(json.data);
    });
  });
}

export async function dyStatus(stateDir = "") {
  try {
    const data = await runDy(["auth", "status"], { timeout: 60_000, stateDir });
    return {
      ok: true,
      authenticated: Boolean(data?.authenticated),
      loginRequired: Boolean(data?.login_required),
      verificationRequired: Boolean(data?.verification_required),
      userId: data?.user_id || null,
    };
  } catch (error) {
    return { ok: false, authenticated: false, code: error.code || null, error: error.message };
  }
}

export function startLogin() {
  const child = spawn("dy", ["auth", "login"], {
    shell: true,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return true;
}

export async function searchVideos(keyword, limit) {
  const data = await runDy(["search", keyword, "--limit", String(limit)], { timeout: 240_000 });
  return (data?.items || [])
    .map((row) => ({
      id: String(row.id),
      url: row.url || `https://www.douyin.com/video/${row.id}`,
      title: String(row.title || "")
        .replace(/^\d{2}:\d{2}\d*/, "")
        .replace(/\s+/g, " ")
        .trim(),
    }))
    .filter((row) => row.id && !/^(图文|相关搜索)/.test(row.title));
}

export async function listComments(videoId, limit, scrolls = 3, stateDir = "") {
  const data = await runDy(
    ["comment", "list", "--video-id", String(videoId), "--limit", String(limit), "--scrolls", String(scrolls)],
    { timeout: 180_000, stateDir },
  );
  return (data?.items || [])
    .map((row) => ({
      id: String(row.id || ""),
      text: String(row.text || "").trim(),
      author: String(row.author || "").trim(),
      authorUrl: row.author_url || null,
      likes: Number.isFinite(row.likes) ? row.likes : null,
      kind: row.kind || "text",
    }))
    .filter((c) => c.text);
}

export function openWork(videoId, home = path.join(os.homedir(), ".dy")) {
  return serialize(() => openWorkRaw(videoId, home));
}

async function openWorkRaw(videoId, home = path.join(os.homedir(), ".dy")) {
  const cfgPath = path.join(home, "browser.json");
  let config;
  try {
    config = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  } catch {
    const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
    e.code = "browser_not_running";
    throw e;
  }
  let targets;
  try {
    targets = await fetch(`http://127.0.0.1:${config.port}/json/list`, {
      signal: AbortSignal.timeout(4000),
    }).then((r) => r.json());
  } catch {
    const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
    e.code = "browser_not_running";
    throw e;
  }
  const pages = (targets || []).filter((t) => t.type === "page");
  const target =
    pages.find((t) => config.target_id && t.id === config.target_id) ||
    pages.find((t) => String(t.url).includes(`/video/${videoId}`)) ||
    pages.find((t) => String(t.url).includes("douyin.com")) ||
    pages.find((t) => String(t.url).startsWith("http"));
  if (!target) {
    const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
    e.code = "browser_not_running";
    throw e;
  }
  if (typeof WebSocket === "undefined") throw new Error("当前 Node 版本没有 WebSocket，请升级到 22 以上。");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("连接抖音后台浏览器超时。")), 8000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(timer);
      const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
      e.code = "browser_not_running";
      reject(e);
    };
  });

  let id = 1;
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = id++;
      const timer = setTimeout(() => {
        ws.removeEventListener("message", handler);
        reject(new Error(`打开视频超时（${method}）`));
      }, 15_000);
      const handler = (event) => {
        const message = JSON.parse(event.data);
        if (message.id !== mid) return;
        clearTimeout(timer);
        ws.removeEventListener("message", handler);
        if (message.error) reject(new Error(message.error.message || method));
        else resolve(message.result || {});
      };
      ws.addEventListener("message", handler);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  const evalJs = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    return res.result?.value;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    await send("Page.enable");
    await send("Page.bringToFront").catch(() => {});
    const targetUrl = `https://www.douyin.com/video/${videoId}`;
    const curUrl = await evalJs("location.href");
    if (!String(curUrl || "").includes(String(videoId))) {
      await send("Page.navigate", { url: targetUrl });
    }
    for (let i = 0; i < 20; i++) {
      await wait(500);
      const state = await evalJs(`(() => {
        if (/验证码/.test(document.title) || document.querySelector('#captcha_container, .captcha_verify_container')) return { verify: true };
        return { href: location.href, ready: document.readyState };
      })()`);
      if (state?.verify) {
        const e = new Error("抖音弹出安全验证（verification_required），请点顶栏抖音状态过一下滑块。");
        e.code = "verification_required";
        throw e;
      }
      if (String(state?.href || "").includes(String(videoId)) && state?.ready !== "loading") {
        await wait(1200);
        break;
      }
    }
  } finally {
    ws.close();
  }
}

export function secUidFromUrl(url) {
  if (!url) return null;
  const match = /\/user\/([^/?#]+)/.exec(url);
  return match ? match[1] : null;
}

export function normalizeChatList(data) {
  let rows = [];
  if (Array.isArray(data?.items)) {
    rows = data.items;
  } else if (Array.isArray(data)) {
    rows = data;
  } else if (data && typeof data === "object") {
    // shuadouyin 新版 chat list 把会话按 "0","1",... 展开在 data 上，附带 setup/persona 等元信息
    rows = Object.entries(data)
      .filter(([k, v]) => /^\d+$/.test(k) && v && typeof v === "object" && v.id)
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([, v]) => v);
  }
  return rows.map((row) => ({
    id: String(row.id || ""),
    name: String(row.name || "").trim(),
    type: row.type || null,
  }));
}

export async function listChats(stateDir = "") {
  const data = await runDy(["chat", "list"], { timeout: 120_000, stateDir });
  return normalizeChatList(data);
}

const DM_BLOCK_TEXT_RE =
  /无法发私信|无法发送私信|不能给.{0,8}发私信|隐私设置|仅互关|已关闭私信|暂不支持私信|未开放私信|对方设置了隐私|已将你拉黑|不接受私信|无法发送消息/;

/**
 * 在对方抖音主页自动点「私信」按钮建立会话（给还没聊过天的陌生客户用）。
 * - 若页面弹出验证码，抛出 code="verification_required"（走正常熔断）；
 * - 若对方关闭私信/无私信按钮/被隐私拦截，抛出 code="DM_NOT_ALLOWED"（由队列自动兜底到评论区回复）。
 */
export function openProfileDm(secUid, home = path.join(os.homedir(), ".dy")) {
  return serialize(() => openProfileDmRaw(secUid, home));
}

async function openProfileDmRaw(secUid, home) {
  const cfgPath = path.join(home, "browser.json");
  let config;
  try {
    config = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  } catch {
    const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
    e.code = "browser_not_running";
    throw e;
  }
  let targets;
  try {
    targets = await fetch(`http://127.0.0.1:${config.port}/json/list`, { signal: AbortSignal.timeout(4000) }).then((r) => r.json());
  } catch {
    const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
    e.code = "browser_not_running";
    throw e;
  }
  const pages = (targets || []).filter((t) => t.type === "page");
  const target =
    pages.find((t) => config.target_id && t.id === config.target_id) ||
    pages.find((t) => String(t.url).includes(`/user/${secUid}`)) ||
    pages.find((t) => String(t.url).includes("douyin.com")) ||
    pages[0];
  if (!target) {
    const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
    e.code = "browser_not_running";
    throw e;
  }
  if (typeof WebSocket === "undefined") throw new Error("当前 Node 版本没有 WebSocket，请升级到 22 以上。");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("连接抖音后台浏览器超时。")), 8000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(timer);
      const e = new Error("抖音后台浏览器已断开（browser_not_running），请稍后重试。");
      e.code = "browser_not_running";
      reject(e);
    };
  });

  let seq = 0;
  const send = (method, params = {}, timeout = 15_000) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        ws.removeEventListener("message", handler);
        reject(new Error(`抖音主页响应超时（${method}）`));
      }, timeout);
      const handler = (event) => {
        const message = JSON.parse(event.data);
        if (message.id !== id) return;
        clearTimeout(timer);
        ws.removeEventListener("message", handler);
        if (message.error) reject(new Error(message.error.message || method));
        else resolve(message.result || {});
      };
      ws.addEventListener("message", handler);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evalJs = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    return res.result?.value;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    await send("Page.enable");
    await send("Page.bringToFront").catch(() => {});
    const profileUrl = `https://www.douyin.com/user/${secUid}`;
    const curUrl = await evalJs("location.href");
    if (!String(curUrl || "").includes(`/user/${secUid}`)) {
      await send("Page.navigate", { url: profileUrl });
      await sleep(3500);
    }

    // 检查是否卡在验证码页
    const gate = await evalJs(`(() => {
      if (/验证码/.test(document.title) || document.querySelector('#captcha_container, .captcha_verify_container')) return "verify";
      if (!location.href.includes("/user/")) return "redirect";
      return "ok";
    })()`);
    if (gate === "verify") {
      const e = new Error("抖音弹出安全验证（verification_required），请点顶栏抖音状态过一下滑块。");
      e.code = "verification_required";
      throw e;
    }
    if (gate === "redirect") {
      const e = new Error("对方主页无法访问或已设隐私限制，无法发私信。");
      e.code = "DM_NOT_ALLOWED";
      throw e;
    }

    // 找主页上半部（避开顶部导航栏 y <= 70）的「私信」按钮
    const btn = await evalJs(`(() => {
      const vis = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 10 && r.height > 10 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0;
      };
      const all = [...document.querySelectorAll("button")].filter((el) => {
        if (!vis(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.top <= 70) return false;
        const t = (el.innerText || "").replace(/\\s+/g, "").trim();
        return /^(私信|发私信|发消息)$/.test(t);
      });
      if (!all.length) return { found: false };
      const el = all[0];
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const disabled = Boolean(el.disabled || el.getAttribute("aria-disabled") === "true" || /disabled/i.test(String(el.className)));
      return { found: true, disabled, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);

    if (!btn?.found || btn.disabled) {
      const e = new Error("对方主页不接受私信（未开放私信入口）。");
      e.code = "DM_NOT_ALLOWED";
      throw e;
    }

    // 模拟真实鼠标点击主页「私信」按钮
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: btn.x, y: btn.y });
    await sleep(80);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: btn.x, y: btn.y, button: "left", clickCount: 1 });
    await sleep(60);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: btn.x, y: btn.y, button: "left", clickCount: 1 });

    // 等私信浮窗打开，同时检测是否弹出隐私拦截提示
    let ready = false;
    let blockedReason = "";
    for (let i = 0; i < 16; i++) {
      await sleep(250);
      const state = await evalJs(`(() => {
        if (/验证码/.test(document.title) || document.querySelector('#captcha_container, .captcha_verify_container')) return { verify: true };
        const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const dialogs = [...document.querySelectorAll('[data-e2e="im-dialog"]')];
        const im = dialogs.find(vis) || dialogs[0] || null;
        const editors = [
          ...(im ? im.querySelectorAll('[data-e2e="msg-input"] [contenteditable="true"], .public-DraftEditor-content') : []),
          ...document.querySelectorAll('[data-e2e="msg-input"] [contenteditable="true"], .public-DraftEditor-content'),
        ];
        const editor = editors.find(vis) || null;
        const toastText = [...document.querySelectorAll('.semi-toast-content, [role="alert"], [class*="toast"], [class*="Toast"]')]
          .filter(vis).map((e) => (e.innerText || "").trim()).join(" ");
        const imText = im ? (im.innerText || "").slice(0, 600) : "";
        return { open: Boolean(im && vis(im)), hasEditor: Boolean(editor), toastText, imText };
      })()`);
      if (state?.verify) {
        const e = new Error("抖音弹出安全验证（verification_required），请点顶栏抖音状态过一下滑块。");
        e.code = "verification_required";
        throw e;
      }
      const probeText = `${state?.toastText || ""} ${state?.imText || ""}`;
      if (DM_BLOCK_TEXT_RE.test(probeText)) {
        blockedReason = (state?.toastText || "").trim() || "对方设置了隐私保护，不接受私信。";
        break;
      }
      if (state?.hasEditor) {
        ready = true;
        break;
      }
    }

    if (blockedReason) {
      const e = new Error(blockedReason);
      e.code = "DM_NOT_ALLOWED";
      throw e;
    }
    if (!ready) {
      // 主页「私信」已点下去且无隐私拦截提示；抖音新版右侧消息面板需约 2-3 秒同步新建会话到顶部列表，
      // 不直接判死刑，稍等后交由上层通过 listChats 实查确认。
      await sleep(2500);
      return { ok: true, unconfirmed: true };
    }
    // 等抖音把新建会话同步到左侧列表顶部
    await sleep(500);
    return { ok: true };
  } finally {
    ws.close();
  }
}

export async function followUser(secUid, stateDir = "") {
  return runDy(["user", "follow", "--user-id", secUid, "--value", "true"], { timeout: 120_000, stateDir });
}

export async function openProfile(secUidOrUrl, stateDir = "") {
  return runDy(["user", "get", secUidOrUrl], { timeout: 120_000, stateDir });
}

/** 在客户那条评论下面回复：先关掉残留私信浮窗防遮挡，再导航到目标视频页，list 加载评论后 reply。 */
export async function replyComment(videoId, comment, text, requestId, stateDir = "") {
  await runDy(["chat", "close"], { timeout: 15_000, stateDir }).catch(() => {});
  await openWork(videoId, stateDir || path.join(os.homedir(), ".dy"));
  const loaded = await listComments(videoId, 100, 5, stateDir);
  const target =
    loaded.find((c) => comment.platformCommentId && c.id === String(comment.platformCommentId)) ||
    loaded.find((c) => c.author === comment.author && c.text === comment.text) ||
    loaded.find((c) => c.author === comment.author && comment.text && c.text.includes(comment.text.slice(0, 12)));
  if (!target) throw new Error("在视频页上没找到这条评论（可能被删了，或排得太靠后没加载出来）。");
  const file = path.join(os.tmpdir(), `lead-reply-${Date.now()}.txt`);
  fs.writeFileSync(file, text, "utf8");
  try {
    return await runDy(
      ["comment", "reply", "--video-id", String(videoId), "--comment-id", target.id, "--text-file", file, "--request-id", requestId],
      { timeout: 180_000, stateDir },
    );
  } finally {
    try {
      fs.unlinkSync(file);
    } catch {
      /* ignore */
    }
  }
}

export async function sendChat(conversationId, text, requestId, stateDir = "") {
  const file = path.join(os.tmpdir(), `lead-dm-${Date.now()}.txt`);
  fs.writeFileSync(file, text, "utf8");
  try {
    return await runDy(
      [
        "chat",
        "send",
        "--conversation-id",
        conversationId,
        "--text-file",
        file,
        "--request-id",
        requestId,
      ],
      { timeout: 180_000, stateDir },
    );
  } finally {
    try {
      fs.unlinkSync(file);
    } catch {
      /* ignore */
    }
  }
}
