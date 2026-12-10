import { Router } from "express";
import { generateOriginalRewrite, saveContentDraft, listContentDrafts, deleteContentDraft } from "../engine/viral.mjs";

export function createViralRouter({ rootDir }) {
  const router = Router();

  router.post("/api/viral/rewrite", async (req, res) => {
    const templateName = String(req.body?.templateName || "痛点避坑模板").trim();
    const structure = String(req.body?.structure || "").trim();
    const targetPlatform = String(req.body?.targetPlatform || "douyin").trim();
    const extraContext = String(req.body?.extraContext || "").trim();
    const aiModeOverride = typeof req.body?.aiMode === "string" ? req.body.aiMode.trim() : "";
    const autoSave = req.body?.autoSave !== false;

    try {
      const { provider, data, fallback = false, fallbackReason = "" } = await generateOriginalRewrite({
        templateName,
        structure,
        targetPlatform,
        extraContext,
        aiModeOverride,
        cwd: rootDir,
      });
      const titles = (Array.isArray(data.titles) ? data.titles : []).slice(0, 3);
      const body = String(data.body || "").trim();
      const draft = autoSave
        ? saveContentDraft({ targetPlatform, templateName, structure, titles, body, aiProvider: provider })
        : { targetPlatform, templateName, structure, titles, body, aiProvider: provider };
      res.json({ ok: true, provider, fallback, fallbackReason, draft });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.get("/api/content-drafts", (_req, res) => {
    res.json({ drafts: listContentDrafts(50) });
  });

  router.post("/api/content-drafts", (req, res) => {
    const body = String(req.body?.body || "").trim();
    if (!body) return res.status(400).json({ error: "正文草稿不能为空。" });
    const draft = saveContentDraft({
      targetPlatform: req.body?.targetPlatform || "douyin",
      templateName: req.body?.templateName || "手动草稿",
      structure: req.body?.structure || "",
      titles: Array.isArray(req.body?.titles) ? req.body.titles : [],
      body,
      aiProvider: req.body?.aiProvider || "manual",
    });
    res.json({ ok: true, draft });
  });

  router.delete("/api/content-drafts/:id", (req, res) => {
    const ok = deleteContentDraft(req.params.id);
    if (!ok) return res.status(404).json({ error: "草稿不存在" });
    res.json({ ok: true });
  });

  return router;
}
