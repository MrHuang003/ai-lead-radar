#!/usr/bin/env node
/**
 * AI 自动获客工作台（AI Lead Radar）标准 MCP Server（stdio 传输）。
 * 兼容 WorkBuddy、Codex、Claude Code、Cursor、Antigravity 等主流 AI 客户端：
 * 自动兼容换行分隔 JSON-RPC（NDJSON）与 Content-Length 帧两种 stdio 协议。
 *
 * 合规红线：本 MCP Server 严禁暴露无人工确认直接真发私信的工具。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDb, getDbStats, getSettings, listLeads, addLeads, upsertWorks, upsertComments, getLead, updateLead } from "../db/index.mjs";
import { initDefaultAdapters, getAdapter, listAdapters } from "../adapters/registry.mjs";
import { runChunkedScoringPipeline, prefilterPendingComments } from "../engine/ai-pipeline.mjs";
import {
  resolveWorkFilters,
  resolveCommentFilters,
  makeWorkPredicate,
  makeCommentPredicate,
  hasCommentFilter,
  describeWorkFilters,
  describeCommentFilters,
} from "../engine/collect-filters.mjs";
import { sendWebhookNotification, syncLeadsToFeishuBitable } from "../engine/notifiers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");

initDefaultAdapters();

const SERVER_INFO = {
  name: "ai-lead-radar",
  version: "1.1.0",
};

const TOOLS = [
  {
    name: "radar_get_status",
    description: "查看本地获客工作台的数据库统计（作品/评论/线索总数）、已注册适配器与默认业务配置。",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "radar_search_works",
    description: "按行业关键词搜索同行公开作品并写入本地 SQLite 作品库（合规本地浏览器适配器）。",
    inputSchema: {
      type: "object",
      properties: {
        platform: { type: "string", description: "平台适配器 ID，默认 douyin-dy", default: "douyin-dy" },
        keyword: { type: "string", description: "搜索关键词，如：杭州全屋定制" },
        limit: { type: "number", description: "最多采集作品数（1-150），默认 10", default: 10 },
        publishDays: { type: "number", description: "可选：只要近 N 天发布的作品，0 不限。四个筛选都不填时用工作台里存的默认筛选" },
        sortType: { type: "string", description: "可选：0 综合 | 1 最多点赞 | 2 最新发布（仅 TikHub 通道生效）" },
        contentType: { type: "string", description: "可选：0 不限 | 1 视频 | 2 图文（仅 TikHub 通道生效）" },
        minComments: { type: "number", description: "可选：评论数少于这个数的作品不要" },
      },
      required: ["keyword"],
    },
  },
  {
    name: "radar_collect_comments",
    description: "按作品 ID 列表采集评论并自动去重入库评论池。",
    inputSchema: {
      type: "object",
      properties: {
        workIds: {
          type: "array",
          items: { type: "string" },
          description: "作品库 ID 列表（如 ['douyin:7529388849701735726']）",
        },
        limitPerWork: { type: "number", description: "每篇最多采评论数（5-200），默认 30", default: 30 },
        sinceDays: { type: "number", description: "可选：只要近 N 天的评论，0 不限。四个筛选都不填时用工作台里存的默认筛选" },
        locations: { type: "string", description: "可选：只要这些归属地，逗号分隔，如：安徽,江苏" },
        includeWords: { type: "string", description: "可选：评论必须含其中一个词，逗号分隔，如：多少钱,怎么报" },
        excludeWords: { type: "string", description: "可选：含这些词的评论不要，逗号分隔" },
      },
      required: ["workIds"],
    },
  },
  {
    name: "radar_fetch_pending_comments",
    description:
      "零 API Key 挑客第 1 步：先用本地黑名单滤掉明显广告/同行，再拉取一批尚未筛选的待筛评论（带作品标题和工作台业务介绍），交由当前智能体（如 WorkBuddy/Codex/Antigravity）用自己的大模型阅读并判断谁是意向客户。",
    inputSchema: {
      type: "object",
      properties: {
        workIds: {
          type: "array",
          items: { type: "string" },
          description: "可选，仅拉取指定作品下的待筛评论；留空则从全部待筛评论中拉取",
        },
        limit: { type: "number", description: "本次拉取条数（5-80），默认 50", default: 50 },
      },
    },
  },
  {
    name: "radar_save_scored_leads",
    description:
      "零 API Key 挑客第 2 步：把当前智能体挑出的高意向客户和拟好的首条私信/回复草稿写回工作台客户库（默认进「待你确认」列表），同时把本批已阅评论标记为已筛选。本工具绝不发送任何消息。",
    inputSchema: {
      type: "object",
      properties: {
        leads: {
          type: "array",
          description: "挑出的高意向客户列表（只放真正有意向的人）",
          items: {
            type: "object",
            properties: {
              commentId: { type: "string", description: "原评论 ID（来自 radar_fetch_pending_comments）" },
              score: { type: "number", description: "意向分（0-100），建议 >= 60 才入库" },
              intent: { type: "string", description: "意向标签：价格 / 选择 / 地址 / 报名 / 其他" },
              reason: { type: "string", description: "判定理由（20 字以内）" },
              draft: { type: "string", description: "拟好的首条私信/回复草稿（40-120 字，像真人说话）" },
              status: { type: "string", description: "可选：review（默认，进待你确认）或 new（进待联系）", default: "review" },
            },
            required: ["commentId", "score", "draft"],
          },
        },
        scannedCommentIds: {
          type: "array",
          items: { type: "string" },
          description: "本次已经看过的全部 commentId（含未选中的），写回后会自动标为 scored 避免重复拉取",
        },
        agentName: { type: "string", description: "可选，当前智能体名字（如 WorkBuddy / Codex / Antigravity），记入来源备注" },
      },
      required: ["leads"],
    },
  },
  {
    name: "radar_score_comments",
    description: "触发 AI 分片并发筛选流水线：先按黑名单预过滤同行广告，再每批最多 60 条分片挑出意向客户（支持断点续跑）。",
    inputSchema: {
      type: "object",
      properties: {
        workIds: {
          type: "array",
          items: { type: "string" },
          description: "可选，仅筛选指定作品下的待筛评论；留空则筛选全部 pending 评论",
        },
        chunkSize: { type: "number", description: "每片评论数（10-60），默认 60", default: 60 },
        aiMode: { type: "string", description: "可选覆盖模式：auto | codex | claude | api | rules" },
      },
    },
  },
  {
    name: "radar_list_leads",
    description: "查询本地 SQLite 线索池中的意向客户，支持按意向等级、跟进状态和关键词筛选。",
    inputSchema: {
      type: "object",
      properties: {
        intentLevel: { type: "string", description: "可选：high | medium | low" },
        status: { type: "string", description: "可选：new 待联系 | review 待你确认 | contacted 已联系 | replied 已回复 | won 已成交 | ignored 不联系" },
        keyword: { type: "string", description: "可选：按昵称、原话或关键词过滤" },
        limit: { type: "number", description: "返回条数上限，默认 30", default: 30 },
      },
    },
  },
  {
    name: "radar_prepare_outreach",
    description:
      "把挑好的客户和私信/回复草稿送进工作台「待你确认」列表，等用户在工作台界面逐条确认后才会发送。本工具绝不发送任何消息。",
    inputSchema: {
      type: "object",
      properties: {
        leadIds: { type: "array", items: { type: "string" }, description: "要送去确认的线索 ID 列表（来自 radar_list_leads）" },
        drafts: {
          type: "object",
          description: "可选：按线索 ID 给新草稿，如 {\"lead_xxx\": \"你好……\"}；不给就用线索里已有的草稿。每条最多 500 字",
          additionalProperties: { type: "string" },
        },
      },
      required: ["leadIds"],
    },
  },
  {
    name: "radar_notify_leads",
    description: "将指定线索或最新高意向客户推送至已配置的群机器人（飞书/企微/钉钉）或去重同步至飞书多维表格。",
    inputSchema: {
      type: "object",
      properties: {
        leadIds: { type: "array", items: { type: "string" }, description: "可选，指定线索 ID 列表；留空取最新待联系线索" },
        channel: { type: "string", description: "推送通道：webhook | feishu_bitable", default: "webhook" },
      },
    },
  },
];

/** 只挑出调用方真的传了的筛选字段；一个都没传返回 null，走工作台默认筛选 */
function pickArgs(args, keys) {
  const out = {};
  let any = false;
  for (const k of keys) {
    if (args[k] !== undefined && args[k] !== null && args[k] !== "") {
      out[k] = args[k];
      any = true;
    }
  }
  return any ? out : null;
}

async function executeTool(name, args = {}) {
  if (name === "radar_get_status") {
    const settings = getSettings();
    return {
      storage: getDbStats(),
      adapters: listAdapters(),
      business: { industry: settings.industry, aiMode: settings.aiMode, dryRun: settings.dryRun },
    };
  }

  if (name === "radar_search_works") {
    const keyword = String(args.keyword || "").trim();
    if (!keyword) throw new Error("缺少必填参数 keyword");
    const adapterId = String(args.platform || "douyin-dy");
    const limit = Math.max(1, Math.min(150, Number(args.limit) || 10));
    const adapter = getAdapter(adapterId);
    if (!adapter || !adapter.capabilities.searchWorks) {
      throw new Error(`适配器 ${adapterId} 不存在或不支持作品搜索`);
    }
    const picked = pickArgs(args, ["publishDays", "sortType", "contentType", "minComments"]);
    const filters = resolveWorkFilters(picked, getSettings());
    const accept = makeWorkPredicate(filters);
    const works = (await adapter.searchWorks({ keyword, limit, filters, accept })).filter(accept);
    const ids = upsertWorks(works);
    return { keyword, adapterId, filters: describeWorkFilters(filters) || "不限", count: ids.length, workIds: ids };
  }

  if (name === "radar_collect_comments") {
    const workIds = Array.isArray(args.workIds) ? args.workIds.map(String).filter(Boolean) : [];
    if (!workIds.length) throw new Error("workIds 不能为空");
    const limitPerWork = Math.max(5, Math.min(200, Number(args.limitPerWork) || 30));
    const commentFilters = resolveCommentFilters(
      pickArgs(args, ["sinceDays", "locations", "includeWords", "excludeWords"]),
      getSettings(),
    );
    const filterOn = hasCommentFilter(commentFilters);
    const db = getDb();
    let totalFetched = 0;
    let totalInserted = 0;
    const failed = [];

    const settings = getSettings();
    const hasTikHub = Boolean(String(settings.tikhubApiKey || process.env.TIKHUB_API_KEY || "").trim());
    const resolveCommentAdapterId = (platform) => {
      if (platform === "douyin") {
        const pref = settings.searchSources?.douyin;
        if (pref === "local") return "douyin-dy";
        return hasTikHub ? "tikhub-douyin" : "douyin-dy";
      }
      if (platform === "xhs") {
        const pref = settings.searchSources?.xhs;
        if (pref === "local") return "xhs-mcp";
        return hasTikHub ? "tikhub-xhs" : "xhs-mcp";
      }
      return platform;
    };
    const extractXsecToken = (url) => {
      try {
        return new URL(url || "").searchParams.get("xsec_token") || "";
      } catch {
        return "";
      }
    };

    for (const workId of workIds) {
      const work = db.prepare("SELECT * FROM works WHERE id = ?").get(workId);
      if (!work) {
        failed.push({ workId, error: "作品不存在" });
        continue;
      }
      const adapterId = resolveCommentAdapterId(work.platform);
      const adapter = getAdapter(adapterId);
      if (!adapter || !adapter.capabilities.fetchComments) {
        failed.push({ workId, error: `适配器 ${adapterId} 不支持采评论` });
        continue;
      }
      try {
        const acceptStrict = filterOn ? makeCommentPredicate(commentFilters) : null;
        const raw = await adapter.fetchComments({
          platformWorkId: work.platform_work_id,
          limit: limitPerWork,
          xsecToken: extractXsecToken(work.work_url),
          accept: acceptStrict,
        });
        // 这条通道一条归属地都没有时，不按归属地丢，免得全丢光
        const accept = filterOn
          ? makeCommentPredicate(commentFilters, Date.now(), { skipLocation: !raw.some((c) => c.ipLocation) })
          : null;
        const items = accept ? raw.filter(accept) : raw;
        const stat = upsertComments(items);
        totalFetched += stat.total;
        totalInserted += stat.inserted;
        db.prepare("UPDATE works SET comments_synced_at = ?, comment_count = MAX(comment_count, ?) WHERE id = ?").run(
          new Date().toISOString(),
          stat.total,
          workId,
        );
      } catch (err) {
        failed.push({ workId, error: err.message });
      }
    }
    return {
      totalWorks: workIds.length,
      filters: describeCommentFilters(commentFilters) || "不限",
      totalFetched,
      totalInserted,
      failed,
    };
  }

  if (name === "radar_fetch_pending_comments") {
    const workIds = Array.isArray(args.workIds) ? args.workIds.map(String).filter(Boolean) : [];
    const limit = Math.max(5, Math.min(80, Number(args.limit) || 50));
    const pre = prefilterPendingComments({ workIds });
    const db = getDb();
    const where = ["c.ai_status = 'pending'"];
    const params = [];
    if (workIds.length) {
      where.push(`c.work_id IN (${workIds.map(() => "?").join(",")})`);
      params.push(...workIds);
    }
    const rows = db
      .prepare(
        `SELECT c.id AS commentId, c.work_id AS workId, c.platform, c.author_name AS authorName,
                c.author_uid AS authorUid, c.author_url AS authorUrl, c.ip_location AS ipLocation,
                c.content, c.like_count AS likeCount, c.commented_at AS commentedAt,
                w.title AS workTitle, w.keyword AS workKeyword, w.work_url AS workUrl
           FROM comments c
           LEFT JOIN works w ON w.id = c.work_id
          WHERE ${where.join(" AND ")}
          ORDER BY c.rowid ASC
          LIMIT ?`,
      )
      .all(...params, limit);
    const remain = db.prepare(`SELECT COUNT(*) AS n FROM comments c WHERE ${where.join(" AND ")}`).get(...params)?.n || 0;
    const settings = getSettings();
    return {
      business: { industry: settings.industry, business: settings.business },
      prefilteredNoise: pre.filteredNoise,
      returned: rows.length,
      remainingPending: remain,
      comments: rows,
      guide:
        "请阅读 comments 并结合 business 选出真正有意向的潜在客户、为每人拟一条自然真诚的短草稿，然后调用 radar_save_scored_leads 写回工作台「待你确认」（把本次全部 commentId 传入 scannedCommentIds）。",
    };
  }

  if (name === "radar_save_scored_leads") {
    const rawLeads = Array.isArray(args.leads) ? args.leads.slice(0, 100) : [];
    const scannedIds = new Set(Array.isArray(args.scannedCommentIds) ? args.scannedCommentIds.map(String).filter(Boolean) : []);
    const agentName = String(args.agentName || "外部智能体").trim().slice(0, 40) || "外部智能体";
    const db = getDb();
    const batchRunId = `mcp_agent_${Date.now()}`;
    const toInsert = [];
    const skipped = [];

    for (const item of rawLeads) {
      const commentId = String(item?.commentId || "").trim();
      if (!commentId) {
        skipped.push({ reason: "缺少 commentId" });
        continue;
      }
      scannedIds.add(commentId);
      const row = db
        .prepare(
          `SELECT c.*, w.platform_work_id, w.title AS work_title, w.work_url, w.keyword AS work_keyword
             FROM comments c
             LEFT JOIN works w ON w.id = c.work_id
            WHERE c.id = ?`,
        )
        .get(commentId);
      if (!row) {
        skipped.push({ commentId, reason: "评论不存在" });
        continue;
      }
      const score = Math.max(0, Math.min(100, Math.round(Number(item.score) || 0)));
      const draft = String(item.draft || "").trim().slice(0, 500);
      if (!draft) {
        skipped.push({ commentId, reason: "草稿为空" });
        continue;
      }
      const status = item.status === "new" ? "new" : "review";
      toInsert.push({
        platform: row.platform || "douyin",
        batchId: batchRunId,
        keyword: row.work_keyword || "",
        nickname: row.author_name || "匿名",
        secUid: row.author_uid || "",
        profileUrl: row.author_url || "",
        ipLocation: row.ip_location || "",
        commentId: row.id,
        videoId: row.platform_work_id || "",
        videoTitle: row.work_title || "",
        videoUrl: row.work_url || "",
        comment: row.content || "",
        intent: String(item.intent || "其他").slice(0, 20),
        score,
        reason: String(item.reason || "").trim().slice(0, 120),
        draft,
        aiProvider: `MCP:${agentName}`,
        status,
      });
    }

    const inserted = toInsert.length ? addLeads(toInsert) : [];
    const allScanned = [...scannedIds];
    if (allScanned.length) {
      const stmt = db.prepare("UPDATE comments SET ai_status = 'scored', ai_batch_id = ? WHERE id = ?");
      db.exec("BEGIN");
      try {
        for (const cid of allScanned) stmt.run(batchRunId, cid);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }
    return {
      ok: true,
      batchRunId,
      addedLeads: inserted.length,
      markedScored: allScanned.length,
      skipped,
      leads: inserted.map((l) => ({ id: l.id, nickname: l.nickname, platform: l.platform, score: l.score, status: l.status })),
      next: "已将客户与草稿写入工作台「客户库 → 待你确认」，请用户在工作台界面核对草稿并人工点「确认发送」。",
    };
  }

  if (name === "radar_score_comments") {
    const workIds = Array.isArray(args.workIds) ? args.workIds.map(String).filter(Boolean) : [];
    const chunkSize = Math.max(10, Math.min(60, Number(args.chunkSize) || 60));
    const aiModeOverride = typeof args.aiMode === "string" ? args.aiMode.trim() : "";
    return await runChunkedScoringPipeline({
      workIds,
      chunkSize,
      aiModeOverride,
      cwd: rootDir,
    });
  }

  if (name === "radar_list_leads") {
    const limit = Math.max(1, Math.min(200, Number(args.limit) || 30));
    const leads = listLeads({
      status: String(args.status || "").trim(),
      intentLevel: String(args.intentLevel || "").trim(),
      q: String(args.keyword || "").trim(),
    }).slice(0, limit);
    return { total: leads.length, leads };
  }

  if (name === "radar_prepare_outreach") {
    const ids = Array.isArray(args.leadIds) ? args.leadIds.map(String).slice(0, 200) : [];
    if (!ids.length) throw new Error("leadIds 不能为空。");
    const drafts = args.drafts && typeof args.drafts === "object" ? args.drafts : {};
    const prepared = [];
    const skipped = [];
    for (const id of ids) {
      const lead = getLead(id);
      if (!lead) {
        skipped.push({ id, reason: "线索不存在" });
        continue;
      }
      if (["contacted", "replied", "won"].includes(lead.status)) {
        skipped.push({ id, nickname: lead.nickname, reason: `已经是「${lead.status}」，不重复送确认` });
        continue;
      }
      const draft = typeof drafts[id] === "string" && drafts[id].trim() ? drafts[id].trim().slice(0, 500) : lead.draft;
      if (!String(draft || "").trim()) {
        skipped.push({ id, nickname: lead.nickname, reason: "没有草稿，请在 drafts 里给一条" });
        continue;
      }
      const updated = updateLead(id, { draft, status: "review" });
      prepared.push({ id, nickname: updated.nickname, platform: updated.platform, draft: updated.draft });
    }
    return {
      prepared: prepared.length,
      skipped,
      leads: prepared,
      next: "已放进工作台「客户库 → 待你确认」。没有发送任何消息：请用户打开工作台逐条查看草稿，点「确认发送」后才会按号轮流发出。",
    };
  }

  if (name === "radar_notify_leads") {
    const channel = String(args.channel || "webhook");
    const ids = Array.isArray(args.leadIds) && args.leadIds.length ? new Set(args.leadIds.map(String)) : null;
    // 指定 leadIds 时不限状态（review/contacted 等也可推送），未指定时默认取最新待联系线索
    const all = ids ? listLeads() : listLeads({ status: "new" });
    const targetLeads = ids ? all.filter((l) => ids.has(l.id)) : all.slice(0, 10);
    const settings = getSettings();

    if (channel === "feishu_bitable") {
      return await syncLeadsToFeishuBitable({
        leads: targetLeads,
        appId: settings.feishuAppId || process.env.FEISHU_APP_ID,
        appSecret: settings.feishuAppSecret || process.env.FEISHU_APP_SECRET,
        appToken: settings.feishuBitableAppToken || process.env.FEISHU_BITABLE_APP_TOKEN,
        tableId: settings.feishuBitableTableId || process.env.FEISHU_BITABLE_TABLE_ID,
      });
    }
    return await sendWebhookNotification({
      webhookUrl: settings.webhookUrl || process.env.RADAR_WEBHOOK_URL,
      webhookType: settings.webhookType === "auto" ? "" : settings.webhookType,
      leads: targetLeads,
    });
  }

  throw new Error(`未知工具：${name}`);
}

/* ---------------- stdio JSON-RPC 2.0 双帧兼容传输 ---------------- */

let useContentLengthFraming = false;

function writeMessage(msg) {
  const json = JSON.stringify(msg);
  if (useContentLengthFraming) {
    const byteLen = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function handleRequest(req) {
  const { id, method, params } = req || {};
  // Notification（无 id）无需回包
  if (id === undefined || id === null) return;

  try {
    if (method === "initialize") {
      const requestedVersion = params?.protocolVersion || "2024-11-05";
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: requestedVersion,
          serverInfo: SERVER_INFO,
          capabilities: { tools: {} },
        },
      });
      return;
    }

    if (method === "ping") {
      writeMessage({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      writeMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      const data = await executeTool(toolName, toolArgs);
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          isError: false,
        },
      });
      return;
    }

    writeMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (error) {
    if (method === "tools/call") {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error: error.message }) }],
          isError: true,
        },
      });
    } else {
      writeMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: error.message },
      });
    }
  }
}

let buffer = Buffer.alloc(0);

function drainBuffer() {
  while (buffer.length > 0) {
    // 检测 Content-Length 帧
    const textHead = buffer.subarray(0, Math.min(64, buffer.length)).toString("utf8");
    if (/^Content-Length:/i.test(textHead)) {
      useContentLengthFraming = true;
      const sepIdx = buffer.indexOf("\r\n\r\n");
      if (sepIdx === -1) return;
      const header = buffer.subarray(0, sepIdx).toString("utf8");
      const m = /Content-Length:\s*(\d+)/i.exec(header);
      if (!m) {
        buffer = buffer.subarray(sepIdx + 4);
        continue;
      }
      const len = Number(m[1]);
      const bodyStart = sepIdx + 4;
      if (buffer.length < bodyStart + len) return;
      const body = buffer.subarray(bodyStart, bodyStart + len).toString("utf8");
      buffer = buffer.subarray(bodyStart + len);
      try {
        handleRequest(JSON.parse(body));
      } catch {
        /* ignore malformed */
      }
      continue;
    }

    // 否则按换行分隔 NDJSON 读取
    const nlIdx = buffer.indexOf(0x0a);
    if (nlIdx === -1) return;
    const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
    buffer = buffer.subarray(nlIdx + 1);
    if (!line) continue;
    try {
      handleRequest(JSON.parse(line));
    } catch {
      /* ignore malformed */
    }
  }
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  drainBuffer();
});
