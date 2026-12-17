import { getDb, getSettings, addLeads } from "../db/index.mjs";
import { runAi } from "../../lib/ai.mjs";

export const DEFAULT_AUTHOR_NOISE_WORDS = [
  "教练",
  "驾校",
  "招生",
  "代理",
  "报名点",
  "同行",
];

export const DEFAULT_CONTENT_NOISE_WORDS = [
  "加v",
  "加V",
  "加微",
  "微信",
  "私聊",
  "私我",
  "找我报名",
  "招代理",
  "广告",
  "推广",
];

export const DEFAULT_NOISE_WORDS = DEFAULT_CONTENT_NOISE_WORDS;

const PURE_EMOJI_OR_PUNCT = /^[\s\p{P}\p{S}\p{Emoji_Presentation}\[\]0-9]+$/u;
// 抖音/小红书平台中文方括号表情（如 [赞] [捂脸] [666] [玫瑰]）
const BRACKET_EMOJI_RE = /\[[^\[\]\s]{1,8}\]/g;

/** 模型名去掉通道前缀，给人看：trae-cn/DeepSeek-V4-Pro-max → DeepSeek-V4-Pro-max */
export function shortModel(model) {
  return String(model || "").split("/").pop();
}

/** 评论新鲜系数：7 天内 1，30 天内 0.9，更早 0.75；不知道时间的不扣 */
export function freshFactor(commentedAt, now = Date.now()) {
  const t = Date.parse(commentedAt || "");
  if (!Number.isFinite(t)) return 1;
  const days = (now - t) / 86_400_000;
  if (days <= 7) return 1;
  if (days <= 30) return 0.9;
  return 0.75;
}

/** 一致系数：判成的模型全说是 1，过半数 0.85，只有一个说是 0.6，没有 0 */
export function agreeFactor(yesCount, judgedCount) {
  if (!yesCount || !judgedCount) return 0;
  if (yesCount >= judgedCount) return 1;
  if (yesCount >= Math.floor(judgedCount / 2) + 1) return 0.85;
  return 0.6;
}

export const COMPOSITE_MIN = 50;

/**
 * 合并多个模型的判断（方案乙：一个综合分）。ok：[{ model, leads }]（只含判成了的模型），models：选中的全部模型。
 * 综合分 = 说是客户（≥55 分）的模型平均分 × 一致系数 × 新鲜系数，≥ 50 才进客户库。
 * 理由和私信稿用给分最高的那个模型的。_votes 写进 aiProvider，客户卡上显示怎么算出来的。
 * freshOf(raw) 返回这条评论的新鲜系数。
 */
export function mergeVotes(ok, models, keyOf, freshOf = () => 1) {
  const byKey = new Map();
  for (const { model, leads } of ok) {
    for (const raw of leads) {
      if (!String(raw?.comment || "").trim()) continue;
      const key = keyOf(raw);
      if (!byKey.has(key)) byKey.set(key, new Map());
      const votes = byKey.get(key);
      const score = Math.max(0, Math.min(100, Number(raw.score) || 0));
      if (!votes.has(model) || votes.get(model).score < score) votes.set(model, { raw, score });
    }
  }
  const merged = [];
  for (const votes of byKey.values()) {
    const yes = [...votes.values()].filter((v) => v.score >= 55);
    if (!yes.length) continue;
    const best = yes.reduce((a, b) => (b.score > a.score ? b : a));
    const avg = yes.reduce((s, v) => s + v.score, 0) / yes.length;
    const k = agreeFactor(yes.length, ok.length);
    const f = freshOf(best.raw);
    const total = Math.round(avg * k * f);
    if (total < COMPOSITE_MIN) continue;
    const okSet = new Set(ok.map((o) => o.model));
    const each = models
      .map((m) => `${shortModel(m)} ${votes.has(m) ? votes.get(m).score : okSet.has(m) ? "没选" : "没判成"}`)
      .join(" · ");
    const detail = `综合 ${total} = 平均 ${Math.round(avg)} × 一致 ${k} × 新鲜 ${f} · ${each}`;
    merged.push({ ...best.raw, score: total, _votes: detail });
  }
  return merged.sort((a, b) => b.score - a.score);
}

export function intentLevelFromScore(score) {
  const n = Number(score) || 0;
  if (n >= 75) return "high";
  if (n >= 55) return "medium";
  return "low";
}

export function isNoiseComment(comment, noiseWords = DEFAULT_CONTENT_NOISE_WORDS) {
  const text = String(comment.content || "").trim();
  const author = String(comment.author_name || "").trim();
  if (text.length < 2) return { noise: true, reason: "内容过短" };
  if (PURE_EMOJI_OR_PUNCT.test(text)) return { noise: true, reason: "纯表情或符号" };
  const strippedEmoji = text.replace(BRACKET_EMOJI_RE, "").trim();
  if (!strippedEmoji || PURE_EMOJI_OR_PUNCT.test(strippedEmoji)) {
    return { noise: true, reason: "纯表情或符号" };
  }
  for (const w of DEFAULT_AUTHOR_NOISE_WORDS) {
    if (author.includes(w)) return { noise: true, reason: `同行昵称「${w}」` };
  }
  const words = Array.isArray(noiseWords) && noiseWords.length ? noiseWords : DEFAULT_CONTENT_NOISE_WORDS;
  for (const w of words) {
    const kw = String(w || "").trim();
    if (!kw) continue;
    if (text.includes(kw)) {
      return { noise: true, reason: `命中广告词「${kw}」` };
    }
  }
  return { noise: false, reason: "" };
}

function queryByChunks(db, ids, sqlBuilder, extraParams = [], chunkSize = 450) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    const slice = ids.slice(i, i + chunkSize);
    const placeholders = slice.map(() => "?").join(",");
    out.push(...db.prepare(sqlBuilder(placeholders)).all(...extraParams, ...slice));
  }
  return out;
}

function normCommentKey(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

let scoringPipelineRunning = false;

/**
 * 预过滤：将命中同行/广告黑名单或无效短评的 pending 评论直接标为 filtered_noise（零 Token 成本）。
 */
export function prefilterPendingComments({ workIds = [], commentIds = [], noiseWords = DEFAULT_NOISE_WORDS } = {}) {
  const db = getDb();
  const rows =
    Array.isArray(commentIds) && commentIds.length
      ? queryByChunks(db, commentIds, (ph) => `SELECT id, author_name, content FROM comments WHERE ai_status = 'pending' AND id IN (${ph})`)
      : Array.isArray(workIds) && workIds.length
        ? queryByChunks(db, workIds, (ph) => `SELECT id, author_name, content FROM comments WHERE ai_status = 'pending' AND work_id IN (${ph})`)
        : db.prepare("SELECT id, author_name, content FROM comments WHERE ai_status = 'pending'").all();
  const noiseIds = [];
  for (const row of rows) {
    if (isNoiseComment(row, noiseWords).noise) {
      noiseIds.push(row.id);
    }
  }

  if (noiseIds.length) {
    const stmt = db.prepare("UPDATE comments SET ai_status = 'filtered_noise' WHERE id = ?");
    db.exec("BEGIN");
    try {
      for (const id of noiseIds) stmt.run(id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return { scanned: rows.length, filteredNoise: noiseIds.length, remaining: rows.length - noiseIds.length };
}

function groupCommentsAsVideos(chunkRows, worksById) {
  const map = new Map();
  for (const c of chunkRows) {
    const w = worksById.get(c.work_id) || {
      id: c.work_id,
      platform: c.platform || "douyin",
      platform_work_id: String(c.work_id).split(":").slice(1).join(":") || c.work_id,
      title: "",
      work_url: "",
      keyword: "",
    };
    if (!map.has(w.id)) {
      map.set(w.id, {
        id: w.platform_work_id,
        fullWorkId: w.id,
        platform: w.platform,
        keyword: w.keyword || "",
        title: w.title || w.platform_work_id,
        url: w.work_url || "",
        comments: [],
      });
    }
    map.get(w.id).comments.push({
      id: c.platform_comment_id || c.id,
      dbCommentId: c.id,
      text: c.content,
      author: c.author_name || "匿名",
      authorUrl: c.author_url || null,
      authorUid: c.author_uid || "",
      ipLocation: c.ip_location || "",
      likes: c.like_count ?? 0,
    });
  }
  return [...map.values()];
}

/**
 * 分片并发 AI 挑客流水线（支持断点续跑）：
 * 1. 先跑零 Token 噪音预过滤；
 * 2. 将剩余 pending 评论按 chunkSize（默认 60）切片；
 * 3. 按有限并发度逐片调用 AI，每完成一片立即落库 leads 并标 comments.ai_status = 'scored'；
 * 4. 若中途报错或限制 maxChunks，下次重跑只处理未完成的 pending 分片。
 */
export async function runChunkedScoringPipeline({
  workIds = [],
  commentIds = [],
  chunkSize = 60,
  concurrency = null,
  maxChunks = 0,
  aiModeOverride = "",
  cwd = process.cwd(),
  onProgress = () => {},
  shouldStop = () => false,
} = {}) {
  if (scoringPipelineRunning) {
    throw new Error("已经有一轮 AI 挑客正在运行，等它跑完或先停止再开新的一轮，避免重复扣费。");
  }
  scoringPipelineRunning = true;
  try {
    return await _runChunkedScoringPipeline({
      workIds,
      commentIds,
      chunkSize,
      concurrency,
      maxChunks,
      aiModeOverride,
      cwd,
      onProgress,
      shouldStop,
    });
  } finally {
    scoringPipelineRunning = false;
  }
}

async function _runChunkedScoringPipeline({
  workIds = [],
  commentIds = [],
  chunkSize = 60,
  concurrency = null,
  maxChunks = 0,
  aiModeOverride = "",
  cwd = process.cwd(),
  onProgress = () => {},
  shouldStop = () => false,
} = {}) {
  const db = getDb();
  const settings = { ...getSettings() };
  if (aiModeOverride) settings.aiMode = aiModeOverride;

  const customNoise = typeof settings.noiseWords === "string" && settings.noiseWords.trim()
    ? settings.noiseWords.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)
    : DEFAULT_NOISE_WORDS;

  const pre = prefilterPendingComments({ workIds, commentIds, noiseWords: customNoise });
  onProgress({
    phase: "黑名单预过滤完成",
    message: `扫描 ${pre.scanned} 条待筛评论，预过滤同行/无效噪音 ${pre.filteredNoise} 条，剩余 ${pre.remaining} 条进入 AI 分片`,
    percent: 10,
    prefilter: pre,
  });

  const pendingRows =
    Array.isArray(commentIds) && commentIds.length
      ? queryByChunks(db, commentIds, (ph) => `SELECT * FROM comments WHERE ai_status = 'pending' AND id IN (${ph}) ORDER BY rowid ASC`)
      : Array.isArray(workIds) && workIds.length
        ? queryByChunks(db, workIds, (ph) => `SELECT * FROM comments WHERE ai_status = 'pending' AND work_id IN (${ph}) ORDER BY rowid ASC`)
        : db.prepare("SELECT * FROM comments WHERE ai_status = 'pending' ORDER BY rowid ASC").all();

  if (!pendingRows.length) {
    return {
      scanned: pre.scanned,
      filteredNoise: pre.filteredNoise,
      totalChunks: 0,
      processedChunks: 0,
      failedChunks: 0,
      scoredComments: 0,
      addedLeads: 0,
      remainingPending: 0,
      providersUsed: [],
    };
  }

  const size = Math.max(10, Math.min(60, Number(chunkSize) || 60));
  const chunks = [];
  for (let i = 0; i < pendingRows.length; i += size) {
    chunks.push(pendingRows.slice(i, i + size));
  }

  const targetChunks = maxChunks > 0 ? chunks.slice(0, maxChunks) : chunks;
  const workIdSet = [...new Set(pendingRows.map((r) => r.work_id))];
  const worksById = new Map();
  if (workIdSet.length) {
    const wRows = queryByChunks(db, workIdSet, (ph) => `SELECT * FROM works WHERE id IN (${ph})`);
    for (const w of wRows) worksById.set(w.id, w);
  }

  onProgress({ chunksPlanned: targetChunks.length, pendingCount: pendingRows.length });

  // 支持多模型并行联合打分的通道：API / 本机兼容网关、腾讯 WorkBuddy、通义千问、Kimi、Ollama
  const mode = settings.aiMode || "auto";
  const apiFirst = mode === "api" || (mode === "auto" && String(settings.apiBase || "").trim());
  const multiMode = apiFirst
    ? "api"
    : ["codebuddy", "qwen", "kimi", "ollama"].includes(mode)
      ? mode
      : "";
  const scoreModels = multiMode
    ? [...new Set((Array.isArray(settings.scoreModels) ? settings.scoreModels : []).map((m) => String(m || "").trim()).filter(Boolean))].slice(0, 3)
    : [];

  const effectiveConcurrency =
    concurrency ||
    (mode === "rules" ? 4 : apiFirst ? (scoreModels.length >= 2 ? 2 : 3) : 1);

  const batchRunId = `ai_run_${Date.now()}`;
  const markScored = db.prepare("UPDATE comments SET ai_status = 'scored', ai_batch_id = ? WHERE id = ?");

  let nextIdx = 0;
  let processedChunks = 0;
  let failedChunks = 0;
  let scoredComments = 0;
  let addedLeads = 0;
  const providersUsed = new Set();
  const errors = [];

  async function processOneChunk(chunkIndex) {
    const chunk = targetChunks[chunkIndex];
    const videos = groupCommentsAsVideos(chunk, worksById);
    const keyword = videos.find((v) => v.keyword)?.keyword || settings.industry || "通用线索";

    const byCommentText = new Map();
    for (const row of chunk) {
      const nick = String(row.author_name || "匿名").trim() || "匿名";
      const rawContent = String(row.content || "").trim();
      const normContent = normCommentKey(rawContent);
      byCommentText.set(`${nick}|${rawContent}`, row);
      byCommentText.set(`${nick}|${normContent}`, row);
      if (!byCommentText.has(rawContent)) byCommentText.set(rawContent, row);
      if (!byCommentText.has(normContent)) byCommentText.set(normContent, row);
    }

    onProgress({ chunkStart: { index: chunkIndex, total: targetChunks.length, size: chunk.length } });
    const matchRow = (raw) => {
      const comment = String(raw.comment || "").trim();
      const norm = normCommentKey(comment);
      const nickname = String(raw.nickname || "匿名").trim() || "匿名";
      return (
        byCommentText.get(`${nickname}|${comment}`) ||
        byCommentText.get(`${nickname}|${norm}`) ||
        byCommentText.get(comment) ||
        byCommentText.get(norm) ||
        null
      );
    };
    try {
      let provider = "";
      let rawLeads = [];
      let multiUsed = false;
      const models = scoreModels.length >= 2 ? scoreModels : [];
      if (models.length && multiMode) {
        // 多模型一起打分：同一片评论同时发给当前通道的 2–3 个模型，过半数说是客户才算，分数取平均
        const buildModelSettings = (m) => {
          if (multiMode === "api") return { ...settings, aiMode: "api", apiModel: m };
          if (multiMode === "ollama") return { ...settings, aiMode: "ollama", ollamaModel: m };
          return { ...settings, aiMode: multiMode, cliModel: m };
        };
        const settled = await Promise.allSettled(
          models.map((m) => runAi({ settings: buildModelSettings(m), keyword, videos, mode: "leads", cwd })),
        );
        const ok = [];
        settled.forEach((r, i) => {
          if (r.status === "fulfilled") ok.push({ model: models[i], leads: Array.isArray(r.value.data?.leads) ? r.value.data.leads : [] });
          else onProgress({ message: `第 ${chunkIndex + 1} 片：${shortModel(models[i])} 没判成（${String(r.reason?.message || r.reason).slice(0, 60)}）` });
        });
        if (ok.length) {
          provider = ok.length === models.length ? `${ok.length} 个模型` : `${ok.length}/${models.length} 个模型`;
          rawLeads = mergeVotes(
            ok,
            models,
            (raw) => matchRow(raw)?.id || `${raw.nickname}|${raw.comment}`,
            (raw) => freshFactor(matchRow(raw)?.commented_at),
          );
          multiUsed = true;
        }
      }
      if (!provider) {
        const single = await runAi({ settings, keyword, videos, mode: "leads", cwd });
        provider = single.provider;
        rawLeads = Array.isArray(single.data?.leads) ? single.data.leads : [];
      }
      providersUsed.add(provider);

      const toInsert = [];
      for (const raw of rawLeads) {
        const comment = String(raw.comment || "").trim();
        if (!comment) continue;
        const nickname = String(raw.nickname || "匿名").trim() || "匿名";
        const matchedRow = matchRow(raw);
        const work = matchedRow ? worksById.get(matchedRow.work_id) : null;
        const score = Math.max(0, Math.min(100, Number(raw.score) || 0));
        // 多模型：分数已是综合分，门槛 50；单模型：原始分门槛 55
        if (score < (multiUsed ? COMPOSITE_MIN : 55)) continue;
        toInsert.push({
          platform: matchedRow?.platform || work?.platform || "douyin",
          batchId: batchRunId,
          keyword: work?.keyword || keyword,
          nickname,
          secUid: String(raw.sec_uid || matchedRow?.author_uid || ""),
          profileUrl: String(raw.profile_url || matchedRow?.author_url || ""),
          ipLocation: matchedRow?.ip_location || "",
          commentId: matchedRow?.id || null,
          videoId: work?.platform_work_id || String(raw.video_id || ""),
          videoTitle: work?.title || "",
          videoUrl: work?.work_url || "",
          comment,
          intent: String(raw.intent || "其他"),
          intentLevel: intentLevelFromScore(score),
          score,
          reason: String(raw.reason || "").trim(),
          draft: String(raw.draft || "").trim(),
          replyDraft: String(raw.reply_draft || raw.replyDraft || "").trim(),
          aiProvider: raw._votes || provider,
        });
      }

      const inserted = toInsert.length ? addLeads(toInsert) : [];
      db.exec("BEGIN");
      try {
        for (const row of chunk) markScored.run(batchRunId, row.id);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }

      processedChunks += 1;
      scoredComments += chunk.length;
      addedLeads += inserted.length;
      const pct = Math.min(98, Math.round(12 + ((processedChunks + failedChunks) / targetChunks.length) * 85));
      onProgress({
        phase: `AI 分片筛选中（${processedChunks + failedChunks}/${targetChunks.length}）`,
        message: `第 ${chunkIndex + 1}/${targetChunks.length} 片完成（${chunk.length} 条，${provider}），新增意向客户 ${inserted.length} 位`,
        percent: pct,
        // 给前端过程流：这片挑出的客户 + 几条没挑中的样本
        chunkDone: {
          index: chunkIndex,
          total: targetChunks.length,
          size: chunk.length,
          provider,
          hits: toInsert.map((x) => ({ nickname: x.nickname, comment: x.comment, score: x.score, loc: x.ipLocation, intent: x.intent })),
          others: chunk
            .filter((row) => !toInsert.some((x) => x.commentId === row.id))
            .slice(0, 6)
            .map((row) => ({ nickname: row.author_name || "匿名", comment: row.content, loc: row.ip_location || "" })),
        },
      });
    } catch (error) {
      failedChunks += 1;
      errors.push({ chunkIndex: chunkIndex + 1, error: error.message });
      onProgress({
        phase: `AI 分片筛选中（${processedChunks + failedChunks}/${targetChunks.length}）`,
        message: `第 ${chunkIndex + 1} 片失败（保留 pending 可断点续跑）：${error.message}`,
        chunkFail: { index: chunkIndex, total: targetChunks.length },
      });
    }
  }

  async function worker() {
    while (nextIdx < targetChunks.length && !shouldStop()) {
      const idx = nextIdx++;
      await processOneChunk(idx);
    }
  }

  const workers = Array.from({ length: Math.min(effectiveConcurrency, targetChunks.length) }, () => worker());
  await Promise.all(workers);

  const remainingPending =
    Array.isArray(commentIds) && commentIds.length
      ? queryByChunks(db, commentIds, (ph) => `SELECT COUNT(*) AS n FROM comments WHERE ai_status = 'pending' AND id IN (${ph})`).reduce(
          (sum, r) => sum + (r?.n || 0),
          0,
        )
      : Array.isArray(workIds) && workIds.length
        ? queryByChunks(db, workIds, (ph) => `SELECT COUNT(*) AS n FROM comments WHERE ai_status = 'pending' AND work_id IN (${ph})`).reduce(
            (sum, r) => sum + (r?.n || 0),
            0,
          )
        : db.prepare("SELECT COUNT(*) AS n FROM comments WHERE ai_status = 'pending'").get()?.n || 0;

  return {
    batchRunId,
    scanned: pre.scanned,
    filteredNoise: pre.filteredNoise,
    totalChunks: chunks.length,
    processedChunks,
    failedChunks,
    scoredComments,
    addedLeads,
    remainingPending,
    providersUsed: [...providersUsed],
    errors,
  };
}
