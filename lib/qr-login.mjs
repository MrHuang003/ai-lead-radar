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
// 注意：Windows 下 -32000 是系统最小化窗口的保留坐标，放到 -32000 会让 Chrome 进入冻结/遮挡态导致点击与输入失效；
// 用 -2400、top=0 既完全在屏幕外不抢占视线，又保持 Chrome 正常渲染与交互可用。
const OFFSCREEN = -2400;

const XHS_DEFAULT_URL = "http://127.0.0.1:18060/mcp";
const XHS_DEFAULT_EXE =
  process.platform === "win32"
    ? path.join(os.homedir(), ".local", "bin", "xiaohongshu-mcp.exe")
    : path.join(os.homedir(), ".local", "bin", "xiaohongshu-mcp");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 小红书工具在哪：设置里填的 > 环境变量 XHS_MCP_EXE > 默认位置 */
export function xhsExePath(settings = {}) {
  return String(settings.xhsMcpExe || "").trim() || process.env.XHS_MCP_EXE || XHS_DEFAULT_EXE;
}

async function fetchJson(url, timeout = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`接口返回异常（${resp.status}）`);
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

export function findChrome() {
  const explicit = process.env.DY_CHROME_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates = [];
  if (process.platform === "win32") {
    const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean);
    for (const base of roots) {
      candidates.push(path.join(base, "Google", "Chrome", "Application", "chrome.exe"));
    }
    for (const base of roots) {
      candidates.push(path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"));
    }
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge",
    );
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

const WIN_TASKBAR_PS = `
$profile = $env:DY_PROFILE_DIR
$show = $env:DY_WIN_SHOW -eq '1'
if (-not $profile) { exit 0 }
$procs = Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object {
  $_.CommandLine -and
  $_.CommandLine.IndexOf($profile, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
  $_.CommandLine.IndexOf('--type=', [StringComparison]::OrdinalIgnoreCase) -lt 0
}
if (-not $procs) { exit 0 }
$code = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class DyWinTaskbar {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hAfter, int x, int y, int cx, int cy, uint flags);

  const int GWL_STYLE = -16;
  const int GWL_EXSTYLE = -20;
  const int WS_CAPTION = 0x00C00000;
  const int WS_EX_TOOLWINDOW = 0x00000080;
  const int WS_EX_APPWINDOW = 0x00040000;
  const uint SWP_FLAGS = 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020;

  public static int Apply(uint[] pids, bool show) {
    var set = new HashSet<uint>(pids);
    int changed = 0;
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (!set.Contains(p)) return true;
      var cls = new StringBuilder(64);
      GetClassName(h, cls, 64);
      if (cls.ToString() != "Chrome_WidgetWin_1") return true;
      if (GetWindow(h, 4) != IntPtr.Zero) return true;
      int style = GetWindowLong(h, GWL_STYLE);
      if ((style & WS_CAPTION) == 0) return true;
      int ex = GetWindowLong(h, GWL_EXSTYLE);
      if (show) {
        int next = (ex & ~WS_EX_TOOLWINDOW) | WS_EX_APPWINDOW;
        if (next != ex) {
          ShowWindow(h, 0);
          SetWindowLong(h, GWL_EXSTYLE, next);
          SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, SWP_FLAGS);
        }
        ShowWindow(h, 1);
        SetForegroundWindow(h);
        changed++;
      } else {
        int next = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
        if (next != ex) {
          ShowWindow(h, 0);
          SetWindowLong(h, GWL_EXSTYLE, next);
          SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, SWP_FLAGS);
          ShowWindow(h, 4);
        }
        changed++;
      }
      return true;
    }, IntPtr.Zero);
    return changed;
  }
}
"@
Add-Type -TypeDefinition $code
$ids = [uint32[]]@($procs | ForEach-Object { [uint32]$_.ProcessId })
[void][DyWinTaskbar]::Apply($ids, $show)
`;

/** Windows 下把专用 Chrome 从任务栏和 Alt+Tab 隐藏（或恢复显示），不误伤用户自己的主 Chrome。 */
function setDyTaskbarVisibility(home, show) {
  if (process.platform !== "win32") return Promise.resolve();
  const profileDir = path.resolve(home, "chrome");
  return new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", WIN_TASKBAR_PS],
      {
        windowsHide: true,
        stdio: "ignore",
        env: { ...process.env, DY_PROFILE_DIR: profileDir, DY_WIN_SHOW: show ? "1" : "0" },
      },
    );
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* 忽略 */
      }
      resolve();
    }, 8000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve();
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** 把 dy 的 Chrome 所有窗口挪到屏幕外并隐藏任务栏图标（show=true 时恢复任务栏图标并挪回屏幕）。 */
async function placeDyWindows(port, show = false, home = DY_HOME) {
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
        const bounds = show
          ? { left: 120, top: 80, width: 1280, height: 900 }
          : { left: OFFSCREEN, top: 0, width: 1440, height: 960 };
        await cdp.send("Browser.setWindowBounds", { windowId, bounds });
      } catch {
        /* 个别窗口挪不动不影响 */
      }
    }
  } finally {
    cdp.close();
  }
  await setDyTaskbarVisibility(home, show);
}

/** 校验 browser.json 里登记的端口和当前活着的 Chrome 是否对得上。 */
async function dyBrowserRecordSynced(home, port) {
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(home, "browser.json"), "utf8"));
    if (rec?.port !== port || typeof rec?.websocket !== "string") return false;
    const version = await fetchJson(`http://127.0.0.1:${port}/json/version`, 1500);
    return version?.webSocketDebuggerUrl === rec.websocket;
  } catch {
    return false;
  }
}

/** 确保 dy 的专用 Chrome 在后台跑着（屏幕外，不弹窗），返回调试端口。 */
/** home：这个抖音号的 dy 登录目录，默认 ~/.dy（第 1 个号）；requireDy=true 时要求 dy browser start 必须同步成功。 */
export async function ensureHiddenDyBrowser(home = DY_HOME, { requireDy = false } = {}) {
  const DY_PROFILE = path.join(home, "chrome");
  let port = await dyBrowserPort(home);
  if (port && (await dyBrowserRecordSynced(home, port))) {
    return port;
  }
  if (!port) {
    const exe = findChrome();
    if (!exe) throw new Error("没找到 Chrome 或微软 Edge 浏览器，请先安装 Chrome/Edge 再扫码。");
    fs.mkdirSync(DY_PROFILE, { recursive: true });
    const portFile = path.join(DY_PROFILE, "DevToolsActivePort");
    try {
      fs.unlinkSync(portFile);
    } catch {
      /* 本来就没有 */
    }
    // 参数与 dy 自己启动时一致，只多了「窗口放屏幕外」和「静音」，这样 dy 能直接认领这个 Chrome。
    // 静音：后台要停在抖音首页读登录 cookie，首页会自动播推荐视频，不静音就会出声。
    const args = [
      "--mute-audio",
      `--user-data-dir=${DY_PROFILE}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--autoplay-policy=no-user-gesture-required",
      "--window-size=1440,1000",
      `--window-position=${OFFSCREEN},0`,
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
  // 让 dy 记下这个 Chrome（已在跑就是空操作）；取二维码走 CDP 可容忍失败，发信链路要求必须同步成功
  try {
    await runDy(["browser", "start"], { timeout: 60_000, stateDir: home === DY_HOME ? "" : home });
  } catch (error) {
    if (requireDy && !(await dyBrowserRecordSynced(home, port))) {
      throw new Error(`抖音后台浏览器连接同步失败：${error.message}`);
    }
  }
  await placeDyWindows(port, false, home);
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
  const port = await dyBrowserPort(home);
  if (!port) throw new Error("抖音后台浏览器没开，请先打开工作台或点一次刷新。");
  await placeDyWindows(port, true, home);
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    await fetch(endpoint, { method: "GET", signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function isValidXhsExePath(exePath) {
  const normalized = String(exePath || "").trim().replace(/\\/g, "/");
  const base = path.posix.basename(normalized).toLowerCase();
  return /^xiaohongshu-mcp(?:[-_.a-z0-9]*)?(?:\.exe)?$/i.test(base);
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
    const exe = xhsExePath(settings);
    if (!isValidXhsExePath(exe)) {
      throw new Error("小红书工具路径文件名必须包含 xiaohongshu-mcp，已拒绝执行非法程序路径。");
    }
    if (!fs.existsSync(exe)) {
      throw new Error(`没找到小红书工具 xiaohongshu-mcp：${exe}。装好后在「设置 → 平台接入 → 高级设置」里填它的位置。`);
    }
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
        // 正常十几秒出码；45 秒还没出，多半是小红书弹了安全验证页，工具认不出来在干等
        content = await xhsCall(endpoint, "get_login_qrcode", {}, 45_000);
      } catch (error) {
        if (/abort/i.test(error.message)) return { blocked: true };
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

/* ---------------- 小红书：被拦时用真浏览器登录 ---------------- */

const XHS_HOME = "https://www.xiaohongshu.com/explore";
const xhsBrowserRuns = new Map(); // cookiesPath -> { state, message, startedAt, port }

// 登录判断：游客也有 web_session，所以看 id_token，再看页面侧栏还有没有「登录」按钮
const XHS_LOGIN_CHECK = `(() => {
  const side = document.querySelector('.side-bar');
  const sideText = side ? side.innerText : '';
  const loginBtn = /(^|\\n)\\s*登录\\s*(\\n|$)/.test(sideText);
  return { loginBtn, hasSide: Boolean(side) };
})()`;

async function xhsBrowserPort(profile) {
  try {
    const port = Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\s+/)[0]);
    await fetchJson(`http://127.0.0.1:${port}/json/version`, 1500);
    return port;
  } catch {
    return null;
  }
}

/** 把浏览器里的小红书登录存成 xiaohongshu-mcp 认的 cookies.json（version/seed/saved_at/cookies） */
function writeXhsCookies(cookiesPath, cookies) {
  let base = { version: 2, seed: Math.floor(Math.random() * 2 ** 31) };
  try {
    const old = JSON.parse(fs.readFileSync(cookiesPath, "utf8"));
    if (old && old.seed) base = { version: old.version || 2, seed: old.seed };
    // 覆盖前留一份备份
    fs.copyFileSync(cookiesPath, `${cookiesPath}.bak-${Date.now()}`);
  } catch {
    /* 第一次登录，没有旧文件 */
  }
  fs.mkdirSync(path.dirname(cookiesPath), { recursive: true });
  const saved_at = new Date().toISOString();
  fs.writeFileSync(cookiesPath, JSON.stringify({ ...base, saved_at, cookies }, null, 2));
}

/**
 * 打开一个看得见的 Chrome 让人自己过验证、扫码登录；登录成功后存登录文件并自动关浏览器。
 * profile：这个号专用的浏览器资料目录；cookiesPath：xiaohongshu-mcp 读的登录文件。
 */
export async function startXhsBrowserLogin({ profile, cookiesPath, timeoutMs = 10 * 60_000 }) {
  const current = xhsBrowserRuns.get(cookiesPath);
  if (current && current.state === "waiting") return current;
  const exe = findChrome();
  if (!exe) throw new Error("没找到 Chrome 或微软 Edge 浏览器，请先安装 Chrome/Edge。");
  fs.mkdirSync(profile, { recursive: true });
  try {
    fs.unlinkSync(path.join(profile, "DevToolsActivePort"));
  } catch {
    /* 没有 */
  }
  const child = spawn(
    exe,
    [
      `--user-data-dir=${profile}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1100,860",
      "--window-position=160,80",
      "--new-window",
      XHS_HOME,
    ],
    { detached: true, stdio: "ignore", windowsHide: false },
  );
  child.unref();
  let port = null;
  for (let i = 0; i < 60 && !port; i++) {
    await sleep(250);
    port = await xhsBrowserPort(profile);
  }
  if (!port) throw new Error("浏览器没起来，稍后再试。");
  const run = { state: "waiting", message: "浏览器已打开：有验证就先过验证，然后扫码登录", startedAt: Date.now(), port };
  xhsBrowserRuns.set(cookiesPath, run);
  watchXhsBrowser(run, { profile, cookiesPath, timeoutMs });
  return run;
}

async function watchXhsBrowser(run, { cookiesPath, timeoutMs }) {
  while (run.state === "waiting") {
    await sleep(3000);
    if (Date.now() - run.startedAt > timeoutMs) {
      run.state = "error";
      run.message = "10 分钟没登录上，已停止等待。浏览器还开着可以手动关掉，再点一次重试。";
      return;
    }
    let pages;
    try {
      pages = (await fetchJson(`http://127.0.0.1:${run.port}/json/list`)).filter((t) => t.type === "page");
    } catch {
      run.state = "error";
      run.message = "浏览器被关掉了，还没登录上。需要的话再点一次。";
      return;
    }
    const page = pages.find((t) => /xiaohongshu\.com/.test(t.url)) || pages[0];
    if (!page) continue;
    let cdp;
    try {
      cdp = await openCdp(page.webSocketDebuggerUrl);
      const { cookies = [] } = await cdp.send("Network.getAllCookies");
      const xhs = cookies.filter((c) => /xiaohongshu\.com$/.test(c.domain.replace(/^\./, "")) || /xiaohongshu\.com/.test(c.domain));
      const hasToken = xhs.some((c) => c.name === "id_token" && c.value);
      const onSite = /xiaohongshu\.com\/(explore|user|search|discovery)/.test(page.url) && !/captcha|website-login/.test(page.url);
      const view = onSite ? await cdp.evaluate(XHS_LOGIN_CHECK) : null;
      if (hasToken && view && view.hasSide && !view.loginBtn) {
        writeXhsCookies(cookiesPath, xhs);
        run.state = "ok";
        run.message = "登录成功，已保存，浏览器自动关了";
        try {
          const version = await fetchJson(`http://127.0.0.1:${run.port}/json/version`);
          const b = await openCdp(version.webSocketDebuggerUrl);
          await b.send("Browser.close").catch(() => {});
          b.close();
        } catch {
          /* 已经关了 */
        }
        return;
      }
      run.message = /captcha|website-login/.test(page.url) ? "小红书要先验证身份：按页面提示操作" : "等你在浏览器里扫码登录";
    } catch {
      /* 页面在跳转，下一轮再看 */
    } finally {
      cdp?.close();
    }
  }
}

export function xhsBrowserLoginState(cookiesPath) {
  return xhsBrowserRuns.get(cookiesPath) || null;
}

export function clearXhsBrowserLogin(cookiesPath) {
  xhsBrowserRuns.delete(cookiesPath);
}

/** 第 1 个号的登录文件就在程序目录（工具默认读这里） */
export function xhsDefaultCookiesPath(settings = {}) {
  return path.join(path.dirname(xhsExePath(settings)), "cookies.json");
}

function readXhsCookieList(cookiesPath) {
  if (!cookiesPath || !fs.existsSync(cookiesPath)) return [];
  const raw = JSON.parse(fs.readFileSync(cookiesPath, "utf8"));
  const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.cookies) ? raw.cookies : [];
  return arr
    .filter((c) => c && c.name && c.value !== undefined)
    .map((c) => {
      const out = {
        name: String(c.name),
        value: String(c.value),
        domain: String(c.domain || ".xiaohongshu.com"),
        path: String(c.path || "/"),
        secure: Boolean(c.secure),
        httpOnly: Boolean(c.httpOnly),
      };
      if (Number.isFinite(c.expires) && c.expires > 0) out.expires = c.expires;
      if (c.sameSite && ["Strict", "Lax", "None"].includes(c.sameSite)) out.sameSite = c.sameSite;
      return out;
    });
}

/**
 * 小红书网页自动点关注：用无头 Chrome 注入该账号的 cookies.json，访问对方主页点「关注」。
 * - 已关注/互相关注时直接跳过（绝不误取消）；
 * - 遇到安全验证/滑块抛 code="verification_required"，未登录抛 code="login_required"；
 * - 结束后自动关闭无头 Chrome，不留常驻窗口和任务栏图标。
 */
export async function xhsFollowUserBrowser({ userId = "", profileUrl = "", cookiesPath = "", profileDir = "" } = {}) {
  const targetUrl = String(profileUrl || "").trim() || (userId ? `https://www.xiaohongshu.com/user/profile/${encodeURIComponent(userId)}` : "");
  if (!targetUrl) return { ok: false, skipped: true, reason: "缺少小红书用户主页信息" };
  const cookies = readXhsCookieList(cookiesPath);
  if (!cookies.length) {
    const e = new Error("小红书未登录或缺少登录凭证（login_required），请重新扫码。");
    e.code = "login_required";
    throw e;
  }
  const exe = findChrome();
  if (!exe) throw new Error("没找到 Chrome 或微软 Edge 浏览器，无法执行小红书自动关注。");
  const dir = profileDir || path.join(os.tmpdir(), `xhs-follow-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const isTemp = !profileDir;
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.unlinkSync(path.join(dir, "DevToolsActivePort"));
  } catch {
    /* 本来就没有 */
  }
  const child = spawn(
    exe,
    [
      "--headless=new",
      "--mute-audio",
      `--user-data-dir=${dir}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-blink-features=AutomationControlled",
      "--window-size=1280,900",
      "about:blank",
    ],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();

  let port = null;
  for (let i = 0; i < 60 && !port; i++) {
    await sleep(200);
    port = await xhsBrowserPort(dir);
  }
  if (!port) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    throw new Error("小红书后台关注浏览器启动超时。");
  }

  let pageCdp = null;
  try {
    const pages = (await fetchJson(`http://127.0.0.1:${port}/json/list`)).filter((t) => t.type === "page");
    const page = pages[0];
    if (!page) throw new Error("小红书后台浏览器没有可用页面。");
    pageCdp = await openCdp(page.webSocketDebuggerUrl);
    await pageCdp.send("Network.enable");
    await pageCdp.send("Page.enable");
    await pageCdp.send("Network.setCookies", { cookies });
    await pageCdp.send("Page.navigate", { url: targetUrl });

    let state = null;
    for (let i = 0; i < 24; i++) {
      await sleep(450);
      state = await pageCdp.evaluate(`(() => {
        const href = location.href || "";
        const title = document.title || "";
        const bodyText = (document.body?.innerText || "").slice(0, 1200);
        if (/captcha|website-login/.test(href) || /验证/.test(title) || document.querySelector('#captcha_container, .captcha-modal, [class*="captcha"]')) {
          return { status: "verify" };
        }
        if (/扫码登录|登录后查看/.test(bodyText) && !document.querySelector('.user-info, .info-part, .user-nickname')) {
          return { status: "login" };
        }
        const vis = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 20 && r.height > 16 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0;
        };
        const btns = [...document.querySelectorAll("button, .follow-button, [class*='follow']")].filter((el) => {
          if (!vis(el)) return false;
          const r = el.getBoundingClientRect();
          if (r.top < 40 || r.top > 520) return false;
          const t = (el.innerText || "").replace(/\\s+/g, "").trim();
          return /^(关注|\\+关注|回关|已关注|互相关注)$/.test(t);
        });
        if (!btns.length) return { status: "loading" };
        const btn = btns[0];
        const text = (btn.innerText || "").replace(/\\s+/g, "").trim();
        if (/^(已关注|互相关注)$/.test(text)) return { status: "already", text };
        const r = btn.getBoundingClientRect();
        return { status: "ready", text, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      if (state && state.status !== "loading") break;
    }

    if (state?.status === "verify") {
      const e = new Error("小红书弹出安全验证（verification_required），已暂停队列避免风控。");
      e.code = "verification_required";
      throw e;
    }
    if (state?.status === "login") {
      const e = new Error("小红书登录已失效（login_required），请重新扫码。");
      e.code = "login_required";
      throw e;
    }
    if (state?.status === "already") return { ok: true, already: true };
    if (state?.status !== "ready") {
      throw new Error("未在小红书主页找到关注按钮（可能主页受限或加载超时）。");
    }

    await pageCdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: state.x, y: state.y });
    await sleep(80);
    await pageCdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: state.x, y: state.y, button: "left", clickCount: 1 });
    await sleep(60);
    await pageCdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: state.x, y: state.y, button: "left", clickCount: 1 });

    for (let i = 0; i < 10; i++) {
      await sleep(350);
      const after = await pageCdp.evaluate(`(() => {
        const href = location.href || "";
        const txt = (document.body?.innerText || "").slice(0, 1200);
        if (/captcha/.test(href) || document.querySelector('#captcha_container, .captcha-modal, [class*="captcha"]')) return { status: "verify" };
        if (/频繁|限流|操作过于频繁/.test(txt)) return { status: "limited" };
        const done = [...document.querySelectorAll("button, .follow-button, [class*='follow']")].some((el) => {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0 || r.top > 520) return false;
          return /^(已关注|互相关注)$/.test((el.innerText || "").replace(/\\s+/g, "").trim());
        });
        return done ? { status: "followed" } : { status: "waiting" };
      })()`);
      if (after?.status === "verify") {
        const e = new Error("小红书弹出安全验证（verification_required），已暂停队列避免风控。");
        e.code = "verification_required";
        throw e;
      }
      if (after?.status === "limited") throw new Error("小红书提示操作频繁，已触发限流熔断。");
      if (after?.status === "followed") return { ok: true, already: false };
    }
    throw new Error("点击关注后页面未确认已关注状态。");
  } finally {
    try {
      pageCdp?.close();
    } catch {
      /* ignore */
    }
    try {
      const version = await fetchJson(`http://127.0.0.1:${port}/json/version`, 1500);
      const b = await openCdp(version.webSocketDebuggerUrl);
      await b.send("Browser.close").catch(() => {});
      b.close();
    } catch {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    }
    if (isTemp) {
      await sleep(300);
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * 抖音登录状态（快）：直接看后台浏览器里有没有登录 cookie（sessionid）。
 * dy auth status 在页面停在验证码中间页时会误报「未登录」，所以以 cookie 为准；
 * 同时告诉前端页面是不是卡在验证码上。浏览器没开时返回 null，由调用方退回 dy 自己查。
 */
export async function dyLoginByCookie(home = DY_HOME) {
  const port = await dyBrowserPort(home);
  if (!port) return null;
  const version = await fetchJson(`http://127.0.0.1:${port}/json/version`);
  const cdp = await openCdp(version.webSocketDebuggerUrl);
  let cookies = [];
  try {
    ({ cookies = [] } = await cdp.send("Storage.getCookies"));
  } finally {
    cdp.close();
  }
  const authenticated = cookies.some((c) => /douyin\.com/.test(c.domain) && /^sessionid(_ss)?$/.test(c.name) && c.value);
  let verificationRequired = false;
  try {
    const pages = (await fetchJson(`http://127.0.0.1:${port}/json/list`)).filter((t) => t.type === "page");
    verificationRequired = pages.some((t) => /验证码/.test(t.title || "") || /captcha|verify/i.test(t.url || ""));
  } catch {
    /* 读不到页面不影响登录判断 */
  }
  return { ok: true, authenticated, verificationRequired, loginRequired: !authenticated, source: "cookie" };
}
