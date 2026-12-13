import { getDb, getSettings, upsertWorks, upsertComments, listLeads } from "../db/index.mjs";
import {
  resolveWorkFilters,
  resolveCommentFilters,
  makeWorkPredicate,
  makeCommentPredicate,
  hasCommentFilter,
} from "./collect-filters.mjs";
import { getAdapter } from "../adapters/registry.mjs";
import { runChunkedScoringPipeline } from "./ai-pipeline.mjs";

/** 监控用哪个适配器：平台 × 通道 */
export const MONITOR_ADAPTERS = {
  douyin: { local: "douyin-dy", tikhub: "tikhub-douyin" },
  xhs: { local: "xhs-mcp", tikhub: "tikhub-xhs" },
};

/**
 * 解析作品链接：抖音 /video/123、/note/123、?modal_id=123；小红书 /explore/<id>、/discovery/item/<id>（带 xsec_token）。
 * 短链接（v.douyin.com、xhslink.com）要先在浏览器打开，复制地址栏里的完整链接。
 */
export function parseWorkTarget(target, platform = "douyin") {
  const raw = String(target || "").trim();
  if (!raw) return null;
  if (/v\.douyin\.com|xhslink\.com/i.test(raw)) {
    throw new Error("这是分享短链接，先在浏览器里打开它，再把地址栏里的完整链接贴进来。");
  }
  if (raw.includes(":") && !raw.startsWith("http")) {
    const [plat, ...rest] = raw.split(":");
    return { platform: plat, platformWorkId: rest.join(":"), workId: raw, workUrl: "", xsecToken: "" };
  }
  const dyMatch = /douyin\.com\/(?:video|note)\/(\d+)/.exec(raw) || /[?&]modal_id=(\d+)/.exec(raw);
  if (dyMatch) {
    return { platform: "douyin", platformWorkId: dyMatch[1], workId: `douyin:${dyMatch[1]}`, workUrl: raw, xsecToken: "" };
  }
  const xhsMatch = /xiaohongshu\.com\/(?:explore|discovery\/item)\/([0-9a-z]+)/i.exec(raw);
  if (xhsMatch) {
    let xsecToken = "";
    try {
      xsecToken = new URL(raw).searchParams.get("xsec_token") || "";
    } catch {
      /* 不是完整网址 */
    }
    return { platform: "xhs", platformWorkId: xhsMatch[1], workId: `xhs:${xhsMatch[1]}`, workUrl: raw, xsecToken };
  }
  return {
    platform,
    platformWorkId: raw,
    workId: `${platform}:${raw}`,
    workUrl: raw.startsWith("http") ? raw : "",
    xsecToken: "",
  };
}

/**
 * 判断一条监控任务在当前时间是否到期。
 * 支持格式：
 * - "every:60m" / "every:2h"（间隔模式）
 * - "0 9,20 * * *"（标准 5 段 cron 中的 分钟/小时 匹配）
 */
function matchCronField(field, val, minVal, maxVal) {
  if (field === "*") return true;
  for (const part of String(field).split(",")) {
    const p = part.trim();
    if (!p) continue;
    if (p.startsWith("*/")) {
      const step = Number(p.slice(2));
      if (Number.isInteger(step) && step > 0 && val % step === 0) return true;
      continue;
    }
    if (p.includes("-")) {
      const [a, b] = p.split("-").map(Number);
      if (Number.isInteger(a) && Number.isInteger(b) && val >= a && val <= b) return true;
      continue;
    }
    const n = Number(p);
    if (Number.isInteger(n) && n >= minVal && n <= maxVal && n === val) return true;
  }
  return false;
}

export function isValidCronExpr(expr) {
  const clean = String(expr || "").trim();
  if (/^every:(\d+)(m|h)$/i.test(clean)) return true;
  const parts = clean.split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((p) => /^(\*|\*\/\d+|\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)$/.test(p));
}

export function isMonitorDue(monitor, now = new Date()) {
  if (!monitor || !monitor.enabled) return false;
  const expr = String(monitor.cron_expr || "").trim();
  const lastAt = monitor.last_run_at ? new Date(monitor.last_run_at) : null;

  const everyMatch = /^every:(\d+)(m|h)$/i.exec(expr);
  if (everyMatch) {
    const n = Math.max(1, Number(everyMatch[1]));
    const ms = everyMatch[2].toLowerCase() === "h" ? n * 3600_000 : n * 60_000;
    if (!lastAt || Number.isNaN(lastAt.getTime())) return true;
    return now.getTime() - lastAt.getTime() >= ms;
  }

  const parts = expr.split(/\s+/);
  if (parts.length === 5) {
    const [minExpr, hourExpr, domExpr, monExpr, dowExpr] = parts;
    const curMin = now.getMinutes();
    const curHour = now.getHours();
    const curDom = now.getDate();
    const curMon = now.getMonth() + 1;
    const curDow = now.getDay(); // 0=周日 .. 6=周六
    if (
      !matchCronField(minExpr, curMin, 0, 59) ||
      !matchCronField(hourExpr, curHour, 0, 23) ||
      !matchCronField(domExpr, curDom, 1, 31) ||
      !matchCronField(monExpr, curMon, 1, 12) ||
      !(matchCronField(dowExpr, curDow, 0, 7) || (curDow === 0 && matchCronField(dowExpr, 7, 0, 7)))
    ) {
      return false;
    }
    if (lastAt && !Number.isNaN(lastAt.getTime())) {
      // 同一分钟内不重复触发
      if (now.getTime() - lastAt.getTime() < 55_000) return false;
    }
    return true;
  }

  return false;
}

export class MonitorScheduler {
  constructor(options = {}) {
    this.adapterResolver = options.getAdapter || getAdapter;
    this.onNewLeads = options.onNewLeads || null;
    this.onTick = options.onTick || null;
    this.runningIds = new Set();
    this.timer = null;
    this.cwd = options.cwd || process.cwd();
  }

  listMonitors() {
    const db = getDb();
    return db.prepare("SELECT * FROM monitors ORDER BY rowid DESC").all();
  }

  getMonitor(id) {
    const db = getDb();
    return db.prepare("SELECT * FROM monitors WHERE id = ?").get(id) || null;
  }

  createMonitor({ type, platform = "douyin", channel = "local", target, cronExpr = "every:60m", enabled = 1 }) {
    if (!["keyword_radar", "work_comments"].includes(type)) {
      throw new Error("监控类型仅支持 keyword_radar 或 work_comments。");
    }
    const cleanTarget = String(target || "").trim();
    if (!cleanTarget) throw new Error("监控目标（关键词或作品链接）不能为空。");
    // 作品链接以链接里的平台为准
    if (type === "work_comments") {
      const parsed = parseWorkTarget(cleanTarget, platform);
      if (parsed && MONITOR_ADAPTERS[parsed.platform]) platform = parsed.platform;
    }
    if (!MONITOR_ADAPTERS[platform]) throw new Error("平台只支持抖音或小红书。");
    if (!["local", "tikhub"].includes(channel)) throw new Error("通道只支持本地浏览器或 TikHub。");
    const cleanCron = String(cronExpr || "every:60m").trim();
    if (!isValidCronExpr(cleanCron)) throw new Error("周期格式不对，请用 every:60m 或标准 5 段定时格式。");

    const db = getDb();
    const id = `mon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    db.prepare(
      `INSERT INTO monitors (id, type, platform, channel, target, cron_expr, enabled, last_run_at, last_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'ready')`,
    ).run(id, type, platform, channel, cleanTarget, cleanCron, enabled ? 1 : 0);
    return this.getMonitor(id);
  }

  updateMonitor(id, patch) {
    const current = this.getMonitor(id);
    if (!current) return null;
    const nextCron = patch.cronExpr !== undefined ? String(patch.cronExpr).trim() : current.cron_expr;
    if (!isValidCronExpr(nextCron)) throw new Error("周期格式不对，请用 every:60m 或标准 5 段定时格式。");
    const db = getDb();
    db.prepare(
      `UPDATE monitors SET
        target = ?,
        cron_expr = ?,
        enabled = ?
       WHERE id = ?`,
    ).run(
      patch.target !== undefined ? String(patch.target).trim() : current.target,
      nextCron,
      patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : current.enabled,
      id,
    );
    return this.getMonitor(id);
  }

  deleteMonitor(id) {
    const db = getDb();
    const res = db.prepare("DELETE FROM monitors WHERE id = ?").run(id);
    return res.changes > 0;
  }

  /**
   * 执行单条监控任务：增量采评论 -> 仅对新增评论跑 AI 分片挑客 -> 仅对本次新增线索触发通知回调。
   */
  async runMonitor(id, { aiModeOverride = "", onProgress = () => {} } = {}) {
    const monitor = this.getMonitor(id);
    if (!monitor) throw new Error("监控任务不存在。");
    if (this.runningIds.has(id)) throw new Error("该监控任务正在执行中，请稍候。");

    this.runningIds.add(id);
    const db = getDb();
    const startedAt = new Date().toISOString();

    try {
      const platform = MONITOR_ADAPTERS[monitor.platform] ? monitor.platform : "douyin";
      const channel = monitor.channel === "tikhub" ? "tikhub" : "local";
      const adapterId = MONITOR_ADAPTERS[platform][channel];
      const adapter = this.adapterResolver(adapterId);
      if (!adapter) throw new Error(`找不到平台适配器：${adapterId}`);
      if (channel === "tikhub" && !String(getSettings().tikhubApiKey || process.env.TIKHUB_API_KEY || "").trim()) {
        throw new Error("这个监控选的是 TikHub，但设置里还没填 TikHub Key。");
      }

      // 用工作台里存的默认筛选（作品页「筛选条件」面板）
      const settings = getSettings();
      const workFilters = resolveWorkFilters(null, settings);
      const commentFilters = resolveCommentFilters(null, settings);
      const acceptWork = makeWorkPredicate(workFilters);
      const commentFilterOn = hasCommentFilter(commentFilters);
      const filterComments = (raw) => {
        if (!commentFilterOn) return raw;
        const accept = makeCommentPredicate(commentFilters, Date.now(), { skipLocation: !raw.some((c) => c.ipLocation) });
        return raw.filter(accept);
      };
      const fetchFiltered = async (platformWorkId, limit, xsecToken = "") =>
        filterComments(
          await adapter.fetchComments({
            platformWorkId,
            limit,
            xsecToken,
            accept: commentFilterOn ? makeCommentPredicate(commentFilters) : null,
          }),
        );
      const workIdsToScore = [];
      let worksFound = 0;
      let fetchedComments = 0;
      let insertedComments = 0;

      if (monitor.type === "keyword_radar") {
        if (!adapter.capabilities?.searchWorks) throw new Error(`适配器 ${adapterId} 不支持关键词搜索。`);
        onProgress({ phase: "雷达搜索", message: `搜索关键词「${monitor.target}」`, percent: 15 });
        const works = (
          await adapter.searchWorks({ keyword: monitor.target, limit: 5, filters: workFilters, accept: acceptWork })
        ).filter(acceptWork);
        worksFound = works.length;
        const ids = upsertWorks(works);
        for (const w of works) {
          if (!adapter.capabilities?.fetchComments) continue;
          let token = w.xsecToken || "";
          if (!token && w.workUrl) {
            try {
              token = new URL(w.workUrl).searchParams.get("xsec_token") || "";
            } catch {
              /* ignore */
            }
          }
          const comments = await fetchFiltered(w.platformWorkId, 30, token);
          const stat = upsertComments(comments);
          fetchedComments += stat.total;
          insertedComments += stat.inserted;
          if (stat.inserted > 0) workIdsToScore.push(w.id);
        }
        if (!workIdsToScore.length && ids.length) {
          onProgress({ phase: "增量核对", message: "本次无新增评论，跳过重复分析与提醒", percent: 90 });
        }
      } else {
        if (!adapter.capabilities?.fetchComments) throw new Error(`适配器 ${adapterId} 不支持评论采集。`);
        const parsed = parseWorkTarget(monitor.target, monitor.platform);
        if (!parsed) throw new Error("无法解析作品链接或作品 ID。");
        // 若作品库里已有真实标题与关键词，不要用监控占位符覆盖
        const existingWork = db.prepare("SELECT title, keyword FROM works WHERE id = ?").get(parsed.workId);
        upsertWorks([
          {
            id: parsed.workId,
            platform: parsed.platform,
            platformWorkId: parsed.platformWorkId,
            keyword: existingWork?.keyword ? "" : `监控:${parsed.platformWorkId}`,
            title: existingWork?.title ? "" : parsed.workUrl || parsed.platformWorkId,
            workUrl: parsed.workUrl,
          },
        ]);
        worksFound = 1;
        onProgress({ phase: "增量采评论", message: `拉取作品 ${parsed.platformWorkId} 最新评论`, percent: 25 });
        const comments = await fetchFiltered(parsed.platformWorkId, 50, parsed.xsecToken);
        const stat = upsertComments(comments);
        fetchedComments = stat.total;
        insertedComments = stat.inserted;
        if (stat.inserted > 0) {
          workIdsToScore.push(parsed.workId);
        }
      }

      let addedLeads = 0;
      let newLeads = [];
      if (insertedComments > 0 && workIdsToScore.length) {
        onProgress({ phase: "增量挑客", message: `发现 ${insertedComments} 条新评论，触发 AI 挑客`, percent: 60 });
        const scoreRes = await runChunkedScoringPipeline({
          workIds: workIdsToScore,
          chunkSize: 60,
          aiModeOverride,
          cwd: this.cwd,
        });
        addedLeads = scoreRes.addedLeads;
        if (addedLeads > 0 && scoreRes.batchRunId) {
          newLeads = listLeads().filter((l) => l.batchId === scoreRes.batchRunId);
          if (typeof this.onNewLeads === "function" && newLeads.length) {
            await this.onNewLeads(newLeads, monitor);
          }
        }
      }

      const summary = `完成：新增评论 ${insertedComments}/${fetchedComments} 条，新线索 ${addedLeads} 位`;
      db.prepare("UPDATE monitors SET last_run_at = ?, last_status = ? WHERE id = ?").run(startedAt, summary, id);
      return {
        monitorId: id,
        type: monitor.type,
        worksFound,
        fetchedComments,
        insertedComments,
        skippedDuplicates: Math.max(0, fetchedComments - insertedComments),
        addedLeads,
        notifiedLeads: newLeads.length,
        summary,
      };
    } catch (error) {
      db.prepare("UPDATE monitors SET last_run_at = ?, last_status = ? WHERE id = ?").run(
        startedAt,
        `失败：${error.message.slice(0, 120)}`,
        id,
      );
      throw error;
    } finally {
      this.runningIds.delete(id);
    }
  }

  start(intervalMs = 60_000) {
    if (this.timer) return;
    this.timer = setInterval(async () => {
      try {
        this.onTick?.();
      } catch {
        /* ignore */
      }
      const now = new Date();
      for (const m of this.listMonitors()) {
        if (!isMonitorDue(m, now) || this.runningIds.has(m.id)) continue;
        try {
          await this.runMonitor(m.id);
        } catch {
          /* 状态已记入 monitors.last_status */
        }
      }
    }, intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
