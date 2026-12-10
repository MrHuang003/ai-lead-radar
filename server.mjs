import express from "express";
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
  runDy,
  dyStatus,
  startLogin,
  searchVideos,
  listComments,
  secUidFromUrl,
  openWork,
  listChats,
  followUser,
  openProfile,
  sendChat,
} from "./lib/dy.mjs";
import { runAi, detectProviders, buildPrompt } from "./lib/ai.mjs";
import { createHealthRouter } from "./src/routes/health.mjs";
import { createAdaptersRouter } from "./src/routes/adapters.mjs";
import { createWorksCommentsRouter } from "./src/routes/works-comments.mjs";
import { createPipelineRouter } from "./src/routes/pipeline.mjs";
import { initDefaultAdapters, listAdapters } from "./src/adapters/registry.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4173);

initDefaultAdapters();
app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.join(root, "public")));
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

const jobs = new Map();
const sendQueue = [];
const queueHistory = [];
let queueRunning = false;
let lastSendAt = 0;
let statusCache = { at: 0, value: null };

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

function collect({ keyword, videoCount, commentLimit }) {
  const job = newJob("collect");
  (async () => {
    try {
      log(job, `搜索「${keyword}」，取 ${videoCount} 条视频`, 5);
      const videos = await searchVideos(keyword, videoCount);
      if (!videos.length) throw new Error("搜索没有返回视频。可能是没登录、被验证码挡住，或关键词太窄。");
      log(job, `搜到 ${videos.length} 条视频，开始逐条读评论`, 15);

      for (let i = 0; i < videos.length; i++) {
        const video = videos[i];
        log(job, `读第 ${i + 1}/${videos.length} 条：${video.title.slice(0, 30) || video.id}`, 15 + (i / videos.length) * 70);
        try {
          await openWork(video.id);
          video.comments = await listComments(video.id, commentLimit);
          log(job, `第 ${i + 1} 条读到 ${video.comments.length} 条评论`);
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function archiveQueueItem(item) {
  queueHistory.unshift(item);
  if (queueHistory.length > 50) queueHistory.pop();
}

async function processQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (sendQueue.length) {
      const item = sendQueue[0];
      if (item.status !== "queued") {
        sendQueue.shift();
        continue;
      }
      item.status = "running";
      const lead = getLead(item.leadId);
      if (!lead) {
        item.status = "error";
        item.error = "客户记录不存在";
        sendQueue.shift();
        continue;
      }
      const settings = getSettings();
      try {
        if (!item.dryRun) {
          const sent = sendsToday();
          if (sent >= settings.dailyLimit) throw new Error(`今天已经发了 ${sent} 条，到上限 ${settings.dailyLimit} 条了。`);
          if (lastSendAt) {
            const min = Math.max(1, Number(settings.delayMin) || 30);
            const max = Math.max(min, Number(settings.delayMax) || 90);
            const wait = Math.round((min + Math.random() * (max - min)) * 1000);
            item.phase = `拟人化等待 ${Math.round(wait / 1000)} 秒`;
            await sleep(wait);
          }
          item.phase = "关注对方";
          if (!lead.secUid) throw new Error("这条客户记录没有用户 ID，没法关注和私信。");
          try {
            await openProfile(lead.secUid);
            await followUser(lead.secUid);
            updateLead(lead.id, { followStatus: "followed" });
          } catch (error) {
            updateLead(lead.id, { followStatus: `failed: ${error.message}` });
            throw new Error(`关注失败：${error.message}`);
          }
          item.phase = "找会话";
          const chats = await listChats();
          const chat =
            chats.find((c) => c.name && lead.nickname && c.name === lead.nickname) ||
            chats.find((c) => c.name && lead.nickname && c.name.includes(lead.nickname)) ||
            null;
          if (!chat) {
            const error = new Error(
              `对方还没和你建立私信会话。已在浏览器打开他的主页，请手动点一下「私信」，再回来重试。`,
            );
            error.code = "NEED_CHAT";
            throw error;
          }
          item.phase = "发私信";
          await sendChat(chat.id, lead.draft, item.requestId);
          lastSendAt = Date.now();
          addSend({
            id: `send_${Date.now()}`,
            leadId: lead.id,
            nickname: lead.nickname,
            at: new Date().toISOString(),
            mode: "real",
            text: lead.draft,
            result: "sent",
          });
          updateLead(lead.id, { sendStatus: "sent", sentAt: new Date().toISOString(), status: "contacted" });
          item.status = "done";
          item.phase = "已发送";
        } else {
          item.phase = "演练";
          const plan = [
            `1. 打开 ${lead.profileUrl || "对方主页"}`,
            `2. 关注对方`,
            `3. 找到和「${lead.nickname}」的私信会话（没有就先手动点一次私信）`,
            `4. 发送：${lead.draft}`,
          ];
          addSend({
            id: `send_${Date.now()}`,
            leadId: lead.id,
            nickname: lead.nickname,
            at: new Date().toISOString(),
            mode: "dry",
            text: lead.draft,
            result: "planned",
          });
          updateLead(lead.id, { sendStatus: "dry-run" });
          item.status = "done";
          item.phase = "演练完成，没有真的发";
          item.plan = plan;
        }
      } catch (error) {
        item.status = "error";
        item.error = error.message;
        item.code = error.code || null;
        updateLead(lead.id, { sendStatus: `error: ${error.message}` });
      } finally {
        sendQueue.shift();
        archiveQueueItem(item);
      }
    }
  } finally {
    queueRunning = false;
  }
}

app.get("/api/state", async (_req, res) => {
  const settings = getSettings();
  const now = Date.now();
  if (!statusCache.value || now - statusCache.at > 20_000) {
    statusCache = { at: now, value: await dyStatus() };
  }
  const leads = listLeads();
  res.json({
    settings,
    batches: listBatches(),
    counts: {
      leads: leads.length,
      new: leads.filter((l) => l.status === "new").length,
      contacted: leads.filter((l) => l.status === "contacted").length,
      ignored: leads.filter((l) => l.status === "ignored").length,
      sentToday: sendsToday(),
    },
    providers: detectProviders(settings),
    dy: statusCache.value,
    queue: sendQueue,
  });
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
  });
  res.json({ job });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "任务不存在或已过期" });
  res.json({ job });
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
  let leads = listLeads();
  const status = String(req.query.status || "");
  if (status) leads = leads.filter((l) => l.status === status);
  const q = String(req.query.q || "").trim();
  if (q) {
    leads = leads.filter(
      (l) => l.nickname.includes(q) || l.comment.includes(q) || l.draft.includes(q) || l.keyword.includes(q),
    );
  }
  res.json({ leads });
});

app.patch("/api/leads/:id", (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).json({ error: "客户不存在" });
  const patch = {};
  if (typeof req.body?.draft === "string") patch.draft = req.body.draft.slice(0, 500);
  if (["new", "contacted", "ignored"].includes(req.body?.status)) patch.status = req.body.status;
  res.json({ lead: updateLead(lead.id, patch) });
});

app.post("/api/leads/:id/confirm", (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).json({ error: "客户不存在" });
  if (!lead.draft.trim()) return res.status(400).json({ error: "私信草稿是空的。" });
  const settings = getSettings();
  const dryRun = req.body?.dryRun === undefined ? settings.dryRun : Boolean(req.body.dryRun);
  if (!dryRun && sendsToday() >= settings.dailyLimit) {
    return res.status(429).json({ error: `今天已经发满 ${settings.dailyLimit} 条了。` });
  }
  const item = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    leadId: lead.id,
    nickname: lead.nickname,
    dryRun,
    requestId: crypto.randomUUID(),
    status: "queued",
    phase: "排队",
    enqueuedAt: new Date().toISOString(),
    error: null,
  };
  sendQueue.push(item);
  processQueue();
  res.json({ queued: true, item });
});

app.get("/api/queue", (_req, res) => {
  res.json({ queue: sendQueue, recent: queueHistory, running: queueRunning, lastSendAt });
});

app.post("/api/leads/:id/open-profile", async (req, res) => {
  const lead = getLead(req.params.id);
  if (!lead) return res.status(404).json({ error: "客户不存在" });
  const target = lead.secUid || lead.profileUrl;
  if (!target) return res.status(400).json({ error: "这条记录没有主页信息。" });
  try {
    await openProfile(target);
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

app.get("/api/dy/status", async (_req, res) => {
  statusCache = { at: Date.now(), value: await dyStatus() };
  res.json(statusCache.value);
});

app.post("/api/dy/login", async (_req, res) => {
  try {
    await runDy(["browser", "stop"], { timeout: 30_000 });
  } catch {
    /* 没开就不用停 */
  }
  startLogin();
  res.json({ ok: true, message: "已打开独立的 Chrome 窗口，请用抖音小号扫码。" });
});

app.get("/api/settings", (_req, res) => {
  res.json({ settings: getSettings(), providers: detectProviders(getSettings()) });
});

app.post("/api/settings", (req, res) => {
  const body = req.body || {};
  const patch = {};
  for (const key of ["industry", "business", "aiMode", "apiBase", "apiKey", "apiModel"]) {
    if (typeof body[key] === "string") patch[key] = body[key].trim();
  }
  if (body.aiMode && !["auto", "claude", "codex", "api", "rules"].includes(body.aiMode)) {
    return res.status(400).json({ error: "AI 模式不对。" });
  }
  for (const key of ["dailyLimit", "delayMin", "delayMax", "commentLimit"]) {
    if (body[key] !== undefined) {
      const value = Number(body[key]);
      if (!Number.isFinite(value) || value < 0) return res.status(400).json({ error: `${key} 不是有效数字。` });
      patch[key] = Math.round(value);
    }
  }
  if (patch.delayMax !== undefined && patch.delayMin !== undefined && patch.delayMax < patch.delayMin) {
    return res.status(400).json({ error: "最长等待不能小于最短等待。" });
  }
  if (typeof body.dryRun === "boolean") patch.dryRun = body.dryRun;
  res.json({ settings: setSettings(patch), providers: detectProviders(getSettings()) });
});

app.use((req, res, next) => {
  if (req.method === "GET" && !req.path.startsWith("/api")) {
    return res.sendFile(path.join(root, "public", "index.html"));
  }
  next();
});

app.listen(PORT, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${PORT}`;
  setMeta("lastStartAt", new Date().toISOString());
  console.log(`AI 获客面板已启动：${url}`);
});
