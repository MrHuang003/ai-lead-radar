/* ============================================================
   过程面板 + AI 助手（工作台后台直连 OpenAI 兼容流式接口）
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

function clipText(t, n) {
  const v = String(t || "");
  return v.length > n ? `${v.slice(0, n)}…` : v;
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
      if (item.hit) {
        div.classList.add("hit");
        div.insertAdjacentHTML("beforeend", `<span class="badge biz sc">意向 ${Number(item.score) || 0}</span>`);
      } else {
        div.classList.add("drop");
        div.insertAdjacentHTML("beforeend", '<span class="badge mute sc">不是客户</span>');
      }
    }, prefersReducedMotion() ? 0 : 500);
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
    if (cur?.drip) clearTimeout(cur.drip);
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
    fit();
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

  /** 面板标题下面那一条横条：每个平台 / 每篇作品 / 每个分片一格，右边写正在干什么 */
  function laneHtml(job, step) {
    if (step === 0) {
      const lanes = Object.entries(job.lanes || {});
      if (!lanes.length) return `<div class="ln"><span class="ln-k">搜作品</span><span class="ln-now">等结果…</span></div>`;
      return lanes
        .map(([p, l]) => {
          const badge =
            l.status === "error"
              ? `<span class="badge crit">没搜到</span>`
              : l.status === "done"
                ? `<span class="badge good">完成</span>`
                : l.paged
                  ? `<span class="badge biz dot">翻页中</span>`
                  : `<span class="badge mute dot">等结果…</span>`;
          const pages = l.paged ? `<span class="pages">${Array.from({ length: 10 }, (_, i) => `<i class="${i < (l.page || 0) ? "on" : ""}"></i>`).join("")}</span>` : "";
          const nums = `<span class="ln-now"><b>${l.paged ? l.page || 0 : "—"}</b>页 · <b>${l.hits || 0}</b>篇命中</span>`;
          return `<div class="ln"><span class="pl-thumb sm ${p === "xhs" ? "xhs" : "dy"}">${p === "xhs" ? "红" : "抖"}</span><span class="ln-k">${escapeHtml(PLATFORM_LABEL[p] || p)}</span>${badge}${nums}${pages}${l.error ? `<span class="ln-now ln-err">${escapeHtml(l.error)}</span>` : ""}</div>`;
        })
        .join("");
    }
    if (step === 1) {
      const works = Array.isArray(job.works) ? job.works : [];
      const cls = { done: "ok", running: "is-run", failed: "bad" };
      const cells = works.slice(0, 40).map((w) => `<i class="${cls[w.status] || ""}" title="${escapeHtml(w.title || "")}"></i>`).join("");
      const running = works.filter((w) => w.status === "running");
      const now = running.length
        ? `在采：${running.map((w) => `${clipText(w.title, 14)}${w.page ? ` 第 ${w.page} 页` : ""}`).join("、")}`
        : works.length && works.every((w) => w.status === "done" || w.status === "failed")
          ? "这批作品都采完了"
          : "等下一篇…";
      const mode = job.logs?.[0]?.message?.includes("并发") ? "并发" : "单路";
      return `<div class="ln"><span class="ln-k">逐篇</span><span class="badge biz dot">${mode}</span><span class="chunk">${cells}</span><span class="ln-now">${escapeHtml(now)}</span></div>`;
    }
    const ch = job.chunks || { total: 0, done: 0, failed: 0, running: [] };
    const total = Math.min(ch.total || 0, 40);
    const cells = Array.from({ length: total }, (_, i) => {
      const c = i < ch.done + ch.failed ? "ok" : i < ch.done + ch.failed + ch.running.length ? "is-run" : "";
      return `<i class="${c}"></i>`;
    }).join("");
    const now = ch.running.length ? `正在判第 ${ch.running.map((i) => i + 1).join("、")} 片` : ch.total ? (ch.done + ch.failed >= ch.total ? "分片都判完了" : "等下一片…") : "先过滤同行和广告…";
    return `<div class="ln"><span class="ln-k">分片</span><span class="badge biz dot">每片 60 条</span><span class="chunk">${cells}</span><span class="ln-now">${escapeHtml(now)}</span></div>`;
  }

  /** 面板整块放进一屏：评论列表的高度 = 屏幕高度 − 面板上边的位置 − 面板其余部分 */
  function fit() {
    const panel = el();
    if (!panel || panel.classList.contains("hidden") || panel.classList.contains("is-mini")) return;
    const feed = panel.querySelector(".run-feed");
    if (!feed) return;
    const top = panel.getBoundingClientRect().top + window.scrollY;
    const rest = panel.offsetHeight - feed.offsetHeight;
    const h = Math.round(window.innerHeight - top - rest - 16);
    panel.style.setProperty("--run-feed-h", `${Math.max(220, Math.min(560, h))}px`);
  }
  window.addEventListener("resize", () => cur && fit());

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
    fit();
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
    try {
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
    } catch (error) {
      cur.jobId = null;
      cur.stepState[step] = "err";
      renderSteps();
      finish({ ok: false, line: error?.message || "启动任务失败" });
      return { status: "error", error: error?.message || "启动任务失败" };
    }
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
    if (cur.jobId) {
      await api(`/api/jobs/${cur.jobId}/cancel`, { method: "POST" }).catch(() => {});
    } else {
      finish({ ok: true, line: "已停止。" });
    }
    emit();
  }

  function fold(mini) {
    el().classList.toggle("is-mini", mini);
    if (!mini) fit();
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

async function flowScoreStep({ workIds = [], commentIds = [] } = {}) {
  return RunPanel.runStep(2, () => api("/api/pipeline/score", { method: "POST", body: { workIds, commentIds, chunkSize: 60 } }));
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
  const short = done.result?.short ? `（要 ${done.result.target} 篇，精准的只有这么多，没凑数）` : "";
  RunPanel.finish({
    line: `入库 ${n} 篇作品${short}。下一步：勾选要采的作品，点「采评论」。`,
    mini: `入库 ${n} 篇作品`,
    next: n ? { label: "采这些作品的评论", run: () => flowComments({ workIds: done.result.workIds }) } : null,
  });
  return done;
}

/** 给指定作品采评论 */
async function flowComments({ workIds, adapterId = searchAdapterId(), limitPerWork, filters } = {}) {
  RunPanel.start({ title: `给 ${workIds.length} 篇作品采评论`, steps: [1] });
  const done = await flowCommentsStep({ workIds, adapterId, limitPerWork: limitPerWork || (typeof panelCommentLimit === "function" ? panelCommentLimit() : 30), filters: filters || readCommentFilters() });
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
async function flowScore({ workIds = [], commentIds = [], slot = "works" } = {}) {
  RunPanel.start({ title: "AI 正在挑客户", steps: [2], slot });
  const done = await flowScoreStep({ workIds, commentIds });
  if (!done) return RunPanel.finish({ line: "已停止，没判完的评论下次接着判。" }), null;
  if (done.status === "error") {
    RunPanel.finish({ ok: false, line: done.error || "挑客户失败" });
    return done;
  }
  const r = done.result || {};
  await loadState();
  loadComments();
  if (r.failedChunks > 0 && !r.scoredComments) {
    const firstErr = r.errors?.[0]?.error || "模型调用全部失败，请检查账号登录或切换打分模型";
    const errLine = `AI 打分全部失败（${r.failedChunks} 片未判成，评论保留待筛选可重跑）：${firstErr}`;
    RunPanel.finish({ ok: false, line: errLine });
    toast(errLine, "error");
    return done;
  }
  const failHint = r.failedChunks ? `（另有 ${r.failedChunks} 片失败已保留待筛选）` : "";
  RunPanel.finish({
    line: `判了 ${r.scoredComments || 0} 条，过滤噪音 ${r.filteredNoise || 0} 条，${r.addedLeads ? `挑出 ${r.addedLeads} 位客户，已放进客户库「待联系」。` : "这批评论里没有意向客户。"}${failHint}`,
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
  const c = await flowCommentsStep({ workIds, adapterId, limitPerWork: limitPerWork || (typeof panelCommentLimit === "function" ? panelCommentLimit() : 30), filters: commentFilters || readCommentFilters() });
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
  const OLD_HISTORY_KEY = "aiChatHistory";
  const CONV_KEY = "aiChatConvId";
  const SLASH = [
    ["/搜", "搜作品并挑客户", () => `搜「${$("#keywordInput")?.value.trim() || state.settings?.industry || "关键词"}」最近一周的视频并挑客户`],
    ["/挑", "把评论池挑一遍客户", () => "把评论池里还没判过的评论挑一遍客户"],
    ["/战况", "今天干了多少", () => "今天战况怎么样？"],
    ["/私信", "给今天先发的客户写私信稿", () => "给今天先发的客户各写一条私信草稿，写在回复里给我看"],
    ["/导出", "导出客户表格", () => "把客户导出成表格"],
  ];
  let convId = "";
  let messages = []; // { role, text, files, note, at }
  let streaming = null; // { ctrl, userText, node, interrupted }
  let atts = []; // 待发的附件 { name, kind, size, text, rows, dataUrl }
  const csvStore = new Map(); // 发过的评论表格全文：import_csv 时用
  let slashIdx = 0;
  let saveTimer = null;

  const body = () => $("#aiBody");
  const nearBottom = () => {
    const b = body();
    return b.scrollHeight - b.scrollTop - b.clientHeight < 80;
  };
  const scrollDown = (force = true) => {
    const b = body();
    if (b && (force || nearBottom())) b.scrollTop = b.scrollHeight;
  };
  const newId = () => `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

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

  const fileChips = (files) =>
    files?.length ? `<div class="ai-msg-files">${files.map((f) => `<span>${escapeHtml(f)}</span>`).join("")}</div>` : "";

  function bubble(role, text = "", tone = "", files = []) {
    const node = document.createElement("div");
    node.className = `ai-msg ${role === "user" ? "ai-msg-user" : "ai-msg-ai"}${tone ? ` ${tone}` : ""}`;
    node.innerHTML = role === "user" ? `${text ? `<p>${escapeHtml(text)}</p>` : ""}${fileChips(files)}` : md(text);
    body().appendChild(node);
    scrollDown();
    return node;
  }

  /** AI 回复下面的「复制 / 重新回答」 */
  function addMeta(node, reply, userText) {
    const meta = document.createElement("div");
    meta.className = "ai-msg-meta";
    meta.innerHTML = `<button type="button" data-meta="copy">复制</button>${userText ? '<button type="button" data-meta="redo">重新回答</button>' : ""}`;
    meta.addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-meta]");
      if (!b) return;
      if (b.dataset.meta === "copy") {
        try {
          await navigator.clipboard.writeText(reply);
          b.textContent = "已复制";
          setTimeout(() => (b.textContent = "复制"), 1200);
        } catch {
          toast("复制失败，手动选中文字复制", "error");
        }
      } else if (!streaming) {
        meta.remove();
        ask(userText, { silentUser: true });
      }
    });
    node.after(meta);
  }

  /* ---------- 会话：存在 data/conversations/，刷新也不丢 ---------- */
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (!messages.length) return;
      if (!convId) convId = newId();
      try {
        localStorage.setItem(CONV_KEY, convId);
      } catch {}
      await api(`/api/conversations/${convId}`, { method: "PUT", body: { messages } }).catch(() => {});
    }, 400);
  }

  function remember(role, text, extra = {}) {
    if (!text && !extra.files?.length) return;
    messages.push({ role, text: String(text || "").slice(0, 8000), files: extra.files || [], note: extra.note || "", at: new Date().toISOString() });
    persist();
  }

  function clearBody() {
    [...body().children].forEach((n) => {
      if (!n.classList.contains("ai-welcome")) n.remove();
    });
  }

  function renderMessages() {
    clearBody();
    messages.forEach((m) => {
      const n = bubble(m.role, m.text, "", m.files);
      if (m.note) n.insertAdjacentHTML("beforeend", `<p class="ai-cut-note">${escapeHtml(m.note)}</p>`);
    });
    scrollDown();
  }

  async function loadConv(id) {
    try {
      const { conversation } = await api(`/api/conversations/${id}`);
      convId = conversation.id;
      messages = conversation.messages || [];
      try {
        localStorage.setItem(CONV_KEY, convId);
      } catch {}
      renderMessages();
      return true;
    } catch {
      return false;
    }
  }

  function newChat() {
    if (streaming) stopNow();
    convId = "";
    messages = [];
    atts = [];
    renderTray();
    try {
      localStorage.removeItem(CONV_KEY);
    } catch {}
    clearBody();
    closeHist();
    $("#aiInput").focus();
  }

  async function restore() {
    let id = "";
    try {
      id = localStorage.getItem(CONV_KEY) || "";
    } catch {}
    if (id && (await loadConv(id))) return;
    // 老版本只存在浏览器里的一段对话：搬成第一段会话
    try {
      const old = JSON.parse(localStorage.getItem(OLD_HISTORY_KEY) || "[]");
      if (Array.isArray(old) && old.length) {
        messages = old.map((h) => ({ role: h.role === "user" ? "user" : "ai", text: String(h.text || ""), files: [], note: "", at: new Date().toISOString() }));
        renderMessages();
        persist();
        localStorage.removeItem(OLD_HISTORY_KEY);
      }
    } catch {}
  }

  /* ---------- 历史会话浮层（方案 B：常驻淡圆勾选 + 顶条切换 + 统一确认弹窗） ---------- */
  const HIST_CHECK_SVG = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.2 6.3 4.8 8.8 9.8 3.4"/></svg>`;
  const HIST_TRASH_SVG = `<svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14"/></svg>`;
  let histItems = [];
  let histLoaded = false;
  let histReqSeq = 0;
  const histSelected = new Set();
  let confirmResolver = null;

  function ensureConfirmModal() {
    let modal = $("#aiConfirmModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "aiConfirmModal";
    modal.className = "ai-confirm-backdrop hidden";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "aiConfirmTitle");
    modal.innerHTML = `
      <div class="ai-confirm-card">
        <div class="ai-confirm-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14"/><path d="M10 11v6M14 11v6"/>
          </svg>
        </div>
        <h3 id="aiConfirmTitle">确认删除历史对话？</h3>
        <p id="aiConfirmDesc">删除后这些历史记录会从本机永久移除，无法恢复。</p>
        <div class="ai-confirm-list" id="aiConfirmList"></div>
        <div class="ai-confirm-acts">
          <button type="button" class="ai-confirm-cancel" data-confirm="cancel">取消</button>
          <button type="button" class="ai-confirm-ok" data-confirm="ok">确认删除</button>
        </div>
      </div>`;
    modal.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target === modal || e.target.closest('[data-confirm="cancel"]')) resolveConfirm(false);
      else if (e.target.closest('[data-confirm="ok"]')) resolveConfirm(true);
    });
    document.body.appendChild(modal);
    return modal;
  }

  function resolveConfirm(yes) {
    const modal = $("#aiConfirmModal");
    if (modal) modal.classList.add("hidden");
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn(yes);
    }
  }

  function askDeleteConfirm(items) {
    const modal = ensureConfirmModal();
    const n = items.length;
    $("#aiConfirmTitle").textContent = n === 1 ? "确认删除这段对话？" : `确认删除这 ${n} 段对话？`;
    $("#aiConfirmDesc").textContent = "删除后这些历史记录会从本机永久移除，无法恢复。";
    const okBtn = modal.querySelector('[data-confirm="ok"]');
    okBtn.textContent = n === 1 ? "删除" : `删除（${n}）`;
    const preview = items.slice(0, 3).map((it) => `<span>· ${escapeHtml(it.title || "新对话")}</span>`).join("");
    const more = n > 3 ? `<small>等共 ${n} 段对话</small>` : "";
    $("#aiConfirmList").innerHTML = preview + more;
    modal.classList.remove("hidden");
    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  function closeHist() {
    const h = $("#aiHist");
    if (!h || h.classList.contains("hidden")) return;
    h.classList.add("hidden");
    histSelected.clear();
    $("#aiHistBtn").classList.remove("on");
    $("#aiHistBtn").setAttribute("aria-expanded", "false");
  }

  function renderHist() {
    const h = $("#aiHist");
    if (!h) return;
    // 清理已不存在的选中项
    const validIds = new Set(histItems.map((c) => c.id));
    for (const id of [...histSelected]) {
      if (!validIds.has(id)) histSelected.delete(id);
    }
    const selCount = histSelected.size;
    const allSelected = histItems.length > 0 && selCount === histItems.length;
    h.classList.toggle("has-sel", selCount > 0);

    const topHtml = selCount > 0
      ? `<div class="ai-hist-top sel-mode">
          <button class="ai-hist-btn sub ai-hist-clear" type="button" data-hist-clear="1" title="取消选择" aria-label="取消选择">✕</button>
          <span class="ai-hist-count">已选 ${selCount} 条</span>
          <button class="ai-hist-btn" type="button" data-hist-all="1">${allSelected ? "全不选" : "全选"}</button>
          <button class="ai-hist-btn danger" type="button" data-hist-batch-del="1">删除</button>
        </div>`
      : `<div class="ai-hist-top">
          <button class="ai-hist-btn" type="button" data-hist-new="1">＋ 新对话</button>
          ${histItems.length ? `<button class="ai-hist-btn sub" type="button" data-hist-all="1">全选</button>` : ""}
        </div>`;

    const rows = histItems
      .map((c) => {
        const checked = histSelected.has(c.id);
        const on = c.id === convId && !checked;
        return `<div class="ai-hist-row${on ? " on" : ""}${checked ? " checked" : ""}" data-hist-id="${escapeHtml(c.id)}"><button class="ai-hist-chk" type="button" data-hist-chk="${escapeHtml(c.id)}" aria-label="选中这段对话" aria-pressed="${checked ? "true" : "false"}">${HIST_CHECK_SVG}</button><span class="t">${escapeHtml(c.title)}</span><small>${escapeHtml(fmtDate(c.updatedAt))}</small><button class="ai-hist-del" type="button" data-hist-del="${escapeHtml(c.id)}" title="删除这段对话" aria-label="删除">${HIST_TRASH_SVG}</button></div>`;
      })
      .join("");
    h.innerHTML = `${topHtml}<div class="ai-hist-list">${rows || '<div class="ai-hist-empty"><b>还没有历史对话</b><span>发第一句话后会自动保存，下次点开秒出列表</span></div>'}</div>`;
  }

  async function openHist({ forceReload = false } = {}) {
    const h = $("#aiHist");
    h.classList.remove("hidden");
    $("#aiHistBtn").classList.add("on");
    $("#aiHistBtn").setAttribute("aria-expanded", "true");
    const seq = ++histReqSeq;
    // 已经拉过一次时先秒出缓存（空态直接显示「还没有历史对话」），后台静默刷新，避免每次闪「读取中…」
    if (histLoaded && !forceReload) {
      renderHist();
    } else {
      h.innerHTML = `<div class="ai-hist-top"><button class="ai-hist-btn" type="button" data-hist-new="1">＋ 新对话</button></div><div class="ai-hist-list"><div class="ai-hist-empty">读取中…</div></div>`;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("超时")), 5000);
    try {
      const { conversations } = await api("/api/conversations", { signal: ctrl.signal });
      if (seq !== histReqSeq) return;
      histItems = Array.isArray(conversations) ? conversations : [];
      histLoaded = true;
      if (!h.classList.contains("hidden")) renderHist();
    } catch (error) {
      if (seq !== histReqSeq) return;
      if (histLoaded && !forceReload) return;
      const msg = ctrl.signal.aborted ? "读取历史超时，已停止等待" : `没读到历史：${error.message}`;
      h.innerHTML = `<div class="ai-hist-top"><button class="ai-hist-btn" type="button" data-hist-new="1">＋ 新对话</button></div><div class="ai-hist-list"><div class="ai-hist-empty"><b>${escapeHtml(msg)}</b><button type="button" class="ai-hist-retry" data-hist-retry="1">重新读取</button></div></div>`;
    } finally {
      clearTimeout(timer);
    }
  }

  async function deleteHistItems(targets) {
    if (!targets.length) return;
    const confirmed = await askDeleteConfirm(targets);
    if (!confirmed) return;
    const ids = targets.map((t) => t.id);
    const h = $("#aiHist");
    ids.forEach((id) => {
      const row = h?.querySelector(`.ai-hist-row[data-hist-id="${CSS.escape(id)}"]`);
      if (row) row.classList.add("removing");
    });
    try {
      if (ids.length === 1) {
        await api(`/api/conversations/${ids[0]}`, { method: "DELETE" });
      } else {
        await api("/api/conversations/batch-delete", { method: "POST", body: { ids } });
      }
      const delSet = new Set(ids);
      histItems = histItems.filter((c) => !delSet.has(c.id));
      ids.forEach((id) => histSelected.delete(id));
      if (delSet.has(convId)) {
        if (streaming) stopNow();
        convId = "";
        messages = [];
        atts = [];
        renderTray();
        try {
          localStorage.removeItem(CONV_KEY);
        } catch {}
        clearBody();
      }
      renderHist();
      toast(`已删除 ${ids.length} 段历史对话`);
    } catch (error) {
      ids.forEach((id) => {
        const row = h?.querySelector(`.ai-hist-row[data-hist-id="${CSS.escape(id)}"]`);
        if (row) row.classList.remove("removing");
      });
      toast(`没删成：${error.message}`, "error");
    }
  }

  /* ---------- 附件：点 +、粘贴截图、拖进来 ---------- */
  const TEXT_EXT = /\.(txt|md|json|log)$/i;
  const CSV_EXT = /\.(csv|tsv)$/i;
  const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

  /** 图片缩到最长边 1600、转成 JPEG，避免请求太大 */
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("图片读不出来"));
      };
      img.src = url;
    });
  }

  async function addFiles(fileList) {
    const files = [...(fileList || [])].filter(Boolean);
    for (const f of files) {
      if (atts.length >= 6) {
        toast("一次最多带 6 个附件", "warn");
        break;
      }
      const isImage = /^image\/(png|jpe?g|webp|gif)$/i.test(f.type || "");
      const name = f.name || (isImage ? `截图-${new Date().toLocaleTimeString().replace(/:/g, "")}.png` : "未命名文件");
      try {
        if (isImage) {
          if (f.size > 15 * 1048576) throw new Error("图片超过 15 MB");
          if (atts.filter((a) => a.kind === "image").length >= 3) throw new Error("一次最多 3 张图片");
          const dataUrl = await shrinkImage(f);
          atts.push({ name, kind: "image", size: f.size, dataUrl });
        } else if (CSV_EXT.test(name) || TEXT_EXT.test(name) || /^text\//.test(f.type || "")) {
          if (f.size > 5 * 1048576) throw new Error("文件超过 5 MB");
          const text = await f.text();
          const csv = CSV_EXT.test(name);
          const rows = csv ? Math.max(0, text.split(/\r?\n/).filter((l) => l.trim()).length - 1) : 0;
          atts.push({ name, kind: csv ? "csv" : "text", size: f.size, text, rows });
        } else {
          throw new Error("暂时只认 CSV 表格、截图和文字文件；Excel 请另存为 CSV");
        }
      } catch (error) {
        toast(`「${name}」没加上：${error.message}`, "error");
      }
    }
    renderTray();
  }

  function renderTray() {
    const tray = $("#aiTray");
    if (!atts.length) {
      tray.classList.add("hidden");
      tray.innerHTML = "";
      syncBusy();
      return;
    }
    tray.classList.remove("hidden");
    tray.innerHTML = atts
      .map((a, i) => {
        const ico = a.kind === "image" ? `<img src="${a.dataUrl}" alt="" />` : `<span class="ico">${a.kind === "csv" ? "表" : "文"}</span>`;
        const sub = a.kind === "csv" ? `${a.rows} 行` : fmtSize(a.size);
        return `<span class="ai-att">${ico}<span class="nm" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span><small>${escapeHtml(sub)}</small><button type="button" data-att-rm="${i}" title="去掉" aria-label="去掉 ${escapeHtml(a.name)}">×</button></span>`;
      })
      .join("");
    syncBusy();
  }

  /* ---------- 忙碌状态：回复或干活时，右边出现「打断」 ---------- */
  function syncBusy() {
    const busy = Boolean(streaming) || RunPanel.running;
    const hasText = Boolean($("#aiInput").value.trim()) || atts.length > 0;
    const comp = $("#aiComposer");
    comp.classList.toggle("is-busy", busy);
    comp.classList.toggle("has-text", hasText);
    $("#aiBusyTip").textContent = streaming ? "AI 正在回复" : RunPanel.running ? "正在干活" : "";
    const send = $("#aiSendBtn");
    send.title = busy ? "打断并发送（Enter）" : "发送（Enter）";
    send.setAttribute("aria-label", busy ? "打断并发送" : "发送");
    $("#aiStopBtn").title = streaming ? "打断回复（Esc）" : "停止干活（Esc）";
    if (busy !== lastBusy) {
      if (lastBusy !== null) busy ? flyOff() : landBack();
      lastBusy = busy;
    }
  }

  /* ---------- 发送键「箭头起飞」：进回复中箭头上飞淡出、方块弹出；结束时箭头从下面落回 ---------- */
  let lastBusy = null;
  const EASE_OUT = "cubic-bezier(.22,1,.36,1)";
  const EASE_SPRING = "cubic-bezier(.34,1.56,.64,1)";
  function flyOff() {
    if (prefersReducedMotion()) return;
    const stop = $("#aiStopBtn");
    const arrow = $("#aiSendBtn svg")?.cloneNode(true);
    const square = stop.querySelector("svg");
    if (square) square.animate([{ transform: "scale(.2)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 340, delay: 120, easing: EASE_SPRING, fill: "backwards" });
    if (!arrow) return;
    // 两个键是分开的：复制一份箭头放进停止键里播上飞，播完删掉
    arrow.classList.add("ai-fly-arrow");
    stop.appendChild(arrow);
    const a = arrow.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(-22px)", opacity: 0 }], { duration: 340, easing: EASE_OUT, fill: "forwards" });
    a.onfinish = a.oncancel = () => arrow.remove();
    setTimeout(() => arrow.remove(), 600); // 标签页在后台时动画会停，到点也删掉
  }
  function landBack() {
    if (prefersReducedMotion()) return;
    $("#aiSendBtn svg")?.animate([{ transform: "translateY(16px)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }], { duration: 360, easing: EASE_OUT });
  }

  function autoGrow() {
    const input = $("#aiInput");
    input.style.height = "auto";
    input.style.height = `${Math.min(140, Math.max(40, input.scrollHeight))}px`;
    syncBusy();
    syncSlash();
  }

  /** 打断：停住正在说的这一轮，已经说出来的话留着 */
  function stopNow() {
    if (streaming) streaming.ctrl.abort();
    else if (RunPanel.running) RunPanel.stop();
    const comp = $("#aiComposer");
    comp.classList.remove("cut-flash");
    void comp.offsetWidth;
    comp.classList.add("cut-flash");
  }

  async function onSend() {
    const input = $("#aiInput");
    const text = input.value.trim();
    if (!text && !atts.length) return;
    const files = atts.splice(0);
    input.value = "";
    renderTray();
    autoGrow();
    closeSlash();
    const names = files.map((f) => f.name);
    files.filter((f) => f.kind === "csv").forEach((f) => csvStore.set(f.name, f.text));
    // 正在回复时发出去 = 打断并发送：停下这一轮，把原话和新的一句合在一起重发
    if (streaming) {
      const prev = streaming.userText;
      streaming.interrupted = true;
      stopNow();
      bubble("user", text, "", names);
      remember("user", text, { files: names });
      return ask(`${prev}\n（补充）${text}`, { silentUser: true, files });
    }
    bubble("user", text, "", names);
    remember("user", text, { files: names });
    return ask(text || "看一下我发的附件", { silentUser: true, files });
  }

  async function ask(text, { silentUser = false, files = [] } = {}) {
    const node = bubble("ai", "");
    node.classList.add("ai-thinking");
    node.innerHTML = '<p><i></i><i></i><i></i><span class="sr-only">正在想</span></p>';
    const ctrl = new AbortController();
    const me = { ctrl, userText: text, node, interrupted: false };
    streaming = me;
    syncBusy();
    let shown = "";
    let raf = 0;
    const paint = () => {
      raf = 0;
      const stick = nearBottom();
      node.innerHTML = md(shown);
      if (stick) scrollDown();
    };
    let result = null;
    // 不带本轮刚记下的这句，免得重复
    const past = messages.slice(silentUser ? -9 : -8, silentUser ? -1 : undefined).map((m) => ({ role: m.role, text: m.text }));
    if (!silentUser) remember("user", text);
    const attachments = files.map((f) =>
      f.kind === "image" ? { name: f.name, kind: "image", dataUrl: f.dataUrl } : { name: f.name, kind: f.kind, text: f.text.slice(0, 6000), rows: f.rows },
    );
    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text, history: past, attachments }),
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
            if (node.classList.contains("ai-thinking")) {
              node.classList.remove("ai-thinking");
              node.classList.add("ai-streaming");
            }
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
      if (raf) cancelAnimationFrame(raf);
      node.classList.remove("ai-thinking", "ai-streaming");
      if (ctrl.signal.aborted) {
        // 打断：已经说出来的留着，打一个「已打断」的标，收一下
        if (!shown) {
          node.classList.add("ai-cut-empty");
          setTimeout(() => node.remove(), 220);
        } else {
          node.innerHTML = md(shown);
          node.classList.add("ai-cut");
          node.insertAdjacentHTML("afterbegin", `<span class="ai-cut-tag">${me.interrupted ? "已打断，合并你补充的话重新回答" : "已打断，保留了前面这段"}</span>`);
          // 打断并重发时新用户消息已记入历史，不再把截断旧文本倒序塞到新消息之后
          if (!me.interrupted) remember("ai", shown, { note: "已打断" });
        }
        return;
      }
      node.classList.add("error");
      const msg = typeof window.humanizeError === "function" ? window.humanizeError(error, "对话连接中断，请重试") : error.message;
      node.innerHTML = `<p>${escapeHtml(msg)}</p>`;
      return;
    } finally {
      if (streaming === me) streaming = null;
      syncBusy();
    }
    if (raf) cancelAnimationFrame(raf);
    node.classList.remove("ai-thinking", "ai-streaming");
    const reply = (result?.reply || shown || "（AI 没返回内容）").trim();
    node.innerHTML = md(reply);
    const note = result?.provider === "rules" ? "没连上 AI，按关键词理解的" : result?.note || "";
    if (note) node.insertAdjacentHTML("beforeend", `<p class="ai-cut-note">${escapeHtml(note)}</p>`);
    remember("ai", reply, { note });
    addMeta(node, reply, text);
    scrollDown(false);
    const actions = Array.isArray(result?.actions) ? result.actions : [];
    if (actions.length) return runActions(actions);
  }

  /* ---------- / 常用指令 ---------- */
  function closeSlash() {
    $("#aiSlash").classList.add("hidden");
  }
  function syncSlash() {
    const v = $("#aiInput").value;
    const box = $("#aiSlash");
    if (!v.startsWith("/") || v.includes(" ") || v.includes("\n")) return closeSlash();
    const q = v.slice(1);
    // 指令名对得上的排前面，说明里带这个字的排后面
    const byKey = SLASH.filter(([k]) => !q || k.slice(1).startsWith(q));
    const byDesc = q ? SLASH.filter(([k, d]) => !byKey.some(([x]) => x === k) && d.includes(q)) : [];
    const list = [...byKey, ...byDesc];
    if (!list.length) return closeSlash();
    slashIdx = Math.min(slashIdx, list.length - 1);
    box.innerHTML = list
      .map(([k, d], i) => `<button type="button" role="option" class="${i === slashIdx ? "on" : ""}" data-slash="${escapeHtml(k)}"><code>${escapeHtml(k)}</code>${escapeHtml(d)}<small>回车填入</small></button>`)
      .join("");
    box.classList.remove("hidden");
  }
  function pickSlash(key) {
    const hit = SLASH.find(([k]) => k === key);
    if (!hit) return;
    const input = $("#aiInput");
    input.value = hit[2]();
    closeSlash();
    autoGrow();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  /* ---------- 输入框左下角的模型小胶囊：好读的短名，点开直接换对话用的模型 ---------- */
  const MODEL_TAIL = new Set(["max", "latest", "preview", "chat", "instruct"]);
  const MODEL_WORD = { doubao: "豆包", deepseek: "DeepSeek", kimi: "Kimi", glm: "GLM", gpt: "GPT", qwen: "Qwen", mimo: "MiMo", claude: "Claude", gemini: "Gemini" };
  /** 「trae-cn/DeepSeek-V4-Pro-max」→「DeepSeek V4 Pro」，「kimi-k3-max」→「Kimi K3」 */
  function prettyModel(id) {
    const parts = String(id || "").split("/").pop().split(/[-_\s]+/).filter(Boolean);
    while (parts.length > 1 && MODEL_TAIL.has(parts[parts.length - 1].toLowerCase())) parts.pop();
    return parts
      .map((p) => MODEL_WORD[p.toLowerCase()] || (/^[a-z]\d/i.test(p) ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))
      .join(" ");
  }
  const modelChannel = (id) => (String(id).includes("/") ? String(id).split("/")[0] : "");
  const CLI_MODEL_MODES = new Set(["codebuddy", "qwen", "kimi"]);
  const apiMode = (s) => !["codebuddy", "qwen", "kimi", "antigravity", "codex", "claude", "ollama", "rules"].includes(s?.aiMode || "auto");
  const REASON_EFFORTS = [
    ["auto", "自动", "按模型默认"],
    ["none", "关", "最快，不思考"],
    ["low", "低", "轻度推理"],
    ["medium", "中", "日常均衡"],
    ["high", "高", "深度推理"],
  ];
  const EFFORT_SHORT = { auto: "", none: "关", low: "低", medium: "中", high: "高" };
  const curEffort = (s = state.settings) => {
    const v = String(s?.reasoningEffort || "auto").toLowerCase();
    return v in EFFORT_SHORT ? v : "auto";
  };
  let modelList = null;
  let modelSubEl = null;
  let subHoverTimer = 0;
  let subCloseTimer = 0;
  let subTarget = null; // { model, kind: "api" | "cli", row }
  let menuMainHtml = "";

  function ensureModelSub() {
    if (modelSubEl) return modelSubEl;
    modelSubEl = document.createElement("div");
    modelSubEl.id = "aiModelSub";
    modelSubEl.className = "ai-model-sub hidden";
    modelSubEl.setAttribute("role", "menu");
    modelSubEl.setAttribute("aria-label", "选择思考强度");
    document.body.appendChild(modelSubEl);
    modelSubEl.addEventListener("mouseenter", () => clearTimeout(subCloseTimer));
    modelSubEl.addEventListener("mouseleave", () => scheduleCloseSub());
    modelSubEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const opt = e.target.closest("[data-sub-effort]");
      if (!opt || !subTarget) return;
      pickModelWithEffort(subTarget.model, subTarget.kind, opt.dataset.subEffort);
    });
    return modelSubEl;
  }

  function closeModelSub() {
    clearTimeout(subHoverTimer);
    clearTimeout(subCloseTimer);
    subTarget = null;
    if (modelSubEl) modelSubEl.classList.add("hidden");
    $("#aiModelMenu")?.querySelectorAll(".ai-model-opt.sub-open").forEach((el) => el.classList.remove("sub-open"));
  }

  function scheduleCloseSub() {
    clearTimeout(subHoverTimer);
    clearTimeout(subCloseTimer);
    subCloseTimer = setTimeout(() => closeModelSub(), 180);
  }

  function renderSubOptions(model, kind) {
    const s = state.settings || {};
    const activeModel = kind === "cli" ? s.cliModel || "" : s.apiModel || "";
    const isCurModel = model === activeModel;
    const eff = curEffort(s);
    return REASON_EFFORTS.map(([k, label, desc]) => {
      const on = isCurModel && eff === k;
      return `<button type="button" role="menuitemradio" class="ai-model-sub-opt${on ? " on" : ""}" aria-checked="${on}" data-sub-effort="${k}" data-sub-model="${escapeHtml(model)}" data-sub-kind="${kind}"><span class="lb">${escapeHtml(label)}</span><small>${escapeHtml(desc)}</small></button>`;
    }).join("");
  }

  function openModelSub(row, { inlineOnly = false } = {}) {
    if (!row) return;
    const model = row.dataset.cliModel || row.dataset.model || "";
    const kind = row.dataset.cliModel ? "cli" : "api";
    if (!model) return;
    clearTimeout(subCloseTimer);
    const menu = $("#aiModelMenu");
    if (!menu || menu.classList.contains("hidden")) return;
    const menuRect = menu.getBoundingClientRect();
    const subW = 196;

    // 窄屏或左侧放不下二级卡时，切入菜单内二级视图（带「← 返回模型」）避免溢出屏幕
    if (inlineOnly || menuRect.left < subW + 14) {
      closeModelSub();
      subTarget = { model, kind, row: null };
      menu.innerHTML =
        `<div class="ai-model-sub-nav"><button type="button" class="ai-model-sub-back" data-sub-back="1">‹ 返回模型</button><span class="ai-model-sub-title" title="${escapeHtml(model)}">${escapeHtml(prettyModel(model))}</span></div>` +
        `<div class="ai-model-sub-h">思考强度（推理深度）</div>` +
        `<div class="ai-model-sub-list">${renderSubOptions(model, kind)}</div>`;
      return;
    }

    const sub = ensureModelSub();
    subTarget = { model, kind, row };
    menu.querySelectorAll(".ai-model-opt.sub-open").forEach((el) => el.classList.toggle("sub-open", el === row));
    sub.innerHTML =
      `<div class="ai-model-sub-h" title="${escapeHtml(model)}">${escapeHtml(prettyModel(model))} · 思考强度</div>` +
      `<div class="ai-model-sub-list">${renderSubOptions(model, kind)}</div>`;
    sub.classList.remove("hidden");
    const rowRect = row.getBoundingClientRect();
    const subH = sub.offsetHeight || 208;
    const left = Math.max(8, Math.round(menuRect.left - subW - 6));
    const top = Math.max(10, Math.min(window.innerHeight - subH - 10, Math.round(rowRect.top - 8)));
    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;
  }

  function syncModelName() {
    const s = state.settings;
    const el = $("#aiModelName");
    if (!el || !s) return;
    const mode = s.aiMode || "auto";
    const baseName =
      mode === "codebuddy"
        ? prettyModel(s.cliModel) || "WorkBuddy"
        : mode === "qwen"
          ? prettyModel(s.cliModel) || "通义千问"
          : mode === "kimi"
            ? prettyModel(s.cliModel) || "Kimi"
            : mode === "ollama"
              ? prettyModel(s.ollamaModel) || "Ollama"
              : mode === "antigravity"
                ? "Antigravity"
                : mode === "codex"
                  ? "Codex"
                  : mode === "claude"
                    ? "Claude"
                    : mode === "rules"
                      ? "关键词规则"
                      : prettyModel(s.apiModel) || "没选模型";
    const eff = curEffort(s);
    const effTag = (apiMode(s) || CLI_MODEL_MODES.has(mode) || mode === "antigravity") && EFFORT_SHORT[eff] ? ` · ${EFFORT_SHORT[eff]}` : "";
    const name = `${baseName}${effTag}`;
    if (el.textContent !== name) el.textContent = name;
    const vd = $("#aiModelVd");
    if (vd && typeof modelVendor === "function") {
      const target = apiMode(s) ? s.apiModel || "" : CLI_MODEL_MODES.has(mode) ? s.cliModel || mode : mode;
      const [k, , t] = modelVendor(target);
      vd.className = `vd ${k}`;
      vd.textContent = t;
    }
    const effDesc = REASON_EFFORTS.find(([k]) => k === eff)?.[1] || "自动";
    $("#aiModelBtn").title =
      apiMode(s) || CLI_MODEL_MODES.has(mode)
        ? `对话模型：${apiMode(s) ? s.apiModel || "没选" : s.cliModel || baseName}｜思考强度：${effDesc}（点开换模型或右侧 › 选思考强度）`
        : "现在走本机命令行，在设置「免密钥 AI / API 与打分」里换";
  }

  const SUB_CHEV_SVG = `<svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg>`;

  async function openModelMenu() {
    closeModelSub();
    const menu = $("#aiModelMenu");
    const s = state.settings || {};
    const mode = s.aiMode || "auto";
    const eff = curEffort(s);
    const effShort = EFFORT_SHORT[eff];
    const head = '<div class="ai-model-h"><span>对话用的模型</span><small>悬停或点 › 选思考强度</small></div>';
    const foot = '<button type="button" class="ai-model-more" data-more="1">切换 AI 账号、挑客户打分模型在「设置」里改</button>';
    menu.classList.remove("hidden");
    $("#aiModelBtn").setAttribute("aria-expanded", "true");
    if (CLI_MODEL_MODES.has(mode)) {
      let overview = state.agentsOverview;
      if (!overview) {
        menu.innerHTML = `${head}<div class="ai-model-tip">正在读取账号内置模型…</div>${foot}`;
        try {
          overview = await api("/api/agents/overview");
          state.agentsOverview = overview;
        } catch {
          overview = null;
        }
      }
      const brain = (overview?.brains || []).find((b) => b.id === mode);
      const list = Array.isArray(brain?.models) ? brain.models : [];
      const cur = s.cliModel || list[0] || "";
      const chName = mode === "codebuddy" ? "WorkBuddy" : mode === "qwen" ? "通义千问" : "Kimi";
      if (!list.length) {
        menu.innerHTML = `${head}<div class="ai-model-tip">未读到 ${escapeHtml(chName)} 内置模型，请先在设置里扫码登录。</div>${foot}`;
        return;
      }
      menuMainHtml =
        head +
        `<div class="ai-model-list">${list
          .map((m) => {
            const [k, , t] = modelVendor(m);
            const on = m === cur;
            const badge = on && effShort ? `<span class="ai-model-eff">${escapeHtml(effShort)}</span>` : "";
            return `<button type="button" role="option" class="ai-model-opt${on ? " on" : ""}" aria-selected="${on}" data-cli-model="${escapeHtml(m)}"><span class="vd ${k}" aria-hidden="true">${t}</span><span class="nm">${escapeHtml(prettyModel(m))}</span>${badge}<small>${escapeHtml(chName)}</small><span class="ai-model-chev" data-open-sub="1" title="选思考强度" aria-label="选思考强度">${SUB_CHEV_SVG}</span></button>`;
          })
          .join("")}</div>` +
        foot;
      menu.innerHTML = menuMainHtml;
      menu.querySelector(".ai-model-opt.on")?.scrollIntoView({ block: "nearest" });
      return;
    }
    const cur = s.apiModel || "";
    if (!apiMode(s)) {
      menu.innerHTML = `${head}<div class="ai-model-tip">现在走本机命令行（${escapeHtml(mode)}），不经过接口，这里换不了。</div>${foot}`;
      return;
    }
    if (!modelList) {
      menu.innerHTML = `${head}<div class="ai-model-tip">正在读取模型…</div>${foot}`;
      try {
        const res = await api("/api/ai/models", { method: "POST", body: { base: s.apiBase || "" } });
        if (!res.ok) throw new Error(res.error || "读不到");
        modelList = res.models;
      } catch (error) {
        menu.innerHTML = `${head}<div class="ai-model-tip">读不到模型列表：${escapeHtml(error.message)}</div>${foot}`;
        return;
      }
    }
    const order = typeof VENDOR_ORDER !== "undefined" ? VENDOR_ORDER : [];
    const list = modelList.slice().sort((a, b) => {
      const va = order.indexOf(modelVendor(a)[1]);
      const vb = order.indexOf(modelVendor(b)[1]);
      return va - vb || prettyModel(a).localeCompare(prettyModel(b));
    });
    menuMainHtml =
      head +
      `<div class="ai-model-list">${list
        .map((m) => {
          const [k, , t] = modelVendor(m);
          const on = m === cur;
          const badge = on && effShort ? `<span class="ai-model-eff">${escapeHtml(effShort)}</span>` : "";
          return `<button type="button" role="option" class="ai-model-opt${on ? " on" : ""}" aria-selected="${on}" data-model="${escapeHtml(m)}"><span class="vd ${k}" aria-hidden="true">${t}</span><span class="nm">${escapeHtml(prettyModel(m))}</span>${badge}<small>${escapeHtml(modelChannel(m))}</small><span class="ai-model-chev" data-open-sub="1" title="选思考强度" aria-label="选思考强度">${SUB_CHEV_SVG}</span></button>`;
        })
        .join("")}</div>` +
      foot;
    menu.innerHTML = menuMainHtml;
    menu.querySelector(".ai-model-opt.on")?.scrollIntoView({ block: "nearest" });
  }

  function closeModelMenu() {
    closeModelSub();
    $("#aiModelMenu")?.classList.add("hidden");
    $("#aiModelBtn")?.setAttribute("aria-expanded", "false");
  }

  async function pickModelWithEffort(m, kind, effort) {
    closeModelMenu();
    if (!m) return;
    const eff = ["auto", "none", "low", "medium", "high"].includes(effort) ? effort : curEffort();
    const field = kind === "cli" ? "cliModel" : "apiModel";
    const unchanged = m === state.settings?.[field] && eff === curEffort();
    if (unchanged) return;
    try {
      const { settings } = await api("/api/settings", { method: "POST", body: { [field]: m, reasoningEffort: eff } });
      if (settings) state.settings = settings;
      if (kind !== "cli" && $("#setApiModel")) $("#setApiModel").value = m;
      window.syncReasoningEffortSeg?.(eff);
      syncModelName();
      const effLbl = REASON_EFFORTS.find(([k]) => k === eff)?.[1] || "自动";
      toast(`已切为 ${prettyModel(m)}（思考：${effLbl}）`);
    } catch (error) {
      toast(`设置没保存：${error.message}`, "error");
    }
  }

  async function pickModel(m) {
    closeModelMenu();
    if (!m || m === state.settings?.apiModel) return;
    try {
      const { settings } = await api("/api/settings", { method: "POST", body: { apiModel: m } });
      if (settings) state.settings = settings;
      if ($("#setApiModel")) $("#setApiModel").value = m;
      syncModelName();
      toast(`对话改用 ${prettyModel(m)}`);
    } catch (error) {
      toast(`模型没换成：${error.message}`, "error");
    }
  }

  async function pickCliModel(m) {
    closeModelMenu();
    if (!m || m === state.settings?.cliModel) return;
    try {
      const { settings } = await api("/api/settings", { method: "POST", body: { cliModel: m } });
      if (settings) state.settings = settings;
      syncModelName();
      toast(`已切换内置模型：${prettyModel(m)}`);
    } catch (error) {
      toast(`模型没换成：${error.message}`, "error");
    }
  }

  function bindModelMenu() {
    const btn = $("#aiModelBtn");
    const menu = $("#aiModelMenu");
    if (!btn || !menu) return;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.classList.contains("hidden") ? openModelMenu() : closeModelMenu();
    });
    menu.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "mouse") return;
      const row = e.target.closest(".ai-model-opt[data-model], .ai-model-opt[data-cli-model]");
      if (!row) return;
      clearTimeout(subCloseTimer);
      if (subTarget?.row === row) return;
      clearTimeout(subHoverTimer);
      subHoverTimer = setTimeout(() => {
        const rect = menu.getBoundingClientRect();
        if (rect.left >= 210) openModelSub(row);
      }, 110);
    });
    menu.addEventListener("mouseleave", () => scheduleCloseSub());
    menu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target.closest("[data-sub-back]")) {
        subTarget = null;
        if (menuMainHtml) menu.innerHTML = menuMainHtml;
        return;
      }
      const inlineEff = e.target.closest("[data-sub-effort]");
      if (inlineEff) {
        return pickModelWithEffort(inlineEff.dataset.subModel, inlineEff.dataset.subKind, inlineEff.dataset.subEffort);
      }
      const chev = e.target.closest("[data-open-sub]");
      if (chev) {
        const row = chev.closest(".ai-model-opt");
        if (row) openModelSub(row);
        return;
      }
      const cliOpt = e.target.closest("[data-cli-model]");
      if (cliOpt) return pickCliModel(cliOpt.dataset.cliModel);
      const opt = e.target.closest("[data-model]");
      if (opt) return pickModel(opt.dataset.model);
      if (e.target.closest("[data-more]")) {
        closeModelMenu();
        if (typeof openSettingsModal === "function") openSettingsModal("ai");
      }
    });
    document.addEventListener("click", (e) => {
      if (e.target.closest("#aiModelSub")) return;
      closeModelMenu();
    });
    document.addEventListener("keydown", (e) => e.key === "Escape" && !menu.classList.contains("hidden") && closeModelMenu());
    window.addEventListener("resize", closeModelSub);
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
    const shownRecent = new Set();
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
        bar.querySelectorAll("button").forEach((x) => {
          x.classList.add("is-done");
          x.disabled = true;
        });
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
      syncBusy();
      return;
    }
    t.done();
    syncBusy();
    if (after) after(t.card, out);
  }

  function pipelineDecision(card) {
    decide(card, [
      ["去客户库看", goLeads, true],
      ["再挑一遍", () => runTask("AI 再挑一遍客户", () => flowScore({}), pipelineDecision)],
      ["先不用", () => bubble("ai", "好，客户都在客户库「待联系」里，按分数从高到低排好了，想发私信时去那里确认。")],
    ]);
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

  /** 只搜作品跑完后：问要不要接着采评论 */
  function searchDecision(limitPerWork, again = null) {
    return (card, done) => {
      const r = done?.result || {};
      const ids = r.workIds || [];
      // 每个搜索词各带来几篇；不够数就如实说，给放宽条件的按钮
      const qs = (r.queries || []).filter((q) => q.added).map((q) => `${q.q} ${q.added} 篇`);
      if (r.short && again) {
        const d = r.dropped || {};
        const days = readWorkFilters().publishDays;
        const line = `「${again.keyword}」${days ? `近 ${days} 天` : ""}只找到 ${r.count} 篇精准作品（要 ${r.target} 篇），没拿不相关的凑数。${qs.length ? `\n\n搜了 ${r.searchedQueries} 个词：${qs.join(" / ")}；` : "\n\n"}丢掉不相关 ${d.irrelevant || 0} 篇、重复 ${d.duplicate || 0} 篇、不符合筛选 ${d.filtered || 0} 篇。`;
        const node = bubble("ai", line);
        remember("ai", line);
        const retry = (title, patch) => () =>
          runTask(title, () => flowSearch({ keyword: again.keyword, adapterId: searchAdapterId(), limit: again.limit, filters: { ...again.workFilters(), ...patch } }), searchDecision(limitPerWork, again));
        const btns = [];
        if (days && days < 30) btns.push(["放宽到近 30 天再搜", retry(`搜「${again.keyword}」（近 30 天）`, { publishDays: 30 })]);
        if (!readWorkFilters().deep) btns.push(["打开深挖区县再搜", retry(`搜「${again.keyword}」（深挖区县）`, { deep: true })]);
        if (ids.length) btns.push(["就这些，采评论", () => runTask("采评论", () => flowComments({ workIds: ids, limitPerWork }), commentsDecision(ids)), true]);
        btns.push(["先不用", () => bubble("ai", "好，作品都在作品库里。")]);
        decide(node, btns);
        return;
      }
      if (ids.length)
        decide(card, [
          ["采这些作品的评论", () => runTask("采评论", () => flowComments({ workIds: ids, limitPerWork }), commentsDecision(ids)), true],
          ["我自己挑", () => bubble("ai", "好，在作品库里勾选后点「采评论」。")],
        ]);
    };
  }

  /** 导入附件里的评论表格；score 为 true 时接着挑客户 */
  async function importCsv(a) {
    const name = String(a.file || "");
    const key = csvStore.has(name) ? name : [...csvStore.keys()].pop();
    if (!key) {
      bubble("ai", "没找到要导入的表格，把 CSV 文件再拖进来一次。", "warn");
      return;
    }
    switchTab("comments");
    const res = await api("/api/import/csv", {
      method: "POST",
      body: { csvText: csvStore.get(key), keyword: key.replace(/\.[^.]+$/, "") || "CSV导入", platform: "csv" },
    });
    await loadState();
    await loadComments();
    const line = `「${key}」导入好了：${res.worksCount} 篇作品，新增 ${res.insertedComments}/${res.parsedComments} 条评论。`;
    bubble("ai", line);
    remember("ai", line);
    if (a.score) await runTask("AI 挑客户", () => flowScore({ slot: "comments" }), pipelineDecision);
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
          const limit = Math.max(1, Math.min(150, Number(a.workLimit) || (a.type === "collect" ? 10 : (typeof panelWorkLimit === "function" ? panelWorkLimit() : 20))));
          const limitPerWork = Math.max(5, Math.min(500, Number(a.commentLimit) || (typeof panelCommentLimit === "function" ? panelCommentLimit() : 30)));
          // 用户说了「只搜这个词」：这一次不扩展近义词，不改面板上存的默认
          const workFilters = () => ({ ...readWorkFilters(), ...(a.only ? { expand: false } : {}) });
          if (a.type === "collect") {
            // 一步到底会连着采评论、挑客户，开跑前先让用户点确认，免得 AI 理解过头把整套都跑了
            // 篇数、条数下面单独写了，去掉面板里那两项免得数字打架
            const desc = filterSummaryParts().filter((p) => !/^(搜|每篇) /.test(p)).join(" · ");
            const ask = bubble("ai", `要一口气跑完「搜作品 → 采评论 → AI 挑客户」吗？\n\n关键词「${keyword}」，搜 ${limit} 篇，每篇采 ${limitPerWork} 条评论${desc ? `；筛选：${desc}` : ""}。`);
            const go = (title, fn, after) => {
              uiPress(fn === "pipeline" ? "#quickCollectBtn" : "#searchWorksBtn");
              return fn === "pipeline"
                ? runTask(title, () => flowPipeline({ keyword, limit, limitPerWork, workFilters: workFilters() }), after)
                : runTask(title, () => flowSearch({ keyword, adapterId: searchAdapterId(), limit, filters: workFilters() }), after);
            };
            decide(ask, [
              ["确认，全部跑完", () => go(`搜「${keyword}」并挑客户`, "pipeline", (card, r) => r?.ok && pipelineDecision(card)), true],
              ["只搜作品", () => go(`搜「${keyword}」的作品`, "search", searchDecision(limitPerWork, { keyword, limit, workFilters }))],
              ["先不跑", () => bubble("ai", "好，没开跑。关键词和筛选已经填在作品采集页，想跑时跟我说或自己点按钮。")],
            ]);
            return;
          } else {
            uiPress("#searchWorksBtn");
            await runTask(`搜「${keyword}」的作品`, () => flowSearch({ keyword, adapterId: searchAdapterId(), limit, filters: workFilters() }), searchDecision(limitPerWork, { keyword, limit, workFilters }));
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
        } else if (a.type === "import_csv") {
          await importCsv(a);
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

  function bind() {
    const input = $("#aiInput");
    if (!input) return;
    restore();
    syncModelName();
    window.onSettingsChanged = () => {
      modelList = null;
      syncModelName();
    };
    bindModelMenu();
    $("#aiSendBtn").addEventListener("click", onSend);
    $("#aiStopBtn").addEventListener("click", stopNow);
    input.addEventListener("keydown", (e) => {
      const slashOpen = !$("#aiSlash").classList.contains("hidden");
      if (slashOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const n = $$("#aiSlash button").length;
        slashIdx = (slashIdx + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        $$("#aiSlash button").forEach((b, i) => b.classList.toggle("on", i === slashIdx));
        return;
      }
      if (e.key === "Escape") {
        if (slashOpen) return closeSlash();
        if (streaming || RunPanel.running) {
          e.preventDefault();
          stopNow();
        }
        return;
      }
      // 输入法打字时回车是选字，不发送
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (slashOpen) return pickSlash($$("#aiSlash button")[slashIdx]?.dataset.slash);
        onSend();
      }
    });
    input.addEventListener("input", () => {
      slashIdx = 0;
      autoGrow();
    });
    input.addEventListener("paste", (e) => {
      const imgs = [...(e.clipboardData?.items || [])]
        .filter((it) => it.kind === "file" && /^image\//i.test(it.type))
        .map((it) => it.getAsFile())
        .filter(Boolean);
      if (imgs.length) {
        e.preventDefault();
        addFiles(imgs);
      }
    });
    $("#aiSlash").addEventListener("mousedown", (e) => {
      const b = e.target.closest("button[data-slash]");
      if (!b) return;
      e.preventDefault();
      pickSlash(b.dataset.slash);
    });
    $("#aiAttachBtn").addEventListener("click", () => $("#aiFiles").click());
    $("#aiFiles").addEventListener("change", (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = "";
      addFiles(files);
    });
    $("#aiTray").addEventListener("click", (e) => {
      const b = e.target.closest("[data-att-rm]");
      if (!b) return;
      atts.splice(Number(b.dataset.attRm), 1);
      renderTray();
    });
    // 拖文件进对话框
    const panel = $("#aiPanel");
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    panel.addEventListener("dragenter", (e) => {
      if (!hasFiles(e) || panel.classList.contains("collapsed")) return;
      e.preventDefault();
      depth += 1;
      panel.classList.add("drag-over");
    });
    panel.addEventListener("dragover", (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    panel.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (!depth) panel.classList.remove("drag-over");
    });
    panel.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      panel.classList.remove("drag-over");
      addFiles(e.dataTransfer.files);
    });
    $("#aiNewChatBtn")?.addEventListener("click", newChat);
    $("#aiHistBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      if ($("#aiHist").classList.contains("hidden")) openHist();
      else closeHist();
    });
    $("#aiHist").addEventListener("click", async (e) => {
      e.stopPropagation();
      if (e.target.closest("[data-hist-new]")) return newChat();
      if (e.target.closest("[data-hist-retry]")) return openHist({ forceReload: true });
      if (e.target.closest("[data-hist-clear]")) {
        histSelected.clear();
        return renderHist();
      }
      if (e.target.closest("[data-hist-all]")) {
        if (histSelected.size === histItems.length) histSelected.clear();
        else histItems.forEach((c) => histSelected.add(c.id));
        return renderHist();
      }
      if (e.target.closest("[data-hist-batch-del]")) {
        const chosen = histItems.filter((c) => histSelected.has(c.id));
        return deleteHistItems(chosen);
      }
      const chk = e.target.closest("[data-hist-chk]");
      if (chk) {
        const id = chk.dataset.histChk;
        if (histSelected.has(id)) histSelected.delete(id);
        else histSelected.add(id);
        return renderHist();
      }
      const del = e.target.closest("[data-hist-del]");
      if (del) {
        const target = histItems.find((c) => c.id === del.dataset.histDel);
        if (target) return deleteHistItems([target]);
        return;
      }
      const row = e.target.closest("[data-hist-id]");
      if (row) {
        const id = row.dataset.histId;
        if (histSelected.size > 0) {
          if (histSelected.has(id)) histSelected.delete(id);
          else histSelected.add(id);
          return renderHist();
        }
        if (streaming) stopNow();
        await loadConv(id);
        closeHist();
      }
    });
    document.addEventListener("click", (e) => {
      if (e.target.closest("#aiConfirmModal")) return;
      if (!e.target.closest("#aiHist")) closeHist();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const modal = $("#aiConfirmModal");
      if (modal && !modal.classList.contains("hidden")) {
        e.preventDefault();
        resolveConfirm(false);
        return;
      }
      if (!$("#aiHist")?.classList.contains("hidden")) {
        closeHist();
      }
    });
    // 欢迎语里的快捷指令只填进输入框，不直接发
    $("#aiChips")?.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-fill]");
      if (!b) return;
      const kw = $("#keywordInput")?.value.trim() || state.settings?.industry || "关键词";
      input.value = b.dataset.fill.replace("{kw}", kw);
      autoGrow();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    RunPanel.subscribe(() => syncBusy());
    syncBusy();
  }

  return { bind, ask, bubble };
})();

RunPanel.bind();
AiChat.bind();
