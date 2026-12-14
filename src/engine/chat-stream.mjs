// AI 助手流式对话：工作台后台直接调 OpenAI 兼容接口，边生成边回字。
// 回复格式：先写给用户看的话，最后单独一行 <<<ACTIONS>>> 后跟动作 JSON 数组；标记前的文字流式发给前端，标记后的解析成动作。
// 接口不可用时退回 codex / claude 命令（不流式，一次回完），再不行用关键词规则兜底。

import { runChat, resolveOllamaConfig, buildCompletionPayload } from "../../lib/ai.mjs";

export const ACTION_MARK = "<<<ACTIONS>>>";
const STREAM_TIMEOUT = 120_000;

/** 调 /chat/completions 流式接口，每来一段字调一次 onDelta；返回完整文字 */
export async function streamCompletion({ settings, messages, signal, onDelta }) {
  const base = String(settings.apiBase || "").replace(/\/+$/, "");
  if (!base) throw new Error("没有填 API 地址。");
  const headers = { "content-type": "application/json", accept: "text/event-stream" };
  if (settings.apiKey) headers.authorization = `Bearer ${settings.apiKey}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("AI 超过 120 秒没回完")), STREAM_TIMEOUT);
  const onOuterAbort = () => ctrl.abort(new Error("已停止"));
  signal?.addEventListener("abort", onOuterAbort, { once: true });
  try {
    const basePayload = { model: settings.apiModel || "gpt-4o-mini", temperature: 0.4, stream: true, messages };
    const payload = buildCompletionPayload(basePayload, settings);
    let response = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!response.ok && payload.reasoning_effort !== undefined && (response.status === 400 || response.status === 422)) {
      const errText = await response.text().catch(() => "");
      if (/reasoning[_-]?effort|unsupported|unknown|extra[_ ]?field|invalid/i.test(errText)) {
        response = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify(basePayload),
          signal: ctrl.signal,
        });
      } else {
        throw new Error(`API 返回 ${response.status}：${errText.slice(0, 200)}`);
      }
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`API 返回 ${response.status}：${text.slice(0, 200)}`);
    }
    const type = response.headers.get("content-type") || "";
    // 有的接口不认 stream，直接回整段 JSON
    if (!type.includes("event-stream")) {
      const json = await response.json();
      const text = String(json.choices?.[0]?.message?.content || "");
      if (text) onDelta(text);
      return text;
    }
    const decoder = new TextDecoder();
    let buf = "";
    let full = "";
    for await (const chunk of response.body) {
      buf += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return full;
        try {
          const json = JSON.parse(data);
          const piece = json.choices?.[0]?.delta?.content || "";
          if (piece) {
            full += piece;
            onDelta(piece);
          }
        } catch {
          /* 心跳或半截行，跳过 */
        }
      }
    }
    return full;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * 把模型输出拆成「给人看的话」和「动作」。流式过程中用 splitter.push 喂字，
 * 它只吐出确定不属于动作标记的部分，避免把 <<<ACT… 半截发到前端。
 */
export function createSplitter(onText) {
  let raw = "";
  let sent = 0;
  let marked = false;
  return {
    push(piece) {
      raw += piece;
      if (marked) return;
      const at = raw.indexOf(ACTION_MARK);
      if (at >= 0) {
        marked = true;
        if (at > sent) onText(raw.slice(sent, at));
        sent = at;
        return;
      }
      // 末尾留一段，防止标记被拆在两段之间
      const safe = Math.max(sent, raw.length - ACTION_MARK.length);
      if (safe > sent) {
        onText(raw.slice(sent, safe));
        sent = safe;
      }
    },
    finish() {
      if (!marked && raw.length > sent) onText(raw.slice(sent));
      return parseReply(raw);
    },
  };
}

export function parseReply(raw) {
  const text = String(raw || "");
  const at = text.indexOf(ACTION_MARK);
  let reply = (at >= 0 ? text.slice(0, at) : text).trim();
  let actions = [];
  if (at >= 0) {
    const tail = text.slice(at + ACTION_MARK.length);
    const m = tail.match(/\[[\s\S]*\]/);
    if (m) {
      try {
        const arr = JSON.parse(m[0]);
        if (Array.isArray(arr)) actions = arr.filter((a) => a && typeof a.type === "string");
      } catch {
        /* 动作解析不了就当没有动作 */
      }
    }
  } else {
    // 兼容老格式：整段是 {"reply":..,"actions":[..]}
    const m = text.match(/^\s*\{[\s\S]*\}\s*$/);
    if (m) {
      try {
        const json = JSON.parse(m[0]);
        reply = String(json.reply || "").trim() || reply;
        if (Array.isArray(json.actions)) actions = json.actions.filter((a) => a && typeof a.type === "string");
      } catch {
        /* 不是 JSON，按纯文字 */
      }
    }
  }
  return { reply, actions };
}

/** 没有 AI 可用时的关键词兜底：认最常用的几种说法 */
export function ruleIntent(message) {
  const text = String(message || "").trim();
  const kw = (re) => {
    const m = text.match(re);
    return m ? m[1].replace(/[的了吧呢啊，。！？\s]+$/g, "").trim() : "";
  };
  const keyword =
    kw(/(?:搜|扫|采|找|跑)(?:一下|一遍|下)?[「“"]?([^「」“”"，。,\s]{2,20}?)[」”"]?(?:的?(?:视频|作品|笔记|评论|客户)|并|然后|再|，|。|$)/) || "";
  if (/挑客户|打分|筛客户|挑一遍/.test(text) && !keyword) {
    return { reply: "我去让 AI 把评论池里还没判过的评论挑一遍。", actions: [{ type: "score" }] };
  }
  // 只有明确要「一条龙 / 挑客户」才一步到底；其余一律只搜作品，搜完由用户决定下一步
  if (keyword && /一条龙|全流程|一步到底|挑客户|筛客户|打分/.test(text)) {
    return { reply: `好，我去搜「${keyword}」，接着采评论、挑客户，开跑前先请你确认。`, actions: [{ type: "collect", keyword }] };
  }
  if (keyword) {
    return { reply: `我先去搜「${keyword}」的作品，搜完你决定要不要采评论。`, actions: [{ type: "search_works", keyword }] };
  }
  const nav = [
    [/客户库|客户池|看客户/, "leads"],
    [/评论池|看评论/, "comments"],
    [/私信|发送队列/, "dm"],
    [/监控/, "monitor"],
    [/爆款|仿写/, "viral"],
    [/设置/, "settings"],
    [/首页|战况/, "home"],
    [/作品/, "works"],
  ];
  for (const [re, tab] of nav) {
    if (re.test(text)) return { reply: "带你过去。", actions: [{ type: "nav", tab }] };
  }
  return { reply: "现在连不上 AI，我只听得懂简单指令，比如「搜合肥驾校并挑客户」「挑客户」「看客户库」。", actions: [] };
}

/**
 * 跑一轮对话：优先流式接口；接口不行退回命令行（一次回完）；都不行用规则。
 * 返回 { provider, reply, actions }。
 */
export async function runChatTurn({ settings, system, prompt, cwd, signal, onText, onProvider, images = [] }) {
  const mode = settings.aiMode || "auto";
  const errors = [];
  let note = "";
  let streamSettings = settings;
  let streamProvider = "api";
  if (mode === "ollama") {
    try {
      const cfg = await resolveOllamaConfig(settings);
      streamSettings = { ...settings, ...cfg };
      streamProvider = "ollama";
    } catch (error) {
      throw error;
    }
  }
  const tryApi = mode === "api" || mode === "ollama" || (mode === "auto" && settings.apiBase);
  if (tryApi) {
    // 带图片时用多段内容（文字 + 图片）；模型看不了图片就去掉图片再试一次
    const attempts = images.length
      ? [
          [{ type: "text", text: prompt }, ...images.map((url) => ({ type: "image_url", image_url: { url } }))],
          `${prompt}\n\n（用户还附了 ${images.length} 张图片，但当前模型看不了图片。回复时说一句「这个模型看不了图片」。）`,
        ]
      : [prompt];
    for (let i = 0; i < attempts.length; i++) {
      const splitter = createSplitter(onText);
      let got = false;
      try {
        onProvider?.(streamProvider);
        await streamCompletion({
          settings: streamSettings,
          signal,
          messages: [
            { role: "system", content: system },
            { role: "user", content: attempts[i] },
          ],
          onDelta: (p) => {
            got = true;
            splitter.push(p);
          },
        });
        if (i > 0) note = "这个模型看不了图片，只按文字回答了";
        return { provider: streamProvider, note, ...splitter.finish() };
      } catch (error) {
        if (signal?.aborted) return { provider: streamProvider, stopped: true, ...splitter.finish() };
        // 已经吐了一半字就不换路，免得前端出现两段重复回复
        if (got) return { provider: streamProvider, ...splitter.finish(), error: error.message };
        errors.push(`${streamProvider}：${error.message}`);
        if (i < attempts.length - 1) continue;
        if (mode === "api" || mode === "ollama") throw new Error(errors.join("；"));
      }
    }
  }
  if (mode !== "api" && mode !== "rules") {
    try {
      const res = await runChat({ settings: { ...settings, aiMode: mode === "auto" ? "auto-cli" : mode }, prompt: `${system}\n\n${prompt}`, cwd });
      onProvider?.(res.provider);
      const parsed = parseReply(res.text);
      if (parsed.reply) onText(parsed.reply);
      return { provider: res.provider, ...parsed };
    } catch (error) {
      errors.push(error.message);
    }
  }
  const rule = ruleIntent(prompt.split("【用户说的话】").pop());
  onProvider?.("rules");
  onText(rule.reply);
  return { provider: "rules", ...rule, note: errors.join("；") };
}
