import { Router } from "express";
import { getAdapter, listAdapters } from "../adapters/registry.mjs";
import { upsertWorks, upsertComments, addBatch } from "../db/index.mjs";

export function createAdaptersRouter() {
  const router = Router();

  router.get("/api/adapters", async (_req, res) => {
    res.json({ adapters: listAdapters() });
  });

  router.get("/api/adapters/:id/health", async (req, res) => {
    const adapter = getAdapter(req.params.id);
    if (!adapter) return res.status(404).json({ error: `找不到适配器：${req.params.id}` });
    try {
      const status = await adapter.healthCheck();
      res.json({ id: adapter.id, ...status });
    } catch (error) {
      res.status(500).json({ id: adapter.id, ok: false, error: error.message });
    }
  });

  /**
   * 通用 CSV 评论导入接口：支持直接提交 csvText（无需平台登录态），自动入库 works/comments 并生成可分析批次。
   */
  router.post("/api/import/csv", async (req, res) => {
    const adapter = getAdapter("csv-import");
    if (!adapter) return res.status(500).json({ error: "CSV 导入适配器未注册" });
    const csvText = String(req.body?.csvText || "");
    if (!csvText.trim()) return res.status(400).json({ error: "请提供 csvText 内容。" });

    const keyword = String(req.body?.keyword || "CSV导入").trim() || "CSV导入";
    const defaultPlatform = String(req.body?.platform || "csv").trim() || "csv";
    const columnMap = req.body?.columnMap && typeof req.body.columnMap === "object" ? req.body.columnMap : {};

    try {
      const { works, comments } = await adapter.importFile({
        csvText,
        defaultPlatform,
        keyword,
        columnMap,
      });
      if (!comments.length) {
        return res.status(400).json({ error: "没有解析到有效评论行，请检查表头是否包含「评论内容」或 content 列。" });
      }

      upsertWorks(works);
      const commentStats = upsertComments(comments);

      // 同时写入一条兼容批次记录，方便在现有「采集客户 / 爆款拆解」面板里直接选用
      const commentsByWork = new Map();
      for (const c of comments) {
        if (!commentsByWork.has(c.workId)) commentsByWork.set(c.workId, []);
        commentsByWork.get(c.workId).push({
          id: c.platformCommentId || "",
          text: c.content,
          author: c.authorName,
          authorUrl: c.authorUrl || null,
          ipLocation: c.ipLocation || "",
          likes: c.likeCount,
          kind: "text",
        });
      }
      const batchId = `batch_csv_${Date.now()}`;
      addBatch({
        id: batchId,
        keyword,
        createdAt: new Date().toISOString(),
        videos: works.map((w) => ({
          id: w.platformWorkId,
          platform: w.platform,
          url: w.workUrl || "",
          title: w.title,
          comments: commentsByWork.get(w.id) || [],
        })),
      });

      res.json({
        ok: true,
        batchId,
        worksCount: works.length,
        parsedComments: commentStats.total,
        insertedComments: commentStats.inserted,
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}
