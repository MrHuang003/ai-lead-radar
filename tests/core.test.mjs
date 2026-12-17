import test from "node:test";
import assert from "node:assert/strict";

process.env.RADAR_DB_PATH = ":memory:";

import { getDb, closeDb, upsertWorks, upsertComments, resetCommentsToPending, addLeads, getLead, listLeads, updateLead, getLeadCounts, addSend, sendsToday, lastRealSend, getLeadReplyTarget } from "../src/db/index.mjs";
import { isNoiseComment } from "../src/engine/ai-pipeline.mjs";
import { SendQueueEngine, buildSendReportCsv } from "../src/engine/send-queue.mjs";
import { CsvImportAdapter } from "../src/adapters/csv-import.mjs";
import { isMonitorDue, isValidCronExpr } from "../src/engine/monitor-scheduler.mjs";
import { isValidXhsExePath, findChrome, xhsExePath } from "../lib/qr-login.mjs";
import { runCliSafe } from "../lib/exec-safe.mjs";
import { extractJson, normalizeReasoningEffort, buildCompletionPayload } from "../lib/ai.mjs";
import { mergeJsonMcpConfig, mergeTomlMcpConfig, buildUnifiedMcpPrompt, detectLocalBrains, detectMcpClients, getAccountLoginStatus } from "../src/engine/agent-connect.mjs";
import { humanizeError } from "../src/engine/error-text.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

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

test("Security helpers: isValidXhsExePath, findChrome, xhsExePath, extractJson, and runCliSafe without shell", async () => {
  assert.equal(isValidXhsExePath("C:\\tools\\xiaohongshu-mcp.exe"), true);
  assert.equal(isValidXhsExePath("/usr/local/bin/xiaohongshu-mcp-darwin-arm64"), true);
  assert.equal(isValidXhsExePath("C:\\Windows\\System32\\cmd.exe"), false);
  assert.equal(isValidXhsExePath("/bin/sh"), false);
  // 默认路径不得包含个人盘符硬编码
  const prevXhsEnv = process.env.XHS_MCP_EXE;
  delete process.env.XHS_MCP_EXE;
  try {
    assert.equal(/软件安装点/.test(xhsExePath({})), false);
  } finally {
    if (prevXhsEnv !== undefined) process.env.XHS_MCP_EXE = prevXhsEnv;
  }
  // findChrome 支持 DY_CHROME_PATH 显式指定
  const prevChromeEnv = process.env.DY_CHROME_PATH;
  process.env.DY_CHROME_PATH = process.execPath;
  try {
    assert.equal(findChrome(), process.execPath);
  } finally {
    if (prevChromeEnv === undefined) delete process.env.DY_CHROME_PATH;
    else process.env.DY_CHROME_PATH = prevChromeEnv;
  }
  assert.deepEqual(extractJson('```json\n{"a": "hello ``` world", "b": 1}\n```'), { a: "hello ``` world", b: 1 });
  const res = await runCliSafe(process.execPath, ["-e", "console.log(process.argv[1])", "a&b|c"], { timeout: 5000 });
  assert.equal(res.code, 0);
  assert.equal(res.stdout.trim(), "a&b|c");
});

test("agent-connect merges JSON and TOML MCP configs safely with backup and idempotency", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "radar-mcp-merge-"));
  try {
    // 1. JSON merge preserves existing servers + creates backup
    const jsonPath = path.join(dir, "mcp.json");
    fs.writeFileSync(jsonPath, JSON.stringify({ theme: "light", mcpServers: { existing: { command: "npx", args: ["-y", "foo"] } } }, null, 2));
    const r1 = mergeJsonMcpConfig(jsonPath, "E:\\proj\\src\\mcp\\server.mjs");
    assert.ok(r1.backupPath && fs.existsSync(r1.backupPath));
    const afterJson = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    assert.equal(afterJson.theme, "light");
    assert.ok(afterJson.mcpServers.existing);
    assert.equal(afterJson.mcpServers["ai-lead-radar"].command, "node");
    assert.equal(afterJson.mcpServers["ai-lead-radar"].args[0], "E:/proj/src/mcp/server.mjs");

    // 2. Codex TOML merge preserves existing sections and replaces idempotently
    const tomlPath = path.join(dir, "config.toml");
    fs.writeFileSync(tomlPath, 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "python"\n');
    const t1 = mergeTomlMcpConfig(tomlPath, "E:\\proj\\src\\mcp\\server.mjs");
    assert.ok(t1.backupPath && fs.existsSync(t1.backupPath));
    mergeTomlMcpConfig(tomlPath, "E:\\proj2\\src\\mcp\\server.mjs");
    const afterToml = fs.readFileSync(tomlPath, "utf8");
    assert.match(afterToml, /\[mcp_servers\.other\]/);
    assert.equal((afterToml.match(/\[mcp_servers\.ai_lead_radar\]/g) || []).length, 1);
    assert.match(afterToml, /E:\/proj2\/src\/mcp\/server\.mjs/);

    const prompt = buildUnifiedMcpPrompt({ rootDir: "E:\\proj" });
    assert.match(prompt, /ai-lead-radar/);
    assert.match(prompt, /radar_get_status/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP server exposes 9 tools and completes zero-key fetch_pending -> save_scored_leads loop", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "radar-mcp-e2e-"));
  const tmpDb = path.join(tmpDir, "test.sqlite");
  try {
    // 先往临时 SQLite 写入 1 篇作品 + 2 条待筛评论
    closeDb();
    process.env.RADAR_DB_PATH = tmpDb;
    getDb(tmpDb);
    upsertWorks([{ id: "douyin:w99", platform: "douyin", platformWorkId: "w99", keyword: "杭州全屋定制", title: "杭州全屋定制实拍攻略", workUrl: "https://www.douyin.com/video/w99" }]);
    upsertComments([
      { id: "douyin:c_hit", workId: "douyin:w99", platform: "douyin", platformCommentId: "c_hit", authorName: "王先生", authorUid: "sec_wang", content: "我在杭州滨江有套新房想做全屋定制，怎么联系？" },
      { id: "douyin:c_pass", workId: "douyin:w99", platform: "douyin", platformCommentId: "c_pass", authorName: "路人甲", content: "哈哈哈哈太真实了" },
    ]);
    closeDb();

    const child = spawn(process.execPath, ["src/mcp/server.mjs"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, RADAR_DB_PATH: tmpDb },
    });
    const responses = new Map();
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("{")) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined) responses.set(msg.id, msg);
      }
    });
    const rpc = (id, method, params = {}) =>
      new Promise((resolve, reject) => {
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        const start = Date.now();
        const t = setInterval(() => {
          if (responses.has(id)) {
            clearInterval(t);
            resolve(responses.get(id));
          } else if (Date.now() - start > 5000) {
            clearInterval(t);
            reject(new Error(`MCP timeout for ${method}`));
          }
        }, 25);
      });

    try {
      await rpc(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } });
      const listRes = await rpc(2, "tools/list", {});
      const names = listRes.result.tools.map((t) => t.name);
      assert.equal(names.length, 9);
      assert.ok(names.includes("radar_fetch_pending_comments"));
      assert.ok(names.includes("radar_save_scored_leads"));

      const fetchRes = await rpc(3, "tools/call", { name: "radar_fetch_pending_comments", arguments: { limit: 10 } });
      const fetched = JSON.parse(fetchRes.result.content[0].text);
      assert.equal(fetched.returned, 2);

      const saveRes = await rpc(4, "tools/call", {
        name: "radar_save_scored_leads",
        arguments: {
          agentName: "WorkBuddy",
          scannedCommentIds: fetched.comments.map((c) => c.commentId),
          leads: [
            {
              commentId: "douyin:c_hit",
              score: 92,
              intent: "报名",
              reason: "明确杭州滨江有新房想做全屋定制并问联系方式",
              draft: "您好，我们在杭州做全屋定制工厂直营，方便问下大概多大面积、计划什么时候量房吗？",
            },
          ],
        },
      });
      const saved = JSON.parse(saveRes.result.content[0].text);
      assert.equal(saved.ok, true);
      assert.equal(saved.addedLeads, 1);
      assert.equal(saved.markedScored, 2);
      assert.equal(saved.leads[0].status, "review");
    } finally {
      await new Promise((resolve) => {
        child.once("close", resolve);
        child.kill();
        setTimeout(resolve, 1000);
      });
    }
  } finally {
    process.env.RADAR_DB_PATH = ":memory:";
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("detectLocalBrains groups 7 main cards (incl. antigravity) and moves local gateway to advanced; 9 MCP clients supported", async () => {
  const brains = await detectLocalBrains({ aiMode: "auto", apiBase: "http://127.0.0.1:3425/v1" });
  const mainIds = brains.filter((b) => b.group === "main").map((b) => b.id);
  const advIds = brains.filter((b) => b.group === "advanced").map((b) => b.id);
  assert.deepEqual(mainIds, ["codebuddy", "qwen", "kimi", "ollama", "antigravity", "claude", "codex"]);
  assert.deepEqual(advIds, ["magpie"]);
  const wb = brains.find((b) => b.id === "codebuddy");
  assert.equal(wb.recommended, true);
  assert.equal(wb.authSupported, true);
  assert.ok(Array.isArray(wb.models) && wb.models.length >= 3);
  const st = getAccountLoginStatus("codebuddy");
  assert.equal(st.ok, true);
  assert.equal(st.provider, "codebuddy");
  assert.equal(wb.models.includes("gemini-3.5-flash"), false);
  const clients = detectMcpClients({ rootDir: process.cwd() });
  assert.equal(clients.length, 9);
  assert.ok(clients.some((c) => c.id === "antigravity"));
});

test("humanizeError translates browser/Node English errors into Chinese without leaving raw English", () => {
  assert.equal(humanizeError(new TypeError("Failed to fetch"), { context: "client" }), "连不上本地服务，请双击「启动获客雷达.bat」重新启动后台");
  assert.equal(humanizeError("刷新失败：Failed to fetch", { context: "client" }), "刷新失败：连不上本地服务，请检查获客雷达后台是否已启动");
  assert.equal(humanizeError("连不上本地服务：Failed to fetch", { context: "client" }), "连不上本地服务，请检查获客雷达后台是否已启动");
  assert.match(humanizeError(new Error("fetch failed"), { context: "server" }), /网络连接失败/);
  assert.match(humanizeError(Object.assign(new Error("connect failed"), { code: "ECONNREFUSED" }), { context: "server" }), /连接被拒绝/);
  assert.match(humanizeError("Unexpected token '<' in JSON", { context: "server" }), /返回数据格式有误/);
  assert.match(humanizeError("SQLITE_BUSY: database is locked", { context: "server" }), /数据库正忙/);
  assert.equal(humanizeError("监控任务不存在", { context: "server" }), "监控任务不存在");
});

test("normalizeReasoningEffort and buildCompletionPayload pass reasoning_effort only when non-auto", () => {
  assert.equal(normalizeReasoningEffort("HIGH"), "high");
  assert.equal(normalizeReasoningEffort("none"), "none");
  assert.equal(normalizeReasoningEffort("weird"), "auto");
  const base = { model: "deepseek-r1", messages: [] };
  assert.equal("reasoning_effort" in buildCompletionPayload(base, { reasoningEffort: "auto" }), false);
  assert.equal(buildCompletionPayload(base, { reasoningEffort: "medium" }).reasoning_effort, "medium");
  assert.equal(buildCompletionPayload(base, { reasoningEffort: "low" }).reasoning_effort, "low");
});

test("SendQueueEngine re-checks listChats after unconfirmed openProfileDm before falling back to comment reply", async () => {
  resetMemoryDb();
  upsertWorks([{ id: "douyin:v2", platform: "douyin", platformWorkId: "v2", title: "测试视频2", workUrl: "https://www.douyin.com/video/v2" }]);
  upsertComments([{ id: "douyin:c2", workId: "douyin:v2", platform: "douyin", platformCommentId: "c2", authorName: "新客户", content: "请问怎么办理" }]);
  const [lead] = addLeads([
    {
      id: "lead_dm_unconfirmed",
      platform: "douyin",
      nickname: "新客户",
      secUid: "sec_new_dm",
      commentId: "douyin:c2",
      videoId: "v2",
      comment: "请问怎么办理",
      draft: "你好，我可以帮你测算一下方案",
      score: 92,
    },
  ]);

  let listCalls = 0;
  let sentChatId = null;
  let fallbackCalled = false;
  const engine = new SendQueueEngine({
    getSettings: () => ({ dailyLimit: 20, delayMin: 1, delayMax: 1, dryRun: false }),
    pickAccount: () => ({ account: { id: "douyin:1", slot: 1, nickname: "主号" } }),
    ensureDyBrowser: async () => {},
    openProfile: async () => {},
    followUser: async () => {},
    openProfileDm: async () => ({ ok: true, unconfirmed: true }),
    listChats: async () => {
      listCalls += 1;
      // 第1次（点私信前）无会话；第2次（刚点完）同步延迟；第3次（1.5s复查）已出现会话
      return listCalls >= 3 ? [{ id: "secuid:sec_new_dm", name: "新客户" }] : [];
    },
    sendChat: async (chatId) => {
      sentChatId = chatId;
      return { ok: true };
    },
    dyReply: async () => {
      fallbackCalled = true;
      return { ok: true };
    },
    sleep: async () => {},
  });

  engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  while (engine.running || engine.queue.length) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(listCalls, 3);
  assert.equal(sentChatId, "secuid:sec_new_dm");
  assert.equal(fallbackCalled, false);
  assert.equal(engine.history[0]?.status, "done");
});

test("SQLite replyDraft + dmSentAt/replySentAt aggregation, and SendQueueEngine skips follow for followed lead & retries selector_changed", async () => {
  resetMemoryDb();
  upsertWorks([{ id: "douyin:v3", platform: "douyin", platformWorkId: "v3", title: "测试视频3", workUrl: "https://www.douyin.com/video/v3" }]);
  upsertComments([{ id: "douyin:c3", workId: "douyin:v3", platform: "douyin", platformCommentId: "c3", authorName: "老客户", content: "线下在哪办？" }]);
  const [lead] = addLeads([
    {
      id: "lead_dual_1",
      platform: "douyin",
      nickname: "老客户",
      secUid: "sec_dual_1",
      commentId: "douyin:c3",
      videoId: "v3",
      comment: "线下在哪办？",
      draft: "你好，这是私信话术",
      replyDraft: "合肥有线下网点，这是评论区答疑话术",
      followStatus: "followed",
      sendStatus: "error:dm:Expected one user profile header, found 0",
      score: 94,
    },
  ]);

  assert.equal(lead.replyDraft, "合肥有线下网点，这是评论区答疑话术");
  const cleared = updateLead(lead.id, { sendStatus: null, replyDraft: "更新后的评论话术" });
  assert.equal(cleared.sendStatus, null);
  assert.equal(cleared.replyDraft, "更新后的评论话术");

  // 1. 已关注客户发私信应跳过 openProfile / followUser，直接查会话发送
  let profileCalls = 0;
  let followCalls = 0;
  let sentDmText = "";
  let sentReplyText = "";
  const engine = new SendQueueEngine({
    getSettings: () => ({ dailyLimit: 20, delayMin: 1, delayMax: 1, dryRun: false }),
    pickAccount: () => ({ account: { id: "douyin:1", slot: 1, nickname: "主号" } }),
    ensureDyBrowser: async () => {},
    openProfile: async () => {
      profileCalls += 1;
    },
    followUser: async () => {
      followCalls += 1;
    },
    listChats: async () => [{ id: "secuid:sec_dual_1", name: "老客户" }],
    sendChat: async (_cid, text) => {
      sentDmText = text;
      return { ok: true };
    },
    dyReply: async (_wid, _c, text) => {
      sentReplyText = text;
      return { ok: true };
    },
    sleep: async () => {},
  });

  engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  while (engine.running || engine.queue.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(profileCalls, 0);
  assert.equal(followCalls, 0);
  assert.equal(sentDmText, "你好，这是私信话术");

  // 2. 同一客户再发回评论应使用 replyDraft，且聚合查询同时返回 dmSentAt 和 replySentAt
  engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "reply", platform: "douyin" });
  while (engine.running || engine.queue.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentReplyText, "更新后的评论话术");

  const updated = getLead(lead.id);
  assert.ok(updated.dmSentAt);
  assert.ok(updated.replySentAt);

  // 3. 未关注客户首次 openProfile 报 selector_changed 应自动重试 1 次并成功
  const [lead2] = addLeads([
    {
      id: "lead_retry_profile",
      platform: "douyin",
      nickname: "慢加载客户",
      secUid: "sec_slow",
      comment: "怎么申请",
      draft: "你好，我可以帮你测算",
      score: 88,
    },
  ]);
  let openAttempts = 0;
  const engine2 = new SendQueueEngine({
    getSettings: () => ({ dailyLimit: 20, delayMin: 1, delayMax: 1, dryRun: false }),
    pickAccount: () => ({ account: { id: "douyin:1", slot: 1, nickname: "主号" } }),
    ensureDyBrowser: async () => {},
    openProfile: async () => {
      openAttempts += 1;
      if (openAttempts === 1) {
        const e = new Error("Expected one user profile header, found 0");
        e.code = "selector_changed";
        throw e;
      }
    },
    followUser: async () => {},
    listChats: async () => [{ id: "secuid:sec_slow", name: "慢加载客户" }],
    sendChat: async () => ({ ok: true }),
    sleep: async () => {},
  });
  engine2.enqueue({ leadId: lead2.id, nickname: lead2.nickname, dryRun: false, action: "dm", platform: "douyin" });
  while (engine2.running || engine2.queue.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(openAttempts, 2);
  assert.equal(engine2.history[0]?.status, "done");
});

test("SendQueueEngine supports safe cancel during wait and between steps, and allows follow-up sends with dmCount/replyCount aggregation", async () => {
  resetMemoryDb();
  const [lead] = addLeads([
    {
      id: "lead_cancel_follow",
      platform: "douyin",
      nickname: "追发测试客",
      secUid: "sec_cf",
      comment: "请问怎么办理",
      draft: "第1条私信",
      replyDraft: "第1条评论回复",
      followStatus: "followed",
      score: 91,
    },
  ]);

  let sentCount = 0;
  const engine = new SendQueueEngine({
    getSettings: () => ({ dailyLimit: 20, delayMin: 30, delayMax: 30, dryRun: false }),
    pickAccount: () => ({ account: { id: "douyin:1", slot: 1, nickname: "主号" } }),
    ensureDyBrowser: async () => {},
    listChats: async () => [{ id: "secuid:sec_cf", name: "追发测试客" }],
    sendChat: async () => {
      sentCount += 1;
      return { ok: true };
    },
  });

  // 1. 第 1 条发出成功
  engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  while (engine.running || engine.queue.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentCount, 1);

  // 2. 第 2 条追发进入 30s 随机等待时立刻安全取消：应瞬间结束且不发送、不报错、不污染 send_status
  const q2 = engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  await new Promise((r) => setTimeout(r, 30));
  const cancelRes = engine.cancel(q2.id);
  assert.equal(cancelRes.ok, true);
  while (engine.running || engine.queue.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentCount, 1);
  assert.equal(engine.history[0]?.status, "cancelled");
  assert.equal(getLead(lead.id).sendStatus, "sent");

  // 3. 允许对同一客户再次真正追发第 2 条，dmCount 应累计为 2，且 dm_sent 筛选命中
  engine.lastSendAt = 0;
  engine.enqueue({ leadId: lead.id, nickname: lead.nickname, dryRun: false, action: "dm", platform: "douyin" });
  while (engine.running || engine.queue.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentCount, 2);
  const after = getLead(lead.id);
  assert.equal(after.dmCount, 2);
  assert.equal(getLeadCounts().dmSent, 1);
  assert.equal(listLeads({ status: "dm_sent" }).length, 1);
});

test("isNoiseComment filters Douyin bracket emojis and resetCommentsToPending protects leads", () => {
  assert.equal(isNoiseComment({ author_name: "路人", content: "[赞][赞][捂脸][666]" }).noise, true);
  assert.equal(isNoiseComment({ author_name: "路人", content: "信用贷没通过[捂脸]" }).noise, false);

  const db = resetMemoryDb();
  upsertWorks([
    { id: "douyin:w_loan", platform: "douyin", platformWorkId: "w_loan", keyword: "合肥贷款", title: "贷款攻略", workUrl: "https://www.douyin.com/video/1" },
    { id: "douyin:w_drive", platform: "douyin", platformWorkId: "w_drive", keyword: "合肥驾校", title: "驾校攻略", workUrl: "https://www.douyin.com/video/2" },
  ]);
  upsertComments([
    { id: "douyin:c1", workId: "douyin:w_loan", platform: "douyin", platformCommentId: "c1", authorName: "张三", content: "可以找你贷款吗", aiStatus: "scored" },
    { id: "douyin:c2", workId: "douyin:w_loan", platform: "douyin", platformCommentId: "c2", authorName: "李四", content: "已经是老客户", aiStatus: "scored" },
    { id: "douyin:c3", workId: "douyin:w_drive", platform: "douyin", platformCommentId: "c3", authorName: "王五", content: "周末班多少钱", aiStatus: "filtered_noise" },
  ]);
  addLeads([{ platform: "douyin", nickname: "李四", secUid: "u_li", commentId: "douyin:c2", videoId: "w_loan", comment: "已经是老客户", score: 80 }]);

  // 1. 按来源筛选重置：只重置「合肥贷款」下非客户 c1，保护已成客户的 c2，不动「合肥驾校」c3
  const r1 = resetCommentsToPending({ scope: "filtered", filters: { source: "合肥贷款" } });
  assert.equal(r1.reset, 1);
  assert.deepEqual(r1.commentIds, ["douyin:c1"]);
  assert.equal(db.prepare("SELECT ai_status FROM comments WHERE id = 'douyin:c1'").get().ai_status, "pending");
  assert.equal(db.prepare("SELECT ai_status FROM comments WHERE id = 'douyin:c2'").get().ai_status, "scored");
  assert.equal(db.prepare("SELECT ai_status FROM comments WHERE id = 'douyin:c3'").get().ai_status, "filtered_noise");

  // 2. 按勾选 ID 重置：包含老客户 c2 与噪音 c3，应跳过 c2 并重置 c3
  const r2 = resetCommentsToPending({ ids: ["douyin:c2", "douyin:c3"] });
  assert.equal(r2.reset, 1);
  assert.equal(r2.skippedLeads, 1);
  assert.deepEqual(r2.commentIds, ["douyin:c3"]);
  assert.equal(db.prepare("SELECT ai_status FROM comments WHERE id = 'douyin:c3'").get().ai_status, "pending");
});
