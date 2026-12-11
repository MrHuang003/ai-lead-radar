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

/**
 * 预过滤：将命中同行/广告黑名单或无效短评的 pending 评论直接标为 filtered_noise（零 Token 成本）。
 */
export function prefilterPendingComments({ workIds = [], noiseWords = DEFAULT_NOISE_WORDS } = {}) {
  const db = getDb();
  const where = ["ai_status = 'pending'"];
  const params = [];
  if (Array.isArray(workIds) && workIds.length) {
    where.push(`work_id IN (${workIds.map(() => "?").join(",")})`);
    params.push(...workIds);
  }

  const rows = db.prepare(`SELECT id, author_name, content FROM comments WHERE ${where.join(" AND ")}`).all(...params);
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

  const pre = prefilterPendingComments({ workIds, noiseWords: customNoise });
  onProgress({
    phase: "黑名单预过滤完成",
    message: `扫描 ${pre.scanned} 条待筛评论，预过滤同行/无效噪音 ${pre.filteredNoise} 条，剩余 ${pre.remaining} 条进入 AI 分片`,
    percent: 10,
    prefilter: pre,
  });

  const where = ["ai_status = 'pending'"];
  const params = [];
  if (Array.isArray(workIds) && workIds.length) {
    where.push(`work_id IN (${workIds.map(() => "?").join(",")})`);
    params.push(...workIds);
  }
  const pendingRows = db
    .prepare(`SELECT * FROM comments WHERE ${where.join(" AND ")} ORDER BY rowid ASC`)
    .all(...params);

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
    const wRows = db
      .prepare(`SELECT * FROM works WHERE id IN (${workIdSet.map(() => "?").join(",")})`)
      .all(...workIdSet);
    for (const w of wRows) worksById.set(w.id, w);
  }

  onProgress({ chunksPlanned: targetChunks.length, pendingCount: pendingRows.length });

  const effectiveConcurrency =
    concurrency ||
    (settings.aiMode === "rules" ? 4 : settings.aiMode === "api" ? 3 : 1);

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
      byCommentText.set(`${row.author_name || "匿名"}|${row.content}`, row);
      if (!byCommentText.has(row.content)) byCommentText.set(row.content, row);
    }

    onProgress({ chunkStart: { index: chunkIndex, total: targetChunks.length, size: chunk.length } });
    try {
      const { provider, data } = await runAi({
        settings,
        keyword,
        videos,
        mode: "leads",
        cwd,
      });
      providersUsed.add(provider);

      const rawLeads = Array.isArray(data?.leads) ? data.leads : [];
      const toInsert = [];
      for (const raw of rawLeads) {
        const comment = String(raw.comment || "").trim();
        if (!comment) continue;
        const nickname = String(raw.nickname || "匿名").trim() || "匿名";
        const matchedRow = byCommentText.get(`${nickname}|${comment}`) || byCommentText.get(comment) || null;
        const work = matchedRow ? worksById.get(matchedRow.work_id) : null;
        const score = Math.max(0, Math.min(100, Number(raw.score) || 0));
        if (score < 55) continue;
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
          aiProvider: provider,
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

  const remainRow = db
    .prepare(`SELECT COUNT(*) AS n FROM comments WHERE ${where.join(" AND ")}`)
    .get(...params);

  return {
    batchRunId,
    scanned: pre.scanned,
    filteredNoise: pre.filteredNoise,
    totalChunks: chunks.length,
    processedChunks,
    failedChunks,
    scoredComments,
    addedLeads,
    remainingPending: remainRow ? remainRow.n : 0,
    providersUsed: [...providersUsed],
    errors,
  };
}
