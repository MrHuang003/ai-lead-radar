import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
  chrome_not_found: "本机没找到 Google Chrome（chrome_not_found），请先安装 Chrome。",
  login_required: "抖音号未登录或登录已失效（login_required），请重新扫码。",
  verification_required: "抖音弹出安全验证（verification_required），请点顶栏抖音状态过一下滑块。",
  busy: "抖音后台浏览器正忙（busy），请稍后再试。",
  timeout: "抖音页面响应超时（timeout），请稍后再试。",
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
    const child = spawn("dy", args, {
      shell: true,
      windowsHide: true,
      env,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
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

export function openWork(videoId) {
  return serialize(() => openWorkRaw(videoId));
}

async function openWorkRaw(videoId) {
  const cfgPath = path.join(os.homedir(), ".dy", "browser.json");
  let config;
  try {
    config = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  } catch {
    throw new Error("读不到 dy 的浏览器配置，先把 dy 登录窗口开起来。");
  }
  const targets = await fetch(`http://127.0.0.1:${config.port}/json/list`).then((r) => r.json());
  const target =
    targets.find((t) => t.type === "page" && String(t.url).includes("douyin.com")) ||
    targets.find((t) => t.type === "page" && String(t.url).startsWith("http"));
  if (!target) throw new Error("找不到 dy 的 Chrome 页面，先运行一次 dy auth login。");
  if (typeof WebSocket === "undefined") throw new Error("当前 Node 版本没有 WebSocket，请升级到 22 以上。");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("连接 dy 的 Chrome 超时。")), 8000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error("连不上 dy 的 Chrome。"));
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
        resolve(message);
      };
      ws.addEventListener("message", handler);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  try {
    await send("Page.enable");
    await send("Page.navigate", { url: `https://www.douyin.com/video/${videoId}` });
    await new Promise((resolve) => setTimeout(resolve, 3500));
  } finally {
    ws.close();
  }
}

export function secUidFromUrl(url) {
  if (!url) return null;
  const match = /\/user\/([^/?#]+)/.exec(url);
  return match ? match[1] : null;
}

export async function listChats(stateDir = "") {
  const data = await runDy(["chat", "list"], { timeout: 120_000, stateDir });
  return (data?.items || []).map((row) => ({
    id: row.id,
    name: String(row.name || "").trim(),
    type: row.type || null,
  }));
}

export async function followUser(secUid, stateDir = "") {
  return runDy(["user", "follow", "--user-id", secUid, "--value", "true"], { timeout: 120_000, stateDir });
}

export async function openProfile(secUidOrUrl, stateDir = "") {
  return runDy(["user", "get", secUidOrUrl], { timeout: 120_000, stateDir });
}

/** 在客户那条评论下面回复：评论要先在页面上加载出来，所以先 list 再 reply。 */
export async function replyComment(videoId, comment, text, requestId, stateDir = "") {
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
