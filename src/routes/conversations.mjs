import fs from "node:fs";
import path from "node:path";
import { Router } from "express";

/**
 * AI 助手历史会话：每段对话存成 data/conversations/<id>.json（data/ 不进仓库）。
 * 只存给人看的文字和附件名，不存附件内容。
 */
const ID_RE = /^c_[a-z0-9_]{6,40}$/;
const MAX_MESSAGES = 200;
const MAX_TEXT = 8000;
const MAX_KEEP = 100; // 最多留最近 100 段，多了删最旧的

function cleanMessages(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(-MAX_MESSAGES).map((m) => ({
    role: m?.role === "user" ? "user" : "ai",
    text: String(m?.text || "").slice(0, MAX_TEXT),
    files: Array.isArray(m?.files) ? m.files.slice(0, 6).map((f) => String(f || "").slice(0, 80)) : [],
    note: String(m?.note || "").slice(0, 120),
    at: String(m?.at || new Date().toISOString()).slice(0, 40),
  }));
}

export function createConversationsRouter({ rootDir }) {
  const router = Router();
  const dir = path.join(path.dirname(process.env.RADAR_DB_PATH || path.join(rootDir, "data", "radar.sqlite")), "conversations");
  const fileOf = (id) => path.join(dir, `${id}.json`);
  const ensureDir = () => fs.mkdirSync(dir, { recursive: true });
  const read = (id) => {
    try {
      return JSON.parse(fs.readFileSync(fileOf(id), "utf8"));
    } catch {
      return null;
    }
  };
  const list = () => {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json") && ID_RE.test(f.slice(0, -5)))
      .map((f) => read(f.slice(0, -5)))
      .filter(Boolean)
      .map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, count: (c.messages || []).length }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  };

  router.get("/api/conversations", (_req, res) => {
    res.json({ conversations: list() });
  });

  router.get("/api/conversations/:id", (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: "会话编号不对。" });
    const c = read(req.params.id);
    if (!c) return res.status(404).json({ error: "这段对话不存在或已删除。" });
    res.json({ conversation: c });
  });

  router.put("/api/conversations/:id", (req, res) => {
    const id = req.params.id;
    if (!ID_RE.test(id)) return res.status(400).json({ error: "会话编号不对。" });
    const messages = cleanMessages(req.body?.messages);
    const old = read(id);
    const firstUser = messages.find((m) => m.role === "user")?.text || "";
    const title = String(req.body?.title || old?.title || firstUser || "新对话").replace(/\s+/g, " ").trim().slice(0, 40) || "新对话";
    const conv = { id, title, createdAt: old?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(), messages };
    ensureDir();
    const target = fileOf(id);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(conv, null, 2));
    fs.renameSync(tmp, target);
    // 只在超过上限时再按修改时间淘汰最旧文件，避免每次保存都解析全部历史 JSON
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && ID_RE.test(f.slice(0, -5)));
    if (files.length > MAX_KEEP) {
      const sorted = files
        .map((f) => ({ f, mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const extra of sorted.slice(MAX_KEEP)) fs.rmSync(path.join(dir, extra.f), { force: true });
    }
    res.json({ conversation: { id, title, updatedAt: conv.updatedAt, count: messages.length } });
  });

  router.delete("/api/conversations/:id", (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: "会话编号不对。" });
    fs.rmSync(fileOf(req.params.id), { force: true });
    res.json({ ok: true });
  });

  router.post("/api/conversations/batch-delete", (req, res) => {
    const raw = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = [...new Set(raw.map((x) => String(x || "").trim()).filter((id) => ID_RE.test(id)))];
    if (!ids.length) return res.status(400).json({ error: "请先选择要删除的对话。" });
    let deleted = 0;
    for (const id of ids) {
      const f = fileOf(id);
      if (fs.existsSync(f)) {
        fs.rmSync(f, { force: true });
        deleted += 1;
      }
    }
    res.json({ ok: true, deleted });
  });

  return router;
}
