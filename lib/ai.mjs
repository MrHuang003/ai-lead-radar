import { which, runCliSafe } from "./exec-safe.mjs";

const CLAUDE_TIMEOUT = 240_000;
const CODEX_TIMEOUT = 300_000;
const API_TIMEOUT = 120_000;

export function detectProviders(settings = {}) {
  return {
    codebuddy: Boolean(which("codebuddy")),
    qwen: Boolean(which("qwen")),
    kimi: Boolean(which("kimi")),
    antigravity: Boolean(which("agy")),
    claude: Boolean(which("claude")),
    codex: Boolean(which("codex")),
    api: Boolean(settings.apiBase),
  };
}

export async function resolveOllamaConfig(settings = {}) {
  const base = "http://127.0.0.1:11434/v1";
  let model = String(settings.ollamaModel || "").trim();
  if (!model) {
    const resp = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(2500) });
    if (!resp.ok) throw new Error(`连不上本机 Ollama（HTTP ${resp.status}）`);
    const json = await resp.json().catch(() => null);
    model = json?.models?.[0]?.name || "";
    if (!model) throw new Error("Ollama 已运行但还没下载模型，请先运行 ollama pull qwen2.5:7b");
  }
  return { apiBase: base, apiKey: "", apiModel: model };
}

const CLI_LABELS = {
  codebuddy: "腾讯 WorkBuddy",
  qwen: "通义千问 Qwen",
  kimi: "月之暗面 Kimi",
  agy: "Antigravity 反重力命令行",
  claude: "Claude Code 命令行",
  codex: "Codex 命令行",
};
const CLI_AUTH_ERR_RE = /authentication required|not logged in|please use \/login|please.*login|login required|unauthorized|unauthenticated|sign in to your account/i;
// 旧版写死的 WorkBuddy 模型名映射到官方真实模型 ID，防止「模型不存在」报错
const LEGACY_CODEBUDDY_MAP = {
  "DeepSeek-V4-Pro": "deepseek-v4-pro",
  "hunyuan-turbo": "hy4-preview",
  "GLM-5": "glm-5.3",
  "kimi-k3": "kimi-k3-2",
};
function normalizeCodebuddyModel(model) {
  const m = String(model || "").trim();
  return LEGACY_CODEBUDDY_MAP[m] ?? m;
}

async function runProcess(command, args, input, timeout) {
  const { code, stdout, stderr } = await runCliSafe(command, args, { input, timeout });
  const out = String(stdout || "").trim();
  const err = String(stderr || "").trim();
  if (CLI_AUTH_ERR_RE.test(err) || (!out && CLI_AUTH_ERR_RE.test(out))) {
    const name = CLI_LABELS[command] || command;
    throw new Error(`${name} 还没登录授权，请到「账号与设置 → 免密钥 AI」重新完成扫码登录。`);
  }
  if (!out && (code !== 0 || err)) {
    throw new Error(err.split("\n").slice(-2).join(" ") || `${CLI_LABELS[command] || command} 退出码 ${code}`);
  }
  return stdout;
}

export function extractJson(text) {
  const raw = String(text || "").trim();
  const tryParse = (s) => {
    const start = s.indexOf("{");
    const end = s.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(s.slice(start, end + 1));
    } catch {
      return null;
    }
  };
  // 优先解析最外层完整对象，再尝试代码块内 JSON（避免值内含 ``` 导致截断）
  const direct = tryParse(raw);
  if (direct) return direct;
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence) {
    const inside = tryParse(fence[1]);
    if (inside) return inside;
  }
  throw new Error("AI 没有返回有效的 JSON。");
}

export function buildPrompt({ settings, keyword, videos, mode }) {
  // 搜索关键词和设置里的行业都写进去：两者不一致时（比如设置还是旧行业），AI 也知道这批评论是按什么搜来的
  const industry = String(settings.industry || "").trim();
  const business = [
    `搜索关键词：${keyword || industry}`,
    industry && industry !== keyword ? `行业：${industry}` : "",
    `业务情况：${settings.business || "未填写"}`,
  ]
    .filter(Boolean)
    .join("\n");
  const corpus = videos
    .map((video, index) => {
      const comments = video.comments
        .slice(0, 60)
        .map(
          (c, i) =>
            `${i + 1}. 昵称：${c.author || "匿名"}｜属地：${c.ipLocation || "未知"}｜点赞：${c.likes ?? "未知"}｜原话：${c.text.replace(/\s+/g, " ")}｜主页：${c.authorUrl || ""}`,
        )
        .join("\n");
      return `【视频 ${index + 1}】视频ID：${video.id || ""}｜标题：${video.title || video.id}\n链接：${video.url}\n评论：\n${comments || "（没有评论）"}`;
    })
    .join("\n\n");

  if (mode === "viral") {
    return `你是短视频内容策划。下面是抖音搜索「${keyword}」得到的视频和评论。${business}

只学结构，不抄原文，不编造数据。请输出严格 JSON：
{
  "title_patterns": [{"pattern":"标题套路","example":"套用示例","why":"为什么有效"}],
  "hooks": [{"hook":"开头钩子","why":"抓住谁"}],
  "concerns": [{"concern":"评论区最关心的问题","evidence":"评论原话","count":3}],
  "templates": [{"name":"模板名","structure":"开头-中段-结尾的结构","example":"按我的业务写一段示范"}]
}
要求：title_patterns 3-5 条，hooks 3-5 条，concerns 3-6 条，templates 正好 3 条。

${corpus}`;
  }

  return `你是抖音获客助手。根据下面的视频和评论，找出真正像客户的人，并给每人写一条私信草稿。${business}

判断标准：
1. 只有明确表现出购买/咨询意向的人才算客户，比如问价格、问怎么选、说自己在纠结、问地址、问怎么办理/预约、问周期或条件。
2. 同行、中介、打广告的、纯调侃的、只发表情的不算。
3. 昵称和原话要照抄，不要编造。拿不准就降低分数，不要硬凑。
4. 私信要像真人说话，短、具体、不提“AI”，不群发感，不承诺办不到的事。首条私信只做自我介绍+问一个具体问题，不直接推销；同时另写一条公开评论区回复（reply_draft），用答疑口吻、不打硬广、不留微信号。
5. 属地和业务所在地明显对不上的（比如做本地生意，评论人却在外省），降低分数；属地未知不扣分。
6. 已经买过、已经在办、只是分享经历的人不算，除非还在问下一步需求（比如问后续怎么处理、问能不能换一家或追加办理）。
7. score 低于 60 的人不要放进 leads，宁缺毋滥。

请输出严格 JSON：
{
  "summary": "一句话总结这批评论里的人在关心什么",
  "leads": [
    {
      "nickname": "评论昵称",
      "sec_uid": "从主页链接提取的用户ID，没有就空字符串",
      "profile_url": "主页链接，没有就空字符串",
      "comment": "评论原话",
      "video_id": "来自哪条视频的ID",
      "intent": "价格/选择/地址/报名/其他",
      "score": 0到100的整数,
      "reason": "为什么像客户，20字以内",
      "draft": "给这个人发的第一条私信，40字以内",
      "reply_draft": "在对方评论下公开回复的答疑话术，45字以内，不硬广"
    }
  ]
}
最多 20 个人，按 score 从高到低排。没有合格的人就返回空数组。

${corpus}`;
}

async function callCodebuddy(prompt, model = "") {
  const args = ["-p", "--output-format", "text", "--setting-sources", "local", "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"];
  const m = normalizeCodebuddyModel(model);
  if (m) args.push("--model", m);
  const out = await runProcess("codebuddy", args, prompt, CLAUDE_TIMEOUT);
  return extractJson(out);
}

async function callQwen(prompt, model = "") {
  const args = ["-p", prompt];
  if (model) args.push("--model", model);
  const out = await runProcess("qwen", args, "", CLAUDE_TIMEOUT);
  return extractJson(out);
}

async function callKimi(prompt, model = "") {
  const args = ["--print"];
  if (model) args.push("--model", model);
  const out = await runProcess("kimi", args, prompt, CLAUDE_TIMEOUT);
  return extractJson(out);
}

async function callAntigravity(prompt, model = "", effort = "auto") {
  const args = ["-p", "--output-format", "text", "--disable-slash-commands"];
  if (model) args.push("--model", model);
  const eff = normalizeReasoningEffort(effort);
  if (eff !== "auto") args.push("--effort", eff);
  const out = await runProcess("agy", args, prompt, CLAUDE_TIMEOUT);
  return extractJson(out);
}

async function callClaude(prompt) {
  const out = await runProcess("claude", ["-p", "--output-format", "text"], prompt, CLAUDE_TIMEOUT);
  return extractJson(out);
}

async function callCodex(prompt, cwd) {
  const out = await runProcess(
    "codex",
    ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "-C", cwd, "-"],
    prompt,
    CODEX_TIMEOUT,
  );
  return extractJson(out);
}

const REASONING_EFFORTS = new Set(["none", "low", "medium", "high"]);

export function normalizeReasoningEffort(value) {
  const v = String(value || "").trim().toLowerCase();
  return REASONING_EFFORTS.has(v) ? v : "auto";
}

export function buildCompletionPayload(basePayload, settings) {
  const effort = normalizeReasoningEffort(settings?.reasoningEffort);
  if (effort === "auto") return { ...basePayload };
  return { ...basePayload, reasoning_effort: effort };
}

async function fetchCompletionWithFallback(url, headers, basePayload, settings, signal) {
  const payload = buildCompletionPayload(basePayload, settings);
  let response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  // 若旧模型或网关不识别 reasoning_effort 返回 400/422，自动去掉该参数重试一次防报错
  if (!response.ok && payload.reasoning_effort !== undefined && (response.status === 400 || response.status === 422)) {
    const errText = await response.text().catch(() => "");
    if (/reasoning[_-]?effort|unsupported|unknown|extra[_ ]?field|invalid/i.test(errText)) {
      response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(basePayload),
        signal,
      });
    } else {
      throw new Error(`API 返回 ${response.status}：${errText.slice(0, 200)}`);
    }
  }
  return response;
}

async function callApi(prompt, settings) {
  const base = String(settings.apiBase || "").replace(/\/+$/, "");
  if (!base) throw new Error("没有填 API 地址。");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT);
  const headers = { "content-type": "application/json" };
  if (settings.apiKey) headers.authorization = `Bearer ${settings.apiKey}`;
  try {
    const response = await fetchCompletionWithFallback(
      `${base}/chat/completions`,
      headers,
      {
        model: settings.apiModel || "gpt-4o-mini",
        temperature: 0.4,
        messages: [
          { role: "system", content: "你只输出 JSON，不要输出解释或 Markdown 代码块。" },
          { role: "user", content: prompt },
        ],
      },
      settings,
      controller.signal,
    );
    const text = await response.text();
    if (!response.ok) throw new Error(`API 返回 ${response.status}：${text.slice(0, 200)}`);
    const json = JSON.parse(text);
    return extractJson(json.choices?.[0]?.message?.content || "");
  } finally {
    clearTimeout(timer);
  }
}

export async function runAi({ settings, keyword, videos, mode = "leads", cwd, onLog }) {
  const prompt = buildPrompt({ settings, keyword, videos, mode });
  const note = typeof onLog === "function" ? onLog : () => {};
  const chain = [];
  if (settings.aiMode === "codebuddy") chain.push("codebuddy");
  else if (settings.aiMode === "qwen") chain.push("qwen");
  else if (settings.aiMode === "kimi") chain.push("kimi");
  else if (settings.aiMode === "antigravity") chain.push("antigravity");
  else if (settings.aiMode === "claude") chain.push("claude");
  else if (settings.aiMode === "codex") chain.push("codex");
  else if (settings.aiMode === "ollama") chain.push("ollama");
  else if (settings.aiMode === "api") chain.push("api");
  else if (settings.aiMode === "rules") chain.push("rules");
  // 自动：填了 OpenAI 兼容接口地址就先走接口；不通再依次试 WorkBuddy(codebuddy)、通义千问、Kimi、反重力(agy)、codex、claude、ollama，最后关键词规则
  else if (String(settings.apiBase || "").trim()) chain.push("api", "codebuddy", "qwen", "kimi", "antigravity", "codex", "claude", "ollama", "rules");
  else chain.push("codebuddy", "qwen", "kimi", "antigravity", "codex", "claude", "ollama", "api", "rules");

  const cliModel = String(settings.cliModel || "").trim();
  const errors = [];
  for (const provider of chain) {
    try {
      note(`试 ${provider}`);
      if (provider === "codebuddy") {
        if (!which("codebuddy")) throw new Error("没有 codebuddy 命令");
        return { provider, data: await callCodebuddy(prompt, settings.aiMode === "codebuddy" ? cliModel : "") };
      }
      if (provider === "qwen") {
        if (!which("qwen")) throw new Error("没有 qwen 命令");
        return { provider, data: await callQwen(prompt, settings.aiMode === "qwen" ? cliModel : "") };
      }
      if (provider === "kimi") {
        if (!which("kimi")) throw new Error("没有 kimi 命令");
        return { provider, data: await callKimi(prompt, settings.aiMode === "kimi" ? cliModel : "") };
      }
      if (provider === "antigravity") {
        if (!which("agy")) throw new Error("没有 agy 命令");
        return {
          provider,
          data: await callAntigravity(
            prompt,
            settings.aiMode === "antigravity" ? cliModel : "",
            settings.reasoningEffort,
          ),
        };
      }
      if (provider === "claude") {
        if (!which("claude")) throw new Error("没有 claude 命令");
        return { provider, data: await callClaude(prompt) };
      }
      if (provider === "codex") {
        if (!which("codex")) throw new Error("没有 codex 命令");
        return { provider, data: await callCodex(prompt, cwd) };
      }
      if (provider === "ollama") {
        const cfg = await resolveOllamaConfig(settings);
        return { provider, data: await callApi(prompt, { ...settings, ...cfg }) };
      }
      if (provider === "api") {
        return { provider, data: await callApi(prompt, settings) };
      }
      if (provider === "rules") {
        return { provider, data: ruleFallback(videos, mode) };
      }
    } catch (error) {
      errors.push(`${provider}: ${error.message}`);
      note(`${provider} 不行：${error.message.slice(0, 80)}`);
    }
  }
  throw new Error(`AI 分析全失败：${errors.join("；")}`);
}

async function callCodebuddyText(prompt, model = "") {
  const args = ["-p", "--output-format", "text", "--setting-sources", "local", "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"];
  const m = normalizeCodebuddyModel(model);
  if (m) args.push("--model", m);
  const out = await runProcess("codebuddy", args, prompt, CLAUDE_TIMEOUT);
  return String(out || "").trim();
}

async function callQwenText(prompt, model = "") {
  const args = ["-p", prompt];
  if (model) args.push("--model", model);
  const out = await runProcess("qwen", args, "", CLAUDE_TIMEOUT);
  return String(out || "").trim();
}

async function callKimiText(prompt, model = "") {
  const args = ["--print"];
  if (model) args.push("--model", model);
  const out = await runProcess("kimi", args, prompt, CLAUDE_TIMEOUT);
  return String(out || "").trim();
}

async function callAntigravityText(prompt, model = "", effort = "auto") {
  const args = ["-p", "--output-format", "text", "--disable-slash-commands"];
  if (model) args.push("--model", model);
  const eff = normalizeReasoningEffort(effort);
  if (eff !== "auto") args.push("--effort", eff);
  const out = await runProcess("agy", args, prompt, CLAUDE_TIMEOUT);
  return String(out || "").trim();
}

async function callClaudeText(prompt) {
  const out = await runProcess("claude", ["-p", "--output-format", "text"], prompt, CLAUDE_TIMEOUT);
  return String(out || "").trim();
}

async function callCodexText(prompt, cwd) {
  const out = await runProcess(
    "codex",
    ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "-C", cwd, "-"],
    prompt,
    CODEX_TIMEOUT,
  );
  return String(out || "").trim();
}

async function callApiText(prompt, settings, systemText) {
  const base = String(settings.apiBase || "").replace(/\/+$/, "");
  if (!base) throw new Error("没有填 API 地址。");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT);
  const headers = { "content-type": "application/json" };
  if (settings.apiKey) headers.authorization = `Bearer ${settings.apiKey}`;
  const system = systemText || "你只输出回复文本，不要输出多余的解释或 Markdown 代码块。";
  try {
    const response = await fetchCompletionWithFallback(
      `${base}/chat/completions`,
      headers,
      {
        model: settings.apiModel || "gpt-4o-mini",
        temperature: 0.6,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
      },
      settings,
      controller.signal,
    );
    const text = await response.text();
    if (!response.ok) throw new Error(`API 返回 ${response.status}：${text.slice(0, 200)}`);
    const json = JSON.parse(text);
    return String(json.choices?.[0]?.message?.content || "").trim();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 通用对话链：填了接口地址时 api → codex → claude，否则 codex → claude → api。返回纯文本，不解析 JSON。
 * 供右侧 AI 对话面板使用，与「挑客户/仿写」共用同一套 provider 判断。
 */
export async function runChat({ settings, prompt, cwd, onLog, systemText }) {
  const note = typeof onLog === "function" ? onLog : () => {};
  const chain = [];
  if (settings.aiMode === "codebuddy") chain.push("codebuddy");
  else if (settings.aiMode === "qwen") chain.push("qwen");
  else if (settings.aiMode === "kimi") chain.push("kimi");
  else if (settings.aiMode === "antigravity") chain.push("antigravity");
  else if (settings.aiMode === "claude") chain.push("claude");
  else if (settings.aiMode === "codex") chain.push("codex");
  else if (settings.aiMode === "ollama") chain.push("ollama");
  else if (settings.aiMode === "api") chain.push("api");
  // 流式接口已经试过不行时，依次试本机命令行与本地 Ollama
  else if (settings.aiMode === "auto-cli") chain.push("codebuddy", "qwen", "kimi", "antigravity", "codex", "claude", "ollama");
  else if (String(settings.apiBase || "").trim()) chain.push("api", "codebuddy", "qwen", "kimi", "antigravity", "codex", "claude", "ollama");
  else chain.push("codebuddy", "qwen", "kimi", "antigravity", "codex", "claude", "ollama", "api");

  const cliModel = String(settings.cliModel || "").trim();
  const errors = [];
  for (const provider of chain) {
    try {
      note(`试 ${provider}`);
      if (provider === "codebuddy") {
        if (!which("codebuddy")) throw new Error("没有 codebuddy 命令");
        return { provider, text: await callCodebuddyText(prompt, settings.aiMode === "codebuddy" ? cliModel : "") };
      }
      if (provider === "qwen") {
        if (!which("qwen")) throw new Error("没有 qwen 命令");
        return { provider, text: await callQwenText(prompt, settings.aiMode === "qwen" ? cliModel : "") };
      }
      if (provider === "kimi") {
        if (!which("kimi")) throw new Error("没有 kimi 命令");
        return { provider, text: await callKimiText(prompt, settings.aiMode === "kimi" ? cliModel : "") };
      }
      if (provider === "antigravity") {
        if (!which("agy")) throw new Error("没有 agy 命令");
        return {
          provider,
          text: await callAntigravityText(
            prompt,
            settings.aiMode === "antigravity" ? cliModel : "",
            settings.reasoningEffort,
          ),
        };
      }
      if (provider === "claude") {
        if (!which("claude")) throw new Error("没有 claude 命令");
        return { provider, text: await callClaudeText(prompt) };
      }
      if (provider === "codex") {
        if (!which("codex")) throw new Error("没有 codex 命令");
        return { provider, text: await callCodexText(prompt, cwd) };
      }
      if (provider === "ollama") {
        const cfg = await resolveOllamaConfig(settings);
        return { provider, text: await callApiText(prompt, { ...settings, ...cfg }, systemText) };
      }
      if (provider === "api") {
        return { provider, text: await callApiText(prompt, settings, systemText) };
      }
    } catch (error) {
      errors.push(`${provider}: ${error.message}`);
      note(`${provider} 不行：${error.message.slice(0, 80)}`);
    }
  }
  throw new Error(`AI 对话全失败：${errors.join("；")}`);
}

const INTENT_WORDS = [
  "多少钱",
  "价格",
  "学费",
  "费用",
  "怎么收费",
  "贵不贵",
  "便宜",
  "分期",
  "怎么选",
  "哪个好",
  "纠结",
  "报名",
  "想学",
  "想报",
  "准备学",
  "在哪",
  "地址",
  "多久",
  "拿证",
  "咨询",
  "推荐",
  "求推荐",
  "了解一下",
];

const AUTHOR_NOISE_WORDS = ["教练", "驾校", "招生", "代理", "报名点", "同行"];
const CONTENT_NOISE_WORDS = ["加v", "加V", "微信", "私聊", "私我", "找我报名", "招代理"];

export function ruleFallback(videos, mode) {
  if (mode === "viral") {
    return { title_patterns: [], hooks: [], concerns: [], templates: [] };
  }
  const leads = [];
  for (const video of videos) {
    for (const comment of video.comments) {
      const text = comment.text;
      const author = comment.author || "";
      if (AUTHOR_NOISE_WORDS.some((w) => author.includes(w)) || CONTENT_NOISE_WORDS.some((w) => text.includes(w))) {
        continue;
      }
      const hits = INTENT_WORDS.filter((w) => text.includes(w));
      if (!hits.length) continue;
      const score = Math.min(95, 55 + hits.length * 15 + (comment.likes ? Math.min(10, comment.likes) : 0));
      leads.push({
        nickname: comment.author || "匿名",
        sec_uid: "",
        profile_url: comment.authorUrl || "",
        comment: text,
        video_id: video.id,
        intent: hits[0],
        score,
        reason: `提到「${hits[0]}」，像在打听`,
        draft: `你好，看到你在评论区问${hits[0]}。我这边是做${hits[0]}相关咨询的，方便说下你现在的具体情况吗？`,
      });
    }
  }
  leads.sort((a, b) => b.score - a.score);
  return { summary: "按关键词规则筛出来的意向评论，建议再人工过一遍。", leads: leads.slice(0, 60) };
}
