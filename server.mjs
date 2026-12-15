import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  getSettings,
  setSettings,
  listBatches,
  getBatch,
  addBatch,
  updateBatch,
  listLeads,
  getLeadCounts,
  addLeads,
  getLead,
  updateLead,
  addSend,
  sendsToday,
  getMeta,
  setMeta,
  getDbStats,
} from "./src/db/index.mjs";
import {
  dyStatus,
  searchVideos,
  listComments,
  secUidFromUrl,
  openWork,
  listChats,
  followUser,
  openProfile,
  sendChat,
} from "./lib/dy.mjs";
import { ensureHiddenDyBrowser, showDyWindow, dyLoginByCookie, isValidXhsExePath } from "./lib/qr-login.mjs";
import { runAi, runChat, detectProviders, buildPrompt, extractJson } from "./lib/ai.mjs";
import { createHealthRouter } from "./src/routes/health.mjs";
import { createAdaptersRouter } from "./src/routes/adapters.mjs";
import { createWorksCommentsRouter } from "./src/routes/works-comments.mjs";
import { createConversationsRouter } from "./src/routes/conversations.mjs";
import { createPipelineRouter } from "./src/routes/pipeline.mjs";
import { jobView } from "./src/engine/job-feed.mjs";
import { runChatTurn, ACTION_MARK } from "./src/engine/chat-stream.mjs";
import { createMonitorsRouter } from "./src/routes/monitors.mjs";
import { createNotifyRouter } from "./src/routes/notify.mjs";
import { createViralRouter } from "./src/routes/viral.mjs";
import { SendQueueEngine, buildSendReportCsv } from "./src/engine/send-queue.mjs";
import {
  PLATFORMS,
  PLATFORM_ACTIONS,
  ACTION_NAMES,
  PLATFORM_NAMES,
  loginQr,
  checkAccountLogin,
  removeAccount,
  setAccountSlots,
  accountsOverview,
  pickAccount,
  accountRuntime,
  startXhsLoginBrowser,
  xhsLoginBrowserStatus,
} from "./src/engine/accounts.mjs";
import { getAccount, updateAccount, lastRealSend } from "./src/db/index.mjs";
import { MonitorScheduler } from "./src/engine/monitor-scheduler.mjs";
import { sendWebhookNotification, syncLeadsToFeishuBitable } from "./src/engine/notifiers.mjs";
import { initDefaultAdapters, listAdapters, getAdapter } from "./src/adapters/registry.mjs";
import {
  normalizeWorkFilters,
  normalizeCommentFilters,
  resolveWorkFilters,
  resolveCommentFilters,
  makeWorkPredicate,
  makeCommentPredicate,
  hasCommentFilter,
  describeWorkFilters,
  describeCommentFilters,
} from "./src/engine/collect-filters.mjs";
import { normalizeProfiles, profilesFromSettings, profileDraft, placesFor } from "./src/engine/search-plan.mjs";
import {
  detectMcpClients,
  installMcpClient,
  buildUnifiedMcpPrompt,
  detectLocalBrains,
  startAccountLogin,
  getAccountLoginStatus,
  verifyAccountLogin,
  cancelAccountLogin,
} from "./src/engine/agent-connect.mjs";
import { humanizeError } from "./src/engine/error-text.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const serverLogPath = path.join(root, "data", "server.log");

/** 将后台启动、未捕获异常等写入 data/server.log，超过 2MB 自动截断防无限膨胀 */
function appendServerLog(level, message) {
  try {
    fs.mkdirSync(path.dirname(serverLogPath), { recursive: true });
    if (fs.existsSync(serverLogPath) && fs.statSync(serverLogPath).size > 2 * 1024 * 1024) {
      const buf = fs.readFileSync(serverLogPath);
      fs.writeFileSync(serverLogPath, buf.subarray(Math.max(0, buf.length - 512 * 1024)));
    }
    const line = `[${new Date().toISOString()}] [${level}] ${String(message || "").trim()}\n`;
    fs.appendFileSync(serverLogPath, line, "utf8");
  } catch {
    /* 写日志失败不影响主进程 */
  }
}

process.on("uncaughtException", (err) => {
  const detail = err?.stack || err?.message || String(err);
  appendServerLog("ERROR", `未捕获异常（已拦截保活）：${detail}`);
  console.error("[未捕获异常]", detail);
});

process.on("unhandledRejection", (reason) => {
  const detail = reason?.stack || reason?.message || String(reason);
  appendServerLog("WARN", `未处理异步异常（已拦截保活）：${detail}`);
  console.error("[未处理异步异常]", detail);
});
const app = express();
const PORT = Number(process.env.PORT || 4173);
const jobs = new Map();
const sendEngine = new SendQueueEngine();
const monitorScheduler = new MonitorScheduler({
  cwd: root,
  onTick: () => {
    if (sendEngine.waiting.length) sendEngine.retryWaitingIfNewDay();
  },
  onNewLeads: async (newLeads, monitor) => {
    const s = getSettings();
    if (!s.autoNotifyOnMonitor || !newLeads.length) return;
    if (s.webhookUrl) {
      try {
        await sendWebhookNotification({
          webhookUrl: s.webhookUrl,
          webhookType: s.webhookType === "auto" ? "" : s.webhookType,
          leads: newLeads,
          title: `雷达监控「${monitor?.target || ""}」发现新客户`,
        });
      } catch {
        /* 推送失败不阻断监控主流程 */
      }
    }
    if (s.feishuAppId && s.feishuAppSecret && s.feishuBitableAppToken && s.feishuBitableTableId) {
      try {
        await syncLeadsToFeishuBitable({
          leads: newLeads,
          appId: s.feishuAppId,
          appSecret: s.feishuAppSecret,
          appToken: s.feishuBitableAppToken,
          tableId: s.feishuBitableTableId,
        });
      } catch {
        /* 同步失败不阻断监控主流程 */
      }
    }
  },
});

const MAGPIE_BASE = "http://127.0.0.1:3425";

async function probeMagpie() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(`${MAGPIE_BASE}/v1/models`, { signal: controller.signal });
    if (!response.ok) return { ok: false, error: `Magpie 返回 ${response.status}` };
    const json = await response.json();
    const models = (json.data || [])
      .map((m) => m.id)
      .filter((id) => /^(trae-cn|codearts|workbuddy|codex)\//.test(id) || /^group\//.test(id))
      .sort();
    return { ok: true, base: MAGPIE_BASE, models };
  } catch (error) {
    return { ok: false, error: error.name === "AbortError" ? "本机没有 Magpie 在跑（127.0.0.1:3425 连不上）" : error.message };
  } finally {
    clearTimeout(timer);
  }
}

const SECRET_FIELDS = ["apiKey", "tikhubApiKey", "feishuAppSecret"];
const MASK_PREFIX = "••••••••";

function maskSecret(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  return `${MASK_PREFIX}${s.slice(-4)}`;
}

function isMaskedSecret(val) {
  return typeof val === "string" && val.trim().startsWith(MASK_PREFIX);
}

function publicSettings(s) {
  const out = { ...s, searchProfiles: profilesFromSettings(s) };
  for (const k of SECRET_FIELDS) out[k] = maskSecret(s[k]);
  return out;
}

let statusCache = { at: 0, value: null };
let dyStatusInFlight = null;
let xhsStatusInFlight = null;

initDefaultAdapters();
// 本机服务防护：阻断外部恶意网页跨站写接口或 DNS Rebinding
app.use("/api", (req, res, next) => {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  if (host && !["127.0.0.1", "localhost", "::1"].includes(host)) {
    return res.status(403).json({ error: "仅允许通过本机地址访问工作台接口。" });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = String(req.headers.origin || "").trim();
    if (origin) {
      try {
        const u = new URL(origin);
        if (!["127.0.0.1", "localhost", "::1"].includes(u.hostname.toLowerCase())) {
          return res.status(403).json({ error: "拒绝跨站来源写入请求。" });
        }
      } catch {
        return res.status(403).json({ error: "无效的请求来源。" });
      }
    }
  }
  // 统一把接口返回里的英文底层报错转成中文，避免前端弹出英文系统异常
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === "object" && !Array.isArray(body)) {
      if (typeof body.error === "string" && body.error.trim()) {
        body = { ...body, error: humanizeError(body.error, { context: "server" }) };
      }
      if (body.ok === false && typeof body.message === "string" && body.message.trim()) {
        body = { ...body, message: humanizeError(body.message, { context: "server" }) };
      }
    }
    return origJson(body);
  };
  next();
});
app.use(express.json({ limit: "10mb" }));
const publicDir = path.join(root, "public");
const VERSIONED_ASSETS = ["/styles.css", "/appearance.js", "/app.js", "/search-profiles.js", "/ai-run.js", "/ui-shell.js"];
function renderNoCacheIndexHtml() {
  let html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  for (const asset of VERSIONED_ASSETS) {
    try {
      const mtime = Math.floor(fs.statSync(path.join(publicDir, asset.slice(1))).mtimeMs);
      html = html.replaceAll(`"${asset}"`, `"${asset}?v=${mtime}"`);
    } catch {
      /* ignore missing asset */
    }
  }
  return html;
}
app.get(["/", "/index.html"], (_req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.type("html").send(renderNoCacheIndexHtml());
});
app.use(
  express.static(publicDir, {
    etag: false,
    lastModified: false,
    setHeaders(res, filePath) {
      if (/\.(?:html|js|mjs|css)$/i.test(filePath)) {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        res.setHeader("Pragma", "no-cache");
      }
    },
  }),
);
app.use(
  createHealthRouter({
    version: "1.0.0",
    adapters: listAdapters().map((a) => a.id),
    getStorageInfo: () => ({ engine: "sqlite", ...getDbStats() }),
  }),
);
app.use(createAdaptersRouter());
app.use(
  createWorksCommentsRouter({
    newJob,
    logJob: log,
    finishJob,
    failJob,
  }),
);
app.use(
  createPipelineRouter({
    newJob,
    logJob: log,
    finishJob,
    failJob,
    rootDir: root,
  }),
);
app.use(
  createMonitorsRouter({
    scheduler: monitorScheduler,
    newJob,
    logJob: log,
    finishJob,
    failJob,
  }),
);
app.use(createNotifyRouter());
app.use(createViralRouter({ rootDir: root }));
app.use(createConversationsRouter({ rootDir: root }));

// 状态与引擎实例已在顶部初始化

function newJob(type) {
  const job = {
    id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    status: "running",
    phase: "准备",
    percent: 0,
    logs: [],
    result: null,
    error: null,
    createdAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  setTimeout(() => jobs.delete(job.id), 60 * 60 * 1000).unref?.();
  return job;
}

function log(job, message, percent) {
  job.logs.push({ at: new Date().toISOString(), message });
  if (job.logs.length > 80) job.logs.shift();
  if (typeof percent === "number") job.percent = Math.max(0, Math.min(100, percent));
}

function failJob(job, error) {
  job.status = "error";
  job.error = error.message || String(error);
  job.percent = 100;
  log(job, `失败：${job.error}`, 100);
}

function finishJob(job, result) {
  job.status = "done";
  job.result = result;
  job.percent = 100;
  job.phase = "完成";
  log(job, "完成", 100);
}

function collect({ keyword, videoCount, commentLimit, workFilters, commentFilters }) {
  const job = newJob("collect");
  (async () => {
    try {
      log(job, `搜索「${keyword}」，取 ${videoCount} 条视频`, 5);
      const wDesc = describeWorkFilters(workFilters);
      const cDesc = describeCommentFilters(commentFilters);
      if (wDesc || cDesc) {
        log(job, `筛选：${[wDesc && `作品 ${wDesc}`, cDesc && `评论 ${cDesc}`].filter(Boolean).join("；")}（本地浏览器通道拿不到发布时间、评论数，这几项不生效）`);
      }
      const acceptWork = makeWorkPredicate(workFilters);
      const videos = (await searchVideos(keyword, videoCount)).filter((v) => acceptWork({ publishedAt: v.publishedAt || "" }));
      if (!videos.length) throw new Error("搜索没有返回视频。可能是没登录、被验证码挡住，或关键词太窄。");
      log(job, `搜到 ${videos.length} 条视频，开始逐条读评论`, 15);

      for (let i = 0; i < videos.length; i++) {
        const video = videos[i];
        log(job, `读第 ${i + 1}/${videos.length} 条：${video.title.slice(0, 30) || video.id}`, 15 + (i / videos.length) * 70);
        try {
          await openWork(video.id);
          const raw = await listComments(video.id, commentLimit);
          if (hasCommentFilter(commentFilters)) {
            const toItem = (c) => ({ content: c.text, ipLocation: c.ipLocation || "", commentedAt: c.commentedAt || "" });
            const skipLocation = !raw.some((c) => c.ipLocation);
            const accept = makeCommentPredicate(commentFilters, Date.now(), { skipLocation });
            video.comments = raw.filter((c) => accept(toItem(c)));
            log(job, `第 ${i + 1} 条读到 ${raw.length} 条评论，筛完留 ${video.comments.length} 条${skipLocation && commentFilters.locations.length ? "（这条通道没有归属地，归属地筛选没生效）" : ""}`);
          } else {
            video.comments = raw;
            log(job, `第 ${i + 1} 条读到 ${video.comments.length} 条评论`);
          }
        } catch (error) {
          video.comments = [];
          log(job, `第 ${i + 1} 条评论没读到：${error.message}`);
        }
      }

      const batch = {
        id: `batch_${Date.now()}`,
        keyword,
        createdAt: new Date().toISOString(),
        videos,
      };
      addBatch(batch);
      const commentCount = videos.reduce((n, v) => n + v.comments.length, 0);
      log(job, `入库：${videos.length} 条视频，${commentCount} 条评论`, 95);
      finishJob(job, {
        batchId: batch.id,
        videoCount: videos.length,
        commentCount,
      });
    } catch (error) {
      failJob(job, error);
    }
  })();
  return job;
}

function normalizeLeads(rawLeads, batch) {
  const byId = new Map(batch.videos.map((v) => [String(v.id), v]));
  const cleaned = [];
  const seen = new Set();
  for (const raw of Array.isArray(rawLeads) ? rawLeads : []) {
    const comment = String(raw.comment || "").trim();
    const nickname = String(raw.nickname || "").trim();
    if (!comment) continue;
    const video = byId.get(String(raw.video_id)) || null;
    const secUid = String(raw.sec_uid || "").trim() || secUidFromUrl(raw.profile_url);
    const key = secUid || `${nickname}|${comment}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push({
      batchId: batch.id,
      keyword: batch.keyword,
      nickname: nickname || "匿名",
      secUid: secUid || null,
      profileUrl: String(raw.profile_url || "").trim() || (secUid ? `https://www.douyin.com/user/${secUid}` : ""),
      comment,
      videoId: video ? video.id : String(raw.video_id || ""),
      videoTitle: video ? video.title : "",
      videoUrl: video ? video.url : "",
      intent: String(raw.intent || "其他"),
      score: Math.max(0, Math.min(100, Number(raw.score) || 0)),
      reason: String(raw.reason || "").trim(),
      draft: String(raw.draft || "").trim(),
      aiProvider: "",
    });
  }
  cleaned.sort((a, b) => b.score - a.score);
  return cleaned.slice(0, 20);
}

function analyze(batchId) {
  const job = newJob("analyze");
  (async () => {
    try {
      const batch = getBatch(batchId);
      if (!batch) throw new Error("找不到这一批数据。");
      const settings = getSettings();
      log(job, "把评论交给 AI 判断谁像客户", 10);
      const { provider, data } = await runAi({
        settings,
        keyword: batch.keyword,
        videos: batch.videos,
        mode: "leads",
        cwd: root,
        onLog: (message) => {
          job.phase = message;
          log(job, message, 25);
        },
      });
      log(job, `AI 返回了 ${Array.isArray(data.leads) ? data.leads.length : 0} 个候选`, 80);
      const leads = normalizeLeads(data.leads, batch).map((lead) => ({ ...lead, aiProvider: provider }));
      const added = addLeads(leads);
      updateBatch(batch.id, { analyzedAt: new Date().toISOString(), summary: data.summary || "" });
      finishJob(job, { provider, added: added.length, candidates: leads.length, summary: data.summary || "" });
    } catch (error) {
      failJob(job, error);
    }
  })();
  return job;
}

function viral(batchId) {
  const job = newJob("viral");
  (async () => {
    try {
      const batch = getBatch(batchId);
      if (!batch) throw new Error("找不到这一批数据。");
      const settings = getSettings();
      log(job, "拆标题、开头钩子和评论区关注点", 15);
      const { provider, data } = await runAi({
        settings,
        keyword: batch.keyword,
        videos: batch.videos,
        mode: "viral",
        cwd: root,
        onLog: (message) => {
          job.phase = message;
          log(job, message, 25);
        },
      });
      updateBatch(batch.id, { viral: data, viralProvider: provider });
      finishJob(job, { provider, data });
    } catch (error) {
      failJob(job, error);
    }
  })();
  return job;
}

// 发送队列与限流熔断逻辑已迁移至 src/engine/send-queue.mjs（SendQueueEngine）

app.get("/api/state", async (_req, res) => {
  const settings = getSettings();
  const now = Date.now();
  if (!statusCache.value || now - statusCache.at > 20_000) {
    if (!dyStatusInFlight) {
      dyStatusInFlight = dyStatusHidden()
        .then((value) => {
          statusCache = { at: Date.now(), value };
          return value;
        })
        .finally(() => {
          dyStatusInFlight = null;
        });
    }
    await dyStatusInFlight;
  }
  const counts = getLeadCounts();
  const qState = sendEngine.getState();
  res.json({
    settings: publicSettings(settings),
    batches: listBatches(),
    counts: {
      ...counts,
      sentToday: sendsToday(),
    },
    providers: detectProviders(settings),
    dy: statusCache.value,
    queue: qState.queue,
    queuePaused: qState.paused,
    queuePauseReason: qState.pauseReason,
    queueAuthAlert: qState.authAlert,
  });
  // 过了 0 点额度恢复：等额度的条目放回队列
  if (sendEngine.waiting.length) sendEngine.retryWaitingIfNewDay();
});

app.get("/api/batches", (_req, res) => {
  res.json({ batches: listBatches() });
});

app.get("/api/batches/:id", (req, res) => {
  const batch = getBatch(req.params.id);
  if (!batch) return res.status(404).json({ error: "找不到这一批" });
  res.json({ batch });
});

app.get("/api/batches/:id/prompt", (req, res) => {
  const batch = getBatch(req.params.id);
  if (!batch) return res.status(404).json({ error: "找不到这一批" });
  const prompt = buildPrompt({
    settings: getSettings(),
    keyword: batch.keyword,
    videos: batch.videos,
    mode: "leads",
  });
  res.json({ prompt });
});

app.post("/api/collect", (req, res) => {
  const keyword = String(req.body?.keyword || "").trim();
  if (!keyword) return res.status(400).json({ error: "先填一个搜索关键词。" });
  const settings = getSettings();
  const job = collect({
    keyword,
    videoCount: Math.max(1, Math.min(10, Number(req.body?.videoCount) || 3)),
    commentLimit: Math.max(5, Math.min(80, Number(req.body?.commentLimit) || settings.commentLimit)),
    workFilters: resolveWorkFilters(req.body?.filters?.work, settings),
    commentFilters: resolveCommentFilters(req.body?.filters?.comment, settings),
  });
  res.json({ job });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "任务不存在或已过期" });
  // since：前端已经放过的过程条目序号，只回新的
  res.json({ job: jobView(job, req.query.since) });
});

// 停止任务：打上标记，采集和打分在下一步之前检查，已拿到的数据照常保存
app.post("/api/jobs/:id/cancel", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "任务不存在或已过期" });
  if (job.status === "running") {
    job.cancelRequested = true;
    log(job, "收到停止：当前这一小步跑完就停");
  }
  res.json({ job: jobView(job, Number.MAX_SAFE_INTEGER) });
});

app.post("/api/analyze", (req, res) => {
  const batchId = String(req.body?.batchId || "");
  if (!getBatch(batchId)) return res.status(404).json({ error: "找不到这一批数据" });
  res.json({ job: analyze(batchId) });
});

app.post("/api/viral", (req, res) => {
  const batchId = String(req.body?.batchId || "");
  if (!getBatch(batchId)) return res.status(404).json({ error: "找不到这一批数据" });
  res.json({ job: viral(batchId) });
});

app.get("/api/leads", (req, res) => {
  const status = String(req.query.status || "").trim();
  const platform = String(req.query.platform || "").trim();
  const intentLevel = String(req.query.intentLevel || "").trim();
  const q = String(req.query.q || "").trim();
  const leads = listLeads({ status, platform, intentLevel, q });
  res.json({ leads });
});

app.patch("/api/leads/:id", (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).json({ error: "客户不存在" });
  const patch = {};
  if (typeof req.body?.draft === "string") patch.draft = req.body.draft.slice(0, 500);
  if (typeof req.body?.replyDraft === "string") patch.replyDraft = req.body.replyDraft.slice(0, 500);
  if (req.body?.sendStatus === "" || req.body?.sendStatus === null) patch.sendStatus = null;
  // 跟进状态：new 待联系 / review AI 拟好稿待你确认 / contacted 已联系 / replied 已回复 / won 已成交 / ignored 不联系
  if (LEAD_STATUSES.includes(req.body?.status)) patch.status = req.body.status;
  res.json({ lead: updateLead(lead.id, patch) });
});

const LEAD_STATUSES = ["new", "review", "contacted", "replied", "won", "ignored"];

app.post("/api/leads/:id/confirm", (req, res) => {
  let lead = getLead(req.params.id);
  if (!lead) return res.status(404).json({ error: "客户不存在" });
  const settings = getSettings();
  const platform = PLATFORMS.includes(lead.platform) ? lead.platform : "douyin";
  // action：dm 私信 / reply 回复评论；小红书只能回复评论
  const action = req.body?.action || PLATFORM_ACTIONS[platform][0];
  if (!PLATFORM_ACTIONS[platform].includes(action)) {
    return res.status(400).json({ error: `${PLATFORM_NAMES[platform]}不支持${ACTION_NAMES[action] || action}。` });
  }
  const draftPatch = {};
  if (typeof req.body?.draft === "string") draftPatch.draft = req.body.draft.slice(0, 500);
  if (typeof req.body?.replyDraft === "string") draftPatch.replyDraft = req.body.replyDraft.slice(0, 500);
  if (Object.keys(draftPatch).length) lead = updateLead(lead.id, draftPatch);
  const effectiveText = action === "reply" ? String(lead.replyDraft || lead.draft || "").trim() : String(lead.draft || "").trim();
  if (!effectiveText) return res.status(400).json({ error: action === "reply" ? "评论回复内容是空的。" : "私信内容是空的。" });
  const dryRun = req.body?.dryRun === undefined ? settings.dryRun : Boolean(req.body.dryRun);
  // 允许用户主动给同一位客户追发私信或追发评论（队列内防连点已在 sendEngine.enqueue 幂等保护）
  if (!dryRun) {
    // 先看有没有号还能发；都满了或掉登录直接带结构化提醒返回，前端弹窗引导扫码
    const pick = pickAccount(platform, action);
    if (!pick.account) {
      return res.status(429).json({
        error: pick.reason,
        authAlert: pick.alert
          ? {
              id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              ...pick.alert,
              pending: 1,
              at: new Date().toISOString(),
            }
          : null,
      });
    }
  }
  if (lead.sendStatus && String(lead.sendStatus).startsWith("error")) {
    updateLead(lead.id, { sendStatus: null });
  }
  const item = sendEngine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun, action, platform });
  res.json({ queued: true, item, paused: sendEngine.paused, pauseReason: sendEngine.pauseReason });
});

/* ---------------- 发信账号（多账号轮流发） ---------------- */

app.get("/api/accounts", (_req, res) => {
  res.json(accountsOverview());
});

app.post("/api/accounts/slots", (req, res) => {
  const platform = String(req.body?.platform || "");
  if (!PLATFORMS.includes(platform)) return res.status(400).json({ error: "只支持 douyin / xhs" });
  setAccountSlots(platform, req.body?.count);
  sendEngine.retryWaiting();
  res.json(accountsOverview());
});

app.patch("/api/accounts/:id", (req, res) => {
  if (!getAccount(req.params.id)) return res.status(404).json({ error: "这个号没登记" });
  const alias = typeof req.body?.alias === "string" ? req.body.alias.trim().slice(0, 30) : undefined;
  res.json({ account: updateAccount(req.params.id, { alias }) });
});

app.post("/api/accounts/:id/check", async (req, res) => {
  try {
    const account = await checkAccountLogin(req.params.id);
    if (account?.loginStatus === "ok") sendEngine.retryWaiting();
    res.json({ account });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/accounts/:id", async (req, res) => {
  try {
    await removeAccount(req.params.id);
    res.json(accountsOverview());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/queue", (_req, res) => {
  res.json(sendEngine.getState());
});

app.post("/api/queue/pause", (req, res) => {
  const reason = String(req.body?.reason || "已手动暂停队列").trim();
  res.json(sendEngine.pause(reason));
});

app.post("/api/queue/resume", (_req, res) => {
  res.json(sendEngine.resume());
});

app.post("/api/queue/:id/cancel", (req, res) => {
  const result = sendEngine.cancel(req.params.id);
  if (!result.ok) return res.status(409).json(result);
  res.json({ ...result, state: sendEngine.getState() });
});

app.get("/api/queue/report.csv", (_req, res) => {
  const filename = `send-report-${new Date().toISOString().slice(0, 10)}.csv`;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(buildSendReportCsv());
});

app.post("/api/leads/:id/open-profile", async (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).json({ error: "客户不存在" });
  const platform = lead.platform || "douyin";
  if (platform !== "douyin") {
    const url = /^https?:\/\/\S+/i.test(String(lead.profileUrl || "").trim())
      ? String(lead.profileUrl).trim()
      : platform === "xhs" && lead.secUid
        ? `https://www.xiaohongshu.com/user/profile/${encodeURIComponent(lead.secUid)}`
        : "";
    if (!url) return res.status(400).json({ error: "这条记录没有可打开的主页链接。" });
    return res.json({ ok: true, externalUrl: url });
  }
  const target = lead.secUid || lead.profileUrl;
  if (!target) return res.status(400).json({ error: "这条记录没有主页信息。" });
  try {
    await ensureHiddenDyBrowser(accountRuntime("douyin", 1).home);
    await openProfile(target);
    await showDyWindow(accountRuntime("douyin", 1).home);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/chats", async (_req, res) => {
  try {
    res.json({ chats: await listChats() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 抖音登录状态：先看后台浏览器的登录 cookie（快、不受验证码页影响）；
// 浏览器没开时自动在屏幕外静默拉起，再查一次
async function dyStatusHidden() {
  try {
    const byCookie = await dyLoginByCookie();
    if (byCookie) return byCookie;
  } catch {
    /* 退回 dy 自己查 */
  }
  const first = await dyStatus();
  if (first.ok || !/no longer reachable|not running|browser_not_running/i.test(first.error || "")) return first;
  try {
    await ensureHiddenDyBrowser();
  } catch (error) {
    return { ...first, error: error.message };
  }
  return (await dyLoginByCookie().catch(() => null)) || dyStatus();
}

// 顶栏实时登录状态：前端每 30 秒、切回页面时来问一次。
// 抖音只看 cookie，很快；小红书每查一次工具都要开一个无头浏览器，所以缓存 60 秒
let xhsStatusCache = { at: 0, value: null };
app.get("/api/login/status", async (req, res) => {
  const force = req.query.force === "1";
  const now = Date.now();
  const [dy, xhs] = await Promise.all([
    (async () => {
      if (force || !statusCache.value || now - statusCache.at > 10_000) {
        if (!dyStatusInFlight) {
          dyStatusInFlight = dyStatusHidden()
            .then((value) => {
              statusCache = { at: Date.now(), value };
              return value;
            })
            .finally(() => {
              dyStatusInFlight = null;
            });
        }
        return dyStatusInFlight;
      }
      return statusCache.value;
    })(),
    (async () => {
      if (force || !xhsStatusCache.value || now - xhsStatusCache.at > 60_000) {
        if (!xhsStatusInFlight) {
          const adapter = getAdapter("xhs-mcp");
          xhsStatusInFlight = (adapter ? adapter.healthCheck() : Promise.resolve({ ok: false, authenticated: false }))
            .then((value) => {
              xhsStatusCache = { at: Date.now(), value };
              return value;
            })
            .finally(() => {
              xhsStatusInFlight = null;
            });
        }
        return xhsStatusInFlight;
      }
      return xhsStatusCache.value;
    })(),
  ]);
  res.json({ dy, xhs });
});

app.get("/api/dy/status", async (_req, res) => {
  statusCache = { at: Date.now(), value: await dyStatusHidden() };
  res.json(statusCache.value);
});

// 扫码登录：后台取二维码，前端轮询到 loggedIn 就收起二维码
// slot：登记到第几个位置（1-10），不传 = 第 1 个号（原来的登录）
app.get("/api/login/qr/:platform", async (req, res) => {
  try {
    const platform = req.params.platform;
    if (!PLATFORMS.includes(platform)) return res.status(404).json({ error: "只支持 douyin / xhs" });
    const slot = Number(req.query.slot) || 1;
    const state = await loginQr(platform, slot, { refresh: req.query.refresh === "1" });
    if (state.loggedIn) {
      if (platform === "douyin" && slot === 1) statusCache = { at: Date.now(), value: await dyStatusHidden() };
      if (platform === "xhs" && slot === 1) xhsStatusCache = { at: Date.now(), value: { ok: true, authenticated: true } };
      sendEngine.retryWaiting(); // 新号登上了，等额度的条目接着发
    }
    return res.json({ ok: true, ...state });
  } catch (error) {
    res.json({ ok: false, error: error.message });
  }
});

// 小红书被安全验证拦住：用户确认后打开真浏览器，自己过验证、扫码登录
app.post("/api/login/xhs-browser", async (req, res) => {
  try {
    res.json({ ok: true, ...(await startXhsLoginBrowser(Number(req.body?.slot) || 1)) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/login/xhs-browser", async (req, res) => {
  try {
    const slot = Number(req.query.slot) || 1;
    const st = await xhsLoginBrowserStatus(slot);
    if (st.state === "ok") {
      if (slot === 1) xhsStatusCache = { at: Date.now(), value: { ok: true, authenticated: true } };
      sendEngine.retryWaiting();
    }
    res.json({ ok: true, ...st });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 抖音要求过滑块验证时，把后台窗口临时挪到屏幕上
app.post("/api/dy/show-window", async (req, res) => {
  try {
    res.json(await showDyWindow(accountRuntime("douyin", Number(req.body?.slot) || 1).home));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 旧入口保留：不再弹窗，改为后台准备二维码
app.post("/api/dy/login", async (_req, res) => {
  try {
    await ensureHiddenDyBrowser();
    res.json({ ok: true, message: "已在后台准备抖音二维码，请到「平台接入」扫码。" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/settings", (_req, res) => {
  const settings = getSettings();
  res.json({ settings: publicSettings(settings), providers: detectProviders(settings) });
});

app.get("/api/magpie/probe", async (_req, res) => {
  res.json(await probeMagpie());
});

// 读某个 OpenAI 兼容接口有哪些模型（GET {base}/models）。Key 走请求体，不进网址、不写日志。
// Key 留空时用设置里已存的 Key。
app.post("/api/ai/models", async (req, res) => {
  const base = String(req.body?.base || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/i.test(base)) return res.status(400).json({ error: "API 地址要以 http:// 或 https:// 开头。" });
  const rawKey = String(req.body?.key || "").trim();
  const savedSettings = getSettings();
  let key = "";
  if (rawKey && !isMaskedSecret(rawKey)) {
    key = rawKey;
  } else {
    // 防 SSRF 窃取：仅当目标地址与已保存 apiBase 同源时，才允许复用服务端已存 apiKey
    try {
      const savedBase = String(savedSettings.apiBase || "").trim();
      if (savedBase && new URL(base).origin === new URL(savedBase).origin) {
        key = String(savedSettings.apiKey || "").trim();
      }
    } catch {
      key = "";
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${base}/models`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) return res.json({ ok: false, error: "Key 不对或没有权限（接口返回 " + response.status + "）" });
    if (!response.ok) return res.json({ ok: false, error: `接口返回 ${response.status}` });
    const json = await response.json().catch(() => null);
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
    const models = [...new Set(list.map((m) => (typeof m === "string" ? m : m?.id || m?.name)).filter(Boolean).map(String))].sort();
    res.json({ ok: true, models });
  } catch (error) {
    res.json({ ok: false, error: error.name === "AbortError" ? "8 秒没响应，检查地址对不对" : `连不上：${error.message}` });
  } finally {
    clearTimeout(timer);
  }
});

// 按本机真实路径生成 MCP 接入配置，设置页一键复制用
// MCP 接入配置：按「当前这份代码在哪」自动生成，别人从 GitHub 克隆后生成的就是他们自己的路径。
// 默认用 node 命令（大多数客户端能找到）；同时给一份 node 完整路径版本兜底。
// 仓库地址读 package.json 的 repository，fork 之后自动换成 fork 的地址。
function repoUrl() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const r = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url || "";
    return r.replace(/^git\+/, "");
  } catch {
    return "";
  }
}

app.get("/api/mcp/config", (_req, res) => {
  const slash = (p) => p.replace(/\\/g, "/");
  const serverPath = slash(path.join(root, "src", "mcp", "server.mjs"));
  const nodePath = slash(process.execPath);
  const repo = repoUrl();
  const cfg = (command) => JSON.stringify({ mcpServers: { "ai-lead-radar": { command, args: [serverPath] } } }, null, 2);
  const json = cfg("node");
  const jsonFullPath = cfg(nodePath);
  const toml = `[mcp_servers.ai_lead_radar]\ncommand = "node"\nargs = ["${serverPath}"]`;
  const claudeCmd = `claude mcp add ai-lead-radar --scope user -- node "${serverPath}"`;
  // 本机已经装好了：只告诉 AI 服务名和启动命令，配置格式让它按自己的客户端写
  const prompt = [
    "请把本机的「AI 获客雷达」接成你的 MCP 工具（本地 stdio，不联网、不要 Key）。",
    `服务名 ai-lead-radar，启动命令：node "${serverPath}"（找不到 node 就用 "${nodePath}"）。`,
    "接好后调用 radar_get_status，告诉我作品、评论、线索各有多少条。",
  ].join("\n");
  // 还没装：从 GitHub 拉代码再接（给新电脑或别人用）
  const deployPrompt = repo
    ? [
        "请帮我部署「AI 获客雷达」并接成你的 MCP 工具（本地 stdio，不要 Key）。",
        `1. 需要 Node.js 22.19 以上。把 ${repo} 克隆到本机，进目录运行 npm install。`,
        "2. 加一个 MCP 服务：服务名 ai-lead-radar，启动命令 node <克隆目录>/src/mcp/server.mjs。",
        "3. 接好后调用 radar_get_status，告诉我作品、评论、线索各有多少条。",
      ].join("\n")
    : "";
  res.json({ serverPath, nodePath, repo, json, jsonFullPath, toml, claudeCmd, prompt, deployPrompt });
});

/* ---------------- 双向智能体一键接入（WorkBuddy / Codex / Antigravity / Trae / Claude / Cursor + 本机免密钥大脑） ---------------- */

app.get("/api/agents/overview", async (req, res) => {
  const settings = getSettings();
  const force = req.query?.force === "1";
  const slash = (p) => p.replace(/\\/g, "/");
  const serverPath = slash(path.join(root, "src", "mcp", "server.mjs"));
  const nodePath = slash(process.execPath);
  const clients = detectMcpClients({ rootDir: root });
  const brains = await detectLocalBrains(settings, { force });
  const unifiedPrompt = buildUnifiedMcpPrompt({ rootDir: root, serverPath, nodePath });
  res.json({ ok: true, clients, brains, unifiedPrompt, serverPath, nodePath });
});

app.post("/api/agents/mcp/connect", (req, res) => {
  const clientId = String(req.body?.clientId || "").trim();
  const useFullNodePath = Boolean(req.body?.useFullNodePath);
  if (!clientId) return res.status(400).json({ error: "请指定要接入的智能体客户端。" });
  try {
    const result = installMcpClient(clientId, { rootDir: root, useFullNodePath });
    res.json({ ...result, clients: detectMcpClients({ rootDir: root }) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/agents/login/start", (req, res) => {
  const provider = String(req.body?.provider || "").trim();
  if (!provider) return res.status(400).json({ error: "请指定要登录的 AI 账号。" });
  try {
    res.json(startAccountLogin(provider));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/agents/login/status", async (req, res) => {
  const provider = String(req.query?.provider || "").trim();
  const verify = req.query?.verify === "1";
  if (!provider) return res.status(400).json({ error: "请指定要查询的 AI 账号。" });
  try {
    const data = verify ? await verifyAccountLogin(provider) : getAccountLoginStatus(provider);
    res.json(data);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/agents/login/cancel", (req, res) => {
  const provider = String(req.body?.provider || "").trim();
  if (!provider) return res.status(400).json({ error: "请指定要取消的 AI 账号。" });
  res.json(cancelAccountLogin(provider));
});

app.post("/api/settings", (req, res) => {
  const body = req.body || {};
  const curSettings = getSettings();
  const patch = {};
  for (const key of [
    "industry",
    "business",
    "aiMode",
    "apiBase",
    "apiKey",
    "apiModel",
    "cliModel",
    "ollamaModel",
    "webhookUrl",
    "webhookType",
    "feishuAppId",
    "feishuAppSecret",
    "feishuBitableAppToken",
    "feishuBitableTableId",
    "xhsMcpUrl",
    "xhsMcpExe",
    "tikhubApiKey",
    "tikhubApiBase",
  ]) {
    if (typeof body[key] !== "string") continue;
    const val = body[key].trim();
    // 脱敏占位串不覆盖服务端原密钥
    if (SECRET_FIELDS.includes(key) && isMaskedSecret(val)) continue;
    patch[key] = val;
  }
  if (patch.xhsMcpExe && !isValidXhsExePath(patch.xhsMcpExe)) {
    return res.status(400).json({ error: "小红书工具路径文件名必须包含 xiaohongshu-mcp。" });
  }
  for (const urlKey of ["apiBase", "webhookUrl", "xhsMcpUrl", "tikhubApiBase"]) {
    if (patch[urlKey] && !/^https?:\/\/\S+/i.test(patch[urlKey])) {
      return res.status(400).json({ error: `${urlKey} 必须以 http:// 或 https:// 开头。` });
    }
  }
  if (patch.webhookType && !["auto", "feishu", "wecom", "dingtalk"].includes(patch.webhookType)) {
    return res.status(400).json({ error: "群机器人类型不对。" });
  }
  if (body.aiMode && !["auto", "codebuddy", "qwen", "kimi", "antigravity", "claude", "codex", "ollama", "api", "rules"].includes(body.aiMode)) {
    return res.status(400).json({ error: "AI 模式不对。" });
  }
  const DEFAULT_SEND_NUMS = { dailyLimit: 20, delayMin: 30, delayMax: 90 };
  for (const key of ["dailyLimit", "delayMin", "delayMax", "commentLimit", "tikhubConcurrency"]) {
    if (body[key] !== undefined) {
      if ((body[key] === "" || body[key] === null || body[key] === 0) && key in DEFAULT_SEND_NUMS) {
        patch[key] = DEFAULT_SEND_NUMS[key];
        continue;
      }
      const value = Number(body[key]);
      if (!Number.isFinite(value) || value < 0) return res.status(400).json({ error: `${key} 不是有效数字。` });
      patch[key] = Math.round(value);
    }
  }
  const RANGES = {
    dailyLimit: [1, 50, "每天最多"],
    delayMin: [20, 300, "最短等待"],
    delayMax: [20, 600, "最长等待"],
    commentLimit: [5, 500, "每篇评论数"],
    tikhubConcurrency: [1, 10, "评论采集并发"],
  };
  for (const [key, [lo, hi, name]] of Object.entries(RANGES)) {
    if (patch[key] !== undefined && (patch[key] < lo || patch[key] > hi)) {
      return res.status(400).json({ error: `${name}要填 ${lo}–${hi}。` });
    }
  }
  if (patch.delayMax !== undefined || patch.delayMin !== undefined) {
    const dMin = patch.delayMin ?? (Number(curSettings.delayMin) || 30);
    const dMax = patch.delayMax ?? (Number(curSettings.delayMax) || 90);
    if (dMax < dMin) return res.status(400).json({ error: "最长等待不能小于最短等待。" });
  }
  if (body.defaultSearchAdapter !== undefined) {
    if (!["auto", "tikhub", "local", "tikhub-douyin", "douyin-dy", "xhs-mcp"].includes(body.defaultSearchAdapter)) {
      return res.status(400).json({ error: "默认搜索来源不对。" });
    }
    patch.defaultSearchAdapter = body.defaultSearchAdapter;
  }
  if (body.searchSources !== undefined) {
    const src = body.searchSources;
    const okVal = (v) => ["tikhub", "local", "off"].includes(v);
    if (!src || typeof src !== "object" || !okVal(src.douyin) || !okVal(src.xhs)) {
      return res.status(400).json({ error: "数据源设置不对。" });
    }
    if (src.douyin === "off" && src.xhs === "off") return res.status(400).json({ error: "抖音和小红书至少要搜一个。" });
    patch.searchSources = { douyin: src.douyin, xhs: src.xhs };
  }
  if (body.collectFilters && typeof body.collectFilters === "object") {
    patch.collectFilters = {
      work: normalizeWorkFilters(body.collectFilters.work || {}),
      comment: normalizeCommentFilters(body.collectFilters.comment || {}),
    };
  }
  if (body.searchProfiles !== undefined) {
    if (!Array.isArray(body.searchProfiles)) return res.status(400).json({ error: "搜索词库格式不对。" });
    patch.searchProfiles = normalizeProfiles(body.searchProfiles);
  }
  if (body.businessFields !== undefined) {
    const src = body.businessFields;
    if (src === null) {
      patch.businessFields = null;
    } else if (typeof src !== "object" || Array.isArray(src)) {
      return res.status(400).json({ error: "业务情况分栏格式不对。" });
    } else {
      const out = {};
      for (const key of BUSINESS_FIELD_KEYS) {
        const v = String(src[key] ?? "").trim();
        if (v.length > 300) return res.status(400).json({ error: "业务情况每一栏最多 300 个字。" });
        out[key] = v;
      }
      patch.businessFields = out;
    }
  }
  if (body.reasoningEffort !== undefined) {
    const val = String(body.reasoningEffort || "").trim().toLowerCase();
    if (!["auto", "none", "low", "medium", "high"].includes(val)) {
      return res.status(400).json({ error: "思考强度不对。" });
    }
    patch.reasoningEffort = val;
  }
  if (body.scoreModels !== undefined) {
    if (!Array.isArray(body.scoreModels)) return res.status(400).json({ error: "打分模型要传一个列表。" });
    const list = [...new Set(body.scoreModels.map((m) => String(m || "").trim()).filter(Boolean))];
    if (list.length > 3) return res.status(400).json({ error: "打分模型最多选 3 个。" });
    if (list.some((m) => m.length > 120)) return res.status(400).json({ error: "模型名太长。" });
    patch.scoreModels = list;
  }
  if (typeof body.dryRun === "boolean") patch.dryRun = body.dryRun;
  if (typeof body.autoNotifyOnMonitor === "boolean") patch.autoNotifyOnMonitor = body.autoNotifyOnMonitor;
  const saved = setSettings(patch);
  // 若调高了单号每日上限，立刻唤醒因满额等待的发送队列
  if (patch.dailyLimit !== undefined && Number(saved.dailyLimit) > Number(curSettings.dailyLimit || 20)) {
    sendEngine.retryWaiting();
  }
  res.json({ settings: publicSettings(saved), providers: detectProviders(saved) });
});

// 搜索词库：新建一项业务时带出默认三组词（地区从内置地名表、行业从出厂近义词），只回给前端，用户确认后随设置一起存
app.post("/api/search-profiles/draft", (req, res) => {
  const city = String(req.body?.city || "").trim().slice(0, 20);
  const industry = String(req.body?.industry || "").trim().slice(0, 20);
  if (!city || !industry) return res.status(400).json({ error: "城市和行业都要填。" });
  const known = placesFor(city).length > 1;
  // 别的业务里有同行业的，把它的行业词、排除词复制过来
  const same = profilesFromSettings(getSettings()).find((p) => p.industry === industry);
  const draft = profileDraft(city, industry);
  if (same) Object.assign(draft, { words: [...same.words], exclude: [...same.exclude] });
  res.json({ profile: draft, knownCity: known, copiedFrom: same ? `${same.city}·${same.industry}` : "" });
});

// 补词建议：行业词优先用 TikHub 抖音下拉词（真实用户搜过的词），没配 TikHub 就问 AI；地区词问 AI 补本地叫法。只给建议，不改词库
app.post("/api/search-profiles/suggest", async (req, res) => {
  const kind = req.body?.kind === "region" ? "region" : "words";
  const city = String(req.body?.city || "").trim().slice(0, 20);
  const industry = String(req.body?.industry || "").trim().slice(0, 20);
  const have = new Set((Array.isArray(req.body?.existing) ? req.body.existing : []).map((w) => String(w).trim()));
  if (!city || !industry) return res.status(400).json({ error: "城市和行业都要填。" });
  const clean = (arr) => [...new Set(arr.map((w) => String(w || "").trim()).filter((w) => w.length >= 2 && w.length <= 12 && !have.has(w)))].slice(0, 12);
  const settings = getSettings();
  try {
    if (kind === "words" && String(settings.tikhubApiKey || process.env.TIKHUB_API_KEY || "").trim()) {
      const tk = getAdapter("tikhub-douyin");
      const data = await tk.request("/api/v1/douyin/search/fetch_search_suggest", { method: "POST", body: { keyword: city + industry }, timeout: 20_000 });
      const list = (data?.sug_list || []).map((x) => String(x?.content || "").replace(city, "").trim());
      const words = clean(list);
      if (words.length) return res.json({ words, source: "抖音下拉词" });
    }
    const prompt =
      kind === "region"
        ? `列出「${city}」本地人常用、但不是正式区县名的地名叫法（片区、新区、商圈、乡镇），比如杭州的「滨江」「未来科技城」。只输出 JSON，格式 {"words":["词1","词2"]}，最多 10 个，每个 2 到 6 个字，不要解释。已经有的不要重复：${[...have].join("、")}`
        : `列出做「${industry}」生意时，客户在抖音标题、话题里常用的近义词和细分说法，比如全屋定制的「定制衣柜」「整装设计」「局部改造」。只输出 JSON，格式 {"words":["词1","词2"]}，最多 10 个，每个 2 到 6 个字，不要解释。已经有的不要重复：${[...have].join("、")}`;
    const result = await runChat({ settings, prompt, cwd: root, systemText: "你只输出 JSON，不要输出解释或 Markdown 代码块。" });
    const json = extractJson(result.text);
    res.json({ words: clean(Array.isArray(json?.words) ? json.words : []), source: "AI" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const CHAT_SYSTEM_PROMPT = `你是「AI 获客雷达」工作台里的操作助手。用户会用大白话指挥你操作工作台，你要听懂他的意图，并输出一个 JSON，让前端照着执行动作。

只能输出下面这一种 JSON，不要输出任何解释、前后缀或 Markdown 代码块围栏：
{"reply":"用一句话告诉用户你要做什么","actions":[{"type":"动作类型","keyword":"关键词"}]}

可用的动作类型（type）和参数：
- collect：一步快扫。按关键词搜作品、采评论、AI 挑客户。参数 keyword（必填）、commentLimit（可选，5–500，默认 30）。
- search_works：只搜作品入库，不采评论。参数 keyword（必填）。
- collect 和 search_works 都可以带筛选参数（可选，用户提到才带，没提到就不带，沿用工作台当前筛选）：
  publishDays（只要近 N 天发布的作品，0 不限）、sortType（"0" 综合 / "1" 最多点赞 / "2" 最新发布）、contentType（"0" 不限 / "1" 视频 / "2" 图文）、minComments（作品评论至少多少条）、
  sinceDays（只要近 N 天的评论，0 不限）、locations（评论归属地，如 "安徽"）、includeWords（评论必须含的词，逗号分隔）、excludeWords（要排除的词，逗号分隔）。
  例：用户说"搜杭州全屋定制最近一周的视频，只要浙江的评论" → {"type":"collect","keyword":"杭州全屋定制","publishDays":7,"contentType":"1","locations":"浙江"}
- analyze_latest：对最新一批数据让 AI 挑客户。无参数。
- nav：跳转到某个页面。参数 tab，取值 home/works/comments/leads/monitor/viral/settings。
- prepare_send：涉及给客户发私信或关注时用它。无参数，前端只会带用户去客户库，绝不自动发送。

硬规则：
1. 搜作品、采评论、挑客户这类「读取数据」的动作可以直接给动作；私信、关注、对外推送一律用 prepare_send，绝不自动发送。
2. 用户只是问问题、要建议、要看数据时，actions 用空数组 []，把答案写进 reply。
3. 用户话里带了明确关键词（比如"杭州全屋定制"）且要"扫/搜/采/获客/跑一下"时，才给 collect 或 search_works；没有关键词就 nav 到对应页面让用户填。
4. reply 用中文大白话，一句话，不要长篇。`;

app.post("/api/chat", async (req, res) => {
  const message = String(req.body?.message || "").trim();
  if (!message) return res.status(400).json({ error: "消息不能为空。" });
  try {
    const settings = getSettings();
    const overrideModel = String(req.body?.model || "").trim();
    const overrideEffort = String(req.body?.reasoningEffort || "").trim().toLowerCase();
    if (["auto", "none", "low", "medium", "high"].includes(overrideEffort)) {
      settings.reasoningEffort = overrideEffort;
    }
    if (overrideModel) {
      const isMagpieModel = /^(trae-cn|codearts|workbuddy|codex|group)\//.test(overrideModel);
      if (isMagpieModel || !String(settings.apiBase || "").trim()) settings.apiBase = `${MAGPIE_BASE}/v1`;
      settings.apiModel = overrideModel;
      settings.aiMode = "api";
    }
    const counts = getLeadCounts();
    const stats = getDbStats();
    const qState = sendEngine.getState();
    const snapshot = {
      settings: {
        industry: settings.industry,
        business: settings.business,
        aiMode: settings.aiMode,
        collectFilters: settings.collectFilters,
      },
      counts: {
        works: stats.works || 0,
        comments: stats.comments || 0,
        ...counts,
        sentToday: sendsToday(),
      },
      queue: qState.queue.length,
      queuePaused: qState.paused,
    };
    const prompt = `${CHAT_SYSTEM_PROMPT}\n\n【当前工作台状态】\n${JSON.stringify(snapshot)}\n\n【用户说的话】\n${message}`;
    const result = await runChat({ settings, prompt, cwd: root });
    const parsed = parseChatActions(result.text);
    res.json({ ok: true, provider: result.provider, reply: parsed.reply, actions: parsed.actions, snapshot });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const BUSINESS_FIELD_KEYS = ["product", "people", "area", "edge", "deny", "price"];

// 业务情况「帮我拆成几栏」：把一段现成的介绍拆进分栏，只读不存，用户在前端确认后才保存
app.post("/api/business/split", async (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ error: "先贴一段业务介绍。" });
  if (text.length > 2000) return res.status(400).json({ error: "介绍太长了，2000 字以内。" });
  const industry = String(req.body?.industry || getSettings().industry || "").trim();
  const prompt = `把下面这段业务介绍拆成 JSON，只输出 JSON，不要解释。字段：
product：卖什么（产品或服务）
people：卖给谁（目标人群）
area：在哪做（服务地区）
edge：优势卖点
deny：不承诺、不能说的话（原文没提就留空，不要编）
price：价格或门槛（原文没提就留空）
每个字段一句短话，照原文意思写，原文没有的留空字符串，不要编造。
行业：${industry || "未填写"}
介绍：${text}`;
  try {
    const settings = getSettings();
    const result = await runChat({ settings, prompt, cwd: root, systemText: "你只输出 JSON，不要输出解释或 Markdown 代码块。" });
    const json = extractJson(result.text);
    const fields = {};
    for (const key of BUSINESS_FIELD_KEYS) fields[key] = String(json?.[key] ?? "").trim().slice(0, 300);
    if (!BUSINESS_FIELD_KEYS.some((k) => fields[k])) throw new Error("AI 没拆出内容，换个说法再试，或直接在下面填。");
    res.json({ ok: true, fields, provider: result.provider });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const CHAT_STREAM_SYSTEM = `你是「AI 获客雷达」工作台里的操作助手。用户用大白话指挥你，你听懂意图后：
1. 先用中文大白话回一到三句话，告诉用户你要做什么或直接回答问题。不要用 Markdown 标题，可以用短列表。
2. 如果要操作工作台，在回复最后单独起一行写 ${ACTION_MARK}，后面紧跟一个 JSON 数组，列出要执行的动作；不操作就不写这一行。

做事边界（最要紧）：
- 用户点名做到哪一步，就只做那一步，做完停下，由用户决定下一步。
- 「搜 / 采 / 找 / 扫 N 篇视频（作品、笔记）」只是搜作品，用 search_works，不采评论、不挑客户。
- 只有用户明确说要「一条龙 / 全流程 / 一步到底 / 搜完接着挑客户 / 采评论并挑客户」，才用 collect。
- 拿不准用户要做到哪一步时，选步骤最少的动作，并在回复里问一句要不要接着做下一步。
- 用户没提的参数不要自己加，沿用工作台当前设置。
- keyword 照抄用户这句话里的关键词，不要换成工作台状态里的行业或之前对话里的词。

可用动作（type 和参数）：
- search_works：只搜作品入库。参数 keyword（必填）、workLimit（搜几篇，默认按工作台设置，最多 150）、only（用户明确说「只搜这个词 / 不要扩展」才写 true）。
  工作台会按「搜索词库」自动把用户说的词排第一、再接这项业务的近义词挨个搜并去重，你不要自己把近义词拆成多个动作，一个 keyword 就够。
- collect：一步到底，搜作品 → 采评论 → AI 挑客户（前端会先让用户点确认才开跑）。参数 keyword（必填）、workLimit（搜几篇，默认 10，最多 150）、commentLimit（每篇采几条，默认 30，5–500）。
- collect_comments：给作品库里还没采过评论的作品采评论。参数 commentLimit。
- score：让 AI 把评论池里还没判过的评论挑一遍客户。无参数。
- 上面 collect / search_works 可带筛选（用户提到才带）：publishDays（近 N 天发布，0 不限）、sortType（"0" 综合 / "1" 最多点赞 / "2" 最新）、contentType（"0" 不限 / "1" 视频 / "2" 图文）、minComments（作品至少多少评论）、sinceDays（近 N 天的评论）、locations（评论归属地，如 "安徽"）、includeWords、excludeWords（逗号分隔）。
- set_filters：只改筛选不开跑，参数同上。
- set_sources：改数据源。参数 douyin、xhs，取值 "tikhub" / "local" / "off"。
- nav：切页面。参数 tab：home / works / comments / leads / dm / monitor / viral / settings。
- export_leads：导出客户表格。
- theme：切换明暗。参数 mode："dark" / "light"。
- prepare_send：用户要发私信、关注、回复评论时用。只带用户去客户库，绝不自动发送。
- import_csv：用户附了评论表格（见【附件】），要导入、要挑客户时用。参数 file（附件名）、score（导入后接着挑客户就写 true）。

硬规则：
- 发私信、关注、评论一律用 prepare_send，绝不自动对外发送。
- 用户只是问问题、看数据时不要写动作行，答案直接写在回复里（可以用下面的工作台状态回答）。
- 用户话里没有明确关键词却要搜，先用 nav 带去作品采集页，并在回复里请他说关键词。
- 动作行示例（用户说「把杭州全屋定制采一下近一周的 10 篇视频」）：
${ACTION_MARK}
[{"type":"search_works","keyword":"杭州全屋定制","workLimit":10,"publishDays":7,"contentType":"1"}]`;

function chatSnapshot() {
  const settings = getSettings();
  const counts = getLeadCounts();
  const stats = getDbStats();
  const qState = sendEngine.getState();
  return {
    settings: { industry: settings.industry, business: settings.business, aiMode: settings.aiMode, collectFilters: settings.collectFilters, searchSources: settings.searchSources },
    counts: {
      works: stats.works || 0,
      comments: stats.comments || 0,
      ...counts,
      sentToday: sendsToday(),
    },
    queue: qState.queue.length,
    queuePaused: qState.paused,
  };
}

// 流式对话（SSE）：event 依次是 provider / delta（多次）/ done，出错发 error
app.post("/api/chat/stream", async (req, res) => {
  const message = String(req.body?.message || "").trim().slice(0, 4000);
  if (!message) return res.status(400).json({ error: "消息不能为空。" });
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
  const chatOnly = req.body?.mode === "chat";
  // 附件：文字和表格只带前一段给 AI 看，图片走多段内容；整份表格留在前端，导入时再发
  const atts = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 6) : [];
  const attText = [];
  const images = [];
  for (const a of atts) {
    const name = String(a?.name || "附件").slice(0, 80);
    if (a?.kind === "image") {
      const url = String(a?.dataUrl || "");
      if (/^data:image\/(png|jpe?g|webp|gif);base64,/.test(url) && url.length < 3_000_000 && images.length < 3) images.push(url);
      continue;
    }
    if (a?.kind === "csv" || a?.kind === "text") {
      const head = String(a?.text || "").slice(0, 6000);
      const rows = Number(a?.rows) || 0;
      attText.push(`【附件：${name}${a.kind === "csv" ? `，评论表格，共 ${rows} 行` : ""}】\n${head}`);
    }
  }
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const send = (event, data) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // 用户点「停止」或关页面：连接一断就中止上游请求
  const ctrl = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) ctrl.abort();
  });
  try {
    const settings = getSettings();
    const overrideModel = String(req.body?.model || "").trim();
    const overrideEffort = String(req.body?.reasoningEffort || "").trim().toLowerCase();
    if (["auto", "none", "low", "medium", "high"].includes(overrideEffort)) {
      settings.reasoningEffort = overrideEffort;
    }
    if (overrideModel) {
      const isMagpieModel = /^(trae-cn|codearts|workbuddy|codex|group)\//.test(overrideModel);
      Object.assign(settings, {
        ...(isMagpieModel || !String(settings.apiBase || "").trim() ? { apiBase: `${MAGPIE_BASE}/v1` } : {}),
        apiModel: overrideModel,
        aiMode: "api",
      });
    }
    const past = history
      .map((h) => `${h?.role === "user" ? "用户" : "助手"}：${String(h?.text || "").slice(0, 500)}`)
      .join("\n");
    const prompt = [
      `【当前工作台状态】\n${JSON.stringify(chatSnapshot())}`,
      past ? `【之前的对话】\n${past}` : "",
      chatOnly ? "【本轮只聊天】用户选了只聊天档位，不要写动作行。" : "",
      ...attText,
      images.length ? `【用户附了 ${images.length} 张图片，见下方】` : "",
      `【用户说的话】\n${message}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    const result = await runChatTurn({
      settings,
      system: CHAT_STREAM_SYSTEM,
      prompt,
      cwd: root,
      signal: ctrl.signal,
      images,
      onProvider: (p) => send("provider", { provider: p }),
      onText: (t) => send("delta", { text: t }),
    });
    send("done", {
      provider: result.provider,
      reply: result.reply,
      actions: chatOnly ? [] : result.actions,
      stopped: Boolean(result.stopped),
      note: result.error || result.note || "",
    });
  } catch (error) {
    send("error", { message: humanizeError(error, { context: "server" }) });
  } finally {
    res.end();
  }
});

function parseChatActions(text) {
  const raw = String(text || "").trim();
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const json = JSON.parse(match[0]);
      const actions = Array.isArray(json.actions) ? json.actions.filter((a) => a && typeof a.type === "string") : [];
      return { reply: String(json.reply || "").trim() || "我这就去办。", actions };
    } catch {
      /* 落到下面的兜底 */
    }
  }
  return { reply: raw || "（AI 没返回内容）", actions: [] };
}

app.use((req, res, next) => {
  if (req.method === "GET" && !req.path.startsWith("/api")) {
    return res.sendFile(path.join(root, "public", "index.html"));
  }
  // 统一把接口返回里的英文底层报错转成中文，避免前端弹出英文系统异常
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === "object" && !Array.isArray(body)) {
      if (typeof body.error === "string" && body.error.trim()) {
        body = { ...body, error: humanizeError(body.error, { context: "server" }) };
      }
      if (body.ok === false && typeof body.message === "string" && body.message.trim()) {
        body = { ...body, message: humanizeError(body.message, { context: "server" }) };
      }
    }
    return origJson(body);
  };
  next();
});

// 统一兜底非法 JSON 请求体或路由未捕获异常，始终返回结构化 JSON
app.use((err, req, res, _next) => {
  if (res.headersSent) return;
  const status = err?.status || err?.statusCode || (err?.type === "entity.parse.failed" ? 400 : 500);
  const message =
    err?.type === "entity.parse.failed"
      ? "请求体 JSON 格式有误。"
      : humanizeError(err, { context: "server", fallback: "服务内部错误" });
  if (req.path.startsWith("/api")) {
    return res.status(status).json({ error: message });
  }
  res.status(status).send(message);
});

const httpServer = app.listen(PORT, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${PORT}`;
  setMeta("lastStartAt", new Date().toISOString());
  monitorScheduler.start(60_000);
  appendServerLog("INFO", `AI 获客面板已启动（PID ${process.pid}）：${url}`);
  console.log(`AI 获客面板已启动：${url}`);
});

httpServer.on("error", (err) => {
  const msg =
    err?.code === "EADDRINUSE"
      ? `端口 ${PORT} 已被其他程序占用，工作台启动失败。`
      : `工作台监听失败：${humanizeError(err, { context: "server" })}`;
  appendServerLog("ERROR", `${msg} (${err?.message || ""})`);
  console.error(msg);
  process.exit(1);
});
