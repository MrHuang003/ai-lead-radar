const state = {
  settings: null,
  batches: [],
  leads: [],
  counts: {},
  providers: {},
  dy: null,
  activeTab: "collect",
  leadStatus: "",
  leadQuery: "",
  currentLead: null,
  pollTimer: null,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(data?.error || `请求失败（${response.status}）`);
  }
  return data;
}

let toastTimer = null;
function toast(message, tone = "normal") {
  const node = $("#toast");
  node.textContent = message;
  node.style.background = tone === "error" ? "#8f3a3a" : "";
  node.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.add("hidden"), 4200);
}

function fmtDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function switchTab(tab) {
  state.activeTab = tab;
  if (location.hash !== `#${tab}`) history.replaceState(null, "", `#${tab}`);
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.tab === tab));
  $$(".view").forEach((view) => view.classList.add("hidden"));
  $(`#view-${tab}`).classList.remove("hidden");
  const titles = { collect: "采集客户", leads: "客户池", viral: "爆款拆解", settings: "设置" };
  $("#pageTitle").textContent = titles[tab] || "";
  if (tab === "leads") loadLeads();
  if (tab === "viral") {
    fillViralBatches();
    loadViralPreview();
  }
  if (tab === "settings") fillSettings();
}

function updateStatusBar() {
  const settings = state.settings || {};
  $("#sentToday").textContent = state.counts.sentToday || 0;
  $("#dailyLimit").textContent = `/ ${settings.dailyLimit || 20}`;
  const percent = Math.min(100, ((state.counts.sentToday || 0) / Math.max(1, settings.dailyLimit || 20)) * 100);
  $("#quotaBar").style.width = `${percent}%`;
  $("#dryRunNote").textContent = settings.dryRun ? "当前是演练模式，不会真的发" : "演练已关闭，确认后会真发";
  $("#dryRunNote").style.color = settings.dryRun ? "" : "#8f3a3a";
  $("#navLeadCount").textContent = state.counts.leads || 0;

  const dy = state.dy || {};
  const dyOk = dy.ok && dy.authenticated;
  const dyState = $("#dyState");
  dyState.className = `dy-state ${dy.ok ? (dyOk ? "ok" : "bad") : ""}`;
  dyState.querySelector("span").textContent = dy.ok
    ? dyOk
      ? "抖音已登录"
      : dy.verificationRequired
        ? "需要过验证码"
        : "抖音未登录"
    : "dy 不可用";

  const ai = state.providers || {};
  const mode = settings.aiMode || "auto";
  let text = "关键词规则";
  if (mode === "claude") text = "claude";
  else if (mode === "codex") text = "codex";
  else if (mode === "api") text = "API";
  else if (mode === "rules") text = "关键词规则";
  else if (ai.codex) text = "codex 可用";
  else if (ai.claude) text = "claude 可用";
  else if (ai.api) text = "API 可用";
  $("#aiPill").textContent = `AI：${text}`;
}

async function loadState() {
  const data = await api("/api/state");
  state.settings = data.settings;
  state.batches = data.batches;
  state.counts = data.counts;
  state.providers = data.providers;
  state.dy = data.dy;
  renderBatches();
  updateStatusBar();
  if (state.activeTab === "settings") fillSettings();
}

/* ---------------- collect ---------------- */

function renderBatches() {
  const list = $("#batchList");
  if (!state.batches.length) {
    list.innerHTML = `
      <div class="empty">
        <div class="empty-mark">01</div>
        <h3>还没有采集过</h3>
        <p>上面输入一个词，先从 3 条视频、每条 30 条评论试一轮。</p>
      </div>`;
    return;
  }
  list.innerHTML = state.batches
    .map(
      (batch) => `
      <article class="batch-card" data-id="${batch.id}">
        <div class="batch-top">
          <div class="batch-keyword">${escapeHtml(batch.keyword)}</div>
          <div class="batch-date">${fmtDate(batch.createdAt)}</div>
        </div>
        <div class="batch-stats">
          <div><b>${batch.videoCount}</b>条视频</div>
          <div><b>${batch.commentCount}</b>条评论</div>
          <div><b>${batch.leadCount}</b>个客户</div>
        </div>
        <div class="batch-actions">
          <button class="mini-btn solid" data-action="analyze" data-id="${batch.id}">让 AI 挑客户</button>
          <button class="mini-btn" data-action="viral" data-id="${batch.id}">拆爆款</button>
          <button class="mini-btn" data-action="copyPrompt" data-id="${batch.id}">复制给 AI</button>
          <button class="mini-btn" data-action="reuse" data-keyword="${escapeHtml(batch.keyword)}">再扫一遍</button>
        </div>
      </article>`,
    )
    .join("");
}

function showProgress(job) {
  $("#progressCard").classList.remove("hidden");
  $("#progressPhase").textContent = job.phase || "处理中";
  $("#progressSub").textContent = job.status === "error" ? "出错了" : job.status === "done" ? "完成" : "正在跑，别关页面";
  $("#progressPercent").textContent = `${job.percent || 0}%`;
  $("#progressBar").style.width = `${job.percent || 0}%`;
  $("#progressLog").innerHTML = (job.logs || [])
    .slice(-14)
    .map((row) => `<div><time>${fmtDate(row.at).slice(-5)}</time><span>${escapeHtml(row.message)}</span></div>`)
    .join("");
  $("#progressLog").scrollTop = $("#progressLog").scrollHeight;
}

async function pollJob(jobId, onUpdate) {
  while (true) {
    const { job } = await api(`/api/jobs/${jobId}`);
    showProgress(job);
    if (onUpdate) onUpdate(job);
    if (job.status === "done" || job.status === "error") return job;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

async function startCollect(event) {
  event.preventDefault();
  const keyword = $("#keywordInput").value.trim();
  if (!keyword) {
    toast("先填一个搜索关键词", "error");
    return;
  }
  const button = $("#collectBtn");
  button.disabled = true;
  button.textContent = "扫着…";
  $("#progressCard").classList.remove("hidden");
  try {
    const { job } = await api("/api/collect", {
      method: "POST",
      body: {
        keyword,
        videoCount: Number($("#videoCount").value),
        commentLimit: Number($("#commentLimit").value),
      },
    });
    const done = await pollJob(job.id);
    if (done.status === "error") {
      toast(done.error || "采集失败", "error");
      return;
    }
    await loadState();
    const batchId = done.result.batchId;
    toast(`采到 ${done.result.commentCount} 条评论，接着让 AI 挑客户`);
    await runAnalyze(batchId);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "开始扫";
  }
}

async function runAnalyze(batchId) {
  try {
    const { job } = await api("/api/analyze", { method: "POST", body: { batchId } });
    const done = await pollJob(job.id);
    if (done.status === "error") {
      toast(done.error || "AI 分析失败", "error");
      return;
    }
    toast(`AI 挑了 ${done.result.added} 个客户（${done.result.provider}）`);
    await loadState();
    switchTab("leads");
  } catch (error) {
    toast(error.message, "error");
  }
}

/* ---------------- leads ---------------- */

async function loadLeads() {
  const params = new URLSearchParams();
  if (state.leadStatus) params.set("status", state.leadStatus);
  if (state.leadQuery) params.set("q", state.leadQuery);
  const data = await api(`/api/leads?${params.toString()}`);
  state.leads = data.leads;
  renderLeads();
  $("#statTotal").textContent = state.counts.leads || state.leads.length;
  $("#statNew").textContent = state.counts.new || 0;
  $("#statContacted").textContent = state.counts.contacted || 0;
}

function statusLabel(lead) {
  if (lead.sendStatus === "sent") return { text: `已发 · ${fmtDate(lead.sentAt).slice(-5)}`, ok: true };
  if (lead.sendStatus === "dry-run") return { text: "演练过，没真发", ok: true };
  if (lead.sendStatus && lead.sendStatus.startsWith("error")) return { text: lead.sendStatus, ok: false };
  if (lead.status === "contacted") return { text: "已联系", ok: true };
  if (lead.status === "ignored") return { text: "已标不联系", ok: false };
  return null;
}

function renderLeads() {
  const list = $("#leadList");
  if (!state.leads.length) {
    list.innerHTML = `
      <div class="empty">
        <div class="empty-mark">02</div>
        <h3>这里还没有客户</h3>
        <p>先去「采集客户」扫一轮，AI 挑完会自动送到这里。</p>
      </div>`;
    return;
  }
  list.innerHTML = state.leads
    .map((lead) => {
      const note = statusLabel(lead);
      return `
      <article class="lead-card ${lead.status}" data-id="${lead.id}">
        <div class="score" style="--score:${lead.score}"><span>${lead.score}</span></div>
        <div class="lead-main">
          <div class="lead-top">
            <span class="lead-name">${escapeHtml(lead.nickname)}</span>
            <span class="tag intent">${escapeHtml(lead.intent)}</span>
            <span class="tag">${escapeHtml(lead.keyword)}</span>
            <span class="lead-video" title="${escapeHtml(lead.videoTitle)}">${escapeHtml(lead.videoTitle || "来源视频")}</span>
          </div>
          <div class="lead-quote">“${escapeHtml(lead.comment)}”</div>
          <div class="lead-reason">${escapeHtml(lead.reason || "AI 判断为潜在客户")}${lead.aiProvider ? ` · ${escapeHtml(lead.aiProvider)}` : ""}</div>
          ${note ? `<div class="status-note ${note.ok ? "ok" : ""}">${escapeHtml(note.text)}</div>` : ""}
        </div>
        <div class="lead-draft">
          <textarea data-draft="${lead.id}" rows="3">${escapeHtml(lead.draft)}</textarea>
          <div class="lead-actions">
            <button class="mini-btn grow" data-lead-action="copy" data-id="${lead.id}">复制草稿</button>
            <button class="mini-btn" data-lead-action="ignore" data-id="${lead.id}">${lead.status === "ignored" ? "恢复" : "不联系"}</button>
            <button class="mini-btn solid" data-lead-action="send" data-id="${lead.id}">确认发送</button>
          </div>
        </div>
      </article>`;
    })
    .join("");
}

async function saveDraft(id, value) {
  try {
    const { lead } = await api(`/api/leads/${id}`, { method: "PATCH", body: { draft: value } });
    const local = state.leads.find((l) => l.id === id);
    if (local) local.draft = lead.draft;
  } catch (error) {
    toast(error.message, "error");
  }
}

function openSendModal(id) {
  const lead = state.leads.find((l) => l.id === id);
  if (!lead) return;
  state.currentLead = lead;
  $("#modalName").textContent = lead.nickname;
  $("#modalComment").textContent = `“${lead.comment}”`;
  $("#modalDraft").value = lead.draft;
  $("#modalDelay").textContent = `${state.settings.delayMin}–${state.settings.delayMax}`;
  $("#modalDryRun").checked = Boolean(state.settings.dryRun);
  $("#modalNote").textContent = state.settings.dryRun
    ? "现在开着演练模式：只会生成计划，不会关注、不会私信。"
    : "演练已关闭：点确认后会先关注对方，再等一会儿发出私信。";
  $("#sendModal").classList.remove("hidden");
}

function closeSendModal() {
  $("#sendModal").classList.add("hidden");
  state.currentLead = null;
}

async function confirmSend() {
  const lead = state.currentLead;
  if (!lead) return;
  const draft = $("#modalDraft").value.trim();
  if (!draft) {
    toast("私信不能是空的", "error");
    return;
  }
  const dryRun = $("#modalDryRun").checked;
  const button = $("#modalSend");
  button.disabled = true;
  button.textContent = "排队…";
  try {
    await api(`/api/leads/${lead.id}`, { method: "PATCH", body: { draft } });
    const { item } = await api(`/api/leads/${lead.id}/confirm`, {
      method: "POST",
      body: { dryRun },
    });
    closeSendModal();
    toast(dryRun ? "已放进演练队列" : "已放进发送队列，按拟人化节奏发");
    await followQueue(item.id);
    await loadState();
    await loadLeads();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "确认";
  }
}

async function followQueue(itemId) {
  for (let i = 0; i < 240; i++) {
    const { queue, recent } = await api("/api/queue");
    const item = [...queue, ...(recent || [])].find((row) => row.id === itemId);
    if (!item) {
      toast("队列里找不到这一条了", "error");
      return;
    }
    if (item.status === "done") {
      toast(item.dryRun ? "演练完成，没有真的发" : "私信已发出");
      return;
    }
    if (item.status === "error") {
      toast(item.error || "发送失败", "error");
      if (item.code === "NEED_CHAT") {
        const lead = state.leads.find((l) => l.nickname === item.nickname);
        if (lead) {
          try {
            await api(`/api/leads/${lead.id}/open-profile`, { method: "POST" });
            toast("已打开对方主页，点一下「私信」再回来重试");
          } catch (error) {
            toast(error.message, "error");
          }
        }
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  toast("还在队列里，等它跑完再看");
}

async function onLeadAction(action, id) {
  const lead = state.leads.find((l) => l.id === id);
  if (!lead) return;
  if (action === "copy") {
    await navigator.clipboard.writeText(lead.draft);
    toast("草稿已复制");
    return;
  }
  if (action === "ignore") {
    const status = lead.status === "ignored" ? "new" : "ignored";
    await api(`/api/leads/${id}`, { method: "PATCH", body: { status } });
    await loadState();
    await loadLeads();
    return;
  }
  if (action === "send") openSendModal(id);
}

/* ---------------- viral ---------------- */

function fillViralBatches() {
  const select = $("#viralBatch");
  if (!state.batches.length) {
    select.innerHTML = `<option value="">还没有采集数据</option>`;
    return;
  }
  const current = select.value;
  select.innerHTML = state.batches
    .map(
      (batch) =>
        `<option value="${batch.id}">${escapeHtml(batch.keyword)} · ${batch.commentCount} 条评论 · ${fmtDate(batch.createdAt)}</option>`,
    )
    .join("");
  if (current && state.batches.some((b) => b.id === current)) select.value = current;
}

async function loadViralPreview() {
  const batchId = $("#viralBatch").value;
  if (!batchId) return;
  try {
    const { batch } = await api(`/api/batches/${batchId}`);
    if (batch.viral) renderViral(batch.viral, batch.viralProvider);
  } catch {
    /* ignore */
  }
}

function renderViral(data, provider) {
  const box = $("#viralResult");
  if (!data) {
    box.innerHTML = `<div class="empty"><div class="empty-mark">03</div><h3>还没有结果</h3><p>选一批数据开始拆。</p></div>`;
    return;
  }
  const list = (items, render) =>
    (items || []).map((item) => `<div class="viral-item">${render(item)}</div>`).join("") || `<div class="viral-item">这次没拆出来。</div>`;
  box.innerHTML = `
    <div class="viral-block">
      <h3>标题套路</h3>
      ${list(data.title_patterns, (item) => `<b>${escapeHtml(item.pattern)}</b><small>${escapeHtml(item.why)}</small><div>${escapeHtml(item.example)}</div>`)}
    </div>
    <div class="viral-block">
      <h3>开头钩子</h3>
      ${list(data.hooks, (item) => `<b>${escapeHtml(item.hook)}</b><small>${escapeHtml(item.why)}</small>`)}
    </div>
    <div class="viral-block">
      <h3>评论区最关心</h3>
      ${list(data.concerns, (item) => `<b>${escapeHtml(item.concern)}</b><small>${escapeHtml(item.evidence)}${item.count ? ` · 出现 ${item.count} 次` : ""}</small>`)}
    </div>
    <div class="viral-block">
      <h3>能照着写的 3 条</h3>
      ${(data.templates || [])
        .map(
          (item) => `<div class="template-card"><h4>${escapeHtml(item.name)}</h4><p>${escapeHtml(item.structure)}</p><pre>${escapeHtml(item.example)}</pre></div>`,
        )
        .join("") || `<div class="viral-item">这次没拆出来。</div>`}
    </div>
    <div class="viral-block wide"><span class="section-note">拆解方式：${escapeHtml(provider || "AI")} · 只学结构，不抄原文</span></div>`;
}

async function startViral() {
  const batchId = $("#viralBatch").value;
  if (!batchId) {
    toast("先选一批采集数据", "error");
    return;
  }
  const button = $("#viralBtn");
  button.disabled = true;
  button.textContent = "拆着…";
  try {
    const { job } = await api("/api/viral", { method: "POST", body: { batchId } });
    const done = await pollJob(job.id);
    if (done.status === "error") {
      toast(done.error || "拆解失败", "error");
      return;
    }
    renderViral(done.result.data, done.result.provider);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "拆这一批";
  }
}

/* ---------------- settings ---------------- */

function fillSettings() {
  const s = state.settings;
  if (!s) return;
  $("#setIndustry").value = s.industry || "";
  $("#setBusiness").value = s.business || "";
  $("#setAiMode").value = s.aiMode || "auto";
  $("#setApiBase").value = s.apiBase || "";
  $("#setApiModel").value = s.apiModel || "";
  $("#setApiKey").value = s.apiKey || "";
  $("#setDailyLimit").value = s.dailyLimit;
  $("#setDelayMin").value = s.delayMin;
  $("#setDelayMax").value = s.delayMax;
  $("#setDryRun").checked = Boolean(s.dryRun);
  renderDyIndicator();
}

function renderDyIndicator() {
  const dy = state.dy || {};
  const ok = dy.ok && dy.authenticated;
  const node = $("#dyIndicator");
  node.className = `dy-indicator ${dy.ok ? (ok ? "ok" : "bad") : ""}`;
  node.querySelector("span").textContent = ok
    ? "已登录"
    : dy.ok
      ? dy.verificationRequired
        ? "需要先过验证码"
        : "未登录"
      : dy.error || "dy 不可用";
}

async function saveSettings() {
  try {
    const { settings, providers } = await api("/api/settings", {
      method: "POST",
      body: {
        industry: $("#setIndustry").value,
        business: $("#setBusiness").value,
        aiMode: $("#setAiMode").value,
        apiBase: $("#setApiBase").value,
        apiModel: $("#setApiModel").value,
        apiKey: $("#setApiKey").value,
        dailyLimit: Number($("#setDailyLimit").value),
        delayMin: Number($("#setDelayMin").value),
        delayMax: Number($("#setDelayMax").value),
        dryRun: $("#setDryRun").checked,
      },
    });
    state.settings = settings;
    state.providers = providers;
    updateStatusBar();
    fillSettings();
    toast("设置已保存");
  } catch (error) {
    toast(error.message, "error");
  }
}

async function loginDy() {
  try {
    const data = await api("/api/dy/login", { method: "POST" });
    toast(data.message || "已打开扫码窗口");
    setTimeout(async () => {
      const status = await api("/api/dy/status");
      state.dy = status;
      updateStatusBar();
      renderDyIndicator();
    }, 12_000);
  } catch (error) {
    toast(error.message, "error");
  }
}

/* ---------------- events ---------------- */

function bindEvents() {
  $$(".nav-item, .text-btn").forEach((item) => {
    if (item.dataset.tab) item.addEventListener("click", () => switchTab(item.dataset.tab));
  });

  $("#collectForm").addEventListener("submit", startCollect);
  $("#refreshBtn").addEventListener("click", async () => {
    await loadState();
    if (state.activeTab === "leads") await loadLeads();
    toast("已刷新");
  });

  $("#batchList").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    if (button.dataset.action === "analyze") await runAnalyze(button.dataset.id);
    if (button.dataset.action === "viral") {
      switchTab("viral");
      fillViralBatches();
      $("#viralBatch").value = button.dataset.id;
      await startViral();
    }
    if (button.dataset.action === "reuse") {
      $("#keywordInput").value = button.dataset.keyword;
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (button.dataset.action === "copyPrompt") {
      try {
        const { prompt } = await api(`/api/batches/${button.dataset.id}/prompt`);
        await navigator.clipboard.writeText(prompt);
        toast("整段提示词已复制，粘给你常用的 AI 就行");
      } catch (error) {
        toast(error.message, "error");
      }
    }
  });

  $("#leadFilters").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    $$("#leadFilters .chip").forEach((item) => item.classList.toggle("active", item === chip));
    state.leadStatus = chip.dataset.status || "";
    loadLeads();
  });

  let searchTimer = null;
  $("#leadSearch").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.leadQuery = event.target.value.trim();
      loadLeads();
    }, 250);
  });

  $("#leadList").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-lead-action]");
    if (!button) return;
    onLeadAction(button.dataset.leadAction, button.dataset.id);
  });

  $("#leadList").addEventListener("change", (event) => {
    const textarea = event.target.closest("textarea[data-draft]");
    if (textarea) saveDraft(textarea.dataset.draft, textarea.value);
  });

  $("#modalSend").addEventListener("click", confirmSend);
  $("#sendModal").addEventListener("click", (event) => {
    if (event.target.dataset.close) closeSendModal();
  });
  $("#modalDraft").addEventListener("input", () => {
    if (state.currentLead) state.currentLead.draft = $("#modalDraft").value;
  });

  $("#viralBtn").addEventListener("click", startViral);
  $("#viralBatch").addEventListener("change", loadViralPreview);
  $("#saveSettings").addEventListener("click", saveSettings);
  $("#loginBtn").addEventListener("click", loginDy);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("#sendModal").classList.contains("hidden")) closeSendModal();
  });
}

async function boot() {
  bindEvents();
  try {
    await loadState();
    const initial = location.hash.replace("#", "");
    if (["collect", "leads", "viral", "settings"].includes(initial)) switchTab(initial);
  } catch (error) {
    toast(`连不上本地服务：${error.message}`, "error");
  }
}

boot();
