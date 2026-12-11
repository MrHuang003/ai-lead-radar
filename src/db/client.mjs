import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { migrateJsonToSqlite } from "./migrate-json.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");
const defaultDataDir = path.join(rootDir, "data");
const schemaPath = path.join(__dirname, "schema.sql");

export const DEFAULT_SETTINGS = {
  industry: "合肥驾校",
  business: "合肥本地驾校招生，C1 / C2 都能报，可以分期，主推周末班。",
  aiMode: "auto",
  apiBase: "https://api.openai.com/v1",
  apiKey: "",
  apiModel: "gpt-4o-mini",
  dailyLimit: 20,
  delayMin: 30,
  delayMax: 90,
  dryRun: true,
  commentLimit: 30,
  webhookUrl: "",
  webhookType: "auto",
  feishuAppId: "",
  feishuAppSecret: "",
  feishuBitableAppToken: "",
  feishuBitableTableId: "",
  autoNotifyOnMonitor: true,
  xhsMcpUrl: "http://127.0.0.1:18060/mcp",
  tikhubApiKey: "",
  tikhubApiBase: "https://api.tikhub.io",
  tikhubConcurrency: 5,
  defaultSearchAdapter: "auto",
  // 搜作品 / 采评论默认筛选：作品页面板、一步快扫、AI 助手、MCP、评论监控共用
  collectFilters: {
    work: { publishDays: 90, sortType: "0", contentType: "0", minComments: 20 },
    comment: { sinceDays: 0, locations: [], includeWords: [], excludeWords: [] },
  },
};

let dbInstance = null;
let currentDbPath = null;

function stableHash(input) {
  return crypto.createHash("sha1").update(String(input)).digest("hex").slice(0, 16);
}

function intentLevelFromScore(score) {
  const n = Number(score) || 0;
  if (n >= 75) return "high";
  if (n >= 55) return "medium";
  return "low";
}

function extractUid(url) {
  if (!url) return "";
  const match = /\/user\/([^/?#]+)/.exec(String(url));
  return match ? match[1] : "";
}

export function getDb(customPath) {
  const targetPath = customPath || process.env.RADAR_DB_PATH || path.join(defaultDataDir, "radar.sqlite");
  if (dbInstance && currentDbPath === targetPath) return dbInstance;

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      /* ignore */
    }
  }

  if (targetPath !== ":memory:") {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec(fs.readFileSync(schemaPath, "utf8"));
  dbInstance = db;
  currentDbPath = targetPath;

  // 若新建空库且同目录下存在旧版 db.json，自动无损迁入
  if (targetPath !== ":memory:") {
    const legacyJson = path.join(path.dirname(targetPath), "db.json");
    const migratedFlag = db.prepare("SELECT value_json FROM settings WHERE key = 'meta:migratedFromJsonAt'").get();
    const counts = db.prepare("SELECT (SELECT COUNT(*) FROM works) + (SELECT COUNT(*) FROM leads) + (SELECT COUNT(*) FROM batches) AS total").get();
    if (!migratedFlag && (!counts || counts.total === 0) && fs.existsSync(legacyJson)) {
      migrateJsonToSqlite(db, legacyJson);
    }
  }

  return db;
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }
}

export function getDbStats() {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM works) AS works,
        (SELECT COUNT(*) FROM comments) AS comments,
        (SELECT COUNT(*) FROM leads) AS leads,
        (SELECT COUNT(*) FROM send_logs) AS sendLogs,
        (SELECT COUNT(*) FROM batches) AS batches`,
    )
    .get();
  return { path: currentDbPath, ...row };
}

/* ---------------- settings & meta ---------------- */

export function getSettings() {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM settings WHERE key = 'app_settings'").get();
  if (!row) {
    setSettings(DEFAULT_SETTINGS);
    return { ...DEFAULT_SETTINGS };
  }
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(row.value_json) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function setSettings(patch) {
  const db = getDb();
  const existingRow = db.prepare("SELECT value_json FROM settings WHERE key = 'app_settings'").get();
  let current = { ...DEFAULT_SETTINGS };
  if (existingRow) {
    try {
      current = { ...DEFAULT_SETTINGS, ...JSON.parse(existingRow.value_json) };
    } catch {
      current = { ...DEFAULT_SETTINGS };
    }
  }
  const merged = { ...current, ...patch };
  db.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES ('app_settings', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(merged), new Date().toISOString());
  return { ...merged };
}

export function getMeta(key) {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM settings WHERE key = ?").get(`meta:${key}`);
  if (!row) return undefined;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return row.value_json;
  }
}

export function setMeta(key, value) {
  const db = getDb();
  db.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(`meta:${key}`, JSON.stringify(value), new Date().toISOString());
}

/* ---------------- works & comments (v1.0 SPEC APIs) ---------------- */

export function upsertWorks(works) {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO works (
      id, platform, platform_work_id, keyword, title, author_name, author_url,
      work_url, like_count, comment_count, published_at, collected_at, comments_synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, platform_work_id) DO UPDATE SET
      keyword = CASE WHEN excluded.keyword != '' THEN excluded.keyword ELSE works.keyword END,
      title = CASE WHEN excluded.title != '' THEN excluded.title ELSE works.title END,
      author_name = CASE WHEN excluded.author_name != '' THEN excluded.author_name ELSE works.author_name END,
      author_url = CASE WHEN excluded.author_url != '' THEN excluded.author_url ELSE works.author_url END,
      like_count = MAX(works.like_count, excluded.like_count),
      comment_count = MAX(works.comment_count, excluded.comment_count),
      published_at = CASE WHEN excluded.published_at != '' THEN excluded.published_at ELSE works.published_at END,
      comments_synced_at = COALESCE(excluded.comments_synced_at, works.comments_synced_at)
  `);

  const ids = [];
  db.exec("BEGIN");
  try {
    for (const w of Array.isArray(works) ? works : []) {
      const platform = String(w.platform || "douyin");
      const platformWorkId = String(w.platformWorkId || w.id || stableHash(w.workUrl || w.title || Math.random()));
      const id = w.id && String(w.id).includes(":") ? String(w.id) : `${platform}:${platformWorkId}`;
      stmt.run(
        id,
        platform,
        platformWorkId,
        String(w.keyword || ""),
        String(w.title || ""),
        String(w.authorName || w.author || ""),
        String(w.authorUrl || ""),
        String(w.workUrl || w.url || ""),
        Number(w.likeCount ?? w.likes) || 0,
        Number(w.commentCount) || 0,
        String(w.publishedAt || ""),
        w.collectedAt || now,
        w.commentsSyncedAt || null,
      );
      ids.push(id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return ids;
}

export function listWorks({ platform = "", keyword = "", limit = 100, offset = 0 } = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (platform) {
    where.push("platform = ?");
    params.push(platform);
  }
  if (keyword) {
    where.push("(keyword LIKE ? OR title LIKE ?)");
    params.push(`%${keyword}%`, `%${keyword}%`);
  }
  const sql = `SELECT * FROM works ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY collected_at DESC LIMIT ? OFFSET ?`;
  params.push(Number(limit) || 100, Number(offset) || 0);
  return db.prepare(sql).all(...params);
}

export function upsertComments(comments) {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO comments (
      id, work_id, platform, platform_comment_id, author_name, author_uid, author_url,
      ip_location, content, like_count, commented_at, collected_at, ai_status, ai_batch_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let inserted = 0;
  db.exec("BEGIN");
  try {
    for (const c of Array.isArray(comments) ? comments : []) {
      const content = String(c.content ?? c.text ?? "").trim();
      if (!content || !c.workId) continue;
      const platform = String(c.platform || "douyin");
      const platformCommentId = String(c.platformCommentId || c.id || "");
      const id =
        c.id && String(c.id).includes(":")
          ? String(c.id)
          : platformCommentId
            ? `${platform}:${platformCommentId}`
            : `${platform}:${stableHash(`${c.workId}|${c.authorName || c.author || ""}|${content}`)}`;
      const res = stmt.run(
        id,
        String(c.workId),
        platform,
        platformCommentId,
        String(c.authorName || c.author || ""),
        String(c.authorUid || extractUid(c.authorUrl) || ""),
        String(c.authorUrl || ""),
        String(c.ipLocation || ""),
        content,
        Number(c.likeCount ?? c.likes) || 0,
        String(c.commentedAt || ""),
        c.collectedAt || now,
        String(c.aiStatus || "pending"),
        c.aiBatchId || null,
      );
      if (res.changes > 0) inserted += 1;
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { total: Array.isArray(comments) ? comments.length : 0, inserted };
}

export function queryComments({ workId = "", aiStatus = "", ipLocation = "", keyword = "", since = "", limit = 100, offset = 0 } = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (workId) {
    where.push("work_id = ?");
    params.push(workId);
  }
  if (aiStatus) {
    where.push("ai_status = ?");
    params.push(aiStatus);
  }
  if (ipLocation) {
    where.push("ip_location = ?");
    params.push(ipLocation);
  }
  if (keyword) {
    where.push("content LIKE ?");
    params.push(`%${keyword}%`);
  }
  if (since) {
    where.push("collected_at > ?");
    params.push(since);
  }
  const sql = `SELECT * FROM comments ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY collected_at DESC LIMIT ? OFFSET ?`;
  params.push(Number(limit) || 100, Number(offset) || 0);
  return db.prepare(sql).all(...params);
}

/* ---------------- batches (v0.1 compatible APIs backed by SQLite) ---------------- */

export function listBatches() {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM batches ORDER BY created_at DESC LIMIT 50").all();
  return rows.map((b) => {
    let workIds = [];
    try {
      workIds = JSON.parse(b.work_ids_json || "[]");
    } catch {
      workIds = [];
    }
    let commentCount = 0;
    if (workIds.length) {
      const placeholders = workIds.map(() => "?").join(",");
      const cRow = db.prepare(`SELECT COUNT(*) AS n FROM comments WHERE work_id IN (${placeholders})`).get(...workIds);
      commentCount = cRow ? cRow.n : 0;
    }
    const lRow = db.prepare("SELECT COUNT(*) AS n FROM leads WHERE batch_id = ?").get(b.id);
    return {
      id: b.id,
      keyword: b.keyword,
      createdAt: b.created_at,
      videoCount: workIds.length,
      commentCount,
      leadCount: lRow ? lRow.n : 0,
      analyzedAt: b.analyzed_at || null,
    };
  });
}

export function getBatch(id) {
  const db = getDb();
  const b = db.prepare("SELECT * FROM batches WHERE id = ?").get(id);
  if (!b) return null;
  let workIds = [];
  try {
    workIds = JSON.parse(b.work_ids_json || "[]");
  } catch {
    workIds = [];
  }
  const videos = workIds
    .map((wid) => {
      const w = db.prepare("SELECT * FROM works WHERE id = ?").get(wid);
      if (!w) return null;
      const comments = db
        .prepare("SELECT * FROM comments WHERE work_id = ? ORDER BY rowid ASC")
        .all(wid)
        .map((c) => ({
          id: c.platform_comment_id || c.id,
          text: c.content,
          author: c.author_name,
          authorUrl: c.author_url || null,
          ipLocation: c.ip_location || "",
          likes: c.like_count,
          kind: "text",
        }));
      return {
        id: w.platform_work_id,
        url: w.work_url,
        title: w.title,
        comments,
      };
    })
    .filter(Boolean);

  return {
    id: b.id,
    keyword: b.keyword,
    createdAt: b.created_at,
    analyzedAt: b.analyzed_at || null,
    summary: b.summary || "",
    viral: b.viral_json ? JSON.parse(b.viral_json) : undefined,
    viralProvider: b.viral_provider || undefined,
    videos,
  };
}

export function addBatch(batch) {
  const db = getDb();
  const createdAt = batch.createdAt || new Date().toISOString();
  const workIds = [];

  for (const video of Array.isArray(batch.videos) ? batch.videos : []) {
    const platform = String(video.platform || "douyin");
    const platformWorkId = String(video.id);
    const workId = `${platform}:${platformWorkId}`;
    workIds.push(workId);
    upsertWorks([
      {
        id: workId,
        platform,
        platformWorkId,
        keyword: batch.keyword,
        title: video.title,
        workUrl: video.url,
        commentCount: (video.comments || []).length,
        collectedAt: createdAt,
        commentsSyncedAt: createdAt,
      },
    ]);
    upsertComments(
      (video.comments || []).map((c) => ({
        workId,
        platform,
        platformCommentId: c.id || "",
        authorName: c.author || "",
        authorUrl: c.authorUrl || "",
        ipLocation: c.ipLocation || "",
        content: c.text,
        likeCount: c.likes,
        collectedAt: createdAt,
      })),
    );
  }

  db.prepare(
    `INSERT OR REPLACE INTO batches (id, keyword, created_at, analyzed_at, summary, work_ids_json, viral_json, viral_provider)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    batch.id,
    batch.keyword,
    createdAt,
    batch.analyzedAt || null,
    batch.summary || "",
    JSON.stringify(workIds),
    batch.viral ? JSON.stringify(batch.viral) : null,
    batch.viralProvider || null,
  );
  return batch;
}

export function updateBatch(id, patch) {
  const db = getDb();
  const current = db.prepare("SELECT * FROM batches WHERE id = ?").get(id);
  if (!current) return null;
  db.prepare(
    `UPDATE batches SET
      analyzed_at = ?,
      summary = ?,
      viral_json = ?,
      viral_provider = ?
     WHERE id = ?`,
  ).run(
    patch.analyzedAt !== undefined ? patch.analyzedAt : current.analyzed_at,
    patch.summary !== undefined ? patch.summary : current.summary,
    patch.viral !== undefined ? JSON.stringify(patch.viral) : current.viral_json,
    patch.viralProvider !== undefined ? patch.viralProvider : current.viral_provider,
    id,
  );
  return getBatch(id);
}

/* ---------------- leads ---------------- */

function rowToLead(row) {
  if (!row) return null;
  return {
    id: row.id,
    platform: row.platform,
    batchId: row.batch_id || "",
    keyword: row.keyword || "",
    nickname: row.author_name,
    secUid: row.author_uid || null,
    profileUrl: row.author_url || "",
    ipLocation: row.ip_location || "",
    comment: row.comment_text,
    videoId: row.work_id ? row.work_id.split(":").slice(1).join(":") : "",
    videoTitle: row.video_title || "",
    videoUrl: row.video_url || "",
    intent: row.intent_tag || "其他",
    intentLevel: row.intent_level,
    score: row.score,
    reason: row.reason || "",
    draft: row.draft_message || "",
    aiProvider: row.ai_provider || "",
    status: row.status,
    followStatus: row.follow_status,
    sendStatus: row.send_status,
    sentAt: row.sent_at,
    note: row.note || "",
    createdAt: row.created_at,
  };
}

export function listLeads({ status = "", intentLevel = "", platform = "", q = "" } = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (status) {
    where.push("status = ?");
    params.push(status);
  }
  if (intentLevel) {
    where.push("intent_level = ?");
    params.push(intentLevel);
  }
  if (platform) {
    where.push("platform = ?");
    params.push(platform);
  }
  if (q) {
    where.push("(author_name LIKE ? OR comment_text LIKE ? OR draft_message LIKE ? OR keyword LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const sql = `SELECT * FROM leads ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, score DESC`;
  return db.prepare(sql).all(...params).map(rowToLead);
}

export function addLeads(leads) {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO leads (
      id, platform, author_uid, author_name, author_url, ip_location, comment_id, work_id,
      batch_id, keyword, video_title, video_url, comment_text, intent_level, intent_tag,
      score, reason, draft_message, ai_provider, status, follow_status, send_status,
      sent_at, note, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const inserted = [];
  db.exec("BEGIN");
  try {
    for (const lead of Array.isArray(leads) ? leads : []) {
      const platform = String(lead.platform || "douyin");
      const id = lead.id || `lead_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const workId = lead.videoId ? `${platform}:${lead.videoId}` : null;
      const workExists = workId ? db.prepare("SELECT 1 FROM works WHERE id = ?").get(workId) : null;
      const res = stmt.run(
        id,
        platform,
        String(lead.secUid || extractUid(lead.profileUrl) || ""),
        String(lead.nickname || "匿名"),
        String(lead.profileUrl || ""),
        String(lead.ipLocation || ""),
        lead.commentId || null,
        workExists ? workId : null,
        String(lead.batchId || ""),
        String(lead.keyword || ""),
        String(lead.videoTitle || ""),
        String(lead.videoUrl || ""),
        String(lead.comment || ""),
        lead.intentLevel || intentLevelFromScore(lead.score),
        String(lead.intent || "其他"),
        Number(lead.score) || 0,
        String(lead.reason || ""),
        String(lead.draft || ""),
        String(lead.aiProvider || ""),
        String(lead.status || "new"),
        lead.followStatus || null,
        lead.sendStatus || null,
        lead.sentAt || null,
        String(lead.note || ""),
        lead.createdAt || now,
        now,
      );
      if (res.changes > 0) {
        inserted.push(getLead(id));
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return inserted;
}

export function getLead(id) {
  const db = getDb();
  return rowToLead(db.prepare("SELECT * FROM leads WHERE id = ?").get(id));
}

export function updateLead(id, patch) {
  const db = getDb();
  const current = db.prepare("SELECT * FROM leads WHERE id = ?").get(id);
  if (!current) return null;
  db.prepare(
    `UPDATE leads SET
      draft_message = ?,
      status = ?,
      follow_status = ?,
      send_status = ?,
      sent_at = ?,
      note = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.draft !== undefined ? patch.draft : current.draft_message,
    patch.status !== undefined ? patch.status : current.status,
    patch.followStatus !== undefined ? patch.followStatus : current.follow_status,
    patch.sendStatus !== undefined ? patch.sendStatus : current.send_status,
    patch.sentAt !== undefined ? patch.sentAt : current.sent_at,
    patch.note !== undefined ? patch.note : current.note,
    new Date().toISOString(),
    id,
  );
  return getLead(id);
}

/* ---------------- send_logs ---------------- */

export function addSend(row) {
  const db = getDb();
  const id = row.id || `send_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const leadExists = row.leadId ? db.prepare("SELECT 1 FROM leads WHERE id = ?").get(row.leadId) : null;
  db.prepare(
    `INSERT OR REPLACE INTO send_logs (
      id, lead_id, platform, account_alias, nickname, mode, message_text, result, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    leadExists ? String(row.leadId) : null,
    String(row.platform || "douyin"),
    String(row.accountAlias || "default"),
    String(row.nickname || ""),
    String(row.mode || "dry"),
    String(row.text || ""),
    String(row.result || "planned"),
    String(row.error || ""),
    row.at || new Date().toISOString(),
  );
  return row;
}

export function sendsToday(accountAlias = "") {
  const db = getDb();
  const day = new Date().toLocaleDateString("sv-SE");
  if (accountAlias) {
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM send_logs WHERE mode = 'real' AND account_alias = ? AND substr(created_at, 1, 10) = ?")
      .get(accountAlias, day);
    return row ? row.n : 0;
  }
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM send_logs WHERE mode = 'real' AND substr(created_at, 1, 10) = ?")
    .get(day);
  return row ? row.n : 0;
}
