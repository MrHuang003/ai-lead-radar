import fs from "node:fs";
import crypto from "node:crypto";
import { BaseSourceAdapter } from "./base.mjs";

const DEFAULT_ALIASES = {
  content: ["评论内容", "内容", "原话", "comment", "content", "text"],
  authorName: ["评论人", "昵称", "用户名", "作者", "author", "nickname", "user", "author_name"],
  authorUrl: ["主页链接", "用户主页", "主页", "profile_url", "author_url", "user_url"],
  authorUid: ["用户ID", "sec_uid", "author_uid", "uid"],
  ipLocation: ["属地", "IP属地", "地区", "ip_location", "location", "region"],
  likeCount: ["点赞", "点赞数", "likes", "like_count"],
  commentedAt: ["评论时间", "时间", "commented_at", "created_at", "time"],
  workTitle: ["来自作品", "作品标题", "视频标题", "来源帖子", "work_title", "video_title", "title"],
  workUrl: ["作品链接", "视频链接", "帖子链接", "work_url", "video_url", "url"],
  platformWorkId: ["作品ID", "视频ID", "work_id", "video_id"],
  platformCommentId: ["评论ID", "comment_id", "id"],
  platform: ["平台", "来源平台", "platform"],
};

function stableHash(input) {
  return crypto.createHash("sha1").update(String(input)).digest("hex").slice(0, 16);
}

/**
 * RFC-4180 兼容 CSV 解析器（支持引号内逗号、换行与双引号转义，自动去除 UTF-8 BOM）。
 */
export function parseCsvText(csvText) {
  const input = String(csvText || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
  if (nonEmpty.length < 2) return [];

  const headers = nonEmpty[0].map((h) => String(h).trim());
  return nonEmpty.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = String(cols[idx] ?? "").trim();
    });
    return obj;
  });
}

function pickField(row, key, columnMap = {}) {
  if (columnMap[key] && row[columnMap[key]] !== undefined) {
    return String(row[columnMap[key]]).trim();
  }
  const aliases = DEFAULT_ALIASES[key] || [];
  const rowKeys = Object.keys(row);
  for (const alias of aliases) {
    if (row[alias] !== undefined) return String(row[alias]).trim();
    const matched = rowKeys.find((k) => k.toLowerCase() === alias.toLowerCase());
    if (matched) return String(row[matched]).trim();
  }
  return "";
}

function sanitizeHttpUrl(raw) {
  const s = String(raw || "").trim();
  return /^https?:\/\/\S+/i.test(s) ? s : "";
}

/**
 * 通用表格导入适配器：不依赖任何平台登录态，支持导入任意社媒（抖音/小红书/快手/B站等）评论 CSV。
 */
export class CsvImportAdapter extends BaseSourceAdapter {
  constructor() {
    super({
      id: "csv-import",
      name: "通用表格导入（CSV）",
      platform: "csv",
      capabilities: {
        searchWorks: false,
        fetchComments: false,
        sendDm: false,
        importFile: true,
      },
    });
  }

  async healthCheck() {
    return { ok: true, authenticated: true, message: "无需登录，随时可导入 CSV 评论表" };
  }

  parseContent({ csvText, defaultPlatform = "csv", keyword = "CSV导入", columnMap = {} }) {
    const records = parseCsvText(csvText);
    const now = new Date().toISOString();
    const worksMap = new Map();
    const comments = [];

    for (const rec of records) {
      const content = pickField(rec, "content", columnMap);
      if (!content) continue;

      const platform = (pickField(rec, "platform", columnMap) || defaultPlatform || "csv").toLowerCase();
      const workTitle = pickField(rec, "workTitle", columnMap) || `${keyword}（导入作品）`;
      const workUrl = sanitizeHttpUrl(pickField(rec, "workUrl", columnMap));
      const rawWorkId = pickField(rec, "platformWorkId", columnMap) || stableHash(`${platform}|${workUrl || workTitle}`);
      const workId = `${platform}:${rawWorkId}`;

      if (!worksMap.has(workId)) {
        worksMap.set(workId, {
          id: workId,
          platform,
          platformWorkId: rawWorkId,
          keyword,
          title: workTitle,
          workUrl,
          commentCount: 0,
          collectedAt: now,
          commentsSyncedAt: now,
        });
      }
      worksMap.get(workId).commentCount += 1;

      const authorName = pickField(rec, "authorName", columnMap) || "匿名";
      const authorUrl = sanitizeHttpUrl(pickField(rec, "authorUrl", columnMap));
      const authorUid = pickField(rec, "authorUid", columnMap);
      const ipLocation = pickField(rec, "ipLocation", columnMap);
      const likeCount = Number(pickField(rec, "likeCount", columnMap)) || 0;
      const commentedAt = pickField(rec, "commentedAt", columnMap);
      const platformCommentId = pickField(rec, "platformCommentId", columnMap);

      comments.push({
        workId,
        platform,
        platformCommentId,
        authorName,
        authorUid,
        authorUrl,
        ipLocation,
        content,
        likeCount,
        commentedAt,
        collectedAt: now,
        aiStatus: "pending",
      });
    }

    return { works: [...worksMap.values()], comments };
  }

  async importFile({ filePath, csvText, defaultPlatform = "csv", keyword = "CSV导入", columnMap = {} }) {
    const text = csvText !== undefined ? csvText : fs.readFileSync(filePath, "utf8");
    return this.parseContent({ csvText: text, defaultPlatform, keyword, columnMap });
  }
}
