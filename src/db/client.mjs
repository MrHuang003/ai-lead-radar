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
  industry: "",
  business: "",
  aiMode: "auto",
  apiBase: "https://api.openai.com/v1",
  apiKey: "",
  apiModel: "gpt-4o-mini",
  reasoningEffort: "auto", // auto / none / low / medium / high
  cliModel: "",
  ollamaModel: "",
  scoreModels: [], // 挑客户一起打分的模型（2–3 个，走接口）；空 = 只用 apiModel 一个
  // 业务情况分栏：卖什么、卖给谁、在哪做、优势、不承诺、价格门槛；前端拼成一段存进 business 给 AI 看
  businessFields: null,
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
  xhsMcpExe: "", // 小红书工具 xiaohongshu-mcp 的位置；空 = 用默认位置
  tikhubApiKey: "",
  tikhubApiBase: "https://api.tikhub.io",
  tikhubConcurrency: 5,
  defaultSearchAdapter: "auto",
  searchSources: null, // { douyin, xhs }：tikhub / local / off；null = 填了 TikHub Key 走 TikHub，没填走本地
  // 发信账号：每个平台准备登记几个号（1-10），格子顺序就是轮换顺序
  accountSlots: { douyin: 1, xhs: 1 },
  // 每个平台当前在用的号（send_accounts.id），发满自动换下一个
  currentAccount: { douyin: "", xhs: "" },
  // 搜作品 / 采评论默认筛选：作品页面板、一步快扫、AI 助手、MCP、评论监控共用
  // 搜索词库：[{ city, industry, region[], words[], exclude[] }]；null = 还没存过（按行业关键词先猜一项）
  searchProfiles: null,
  collectFilters: {
    work: { publishDays: 90, sortType: "0", contentType: "0", minComments: 20, expand: true, deep: false },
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
  ensureColumn(db, "send_logs", "action", "TEXT NOT NULL DEFAULT 'dm'"); // dm 私信 / reply 回复评论
  ensureColumn(db, "monitors", "channel", "TEXT NOT NULL DEFAULT 'local'"); // 监控走哪条通道：local 本地 / tikhub
  ensureColumn(db, "leads", "reply_draft", "TEXT NOT NULL DEFAULT ''"); // 公开评论区回复话术（与私信 draft_message 分开存）
  db.exec("CREATE INDEX IF NOT EXISTS idx_send_logs_lead_action ON send_logs(lead_id, mode, result, action)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_send_logs_acct_action ON send_logs(account_alias, action, mode, result, created_at DESC)");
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

function ensureColumn(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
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
      work_url = CASE
        WHEN excluded.work_url LIKE '%xsec_token=%' THEN excluded.work_url
        WHEN excluded.work_url != '' AND works.work_url NOT LIKE '%xsec_token=%' THEN excluded.work_url
        ELSE works.work_url
      END,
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

const IS_LEAD_SQL = "EXISTS (SELECT 1 FROM leads l WHERE l.comment_id = comments.id)";

/** 评论池的筛选条件拼成 WHERE；aiStatus 多两个值：lead = 挑中成客户的，notLead = AI 判过、不是客户的（含已过滤噪音） */
function commentWhere({ workId = "", aiStatus = "", ipLocation = "", keyword = "", since = "", sinceDays = 0, platform = "", source = "" } = {}) {
  const where = [];
  const params = [];
  if (platform) {
    where.push("platform = ?");
    params.push(platform);
  }
  // source：按「哪个关键词采来的」筛（作品的 keyword）
  if (source) {
    where.push("work_id IN (SELECT id FROM works WHERE keyword = ?)");
    params.push(source);
  }
  if (workId) {
    where.push("work_id = ?");
    params.push(workId);
  }
  if (aiStatus === "lead") {
    where.push(IS_LEAD_SQL);
  } else if (aiStatus === "notLead") {
    where.push(`ai_status IN ('scored', 'filtered_noise') AND NOT ${IS_LEAD_SQL}`);
  } else if (aiStatus) {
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
  // sinceDays：只看最近 N 天发的评论（按评论时间，不是入库时间）；没有评论时间的不算在内
  if (Number(sinceDays) > 0) {
    where.push("commented_at != '' AND commented_at >= ?");
    params.push(new Date(Date.now() - Number(sinceDays) * 86_400_000).toISOString());
  }
  return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

export function queryComments({ limit = 100, offset = 0, ...filters } = {}) {
  const db = getDb();
  const { sql, params } = commentWhere(filters);
  return db
    .prepare(`SELECT *, ${IS_LEAD_SQL} AS is_lead FROM comments ${sql} ORDER BY collected_at DESC LIMIT ? OFFSET ?`)
    .all(...params, Number(limit) || 100, Number(offset) || 0);
}

export function countComments(filters = {}) {
  const { sql, params } = commentWhere(filters);
  return getDb().prepare(`SELECT COUNT(*) AS n FROM comments ${sql}`).get(...params)?.n || 0;
}

/** 评论池分类按钮上的数量：全部 / 待筛选 / 不是客户 / 客户 */
export function commentBuckets() {
  return getDb()
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN ai_status = 'pending' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN ai_status IN ('scored', 'filtered_noise') AND NOT ${IS_LEAD_SQL} THEN 1 ELSE 0 END) AS notLead,
              SUM(CASE WHEN ${IS_LEAD_SQL} THEN 1 ELSE 0 END) AS lead
         FROM comments`,
    )
    .get();
}

/* ---------------- 删除与撤销：成了客户的评论、带客户的作品不删（客户库回复要用） ---------------- */
function placeholders(n) {
  return Array.from({ length: n }, () => "?").join(",");
}

function insertRows(db, table, rows) {
  let n = 0;
  for (const row of rows) {
    const cols = Object.keys(row).filter((k) => k !== "is_lead");
    const info = db.prepare(`INSERT OR IGNORE INTO ${table} (${cols.join(",")}) VALUES (${placeholders(cols.length)})`).run(...cols.map((c) => row[c]));
    n += Number(info.changes) || 0;
  }
  return n;
}

/** 删评论：ids 指定的，或 scope = "notLead" 一次清掉所有「不是客户」；返回删掉的整行，撤销时原样插回 */
export function deleteComments({ ids = [], scope = "" } = {}) {
  const db = getDb();
  let rows;
  let kept = 0;
  if (scope === "notLead") {
    rows = db.prepare(`SELECT * FROM comments WHERE ai_status IN ('scored', 'filtered_noise') AND NOT ${IS_LEAD_SQL}`).all();
  } else {
    const list = [...new Set(ids.map(String))].slice(0, 2000);
    if (!list.length) return { deleted: [], kept: 0 };
    rows = db.prepare(`SELECT * FROM comments WHERE id IN (${placeholders(list.length)}) AND NOT ${IS_LEAD_SQL}`).all(...list);
    kept = list.length - rows.length;
  }
  db.exec("BEGIN");
  try {
    const del = db.prepare("DELETE FROM comments WHERE id = ?");
    rows.forEach((r) => del.run(r.id));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { deleted: rows, kept };
}

/**
 * 将已筛选（scored / filtered_noise）且未成客户的评论重置为待筛选（pending），供改业务词或换模型后重新筛选。
 * 支持三种范围：
 * - ids：仅重置勾选的评论 ID；
 * - scope === "filtered"：按当前评论池筛选条件（平台/来源/时间/属地等）重置；
 * - scope === "all"：重置全库所有未成客户的已筛评论。
 */
export function resetCommentsToPending({ ids = [], scope = "", filters = {} } = {}) {
  const db = getDb();
  let reset = 0;
  let skippedLeads = 0;
  let targetCommentIds = [];

  if (Array.isArray(ids) && ids.length) {
    const list = [...new Set(ids.map(String).filter(Boolean))].slice(0, 2000);
    if (!list.length) return { reset: 0, skippedLeads: 0, commentIds: [] };
    const rows = db
      .prepare(`SELECT id, ai_status, ${IS_LEAD_SQL} AS is_lead FROM comments WHERE id IN (${placeholders(list.length)})`)
      .all(...list);
    const toReset = [];
    for (const r of rows) {
      if (r.is_lead) {
        skippedLeads += 1;
        continue;
      }
      targetCommentIds.push(r.id);
      if (r.ai_status !== "pending") toReset.push(r.id);
    }
    if (toReset.length) {
      db.exec("BEGIN");
      try {
        const stmt = db.prepare("UPDATE comments SET ai_status = 'pending', ai_batch_id = NULL WHERE id = ?");
        for (const id of toReset) stmt.run(id);
        db.exec("COMMIT");
        reset = toReset.length;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    return { reset, skippedLeads, commentIds: targetCommentIds };
  }

  if (scope === "filtered") {
    const { sql, params } = commentWhere({ ...filters, aiStatus: "notLead" });
    const rows = db.prepare(`SELECT id FROM comments ${sql}`).all(...params);
    targetCommentIds = rows.map((r) => r.id);
    if (targetCommentIds.length) {
      db.exec("BEGIN");
      try {
        const stmt = db.prepare("UPDATE comments SET ai_status = 'pending', ai_batch_id = NULL WHERE id = ?");
        for (const id of targetCommentIds) stmt.run(id);
        db.exec("COMMIT");
        reset = targetCommentIds.length;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    return { reset, skippedLeads: 0, commentIds: targetCommentIds };
  }

  if (scope === "all") {
    const info = db
      .prepare(`UPDATE comments SET ai_status = 'pending', ai_batch_id = NULL WHERE ai_status IN ('scored', 'filtered_noise') AND NOT ${IS_LEAD_SQL}`)
      .run();
    reset = Number(info.changes) || 0;
    return { reset, skippedLeads: 0, commentIds: [] };
  }

  return { reset: 0, skippedLeads: 0, commentIds: [] };
}

/** 删作品：连同它底下的评论一起删；有客户的作品留着不删 */
export function deleteWorks(ids = []) {
  const db = getDb();
  const list = [...new Set(ids.map(String))].slice(0, 500);
  if (!list.length) return { works: [], comments: [], kept: 0 };
  const works = db
    .prepare(`SELECT * FROM works WHERE id IN (${placeholders(list.length)}) AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.work_id = works.id)`)
    .all(...list);
  const wids = works.map((w) => w.id);
  const comments = wids.length ? db.prepare(`SELECT * FROM comments WHERE work_id IN (${placeholders(wids.length)})`).all(...wids) : [];
  db.exec("BEGIN");
  try {
    if (wids.length) {
      db.prepare(`DELETE FROM comments WHERE work_id IN (${placeholders(wids.length)})`).run(...wids);
      db.prepare(`DELETE FROM works WHERE id IN (${placeholders(wids.length)})`).run(...wids);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { works, comments, kept: list.length - works.length };
}

/** 撤销删除：先插作品再插评论 */
export function restoreDeleted({ works = [], comments = [] } = {}) {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const w = insertRows(db, "works", works);
    const c = insertRows(db, "comments", comments);
    db.exec("COMMIT");
    return { works: w, comments: c };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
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

function loadLeadSendMeta(db, leadIds) {
  const map = new Map();
  if (!Array.isArray(leadIds) || !leadIds.length) return map;
  const unique = [...new Set(leadIds.map(String))];
  for (let i = 0; i < unique.length; i += 400) {
    const chunk = unique.slice(i, i + 400);
    const ph = placeholders(chunk.length);
    const sentRows = db
      .prepare(
        `SELECT lead_id, action, MAX(created_at) AS last_at, COUNT(*) AS cnt
           FROM send_logs
          WHERE lead_id IN (${ph}) AND mode = 'real' AND result IN ('sent', 'uncertain')
          GROUP BY lead_id, action`,
      )
      .all(...chunk);
    for (const r of sentRows) {
      const cur = map.get(r.lead_id) || { dmSentAt: null, replySentAt: null, dmCount: 0, replyCount: 0, lastErrorAction: null };
      if (r.action === "reply") {
        cur.replySentAt = r.last_at;
        cur.replyCount = Number(r.cnt) || 0;
      } else {
        cur.dmSentAt = r.last_at;
        cur.dmCount = Number(r.cnt) || 0;
      }
      map.set(r.lead_id, cur);
    }
    const errRows = db
      .prepare(
        `SELECT lead_id, action
           FROM send_logs
          WHERE id IN (
            SELECT MAX(id) FROM send_logs
             WHERE lead_id IN (${ph}) AND result IN ('failed', 'blocked')
             GROUP BY lead_id
          )`,
      )
      .all(...chunk);
    for (const r of errRows) {
      const cur = map.get(r.lead_id) || { dmSentAt: null, replySentAt: null, dmCount: 0, replyCount: 0, lastErrorAction: null };
      cur.lastErrorAction = r.action === "reply" ? "reply" : "dm";
      map.set(r.lead_id, cur);
    }
  }
  return map;
}

function rowToLead(row, meta = null) {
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
    replyDraft: row.reply_draft || "",
    aiProvider: row.ai_provider || "",
    status: row.status,
    followStatus: row.follow_status,
    sendStatus: row.send_status,
    sentAt: row.sent_at,
    dmSentAt: meta?.dmSentAt || null,
    replySentAt: meta?.replySentAt || null,
    dmCount: meta?.dmCount || 0,
    replyCount: meta?.replyCount || 0,
    lastErrorAction: meta?.lastErrorAction || null,
    note: row.note || "",
    createdAt: row.created_at,
  };
}

export function getLeadCounts() {
  const db = getDb();
  const rows = db.prepare("SELECT status, COUNT(*) AS n FROM leads GROUP BY status").all();
  const byStatus = { new: 0, review: 0, contacted: 0, replied: 0, won: 0, ignored: 0 };
  let total = 0;
  for (const r of rows) {
    total += r.n;
    if (r.status in byStatus) byStatus[r.status] = r.n;
  }
  const sentAgg = db
    .prepare(
      `SELECT
         COUNT(DISTINCT CASE WHEN action = 'dm' THEN lead_id END) AS dmSent,
         COUNT(DISTINCT CASE WHEN action = 'reply' THEN lead_id END) AS replySent
       FROM send_logs
      WHERE lead_id IS NOT NULL AND mode = 'real' AND result IN ('sent', 'uncertain')`,
    )
    .get();
  return {
    leads: total,
    ...byStatus,
    dmSent: Number(sentAgg?.dmSent) || 0,
    replySent: Number(sentAgg?.replySent) || 0,
  };
}

export function listLeads({ status = "", intentLevel = "", platform = "", q = "" } = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (status === "dm_sent") {
    where.push("EXISTS (SELECT 1 FROM send_logs s WHERE s.lead_id = leads.id AND s.mode = 'real' AND s.result IN ('sent','uncertain') AND s.action = 'dm')");
  } else if (status === "reply_sent") {
    where.push("EXISTS (SELECT 1 FROM send_logs s WHERE s.lead_id = leads.id AND s.mode = 'real' AND s.result IN ('sent','uncertain') AND s.action = 'reply')");
  } else if (status === "both_sent") {
    where.push(
      "EXISTS (SELECT 1 FROM send_logs s WHERE s.lead_id = leads.id AND s.mode = 'real' AND s.result IN ('sent','uncertain') AND s.action = 'dm') AND EXISTS (SELECT 1 FROM send_logs s2 WHERE s2.lead_id = leads.id AND s2.mode = 'real' AND s2.result IN ('sent','uncertain') AND s2.action = 'reply')",
    );
  } else if (status) {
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
    where.push("(author_name LIKE ? OR comment_text LIKE ? OR draft_message LIKE ? OR reply_draft LIKE ? OR keyword LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  const sql = `SELECT * FROM leads ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY score DESC, created_at DESC`;
  const rows = db.prepare(sql).all(...params);
  const metaMap = loadLeadSendMeta(db, rows.map((r) => r.id));
  return rows.map((r) => rowToLead(r, metaMap.get(r.id)));
}

export function addLeads(leads) {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO leads (
      id, platform, author_uid, author_name, author_url, ip_location, comment_id, work_id,
      batch_id, keyword, video_title, video_url, comment_text, intent_level, intent_tag,
      score, reason, draft_message, reply_draft, ai_provider, status, follow_status, send_status,
      sent_at, note, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const dupNoUidStmt = db.prepare(
    "SELECT 1 FROM leads WHERE platform = ? AND author_uid = '' AND ((comment_id IS NOT NULL AND comment_id = ?) OR (author_name = ? AND comment_text = ?)) LIMIT 1",
  );
  const inserted = [];
  db.exec("BEGIN");
  try {
    for (const lead of Array.isArray(leads) ? leads : []) {
      const platform = String(lead.platform || "douyin");
      const id = lead.id || `lead_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const workId = lead.videoId ? `${platform}:${lead.videoId}` : null;
      const workExists = workId ? db.prepare("SELECT 1 FROM works WHERE id = ?").get(workId) : null;
      const authorUid = String(lead.secUid || extractUid(lead.profileUrl) || "");
      const authorName = String(lead.nickname || "匿名");
      const commentText = String(lead.comment || "");
      const commentId = lead.commentId || null;
      if (!authorUid && dupNoUidStmt.get(platform, commentId || "", authorName, commentText)) {
        continue;
      }
      const res = stmt.run(
        id,
        platform,
        authorUid,
        authorName,
        String(lead.profileUrl || ""),
        String(lead.ipLocation || ""),
        commentId,
        workExists ? workId : null,
        String(lead.batchId || ""),
        String(lead.keyword || ""),
        String(lead.videoTitle || ""),
        String(lead.videoUrl || ""),
        commentText,
        lead.intentLevel || intentLevelFromScore(lead.score),
        String(lead.intent || "其他"),
        Number(lead.score) || 0,
        String(lead.reason || ""),
        String(lead.draft || ""),
        String(lead.replyDraft || ""),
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
  const row = db.prepare("SELECT * FROM leads WHERE id = ?").get(id);
  if (!row) return null;
  const metaMap = loadLeadSendMeta(db, [row.id]);
  return rowToLead(row, metaMap.get(row.id));
}

export function updateLead(id, patch) {
  const db = getDb();
  const current = db.prepare("SELECT * FROM leads WHERE id = ?").get(id);
  if (!current) return null;
  db.prepare(
    `UPDATE leads SET
      draft_message = ?,
      reply_draft = ?,
      status = ?,
      follow_status = ?,
      send_status = ?,
      sent_at = ?,
      note = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.draft !== undefined ? patch.draft : current.draft_message,
    patch.replyDraft !== undefined ? patch.replyDraft : current.reply_draft,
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
      id, lead_id, platform, account_alias, nickname, mode, message_text, result, error_message, created_at, action
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    row.action === "reply" ? "reply" : "dm",
  );
  return row;
}

/** 本地时间的今天 [开始, 结束)，send_logs.created_at 存的是 UTC ISO 时间 */
function localDayRange(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return [start.toISOString(), end.toISOString()];
}

/**
 * 今天真实发出去的条数（失败的不占额度）。
 * accountAlias 不传 = 所有号合计；action 不传 = 私信 + 回复合计。
 */
export function sendsToday(accountAlias = "", action = "") {
  const db = getDb();
  const [start, end] = localDayRange();
  const where = ["mode = 'real'", "result IN ('sent', 'uncertain')", "created_at >= ?", "created_at < ?"];
  const params = [start, end];
  if (accountAlias) {
    where.push("account_alias = ?");
    params.push(accountAlias);
  }
  if (action) {
    where.push("action = ?");
    params.push(action);
  }
  const row = db.prepare(`SELECT COUNT(*) AS n FROM send_logs WHERE ${where.join(" AND ")}`).get(...params);
  return row ? row.n : 0;
}

/** 这位客户这个动作以前真发过没有：返回最近一次发送时间，没发过返回 null */
export function lastRealSend(leadId, action = "") {
  const db = getDb();
  const row = action
    ? db.prepare("SELECT created_at FROM send_logs WHERE lead_id = ? AND mode = 'real' AND result IN ('sent','uncertain') AND action = ? ORDER BY created_at DESC LIMIT 1").get(leadId, action)
    : db.prepare("SELECT created_at FROM send_logs WHERE lead_id = ? AND mode = 'real' AND result IN ('sent','uncertain') ORDER BY created_at DESC LIMIT 1").get(leadId);
  return row ? row.created_at : null;
}

/* ---------------- send_accounts（多账号轮流发） ---------------- */

function rowToAccount(row) {
  if (!row) return null;
  const today = localDayRange()[0];
  return {
    id: row.id,
    platform: row.platform,
    slot: row.slot,
    uid: row.uid || "",
    nickname: row.nickname || "",
    alias: row.alias || "",
    loginStatus: row.login_status,
    loggedInAt: row.logged_in_at,
    limitedToday: Boolean(row.limited_at && row.limited_at >= today),
    limitedAt: row.limited_at,
    limitedReason: row.limited_reason || "",
  };
}

export function listAccounts(platform = "") {
  const db = getDb();
  const rows = platform
    ? db.prepare("SELECT * FROM send_accounts WHERE platform = ? ORDER BY slot").all(platform)
    : db.prepare("SELECT * FROM send_accounts ORDER BY platform, slot").all();
  return rows.map(rowToAccount);
}

export function getAccount(id) {
  return rowToAccount(getDb().prepare("SELECT * FROM send_accounts WHERE id = ?").get(id));
}

/** 扫码成功后登记（同一个位置再扫就覆盖成新号） */
export function upsertAccount({ platform, slot, uid = "", nickname = "", loginStatus = "ok" }) {
  const db = getDb();
  const id = `${platform}:${slot}`;
  const now = new Date().toISOString();
  const current = db.prepare("SELECT * FROM send_accounts WHERE id = ?").get(id);
  const sameAccount = current && (!uid || !current.uid || current.uid === uid);
  db.prepare(
    `INSERT INTO send_accounts (id, platform, slot, uid, nickname, alias, login_status, logged_in_at, limited_at, limited_reason, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET uid = excluded.uid, nickname = excluded.nickname, alias = excluded.alias,
       login_status = excluded.login_status, logged_in_at = excluded.logged_in_at,
       limited_at = excluded.limited_at, limited_reason = excluded.limited_reason, updated_at = excluded.updated_at`,
  ).run(
    id,
    platform,
    slot,
    uid || current?.uid || "",
    nickname || (sameAccount ? current?.nickname : "") || "",
    sameAccount ? current?.alias || "" : "",
    loginStatus,
    loginStatus === "ok" ? now : current?.logged_in_at || null,
    sameAccount ? current?.limited_at || null : null,
    sameAccount ? current?.limited_reason || "" : "",
    current?.created_at || now,
    now,
  );
  return getAccount(id);
}

export function updateAccount(id, patch = {}) {
  const db = getDb();
  const current = db.prepare("SELECT * FROM send_accounts WHERE id = ?").get(id);
  if (!current) return null;
  const pick = (k, col) => (patch[k] !== undefined ? patch[k] : current[col]);
  db.prepare(
    `UPDATE send_accounts SET alias = ?, nickname = ?, login_status = ?, limited_at = ?, limited_reason = ?, updated_at = ? WHERE id = ?`,
  ).run(
    pick("alias", "alias"),
    pick("nickname", "nickname"),
    pick("loginStatus", "login_status"),
    pick("limitedAt", "limited_at"),
    pick("limitedReason", "limited_reason"),
    new Date().toISOString(),
    id,
  );
  return getAccount(id);
}

export function deleteAccount(id) {
  getDb().prepare("DELETE FROM send_accounts WHERE id = ?").run(id);
}

/** 回复评论要用的定位信息：作品 ID、xsec_token、评论 ID、评论人 ID */
export function getLeadReplyTarget(leadId) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT l.platform, l.author_uid, l.author_name, l.comment_text,
              w.platform_work_id, w.work_url, c.platform_comment_id, c.author_uid AS comment_uid
         FROM leads l
         LEFT JOIN works w ON w.id = l.work_id
         LEFT JOIN comments c ON c.id = l.comment_id
        WHERE l.id = ?`,
    )
    .get(leadId);
  if (!row) return null;
  let xsecToken = "";
  try {
    xsecToken = new URL(row.work_url || "").searchParams.get("xsec_token") || "";
  } catch {
    /* 不是网址 */
  }
  return {
    platform: row.platform,
    workId: row.platform_work_id || "",
    xsecToken,
    commentId: row.platform_comment_id || "",
    authorUid: row.comment_uid || row.author_uid || "",
    author: row.author_name || "",
    text: row.comment_text || "",
  };
}
