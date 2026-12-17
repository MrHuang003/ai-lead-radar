import { Router } from "express";
import { runChunkedScoringPipeline } from "../engine/ai-pipeline.mjs";
import { listLeads } from "../db/index.mjs";
import { initFeed, pushFeed, bump, clip } from "../engine/job-feed.mjs";

function csvCell(value) {
  let text = String(value ?? "").replace(/\r?\n/g, " ");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function createPipelineRouter({ newJob, logJob, finishJob, failJob, rootDir }) {
  const router = Router();

  // 启动 AI 分片并发挑客任务（支持断点续跑）
  router.post("/api/pipeline/score", (req, res) => {
    const workIds = Array.isArray(req.body?.workIds) ? req.body.workIds.map(String).filter(Boolean) : [];
    const commentIds = Array.isArray(req.body?.commentIds) ? req.body.commentIds.map(String).filter(Boolean).slice(0, 2000) : [];
    const chunkSize = Math.max(10, Math.min(60, Number(req.body?.chunkSize) || 60));
    const maxChunks = Math.max(0, Number(req.body?.maxChunks) || 0);
    const aiModeOverride = typeof req.body?.aiMode === "string" ? req.body.aiMode.trim() : "";

    const job = initFeed(newJob("score_pipeline"));
    job.chunks = { total: 0, done: 0, failed: 0, running: [] };
    (async () => {
      try {
        const result = await runChunkedScoringPipeline({
          workIds,
          commentIds,
          chunkSize,
          maxChunks,
          aiModeOverride,
          cwd: rootDir,
          shouldStop: () => Boolean(job.cancelRequested),
          onProgress: ({ phase, message, percent, prefilter, chunksPlanned, chunkStart, chunkDone, chunkFail }) => {
            if (phase) job.phase = phase;
            if (message) logJob(job, message, percent);
            if (prefilter) bump(job, "noise", prefilter.filteredNoise || 0);
            if (chunksPlanned !== undefined) job.chunks.total = chunksPlanned;
            if (chunkStart) job.chunks.running = [...new Set([...job.chunks.running, chunkStart.index])];
            const end = chunkDone || chunkFail;
            if (end) {
              job.chunks.running = job.chunks.running.filter((i) => i !== end.index);
              job.chunks[chunkDone ? "done" : "failed"] += 1;
            }
            if (chunkDone) {
              job.provider = chunkDone.provider;
              bump(job, "judged", chunkDone.size);
              bump(job, "hits", chunkDone.hits.length);
              for (const o of chunkDone.others) pushFeed(job, "judge", { who: clip(o.nickname, 14), loc: clip(o.loc, 8), text: clip(o.comment, 70), hit: false });
              for (const h of chunkDone.hits) pushFeed(job, "judge", { who: clip(h.nickname, 14), loc: clip(h.loc, 8), text: clip(h.comment, 70), hit: true, score: h.score, intent: clip(h.intent, 8) });
            }
          },
        });
        finishJob(job, result);
      } catch (error) {
        failJob(job, error);
      }
    })();

    res.json({ job });
  });

  // 一键导出意向客户 CSV（带 UTF-8 BOM，Excel 直接打开不乱码）
  router.get("/api/leads/export.csv", (req, res) => {
    const status = String(req.query.status || "").trim();
    const platform = String(req.query.platform || "").trim();
    const intentLevel = String(req.query.intentLevel || "").trim();
    const q = String(req.query.q || "").trim();
    const leads = listLeads({ status, platform, intentLevel, q });

    const headers = [
      "平台",
      "昵称",
      "属地",
      "意向等级",
      "意向分",
      "需求标签",
      "判定理由",
      "评论原话",
      "私信草稿",
      "主页链接",
      "来源作品",
      "跟进状态",
      "入库时间",
    ];
    const lines = [headers.map(csvCell).join(",")];
    for (const l of leads) {
      lines.push(
        [
          l.platform || "douyin",
          l.nickname,
          l.ipLocation || "",
          l.intentLevel || "",
          l.score,
          l.intent,
          l.reason,
          l.comment,
          l.draft,
          l.profileUrl,
          l.videoTitle,
          l.status,
          l.createdAt,
        ]
          .map(csvCell)
          .join(","),
      );
    }

    const filename = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(`\uFEFF${lines.join("\r\n")}`);
  });

  return router;
}
