import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { which, spawnSafe, runCliSafe, killProcessTree } from "../../lib/exec-safe.mjs";

const SERVER_KEY = "ai-lead-radar";
const MAGPIE_BASE = "http://127.0.0.1:3425";
const OLLAMA_BASE = "http://127.0.0.1:11434";

function slash(p) {
  return String(p || "").replace(/\\/g, "/");
}

function nowStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function resolveTraeConfigPath() {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  if (process.platform === "win32") {
    const cnDir = path.join(appData, "Trae CN");
    const enDir = path.join(appData, "Trae");
    if (fs.existsSync(cnDir)) return { configPath: path.join(cnDir, "User", "mcp.json"), detectDir: cnDir, label: "Trae（国内版）" };
    if (fs.existsSync(enDir)) return { configPath: path.join(enDir, "User", "mcp.json"), detectDir: enDir, label: "Trae" };
    return { configPath: path.join(cnDir, "User", "mcp.json"), detectDir: cnDir, label: "Trae（国内版）" };
  }
  const macBase = path.join(home, "Library", "Application Support");
  const cnDir = path.join(macBase, "Trae CN");
  const enDir = path.join(macBase, "Trae");
  if (fs.existsSync(cnDir)) return { configPath: path.join(cnDir, "User", "mcp.json"), detectDir: cnDir, label: "Trae（国内版）" };
  return { configPath: path.join(enDir, "User", "mcp.json"), detectDir: enDir, label: "Trae" };
}

function resolveCodexConfigPath() {
  const codexHome = process.env.CODEX_HOME ? path.resolve(process.env.CODEX_HOME) : path.join(os.homedir(), ".codex");
  return { configPath: path.join(codexHome, "config.toml"), detectDir: codexHome };
}

function resolveClaudeDesktopConfigPath() {
  const home = os.homedir();
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const dir = path.join(appData, "Claude");
    return { configPath: path.join(dir, "claude_desktop_config.json"), detectDir: dir };
  }
  if (process.platform === "darwin") {
    const dir = path.join(home, "Library", "Application Support", "Claude");
    return { configPath: path.join(dir, "claude_desktop_config.json"), detectDir: dir };
  }
  const dir = path.join(home, ".config", "Claude");
  return { configPath: path.join(dir, "claude_desktop_config.json"), detectDir: dir };
}

export function getMcpClientDefs() {
  const home = os.homedir();
  const codex = resolveCodexConfigPath();
  const trae = resolveTraeConfigPath();
  const claudeDesktop = resolveClaudeDesktopConfigPath();
  return [
    {
      id: "workbuddy",
      name: "WorkBuddy（腾讯）",
      ico: "WB",
      icoClass: "wb",
      format: "json",
      detectDir: path.join(home, ".workbuddy"),
      configPath: path.join(home, ".workbuddy", "mcp.json"),
      tip: "重启 WorkBuddy，在左侧「连接器」里点一次「信任」即连通",
      shortSub: "重启并在「连接器」点一次信任",
    },
    {
      id: "trae",
      name: trae.label,
      ico: "TR",
      icoClass: "tr",
      format: "json",
      detectDir: trae.detectDir,
      configPath: trae.configPath,
      tip: "重启 Trae 并在 MCP 列表确认启用即生效",
      shortSub: "自动合并写入 User/mcp.json",
    },
    {
      id: "cursor",
      name: "Cursor",
      ico: "CU",
      icoClass: "cu",
      format: "json",
      detectDir: path.join(home, ".cursor"),
      configPath: path.join(home, ".cursor", "mcp.json"),
      tip: "在 Cursor 设置 → MCP 刷新并启用即生效",
      shortSub: "自动合并写入 .cursor/mcp.json",
    },
    {
      id: "claude",
      name: "Claude Code",
      ico: "CC",
      icoClass: "cc",
      format: "json",
      detectDir: path.join(home, ".claude"),
      configPath: path.join(home, ".claude.json"),
      tip: "新开一次 Claude Code 会话即生效",
      shortSub: "自动合并写入 .claude.json",
    },
    {
      id: "claude-desktop",
      name: "Claude Desktop",
      ico: "CD",
      icoClass: "cd",
      format: "json",
      detectDir: claudeDesktop.detectDir,
      configPath: claudeDesktop.configPath,
      tip: "重启 Claude Desktop 后在工具列表即可看到 9 个工具",
      shortSub: "自动合并写入 claude_desktop_config.json",
    },
    {
      id: "codex",
      name: "Codex",
      ico: "CX",
      icoClass: "cx",
      format: "toml",
      detectDir: codex.detectDir,
      configPath: codex.configPath,
      tip: "重启 Codex 或新开会话即生效",
      shortSub: "自动合并写入 config.toml",
    },
    {
      id: "windsurf",
      name: "Windsurf",
      ico: "WS",
      icoClass: "ws",
      format: "json",
      detectDir: path.join(home, ".codeium", "windsurf"),
      configPath: path.join(home, ".codeium", "windsurf", "mcp_config.json"),
      tip: "在 Windsurf MCP 面板点刷新即生效",
      shortSub: "自动合并写入 windsurf/mcp_config.json",
    },
    {
      id: "gemini-cli",
      name: "Gemini CLI",
      ico: "GM",
      icoClass: "gm",
      format: "json",
      detectDir: path.join(home, ".gemini"),
      configPath: path.join(home, ".gemini", "settings.json"),
      tip: "新开一次 Gemini CLI 会话即自动加载 MCP",
      shortSub: "自动合并写入 .gemini/settings.json",
    },
    {
      id: "antigravity",
      name: "Antigravity",
      ico: "AG",
      icoClass: "ag",
      format: "json",
      detectDir: path.join(home, ".gemini", "antigravity"),
      configPath: path.join(home, ".gemini", "antigravity", "mcp_config.json"),
      tip: "刷新 MCP 服务列表或重启窗口即生效",
      shortSub: "自动合并写入 mcp_config.json",
    },
  ];
}

function isJsonConnected(configPath) {
  if (!fs.existsSync(configPath)) return false;
  try {
    const j = JSON.parse(fs.readFileSync(configPath, "utf8"));
    return Boolean(j?.mcpServers?.[SERVER_KEY] || j?.mcpServers?.ai_lead_radar);
  } catch {
    return false;
  }
}

function isTomlConnected(configPath) {
  if (!fs.existsSync(configPath)) return false;
  try {
    const text = fs.readFileSync(configPath, "utf8");
    return /^\s*\[mcp_servers\.(?:"ai-lead-radar"|ai-lead-radar|ai_lead_radar)\]\s*$/m.test(text);
  } catch {
    return false;
  }
}

function backupFileIfExists(filePath) {
  if (!fs.existsSync(filePath)) return "";
  const bak = `${filePath}.bak-${nowStamp()}`;
  fs.copyFileSync(filePath, bak);
  return bak;
}

/** 原子合并写入 JSON 类 MCP 配置，绝不覆盖已有字段和其他 mcpServers */
export function mergeJsonMcpConfig(configPath, serverPath, command = "node") {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const backupPath = backupFileIfExists(configPath);
  let data = {};
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, "utf8").trim();
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (err) {
        throw new Error(`原有配置文件不是合法 JSON（${path.basename(configPath)}），为防损坏已中止写入：${err.message}`);
      }
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) data = {};
  if (!data.mcpServers || typeof data.mcpServers !== "object" || Array.isArray(data.mcpServers)) {
    data.mcpServers = {};
  }
  data.mcpServers[SERVER_KEY] = { command, args: [slash(serverPath)] };
  const tmp = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, configPath);
  return { configPath, backupPath };
}

/** 安全合并写入 Codex config.toml 的 [mcp_servers.ai_lead_radar] 节 */
export function mergeTomlMcpConfig(configPath, serverPath, command = "node") {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const backupPath = backupFileIfExists(configPath);
  const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  const escapedCmd = JSON.stringify(command);
  const escapedArg = JSON.stringify(slash(serverPath));
  const block = `[mcp_servers.ai_lead_radar]\ncommand = ${escapedCmd}\nargs = [${escapedArg}]\n`;

  const lines = existing ? existing.split(/\r?\n/) : [];
  const out = [];
  let skipping = false;
  let replaced = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\[/.test(trimmed)) {
      if (/^\[mcp_servers\.(?:"ai-lead-radar"|ai-lead-radar|ai_lead_radar)(?:\.|\])/.test(trimmed)) {
        if (!replaced) {
          out.push(block.trimEnd());
          replaced = true;
        }
        skipping = true;
        continue;
      }
      skipping = false;
    }
    if (!skipping) out.push(line);
  }
  if (!replaced) {
    if (out.length && out[out.length - 1].trim() !== "") out.push("");
    out.push(block.trimEnd());
  }
  const tmp = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${out.join("\n").replace(/\n*$/, "\n")}`, "utf8");
  fs.renameSync(tmp, configPath);
  return { configPath, backupPath };
}

export function buildUnifiedMcpPrompt({ rootDir, serverPath, nodePath }) {
  const srv = slash(serverPath || path.join(rootDir, "src", "mcp", "server.mjs"));
  const node = slash(nodePath || process.execPath);
  return [
    "请把本机的「AI 获客雷达」接成你的 MCP 工具（本地运行，无需 API Key）：",
    `- 服务名：${SERVER_KEY}`,
    `- 启动命令：node "${srv}"（如果找不到 node 就用 "${node}"）`,
    "请按你自己的配置文件格式自动合并写入（先备份原文件，绝不要覆盖我已有的其他 MCP 服务）。",
    "接好后请调用 radar_get_status，告诉我工作台里目前有多少作品、评论和客户；以后我让你搜作品、采评论、用你的大模型挑客户并把草稿写回工作台「待你确认」时，直接用这套工具。",
  ].join("\n");
}

export function detectMcpClients({ rootDir }) {
  const serverPath = slash(path.join(rootDir, "src", "mcp", "server.mjs"));
  return getMcpClientDefs().map((def) => {
    const installed = fs.existsSync(def.configPath) || fs.existsSync(def.detectDir);
    const connected = def.format === "toml" ? isTomlConnected(def.configPath) : isJsonConnected(def.configPath);
    return {
      id: def.id,
      name: def.name,
      ico: def.ico,
      icoClass: def.icoClass,
      format: def.format,
      configPath: def.configPath,
      installed,
      connected,
      tip: def.tip,
      shortSub: connected ? "已写入配置 · " + def.tip : installed ? "已检测到客户端 · " + def.shortSub : "未检测到安装目录（仍可写入配置）",
      serverPath,
    };
  });
}

export function installMcpClient(clientId, { rootDir, useFullNodePath = false } = {}) {
  const def = getMcpClientDefs().find((c) => c.id === clientId);
  if (!def) throw new Error(`不支持的客户端：${clientId}`);
  const serverPath = path.join(rootDir, "src", "mcp", "server.mjs");
  const command = useFullNodePath ? slash(process.execPath) : "node";
  const res =
    def.format === "toml"
      ? mergeTomlMcpConfig(def.configPath, serverPath, command)
      : mergeJsonMcpConfig(def.configPath, serverPath, command);
  return {
    ok: true,
    clientId: def.id,
    name: def.name,
    configPath: res.configPath,
    backupPath: res.backupPath,
    tip: def.tip,
    connected: true,
  };
}

async function probeMagpieQuick() {
  try {
    const resp = await fetch(`${MAGPIE_BASE}/v1/models`, { signal: AbortSignal.timeout(2200) });
    if (!resp.ok) return { ok: false, models: [] };
    const json = await resp.json().catch(() => null);
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
    const models = [...new Set(list.map((m) => (typeof m === "string" ? m : m?.id || m?.name)).filter(Boolean).map(String))].sort();
    return { ok: true, models };
  } catch {
    return { ok: false, models: [] };
  }
}

async function probeOllamaQuick() {
  try {
    const resp = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!resp.ok) return { ok: false, models: [] };
    const json = await resp.json().catch(() => null);
    const models = (json?.models || []).map((m) => m?.name).filter(Boolean);
    return { ok: true, models };
  } catch {
    return { ok: false, models: [] };
  }
}

const AUTH_ERR_RE = /authentication required|not logged in|please use \/login|please.*login|login required|unauthorized|unauthenticated|sign in to your account/i;

const LOGIN_SPECS = {
  codebuddy: {
    id: "codebuddy",
    name: "腾讯 WorkBuddy",
    cmd: "codebuddy",
    pkg: "@tencent-ai/codebuddy-code",
    loginSlash: "/login",
    probeArgs: ["-p", "--output-format", "text"],
    probeInput: "Reply OK",
    defaultModels: ["hy4-preview", "deepseek-v4.1-flash", "glm-5.3", "kimi-k3-2", "minimax-m3-pay", "deepseek-v4-pro"],
    defaultUrl: "https://copilot.tencent.com",
    method: "微信扫码登录",
  },
  qwen: {
    id: "qwen",
    name: "通义千问 Qwen",
    cmd: "qwen",
    pkg: "@qwen-code/qwen-code@latest",
    loginSlash: "/auth",
    probeArgs: ["-p", "Reply OK"],
    probeInput: "",
    defaultModels: ["qwen3.5-plus", "qwen3-coder-plus", "qwen-max"],
    defaultUrl: "https://chat.qwen.ai",
    method: "网页扫码登录",
  },
  kimi: {
    id: "kimi",
    name: "月之暗面 Kimi",
    cmd: "kimi",
    pkg: "@moonshot-ai/kimi-code",
    loginSlash: "/login",
    probeArgs: ["--print"],
    probeInput: "Reply OK",
    defaultModels: ["kimi-k2.8", "kimi-k2.6"],
    defaultUrl: "https://code.kimi.com",
    method: "网页授权登录",
  },
};

const activeLogins = new Map();
const verifiedLogins = new Set();
const probeState = new Map();
let codebuddyAcpCache = { at: 0, loggedIn: false, models: [], currentModel: "" };
let codebuddyAcpInflight = null;

/** 零积分、秒级读取腾讯 WorkBuddy 当前登录账号真实开放的全部内置模型与登录态 */
export async function probeCodebuddyAcp({ cwd = process.cwd(), force = false, timeout = 8000 } = {}) {
  if (!which("codebuddy")) {
    verifiedLogins.delete("codebuddy");
    codebuddyAcpCache = { at: Date.now(), loggedIn: false, models: [], currentModel: "" };
    return codebuddyAcpCache;
  }
  if (!force && codebuddyAcpCache.at && Date.now() - codebuddyAcpCache.at < 300_000) {
    return codebuddyAcpCache;
  }
  if (codebuddyAcpInflight) return codebuddyAcpInflight;

  codebuddyAcpInflight = new Promise((resolve) => {
    const child = spawnSafe("codebuddy", ["--acp"], { stdio: ["pipe", "pipe", "pipe"] });
    let buf = "";
    let done = false;
    let initSent = false;

    const finish = (res, { cache = true } = {}) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.pid) killProcessTree(child.pid);
      if (res.loggedIn) verifiedLogins.add("codebuddy");
      else if (cache) verifiedLogins.delete("codebuddy");
      const next = { at: cache ? Date.now() : 0, ...res };
      if (cache) codebuddyAcpCache = next;
      codebuddyAcpInflight = null;
      resolve(next);
    };

    const timer = setTimeout(() => {
      finish(
        { loggedIn: verifiedLogins.has("codebuddy"), models: codebuddyAcpCache.models || [], currentModel: codebuddyAcpCache.currentModel || "" },
        { cache: false },
      );
    }, timeout);

    const extractModels = (msg) => {
      const opts = msg?.params?.update?.configOptions || msg?.result?.configOptions || [];
      if (!Array.isArray(opts)) return null;
      const modelOpt = opts.find((o) => o?.id === "model" && Array.isArray(o?.options));
      if (!modelOpt) return null;
      const models = [...new Set(modelOpt.options.map((m) => String(m?.value || "").trim()).filter(Boolean))];
      return { models, currentModel: String(modelOpt.currentValue || models[0] || "") };
    };

    child.stdout?.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (msg.id === 1 && !initSent) {
          initSent = true;
          try {
            child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd, mcpServers: [] } })}\n`);
          } catch {
            finish({ loggedIn: false, models: [], currentModel: "" });
          }
          continue;
        }
        const extracted = extractModels(msg);
        if (extracted && extracted.models.length) {
          finish({ loggedIn: true, models: extracted.models, currentModel: extracted.currentModel });
          return;
        }
        if (msg.id === 2) {
          if (msg.error) {
            finish({ loggedIn: false, models: [], currentModel: "" });
          } else {
            finish({ loggedIn: true, models: codebuddyAcpCache.models || [], currentModel: codebuddyAcpCache.currentModel || "" });
          }
          return;
        }
      }
    });

    child.on("error", () => finish({ loggedIn: false, models: [], currentModel: "" }));
    child.on("close", () => {
      if (!done) finish({ loggedIn: false, models: [], currentModel: "" });
    });

    try {
      child.stdin?.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "ai-lead-radar", version: "1.0.0" } },
        })}\n`,
      );
    } catch {
      finish({ loggedIn: false, models: [], currentModel: "" });
    }
  });
  return codebuddyAcpInflight;
}

/** 后台节流探活：服务重启后不用用户重新点检测，已登录的号会自动恢复绿灯 */
function backgroundProbe(provider) {
  if (provider === "codebuddy") return;
  const spec = LOGIN_SPECS[provider];
  if (!spec || !which(spec.cmd) || verifiedLogins.has(provider)) return;
  const st = probeState.get(provider) || { at: 0, running: false };
  if (st.running || Date.now() - st.at < 60_000) return;
  st.running = true;
  st.at = Date.now();
  probeState.set(provider, st);
  verifyAccountLogin(provider)
    .catch(() => {})
    .finally(() => {
      st.running = false;
    });
}

function stripAnsi(s) {
  return String(s || "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function openExternalUrlSafe(url) {
  if (!/^https:\/\/[^\s"'<>]+$/i.test(url)) return false;
  try {
    if (process.platform === "win32") {
      const child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
        windowsHide: true,
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return true;
    }
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(opener, [url], { detached: true, stdio: "ignore" });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** 腾讯 WorkBuddy 专用：通过官方标准 ACP 协议无黑框拉起微信扫码浏览器页，扫完自动回调成功 */
function launchCodebuddyAcpAuth(task, spec) {
  if (activeLogins.get(spec.id) !== task) return;
  task.phase = "authorizing";
  task.progress = 72;
  task.message = "正在唤起腾讯官方微信扫码页（无黑框），请稍候…";

  const child = spawnSafe(spec.cmd, ["--acp"], { stdio: ["pipe", "pipe", "pipe"] });
  task.child = child;
  let buf = "";
  let authSent = false;

  const inspectUrl = (raw) => {
    const clean = stripAnsi(raw);
    const m = /https:\/\/[^\s"'<>)\]]+/i.exec(clean);
    if (m && !task.authUrl) {
      task.authUrl = m[0].replace(/[.,;]+$/, "");
    }
  };

  child.stdout?.on("data", (chunk) => {
    if (activeLogins.get(spec.id) !== task) return;
    const text = chunk.toString("utf8");
    inspectUrl(text);
    buf += text;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (msg.id === 1 && !authSent) {
        authSent = true;
        const methods = Array.isArray(msg.result?.authMethods) ? msg.result.authMethods : [];
        const picked =
          methods.find((m) => m?.id === "internal") ||
          methods.find((m) => /wechat|微信/i.test(String(m?.name || ""))) ||
          methods.find((m) => m?.id === "external") ||
          { id: "internal" };
        task.progress = 82;
        task.message = "已打开腾讯官方微信扫码页，请在浏览器扫码并点「同意授权」（扫完此处自动变绿）…";
        try {
          child.stdin?.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "authenticate", params: { methodId: picked.id } })}\n`,
          );
        } catch (err) {
          task.phase = "error";
          task.error = `发送微信登录指令失败：${err.message}`;
          task.message = task.error;
          cleanupLoginTask(task);
        }
      } else if (msg.id === 2) {
        if (msg.error) {
          const detail = msg.error?.data?.details || msg.error?.message || "未完成授权";
          task.phase = "error";
          task.error = `微信扫码登录未完成：${detail}`;
          task.message = task.error;
          cleanupLoginTask(task);
        } else {
          verifiedLogins.add(spec.id);
          task.phase = "done";
          task.progress = 100;
          task.error = "";
          task.message = `${spec.name} 微信扫码登录成功，已自动拉取账号内置模型！`;
          cleanupLoginTask(task);
          probeCodebuddyAcp({ force: true }).catch(() => {});
        }
      }
    }
  });

  child.stderr?.on("data", (chunk) => {
    if (activeLogins.get(spec.id) !== task) return;
    inspectUrl(chunk.toString("utf8"));
  });

  child.on("error", (err) => {
    if (activeLogins.get(spec.id) !== task || task.phase === "done") return;
    task.phase = "error";
    task.error = `启动腾讯官方登录失败：${err.message}`;
    task.message = task.error;
    cleanupLoginTask(task);
  });

  child.on("close", (code) => {
    if (activeLogins.get(spec.id) !== task || task.phase === "done" || task.phase === "error") return;
    if (code === 0 && verifiedLogins.has(spec.id)) {
      task.phase = "done";
      task.progress = 100;
      task.message = `${spec.name} 登录成功！`;
      cleanupLoginTask(task);
    } else {
      task.phase = "authorizing";
      task.progress = 80;
      task.message = "请确认浏览器里已完成微信扫码并点「同意授权」，完成后点下方「我已完成扫码，立即检测」。";
    }
  });

  try {
    child.stdin?.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "ai-lead-radar", version: "1.0.0" } },
      })}\n`,
    );
  } catch (err) {
    task.phase = "error";
    task.error = `初始化官方登录失败：${err.message}`;
    task.message = task.error;
    cleanupLoginTask(task);
  }
}

/** 通用无黑框网页授权（Qwen / Kimi）：后台静默尝试抓取 OAuth 链接并自动打开浏览器，绝不弹黑框 */
function launchSilentWebAuth(task, spec) {
  if (activeLogins.get(spec.id) !== task) return;
  task.phase = "authorizing";
  task.progress = 76;
  task.message = `正在无黑框唤起 ${spec.name} 官方授权页…`;
  const args = spec.id === "kimi" ? ["login"] : [];
  const child = spawnSafe(spec.cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
  task.child = child;
  let opened = false;
  const onOut = (chunk) => {
    if (activeLogins.get(spec.id) !== task) return;
    const text = stripAnsi(chunk.toString("utf8"));
    const m = /https:\/\/[^\s"'<>)\]]+/i.exec(text);
    if (m && !task.authUrl) {
      task.authUrl = m[0].replace(/[.,;]+$/, "");
      task.progress = 84;
      if (!opened) {
        opened = true;
        openExternalUrlSafe(task.authUrl);
      }
      task.message = `已打开 ${spec.name} 官方授权页，请在浏览器完成登录并点下方「我已完成扫码，立即检测」。`;
    }
  };
  child.stdout?.on("data", onOut);
  child.stderr?.on("data", onOut);
  child.on("close", () => {
    if (activeLogins.get(spec.id) !== task || task.phase === "done") return;
    if (!task.authUrl) {
      task.authUrl = spec.defaultUrl;
      task.message = `组件已就绪（无黑框）：若浏览器未自动打开，请点下方链接或在终端运行 ${spec.cmd} 输入 ${spec.loginSlash} 完成授权，再点「立即检测」。`;
    }
  });
}

export async function verifyAccountLogin(provider) {
  const spec = LOGIN_SPECS[provider];
  if (!spec) throw new Error(`不支持验证该渠道：${provider}`);
  const task = activeLogins.get(provider);
  if (!which(spec.cmd)) {
    verifiedLogins.delete(provider);
    return {
      ok: true,
      provider,
      phase: task?.phase || "idle",
      progress: task?.progress || 0,
      message: task?.phase === "installing" ? task.message : `${spec.name} 官方组件还没装好，请稍候或重试。`,
      authUrl: "",
      installed: false,
      loggedIn: false,
      error: "",
    };
  }
  if (provider === "codebuddy") {
    const acp = await probeCodebuddyAcp({ force: true, timeout: 10_000 });
    if (acp.loggedIn) {
      const msg = `${spec.name} 已连通（拉取到 ${acp.models.length || spec.defaultModels.length} 个账号内置模型）！`;
      if (task) {
        task.phase = "done";
        task.progress = 100;
        task.message = msg;
        task.error = "";
        cleanupLoginTask(task);
      }
      return {
        ok: true,
        provider,
        phase: "done",
        progress: 100,
        message: msg,
        authUrl: "",
        installed: true,
        loggedIn: true,
        error: "",
      };
    }
    const tip = "还没检测到登录完成：请确认已在浏览器完成微信扫码并点「同意授权」，再点一次检测。";
    if (task) {
      task.phase = "authorizing";
      task.progress = 78;
      task.message = tip;
    }
    return {
      ok: true,
      provider,
      phase: "authorizing",
      progress: 78,
      message: tip,
      authUrl: "",
      installed: true,
      loggedIn: false,
      error: "",
    };
  }
  try {
    const { code, stdout, stderr } = await runCliSafe(spec.cmd, spec.probeArgs, {
      input: spec.probeInput,
      timeout: 18_000,
    });
    const out = String(stdout || "").trim();
    const err = String(stderr || "").trim();
    const authFailed = AUTH_ERR_RE.test(err) || AUTH_ERR_RE.test(out);
    if (!authFailed && code === 0 && out.length > 0) {
      verifiedLogins.add(provider);
      if (task) {
        task.phase = "done";
        task.progress = 100;
        task.message = `${spec.name} 真机验证通过，已连通内置模型！`;
        task.error = "";
        cleanupLoginTask(task);
      }
      return {
        ok: true,
        provider,
        phase: "done",
        progress: 100,
        message: `${spec.name} 真机验证通过，已连通内置模型！`,
        authUrl: "",
        installed: true,
        loggedIn: true,
        error: "",
      };
    }
    verifiedLogins.delete(provider);
    const tip = `还没检测到登录完成：请确认已在浏览器完成扫码并点「同意授权」，再点一次检测。`;
    if (task) {
      task.phase = "authorizing";
      task.progress = 78;
      task.message = tip;
    }
    return {
      ok: true,
      provider,
      phase: "authorizing",
      progress: 78,
      message: tip,
      authUrl: "",
      installed: true,
      loggedIn: false,
      error: "",
    };
  } catch (error) {
    verifiedLogins.delete(provider);
    const tip = `登录检测超时或未完成（${error.message}），请确认扫码授权后再点一次检测。`;
    if (task) {
      task.phase = "authorizing";
      task.progress = 78;
      task.message = tip;
    }
    return {
      ok: true,
      provider,
      phase: "authorizing",
      progress: 78,
      message: tip,
      authUrl: "",
      installed: true,
      loggedIn: false,
      error: "",
    };
  }
}

function cleanupLoginTask(task) {
  if (!task) return;
  if (task.pollTimer) {
    clearInterval(task.pollTimer);
    task.pollTimer = null;
  }
  if (task.child?.pid) {
    killProcessTree(task.child.pid);
    task.child = null;
  }
}

function publicLoginState(task, provider) {
  const spec = LOGIN_SPECS[provider];
  const installed = spec ? Boolean(which(spec.cmd)) : false;
  const loggedIn = Boolean(installed && verifiedLogins.has(provider));
  if (!task) {
    return {
      ok: true,
      provider,
      phase: loggedIn ? "done" : "idle",
      progress: loggedIn ? 100 : 0,
      message: loggedIn ? `${spec?.name || provider} 已登录` : "未开始登录",
      authUrl: "",
      installed,
      loggedIn,
      error: "",
    };
  }
  return {
    ok: true,
    provider: task.provider,
    phase: task.phase,
    progress: task.progress,
    message: task.message,
    authUrl: task.authUrl || "",
    installed,
    loggedIn: task.phase === "done" || loggedIn,
    error: task.error || "",
  };
}

/** 后台静默安装官方组件（带跳秒计时防假死），装完弹出交互登录窗引导 /login 或 /auth 扫码 */
export function startAccountLogin(provider) {
  const spec = LOGIN_SPECS[provider];
  if (!spec) throw new Error(`不支持一键登录该渠道：${provider}`);

  const prev = activeLogins.get(provider);
  if (prev) cleanupLoginTask(prev);

  const task = {
    provider,
    phase: "preparing",
    progress: 16,
    message: `正在检查 ${spec.name} 官方登录组件…`,
    authUrl: "",
    error: "",
    child: null,
    pollTimer: null,
    startedAt: Date.now(),
  };
  activeLogins.set(provider, task);

  const launchAuth = () => {
    if (activeLogins.get(provider) !== task) return;
    if (task.pollTimer) {
      clearInterval(task.pollTimer);
      task.pollTimer = null;
    }
    if (provider === "codebuddy") {
      launchCodebuddyAcpAuth(task, spec);
    } else {
      launchSilentWebAuth(task, spec);
    }
  };

  if (which(spec.cmd)) {
    launchAuth();
  } else {
    task.phase = "installing";
    task.progress = 22;
    task.message = `首次使用，后台正在静默准备 ${spec.name} 官方组件（通常需 30–60 秒，请勿关闭）…`;
    task.pollTimer = setInterval(() => {
      if (activeLogins.get(provider) !== task || task.phase !== "installing") {
        clearInterval(task.pollTimer);
        task.pollTimer = null;
        return;
      }
      const sec = Math.max(1, Math.round((Date.now() - task.startedAt) / 1000));
      task.progress = Math.min(64, 22 + Math.floor(sec * 0.8));
      task.message = `首次使用，后台正在静默下载 ${spec.name} 官方组件（已耗时 ${sec} 秒，通常需 30–60 秒）…`;
    }, 2000);

    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
    const installer = spawnSafe(npmCmd, ["install", "-g", spec.pkg, "--no-fund", "--no-audit"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    task.child = installer;
    let errTail = "";
    installer.stderr?.on("data", (d) => {
      errTail = `${errTail}${d.toString("utf8")}`.slice(-400);
    });
    installer.on("error", (err) => {
      if (activeLogins.get(provider) !== task) return;
      task.phase = "error";
      task.error = `自动安装官方组件失败：${err.message}`;
      task.message = task.error;
      cleanupLoginTask(task);
    });
    installer.on("close", (code) => {
      if (activeLogins.get(provider) !== task) return;
      task.child = null;
      if (task.pollTimer) {
        clearInterval(task.pollTimer);
        task.pollTimer = null;
      }
      if (code === 0 && which(spec.cmd)) {
        task.progress = 68;
        task.message = `${spec.name} 官方组件已就绪，正在弹出登录窗口…`;
        launchAuth();
      } else {
        task.phase = "error";
        task.error = `官方组件下载未完成（退出码 ${code}），请检查网络后点重试。${errTail ? `（${errTail.trim().split("\n").slice(-1)[0]}）` : ""}`;
        task.message = task.error;
        cleanupLoginTask(task);
      }
    });
  }

  return publicLoginState(task, provider);
}

export function getAccountLoginStatus(provider) {
  const spec = LOGIN_SPECS[provider];
  if (!spec) throw new Error(`不支持查询该渠道：${provider}`);
  const task = activeLogins.get(provider);
  return publicLoginState(task, provider);
}

export function cancelAccountLogin(provider) {
  const task = activeLogins.get(provider);
  if (task) {
    cleanupLoginTask(task);
    activeLogins.delete(provider);
  }
  return { ok: true, provider };
}

/** 扫描本机免填 API Key 可用的 AI 大脑：7 主卡（WorkBuddy / 通义千问 / Kimi / Ollama / Antigravity / Claude Code / Codex）+ 折叠高级（本机兼容网关） */
export async function detectLocalBrains(settings = {}, { force = false } = {}) {
  const [magpie, ollama, cbAcp] = await Promise.all([
    probeMagpieQuick(),
    probeOllamaQuick(),
    probeCodebuddyAcp({ force, timeout: force ? 12000 : 11000 }),
  ]);
  const hasCodebuddy = Boolean(which("codebuddy"));
  const cbLoggedIn = Boolean(hasCodebuddy && cbAcp.loggedIn);
  const hasQwen = Boolean(which("qwen"));
  const qwenLoggedIn = hasQwen && verifiedLogins.has("qwen");
  const hasKimi = Boolean(which("kimi"));
  const kimiLoggedIn = hasKimi && verifiedLogins.has("kimi");
  for (const p of ["qwen", "kimi"]) backgroundProbe(p);
  const hasAgy = Boolean(which("agy"));
  const hasCodex = Boolean(which("codex"));
  const hasClaude = Boolean(which("claude"));

  const mode = settings.aiMode || "auto";
  const apiBase = String(settings.apiBase || "").trim();
  const usingMagpie = (mode === "api" || mode === "auto") && apiBase.startsWith(MAGPIE_BASE);
  const cliModel = String(settings.cliModel || "").trim();
  const cbModels = cbAcp.models?.length ? cbAcp.models : LOGIN_SPECS.codebuddy.defaultModels;
  const cbActiveModel = cliModel && cbModels.includes(cliModel) ? cliModel : cbAcp.currentModel || cbModels[0];

  return [
    {
      id: "codebuddy",
      group: "main",
      recommended: true,
      authSupported: true,
      loginMethod: "微信扫码登录",
      name: "腾讯 WorkBuddy",
      ico: "微",
      icoClass: "wx",
      installed: hasCodebuddy,
      loggedIn: cbLoggedIn,
      ready: cbLoggedIn,
      active: mode === "codebuddy",
      activeModel: mode === "codebuddy" ? cbActiveModel : "",
      sub: cbLoggedIn
        ? `微信已授权 · 共享 WorkBuddy 同号额度（${cbModels.length} 个模型）${mode === "codebuddy" ? ` · ${cbActiveModel}` : ""}`
        : hasCodebuddy
          ? "官方组件已就绪，点按钮跳腾讯页微信扫码，原软件不掉线"
          : "点后跳腾讯官方页微信扫码 → 直接复用你 WorkBuddy 的免费/会员额度",
      models: cbModels,
      installPrompt:
        "请帮我在本机运行 npm install -g @tencent-ai/codebuddy-code 安装腾讯 WorkBuddy 同生态官方组件，装完后运行 codebuddy 引导我微信扫码登录。",
    },
    {
      id: "qwen",
      group: "main",
      authSupported: true,
      loginMethod: "网页扫码登录",
      name: "通义千问 Qwen",
      ico: "千",
      icoClass: "qw",
      installed: hasQwen,
      loggedIn: qwenLoggedIn,
      ready: qwenLoggedIn,
      active: mode === "qwen",
      activeModel: mode === "qwen" ? cliModel || LOGIN_SPECS.qwen.defaultModels[0] : "",
      sub: qwenLoggedIn
        ? "网页授权已连通 · 官方免费/套餐额度"
        : hasQwen
          ? "官方组件已就绪，点按钮跳阿里云页扫码/短信登录"
          : "点后跳阿里云官方页扫码或短信登录 → 直接复用官方额度，免买密钥",
      models: LOGIN_SPECS.qwen.defaultModels,
      installPrompt:
        "请帮我在本机运行 npm install -g @qwen-code/qwen-code@latest 安装通义千问官方组件，装完后运行 qwen 完成 Qwen OAuth 网页授权。",
    },
    {
      id: "kimi",
      group: "main",
      authSupported: true,
      loginMethod: "网页授权登录",
      name: "月之暗面 Kimi",
      ico: "K",
      icoClass: "km",
      installed: hasKimi,
      loggedIn: kimiLoggedIn,
      ready: kimiLoggedIn,
      active: mode === "kimi",
      activeModel: mode === "kimi" ? cliModel || LOGIN_SPECS.kimi.defaultModels[0] : "",
      sub: kimiLoggedIn
        ? "官方授权已连通 · 支持长评论批处理"
        : hasKimi
          ? "官方组件已就绪，点按钮跳 Kimi 官方页授权登录"
          : "点后跳 Kimi 官方页登录授权 → 直接复用账号额度，免买密钥",
      models: LOGIN_SPECS.kimi.defaultModels,
      installPrompt:
        "请帮我在本机运行 npm install -g @moonshot-ai/kimi-code 安装 Kimi 官方组件，装完后运行 kimi login 完成网页登录。",
    },
    {
      id: "ollama",
      group: "main",
      authSupported: false,
      name: "Ollama 本地免费模型",
      ico: "OL",
      icoClass: "ol",
      installed: ollama.ok,
      loggedIn: ollama.ok && ollama.models.length > 0,
      ready: ollama.ok && ollama.models.length > 0,
      active: mode === "ollama",
      activeModel: mode === "ollama" ? cliModel || ollama.models[0] || "" : "",
      sub: ollama.ok
        ? ollama.models.length
          ? `本地已运行 · ${ollama.models.slice(0, 2).join("、")}`
          : "Ollama 已运行，运行 ollama pull qwen2.5:7b 拉取模型即可用"
        : "断网免费跑 Qwen / DeepSeek 本地开源模型，零额度消耗",
      models: ollama.models,
      installPrompt:
        "请帮我安装 Ollama 本地大模型工具，并拉取一个适合中文的轻量模型（如 ollama pull qwen2.5:7b），装好后确认 http://127.0.0.1:11434 可以访问。",
    },
    {
      id: "antigravity",
      group: "main",
      authSupported: false,
      name: "Antigravity 反重力命令行",
      ico: "AG",
      icoClass: "ag",
      installed: hasAgy,
      loggedIn: hasAgy,
      ready: hasAgy,
      active: mode === "antigravity",
      sub: hasAgy ? "本机已安装 agy 命令行，复用已有账号额度且支持思考强度" : "未检测到 agy 命令，安装并登录 Antigravity CLI 后免填密钥",
      models: [],
      installPrompt: "请帮我检查本机是否安装 Antigravity CLI（agy），装好后运行 agy login 引导我完成登录。",
    },
    {
      id: "claude",
      group: "main",
      authSupported: false,
      name: "Claude Code 命令行",
      ico: "CC",
      icoClass: "cc",
      installed: hasClaude,
      loggedIn: hasClaude,
      ready: hasClaude,
      active: mode === "claude",
      sub: hasClaude ? "本机已安装，复用已有订阅免填 API Key" : "未检测到 claude 命令，开发者常用命令行通道",
      models: [],
      installPrompt: "请帮我安装 Claude Code CLI（npm install -g @anthropic-ai/claude-code），装好后引导我完成登录。",
    },
    {
      id: "codex",
      group: "main",
      authSupported: false,
      name: "Codex 命令行",
      ico: "CX",
      icoClass: "cx",
      installed: hasCodex,
      loggedIn: hasCodex,
      ready: hasCodex,
      active: mode === "codex",
      sub: hasCodex ? "本机已安装，复用已有订阅免填 API Key" : "未检测到 codex 命令，OpenAI 官方命令行通道",
      models: [],
      installPrompt: "请帮我检查并安装 Codex CLI（npm install -g @openai/codex），装好后告诉我如何登录。",
    },
    {
      id: "magpie",
      group: "advanced",
      showInMain: magpie.ok,
      authSupported: false,
      loginMethod: "检测网关",
      name: magpie.ok ? "本机 OpenAI 兼容网关（Magpie）" : "本机 OpenAI 兼容网关",
      ico: "GW",
      icoClass: "mp",
      installed: magpie.ok,
      loggedIn: magpie.ok,
      ready: magpie.ok,
      active: usingMagpie && magpie.ok,
      activeModel: usingMagpie ? settings.apiModel || "" : "",
      sub: magpie.ok
        ? `已连上（${magpie.models.length} 个模型）${settings.apiModel ? ` · ${settings.apiModel}` : ""}`
        : "未检测到本机 127.0.0.1:3425 兼容网关（自建本地聚合网关可选用）",
      models: magpie.models,
      installPrompt: "",
    },
  ];
}
