import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { which } from "../../lib/exec-safe.mjs";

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

export function getMcpClientDefs() {
  const home = os.homedir();
  const codex = resolveCodexConfigPath();
  const trae = resolveTraeConfigPath();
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
    const models = (json?.data || [])
      .map((m) => m?.id)
      .filter((id) => typeof id === "string" && (/^(trae-cn|codearts|workbuddy|codex)\//.test(id) || /^group\//.test(id)))
      .sort();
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

/** 扫描本机免填 API Key 可用的 AI 大脑 */
export async function detectLocalBrains(settings = {}) {
  const [magpie, ollama] = await Promise.all([probeMagpieQuick(), probeOllamaQuick()]);
  const hasCodebuddy = Boolean(which("codebuddy"));
  const hasCodex = Boolean(which("codex"));
  const hasClaude = Boolean(which("claude"));
  const mode = settings.aiMode || "auto";
  const apiBase = String(settings.apiBase || "").trim();
  const usingMagpie = (mode === "api" || mode === "auto") && apiBase.startsWith(MAGPIE_BASE);

  return [
    {
      id: "magpie",
      name: "Magpie 本机网关",
      ico: "MP",
      icoClass: "ag",
      ready: magpie.ok,
      active: usingMagpie && magpie.ok,
      sub: magpie.ok
        ? `已连上（${magpie.models.length} 个模型）${settings.apiModel ? ` · ${settings.apiModel}` : ""}`
        : "本机未运行 Magpie（127.0.0.1:3425）",
      models: magpie.models,
      installPrompt: "",
    },
    {
      id: "codebuddy",
      name: "腾讯 CodeBuddy（微信扫码）",
      ico: "腾",
      icoClass: "cb",
      ready: hasCodebuddy,
      active: mode === "codebuddy",
      sub: hasCodebuddy ? "本机已装，微信扫码即可免费用（WorkBuddy 同生态）" : "WorkBuddy 同生态官方命令行 · 微信扫码免费用",
      installPrompt:
        "请帮我在本机运行 npm install -g @tencent-ai/codebuddy-code 安装腾讯 CodeBuddy CLI，装完后运行 codebuddy 引导我用微信扫码登录。",
    },
    {
      id: "codex",
      name: "Codex 命令行",
      ico: "CX",
      icoClass: "cx",
      ready: hasCodex,
      active: mode === "codex",
      sub: hasCodex ? "本机已安装，免填 API Key" : "未检测到 codex 命令",
      installPrompt: "请帮我检查并安装 Codex CLI（npm install -g @openai/codex），装好后告诉我如何登录。",
    },
    {
      id: "claude",
      name: "Claude Code 命令行",
      ico: "CC",
      icoClass: "cc",
      ready: hasClaude,
      active: mode === "claude",
      sub: hasClaude ? "本机已安装，免填 API Key" : "未检测到 claude 命令",
      installPrompt: "请帮我安装 Claude Code CLI（npm install -g @anthropic-ai/claude-code），装好后引导我完成登录。",
    },
    {
      id: "ollama",
      name: "Ollama 本地免费模型",
      ico: "OL",
      icoClass: "ol",
      ready: ollama.ok && ollama.models.length > 0,
      active: mode === "ollama",
      sub: ollama.ok
        ? ollama.models.length
          ? `已运行 · ${ollama.models.slice(0, 2).join("、")}`
          : "Ollama 已运行，但还没拉取模型（运行 ollama pull qwen2.5:7b）"
        : "断网也能跑 Qwen / DeepSeek 本地免费模型",
      models: ollama.models,
      installPrompt:
        "请帮我安装 Ollama 本地大模型工具，并拉取一个适合中文的轻量模型（如 ollama pull qwen2.5:7b），装好后确认 http://127.0.0.1:11434 可以访问。",
    },
  ];
}
