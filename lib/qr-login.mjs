// 扫码登录：抖音、小红书都在后台取二维码，界面只显示二维码，不弹浏览器窗口。
// 抖音：复用 dy 的专用 Chrome 资料目录，窗口放到屏幕外，用 CDP 读登录面板里的二维码图片。
// 小红书：后台静默拉起本机 xiaohongshu-mcp，调用它自带的 get_login_qrcode / check_login_status。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runDy } from "./dy.mjs";

export const DY_HOME = path.join(os.homedir(), ".dy");
const DY_HOME_URL = "https://www.douyin.com/";
const OFFSCREEN = -32000;

const XHS_DEFAULT_URL = "http://127.0.0.1:18060/mcp";
const XHS_DEFAULT_EXE =
  process.platform === "win32" ? "D:\\软件安装点\\小红书MCP\\xiaohongshu-mcp.exe" : path.join(os.homedir(), ".local", "bin", "xiaohongshu-mcp");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, timeout = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- CDP 小工具 ---------------- */

async function openCdp(wsUrl) {
  if (typeof WebSocket === "undefined") throw new Error("当前 Node 版本没有 WebSocket，请升级到 22 以上。");
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("连接抖音后台浏览器超时。")), 8000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error("连不上抖音后台浏览器。"));
    };
  });
  let seq = 0;
  const send = (method, params = {}, timeout = 15_000) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        ws.removeEventListener("message", handler);
        reject(new Error(`后台浏览器没响应（${method}）`));
      }, timeout);
      const handler = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id !== id) return;
        clearTimeout(timer);
        ws.removeEventListener("message", handler);
        if (msg.error) reject(new Error(msg.error.message || method));
        else resolve(msg.result || {});
      };
      ws.addEventListener("message", handler);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    return res.result?.value;
  };
  return { send, evaluate, close: () => ws.close() };
}

/* ---------------- 抖音 ---------------- */

function findChrome() {
  const explicit = process.env.DY_CHROME_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates = [];
  if (process.platform === "win32") {
    for (const base of [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]) {
      if (base) candidates.push(path.join(base, "Google", "Chrome", "Application", "chrome.exe"));
    }
  } else if (process.platform === "darwin") {
    candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  }
  return candidates.find((p) => fs.existsSync(p)) || "";
}

/** 读 dy 正在用的 Chrome 调试端口；没开或已失联返回 null。 */
async function dyBrowserPort(home = DY_HOME) {
  const ports = [];
  try {
    ports.push(JSON.parse(fs.readFileSync(path.join(home, "browser.json"), "utf8")).port);
  } catch {
    /* 没有 browser.json */
  }
  try {
    ports.push(Number(fs.readFileSync(path.join(home, "chrome", "DevToolsActivePort"), "utf8").split(/\s+/)[0]));
  } catch {
    /* 没有端口文件 */
  }
  for (const port of ports) {
    if (!Number.isInteger(port) || port <= 0) continue;
    try {
      await fetchJson(`http://127.0.0.1:${port}/json/version`, 1500);
      return port;
    } catch {
      /* 试下一个 */
    }
  }
  return null;
}

/** 把 dy 的 Chrome 所有窗口挪到屏幕外（show=true 时挪回来给人过验证码）。 */
async function placeDyWindows(port, show = false) {
  const version = await fetchJson(`http://127.0.0.1:${port}/json/version`);
  const cdp = await openCdp(version.webSocketDebuggerUrl);
  try {
    const { targetInfos = [] } = await cdp.send("Target.getTargets");
    const seen = new Set();
    for (const t of targetInfos.filter((x) => x.type === "page")) {
      try {
        const { windowId } = await cdp.send("Browser.getWindowForTarget", { targetId: t.targetId });
        if (seen.has(windowId)) continue;
        seen.add(windowId);
        await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
        const bounds = show ? { left: 120, top: 80, width: 1280, height: 900 } : { left: OFFSCREEN, top: OFFSCREEN };
        await cdp.send("Browser.setWindowBounds", { windowId, bounds });
      } catch {
        /* 个别窗口挪不动不影响 */
      }
    }
  } finally {
    cdp.close();
  }
}

/** 确保 dy 的专用 Chrome 在后台跑着（屏幕外，不弹窗），返回调试端口。 */
/** home：这个抖音号的 dy 登录目录，默认 ~/.dy（第 1 个号）。 */
export async function ensureHiddenDyBrowser(home = DY_HOME) {
  const DY_PROFILE = path.join(home, "chrome");
  let port = await dyBrowserPort(home);
  if (!port) {
    const exe = findChrome();
    if (!exe) throw new Error("没找到 Google Chrome，先装 Chrome 再扫码。");
    fs.mkdirSync(DY_PROFILE, { recursive: true });
    const portFile = path.join(DY_PROFILE, "DevToolsActivePort");
    try {
      fs.unlinkSync(portFile);
    } catch {
      /* 本来就没有 */
    }
    // 参数与 dy 自己启动时一致，只多了「窗口放屏幕外」，这样 dy 能直接认领这个 Chrome
    const args = [
      `--user-data-dir=${DY_PROFILE}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--autoplay-policy=no-user-gesture-required",
      "--window-size=1440,1000",
      `--window-position=${OFFSCREEN},${OFFSCREEN}`,
      "about:blank",
    ];
    const child = spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(200);
      port = await dyBrowserPort(home);
    }
    if (!port) throw new Error("后台 Chrome 没起来，稍后再试。");
  }
  // 让 dy 记下这个 Chrome（已在跑就是空操作）；失败也不影响取二维码
  try {
    await runDy(["browser", "start"], { timeout: 60_000, stateDir: home === DY_HOME ? "" : home });
  } catch {
    /* 显示模式不一致等情况忽略 */
  }
  await placeDyWindows(port, false);
  await openDouyinHome(port, home);
  return port;
}

/** 关掉某个号的后台 Chrome（登录数据保留）。第 1 个号还要给搜作品用，不关。 */
export async function stopDyBrowser(home) {
  if (!home || home === DY_HOME) return;
  try {
    await runDy(["browser", "stop"], { timeout: 30_000, stateDir: home });
  } catch {
    /* 本来就没开 */
  }
}

export async function showDyWindow(home = DY_HOME) {
  const port = await ensureHiddenDyBrowser(home);
  await placeDyWindows(port, true);
  return { ok: true };
}

/** 找 dy 在用的那个页面（browser.json 的 target_id 优先）；不在抖音站内就标记需要打开抖音。 */
async function douyinPage(port, home = DY_HOME) {
  const list = await fetchJson(`http://127.0.0.1:${port}/json/list`);
  const pages = list.filter((t) => t.type === "page");
  let targetId = "";
  try {
    targetId = JSON.parse(fs.readFileSync(path.join(home, "browser.json"), "utf8")).target_id || "";
  } catch {
    /* 没有就按网址找 */
  }
  const page =
    pages.find((t) => t.id === targetId) || pages.find((t) => String(t.url).includes("douyin.com")) || pages[0];
  if (!page) throw new Error("后台浏览器没有可用页面。");
  return { page, fresh: !String(page.url).includes("douyin.com") };
}

/** dy 只在抖音页面上才认登录状态，后台浏览器停在空白页时先打开抖音首页。 */
async function openDouyinHome(port, home = DY_HOME) {
  const { page, fresh } = await douyinPage(port, home);
  if (!fresh) return;
  const cdp = await openCdp(page.webSocketDebuggerUrl);
  try {
    await cdp.send("Page.navigate", { url: DY_HOME_URL });
    await sleep(4000);
  } finally {
    cdp.close();
  }
}

const DY_READ_SCRIPT = `(() => {
  const q = (s) => document.querySelector(s);
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  if (/验证码/.test(document.title) || q('#captcha_container, .captcha_verify_container')) return { verify: true };
  const img = q('#douyin_login_comp_scan_code_qrcode img');
  const box = q('#douyin_login_comp_scan_code');
  const text = box ? box.innerText.replace(/\\s+/g, ' ') : '';
  if (img && /失效|过期|刷新/.test(text)) {
    const btn = [...box.querySelectorAll('*')].find((e) => e.children.length === 0 && /刷新/.test(e.textContent) && visible(e));
    if (btn) { btn.click(); return { refreshing: true }; }
  }
  if (img && img.src) return { qr: img.src, scanned: /已扫码|确认/.test(text) };
  if (!q('#login-panel-new')) {
    const btns = [...document.querySelectorAll('button,div,span,p,a')].filter((e) => e.textContent.trim() === '登录' && visible(e));
    const btn = btns[btns.length - 1];
    if (btn) { btn.click(); return { opening: true }; }
  }
  return { loading: true };
})()`;

const dyBusy = new Map(); // 每个号各自排队，互不影响

/**
 * 取抖音二维码或登录状态。返回：
 * { loggedIn: true } | { qr: dataUrl, scanned } | { verify: true } | { loading: true }
 */
export function dyQrState({ refresh = false, home = DY_HOME } = {}) {
  if (dyBusy.has(home)) return dyBusy.get(home);
  const run = (async () => {
    const port = await ensureHiddenDyBrowser(home);
    const { page } = await douyinPage(port, home);
    const cdp = await openCdp(page.webSocketDebuggerUrl);
    try {
      const { cookies = [] } = await cdp.send("Network.getCookies", { urls: [DY_HOME_URL] });
      if (cookies.some((c) => /^sessionid(_ss)?$/.test(c.name) && c.value)) return { loggedIn: true };
      // 用户点「刷新」：重开抖音首页，拿一张新二维码
      if (refresh) {
        await cdp.send("Page.navigate", { url: DY_HOME_URL });
        await sleep(3000);
      }
      // 登录面板弹出、二维码渲染要一两秒，最多等 10 秒
      let state = { loading: true };
      for (let i = 0; i < 10; i++) {
        state = (await cdp.evaluate(DY_READ_SCRIPT)) || { loading: true };
        if (state.qr || state.verify) break;
        await sleep(1000);
      }
      return state;
    } finally {
      cdp.close();
    }
  })().finally(() => {
    dyBusy.delete(home);
  });
  dyBusy.set(home, run);
  return run;
}

/* ---------------- 小红书 ---------------- */

function xhsEndpoint(settings = {}) {
  return String(settings.xhsMcpUrl || process.env.XHS_MCP_URL || XHS_DEFAULT_URL).trim();
}

function isLocalEndpoint(url) {
  try {
    const u = new URL(url);
    return ["127.0.0.1", "localhost"].includes(u.hostname);
  } catch {
    return false;
  }
}

async function xhsReachable(endpoint) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    await fetch(endpoint, { method: "GET", signal: controller.signal });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

const xhsStarting = new Map();

/**
 * 本机 xiaohongshu-mcp 没跑就后台静默拉起（无黑框）。
 * opts.endpoint / opts.cookiesPath：第 2 个号起每个号单独一个端口、一个登录文件。
 */
export function ensureXhsService(settings = {}, opts = {}) {
  const endpoint = opts.endpoint || xhsEndpoint(settings);
  if (xhsStarting.has(endpoint)) return xhsStarting.get(endpoint);
  const run = (async () => {
    if (await xhsReachable(endpoint)) return endpoint;
    if (!isLocalEndpoint(endpoint)) throw new Error(`连不上小红书服务 ${endpoint}`);
    const exe = process.env.XHS_MCP_EXE || XHS_DEFAULT_EXE;
    if (!fs.existsSync(exe)) throw new Error(`没找到小红书登录程序：${exe}`);
    const dir = opts.cookiesPath ? path.dirname(opts.cookiesPath) : path.dirname(exe);
    fs.mkdirSync(dir, { recursive: true });
    const port = new URL(endpoint).port || "18060";
    const log = fs.openSync(path.join(dir, "mcp.log"), "a");
    // 第 1 个号：cwd 设为程序目录，登录状态 cookies.json 存在这里；其他号用 COOKIES_PATH 各存一份
    const env = opts.cookiesPath ? { ...process.env, COOKIES_PATH: opts.cookiesPath } : process.env;
    const child = spawn(exe, [`-port=:${port}`], { cwd: dir, env, detached: true, stdio: ["ignore", log, log], windowsHide: true });
    child.unref();
    fs.closeSync(log);
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      if (await xhsReachable(endpoint)) return endpoint;
    }
    throw new Error("小红书服务启动超时，稍后再试。");
  })().finally(() => {
    xhsStarting.delete(endpoint);
  });
  xhsStarting.set(endpoint, run);
  return run;
}

export async function xhsCall(endpoint, name, args = {}, timeout = 60_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name, arguments: args } }),
      signal: controller.signal,
    });
    const text = await resp.text();
    let json = null;
    if (text.trim().startsWith("{")) json = JSON.parse(text);
    else {
      const line = text.split(/\r?\n/).reverse().find((l) => l.startsWith("data:"));
      if (line) json = JSON.parse(line.slice(5));
    }
    if (!json) throw new Error("小红书服务返回格式无法解析。");
    if (json.error) throw new Error(json.error.message || "小红书服务调用失败");
    return json.result?.content || [];
  } finally {
    clearTimeout(timer);
  }
}

const xhsQrCache = new Map(); // endpoint -> { qr, expiresAt }
const xhsBusy = new Map();

function parseExpire(text) {
  const m = /(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.exec(text || "");
  const at = m ? new Date(m[1].replace(" ", "T")).getTime() : NaN;
  return Number.isFinite(at) ? at : Date.now() + 3 * 60_000;
}

/** 取小红书二维码或登录状态：{ loggedIn: true } | { qr, expiresAt } */
export function xhsQrState(settings = {}, { refresh = false, endpoint: ep = "", cookiesPath = "" } = {}) {
  const key = ep || xhsEndpoint(settings);
  if (xhsBusy.has(key)) return xhsBusy.get(key);
  const run = (async () => {
    const endpoint = await ensureXhsService(settings, { endpoint: ep, cookiesPath });
    const status = await xhsCall(endpoint, "check_login_status", {}, 30_000);
    const statusText = status.map((c) => c.text || "").join("\n");
    if (/已登录/.test(statusText) && !/未登录/.test(statusText)) {
      xhsQrCache.delete(key);
      return { loggedIn: true, nickname: xhsNickname(statusText) };
    }
    const cached = xhsQrCache.get(key);
    const valid = cached && cached.expiresAt - Date.now() > 10_000;
    if (!valid || refresh) {
      let content;
      try {
        content = await xhsCall(endpoint, "get_login_qrcode", {}, 60_000);
      } catch (error) {
        if (/abort/i.test(error.message)) {
          throw new Error("小红书工具 60 秒都没出二维码（工具自己卡住了，和登记哪个号无关），过一会儿点「刷新二维码」再试。");
        }
        throw error;
      }
      const text = content.map((c) => c.text || "").join("\n");
      if (/已登录/.test(text) && !/未登录/.test(text)) return { loggedIn: true };
      const img = content.find((c) => c.type === "image" && c.data);
      if (!img) throw new Error(text.slice(0, 80) || "小红书没返回二维码");
      xhsQrCache.set(key, { qr: `data:${img.mimeType || "image/png"};base64,${img.data}`, expiresAt: parseExpire(text) });
    }
    const qr = xhsQrCache.get(key);
    return { qr: qr.qr, expiresAt: qr.expiresAt };
  })().finally(() => {
    xhsBusy.delete(key);
  });
  xhsBusy.set(key, run);
  return run;
}

/** check_login_status 的文字里带用户名时取出来，拿不到返回空 */
function xhsNickname(text) {
  const m = /(?:用户名|昵称|用户)[:：]\s*([^\s\n]+)/.exec(text || "");
  return m ? m[1] : "";
}
