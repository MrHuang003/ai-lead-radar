import test from "node:test";
import assert from "node:assert/strict";

process.env.RADAR_DB_PATH = ":memory:";

import { getDb, closeDb, upsertWorks, upsertComments, addLeads, getLead, updateLead, getLeadCounts, addSend, sendsToday, lastRealSend, getLeadReplyTarget } from "../src/db/index.mjs";
import { SendQueueEngine, buildSendReportCsv } from "../src/engine/send-queue.mjs";
import { CsvImportAdapter } from "../src/adapters/csv-import.mjs";
import { isMonitorDue, isValidCronExpr } from "../src/engine/monitor-scheduler.mjs";
import { isValidXhsExePath } from "../lib/qr-login.mjs";
import { runCliSafe } from "../lib/exec-safe.mjs";
import { extractJson } from "../lib/ai.mjs";

function resetMemoryDb() {
  closeDb();
  return getDb(":memory:");
}

test("SQLite upsertWorks updates work_url with xsec_token and preserves existing xsec_token", () => {
  resetMemoryDb();
  upsertWorks([
    {
      id: "xhs:note1",
      platform: "xhs",
      platformWorkId: "note1",
      keyword: "贷款",
      title: "旧标题",
      workUrl: "https://www.xiaohongshu.com/explore/note1",
    },
  ]);
  upsertWorks([
    {
      id: "xhs:note1",
      platform: "xhs",
      platformWorkId: "note1",
      keyword: "贷款",
      title: "新标题",
      workUrl: "https://www.xiaohongshu.com/explore/note1?xsec_token=NEW_TOKEN_123",
    },
  ]);
  const w = getDb().prepare("SELECT title, work_url FROM works WHERE id = 'xhs:note1'").get();
  assert.equal(w.title, "新标题");
  assert.match(w.work_url, /xsec_token=NEW_TOKEN_123/);

  // 不带 xsec_token 的后续更新不得覆盖已有的 xsec_token
  upsertWorks([
    {
      id: "xhs:note1",
      platform: "xhs",
      platformWorkId: "note1",
      keyword: "",
      title: "",
      workUrl: "https://www.xiaohongshu.com/explore/note1",
    },
  ]);
  const w2 = getDb().prepare("SELECT title, work_url FROM works WHERE id = 'xhs:note1'").get();
  assert.equal(w2.title, "新标题");
  assert.match(w2.work_url, /xsec_token=NEW_TOKEN_123/);
});

test("SQLite getLeadCounts and no-UID lead deduplication", () => {
  resetMemoryDb();
  const inserted1 = addLeads([
    { platform: "douyin", nickname: "无ID客户", comment: "请问怎么办理？", score: 85, status: "new" },
    { platform: "douyin", nickname: "有ID客户", secUid: "u123", comment: "发我微信", score: 90, status: "review" },
  ]);
  assert.equal(inserted1.length, 2);

  // 重复插入同一无 UID 客户应被去重
  const inserted2 = addLeads([
    { platform: "douyin", nickname: "无ID客户", comment: "请问怎么办理？", score: 85, status: "new" },
  ]);
  assert.equal(inserted2.length, 0);

  const counts = getLeadCounts();
  assert.equal(counts.leads, 2);
  assert.equal(counts.new, 1);
  assert.equal(counts.review, 1);
});

test("SendQueueEngine deduplicates enqueue, respects reply dailyLimit on fallback, keeps breaker item queued, and avoids fuzzy chat match", async () => {
  resetMemoryDb();
  upsertWorks([{ id: "douyin:v1", platform: "douyin", platformWorkId: "v1", title: "测试视频", workUrl: "https://www.douyin.com/video/v1" }]);
  upsertComments([{ id: "douyin:c1", workId: "douyin:v1", platform: "douyin", platformCommentId: "c1", authorName: "小李", content: "怎么办理" }]);
  const [lead] = addLeads([
    {
      id: "lead_1",
      platform: "douyin",
      nickname: "A",
      secUid: "sec_target",
      commentId: "douyin:c1",
      videoId: "v1",
      comment: "怎么办理",
      draft: "你好，这是测试草稿",
      score: 90,
    },
  ]);

  // 1. 禁止短昵称 includes 模糊匹配
  const engine = new SendQueueEngine({
    getSettings: () => ({ dailyLimit: 2, delayMin: 1, delayMax: 1, dryRun: false }),
    sleep: async () => {},
  });
  const chats = [{ id: "secuid:other_person", name: "ABC陌生人" }];
  assert.equal(engine.findChatForLead(chats, lead), null);
  assert.equal(engine.findChatForLead([{ id: "secuid:sec_target", name: "任意改名" }], lead)?.id, "secuid:sec_target");

  // 2. enqueue 幂等防连点重排
  engine.pause("测试暂停");
  const q1 = engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  const q2 = engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  assert.equal(q1.id, q2.id);
  assert.equal(engine.queue.length, 1);

  // 3. 兜底回复评论时遵守单号当日 reply 上限
  addSend({ id: "s1", leadId: "other1", platform: "douyin", accountAlias: "douyin:1", action: "reply", mode: "real", result: "sent", text: "hi" });
  addSend({ id: "s2", leadId: "other2", platform: "douyin", accountAlias: "douyin:1", action: "reply", mode: "real", result: "sent", text: "hi" });
  assert.equal(sendsToday("douyin:1", "reply"), 2);
  await assert.rejects(
    () => engine.fallbackReplyComment({ phase: "" }, lead, { stateDir: "" }, "对方不接私信", { id: "douyin:1", slot: 1 }),
    /评论回复额度已满/,
  );

  // 4. 掉登录熔断时当前未发条目留在队头不丢单
  const accountUpdates = [];
  const breakerEngine = new SendQueueEngine({
    getSettings: () => ({ dailyLimit: 20, delayMin: 1, delayMax: 1, dryRun: false }),
    getLead: () => lead,
    pickAccount: () => ({ account: { id: "douyin:1", platform: "douyin", slot: 1, loginStatus: "ok" }, switchedFrom: null }),
    updateAccount: (id, patch) => accountUpdates.push({ id, patch }),
    updateLead: () => {},
    addSend: () => {},
    lastRealSend: () => null,
    ensureDyBrowser: async () => {},
    openProfile: async () => {
      const err = new Error("抖音号未登录（login_required）");
      err.code = "login_required";
      throw err;
    },
    sleep: async () => {},
  });
  breakerEngine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(breakerEngine.paused, true);
  assert.equal(breakerEngine.queue.length, 1);
  assert.equal(breakerEngine.queue[0].status, "queued");
  assert.equal(breakerEngine.authAlert?.kind, "expired");
  assert.equal(accountUpdates[0]?.patch?.loginStatus, "expired");
});

test("CSV import blocks javascript: XSS URLs and report export neutralizes formula injection", () => {
  resetMemoryDb();
  const adapter = new CsvImportAdapter();
  const parsed = adapter.parseContent({
    csvText: "昵称,评论内容,主页链接,作品链接\n张三,想咨询报价,javascript:alert(1),https://www.douyin.com/video/123",
  });
  assert.equal(parsed.comments.length, 1);
  assert.equal(parsed.comments[0].authorUrl, "");
  assert.equal(parsed.works[0].workUrl, "https://www.douyin.com/video/123");

  addSend({ id: "csv_inj", platform: "douyin", accountAlias: "douyin:1", action: "dm", nickname: "=cmd|'/C calc'!A0", mode: "dry", text: "+1+1", result: "planned" });
  const csv = buildSendReportCsv();
  assert.match(csv, /'=cmd/);
  assert.match(csv, /'\+1\+1/);
});

test("Monitor cron validates and evaluates day-of-week/day-of-month correctly", () => {
  assert.equal(isValidCronExpr("every:30m"), true);
  assert.equal(isValidCronExpr("0 9 * * 1"), true);
  assert.equal(isValidCronExpr("invalid cron"), false);

  // 2026-12-14 是周一 (getDay() === 1)，2026-12-13 是周日 (getDay() === 0)
  const mon9 = new Date(2026, 11, 14, 9, 0, 0);
  const sun9 = new Date(2026, 11, 13, 9, 0, 0);
  assert.equal(isMonitorDue({ enabled: 1, cron_expr: "0 9 * * 1", last_run_at: null }, mon9), true);
  assert.equal(isMonitorDue({ enabled: 1, cron_expr: "0 9 * * 1", last_run_at: null }, sun9), false);
});

test("Security helpers: isValidXhsExePath, extractJson, and runCliSafe without shell", async () => {
  assert.equal(isValidXhsExePath("C:\\tools\\xiaohongshu-mcp.exe"), true);
  assert.equal(isValidXhsExePath("C:\\Windows\\System32\\cmd.exe"), false);
  assert.deepEqual(extractJson('```json\n{"a": "hello ``` world", "b": 1}\n```'), { a: "hello ``` world", b: 1 });
  const res = await runCliSafe(process.execPath, ["-e", "console.log(process.argv[1])", "a&b|c"], { timeout: 5000 });
  assert.equal(res.code, 0);
  assert.equal(res.stdout.trim(), "a&b|c");
});
