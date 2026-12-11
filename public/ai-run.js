/* ============================================================
   过程面板 + AI 助手（路线 B：工作台后台直连 Magpie 流式接口）
   - 过程面板：搜作品 → 采评论 → AI 挑客户，每拿到一篇作品、一条评论就从底部往上贴
   - AI 助手：流式回复、停止、插一句、权限三档、快捷指令、对话里的任务卡和拍板按钮
   依赖 app.js 里的全局函数：$、$$、api、toast、escapeHtml、switchTab、loadWorks 等
   ============================================================ */

const RUN_STEP_NAMES = ["搜作品", "采评论", "AI 挑客户"];
const PLATFORM_LABEL = { douyin: "抖音", xhs: "小红书" };
const FEED_VISIBLE = 8;

function fmtNum(n) {
  const v = Number(n) || 0;
  if (v >= 10000) return `${(v / 10000).toFixed(v >= 100000 ? 0 : 1)}万`;
  return String(v);
}

/** 往上贴：新的一条从底部冒出来，贴到上一条下面，上面的整列平滑上移，最上面的淡出 */
function stackPush(list, node, max = FEED_VISIBLE) {
  const reduce = prefersReducedMotion();
  const olds = [...list.children].filter((x) => !x.classList.contains("leaving"));
  const before = reduce ? null : new Map(olds.map((x) => [x, x.getBoundingClientRect().top]));
  list.appendChild(node);
  const keep = [...list.children].filter((x) => !x.classList.contains("leaving"));
  keep.slice(0, Math.max(0, keep.length - max)).forEach((x) => {
    if (reduce) return x.remove();
    x.classList.add("leaving");
    setTimeout(() => x.remove(), 320);
  });
  if (reduce) return node;
  olds.forEach((x) => {
    const dy = before.get(x) - x.getBoundingClientRect().top;
    if (dy) x.animate([{ transform: `translate3d(0,${dy}px,0)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.22,1,.36,1)" });
  });
  node.classList.add("rise");
  return node;
}

function feedNode(item) {
  const div = document.createElement("div");
  const plat = PLATFORM_LABEL[item.platform] || "";
  if (item.kind === "work") {
    div.className = "wk";
    div.innerHTML = `<span class="pl-thumb ${item.platform === "xhs" ? "xhs" : "dy"}">${item.platform === "xhs" ? "红" : "抖"}</span>
      <div class="m"><div class="t">${escapeHtml(item.title || "（无标题）")}</div>
      <div class="s"><span>${escapeHtml(plat)}</span>${item.author ? `<span>${escapeHtml(item.author)}</span>` : ""}<span>赞 ${fmtNum(item.likes)}</span><span>评论 ${fmtNum(item.comments)}</span></div></div>
      <span class="badge biz">入库</span>`;
  } else if (item.kind === "comment") {
    div.className = "cm";
    div.innerHTML = `<span class="av">${escapeHtml((item.who || "匿")[0])}</span>
      <div class="m"><div class="who"><b>${escapeHtml(item.who || "匿名")}</b>${escapeHtml([item.loc, item.work && `${item.work}…`].filter(Boolean).join(" · "))}</div>${escapeHtml(item.text)}</div>`;
  } else if (item.kind === "judge") {
    div.className = "cm scan";
    div.innerHTML = `<span class="av">${escapeHtml((item.who || "匿")[0])}</span>
      <div class="m"><div class="who"><b>${escapeHtml(item.who || "匿名")}</b>${escapeHtml(item.loc || "")}</div>${escapeHtml(item.text)}</div>`;
    setTimeout(() => {
      div.classList.remove("scan");
      div.classList.add(item.hit ? "hit" : "drop");
      div.insertAdjacentHTML(
        "beforeend",
        item.hit ? `<span class="badge biz sc">意向 ${Number(item.score) || 0}</span>` : '<span class="badge mute sc">不是客户</span>',
      );
    }, prefersReducedMotion() ? 0 : 380);
  }
  return div;
}

/* ---------------- 过程面板 ---------------- */
const RunPanel = (() => {
  let cur = null;
  const listeners = new Set();
  const el = () => $("#runPanel");

  function emit() {
    if (!cur) return;
    const snap = snapshot();
    listeners.forEach((fn) => fn(snap));
  }

  function snapshot() {
    return {
      title: cur.title,
      steps: cur.stepState.slice(),
      progress: cur.progress.slice(),
      stats: cur.stats,
      recent: cur.recent.slice(-3),
      status: cur.status,
      foot: cur.foot,
    };
  }

  function mount(slot) {
    const host = $(`.run-slot[data-slot="${slot}"]`);
    const panel = el();
    if (host && panel && panel.parentElement !== host) host.appendChild(panel);
  }

  function start({ title, steps, slot = "works" }) {
    if (cur && cur.status === "running") throw new Error("上一轮还在跑，等它跑完或先点「停止」");
    mount(slot);
    cur = {
      title,
      steps,
      stepState: [0, 1, 2].map((i) => (steps.includes(i) ? "" : "skip")),
      progress: [0, 0, 0],
      stats: [],
      recent: [],
      status: "running",
      stopped: false,
      jobId: null,
      queue: [],
      drip: null,
      foot: "准备开始…",
      summary: {},
    };
    const panel = el();
    panel.classList.remove("hidden", "is-done", "is-mini", "is-error");
    $("#runTitle").textContent = title;
    $("#runLive").className = "live";
    $("#runFeed").innerHTML = "";
    $("#runLanes").innerHTML = "";
    $("#runStats").innerHTML = "";
    $("#runFeedNote").textContent = "";
    $("#runStopBtn").classList.remove("hidden");
    $("#runStopBtn").disabled = false;
    $("#runNextBtn").classList.add("hidden");
    $("#runFoldBtn").classList.add("hidden");
    setFoot("准备开始…");
    renderSteps();
    if (!prefersReducedMotion()) panel.animate([{ opacity: 0, transform: "translate3d(0,8px,0)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(.22,1,.36,1)" });
    emit();
  }

  function setFoot(text) {
    if (!cur) return;
    cur.foot = text;
    $("#runFoot").textContent = text;
  }

  function renderSteps() {
    $$("#runSteps .step").forEach((node, i) => {
      const st = cur.stepState[i];
      node.className = `step${st ? ` ${st}` : ""}`;
      const fg = node.querySelector(".fg");
      const p = st === "ok" ? 1 : cur.progress[i];
      if (fg) fg.style.strokeDashoffset = String(31.4 * (1 - Math.max(0, Math.min(1, p))));
    });
  }

  function renderStats(stats) {
    cur.stats = stats;
    $("#runStats").innerHTML = stats
      .map(([v, label, tone]) => `<div class="stat"><b class="${tone || ""}">${escapeHtml(String(v))}</b><span>${escapeHtml(label)}</span></div>`)
      .join("");
  }

  function laneHtml(job, step) {
    const logs = (job.logs || []).slice(-4).map((l) => `<div>${escapeHtml(l.message)}</div>`).join("");
    const logBox = `<div class="log-mini">${logs}</div>`;
    if (step === 0) {
      const lanes = Object.entries(job.lanes || {});
      return (
        lanes
          .map(([p, l]) => {
            const badge =
              l.status === "error"
                ? `<span class="badge crit">没搜到</span>`
                : l.status === "done"
                  ? `<span class="badge good">完成</span>`
                  : l.paged
                    ? `<span class="badge biz dot">翻页中</span>`
                    : `<span class="badge mute dot">等结果…</span>`;
            const pages = Array.from({ length: 10 }, (_, i) => `<i class="${i < (l.page || 0) ? "on" : ""}"></i>`).join("");
            return `<div class="lane"><div class="lane-h"><span class="pl-thumb sm ${p === "xhs" ? "xhs" : "dy"}">${p === "xhs" ? "红" : "抖"}</span>${escapeHtml(PLATFORM_LABEL[p] || p)}${badge}</div>
              <div class="lane-nums"><span><b>${l.paged ? l.page || 0 : "—"}</b>页</span><span><b>${l.hits || 0}</b>篇命中</span></div>
              ${l.paged ? `<div class="pages">${pages}</div>` : ""}
              ${l.error ? `<div class="now-line">${escapeHtml(l.error)}</div>` : ""}</div>`;
          })
          .join("") + logBox
      );
    }
    if (step === 1) {
      const works = Array.isArray(job.works) ? job.works : [];
      const order = { running: 0, pending: 1, done: 2, failed: 3 };
      const rows = works
        .slice()
        .sort((a, b) => order[a.status] - order[b.status])
        .slice(0, 7)
        .map((w) => {
          const tail =
            w.status === "done" ? `+${w.inserted}` : w.status === "running" ? (w.page ? `第 ${w.page} 页` : "读取中") : w.status === "failed" ? "失败" : "待采";
          return `<div class="lw lw-${escapeHtml(w.status)}"><i></i><em>${escapeHtml(w.title)}</em><b>${escapeHtml(tail)}</b></div>`;
        })
        .join("");
      const more = works.length > 7 ? `<div class="now-line">还有 ${works.length - 7} 篇</div>` : "";
      return `<div class="lane"><div class="lane-h">逐篇进度<span class="badge biz dot">${job.logs?.[0]?.message?.includes("并发") ? "并发" : "单路"}</span></div><div class="lw-list">${rows}</div>${more}</div>${logBox}`;
    }
    const ch = job.chunks || { total: 0, done: 0, failed: 0, running: [] };
    const total = Math.min(ch.total || 0, 40);
    const cells = Array.from({ length: total }, (_, i) => {
      const cls = i < ch.done + ch.failed ? "ok" : i < ch.done + ch.failed + ch.running.length ? "is-run" : "";
      return `<i class="${cls}"></i>`;
    }).join("");
    const now = ch.running.length ? `正在判第 ${ch.running.map((i) => i + 1).join("、")} 片` : ch.total ? "等下一片…" : "先过滤同行和广告…";
    return `<div class="lane"><div class="lane-h">分片进度<span class="badge biz dot">每片 60 条</span></div><div class="chunk">${cells}</div><div class="now-line">${escapeHtml(now)}</div></div>${logBox}`;
  }

  function render(job, step) {
    const c = job.counters || {};
    if (step === 0) {
      renderStats([
        [c.pages || 0, "翻了几页"],
        [c.seen || 0, "看过几篇"],
        [c.saved ?? c.kept ?? 0, "入库", "acc"],
        [c.dropped || 0, "被筛掉"],
      ]);
      cur.progress[0] = job.status === "running" ? Math.min(0.95, (c.kept || 0) / Math.max(1, cur.limit || 20)) : 1;
    } else if (step === 1) {
      const st = job.stats || { total: 0, done: 0, failed: 0, inserted: 0 };
      renderStats([
        [`${st.done + st.failed}/${st.total}`, "读过几篇"],
        [c.seen || 0, "翻过几条评论"],
        [st.inserted || 0, "新增评论", "acc"],
        [c.dropped || 0, "被筛掉"],
      ]);
      cur.progress[1] = st.total ? (st.done + st.failed) / st.total : 0;
    } else {
      const ch = job.chunks || {};
      renderStats([
        [c.judged || 0, "已判断评论"],
        [c.noise || 0, "过滤噪音"],
        [c.hits || 0, "挑出客户", "good"],
        [job.provider || "—", "打分的 AI"],
      ]);
      cur.progress[2] = ch.total ? (ch.done + ch.failed) / ch.total : (job.percent || 0) / 100;
    }
    $("#runLanes").innerHTML = laneHtml(job, step);
    const last = job.logs?.[job.logs.length - 1]?.message;
    if (job.status === "running" && last) setFoot(last);
    renderSteps();
    emit();
  }

  function enqueue(items) {
    if (!items?.length) return;
    cur.queue.push(...items);
    // 一次来太多就只放最新的一段，不拖慢真实进度
    if (cur.queue.length > 30) cur.queue.splice(0, cur.queue.length - 30);
    if (!cur.drip) dripNext();
  }

  function dripNext() {
    if (!cur) return;
    const item = cur.queue.shift();
    if (!item) {
      cur.drip = null;
      return;
    }
    stackPush($("#runFeed"), feedNode(item));
    cur.recent.push(item);
    if (cur.recent.length > 6) cur.recent.shift();
    emit();
    const fast = cur.status !== "running" || cur.queue.length > 12;
    cur.drip = setTimeout(dripNext, prefersReducedMotion() ? 0 : fast ? 45 : 95 + Math.random() * 30);
  }

  /** 跑一步：startFn 发请求拿到 job，然后带 since 轮询，过程条目一条条放出来 */
  async function runStep(step, startFn, { limit, onTick } = {}) {
    if (!cur) throw new Error("面板没开始");
    if (cur.stopped) return null;
    cur.stepState[step] = "on";
    cur.limit = limit;
    $("#runFeedTitle").textContent = ["搜到的作品", "刚采到的评论", "AI 正在看的评论"][step];
    renderSteps();
    const { job } = await startFn();
    cur.jobId = job.id;
    let since = 0;
    let last = job;
    while (true) {
      const { job: j } = await api(`/api/jobs/${job.id}?since=${since}`);
      last = j;
      if (Array.isArray(j.feed) && j.feed.length) {
        since = j.feed[j.feed.length - 1].seq;
        enqueue(j.feed);
      }
      render(j, step);
      if (onTick) await onTick(j);
      if (j.status !== "running") break;
      await new Promise((r) => setTimeout(r, 900));
    }
    cur.jobId = null;
    cur.stepState[step] = last.status === "error" ? "err" : "ok";
    renderSteps();
    emit();
    return last;
  }

  function finish({ ok = true, line = "", next = null, mini = "" } = {}) {
    if (!cur) return;
    cur.status = ok ? "done" : "error";
    cur.summary.mini = mini || line;
    const panel = el();
    panel.classList.toggle("is-done", ok);
    panel.classList.toggle("is-error", !ok);
    $("#runLive").className = ok ? "live done" : "live err";
    $("#runTitle").textContent = ok ? (cur.stopped ? "已停止" : "跑完了") : "出错了";
    setFoot(line);
    $("#runStopBtn").classList.add("hidden");
    const nextBtn = $("#runNextBtn");
    nextBtn.classList.toggle("hidden", !next);
    if (next) {
      nextBtn.textContent = next.label;
      nextBtn.onclick = next.run;
    }
    $("#runFoldBtn").classList.remove("hidden");
    $("#runMiniText").textContent = `上次：${cur.summary.mini}`;
    cur.stepState = cur.stepState.map((s) => (s === "" ? "skip" : s));
    renderSteps();
    emit();
  }

  async function stop() {
    if (!cur || cur.status !== "running") return;
    cur.stopped = true;
    $("#runStopBtn").disabled = true;
    setFoot("正在停：当前这一小步跑完就停，已拿到的数据照常保存");
    if (cur.jobId) await api(`/api/jobs/${cur.jobId}/cancel`, { method: "POST" }).catch(() => {});
    emit();
  }

  function fold(mini) {
    el().classList.toggle("is-mini", mini);
  }

  function bind() {
    $("#runStopBtn")?.addEventListener("click", stop);
    $("#runFoldBtn")?.addEventListener("click", () => fold(true));
    $("#runMini")?.addEventListener("click", () => fold(false));
  }

  return {
    start,
    runStep,
    finish,
    stop,
    mount,
    bind,
    setFoot,
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    get running() {
      return Boolean(cur && cur.status === "running");
    },
    get stopped() {
      return Boolean(cur?.stopped);
    },
  };
})();

/* ---------------- 三步流程（作品页按钮和 AI 助手共用） ---------------- */

async function flowSearchStep({ keyword, adapterId, limit, filters }) {
  return RunPanel.runStep(0, () => api("/api/works/search", { method: "POST", body: { keyword, adapterId, limit, filters } }), { limit });
}

async function flowCommentsStep({ workIds, adapterId, limitPerWork, filters }) {
  let lastDone = -1;
  const since = new Date().toISOString();
  return RunPanel.runStep(1, () => api("/api/comments/collect", { method: "POST", body: { workIds, adapterId, limitPerWork, filters } }), {
    // 每读完一篇，把新评论悄悄拉进评论池表格
    onTick: async (j) => {
      const doneCount = (j.stats?.done || 0) + (j.stats?.failed || 0);
      if (doneCount === lastDone) return;
      lastDone = doneCount;
      state.liveCollect = { running: j.status === "running", jobId: j.id, since, lastDone: doneCount, lastFetchAt: 0 };
      state.liveNewIds = state.liveNewIds || new Set();
      await fetchLiveComments();
    },
  });
}

async function flowScoreStep({ workIds = [] } = {}) {
  return RunPanel.runStep(2, () => api("/api/pipeline/score", { method: "POST", body: { workIds, chunkSize: 60 } }));
}

const goLeads = () => switchTab("leads");

/** 只搜作品 */
async function flowSearch(opts) {
  RunPanel.start({ title: `搜「${opts.keyword}」的作品`, steps: [0] });
  const done = await flowSearchStep(opts);
  if (!done) return RunPanel.finish({ line: "已停止。" }), null;
  if (done.status === "error") {
    RunPanel.finish({ ok: false, line: done.error || "搜作品失败" });
    return done;
  }
  await loadWorks();
  const n = done.result?.count || 0;
  RunPanel.finish({
    line: `入库 ${n} 篇作品。下一步：勾选要采的作品，点「采评论」。`,
    mini: `入库 ${n} 篇作品`,
    next: n ? { label: "采这些作品的评论", run: () => flowComments({ workIds: done.result.workIds }) } : null,
  });
  return done;
}

/** 给指定作品采评论 */
async function flowComments({ workIds, adapterId = searchAdapterId(), limitPerWork, filters } = {}) {
  RunPanel.start({ title: `给 ${workIds.length} 篇作品采评论`, steps: [1] });
  const done = await flowCommentsStep({ workIds, adapterId, limitPerWork: limitPerWork || Number($("#commentLimit")?.value) || 30, filters: filters || readCommentFilters() });
  if (!done) return RunPanel.finish({ line: "已停止，已采到的评论都保存了。" }), null;
  const r = done.result || {};
  if (done.status === "error") {
    RunPanel.finish({ ok: false, line: done.error || "采评论失败" });
    return done;
  }
  state.failedWorkIds = (r.failed || []).map((f) => f.workId);
  $("#retryFailedWorksBtn")?.classList.toggle("hidden", !state.failedWorkIds.length);
  loadWorks();
  RunPanel.finish({
    line: `读完 ${r.succeededCount || 0}/${r.totalWorks || workIds.length} 篇，新增 ${r.totalInserted || 0} 条评论${r.failedCount ? `，失败 ${r.failedCount} 篇可重试` : ""}${r.stopped ? "（中途停了）" : ""}。`,
    mini: `新增 ${r.totalInserted || 0} 条评论`,
    next: r.totalInserted ? { label: "让 AI 挑客户", run: () => flowScore({ workIds }) } : null,
  });
  return done;
}

/** AI 挑客户 */
async function flowScore({ workIds = [], slot = "works" } = {}) {
  RunPanel.start({ title: "AI 正在挑客户", steps: [2], slot });
  const done = await flowScoreStep({ workIds });
  if (!done) return RunPanel.finish({ line: "已停止，没判完的评论下次接着判。" }), null;
  if (done.status === "error") {
    RunPanel.finish({ ok: false, line: done.error || "挑客户失败" });
    return done;
  }
  const r = done.result || {};
  await loadState();
  loadComments();
  RunPanel.finish({
    line: `判了 ${r.scoredComments || 0} 条，过滤噪音 ${r.filteredNoise || 0} 条，${r.addedLeads ? `挑出 ${r.addedLeads} 位客户，已放进客户库「待联系」。` : "这批评论里没有意向客户。"}`,
    mini: `挑出 ${r.addedLeads || 0} 位客户`,
    next: { label: "去客户库看", run: goLeads },
  });
  return done;
}

/** 一步到底：搜作品 → 采评论 → AI 挑客户 */
async function flowPipeline({ keyword, adapterId = searchAdapterId(), limit = 10, limitPerWork, workFilters, commentFilters } = {}) {
  RunPanel.start({ title: `搜「${keyword}」并挑客户`, steps: [0, 1, 2] });
  const sum = { works: 0, comments: 0, leads: 0 };
  const end = (ok, line) => {
    RunPanel.finish({
      ok,
      line,
      mini: `入库 ${sum.works} 篇 · 新增 ${sum.comments} 条评论 · 挑出 ${sum.leads} 位客户`,
      next: ok && sum.leads ? { label: "去客户库看", run: goLeads } : null,
    });
    return { ok, ...sum, line };
  };
  const s = await flowSearchStep({ keyword, adapterId, limit, filters: workFilters || readWorkFilters() });
  if (!s) return end(true, "已停止。");
  if (s.status === "error") return end(false, s.error || "搜作品失败");
  sum.works = s.result?.count || 0;
  loadWorks();
  const workIds = s.result?.workIds || [];
  if (!workIds.length) return end(true, "没搜到符合条件的作品，后面两步没跑。");
  const c = await flowCommentsStep({ workIds, adapterId, limitPerWork: limitPerWork || Number($("#commentLimit")?.value) || 30, filters: commentFilters || readCommentFilters() });
  if (!c) return end(true, `已停止：入库 ${sum.works} 篇作品，评论没采完。`);
  if (c.status === "error") return end(false, c.error || "采评论失败");
  sum.comments = c.result?.totalInserted || 0;
  if (RunPanel.stopped) return end(true, `已停止：入库 ${sum.works} 篇，新增 ${sum.comments} 条评论，没让 AI 挑。`);
  const sc = await flowScoreStep({ workIds });
  if (!sc) return end(true, `已停止：入库 ${sum.works} 篇，新增 ${sum.comments} 条评论。`);
  if (sc.status === "error") return end(false, sc.error || "挑客户失败");
  sum.leads = sc.result?.addedLeads || 0;
  await loadState();
  loadComments();
  return end(true, `入库 ${sum.works} 篇作品，新增 ${sum.comments} 条评论，${sum.leads ? `挑出 ${sum.leads} 位客户，已放进客户库「待联系」。` : "这批评论里没有意向客户，可以换个关键词或放宽筛选再试。"}`);
}

/* ---------------- 界面动作：让人看得见 AI 在动哪里 ---------------- */

async function uiFill(sel, value) {
  const input = $(sel);
  if (!input) return;
  input.classList.add("ai-typing");
  const text = String(value);
  if (prefersReducedMotion() || !text) {
    input.value = text;
  } else {
    const steps = Math.min(text.length, 12);
    for (let i = 1; i <= steps; i++) {
      input.value = text.slice(0, Math.ceil((text.length * i) / steps));
      await new Promise((r) => setTimeout(r, 32));
    }
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
  setTimeout(() => input.classList.remove("ai-typing"), 900);
}

function uiPress(sel) {
  const node = $(sel);
  if (!node) return;
  node.classList.remove("ai-press");
  void node.offsetWidth;
  node.classList.add("ai-press");
  setTimeout(() => node.classList.remove("ai-press"), 750);
}

/* ---------------- AI 助手 ---------------- */

const AiChat = (() => {
  const HISTORY_KEY = "aiChatHistory";
  const MODE_KEY = "aiAssistMode";
  let history = [];
  let streaming = null; // { ctrl, userText, node }
  let mode = "auto";

  const body = () => $("#aiBody");
  const scrollDown = () => {
    const b = body();
    if (b) b.scrollTop = b.scrollHeight;
  };

  /** 轻量 Markdown：加粗、行内代码、短列表、换行 */
  function md(text) {
    const lines = escapeHtml(text).split("\n");
    let html = "";
    let inList = false;
    for (const raw of lines) {
      const line = raw.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
      const li = line.match(/^\s*(?:[-*•]|\d+[.、])\s+(.*)$/);
      if (li) {
        if (!inList) html += "<ul>";
        inList = true;
        html += `<li>${li[1]}</li>`;
        continue;
      }
      if (inList) html += "</ul>";
      inList = false;
      if (line.trim()) html += `<p>${line}</p>`;
    }
    if (inList) html += "</ul>";
    return html || "<p></p>";
  }

  function bubble(role, text = "", tone = "") {
    const node = document.createElement("div");
    node.className = `ai-msg ${role === "user" ? "ai-msg-user" : "ai-msg-ai"}${tone ? ` ${tone}` : ""}`;
    if (role === "user") node.innerHTML = `<p>${escapeHtml(text)}</p>`;
    else node.innerHTML = md(text);
    body().appendChild(node);
    scrollDown();
    return node;
  }

  function save() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-40)));
    } catch {}
  }

  function remember(role, text) {
    if (!text) return;
    history.push({ role, text: String(text).slice(0, 1200) });
    save();
  }

  function restore() {
    try {
      history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      if (!Array.isArray(history)) history = [];
    } catch {
      history = [];
    }
    history.slice(-20).forEach((h) => bubble(h.role, h.text));
  }

  function newChat() {
    if (streaming) streaming.ctrl.abort();
    history = [];
    save();
    [...body().children].forEach((n) => {
      if (!n.classList.contains("ai-welcome")) n.remove();
    });
    $("#aiInput").focus();
  }

  function setMode(m) {
    mode = ["auto", "confirm", "chat"].includes(m) ? m : "auto";
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {}
    $$("#aiMode button").forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", String(on));
    });
    moveThumb($("#aiMode"), ".thumb", "button.on", true);
  }

  function syncSendBtn() {
    const btn = $("#aiSendBtn");
    const busy = Boolean(streaming) || RunPanel.running;
    const hasText = Boolean($("#aiInput").value.trim());
    const stopMode = busy && !hasText;
    btn.classList.toggle("is-stop", stopMode);
    btn.title = stopMode ? "停止" : busy ? "插一句" : "发送";
    btn.setAttribute("aria-label", btn.title);
  }

  function autoGrow() {
    const input = $("#aiInput");
    input.style.height = "auto";
    input.style.height = `${Math.min(140, input.scrollHeight)}px`;
    syncSendBtn();
  }

  async function onSendClick() {
    const input = $("#aiInput");
    const text = input.value.trim();
    if (!text) {
      if (streaming) streaming.ctrl.abort();
      if (RunPanel.running) await RunPanel.stop();
      syncSendBtn();
      return;
    }
    input.value = "";
    autoGrow();
    // 插一句：正在回复时，停下这一轮，把原话和新的一句合在一起重发
    if (streaming) {
      const prev = streaming.userText;
      streaming.interrupted = true;
      streaming.ctrl.abort();
      bubble("user", text);
      return ask(`${prev}\n（补充）${text}`, { silentUser: true });
    }
    bubble("user", text);
    return ask(text);
  }

  async function ask(text, { silentUser = false } = {}) {
    const node = bubble("ai", "");
    node.classList.add("ai-thinking");
    node.innerHTML = '<p><i></i><i></i><i></i><span class="sr-only">正在想</span></p>';
    const ctrl = new AbortController();
    const me = { ctrl, userText: text, node, interrupted: false };
    streaming = me;
    syncSendBtn();
    let shown = "";
    let raf = 0;
    const paint = () => {
      raf = 0;
      node.innerHTML = md(shown);
      scrollDown();
    };
    let result = null;
    const pastForServer = history.slice(-8);
    if (!silentUser) remember("user", text);
    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text, history: pastForServer, mode: mode === "chat" ? "chat" : "auto" }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `请求失败（${res.status}）`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const ev = /^event: (.+)$/m.exec(block)?.[1];
          const dataLine = /^data: (.*)$/m.exec(block)?.[1];
          if (!ev || !dataLine) continue;
          const data = JSON.parse(dataLine);
          if (ev === "delta") {
            if (node.classList.contains("ai-thinking")) node.classList.remove("ai-thinking");
            shown += data.text;
            if (!raf) raf = requestAnimationFrame(paint);
          } else if (ev === "done") {
            result = data;
          } else if (ev === "error") {
            throw new Error(data.message);
          }
        }
      }
    } catch (error) {
      if (me.interrupted) {
        node.classList.remove("ai-thinking");
        node.classList.add("ai-cut");
        if (!shown) node.remove();
        else node.insertAdjacentHTML("beforeend", '<p class="ai-cut-note">已打断，合并你补充的话重新回答</p>');
        return;
      }
      if (ctrl.signal.aborted) {
        node.classList.remove("ai-thinking");
        node.innerHTML = md(shown || "已停止。");
        node.insertAdjacentHTML("beforeend", '<p class="ai-cut-note">已停止</p>');
        if (shown) remember("ai", shown);
        return;
      }
      node.classList.remove("ai-thinking");
      node.classList.add("error");
      node.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
      return;
    } finally {
      if (raf) cancelAnimationFrame(raf);
      if (streaming === me) streaming = null;
      syncSendBtn();
    }
    node.classList.remove("ai-thinking");
    const reply = (result?.reply || shown || "（AI 没返回内容）").trim();
    node.innerHTML = md(reply);
    if (result?.provider === "rules") node.insertAdjacentHTML("beforeend", '<p class="ai-cut-note">没连上 AI，按关键词理解的</p>');
    remember("ai", reply);
    scrollDown();
    const actions = Array.isArray(result?.actions) ? result.actions : [];
    if (!actions.length || mode === "chat") return;
    if (mode === "confirm") return planCard(actions);
    return runActions(actions);
  }

  function describe(a) {
    const kw = a.keyword ? `「${a.keyword}」` : "";
    return (
      {
        collect: `搜${kw}的作品 → 采评论 → AI 挑客户`,
        search_works: `只搜${kw}的作品`,
        collect_comments: "给还没采过的作品采评论",
        score: "AI 把评论池挑一遍客户",
        set_filters: "改筛选条件",
        set_sources: "改数据源",
        nav: `切到「${a.tab}」页`,
        export_leads: "导出客户表格",
        theme: a.mode === "dark" ? "切到暗色" : "切到亮色",
        prepare_send: "带你去客户库（发送要你确认）",
      }[a.type] || a.type
    );
  }

  /** 先确认档：列出要做的事，点「开始」才干 */
  function planCard(actions) {
    const card = document.createElement("div");
    card.className = "ai-card ai-plan";
    card.innerHTML = `<div class="ai-card-h">我准备这样做</div><ol>${actions.map((a) => `<li>${escapeHtml(describe(a))}</li>`).join("")}</ol>
      <div class="ai-card-btns"><button class="primary-btn small" type="button" data-go="1">开始</button><button class="ghost-btn small" type="button" data-go="0">算了</button></div>`;
    body().appendChild(card);
    scrollDown();
    card.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-go]");
      if (!b) return;
      card.querySelectorAll("button").forEach((x) => { x.classList.add("is-done"); x.disabled = true; });
      if (b.dataset.go === "1") {
        card.classList.add("is-go");
        runActions(actions);
      } else {
        card.classList.add("is-cancel");
        bubble("ai", "好，先不动。");
      }
    });
  }

  /** 对话里的任务卡：跟着过程面板实时变 */
  function taskCard(title) {
    const card = document.createElement("div");
    card.className = "ai-card ai-task";
    card.innerHTML = `<div class="ai-card-h"><span class="live"></span><span class="t">${escapeHtml(title)}</span></div>
      <div class="ai-task-steps">${RUN_STEP_NAMES.map((n, i) => `<span data-st="${i}">${n}</span>`).join("")}</div>
      <div class="ai-task-nums"></div><div class="ai-task-feed"></div><div class="ai-task-foot"></div>`;
    body().appendChild(card);
    scrollDown();
    let shownRecent = new Set();
    const off = RunPanel.subscribe((s) => {
      card.querySelectorAll(".ai-task-steps span").forEach((n, i) => (n.className = s.steps[i] || ""));
      card.querySelector(".ai-task-nums").innerHTML = s.stats
        .slice(0, 3)
        .map(([v, l, tone]) => `<span><b class="${tone || ""}">${escapeHtml(String(v))}</b>${escapeHtml(l)}</span>`)
        .join("");
      const feed = card.querySelector(".ai-task-feed");
      for (const item of s.recent) {
        if (shownRecent.has(item)) continue;
        shownRecent.add(item);
        const line = document.createElement("div");
        line.className = "ai-task-line";
        const txt = item.kind === "work" ? `${PLATFORM_LABEL[item.platform] || ""} · ${item.title}` : `${item.who}：${item.text}`;
        line.textContent = item.kind === "judge" && item.hit ? `✦ ${item.score} 分 · ${txt}` : txt;
        stackPush(feed, line, 3);
      }
      card.querySelector(".ai-task-foot").textContent = s.foot || "";
      if (s.status !== "running") {
        card.classList.add(s.status === "error" ? "is-error" : "is-done");
        card.querySelector(".live").className = `live ${s.status === "error" ? "err" : "done"}`;
      }
    });
    return { card, done: () => off() };
  }

  /** 拍板按钮 */
  function decide(card, buttons) {
    const bar = document.createElement("div");
    bar.className = "ai-card-btns";
    buttons.forEach(([label, fn, primary]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = primary ? "primary-btn small" : "ghost-btn small";
      b.textContent = label;
      b.addEventListener("click", () => {
        bar.querySelectorAll("button").forEach((x) => { x.classList.add("is-done"); x.disabled = true; });
        fn();
      });
      bar.appendChild(b);
    });
    card.appendChild(bar);
    scrollDown();
  }

  async function runTask(title, fn, after) {
    const t = taskCard(title);
    let out;
    try {
      out = await fn();
    } catch (error) {
      bubble("ai", `这步没执行成：${error.message}`, "error");
      t.done();
      return;
    }
    t.done();
    if (after) after(t.card, out);
  }

  function pipelineDecision(card) {
    decide(card, [
      ["去客户库看", goLeads, true],
      ["再挑一遍", () => runTask("AI 再挑一遍客户", () => flowScore({}), pipelineDecision)],
      ["先不用", () => bubble("ai", "好，客户都在客户库「待联系」里，想发私信时去那里勾选确认。")],
    ]);
  }

  async function runActions(actions) {
    for (const a of actions) {
      try {
        if (a.type === "collect" || a.type === "search_works") {
          const keyword = String(a.keyword || "").trim();
          if (!keyword) {
            switchTab("works");
            bubble("ai", "你要搜哪个关键词？直接告诉我就行。", "warn");
            return;
          }
          switchTab("works");
          await uiFill("#keywordInput", keyword);
          await applyAiFilters(a);
          const limit = Math.max(1, Math.min(50, Number(a.workLimit) || (a.type === "collect" ? 10 : Number($("#workSearchLimit")?.value) || 20)));
          const limitPerWork = Math.max(5, Math.min(200, Number(a.commentLimit) || Number($("#commentLimit")?.value) || 30));
          uiPress(a.type === "collect" ? "#quickCollectBtn" : "#searchWorksBtn");
          if (a.type === "collect") {
            await runTask(`搜「${keyword}」并挑客户`, () => flowPipeline({ keyword, limit, limitPerWork }), (card, r) => r?.ok && pipelineDecision(card));
          } else {
            await runTask(`搜「${keyword}」的作品`, () => flowSearch({ keyword, adapterId: searchAdapterId(), limit, filters: readWorkFilters() }), (card, done) => {
              const ids = done?.result?.workIds || [];
              if (ids.length)
                decide(card, [
                  ["采这些作品的评论", () => runTask("采评论", () => flowComments({ workIds: ids, limitPerWork }), commentsDecision(ids)), true],
                  ["我自己挑", () => bubble("ai", "好，在作品库里勾选后点「采评论」。")],
                ]);
            });
          }
        } else if (a.type === "collect_comments") {
          const data = await api("/api/works?synced=no&limit=20");
          const ids = (data.works || []).map((w) => w.id);
          if (!ids.length) {
            bubble("ai", "作品库里没有待采评论的作品，先让我搜一批。", "warn");
            continue;
          }
          switchTab("works");
          uiPress("#collectSelectedBtn");
          await runTask(`给 ${ids.length} 篇作品采评论`, () => flowComments({ workIds: ids, limitPerWork: Number(a.commentLimit) || undefined }), commentsDecision(ids));
        } else if (a.type === "score" || a.type === "analyze_latest") {
          switchTab("works");
          await runTask("AI 挑客户", () => flowScore({}), pipelineDecision);
        } else if (a.type === "set_filters") {
          await applyAiFilters(a);
        } else if (a.type === "set_sources") {
          const next = { ...panelSources() };
          for (const p of ["douyin", "xhs"]) if (["tikhub", "local", "off"].includes(a[p])) next[p] = a[p];
          switchTab("works");
          setPanelSources(next);
          bubble("ai", `数据源改好了：${sourcesLabel(next)}。`);
        } else if (a.type === "nav") {
          const tabs = ["home", "works", "comments", "leads", "dm", "monitor", "viral", "settings"];
          switchTab(tabs.includes(a.tab) ? a.tab : "home");
        } else if (a.type === "export_leads") {
          switchTab("leads");
          exportLeadsCsv();
        } else if (a.type === "theme") {
          const dark = document.documentElement.classList.contains("theme-dark");
          if ((a.mode === "dark") !== dark) $("#themeToggle")?.click();
        } else if (a.type === "prepare_send") {
          switchTab("leads");
          bubble("ai", "私信、关注、评论我不会替你发。已带你到客户库，你勾选后点「确认发送」。", "warn");
        }
      } catch (error) {
        bubble("ai", `这步没执行成：${error.message}`, "error");
      }
    }
  }

  function commentsDecision(ids) {
    return (card, done) => {
      if (done?.status === "done" && done.result?.totalInserted)
        decide(card, [
          ["让 AI 挑客户", () => runTask("AI 挑客户", () => flowScore({ workIds: ids }), pipelineDecision), true],
          ["先不用", () => bubble("ai", "好，评论都在评论池里，想挑时跟我说「挑客户」。")],
        ]);
    };
  }

  function bind() {
    const input = $("#aiInput");
    if (!input) return;
    restore();
    let saved = "auto";
    try {
      saved = localStorage.getItem(MODE_KEY) || "auto";
    } catch {}
    setMode(saved);
    $("#aiMode")?.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-mode]");
      if (b) setMode(b.dataset.mode);
    });
    $("#aiSendBtn").addEventListener("click", onSendClick);
    input.addEventListener("keydown", (e) => {
      // 输入法打字时回车是选字，不发送
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (input.value.trim()) onSendClick();
      }
    });
    input.addEventListener("input", autoGrow);
    $("#aiNewChatBtn")?.addEventListener("click", newChat);
    // 快捷指令只填进输入框，不直接发
    $("#aiChips")?.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-fill]");
      if (!b) return;
      const kw = $("#keywordInput")?.value.trim() || state.settings?.industry || "合肥驾校";
      input.value = b.dataset.fill.replace("{kw}", kw);
      autoGrow();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    RunPanel.subscribe(() => syncSendBtn());
    // 面板宽度变了（拖宽、展开）重新对齐档位滑块
    new ResizeObserver(() => moveThumb($("#aiMode"), ".thumb", "button.on", true)).observe($("#aiMode"));
  }

  return { bind, ask, bubble };
})();

RunPanel.bind();
AiChat.bind();
