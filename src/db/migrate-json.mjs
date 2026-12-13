import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");
const defaultDataDir = path.join(rootDir, "data");
const schemaPath = path.join(__dirname, "schema.sql");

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

function stableHash(input) {
  return crypto.createHash("sha1").update(String(input)).digest("hex").slice(0, 16);
}

/**
 * 将旧版 data/db.json 无损幂等迁移至 SQLite（重复执行不会产生重复行）。
 */
export function migrateJsonToSqlite(db, jsonPath = path.join(defaultDataDir, "db.json")) {
  if (!fs.existsSync(jsonPath)) {
    return { migrated: false, reason: "db.json not found" };
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  } catch (error) {
    return { migrated: false, reason: `parse failed: ${error.message}` };
  }

  const now = new Date().toISOString();
  const stats = { works: 0, comments: 0, batches: 0, leads: 0, sendLogs: 0, settings: 0 };

  const upsertSetting = db.prepare(`
    INSERT INTO settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `);

  const insertWork = db.prepare(`
    INSERT INTO works (
      id, platform, platform_work_id, keyword, title, author_name, author_url,
      work_url, like_count, comment_count, published_at, collected_at, comments_synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, platform_work_id) DO UPDATE SET
      title = CASE WHEN excluded.title != '' THEN excluded.title ELSE works.title END,
      comment_count = MAX(works.comment_count, excluded.comment_count),
      comments_synced_at = COALESCE(excluded.comments_synced_at, works.comments_synced_at)
  `);

  const insertComment = db.prepare(`
    INSERT OR IGNORE INTO comments (
      id, work_id, platform, platform_comment_id, author_name, author_uid, author_url,
      ip_location, content, like_count, commented_at, collected_at, ai_status, ai_batch_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertBatch = db.prepare(`
    INSERT OR IGNORE INTO batches (
      id, keyword, created_at, analyzed_at, summary, work_ids_json, viral_json, viral_provider
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertLead = db.prepare(`
    INSERT OR IGNORE INTO leads (
      id, platform, author_uid, author_name, author_url, ip_location, comment_id, work_id,
      batch_id, keyword, video_title, video_url, comment_text, intent_level, intent_tag,
      score, reason, draft_message, ai_provider, status, follow_status, send_status,
      sent_at, note, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSendLog = db.prepare(`
    INSERT OR IGNORE INTO send_logs (
      id, lead_id, platform, account_alias, nickname, mode, message_text, result, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec("BEGIN");
  try {
    if (raw.settings && typeof raw.settings === "object") {
      upsertSetting.run("app_settings", JSON.stringify(raw.settings), now);
      stats.settings += 1;
    }
    if (raw.meta && typeof raw.meta === "object") {
      for (const [k, v] of Object.entries(raw.meta)) {
        upsertSetting.run(`meta:${k}`, JSON.stringify(v), now);
      }
    }

    for (const batch of Array.isArray(raw.batches) ? raw.batches : []) {
      const workIds = [];
      const createdAt = batch.createdAt || now;
      for (const video of Array.isArray(batch.videos) ? batch.videos : []) {
        const platform = "douyin";
        const platformWorkId = String(video.id || stableHash(video.url || video.title || Math.random()));
        const workId = `${platform}:${platformWorkId}`;
        workIds.push(workId);

        const comments = Array.isArray(video.comments) ? video.comments : [];
        insertWork.run(
          workId,
          platform,
          platformWorkId,
          String(batch.keyword || ""),
          String(video.title || ""),
          String(video.author || ""),
          String(video.authorUrl || ""),
          String(video.url || `https://www.douyin.com/video/${platformWorkId}`),
          Number(video.likes) || 0,
          comments.length,
          String(video.publishedAt || ""),
          createdAt,
          comments.length ? createdAt : null,
        );
        stats.works += 1;

        for (const c of comments) {
          const content = String(c.text || "").trim();
          if (!content) continue;
          const platformCommentId = String(c.id || "");
          const commentId = platformCommentId
            ? `${platform}:${platformCommentId}`
            : `${platform}:${stableHash(`${workId}|${c.author || ""}|${content}`)}`;
          const res = insertComment.run(
            commentId,
            workId,
            platform,
            platformCommentId,
            String(c.author || ""),
            extractUid(c.authorUrl),
            String(c.authorUrl || ""),
            String(c.ipLocation || ""),
            content,
            Number(c.likes) || 0,
            String(c.commentedAt || ""),
            createdAt,
            batch.analyzedAt ? "scored" : "pending",
            batch.analyzedAt ? String(batch.id) : null,
          );
          if (res.changes > 0) stats.comments += 1;
        }
      }

      const bRes = insertBatch.run(
        String(batch.id || `batch_${Date.now()}`),
        String(batch.keyword || ""),
        createdAt,
        batch.analyzedAt || null,
        String(batch.summary || ""),
        JSON.stringify(workIds),
        batch.viral ? JSON.stringify(batch.viral) : null,
        batch.viralProvider || null,
      );
      if (bRes.changes > 0) stats.batches += 1;
    }

    for (const lead of Array.isArray(raw.leads) ? raw.leads : []) {
      const platform = String(lead.platform || "douyin");
      const workId = lead.videoId ? `${platform}:${lead.videoId}` : null;
      const workExists = workId ? db.prepare("SELECT 1 FROM works WHERE id = ?").get(workId) : null;
      const createdAt = lead.createdAt || now;
      const lRes = insertLead.run(
        String(lead.id || `lead_${stableHash(`${lead.nickname}|${lead.comment}`)}`),
        platform,
        String(lead.secUid || extractUid(lead.profileUrl) || ""),
        String(lead.nickname || "匿名"),
        String(lead.profileUrl || ""),
        String(lead.ipLocation || ""),
        null,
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
        createdAt,
        createdAt,
      );
      if (lRes.changes > 0) stats.leads += 1;
    }

    for (const send of Array.isArray(raw.sends) ? raw.sends : []) {
      const leadExists = send.leadId ? db.prepare("SELECT 1 FROM leads WHERE id = ?").get(send.leadId) : null;
      const sRes = insertSendLog.run(
        String(send.id || `send_${stableHash(`${send.leadId}|${send.at}`)}`),
        leadExists ? String(send.leadId) : null,
        String(send.platform || "douyin"),
        String(send.accountAlias || "default"),
        String(send.nickname || ""),
        String(send.mode || "dry"),
        String(send.text || ""),
        String(send.result || "planned"),
        String(send.error || ""),
        send.at || now,
      );
      if (sRes.changes > 0) stats.sendLogs += 1;
    }

    upsertSetting.run("meta:migratedFromJsonAt", JSON.stringify(now), now);
    db.exec("COMMIT");
    return { migrated: true, stats };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// 允许命令行直接运行：node src/db/migrate-json.mjs
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dbPath = process.env.RADAR_DB_PATH || path.join(defaultDataDir, "radar.sqlite");
  const jsonPath = process.argv[2] || path.join(defaultDataDir, "db.json");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(fs.readFileSync(schemaPath, "utf8"));
  const hasCol = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
  if (!hasCol("send_logs", "action")) db.exec("ALTER TABLE send_logs ADD COLUMN action TEXT NOT NULL DEFAULT 'dm'");
  if (!hasCol("monitors", "channel")) db.exec("ALTER TABLE monitors ADD COLUMN channel TEXT NOT NULL DEFAULT 'local'");
  const result = migrateJsonToSqlite(db, jsonPath);
  db.close();
  console.log(JSON.stringify({ dbPath, jsonPath, ...result }, null, 2));
}
