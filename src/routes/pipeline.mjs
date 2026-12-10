import { Router } from "express";
import { runChunkedScoringPipeline } from "../engine/ai-pipeline.mjs";
import { listLeads } from "../db/index.mjs";

function csvCell(value) {
  const text = String(value ?? "").replace(/\r?\n/g, " ");
  if (/[",]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function createPipelineRouter({ newJob, logJob, finishJob, failJob, rootDir }) {
  const router = Router();

  // 启动 AI 分片并发挑客任务（支持断点续跑）
  router.post("/api/pipeline/score", (req, res) => {
    const workIds = Array.isArray(req.body?.workIds) ? req.body.workIds.map(String).filter(Boolean) : [];
    const chunkSize = Math.max(10, Math.min(60, Number(req.body?.chunkSize) || 60));
    const maxChunks = Math.max(0, Number(req.body?.maxChunks) || 0);
    const aiModeOverride = typeof req.body?.aiMode === "string" ? req.body.aiMode.trim() : "";

    const job = newJob("score_pipeline");
    (async () => {
      try {
        const result = await runChunkedScoringPipeline({
          workIds,
          chunkSize,
          maxChunks,
          aiModeOverride,
          cwd: rootDir,
          onProgress: ({ phase, message, percent }) => {
            if (phase) job.phase = phase;
            if (message) logJob(job, message, percent);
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
    const intentLevel = String(req.query.intentLevel || "").trim();
    const q = String(req.query.q || "").trim();
    const leads = listLeads({ status, intentLevel, q });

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
