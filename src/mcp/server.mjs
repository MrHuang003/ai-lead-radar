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
import { getDb, getDbStats, getSettings, listLeads, upsertWorks, upsertComments } from "../db/index.mjs";
import { initDefaultAdapters, getAdapter, listAdapters } from "../adapters/registry.mjs";
import { runChunkedScoringPipeline } from "../engine/ai-pipeline.mjs";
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
        keyword: { type: "string", description: "搜索关键词，如：合肥驾校" },
        limit: { type: "number", description: "最多采集作品数（1-150），默认 10", default: 10 },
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
      },
      required: ["workIds"],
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
        status: { type: "string", description: "可选：new | contacted | ignored" },
        keyword: { type: "string", description: "可选：按昵称、原话或关键词过滤" },
        limit: { type: "number", description: "返回条数上限，默认 30", default: 30 },
      },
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
    const works = await adapter.searchWorks({ keyword, limit });
    const ids = upsertWorks(works);
    return { keyword, adapterId, count: ids.length, workIds: ids };
  }

  if (name === "radar_collect_comments") {
    const workIds = Array.isArray(args.workIds) ? args.workIds.map(String).filter(Boolean) : [];
    if (!workIds.length) throw new Error("workIds 不能为空");
    const limitPerWork = Math.max(5, Math.min(200, Number(args.limitPerWork) || 30));
    const db = getDb();
    let totalFetched = 0;
    let totalInserted = 0;
    const failed = [];

    for (const workId of workIds) {
      const work = db.prepare("SELECT * FROM works WHERE id = ?").get(workId);
      if (!work) {
        failed.push({ workId, error: "作品不存在" });
        continue;
      }
      const adapterId = work.platform === "douyin" ? "douyin-dy" : work.platform;
      const adapter = getAdapter(adapterId);
      if (!adapter || !adapter.capabilities.fetchComments) {
        failed.push({ workId, error: `适配器 ${adapterId} 不支持采评论` });
        continue;
      }
      try {
        const items = await adapter.fetchComments({ platformWorkId: work.platform_work_id, limit: limitPerWork });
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
    return { totalWorks: workIds.length, totalFetched, totalInserted, failed };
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

  if (name === "radar_notify_leads") {
    const channel = String(args.channel || "webhook");
    const ids = Array.isArray(args.leadIds) && args.leadIds.length ? new Set(args.leadIds.map(String)) : null;
    const all = listLeads({ status: "new" });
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
