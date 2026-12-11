import { getDb, getSettings } from "../db/index.mjs";
import { extractJson } from "../../lib/ai.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PLATFORM_NAMES = {
  douyin: "抖音短视频口播稿",
  xhs: "小红书图文笔记",
  video_channel: "视频号口播/图文",
};

// 与 lib/ai.mjs 的 API_TIMEOUT 保持一致
const API_TIMEOUT = 120_000;

function which(command) {
  const pathEnv = process.env.PATH || "";
  const exts = process.platform === "win32" ? ["", ".cmd", ".exe", ".bat"] : [""];
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext);
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function runCli(command, args, input, timeout = 180_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: true, windowsHide: true, env: process.env });
    let stdout = "";
    let stderr = "";
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.kill();
      reject(new Error(`${command} 超时`));
    }, timeout);
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) return reject(new Error(stderr.trim() || `${command} 退出码 ${code}`));
      resolve(stdout);
    });
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

export function buildRewritePrompt({ settings, templateName, structure, targetPlatform = "douyin", extraContext = "" }) {
  const platName = PLATFORM_NAMES[targetPlatform] || PLATFORM_NAMES.douyin;
  return `你是资深的短视频与社媒原创内容策划。请只借鉴下面的结构骨架，绝对不要抄袭任何同行原文，不要编造虚假数字和经历。

目标体裁：${platName}
行业关键词：${settings.industry || "通用行业"}
我的真实业务情况：${settings.business || "请结合行业常识客观表达，不编造承诺"}
选用的爆款模板名：${templateName || "痛点避坑结构"}
结构骨架：${structure || "反常识开头钩子 -> 拆解3个真实避坑点 -> 互动引导结尾"}
补充要求：${extraContext || "说大白话，像真人聊天，自然有信任感"}

请输出严格 JSON：
{
  "titles": ["备选标题1", "备选标题2", "备选标题3"],
  "body": "完整原创正文草稿（含开头钩子、主体分段与自然结尾互动引导）"
}
要求：titles 必须正好 3 条；body 为可直接照着拍或发的完整正文。`;
}

export function ruleRewriteFallback({ settings, templateName, structure, targetPlatform = "douyin" }) {
  const industry = settings.industry || "本地服务";
  const business = settings.business || "透明收费、服务靠谱，欢迎按需咨询";
  const platName = PLATFORM_NAMES[targetPlatform] || PLATFORM_NAMES.douyin;
  return {
    titles: [
      `做${industry}这些年，为什么我劝你别只看低价？`,
      `${industry}怎么选才不踩坑？记住这 3 个真实细节`,
      `第一次接触${industry}，看完这条能少走一半弯路`,
    ],
    body: `【体裁：${platName}｜借鉴结构：${templateName || "避坑指南"}】\n\n（开头钩子）\n最近评论区好多人都在问${industry}怎么选才不踩坑，今天不说虚的，直接讲大实话。\n\n（中段干货 · ${structure || "3个核对要点"}）\n第一，先看收费明细是不是一口价，别被超低引流价忽悠，后面各种隐形加项最闹心。\n第二，结合自己时间选班型，我们这边真实情况是：${business}。\n第三，报名前一定实地或线上把合同和承诺核对清楚，没写进条款的口头承诺别轻信。\n\n（互动结尾）\n你现在最纠结哪一块？评论区留一句你的情况，看到都会认真回你。`,
  };
}

/**
 * 调 OpenAI 兼容接口生成仿写稿。
 * 只要求填了 API 地址；Key 可以为空（本机 Magpie 网关免 Key），有 Key 才带 Authorization 头。
 */
async function callRewriteApi(prompt, settings) {
  const base = String(settings.apiBase || "").replace(/\/+$/, "");
  const headers = { "content-type": "application/json" };
  if (settings.apiKey) headers.authorization = `Bearer ${settings.apiKey}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT);
  try {
    const resp = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: settings.apiModel || "gpt-4o-mini",
        temperature: 0.6,
        messages: [
          { role: "system", content: "你只输出严格 JSON，不要输出多余说明。" },
          { role: "user", content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`AI 接口返回 ${resp.status}`);
    const json = await resp.json();
    return extractJson(json.choices?.[0]?.message?.content || "");
  } catch (error) {
    if (error.name === "AbortError") throw new Error("AI 接口超过 120 秒没回应");
    if (/fetch failed|ECONNREFUSED/i.test(String(error.message) + String(error.cause?.code || ""))) throw new Error("连不上 AI 接口，检查 Magpie 是否开着");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateOriginalRewrite({
  templateName = "",
  structure = "",
  targetPlatform = "douyin",
  extraContext = "",
  aiModeOverride = "",
  cwd = process.cwd(),
} = {}) {
  const settings = { ...getSettings() };
  if (aiModeOverride) settings.aiMode = aiModeOverride;
  const prompt = buildRewritePrompt({ settings, templateName, structure, targetPlatform, extraContext });

  const chain = [];
  if (["claude", "codex", "api", "rules"].includes(settings.aiMode)) chain.push(settings.aiMode);
  // 自动：填了接口地址（默认本机 Magpie）就先走接口
  else if (String(settings.apiBase || "").trim()) chain.push("api", "codex", "claude", "rules");
  else chain.push("codex", "claude", "api", "rules");

  // 记录每个 AI 渠道失败的原因；最后落到规则模板时一并告诉前端
  const failures = [];
  const fallback = () => ({
    provider: "rules",
    data: ruleRewriteFallback({ settings, templateName, structure, targetPlatform }),
    fallback: settings.aiMode !== "rules",
    fallbackReason: failures.join("；") || (settings.aiMode === "api" && !settings.apiBase ? "没填 AI 接口地址" : "AI 没有返回可用内容"),
  });

  for (const provider of chain) {
    try {
      if (provider === "codex" && which("codex")) {
        const out = await runCli("codex", ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "-C", cwd, "-"], prompt);
        const data = extractJson(out);
        if (Array.isArray(data.titles) && data.body) return { provider, data };
      }
      if (provider === "claude" && which("claude")) {
        const out = await runCli("claude", ["-p", "--output-format", "text"], prompt);
        const data = extractJson(out);
        if (Array.isArray(data.titles) && data.body) return { provider, data };
      }
      if (provider === "api" && settings.apiBase) {
        const data = await callRewriteApi(prompt, settings);
        if (data && Array.isArray(data.titles) && data.body) return { provider, data };
        failures.push("AI 返回的内容格式不对");
      }
      if (provider === "rules") return fallback();
    } catch (error) {
      /* 失败自动降级到下一 provider，记下原因 */
      failures.push(String(error.message || error).slice(0, 80));
    }
  }

  return fallback();
}

export function saveContentDraft({ targetPlatform = "douyin", templateName = "", structure = "", titles = [], body = "", aiProvider = "" }) {
  const db = getDb();
  const id = `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const createdAt = new Date().toISOString();
  const cleanTitles = (Array.isArray(titles) ? titles : []).map((t) => String(t).trim()).filter(Boolean).slice(0, 5);
  db.prepare(
    `INSERT INTO content_drafts (id, target_platform, template_name, structure, titles_json, body, ai_provider, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, String(targetPlatform), String(templateName), String(structure), JSON.stringify(cleanTitles), String(body), String(aiProvider), createdAt);
  return {
    id,
    targetPlatform,
    templateName,
    structure,
    titles: cleanTitles,
    body,
    aiProvider,
    createdAt,
  };
}

export function listContentDrafts(limit = 50) {
  const db = getDb();
  return db
    .prepare("SELECT * FROM content_drafts ORDER BY created_at DESC LIMIT ?")
    .all(Number(limit) || 50)
    .map((r) => {
      let titles = [];
      try {
        titles = JSON.parse(r.titles_json || "[]");
      } catch {
        titles = [];
      }
      return {
        id: r.id,
        targetPlatform: r.target_platform,
        templateName: r.template_name,
        structure: r.structure,
        titles,
        body: r.body,
        aiProvider: r.ai_provider,
        createdAt: r.created_at,
      };
    });
}

export function deleteContentDraft(id) {
  const db = getDb();
  return db.prepare("DELETE FROM content_drafts WHERE id = ?").run(id).changes > 0;
}
