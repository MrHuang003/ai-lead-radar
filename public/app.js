const state = {
  settings: null,
  batches: [],
  leads: [],
  works: [],
  worksTotal: 0,
  selectedWorkIds: new Set(),
  selectedCommentIds: new Set(),
  commentPage: 0,
  commentSig: null,
  commentTotal: 0,
  commentBuckets: null,
  workPage: 0,
  workSig: null,
  leadPage: 0,
  leadSig: null,
  leadViewMode: localStorage.getItem("aiLeadViewMode") || "cards",
  leadDraftTabs: new Map(),
  leadExpandedRowId: null,
  leadSendMap: new Map(), // leadId -> { id, action, phase, progress, stepIndex, waitEndsAt, waitTotalSec, status, doneAt }
  lastQueueState: null,
  lastWorkIdx: null,
  failedWorkIds: [],
  workSyncedFilter: "",
  workQuery: "",
  comments: [],
  commentSummary: { total: 0, pending: 0, scored: 0, filteredNoise: 0 },
  commentLocations: [],
  commentAiStatus: "",
  commentLoc: "",
  commentQuery: "",
  counts: {},
  providers: {},
  dy: null,
  activeTab: "home",
  leadStatus: "",
  leadPlatform: "",
  leadQuery: "",
  currentLead: null,
  pollTimer: null,
  // Magpie 本机网关探测结果：status = idle | probing | ok | error
  magpie: { status: "idle", models: [], error: "" },
  // 不在 Magpie 列表里、但用户填过的模型名，本次会话内一直保留在下拉顶部「自定义」组
  customModels: new Set(),
  apiModels: null, // { base, list }：「读取模型」从某个接口读到的模型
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

/** 仅放行 http/https 链接，防范 CSV 导入或外部数据携带 javascript: 造成 XSS */
function safeHttpUrl(raw) {
  const s = String(raw || "").trim();
  return /^https?:\/\/\S+/i.test(s) ? s : "";
}

/** 当前生效的拟人化发送间隔文案，随设置页实时联动 */
function fmtDelayRange() {
  const s = state.settings || {};
  const dMin = Math.max(20, Number(s.delayMin) || 30);
  const dMax = Math.max(dMin, Number(s.delayMax) || 90);
  return `${dMin}–${dMax} 秒`;
}

/** 统一把浏览器/网络/接口的英文报错翻成中文大白话，杜绝页面直接弹 Failed to fetch 等英文 */
function humanizeError(input, fallback = "操作失败，请稍后重试") {
  const raw = (typeof input === "string" ? input : input?.message || "").trim();
  const name = typeof input === "object" && input ? String(input.name || "") : "";
  if (!raw && name === "AbortError") return "请求已取消";
  if (!raw && name === "TimeoutError") return "请求超时，请稍后再试";
  if (!raw) return fallback;

  const rules = [
    [/\bFailed to fetch\b|\bLoad failed\b|NetworkError when attempting to fetch resource\.?/gi, "连不上本地服务，请双击「启动获客雷达.bat」重新启动后台"],
    [/\bfetch failed\b/gi, "网络连接失败，请检查服务是否已启动"],
    [/\bERR_CONNECTION_REFUSED\b|\bECONNREFUSED\b/gi, "连不上本地服务，请双击「启动获客雷达.bat」重新启动后台"],
    [/\bECONNRESET\b|socket hang up|other side closed/gi, "连接意外中断，请重试"],
    [/\bETIMEDOUT\b|signal timed out|timed out/gi, "请求超时，请稍后再试"],
    [/\bENOTFOUND\b|\bEAI_AGAIN\b/gi, "找不到服务器地址，请检查网络或配置"],
    [/The user aborted a request\.?|This operation was aborted|signal is aborted(?: without reason)?/gi, "请求已取消"],
    [/Unexpected end of JSON input|Unexpected token .+ in JSON|is not valid JSON/gi, "返回数据格式有误，无法解析"],
    [/\bSQLITE_BUSY\b|database is locked/gi, "本地数据库正忙，请稍后再试"],
  ];

  if (/[\u4e00-\u9fa5]/.test(raw)) {
    let text = raw;
    for (const [pattern, zh] of rules) text = text.replace(pattern, zh);
    text = text.replace(/(连不上本地服务)[：:]\s*\1[，,]?\s*/g, "$1，");
    return text.trim() || fallback;
  }

  for (const [pattern, zh] of rules) {
    if (pattern.test(raw)) return zh;
  }
  if (/AbortError|aborted/i.test(name + " " + raw)) return "请求已取消";
  if (/TimeoutError|timeout/i.test(name + " " + raw)) return "请求超时，请稍后再试";
  if (/401|Unauthorized/i.test(raw)) return "身份认证失败，请检查密钥或重新登录";
  if (/403|Forbidden/i.test(raw)) return "没有访问权限，请检查配置或登录状态";
  if (/404|Not Found/i.test(raw)) return "请求的接口或资源不存在";
  if (/429|Too Many Requests/i.test(raw)) return "请求太频繁，触发限流，请稍后再试";
  if (/\b50[0234]\b|Internal Server Error|Bad Gateway|Service Unavailable/i.test(raw)) return "服务暂时不可用，请稍后再试";
  return fallback;
}
window.humanizeError = humanizeError;

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      headers: { "content-type": "application/json" },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch (error) {
    const err = new Error(humanizeError(error, "连不上本地服务，请双击「启动获客雷达.bat」重新启动后台"));
    err.network = true;
    err.cause = error;
    throw err;
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const err = new Error(humanizeError(data?.error || "", `请求失败（${response.status}）`));
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return data;
}

let toastTimer = null;
function toast(message, tone = "normal") {
  const node = $("#toast");
  node.classList.remove("out");
  const rawText = String(message ?? "").trim();
  const displayText =
    tone === "error" || /Failed to fetch|Load failed|NetworkError|fetch failed|ECONNREFUSED|Unexpected token/i.test(rawText)
      ? humanizeError(rawText, rawText || "操作失败，请稍后重试")
      : rawText;
  node.textContent = displayText;
  node.classList.toggle("error", tone === "error");
  node.classList.toggle("warn", tone === "warn");
  node.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (prefersReducedMotion()) {
      node.classList.add("hidden");
      return;
    }
    node.classList.add("out");
    setTimeout(() => node.classList.add("hidden"), 180);
  }, tone === "warn" ? 9000 : 4200);
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function animateNumber(el, to) {
  if (!el) return;
  const from = Number(el.textContent) || 0;
  const target = Number(to) || 0;
  if (from === target || prefersReducedMotion()) {
    el.textContent = target;
    return;
  }
  const start = performance.now();
  const dur = 380;
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(from + (target - from) * eased);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** 局部切换后只让下方内容区横向滑入，邻近区域不动 */
function slideIn(el, dir) {
  if (!el || prefersReducedMotion()) return;
  el.animate(
    [
      { transform: `translate3d(${42 * dir}px, 0, 0)`, opacity: 0.86 },
      { transform: "translate3d(0, 0, 0)", opacity: 1 },
    ],
    { duration: 260, easing: "cubic-bezier(.22, 1, .36, 1)" },
  );
}

/** 筛选胶囊点击：算出方向，等数据回来再滑入 */
async function switchChip(box, chip, load, target) {
  const chips = [...box.querySelectorAll(".chip")];
  const from = chips.findIndex((c) => c.classList.contains("active"));
  const to = chips.indexOf(chip);
  chips.forEach((c) => c.classList.toggle("active", c === chip));
  moveThumb(box, ".thumb", ".active", prefersReducedMotion());
  if (from === to) return;
  await load();
  slideIn(target, to > from ? 1 : -1);
}

function moveThumb(box, thSel = ".thumb", actSel = ".active", prev = false) {
  if (!box) return;
  let thumb = box.querySelector(thSel);
  let created = false;
  if (!thumb) {
    thumb = document.createElement("span");
    thumb.className = (thSel.startsWith(".") ? thSel.slice(1) : thSel).trim();
    thumb.setAttribute("aria-hidden", "true");
    box.prepend(thumb);
    created = true;
  }
  const active = box.querySelector(actSel);
  if (!active) {
    thumb.style.opacity = "0";
    return;
  }
  const instant = prev || created;
  if (instant) {
    thumb.style.transition = "none";
  } else if (thumb.style.transition === "none") {
    thumb.style.transition = "";
    void thumb.offsetWidth;
  }
  thumb.style.width = `${active.offsetWidth}px`;
  thumb.style.height = `${active.offsetHeight}px`;
  thumb.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
  thumb.style.opacity = "1";
  if (instant) {
    void thumb.offsetWidth;
    thumb.style.transition = "";
  }
}

function refreshAllThumbs() {
  const reduce = prefersReducedMotion();
  $$(".chips").forEach((box) => moveThumb(box, ".thumb", ".active", reduce));
  moveThumb($("#nav"), ".thumb", ".nav-item.active", true);
  $$(".seg[data-for]").forEach((seg) => seg.offsetWidth && moveThumb(seg, ".thumb", ".on", true));
}

function syncBodyModalLock() {
  const anyOpen = ["#settingsModal", "#sendModal", "#csvModal", "#acctQrModal", "#sendAuthModal"].some((sel) => {
    const el = $(sel);
    return el && !el.classList.contains("hidden");
  });
  document.body.classList.toggle("modal-open", anyOpen);
}

let magpieAutoProbed = false;

function openSettingsModal(panel = "basic") {
  const modal = $("#settingsModal");
  if (!modal) return;
  if (state.settings) fillSettings();
  else {
    renderBizFields();
    loadState().then(() => {
      if (state.settings && !modal.classList.contains("hidden")) fillSettings();
    }).catch(() => {});
  }
  modal.classList.remove("closing");
  modal.classList.remove("hidden");
  syncBodyModalLock();
  const targetBtn = document.querySelector(`#settingsNav [data-panel="${panel}"]`);
  // 打开弹窗时直接落到目标页签：不滑块、不横推，只有用户手动切页签才有动效
  $("#settingsNav").dataset.instant = "1";
  if (targetBtn) targetBtn.click();
  else {
    const active = document.querySelector("#settingsNav .settings-nav-item.active");
    if (active) active.click();
  }
  delete $("#settingsNav").dataset.instant;
  moveThumb($("#settingsNav"), ".thumb", ".active", true);
  if (!magpieAutoProbed) {
    magpieAutoProbed = true;
    probeMagpie();
  }
}

function closeSettingsModal() {
  closeAllSelects();
  stopAllQr();
  dismissModal($("#settingsModal"));
}

function openSettingsPanel(panel) {
  openSettingsModal(panel || "basic");
}

// ---------- 搜作品 / 采评论筛选条件（存到服务端设置；快扫、AI 助手、MCP、评论监控共用） ----------
let collectFiltersApplied = false;
let collectFiltersSaveTimer = null;
const FILTER_FIELDS = ["fWorkDays", "fWorkSort", "fWorkType", "fWorkMinComments", "fWorkExpand", "fWorkDeep", "fCommentDays", "fCommentLoc", "fCommentInclude", "fCommentExclude"];

function readWorkFilters() {
  return {
    publishDays: Number($("#fWorkDays")?.value) || 0,
    sortType: $("#fWorkSort")?.value || "0",
    contentType: $("#fWorkType")?.value || "0",
    minComments: Math.max(0, Number($("#fWorkMinComments")?.value) || 0),
    expand: ($("#fWorkExpand")?.value ?? "1") !== "0",
    deep: $("#fWorkDeep")?.value === "1",
  };
}

function readCommentFilters() {
  return {
    sinceDays: Number($("#fCommentDays")?.value) || 0,
    locations: ($("#fCommentLoc")?.value || "").trim(),
    includeWords: ($("#fCommentInclude")?.value || "").trim(),
    excludeWords: ($("#fCommentExclude")?.value || "").trim(),
  };
}

function filterSummaryParts() {
  const w = readWorkFilters();
  const c = readCommentFilters();
  const parts = [sourcesLabel(panelSources()), `搜 ${panelWorkLimit()} 篇`];
  if (w.publishDays) parts.push(`作品近 ${w.publishDays} 天`);
  if (w.sortType === "1") parts.push("按点赞");
  if (w.sortType === "2") parts.push("按最新");
  if (w.contentType === "1") parts.push("只要视频");
  if (w.contentType === "2") parts.push("只要图文");
  if (w.minComments) parts.push(`作品评论 ≥ ${w.minComments}`);
  if (!w.expand) parts.push("只搜原词");
  else {
    // 搜索框里的词对上了哪项业务（和后台 search-plan.mjs 同一个认法：开头是地区词，剩下的对得上行业词）
    const kw = ($("#keywordInput")?.value || "").trim();
    const prof = (state.settings?.searchProfiles || []).find((p) => {
      const r = [...p.region].sort((a, b) => b.length - a.length).find((x) => kw.startsWith(x));
      if (!r) return false;
      const rest = kw.slice(r.length);
      return !rest || p.words.some((x) => rest.includes(x) || x.includes(rest));
    });
    parts.push(prof ? `按业务：${prof.city}·${prof.industry}（地区 ${prof.region.length} 词 · 行业 ${prof.words.length} 词）` : kw ? "没对上业务，只搜原词" : "扩展搜索");
    if (w.deep) parts.push("深挖区县");
  }
  parts.push(`每篇采 ${panelCommentLimit()} 条`);
  if (c.sinceDays) parts.push(`评论近 ${c.sinceDays} 天`);
  if (c.locations) parts.push(`归属地 ${c.locations}`);
  if (c.includeWords) parts.push(`含 ${c.includeWords}`);
  if (c.excludeWords) parts.push(`排除 ${c.excludeWords}`);
  return parts.filter(Boolean);
}

function renderFilterSummary() {
  const el = $("#filterSummary");
  if (!el) return;
  // 标签只是展示当前条件，统一淡雾主色；要改点右边「修改」
  el.innerHTML = filterSummaryParts()
    .map((p) => `<span class="filter-token">${escapeHtml(p)}</span>`)
    .join("");
}

function readCollectFilters() {
  return { work: readWorkFilters(), comment: readCommentFilters() };
}

function saveCollectFilters({ immediate = false } = {}) {
  renderFilterSummary();
  clearTimeout(collectFiltersSaveTimer);
  const run = async () => {
    try {
      const { settings } = await api("/api/settings", { method: "POST", body: { collectFilters: readCollectFilters() } });
      if (settings) state.settings = settings;
    } catch (error) {
      toast(`筛选条件没保存上：${error.message}`, "error");
    }
  };
  if (immediate) return run();
  collectFiltersSaveTimer = setTimeout(run, 600);
  return Promise.resolve();
}

/** 把服务端存的筛选填回面板（只在首次载入时做，免得覆盖正在改的值） */
function applyCollectFilters(saved) {
  if (!saved) return;
  const w = saved.work || {};
  const c = saved.comment || {};
  const join = (v) => (Array.isArray(v) ? v.join("，") : String(v || ""));
  const values = {
    fWorkDays: w.publishDays ?? 0,
    fWorkSort: w.sortType ?? "0",
    fWorkType: w.contentType ?? "0",
    fWorkMinComments: w.minComments ?? 0,
    fWorkExpand: w.expand === false || w.expand === "0" ? "0" : "1",
    fWorkDeep: w.deep === true || w.deep === "1" ? "1" : "0",
    fCommentDays: c.sinceDays ?? 0,
    fCommentLoc: join(c.locations),
    fCommentInclude: join(c.includeWords),
    fCommentExclude: join(c.excludeWords),
  };
  for (const [id, v] of Object.entries(values)) {
    const el = $(`#${id}`);
    if (!el) continue;
    el.value = String(v);
    // 下拉里没有这个值（比如 AI 设了 14 天），就临时加一项
    if (el.tagName === "SELECT") {
      if (el.value !== String(v) && /Days$/.test(id) && Number(v) > 0) {
        const opt = document.createElement("option");
        opt.value = String(v);
        opt.textContent = `近 ${v} 天`;
        el.appendChild(opt);
        el.value = String(v);
      }
      syncSelectLabel(el);
    }
  }
  renderFilterSummary();
}

function initCollectFilters() {
  for (const id of FILTER_FIELDS) {
    const el = $(`#${id}`);
    if (!el) continue;
    el.addEventListener("change", () => saveCollectFilters());
    el.addEventListener("input", () => saveCollectFilters());
  }
  // 搜作品数、每篇评论：自己填数，超出范围自动拉回；填了就记在本机，下次打开照旧
  for (const id of ["workSearchLimit", "commentLimit"]) {
    const el = $(`#${id}`);
    if (!el) continue;
    const saved = Number(uiStore.get(`aiLead.${id}`));
    if (saved > 0) el.value = String(clampLimit(el, saved));
    el.addEventListener("input", debounce(renderFilterSummary, 250));
    el.addEventListener("change", () => {
      el.value = String(clampLimit(el, el.value));
      uiStore.set(`aiLead.${id}`, el.value);
      renderFilterSummary();
    });
  }
  // 搜索框换词时，筛选条上「按业务：…」跟着变
  $("#keywordInput")?.addEventListener("input", debounce(renderFilterSummary, 250));
  const srcPair = [["#srcDouyin", "#srcXhs"], ["#srcXhs", "#srcDouyin"], ["#setSrcDouyin", "#setSrcXhs"], ["#setSrcXhs", "#setSrcDouyin"]];
  for (const [a, b] of srcPair) {
    $(a)?.addEventListener("change", (event) => {
      if (!guardSources($(a), $(b))) {
        event.stopImmediatePropagation();
        return;
      }
      renderFilterSummary();
      // 筛选条里改的通道马上存成默认（和「平台接入」里的同一份），关了再开不回退
      if (a === "#srcDouyin" || a === "#srcXhs") savePanelSources();
    });
  }
  // 摘要行本身不能点（免得把标签当按钮）；只有「修改」按钮负责展开收起
  const panel = $("#collectFilters");
  const editBtn = $("#filterEditBtn");
  panel?.querySelector("summary")?.addEventListener("click", (event) => event.preventDefault());
  editBtn?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    panel.open = !panel.open;
  });
  panel?.addEventListener("toggle", () => {
    if (!editBtn) return;
    editBtn.setAttribute("aria-expanded", String(panel.open));
    editBtn.querySelector("span").textContent = panel.open ? "收起" : "修改";
  });
  // 面板收着时按钮量不到宽度，展开后再把滑块对上
  $("#collectFilters")?.addEventListener("toggle", (event) => {
    if (!event.currentTarget.open) return;
    requestAnimationFrame(() => $$("#collectFilters .seg[data-for]").forEach((seg) => moveThumb(seg, ".thumb", ".on", true)));
  });
  renderFilterSummary();
}

/** 数字框按自己的 min / max 取整拉回范围，空的或乱填就用默认值 */
function clampLimit(el, raw) {
  const min = Number(el.min) || 1;
  const max = Number(el.max) || 500;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return Number(el.defaultValue) || min;
  return Math.max(min, Math.min(max, n));
}

function panelWorkLimit() {
  const el = $("#workSearchLimit");
  return el ? clampLimit(el, el.value) : 20;
}

function panelCommentLimit() {
  const el = $("#commentLimit");
  return el ? clampLimit(el, el.value) : 30;
}

const uiStore = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

async function savePanelSources() {
  const src = panelSources();
  try {
    const { settings } = await api("/api/settings", { method: "POST", body: { searchSources: src } });
    if (settings) state.settings = settings;
    else state.settings = { ...(state.settings || {}), searchSources: src };
  } catch (error) {
    toast(`通道没保存上：${error.message}`, "error");
  }
}

/** AI 助手动作里带的筛选参数，写进面板并保存 */
async function applyAiFilters(action) {
  const workKeys = ["publishDays", "sortType", "contentType", "minComments"];
  const commentKeys = ["sinceDays", "locations", "includeWords", "excludeWords"];
  let touched = false;
  const current = readCollectFilters();
  for (const key of [...workKeys, ...commentKeys]) {
    if (action[key] === undefined || action[key] === null) continue;
    touched = true;
    const v = Array.isArray(action[key]) ? action[key].join("，") : String(action[key]);
    if (workKeys.includes(key)) current.work[key] = v;
    else current.comment[key] = v;
  }
  if (!touched) return;
  applyCollectFilters(current);
  await saveCollectFilters({ immediate: true });
  appendAiMessage("ai", `已按你说的改了筛选：${filterSummaryParts().join(" · ")}`);
}

function fmtDay(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  if (date.getFullYear() === new Date().getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function fmtDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function switchTab(tab) {
  if (tab === "settings") {
    openSettingsModal("basic");
    return;
  }
  if (tab === "help") {
    openSettingsModal("help");
    return;
  }
  const aliasMap = { collect: "works", quick: "works", script: "viral" };
  const normalized = aliasMap[tab] || tab;
  const order = ["home", "works", "comments", "leads", "dm", "monitor", "viral"];
  const dir = order.indexOf(normalized) >= order.indexOf(state.activeTab) ? 1 : -1;
  state.activeTab = normalized;
  if (location.hash !== `#${normalized}`) history.replaceState(null, "", `#${normalized}`);
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.tab === normalized));
  moveThumb($("#nav"), ".thumb", ".nav-item.active", prefersReducedMotion());
  $$(".mobile-tab").forEach((item) => item.classList.toggle("active", item.dataset.tab === normalized));
  $$(".view").forEach((view) => view.classList.add("hidden"));
  const nextView = $(`#view-${normalized}`);
  if (!nextView) return;
  nextView.classList.remove("hidden");
  if (!prefersReducedMotion()) {
    nextView.animate(
      [
        { transform: `translate3d(${42 * dir}px, 0, 0)`, opacity: 0.86 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      { duration: 260, easing: "cubic-bezier(.22, 1, .36, 1)" },
    );
  }
  const titles = {
    home: "首页",
    works: "作品采集",
    comments: "评论采集",
    dm: "自动私信",
    script: "评论话术",
    monitor: "评论监控",
    leads: "客户库",
    quick: "一键获客",
    viral: "爆款仿写",
    settings: "账号与设置",
    help: "使用说明",
  };
  $("#pageTitle").textContent = titles[normalized] || "";
  if (normalized === "home") renderHome();
  if (normalized === "works") loadWorks();
  if (normalized === "comments") loadComments();
  if (normalized === "dm") loadDm();
  if (normalized === "leads") loadLeads();
  if (normalized === "quick") {
    /* 一键获客页面无需额外初始化 */
  }
  if (normalized === "viral") {
    fillViralBatches();
    loadViralPreview();
    loadContentDrafts();
  }
  if (normalized === "monitor") loadMonitors();
  if (normalized === "settings") {
    fillSettings();
    loadMonitors();
  }
}

function renderHome() {
  const counts = state.counts || {};
  const homeStats = $("#homeStats");
  if (homeStats) {
    homeStats.innerHTML = `
      <div class="home-stat"><strong>${counts.leads || 0}</strong><span>客户</span></div>
      <div class="home-stat"><strong>${state.worksTotal || state.works.length || 0}</strong><span>作品</span></div>
      <div class="home-stat"><strong>${state.commentSummary.total || 0}</strong><span>评论</span></div>
      <div class="home-stat"><strong>${counts.sentToday || 0}</strong><span>今日私信</span></div>`;
  }
  const homeQuick = $("#homeQuick");
  if (homeQuick) {
    homeQuick.innerHTML = `
      <button class="mini-btn solid" data-home-go="works">搜同行作品</button>
      <button class="mini-btn" data-home-go="comments">采评论挑客户</button>
      <button class="mini-btn" data-home-go="leads">看客户库</button>
      <button class="mini-btn" data-home-go="viral">爆款仿写</button>`;
  }
  const homeBatches = $("#homeBatches");
  if (homeBatches) {
    const batches = state.batches || [];
    homeBatches.innerHTML = batches.length
      ? batches
          .slice(0, 3)
          .map(
            (b) => `
        <article class="batch-card">
          <div class="batch-top">
            <div class="batch-keyword">${escapeHtml(b.keyword)}</div>
            <div class="batch-date">${fmtDate(b.createdAt)}</div>
          </div>
          <div class="batch-stats">
            <div><b>${b.videoCount}</b>条视频</div>
            <div><b>${b.commentCount}</b>条评论</div>
            <div><b>${b.leadCount}</b>个客户</div>
          </div>
        </article>`,
          )
          .join("")
      : `<div class="empty"><div class="empty-mark">01</div><h3>还没有采集批次</h3><p>去「作品采集」输入关键词开始。</p></div>`;
  }
}

function acctUseRow(label, used, limit) {
  const cls = used >= limit ? "full" : limit - used <= 3 ? "warn" : "";
  const ratio = Math.min(1, used / Math.max(1, limit));
  return `<div class="acct-use ${cls}">
    <svg class="quota-ring" viewBox="0 0 46 46" aria-hidden="true"><circle class="bg" cx="23" cy="23" r="20"/><circle class="fg" cx="23" cy="23" r="20" style="--q:${ratio}"/></svg>
    <div class="acct-use-num"><b>${used}</b><small>/ ${limit}</small></div>
    <span>${label}</span></div>`;
}

function renderAccountBoard() {
  const box = $("#dmAccountBoard");
  if (!box || !state.accounts) return;
  const { limit, platforms } = state.accounts;
  box.innerHTML = Object.entries(ACCT_PLATFORMS)
    .map(([p, cfg]) => {
      const info = platforms[p];
      const usable = info.accounts.filter((a) => a.loginStatus === "ok" && !a.limitedToday);
      const left = info.actions
        .map((act) => `${ACTION_LABEL[act]} ${usable.reduce((n, a) => n + Math.max(0, limit - a.used[act]), 0)} 条`)
        .join("、");
      const cards = info.accounts
        .map((a) => {
          const full = info.actions.every((act) => a.used[act] >= limit);
          let tag;
          if (a.loginStatus !== "ok") tag = '<span class="badge warn dot">登录过期</span>';
          else if (a.limitedToday) tag = '<span class="badge crit dot">今天被限流</span>';
          else if (full) tag = '<span class="badge mute">今日已满</span>';
          else if (a.current) tag = '<span class="badge biz dot">正在用</span>';
          else tag = '<span class="badge mute">排队轮换</span>';
          const foot =
            a.loginStatus !== "ok"
              ? '<span>不参与轮换</span><button class="ghost-btn small" data-open-platform="1">去重扫</button>'
              : a.limitedToday
                ? `<span title="${escapeHtml(a.limitedReason)}">明天恢复 · ${escapeHtml(a.limitedReason.slice(0, 16))}</span>`
                : full
                  ? "<span>明天 0 点恢复</span>"
                  : `<span>第 ${a.slot} 个</span>`;
          return `<div class="acct-card ${a.current && a.loginStatus === "ok" && !a.limitedToday && !full ? "live" : ""}">
            <div class="acct-slot-top"><div class="acct-card-name"><div class="acct-name">${escapeHtml(acctName(a))}</div></div>${tag}</div>
            <div class="acct-rings">${info.actions.map((act) => acctUseRow(ACTION_LABEL[act], a.used[act], limit)).join("")}</div>
            <div class="acct-card-foot">${foot}</div>
          </div>`;
        })
        .join("");
      return `<section class="acct-board-plat">
        <div class="acct-board-head"><h2>${cfg.name}</h2><span>${usable.length} 个号可用 · 今天还能${left}</span></div>
        <div class="acct-cards">${
          cards ||
          `<div class="acct-slot empty"><div class="acct-meta">还没登记${cfg.name}号</div><div class="acct-slot-actions"><button class="primary-btn small" data-open-platform="1">去扫码登记</button></div></div>`
        }</div>
      </section>`;
    })
    .join("");
}

async function loadDm() {
  const banner = $("#dmQueueBanner");
  const list = $("#dmQueueList");
  if (!banner || !list) return;
  try {
    const [qState] = await Promise.all([api("/api/queue"), loadAccounts().catch(() => null)]);
    renderAccountBoard();
    const queued = (qState.queue || []).length;
    const waiting = qState.waiting || [];
    const paused = Boolean(qState.paused);
    const notice = $("#dmNotice");
    const fresh = qState.notice && Date.now() - Date.parse(qState.notice.at) < 30 * 60_000;
    notice.classList.toggle("hidden", !fresh);
    if (fresh) notice.textContent = qState.notice.text;
    $("#dmSentToday").textContent = state.counts.sentToday || 0;
    $("#dmQueued").textContent = queued + waiting.length;
    const limit = state.accounts?.limit || state.settings.dailyLimit || 20;
    $("#dmDryRunNote").textContent = state.settings.dryRun
      ? "当前是演练模式：只会生成发送计划，不会真的发，也不占额度。"
      : `演练已关闭：确认后才会真发。每个号每天私信、回复评论各 ${limit} 条，发满自动换下一个已登录的号；同一平台所有号都满了才停下来等明天。`;
    const waitHtml = waiting
      .map(
        (item) => `
        <div class="queue-item waiting">
          <span class="q-avatar">${escapeHtml((item.nickname || "?").slice(0, 1))}</span>
          <div class="q-txt"><div><b>${escapeHtml(item.nickname)}</b> · ${ACTION_LABEL[item.action] || "私信"}</div><small>${escapeHtml(item.phase || "等额度")}</small></div>
          <span class="badge mute">等额度</span>
        </div>`,
      )
      .join("");
    if (!paused && !queued) {
      banner.classList.add("hidden");
      list.innerHTML =
        waitHtml ||
        `<div class="empty"><div class="empty-mark">02</div><h3>队列是空的</h3><p>去「客户库」勾选客户，确认发送后会排到这里。</p></div>`;
      return;
    }
    banner.classList.remove("hidden");
    banner.classList.toggle("paused", paused);
    $("#dmQueueText").textContent = paused
      ? `${qState.pauseReason || "队列已熔断暂停"}（待发 ${queued} 条）`
      : `发送队列运行中：剩余 ${queued} 条，按 ${fmtDelayRange()}拟人化间隔执行`;
    $("#dmResumeBtn").classList.toggle("hidden", !paused);
    list.innerHTML = (qState.queue || [])
      .slice(0, 20)
      .map(
        (item) => `
        <div class="queue-item">
          <span class="q-avatar">${escapeHtml((item.nickname || "?").slice(0, 1))}</span>
          <div class="q-txt"><div><b>${escapeHtml(item.nickname)}</b> · ${ACTION_LABEL[item.action] || "私信"}${item.accountName ? ` · 用「${escapeHtml(item.accountName)}」` : ""}</div>
            <small>${escapeHtml(item.phase || item.status || "排队")}</small>
            ${item.error ? `<div class="status-note">${escapeHtml(item.error)}</div>` : ""}</div>
          ${item.dryRun ? '<span class="badge mute">演练</span>' : '<span class="badge warn dot">真发</span>'}
        </div>`,
      )
      .join("") + waitHtml;
  } catch (error) {
    toast(error.message, "error");
  }
}

/* ---------------- Magpie 接入（AI 与模型） ---------------- */

const MAGPIE_API_BASE = "http://127.0.0.1:3425/v1";

function isMagpieBase(value) {
  return /^https?:\/\/(127\.0\.0\.1|localhost):3425\/v1\/?$/i.test(String(value || "").trim());
}

async function probeMagpie({ manual = false } = {}) {
  state.magpie = { ...state.magpie, status: "probing" };
  renderMagpieUi();
  try {
    const res = await api("/api/magpie/probe");
    if (!res.ok) {
      state.magpie = { status: "error", models: [], error: res.error || "未知错误" };
    } else {
      state.magpie = { status: "ok", models: Array.isArray(res.models) ? res.models : [], error: "" };
      if (manual) toast("Magpie 已连接");
    }
  } catch (error) {
    state.magpie = { status: "error", models: [], error: error.message };
  }
  renderMagpieUi();
}

/** 切到本机 Magpie 兼容网关：强制切 aiMode=api、清空 Key、补齐模型并同步打分通道 */
async function applyMagpie() {
  $("#setApiBase").value = MAGPIE_API_BASE;
  $("#setApiKey").value = "";
  const sel = $("#setAiMode");
  if (sel) {
    sel.value = "api";
    syncSelectLabel(sel);
  }
  syncAiFallbackSeg();
  if (state.magpie.status !== "ok" || !(state.magpie.models || []).length) {
    await probeMagpie();
  }
  const models = state.magpie.models || [];
  const curModel = $("#setApiModel").value.trim();
  if (!curModel && models.length) {
    $("#setApiModel").value = models[0];
  }
  renderMagpieUi();
  const saved = await saveSettings({ silent: true });
  if (!saved) return false;
  const model = $("#setApiModel").value.trim();
  toast(model ? `已切到本机 Magpie 网关：${model.split("/").pop()}` : "已切到本机 Magpie 网关，请在「API 与打分」选一个模型");
  return true;
}

function renderMagpieUi() {
  const m = state.magpie;
  const probeBtn = $("#magpieProbeBtn");
  const status = $("#magpieStatus");
  const applyBtn = $("#magpieApplyBtn");
  const probing = m.status === "probing";
  const connected = m.status === "ok" && isMagpieBase($("#setApiBase")?.value);

  if (probeBtn) {
    probeBtn.disabled = probing;
    probeBtn.textContent = probing ? "检测中…" : m.status === "ok" || m.status === "error" ? "重新检测" : "检测";
  }
  if (status) {
    // 已接入：绿；检测到但没接入：主色；没检测到：灰
    const cls = probing ? "busy" : connected ? "ok" : m.status === "ok" ? "biz" : "off";
    status.className = `ai-conn ${cls}`;
    const text = probing
      ? "检测中…"
      : connected
        ? `已接入 · ${m.models.length} 个模型`
        : m.status === "ok"
          ? `检测到 · 还没接入`
          : m.status === "error"
            ? "没检测到"
            : "未检测";
    status.innerHTML = `<i></i>${escapeHtml(text)}`;
    status.title = m.status === "error" ? m.error : connected ? "AI 正在走本机 Magpie 网关" : "";
  }
  if (applyBtn) {
    // 已接入就不再显示「接入」按钮，状态看左边的绿色胶囊
    applyBtn.classList.toggle("hidden", connected || m.status !== "ok");
    applyBtn.disabled = probing;
    applyBtn.title = "把 API 地址设为本机 Magpie 网关、清空 Key";
  }

  renderModelField();
}

/** 模型只保留一个入口：Magpie 可用且地址是 Magpie 网关时用下拉，否则退回手动输入框。 */
function renderModelField() {
  const input = $("#setApiModel");
  const select = $("#apiModelSelect");
  if (!input || !select) return;
  const wrap = select.closest(".maitian-select") || select;
  const base = String($("#setApiBase").value || "").trim().replace(/\/+$/, "");
  // 优先用「读取模型」从当前地址读到的列表；没读过且是 Magpie 地址，就用探测到的列表
  const models =
    state.apiModels && state.apiModels.base === base
      ? state.apiModels.list
      : state.magpie.status === "ok" && isMagpieBase(base)
        ? state.magpie.models || []
        : [];
  const useSelect = models.length > 0;
  const note = $("#modelFieldNote");
  if (note) note.textContent = useSelect ? `可选 ${models.length} 个` : "点「读取模型」列出能用的";

  input.classList.toggle("hidden", useSelect);
  wrap.classList.toggle("hidden", !useSelect);
  renderScoreModels(models);
  if (!useSelect) return;

  const current = input.value.trim();
  if (current && !models.includes(current)) state.customModels.add(current);
  const customs = [...state.customModels].filter((m) => !models.includes(m));

  let html = "";
  if (!current) html += `<option value="" data-ms-hidden="1">选一个模型</option>`;
  html += customs
    .map((m) => `<option value="${escapeHtml(m)}" data-group="自定义" data-short="${escapeHtml(m)}">${escapeHtml(m)}</option>`)
    .join("");
  html += models.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");

  const signature = `${current}\n${customs.join("|")}\n${models.join("|")}`;
  if (select.dataset.signature !== signature) {
    select.innerHTML = html;
    select.dataset.signature = signature;
  }
  select.value = current;
  syncSelectLabel(select);
}

/* ---------------- 业务情况：分栏填 + AI 帮拆（拼成一段存进 business） ---------------- */

const BIZ_FIELDS = [
  { k: "product", label: "卖什么", need: true, hint: "产品或服务，越具体越好" },
  { k: "people", label: "卖给谁", need: true, hint: "什么样的人最可能买" },
  { k: "area", label: "在哪做", need: true, hint: "外地的评论 AI 会降分" },
  { k: "edge", label: "优势卖点", need: false, hint: "私信草稿会用它开口" },
  { k: "price", label: "价格或门槛", need: false, hint: "填了 AI 更会判断谁买得起" },
  { k: "deny", label: "不承诺、不能说的", need: false, hint: "AI 写私信时会避开，防违规", wide: true },
];
// 提示语按行业关键词换例子，不写死某个行业
const BIZ_EXAMPLES = {
  loan: { product: "房屋抵押、车抵、企业经营周转", people: "本地有房或有车的个体户、小老板", area: "本市及周边", edge: "流程透明、方案匹配快", price: "按银行实际政策评估", deny: "不说包通过、无视资质、秒批" },
  drive: { product: "C1 / C2 驾照培训", people: "想考驾照的学生、上班族", area: "本地市区", edge: "周末班、随到随学", price: "透明学费、可分期", deny: "不说包过、保过" },
  generic: { product: "你卖的产品或服务", people: "最可能买的人", area: "你服务的城市或区域", edge: "比同行强在哪", price: "大概价格或购买门槛", deny: "不能承诺、平台不让说的话" },
};
function bizExamples() {
  const ind = String($("#setIndustry")?.value || "");
  if (/贷|借|融资|信用|抵押/.test(ind)) return BIZ_EXAMPLES.loan;
  if (/驾校|学车|驾照|考驾/.test(ind)) return BIZ_EXAMPLES.drive;
  return BIZ_EXAMPLES.generic;
}
const bizState = { v: {}, used: false }; // used：用过分栏（存过或这次填过），全清空时业务情况也跟着清空

function composeBusiness(v) {
  const parts = [];
  if (v.product) parts.push(`我们做${v.product}`);
  if (v.people) parts.push(`主要服务${v.people}`);
  if (v.area) parts.push(`只做${v.area}`);
  if (v.edge) parts.push(`优势是${v.edge}`);
  if (v.price) parts.push(`价格和门槛：${v.price}`);
  let t = parts.join("，");
  if (t) t += "。";
  if (v.deny) t += `${t ? "\n" : ""}不承诺、不能说：${v.deny}。`;
  return t;
}

function renderBizFields() {
  const box = $("#bizFields");
  if (!box) return;
  const ex = bizExamples();
  box.innerHTML = BIZ_FIELDS.map(
    (f) => `<label class="field${f.wide ? " wide" : ""}"><span>${escapeHtml(f.label)}${f.need ? '<em class="need">必填</em>' : ""}<small>${escapeHtml(f.hint)}</small></span><input type="text" data-biz="${f.k}" maxlength="300" placeholder="如：${escapeHtml(ex[f.k])}" value="${escapeHtml(bizState.v[f.k] || "")}" /></label>`,
  ).join("");
  renderBizOut();
}

function renderBizOut() {
  const out = $("#bizOut");
  if (!out) return;
  const miss = BIZ_FIELDS.filter((f) => f.need && !String(bizState.v[f.k] || "").trim()).map((f) => f.label);
  const t = composeBusiness(bizState.v);
  out.innerHTML = `<div class="h"><span>AI 实际读到的</span><b class="${miss.length ? "miss" : ""}">${miss.length ? `还差 ${miss.length} 项必填` : "填好了"}</b></div><div class="t">${t ? escapeHtml(t) : '<span class="miss">还没填</span>'}</div>${miss.length ? `<div class="miss">没填：${escapeHtml(miss.join("、"))}。这几项不填，AI 只能按常识猜。</div>` : ""}`;
}

function fillBusiness(s) {
  const fields = s.businessFields && typeof s.businessFields === "object" ? s.businessFields : null;
  const hasAnyField = Boolean(fields && BIZ_FIELDS.some((f) => String(fields[f.k] || "").trim()));
  bizState.v = hasAnyField ? { ...fields } : {};
  bizState.used = hasAnyField;
  // 以前只填过一大段、还没分栏的：放进上面的框，点「帮我拆」就能拆
  const paste = $("#bizPaste");
  if (paste) paste.value = !hasAnyField && s.business ? s.business : "";
  $("#setBusiness").value = s.business || "";
  renderBizFields();
}

/** 保存用：有分栏就拼成一段；一栏都没填时保留原来的一段话，不清空老数据 */
function businessForSave() {
  const any = BIZ_FIELDS.some((f) => String(bizState.v[f.k] || "").trim());
  if (!any) return bizState.used ? { business: "", businessFields: null } : { business: $("#setBusiness").value, businessFields: null };
  const text = composeBusiness(bizState.v);
  $("#setBusiness").value = text;
  const fields = {};
  for (const f of BIZ_FIELDS) fields[f.k] = String(bizState.v[f.k] || "").trim();
  return { business: text, businessFields: fields };
}

async function splitBusiness() {
  const btn = $("#bizSplitBtn");
  const text = $("#bizPaste").value.trim();
  if (!text) {
    toast("先在框里贴一段业务介绍", "error");
    $("#bizPaste").focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = "拆分中…";
  try {
    const res = await api("/api/business/split", { method: "POST", body: { text, industry: $("#setIndustry").value } });
    // 只填 AI 拆出来的栏，没拆出来的保留你原来填的
    for (const f of BIZ_FIELDS) if (res.fields[f.k]) bizState.v[f.k] = res.fields[f.k];
    bizState.used = true;
    renderBizFields();
    $$("#bizFields input").forEach((i) => {
      if (res.fields[i.dataset.biz]) i.classList.add("bz-flash");
    });
    await saveSettings({ silent: true });
    toast("拆好了，检查一下各栏，不对直接改");
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "帮我拆成几栏";
  }
}

function bindBusiness() {
  const box = $("#bizFields");
  if (!box) return;
  let timer = null;
  box.addEventListener("input", (event) => {
    const k = event.target.dataset?.biz;
    if (!k) return;
    bizState.v[k] = event.target.value;
    bizState.used = true;
    renderBizOut();
    setAutoSaveHint("输入中…", "saving");
    clearTimeout(timer);
    timer = setTimeout(() => saveSettings({ silent: false }), 450);
  });
  $("#bizSplitBtn")?.addEventListener("click", splitBusiness);
  // 行业关键词改了，提示语跟着换例子
  $("#setIndustry")?.addEventListener("input", debounce(renderBizFields, 300));
  // 首屏先渲染 6 栏骨架与示例提示，避免接口返回前打开设置出现空白
  renderBizFields();
}

/* ---------------- 挑客户打分：勾 2–3 个模型一起打分 ---------------- */

const scoreUi = { multi: false, picked: [], query: "", models: [], apiModels: [], channelKey: "" };
const SCORE_PICK_KEY = "aiScoreModelsLast";
const SCORE_PICK_BY_CH_KEY = "aiScoreModelsByChannel";
// 默认推荐三家不同的国产模型，不容易一起判错
const SCORE_RECOMMEND = ["trae-cn/DeepSeek-V4-Pro-max", "trae-cn/kimi-k3-max", "trae-cn/Doubao-Seed-2.1-Pro"];
const VENDOR_ORDER = ["DeepSeek（深度求索）", "Kimi（月之暗面）", "豆包（字节）", "GLM（智谱）", "混元（腾讯）", "MiniMax", "千问（阿里）", "MiMo（小米）", "国外模型", "Magpie 分组"];

function modelVendor(m) {
  const s = String(m).toLowerCase();
  if (s.startsWith("group/")) return ["gp", "Magpie 分组", "组"];
  if (s.includes("deepseek")) return ["ds", "DeepSeek（深度求索）", "深"];
  if (s.includes("kimi")) return ["km", "Kimi（月之暗面）", "K"];
  if (s.includes("doubao") || s.includes("seed")) return ["db", "豆包（字节）", "豆"];
  if (s.includes("glm")) return ["glm", "GLM（智谱）", "智"];
  if (s.includes("hy4") || s.includes("hy3") || s.includes("hunyuan")) return ["hy", "混元（腾讯）", "混"];
  if (s.includes("minimax")) return ["mm", "MiniMax", "M"];
  if (s.includes("qwen")) return ["qw", "千问（阿里）", "千"];
  if (s.includes("mimo")) return ["mi", "MiMo（小米）", "米"];
  return ["fx", "国外模型", "外"];
}
const modelShort = (m) => String(m).split("/").pop();
const vendorBadge = (m) => {
  const [k, , t] = modelVendor(m);
  return `<span class="vd ${k}" aria-hidden="true">${t}</span>`;
};

function readScoreChannelMap() {
  try {
    const map = JSON.parse(localStorage.getItem(SCORE_PICK_BY_CH_KEY) || "{}");
    return map && typeof map === "object" ? map : {};
  } catch {
    return {};
  }
}

function writeScoreChannelPick(channelKey, picked) {
  if (!channelKey) return;
  try {
    const map = readScoreChannelMap();
    map[channelKey] = picked.slice(0, 3);
    localStorage.setItem(SCORE_PICK_BY_CH_KEY, JSON.stringify(map));
    if (channelKey === "api") localStorage.setItem(SCORE_PICK_KEY, JSON.stringify(picked.slice(0, 3)));
  } catch {}
}

/** 根据当前正在用的 AI 通道，动态决定「挑客户打分」的候选模型与单/多模型能力 */
function activeScoreContext() {
  const mode = $("#setAiMode")?.value || state.settings?.aiMode || "auto";
  const apiBase = String($("#setApiBase")?.value || state.settings?.apiBase || "").trim();
  const apiOn = mode === "api" || (mode === "auto" && Boolean(apiBase));
  const brains = Array.isArray(state.agentsOverview?.brains) ? state.agentsOverview.brains : [];
  if (apiOn) {
    const magpieBrain = brains.find((b) => b.id === "magpie");
    const fallbackModels = isMagpieBase(apiBase) && Array.isArray(magpieBrain?.models) ? magpieBrain.models : [];
    const models = scoreUi.apiModels.length ? scoreUi.apiModels.slice() : fallbackModels.slice();
    return {
      key: "api",
      label: apiBase.startsWith("http://127.0.0.1:3425") ? "本机兼容网关（Magpie）" : "API 接口",
      supportsMulti: true,
      models,
      single: modelShort($("#setApiModel")?.value || state.settings?.apiModel || "") || "上面选的模型",
    };
  }
  const brain = brains.find((b) => b.id === mode);
  const names = {
    codebuddy: "腾讯 WorkBuddy",
    qwen: "通义千问 Qwen",
    kimi: "月之暗面 Kimi",
    ollama: "Ollama 本地模型",
    antigravity: "Antigravity 反重力命令行",
    claude: "Claude Code 命令行",
    codex: "Codex 命令行",
    rules: "关键词规则兜底",
  };
  const label = brain?.name || names[mode] || mode;
  const multiCli = ["codebuddy", "qwen", "kimi", "ollama"].includes(mode);
  const models = multiCli && Array.isArray(brain?.models) ? brain.models.slice() : [];
  const curCliModel =
    mode === "ollama"
      ? String(state.settings?.ollamaModel || brain?.activeModel || models[0] || "").trim()
      : String(state.settings?.cliModel || brain?.activeModel || models[0] || "").trim();
  const single = curCliModel && (!models.length || models.includes(curCliModel)) ? modelShort(curCliModel) : models[0] ? modelShort(models[0]) : label;
  return { key: mode, label, supportsMulti: multiCli, models, single };
}

function pickCrossVendorDefaults(models) {
  const picked = [];
  const seenVendor = new Set();
  for (const m of models) {
    const v = modelVendor(m)[1];
    if (seenVendor.has(v)) continue;
    seenVendor.add(v);
    picked.push(m);
    if (picked.length >= 3) break;
  }
  return picked;
}

function syncScoreChannel({ preservePickedIfMatch = true } = {}) {
  const ctx = activeScoreContext();
  const changed = scoreUi.channelKey && scoreUi.channelKey !== ctx.key;
  if (changed && scoreUi.picked.length) {
    writeScoreChannelPick(scoreUi.channelKey, scoreUi.picked);
  }
  scoreUi.channelKey = ctx.key;
  scoreUi.models = ctx.models;
  if (!ctx.supportsMulti) {
    scoreUi.picked = [];
    return ctx;
  }
  const validSet = new Set(ctx.models);
  const curValid = preservePickedIfMatch && !changed ? scoreUi.picked.filter((m) => !validSet.size || validSet.has(m)) : [];
  if (curValid.length) {
    scoreUi.picked = curValid.slice(0, 3);
    return ctx;
  }
  const map = readScoreChannelMap();
  const saved = Array.isArray(map[ctx.key]) ? map[ctx.key].filter((m) => !validSet.size || validSet.has(m)) : [];
  if (saved.length) {
    scoreUi.picked = saved.slice(0, 3);
  } else if (ctx.key === "api") {
    const rec = SCORE_RECOMMEND.filter((m) => validSet.has(m));
    scoreUi.picked = rec.length >= 2 ? rec : pickCrossVendorDefaults(ctx.models);
  } else {
    scoreUi.picked = pickCrossVendorDefaults(ctx.models);
  }
  return ctx;
}

function fillScoreModels(s) {
  const ctx = activeScoreContext();
  scoreUi.channelKey = ctx.key;
  scoreUi.picked = Array.isArray(s.scoreModels) ? s.scoreModels.slice(0, 3) : [];
  scoreUi.multi = scoreUi.picked.length > 0;
  if (!scoreUi.multi) {
    const map = readScoreChannelMap();
    const saved = Array.isArray(map[ctx.key]) ? map[ctx.key] : null;
    if (saved && saved.length) {
      scoreUi.picked = saved.slice(0, 3);
    } else if (ctx.key === "api") {
      try {
        const last = JSON.parse(localStorage.getItem(SCORE_PICK_KEY) || "[]");
        if (Array.isArray(last)) scoreUi.picked = last.slice(0, 3);
      } catch {}
    }
  }
}

/** 保存时用：关着存空列表，开着只存当前通道下有效的勾选模型（不到 2 个时后台不启用多模型） */
function scoreModelsForSave() {
  const ctx = activeScoreContext();
  if (!scoreUi.multi || !ctx.supportsMulti) return [];
  const validSet = new Set(ctx.models);
  return scoreUi.picked.filter((m) => !validSet.size || validSet.has(m)).slice(0, 3);
}

function renderScoreModels(models) {
  const block = $("#scoreModelsBlock");
  if (!block) return;
  if (Array.isArray(models)) scoreUi.apiModels = models.slice();
  const ctx = syncScoreChannel({ preservePickedIfMatch: true });
  const listModels = ctx.models;
  const seg = $("#scoreModeSeg");
  seg.querySelectorAll("button").forEach((b) => {
    const on = (b.dataset.multi === "1") === (scoreUi.multi && ctx.supportsMulti);
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
    b.disabled = b.dataset.multi === "1" && !ctx.supportsMulti;
  });
  moveThumb(seg, ".thumb", "button.on", true);
  $("#scoreModelsBody").classList.toggle("off", !scoreUi.multi || !ctx.supportsMulti);
  if (!scoreUi.multi || !ctx.supportsMulti) setScoreDd(false);

  const validSet = new Set(listModels);
  const picked = scoreUi.picked.filter((m) => !validSet.size || validSet.has(m)).slice(0, 3);
  scoreUi.picked = picked;
  $("#scoreModelChips").innerHTML = picked
    .map(
      (m) =>
        `<span class="sb-chip" title="${escapeHtml(m)}">${vendorBadge(m)}<span class="nm">${escapeHtml(modelShort(m))}</span><button type="button" data-score-unpick="${escapeHtml(m)}" title="去掉" aria-label="去掉 ${escapeHtml(modelShort(m))}"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button></span>`,
    )
    .join("");
  $("#scoreModelDd").classList.toggle("has-picked", picked.length > 0);
  $("#scoreModelCount").textContent = picked.length ? `已选 ${Math.min(picked.length, 3)}/3` : "";

  const q = scoreUi.query.trim().toLowerCase();
  const byVendor = new Map();
  for (const m of listModels) {
    if (q && !m.toLowerCase().includes(q)) continue;
    const g = modelVendor(m)[1];
    if (!byVendor.has(g)) byVendor.set(g, []);
    byVendor.get(g).push(m);
  }
  const list = $("#scoreModelList");
  if (!listModels.length) {
    list.innerHTML =
      ctx.key === "api"
        ? `<p class="sm-rule">先在上面填好 API 地址并点「读取模型」，才能在这里勾模型。</p>`
        : `<p class="sm-rule">当前通道（${escapeHtml(ctx.label)}）暂无可选模型列表，请先在「免密钥 AI」完成登录或点「刷新状态」。</p>`;
  } else {
    const html = VENDOR_ORDER.filter((g) => byVendor.has(g))
      .map(
        (g) =>
          `<div class="sb-grp">${escapeHtml(g)}</div><div class="sb-grid">${byVendor
            .get(g)
            .map((m) => {
              const on = picked.includes(m);
              const dis = !on && picked.length >= 3;
              const sub = String(m).includes("/") ? String(m).split("/")[0] : ctx.label;
              return `<button type="button" class="sb-item${on ? " on" : ""}" data-score-tog="${escapeHtml(m)}" ${dis ? "disabled" : ""} title="${escapeHtml(m)}" aria-pressed="${on}"><i></i>${vendorBadge(m)}<span class="n">${escapeHtml(modelShort(m))}<small>${escapeHtml(sub)}</small></span></button>`;
            })
            .join("")}</div>`,
      )
      .join("");
    list.innerHTML = html || `<p class="sm-rule">没有匹配的模型</p>`;
  }

  // 底部一句话：清楚写明当前按哪个通道、哪几个模型打分
  const note = $("#scoreModelNote");
  if (!ctx.supportsMulti) {
    note.textContent = `当前正在用「${ctx.label}」单个模型挑客户打分（该通道不支持多模型并发勾选）。`;
    note.classList.remove("warn");
  } else if (!scoreUi.multi) {
    note.textContent = `当前按「${ctx.label}」单个模型打分：${ctx.single}（可切右侧「几个一起打分」勾 2–3 个内置模型共同判客）。`;
    note.classList.remove("warn");
  } else if (picked.length < 2) {
    note.textContent = `至少勾 2 个「${ctx.label}」模型才会一起打分，现在还是只用「${ctx.single}」。`;
    note.classList.add("warn");
  } else {
    note.textContent = `当前按「${ctx.label}」${picked.length} 个模型一起打分：${picked.map(modelShort).join("、")}。`;
    note.classList.remove("warn");
  }
}

function onScoreModelsChanged() {
  const ctx = activeScoreContext();
  if (scoreUi.picked.length) writeScoreChannelPick(ctx.key, scoreUi.picked);
  renderScoreModels();
  saveSettings({ silent: true });
}

let scoreModelsLoading = false;

async function ensureScoreModelsLoaded() {
  if (scoreUi.models.length || scoreModelsLoading) return;
  const base = String($("#setApiBase")?.value || "").trim().replace(/\/+$/, "");
  if (!base) return;
  scoreModelsLoading = true;
  const list = $("#scoreModelList");
  if (list && !scoreUi.models.length) {
    list.innerHTML = `<p class="sm-rule">正在读取可选模型…</p>`;
  }
  try {
    if (isMagpieBase(base) && state.magpie.status !== "ok") {
      await probeMagpie();
    }
    if (!scoreUi.models.length) {
      const res = await api("/api/ai/models", { method: "POST", body: { base, key: $("#setApiKey")?.value?.trim() || "" } });
      if (res.ok && Array.isArray(res.models) && res.models.length) {
        state.apiModels = { base, list: res.models };
        renderModelField();
      }
    }
  } catch {
    /* 读取失败退回原引导提示 */
  } finally {
    scoreModelsLoading = false;
    if (!scoreUi.models.length) renderScoreModels();
  }
}

function setScoreDd(open) {
  const dd = $("#scoreModelDd");
  if (!dd || dd.classList.contains("open") === open) return;
  dd.classList.toggle("open", open);
  $("#scoreModelTrigger").setAttribute("aria-expanded", String(open));
  if (open) {
    $("#scoreModelSearch").focus();
    if (!scoreUi.models.length) ensureScoreModelsLoaded();
  }
}

function bindScoreModels() {
  const block = $("#scoreModelsBlock");
  if (!block) return;
  block.addEventListener("click", (event) => {
    const modeBtn = event.target.closest("#scoreModeSeg button[data-multi]");
    if (modeBtn) {
      const next = modeBtn.dataset.multi === "1";
      if (next === scoreUi.multi) return;
      scoreUi.multi = next;
      // 第一次打开、什么都没勾：先按推荐勾上列表里有的
      if (next && !scoreUi.picked.length) scoreUi.picked = SCORE_RECOMMEND.filter((m) => scoreUi.models.includes(m));
      return onScoreModelsChanged();
    }
    const un = event.target.closest("[data-score-unpick]");
    if (un) {
      scoreUi.picked = scoreUi.picked.filter((m) => m !== un.dataset.scoreUnpick);
      return onScoreModelsChanged();
    }
    const tog = event.target.closest("[data-score-tog]");
    if (tog && !tog.disabled) {
      const m = tog.dataset.scoreTog;
      if (scoreUi.picked.includes(m)) scoreUi.picked = scoreUi.picked.filter((x) => x !== m);
      else if (scoreUi.picked.length < 3) scoreUi.picked.push(m);
      return onScoreModelsChanged();
    }
    if (event.target.closest("#scoreModelTrigger")) setScoreDd(!$("#scoreModelDd").classList.contains("open"));
  });
  $("#scoreModelTrigger").addEventListener("keydown", (event) => {
    if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    setScoreDd(!$("#scoreModelDd").classList.contains("open"));
  });
  document.addEventListener("click", (event) => {
    // 勾选后清单会重画，点中的按钮已脱离页面，所以用事件路径判断
    if (!event.composedPath().includes($("#scoreModelDd"))) setScoreDd(false);
  });
  // 捕获阶段拦下 Esc：只收起下拉，不关设置弹窗
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || !$("#scoreModelDd").classList.contains("open")) return;
      event.stopPropagation();
      setScoreDd(false);
      $("#scoreModelTrigger").focus();
    },
    true,
  );
  // 搜索框不以 set 开头，不会触发设置自动保存
  $("#scoreModelSearch").addEventListener("input", (event) => {
    scoreUi.query = event.target.value;
    renderScoreModels();
  });
  // 设置弹窗切到这一页时宽度才量得到，滑块再对一次
  new ResizeObserver(() => moveThumb($("#scoreModeSeg"), ".thumb", "button.on", true)).observe($("#scoreModeSeg"));
}

/** 「读取模型」：问当前 API 地址有哪些模型，读到就把模型框换成可搜索的下拉 */
async function readApiModels() {
  const btn = $("#readModelsBtn");
  const base = String($("#setApiBase").value || "").trim().replace(/\/+$/, "");
  if (!base) {
    toast("先填 API 地址", "error");
    return;
  }
  btn.disabled = true;
  btn.textContent = "读取中…";
  try {
    const res = await api("/api/ai/models", { method: "POST", body: { base, key: $("#setApiKey").value.trim() } });
    if (!res.ok) {
      toast(`没读到模型：${res.error}`, "error");
      return;
    }
    if (!res.models.length) {
      toast("接口通了，但没返回模型，模型名请手动填", "warn");
      return;
    }
    state.apiModels = { base, list: res.models };
    renderModelField();
    toast(`读到 ${res.models.length} 个模型，在下拉里选一个`);
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "读取模型";
  }
}

/** 说明卡选择：原生 select 仍是数据来源（自动保存照旧），卡片只负责显示和点选 */
function syncCardSelect(select) {
  const box = select?.nextElementSibling;
  if (!box || !box.classList.contains("mode-cards")) return;
  box.querySelectorAll("button[data-value]").forEach((b) => {
    const on = b.dataset.value === select.value;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
  });
}

function initCardSelect(select) {
  if (!select || select.nextElementSibling?.classList.contains("mode-cards")) return;
  const box = document.createElement("div");
  box.className = "mode-cards";
  box.setAttribute("role", "radiogroup");
  box.setAttribute("aria-label", select.getAttribute("aria-label") || "");
  box.innerHTML = [...select.options]
    .map((o) => `<button type="button" role="radio" data-value="${escapeHtml(o.value)}"><b>${escapeHtml(o.textContent)}</b><span>${escapeHtml(o.dataset.desc || "")}</span></button>`)
    .join("");
  select.after(box);
  box.addEventListener("click", (event) => {
    const b = event.target.closest("button[data-value]");
    if (!b || b.dataset.value === select.value) return;
    select.value = b.dataset.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    syncCardSelect(select);
  });
  syncCardSelect(select);
}

async function generateScript() {
  const topic = $("#scriptTopic").value.trim() || state.settings.industry || "本地服务";
  const button = $("#scriptGenBtn");
  button.disabled = true;
  button.textContent = "生成中…";
  try {
    const res = await api("/api/viral/rewrite", {
      method: "POST",
      body: {
        templateName: "评论回复话术",
        structure: "一句接住对方 → 顺势引出业务 → 轻互动收尾",
        targetPlatform: "douyin",
        extraContext: `给评论区写人工回复话术，主题：${topic}。只给 3~5 条可直接复制去回复的短话术，每条一两句，别写成文章。`,
        autoSave: false,
      },
    });
    if (res.fallback) toast(`AI 没连上，下面是规则模板话术，不是 AI 写的。原因：${res.fallbackReason}`, "warn");
    const body = String(res.draft?.body || "").trim();
    const lines = body.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    $("#scriptList").innerHTML = `
      <div class="panel">
        <h2 style="margin-top:0">回复话术（${res.fallback ? "模板，AI 没连上" : escapeHtml(res.provider || "AI")}）</h2>
        ${lines.map((l) => `<div class="viral-item">${escapeHtml(l)}</div>`).join("") || `<div class="viral-item">这次没生成出来。</div>`}
        <p class="panel-note">这些话术手动复制去评论里回复，不会自动发。</p>
      </div>`;
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    button.disabled = false;
    button.textContent = "生成话术";
  }
}

function updateStatusBar() {
  const settings = state.settings || {};
  $("#sentToday").textContent = state.counts.sentToday || 0;
  $("#dailyLimit").textContent = `/ ${settings.dailyLimit || 20}`;
  const percent = Math.min(100, ((state.counts.sentToday || 0) / Math.max(1, settings.dailyLimit || 20)) * 100);
  $("#quotaBar").style.width = `${percent}%`;
  $("#dryRunNote").textContent = settings.dryRun ? "当前是演练模式，不会真的发" : "演练已关闭，确认后会真发";
  $("#dryRunNote").classList.toggle("warn", !settings.dryRun);
  $("#navLeadCount").textContent = state.counts.leads || 0;
  if ($("#navWorkCount")) $("#navWorkCount").textContent = state.worksTotal || 0;
  if ($("#navCommentCount")) $("#navCommentCount").textContent = state.commentSummary.total || 0;

  const dy = state.dy || {};
  const dyOk = dy.ok && dy.authenticated;
  const dyState = $("#topbarDy");
  if (dyState) {
    // 登录了但页面卡在验证码上：照样算已登录，用黄色提醒去过一下验证
    const needVerify = dyOk && dy.verificationRequired;
    dyState.className = `topbar-dy ${!dy.ok ? "bad" : dyOk && !needVerify ? "ok" : "warn"}`;
    const dyText = dy.ok
      ? dyOk
        ? needVerify
          ? "抖音已登录 · 要验证"
          : "抖音已登录"
        : dy.verificationRequired
          ? "需过验证码"
          : "抖音未登录"
      : "抖音不可用";
    dyState.querySelector("span").textContent = "抖音";
    dyState.title = needVerify ? "抖音已登录，但后台页面停在验证码上，点这里打开窗口过一下验证" : `${dyText}，点一下重新检查`;
    dyState.setAttribute("aria-label", dyText);
  }

  const ai = state.providers || {};
  const mode = settings.aiMode || "auto";
  let text = "关键词规则";
  if (mode === "codebuddy") text = "WorkBuddy";
  else if (mode === "qwen") text = "通义千问";
  else if (mode === "kimi") text = "Kimi";
  else if (mode === "antigravity") text = "Antigravity";
  else if (mode === "ollama") text = "Ollama";
  else if (mode === "claude") text = "claude";
  else if (mode === "codex") text = "codex";
  else if (mode === "api") text = "API";
  else if (mode === "rules") text = "关键词规则";
  else if (String(settings.apiBase || "").trim() && ai.api) text = "API 可用";
  else if (ai.codebuddy) text = "WorkBuddy 可用";
  else if (ai.qwen) text = "通义千问 可用";
  else if (ai.kimi) text = "Kimi 可用";
  else if (ai.antigravity) text = "Antigravity 可用";
  else if (ai.codex) text = "codex 可用";
  else if (ai.claude) text = "claude 可用";
  else if (ai.api) text = "API 可用";
  const dmDelayNote = $("#dmDelayNote");
  if (dmDelayNote) dmDelayNote.textContent = `按 ${fmtDelayRange()}随机间隔一条条发`;
  const aiPill = $("#aiPill");
  if (aiPill) {
    const real = text !== "关键词规则";
    aiPill.className = `topbar-ai ${real ? "ok" : "bad"}`;
    aiPill.querySelector("em").textContent = text.replace(" 可用", "");
    aiPill.title = real ? `AI 用 ${text}，点一下打开 AI 设置` : "没找到可用的 AI，现在按关键词规则判断，点一下去设置";
    aiPill.setAttribute("aria-label", `AI：${text}`);
  }
}

function updateTopbarXhs(status) {
  const chip = $("#topbarXhs");
  if (!chip) return;
  const ok = Boolean(status && status.ok);
  const authed = ok && status.authenticated;
  state.xhs = status;
  chip.className = `topbar-xhs ${!ok ? "bad" : authed ? "ok" : "warn"}`;
  const xhsText = ok ? (authed ? "小红书已登录" : "小红书需登录") : "小红书未接";
  chip.querySelector("span").textContent = "小红书";
  chip.title = `${xhsText}，点一下去平台接入`;
  chip.setAttribute("aria-label", xhsText);
}

/* 顶栏登录状态：只在打开页面（loadState）和点右上角刷新时查，不在后台定时查。
   定时查会在后台浏览器没开时反复把它拉起来，抖音首页自动播视频就会出声。 */
let loginStatusBusy = false;
async function refreshLoginStatus({ force = false } = {}) {
  if (loginStatusBusy || document.hidden) return;
  loginStatusBusy = true;
  try {
    const { dy, xhs } = await api(`/api/login/status${force ? "?force=1" : ""}`);
    state.dy = dy;
    updateStatusBar();
    updateTopbarXhs(xhs);
  } catch {
    /* 网络抖一下，下一轮再刷 */
  } finally {
    loginStatusBusy = false;
  }
}

async function refreshXhsStatus() {
  try {
    updateTopbarXhs(await api("/api/adapters/xhs-mcp/health"));
  } catch {
    updateTopbarXhs(null);
  }
}

// 搜作品默认来源：设置里选的优先；选「自动」时有 TikHub Key 走 TikHub，否则走本地浏览器
const SRC_NAME = { tikhub: "TikHub", local: "本地浏览器", off: "不搜" };

/** 设置里的默认通道：没单独设过时，填了 TikHub Key 两个平台都走 TikHub，没填都走本地 */
function defaultSources() {
  const s = state.settings || {};
  if (s.searchSources && s.searchSources.douyin && s.searchSources.xhs) return { douyin: s.searchSources.douyin, xhs: s.searchSources.xhs };
  const old = s.defaultSearchAdapter || "auto";
  const hasKey = Boolean(String(s.tikhubApiKey || "").trim());
  const ch = ["tikhub", "tikhub-douyin"].includes(old) ? "tikhub" : ["local", "douyin-dy", "xhs-mcp"].includes(old) ? "local" : hasKey ? "tikhub" : "local";
  return { douyin: ch, xhs: ch };
}

/** 把两个平台的选择换成后端认的通道 ID：两边一样用 tikhub / local，不一样用 mix:douyin=…,xhs=… */
function adapterIdFor(src) {
  const d = src.douyin || "off";
  const x = src.xhs || "off";
  if (d === "off" && x === "off") return "";
  if (d === x) return d;
  return `mix:douyin=${d},xhs=${x}`;
}

/** 搜作品面板里当前选的通道 */
function panelSources() {
  return { douyin: $("#srcDouyin")?.value || "tikhub", xhs: $("#srcXhs")?.value || "tikhub" };
}

function setPanelSources(src) {
  for (const [id, v] of [["#srcDouyin", src.douyin], ["#srcXhs", src.xhs]]) {
    const el = $(id);
    if (!el) continue;
    el.value = v;
    syncSelectLabel(el);
  }
}

function searchAdapterId() {
  return adapterIdFor(panelSources()) || preferredSearchAdapter();
}

function sourcesLabel(src) {
  const d = src.douyin;
  const x = src.xhs;
  if (d === x) return SRC_NAME[d];
  if (d === "off") return `只搜小红书 · ${SRC_NAME[x]}`;
  if (x === "off") return `只搜抖音 · ${SRC_NAME[d]}`;
  return `抖音 ${SRC_NAME[d]} · 小红书 ${SRC_NAME[x]}`;
}

/** 两个平台都选了「不搜」时，把刚改的那个改回去 */
function guardSources(changed, other) {
  if (changed.value === "off" && other.value === "off") {
    changed.value = changed.dataset.last || "tikhub";
    syncSelectLabel(changed);
    toast("抖音和小红书至少要搜一个", "warn");
    return false;
  }
  changed.dataset.last = changed.value;
  return true;
}

function preferredSearchAdapter() {
  return adapterIdFor(defaultSources()) || "local";
}

let searchAdapterApplied = false;

function applyDefaultSearchAdapter() {
  const src = defaultSources();
  setPanelSources(src);
  ["#srcDouyin", "#srcXhs"].forEach((id) => { if ($(id)) $(id).dataset.last = $(id).value; });
  const quick = $("#quickAdapter");
  if (quick) {
    quick.value = src.douyin === "off" ? src.xhs : src.douyin;
    syncSelectLabel(quick);
  }
}

async function loadState() {
  const data = await api("/api/state");
  state.settings = data.settings;
  state.batches = data.batches;
  state.counts = data.counts;
  state.providers = data.providers;
  state.dy = data.dy;
  if (!searchAdapterApplied) {
    searchAdapterApplied = true;
    applyDefaultSearchAdapter();
  }
  if (!collectFiltersApplied) {
    collectFiltersApplied = true;
    applyCollectFilters(state.settings?.collectFilters);
  }
  renderBatches();
  updateStatusBar();
  window.onSettingsChanged?.();
  if (data.queueAuthAlert) handleSendAuthAlert(data.queueAuthAlert);
  else clearSendAuthWarnBar();
  const settingsOpen = Boolean($("#settingsModal") && !$("#settingsModal").classList.contains("hidden"));
  if (state.activeTab === "settings" || settingsOpen) fillSettings();
  if (state.activeTab === "home") renderHome();
}

/* ---------------- collect ---------------- */

function setBatchDrop(open) {
  const drop = $("#batchDrop");
  if (!drop) return;
  drop.classList.toggle("open", open);
  if (open) placeBatchMenu();
  $("#batchDropBtn").setAttribute("aria-expanded", String(open));
}

/** 菜单改 fixed 按按钮矩形定位，避免被任何滚动容器裁切或撑出横向滚动条 */
function placeBatchMenu() {
  const drop = $("#batchDrop");
  const menu = $("#batchMenu");
  if (!drop || !menu) return;
  const btnRect = drop.getBoundingClientRect();
  if (!btnRect.width) return;
  const viewport = document.documentElement.clientWidth;
  const width = Math.min(400, viewport - 32);
  const left = Math.max(16, Math.min(btnRect.left, viewport - 16 - width));
  const top = Math.min(window.innerHeight - 160, btnRect.bottom + 8);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  menu.style.width = `${Math.round(width)}px`;
}

function initBatchDrop() {
  window.addEventListener("resize", debounce(placeBatchMenu, 80));
  $("#batchDropBtn")?.addEventListener("click", () => setBatchDrop(!$("#batchDrop").classList.contains("open")));
  document.addEventListener("click", (event) => {
    if (!event.target.closest("#batchDrop")) setBatchDrop(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setBatchDrop(false);
  });
  // 点了批次里的按钮就收起菜单
  $("#batchList")?.addEventListener("click", (event) => {
    if (event.target.closest("button[data-action]")) setBatchDrop(false);
  });
}

function renderBatches() {
  const list = $("#batchList");
  const count = $("#batchDropCount");
  if (count) count.textContent = String(state.batches.length);
  if (!state.batches.length) {
    list.innerHTML = `
      <div class="empty">
        <div class="empty-mark">01</div>
        <h3>还没有采集过</h3>
        <p>在上面输入一个词，先从 3 条视频、每条 30 条评论试一轮。</p>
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
  const updateCard = (prefix) => {
    const card = $(`#${prefix}Card`);
    if (!card) return;
    card.classList.remove("hidden");
    $(`#${prefix}Phase`).textContent = job.phase || "处理中";
    $(`#${prefix}Sub`).textContent = job.status === "error"
      ? "出错了"
      : job.logs && job.logs.length
        ? job.logs[job.logs.length - 1].message
        : job.status === "done" ? "完成" : "正在跑，别关页面";
    $(`#${prefix}Percent`).textContent = `${job.percent || 0}%`;
    $(`#${prefix}Bar`).style.width = `${job.percent || 0}%`;
    $(`#${prefix}Log`).innerHTML = (job.logs || [])
      .slice(-14)
      .map((row) => `<div><time>${fmtDate(row.at).slice(-5)}</time><span>${escapeHtml(row.message)}</span></div>`)
      .join("");
    $(`#${prefix}Log`).scrollTop = $(`#${prefix}Log`).scrollHeight;
  };
  updateCard("progress");
  updateCard("quickProgress");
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
  if (event) event.preventDefault();
  const keyword = $("#keywordInput").value.trim();
  if (!keyword) {
    toast("先填一个搜索关键词", "error");
    return;
  }
  const button = $("#quickCollectBtn");
  button.disabled = true;
  try {
    // 搜 3 篇 → 采评论 → AI 挑客户，过程在搜索框下面的过程面板里一条条看
    await flowPipeline({ keyword, limit: 3, limitPerWork: panelCommentLimit() });
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    button.disabled = false;
  }
}

async function quickRun() {
  const keyword = $("#quickKeyword").value.trim();
  if (!keyword) {
    toast("先填一个搜索关键词", "error");
    return;
  }
  $("#keywordInput").value = keyword;
  // 首页和作品页用同一组通道：TikHub / 本地插件，都是抖音+小红书一起搜
  const quickCh = $("#quickAdapter")?.value;
  setPanelSources(quickCh ? { douyin: quickCh, xhs: quickCh } : defaultSources());
  $("#commentLimit").value = $("#quickCommentLimit").value;
  uiStore.set("aiLead.commentLimit", $("#commentLimit").value);
  const button = $("#quickRunBtn");
  const idleLabel = button.textContent;
  button.disabled = true;
  button.textContent = "跑批中…";
  $("#quickProgressCard").classList.remove("hidden");
  try {
    const { job } = await api("/api/collect", {
      method: "POST",
      body: {
        keyword,
        videoCount: 3,
        commentLimit: Number($("#quickCommentLimit").value) || 30,
        filters: readCollectFilters(),
      },
    });
    const done = await pollJob(job.id);
    if (done.status === "error") {
      const message = done.error || "采集失败";
      $("#quickResult").textContent = message;
      toast(message, "error");
      return;
    }
    await loadState();
    await loadWorks();
    const leadsBefore = Number(state.counts.leads || 0);
    await runAnalyze(done.result.batchId);
    switchTab("quick");
    await loadLeads();
    const leadsAfter = Number(state.counts.leads || state.leads.length || 0);
    const picked = Math.max(0, leadsAfter - leadsBefore);
    $("#quickResult").innerHTML = `采到 ${done.result.commentCount || 0} 条评论 · 挑出 ${picked} 个客户 <button class="primary-btn" id="quickGoLeads">去客户池看</button>`;
  } catch (error) {
    $("#quickResult").textContent = error.message;
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = idleLabel;
  }
}

/* ---------------- works & comments (T1.4) ---------------- */

function platformBadge(platform) {
  const p = String(platform || "douyin").toLowerCase();
  if (p === "xhs") return `<span class="plat-tag xhs">小红书</span>`;
  if (p === "douyin") return `<span class="plat-tag">抖音</span>`;
  return `<span class="plat-tag csv">${escapeHtml(p.toUpperCase())}</span>`;
}

function aiStatusBadge(status) {
  if (status === "scored") return `<span class="plat-tag">已筛选</span>`;
  if (status === "filtered_noise") return `<span class="plat-tag noise">已过滤</span>`;
  return `<span class="plat-tag pending">待筛选</span>`;
}

function showSkeleton(container, rows) {
  if (!container) return;
  const count = Math.max(0, Number(rows) || 0);
  clearTimeout(container._skelT);
  container._skelObs?.disconnect();
  // 数据 300ms 内回来（内容被换掉）就不显示骨架，免得一闪
  const obs = new MutationObserver(() => {
    clearTimeout(container._skelT);
    obs.disconnect();
  });
  obs.observe(container, { childList: true });
  container._skelObs = obs;
  container._skelT = setTimeout(() => {
    obs.disconnect();
    if (container.tagName === "TBODY") {
      const cols = container.closest("table")?.querySelectorAll("thead th").length || 8;
      container.innerHTML = Array.from(
        { length: count },
        () => `<tr><td colspan="${cols}" style="padding:6px 10px"><div class="skel" style="height:28px"></div></td></tr>`,
      ).join("");
    } else {
      container.innerHTML = Array.from({ length: count }, () => '<div class="skel" style="height:40px"></div>').join("");
    }
  }, 300);
}

function clearSkeleton(container) {
  if (!container) return;
  clearTimeout(container._skelT);
  container._skelObs?.disconnect();
}

async function loadWorks() {
  const tbody = $("#worksTbody");
  showSkeleton(tbody, 6);
  try {
    const params = new URLSearchParams();
    if (state.workSyncedFilter) params.set("synced", state.workSyncedFilter);
    if (state.workQuery) params.set("keyword", state.workQuery);
    const sig = params.toString();
    if (sig !== state.workSig) {
      state.workSig = sig;
      state.workPage = 0;
    }
    params.set("limit", String(WORK_PAGE));
    params.set("offset", String(state.workPage * WORK_PAGE));
    const data = await api(`/api/works?${params.toString()}`);
    state.works = data.works || [];
    state.worksTotal = data.total ?? state.works.length;
    if (data.summary) state.workSummary = data.summary;
    state.lastWorkIdx = null;
    if (!state.works.length && state.workPage > 0) {
      state.workPage = Math.max(0, Math.ceil(state.worksTotal / WORK_PAGE) - 1);
      return loadWorks();
    }
    renderWorks();
    updateStatusBar();
  } catch (error) {
    clearSkeleton(tbody);
    toast(`加载作品库失败：${error.message}`, "error");
  }
}

function syncWorkStatCardsUi() {
  const wrap = $("#workStatCards");
  if (!wrap) return;
  const cur = state.workSyncedFilter || "";
  wrap.querySelectorAll(".lead-stat-card[data-work-stat]").forEach((btn) => {
    btn.classList.toggle("on", (btn.dataset.workStat || "") === cur);
  });
}

function renderWorks() {
  const tbody = $("#worksTbody");
  if (!tbody) return;
  const ws = state.workSummary;
  if (ws) {
    animateNumber($("#workStatTotal"), ws.total || 0);
    animateNumber($("#workStatPending"), ws.pending || 0);
    animateNumber($("#workStatSynced"), ws.synced || 0);
  }
  syncWorkStatCardsUi();
  if (!state.works.length) {
    renderPagers({ top: "#worksPagerTop", bottom: "#worksPager", page: 0, total: 0, per: WORK_PAGE, unit: "个" });
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:28px;color:var(--ink-3)">还没有作品。输入行业词点「仅搜作品」，或去评论池导入外部 CSV。</td></tr>`;
    $("#selectedWorkCount").textContent = "0";
    $("#checkAllWorks").checked = false;
    syncWorkDeleteBtn();
    return;
  }
  tbody.innerHTML = state.works
    .map((w, idx) => {
      const checked = state.selectedWorkIds.has(w.id);
      const synced = Boolean(w.comments_synced_at);
      const safeWorkUrl = safeHttpUrl(w.work_url);
      const titleHtml = safeWorkUrl
        ? `<a href="${escapeHtml(safeWorkUrl)}" target="_blank" rel="noopener">${escapeHtml(w.title || w.platform_work_id)}</a>`
        : escapeHtml(w.title || w.platform_work_id);
      return `
        <tr class="${checked ? "selected" : ""}" data-work-idx="${idx}" data-work-id="${escapeHtml(w.id)}">
          <td><input type="checkbox" ${checked ? "checked" : ""} aria-label="选择作品" /></td>
          <td>${platformBadge(w.platform)}</td>
          <td class="work-title-cell">
            <div>${titleHtml}</div>
            ${w.keyword ? `<div class="work-kw-sub">关键词：${escapeHtml(w.keyword)}</div>` : ""}
          </td>
          <td class="work-pub-cell">${fmtDay(w.published_at) || '<span class="muted-dash">—</span>'}</td>
          <td><strong>${w.stored_comments ?? 0}</strong></td>
          <td><span class="plat-tag ${synced ? "" : "pending"}">${synced ? "已采评论" : "待采集"}</span>${w.lead_count > 0 ? `<span class="row-lock" title="这个作品下有 ${w.lead_count} 个客户，删除时会跳过">${w.lead_count} 客户</span>` : ""}</td>
          <td>${fmtDate(w.collected_at)}</td>
          <td class="row-del-cell">${w.lead_count > 0 ? "" : `<button class="row-del" type="button" data-del-work="${escapeHtml(w.id)}" title="删掉这个作品和它的评论" aria-label="删掉这个作品">${ROW_TRASH}</button>`}</td>
        </tr>`;
    })
    .join("");
  $("#selectedWorkCount").textContent = String(state.selectedWorkIds.size);
  $("#checkAllWorks").checked = state.works.length > 0 && state.works.every((w) => state.selectedWorkIds.has(w.id));
  syncWorkDeleteBtn();
}

function syncWorkDeleteBtn() {
  $("#worksToolbar")?.classList.toggle("has-sel", state.selectedWorkIds.size > 0);
  renderPagers({ top: "#worksPagerTop", bottom: "#worksPager", page: state.workPage, total: state.worksTotal || 0, per: WORK_PAGE, unit: "个" });
}

async function startWorksSearch(event) {
  event.preventDefault();
  const keyword = $("#keywordInput").value.trim();
  if (!keyword) {
    toast("先填一个搜索关键词", "error");
    return;
  }
  const btn = $("#searchWorksBtn");
  btn.disabled = true;
  try {
    const done = await flowSearch({
      keyword,
      adapterId: searchAdapterId(),
      limit: panelWorkLimit(),
      filters: readWorkFilters(),
    });
    if (done?.status === "error") toast(done.error || "搜作品失败", "error");
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    btn.disabled = false;
  }
}

async function collectSelectedComments(overrideWorkIds = null) {
  const workIds = Array.isArray(overrideWorkIds) ? overrideWorkIds : [...state.selectedWorkIds];
  if (!workIds.length) {
    toast("请先勾选至少 1 篇作品（支持 Shift 连选）", "error");
    return;
  }
  if (RunPanel.running) {
    toast("上一轮还没结束，等它跑完或先点「停止」", "error");
    return;
  }
  const btn = $("#collectSelectedBtn");
  btn.disabled = true;
  try {
    // 过程在作品页的过程面板里看；新评论同时悄悄进评论池表格
    switchTab("works");
    const done = await flowComments({ workIds });
    if (done?.status === "error") toast(done.error || "批量采评论失败", "error");
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    btn.disabled = false;
  }
}

async function onLiveCollectTick(job) {
  renderLiveCollect(job);
  const live = state.liveCollect;
  if (!live || job.status !== "running") return;
  const doneCount = (job.stats?.done || 0) + (job.stats?.failed || 0);
  // 每读完一篇拉一次增量；长时间没读完也每 6 秒兜底拉一次
  if (doneCount !== live.lastDone || Date.now() - live.lastFetchAt > 6000) {
    live.lastDone = doneCount;
    await fetchLiveComments();
  }
}

async function fetchLiveComments() {
  const live = state.liveCollect;
  if (!live?.since) return;
  live.lastFetchAt = Date.now();
  try {
    const params = new URLSearchParams({ since: live.since, limit: "500" });
    const data = await api(`/api/comments?${params.toString()}`);
    const known = new Set(state.comments.map((c) => c.id));
    const fresh = (data.comments || []).filter((c) => !known.has(c.id));
    state.commentSummary = data.summary || state.commentSummary;
    state.commentLocations = data.locations || state.commentLocations;
    if (fresh.length) {
      state.commentTotal = (state.commentTotal || 0) + fresh.length;
      if (data.buckets) state.commentBuckets = data.buckets;
      if (!state.commentPage) {
        state.liveEnterIds = new Set(fresh.map((c) => c.id));
        fresh.forEach((c) => state.liveNewIds.add(c.id));
        state.comments = [...fresh, ...state.comments].slice(0, COMMENT_PAGE);
      }
    }
    if (state.activeTab === "comments") renderComments();
    state.liveEnterIds = null;
  } catch {
    /* 增量刷新失败不影响采集，下一拍再试 */
  }
}

function renderLiveCollect(job) {
  const card = $("#liveCollectCard");
  if (!card || !job) return;
  card.classList.remove("hidden");
  const works = Array.isArray(job.works) ? job.works : [];
  const st = job.stats || { total: works.length, done: 0, failed: 0, inserted: 0 };
  const finished = job.status === "done" || job.status === "error";
  const readCount = st.done + st.failed;
  const running = works.filter((w) => w.status === "running");
  card.classList.toggle("is-done", finished);
  $("#liveCollectDot").classList.toggle("off", finished);
  $("#liveCollectInserted").textContent = st.inserted || 0;
  $("#liveCollectBar").style.width = `${st.total ? Math.round((readCount / st.total) * 100) : job.percent || 0}%`;
  if (job.status === "error") {
    $("#liveCollectTitle").textContent = "评论采集出错了";
    $("#liveCollectLine").textContent = job.error || "采集中断，已采到的评论都已保存。";
  } else if (finished) {
    $("#liveCollectTitle").textContent = "评论采集完成";
    const noNew = works.filter((w) => w.status === "done" && !w.inserted).length;
    $("#liveCollectLine").textContent =
      `读完 ${st.done}/${st.total} 篇，新增 ${st.inserted} 条评论` +
      (noNew ? `（${noNew} 篇没有新评论，可能之前采过）` : "") +
      (st.failed ? `，失败 ${st.failed} 篇，可回作品库点「重试失败」` : "") +
      "。下一步：点「AI 挑客户」。";
  } else {
    $("#liveCollectTitle").textContent = "正在采评论";
    const now = running.length
      ? `正在读：${running.slice(0, 2).map((w) => `「${w.title.slice(0, 18)}」`).join("、")}${running.length > 2 ? ` 等 ${running.length} 篇` : ""}`
      : "排队中…";
    $("#liveCollectLine").textContent = `已读 ${readCount}/${st.total} 篇 · ${now}`;
  }
  $("#liveCollectScoreBtn").classList.toggle("hidden", !(job.status === "done" && st.inserted > 0));
  $("#liveCollectCloseBtn").classList.toggle("hidden", !finished);
  const label = { pending: "待采", running: "读取中", done: "已采", failed: "失败" };
  $("#liveCollectWorks").innerHTML = works
    .map((w) => {
      const tail = w.status === "done" ? `+${w.inserted}` : label[w.status] || "";
      const tip = w.status === "failed" ? w.error : w.status === "done" ? `读到 ${w.fetched} 条，新增 ${w.inserted} 条` : label[w.status];
      return `<span class="lc-work lc-${escapeHtml(w.status)}" title="${escapeHtml(tip || "")}"><i></i><em>${escapeHtml(w.title)}</em><b>${escapeHtml(tail)}</b></span>`;
    })
    .join("");
}

async function loadComments() {
  const tbody = $("#commentsTbody");
  showSkeleton(tbody, 8);
  try {
    const params = new URLSearchParams();
    if (state.commentAiStatus) params.set("aiStatus", state.commentAiStatus);
    if (state.commentLoc) params.set("ipLocation", state.commentLoc);
    if (state.commentQuery) params.set("keyword", state.commentQuery);
    if (state.commentDays) params.set("sinceDays", state.commentDays);
    if (state.commentPlatform) params.set("platform", state.commentPlatform);
    if (state.commentSource) params.set("source", state.commentSource);
    // 条件一变就回到第 1 页、清掉勾选；翻页和分类切走再回来还在原处
    const sig = params.toString();
    if (sig !== state.commentSig) {
      state.commentSig = sig;
      state.commentPage = 0;
      state.selectedCommentIds.clear();
    }
    params.set("limit", String(COMMENT_PAGE));
    params.set("offset", String(state.commentPage * COMMENT_PAGE));
    const data = await api(`/api/comments?${params.toString()}`);
    state.comments = data.comments || [];
    state.commentTotal = data.total ?? state.comments.length;
    state.commentBuckets = data.buckets || null;
    // 删完最后一页的全部条目，自动退回上一页
    if (!state.comments.length && state.commentPage > 0) {
      state.commentPage = Math.max(0, Math.ceil(state.commentTotal / COMMENT_PAGE) - 1);
      return loadComments();
    }
    state.commentSummary = data.summary || { total: 0, pending: 0, scored: 0, filteredNoise: 0 };
    state.commentFilteredNotLead = Number(data.filteredNotLead) || 0;
    state.commentLocations = data.locations || [];
    state.commentSources = data.sources || [];
    renderComments();
    updateStatusBar();
  } catch (error) {
    clearSkeleton(tbody);
    toast(`加载评论池失败：${error.message}`, "error");
  }
}

function syncCommentStatCardsUi() {
  const wrap = $("#commentStatCards");
  if (!wrap) return;
  const cur = state.commentAiStatus || "";
  wrap.querySelectorAll(".lead-stat-card[data-comment-stat]").forEach((btn) => {
    const k = btn.dataset.commentStat || "";
    btn.classList.toggle("on", k === cur || (k === "lead" && cur === "notLead"));
  });
}

function renderComments() {
  animateNumber($("#commentStatTotal"), state.commentSummary.total || 0);
  animateNumber($("#commentStatPending"), state.commentSummary.pending || 0);
  animateNumber($("#commentStatScored"), state.commentSummary.scored || 0);
  syncCommentStatCardsUi();

  const locSelect = $("#commentLocFilter");
  const currentLoc = state.commentLoc;
  locSelect.innerHTML =
    `<option value="">全部属地</option>` +
    state.commentLocations
      .map((l) => `<option value="${escapeHtml(l.name)}">${escapeHtml(l.name)}（${l.count}）</option>`)
      .join("");
  locSelect.value = currentLoc;
  syncSelectLabel(locSelect);
  // 来源关键词：括号里是评论数 / 挑出的客户数，一眼看出哪个词带来的客户多
  const srcSelect = $("#commentSourceFilter");
  if (srcSelect) {
    srcSelect.innerHTML =
      `<option value="">全部来源</option>` +
      (state.commentSources || [])
        .map((s) => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}（${s.count} 条 · ${s.leads} 客户）</option>`)
        .join("");
    srcSelect.value = state.commentSource || "";
    syncSelectLabel(srcSelect);
  }

  renderCommentBuckets();
  renderCommentPager();
  const tbody = $("#commentsTbody");
  if (!state.comments.length) {
    syncCommentSelection();
    const tip = state.commentDays
      ? `最近 ${state.commentDays} 天没有符合条件的评论，把「评论时间」放宽一点试试。`
      : "暂无符合条件的评论。可从「作品库」勾选采集，或点右上角「导入评论表格」。";
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:28px;color:var(--ink-3)">${tip}</td></tr>`;
    return;
  }
  tbody.innerHTML = state.comments
    .map((c) => {
      const safeAuthorUrl = safeHttpUrl(c.author_url);
      const authorHtml = safeAuthorUrl
        ? `<a class="author-link" href="${escapeHtml(safeAuthorUrl)}" target="_blank" rel="noopener">${escapeHtml(c.author_name || "匿名")}</a>`
        : escapeHtml(c.author_name || "匿名");
      const picked = state.selectedCommentIds.has(c.id);
      const rowCls = [state.liveNewIds?.has(c.id) ? "row-new" : "", state.liveEnterIds?.has(c.id) ? "row-enter" : "", picked ? "selected" : ""].filter(Boolean).join(" ");
      const pick = c.is_lead
        ? '<span class="row-lock" title="成了客户的评论不能删：客户库回复要用它">客户</span>'
        : `<input type="checkbox" data-pick="${escapeHtml(c.id)}" ${picked ? "checked" : ""} aria-label="选择这条评论" />`;
      return `
        <tr data-comment-id="${escapeHtml(c.id)}"${rowCls ? ` class="${rowCls}"` : ""}>
          <td>${pick}</td>
          <td>${platformBadge(c.platform)}</td>
          <td class="comment-content-cell">${escapeHtml(c.content)}</td>
          <td>${authorHtml}</td>
          <td>${escapeHtml(c.ip_location || "-")}</td>
          <td title="${escapeHtml(c.commented_at || "")}">${fmtCommentTime(c.commented_at)}</td>
          <td>${c.like_count ?? 0}</td>
          <td>${c.is_lead ? '<span class="plat-tag lead">挑中客户</span>' : aiStatusBadge(c.ai_status)}</td>
          <td class="row-del-cell">${c.is_lead ? "" : `<button class="row-del" type="button" data-del-comment="${escapeHtml(c.id)}" title="删掉这条" aria-label="删掉这条评论">${ROW_TRASH}</button>`}</td>
        </tr>`;
    })
    .join("");
  syncCommentSelection();
}

/* ---------------- 评论池：分类数量、翻页、勾选删除 ---------------- */
const COMMENT_PAGE = 50;
const WORK_PAGE = 50;
const LEAD_PAGE = 20;
const ROW_TRASH = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

function renderCommentBuckets() {
  const b = state.commentBuckets;
  $$("#commentStatusFilters .chip-n").forEach((el) => {
    el.textContent = b ? Number(b[el.dataset.n] || 0).toLocaleString() : "";
  });
  const btn = $("#cleanNotLeadBtn");
  if (btn) btn.disabled = !b || !b.notLead;
  syncScoreActionUi();
  // 数量变了按钮会变宽，滑块跟着重新量一下
  requestAnimationFrame(() => moveThumb($("#commentStatusFilters"), ".thumb", ".active", true));
}

const SCORE_ICO_SPARK = '<svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9L12 3Z"/></svg>';
const SCORE_ICO_REFRESH = '<svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';

function getCurrentCommentFilters() {
  return {
    platform: state.commentPlatform || "",
    source: state.commentSource || "",
    ipLocation: state.commentLoc || "",
    sinceDays: Number(state.commentDays) || 0,
  };
}

function getCommentFilterLabel() {
  const platMap = { douyin: "抖音", xhs: "小红书", csv: "导入表格" };
  return [
    platMap[state.commentPlatform] || "",
    state.commentSource || "",
    state.commentLoc || "",
    Number(state.commentDays) ? `近${state.commentDays}天` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function syncScoreActionUi() {
  const pending = Number(state.commentSummary?.pending) || 0;
  const filteredN = Number(state.commentFilteredNotLead) || 0;
  const allN = Number(state.commentBuckets?.notLead) || 0;
  const hasFilter = Boolean(getCommentFilterLabel());

  const softBtn = $("#openRescoreBtn");
  const mainBtn = $("#runChunkScoreBtn");
  const mainIco = $("#runChunkScoreIco");
  const mainLabel = $("#runChunkScoreLabel");
  const mainCnt = $("#runChunkScoreCnt");

  if (mainBtn && mainLabel) {
    if (pending === 0 && allN > 0) {
      // 待筛选为 0 时自动合体为唯一主色「重新筛选」，不留报错废键
      if (softBtn) softBtn.classList.add("hidden");
      mainBtn.dataset.mode = "rescore";
      if (mainIco) mainIco.innerHTML = SCORE_ICO_REFRESH;
      mainLabel.textContent = "重新筛选";
      const showN = hasFilter && filteredN > 0 ? filteredN : allN;
      if (mainCnt) {
        mainCnt.textContent = showN.toLocaleString();
        mainCnt.classList.remove("hidden");
      }
      mainBtn.title = "把已筛选过的评论按最新业务词或模型重新打分，已成客户的不受影响";
    } else {
      // 有待筛选时：左侧明摆淡雾次按钮「重新筛选」，右侧主按钮「AI 挑客户」一键直跑
      if (softBtn) softBtn.classList.toggle("hidden", allN === 0);
      mainBtn.dataset.mode = "pending";
      if (mainIco) mainIco.innerHTML = SCORE_ICO_SPARK;
      mainLabel.textContent = "AI 挑客户";
      if (mainCnt) {
        mainCnt.textContent = pending.toLocaleString();
        mainCnt.classList.toggle("hidden", pending === 0);
      }
      mainBtn.title = "对尚未筛选的新评论分片打分，自动挑出意向客户";
    }
  }
  if (!$("#rescoreModal")?.classList.contains("hidden")) renderRescoreSheet();
}

function renderRescoreSheet() {
  const filteredN = Number(state.commentFilteredNotLead) || 0;
  const allN = Number(state.commentBuckets?.notLead) || 0;
  const leadN = Number(state.commentBuckets?.lead) || 0;
  const filterLabel = getCommentFilterLabel();
  const showSplit = Boolean(filterLabel && filteredN > 0 && filteredN < allN);

  if (!showSplit) {
    state.rescoreScope = filteredN > 0 && filterLabel ? "filtered" : "all";
  } else if (state.rescoreScope !== "filtered" && state.rescoreScope !== "all") {
    state.rescoreScope = "filtered";
  }

  const sub = $("#rescoreSheetSub");
  if (sub) {
    sub.textContent = leadN > 0
      ? `已挑出的 ${leadN.toLocaleString()} 位客户不受影响，也不会重复入库。`
      : "已挑出的客户不受影响，也不会重复入库。";
  }

  const seg = $("#rescoreScopeSeg");
  const fCnt = $("#rescoreFilteredCnt");
  const aCnt = $("#rescoreAllCnt");
  if (fCnt) fCnt.textContent = `${filteredN.toLocaleString()} 条`;
  if (aCnt) aCnt.textContent = `${allN.toLocaleString()} 条`;
  if (seg) {
    seg.classList.toggle("hidden", !showSplit);
    const idx = state.rescoreScope === "all" ? "1" : "0";
    seg.dataset.idx = idx;
    seg.querySelectorAll(".rescore-seg-btn").forEach((btn) => {
      const on = btn.dataset.rescoreScope === state.rescoreScope;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", on ? "true" : "false");
    });
  }

  const box = $("#rescoreSummaryBox");
  const confirmBtn = $("#rescoreConfirmBtn");
  const targetN = state.rescoreScope === "filtered" && filteredN > 0 ? filteredN : allN;
  if (box) {
    if (showSplit && state.rescoreScope === "filtered") {
      box.innerHTML = `将按当前条件（<b>${escapeHtml(filterLabel)}</b>）重新筛选 <strong>${filteredN.toLocaleString()} 条</strong>评论，用最新业务词与模型重新挑客户。`;
    } else if (filterLabel && filteredN === 0 && allN > 0) {
      box.innerHTML = `当前筛选条件（<b>${escapeHtml(filterLabel)}</b>）下暂无可重筛评论，将改为重新筛选全库 <strong>${allN.toLocaleString()} 条</strong>未成客户评论。`;
    } else {
      box.innerHTML = `将重新筛选全部 <strong>${allN.toLocaleString()} 条</strong>未成客户评论，改完业务词或换了大模型后用最新标准重新打分。`;
    }
  }
  if (confirmBtn) {
    confirmBtn.disabled = targetN === 0;
    confirmBtn.textContent = targetN > 0 ? `开始重新筛选（${targetN.toLocaleString()} 条）` : "暂无可重筛评论";
  }
}

function openRescoreModal() {
  const allN = Number(state.commentBuckets?.notLead) || 0;
  if (!allN) {
    toast("当前没有可重新筛选的已筛评论", "warn");
    return;
  }
  const filteredN = Number(state.commentFilteredNotLead) || 0;
  const hasFilter = Boolean(getCommentFilterLabel());
  state.rescoreScope = hasFilter && filteredN > 0 && filteredN < allN ? "filtered" : "all";
  renderRescoreSheet();
  $("#rescoreModal")?.classList.remove("hidden");
  requestAnimationFrame(() => $("#rescoreConfirmBtn")?.focus());
}

function closeRescoreModal() {
  $("#rescoreModal")?.classList.add("hidden");
}

async function rescoreComments({ scope = "", ids = [], runImmediately = true } = {}) {
  closeRescoreModal();
  const mainBtn = $("#runChunkScoreBtn");
  const softBtn = $("#openRescoreBtn");
  const selBtn = $("#commentSelRescore");
  if (mainBtn) mainBtn.disabled = true;
  if (softBtn) softBtn.disabled = true;
  if (selBtn) selBtn.disabled = true;
  try {
    const body = ids.length
      ? { ids }
      : { scope, filters: scope === "filtered" ? getCurrentCommentFilters() : {} };
    const r = await api("/api/comments/reset-status", { method: "POST", body });
    const commentIds = Array.isArray(r.commentIds) ? r.commentIds : [];
    const totalTarget = ids.length ? commentIds.length : Number(r.reset) || 0;
    if (!totalTarget) {
      toast(r.skippedLeads ? "选中的评论都已是客户，无需重筛" : "当前范围内没有可重新筛选的已筛评论", "warn");
      return;
    }
    state.selectedCommentIds.clear();
    await loadComments();
    if (!runImmediately) {
      toast(`已将 ${r.reset} 条评论重置为「待筛选」，随时可点「AI 挑客户」开始`);
      return;
    }
    const skipNote = r.skippedLeads ? `（已跳过 ${r.skippedLeads} 条老客户）` : "";
    toast(`已重置 ${r.reset || totalTarget} 条评论，开始重新筛选${skipNote}`);
    const done = await flowScore({
      commentIds: scope === "all" ? [] : commentIds,
      slot: "comments",
    });
    if (done?.status === "error") toast(done.error || "分片筛选失败", "error");
  } catch (error) {
    toast(error.message || "重新筛选失败", "error");
  } finally {
    if (mainBtn) mainBtn.disabled = false;
    if (softBtn) softBtn.disabled = false;
    if (selBtn) selBtn.disabled = false;
  }
}

/** 翻页：顶上工具条放小号「1–50 / 513 ‹ ›」，表格底下放完整页码；只有一页时顶上不显示 */
function renderPagers({ top, bottom, page, total, per, unit = "条" }) {
  const pages = Math.ceil(total / per);
  const from = total ? page * per + 1 : 0;
  const to = Math.min(total, (page + 1) * per);
  const prev = `<button type="button" data-page="${page - 1}" ${page === 0 ? "disabled" : ""} aria-label="上一页">‹</button>`;
  const next = `<button type="button" data-page="${page + 1}" ${page >= pages - 1 ? "disabled" : ""} aria-label="下一页">›</button>`;
  const topEl = $(top);
  if (topEl) topEl.innerHTML = pages > 1 ? `<span class="pg-info">${from}–${to}<span class="pg-total"> / ${total.toLocaleString()}</span></span>${prev}${next}` : "";
  const box = $(bottom);
  if (!box) return;
  if (pages <= 1) {
    box.innerHTML = total ? `<span class="pager-info">共 ${total.toLocaleString()} ${unit}</span>` : "";
    return;
  }
  // 页码：首页、末页、当前页前后各 1 页，中间用省略号
  const keep = new Set([0, pages - 1, page - 1, page, page + 1].filter((p) => p >= 0 && p < pages));
  const nums = [];
  [...keep].sort((a, b) => a - b).forEach((p, i, arr) => {
    if (i && p - arr[i - 1] > 1) nums.push('<span class="pager-gap">…</span>');
    nums.push(`<button type="button" data-page="${p}" class="${p === page ? "on" : ""}" ${p === page ? 'aria-current="page"' : ""}>${p + 1}</button>`);
  });
  box.innerHTML = `<span class="pager-info">第 ${from}–${to} ${unit}，共 ${total.toLocaleString()} ${unit}</span>${prev}${nums.join("")}${next}`;
}

/** 翻页按钮点了以后：换页，再把列表顶部滚回工具条下面（只往上滚，不往下跳） */
function bindPagers(selectors, go) {
  selectors.forEach((sel) =>
    $(sel)?.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-page]");
      if (!b || b.disabled) return;
      go(Number(b.dataset.page));
    }),
  );
}

function scrollToList(listEl, bar) {
  if (!listEl) return;
  const y = listEl.getBoundingClientRect().top + window.scrollY - (bar?.offsetHeight || 0) - 84;
  if (y < window.scrollY) window.scrollTo({ top: Math.max(0, y), behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

function renderCommentPager() {
  renderPagers({ top: "#commentPagerTop", bottom: "#commentPager", page: state.commentPage, total: state.commentTotal || 0, per: COMMENT_PAGE });
}

function syncCommentSelection() {
  const n = state.selectedCommentIds.size;
  $("#commentToolbar")?.classList.toggle("has-sel", n > 0);
  if ($("#commentSelText")) $("#commentSelText").textContent = String(n);
  const all = $("#checkAllComments");
  if (all) {
    const pickable = state.comments.filter((c) => !c.is_lead);
    all.checked = pickable.length > 0 && pickable.every((c) => state.selectedCommentIds.has(c.id));
    all.disabled = pickable.length === 0;
  }
}

/** 删完底部出一条「撤销」提示，10 秒内能点 */
let undoTimer = null;
function showUndo(text, token, reload) {
  const box = $("#undoToast");
  if (!box) return toast(text);
  $("#undoText").textContent = text;
  box.classList.remove("hidden", "out");
  clearTimeout(undoTimer);
  const hide = () => {
    box.classList.add("out");
    setTimeout(() => box.classList.add("hidden"), 200);
  };
  undoTimer = setTimeout(hide, 10000);
  $("#undoBtn").classList.toggle("hidden", !token);
  $("#undoBtn").onclick = async () => {
    clearTimeout(undoTimer);
    hide();
    try {
      const r = await api("/api/trash/restore", { method: "POST", body: { undo: token } });
      toast(`已恢复${r.works ? ` ${r.works} 个作品、` : " "}${r.comments} 条评论`);
      await reload();
    } catch (error) {
      toast(error.message, "error");
    }
  };
}

async function deleteCommentRows(body, label) {
  const ids = body.ids || [];
  ids.forEach((id) => $(`#commentsTbody tr[data-comment-id="${CSS.escape(id)}"]`)?.classList.add("row-gone"));
  try {
    const r = await api("/api/comments/delete", { method: "POST", body });
    state.selectedCommentIds.clear();
    await new Promise((res) => setTimeout(res, prefersReducedMotion() ? 0 : 260));
    await loadComments();
    const kept = r.kept ? `，${r.kept} 条已成客户的没删` : "";
    showUndo(r.deleted ? `${label} ${r.deleted} 条评论${kept}` : `没有可删的评论${kept}`, r.undo, loadComments);
  } catch (error) {
    $$("#commentsTbody tr.row-gone").forEach((tr) => tr.classList.remove("row-gone"));
    toast(`没删成：${error.message}`, "error");
  }
}

function bindCommentPool() {
  $("#commentsTbody")?.addEventListener("change", (e) => {
    const box = e.target.closest("input[data-pick]");
    if (!box) return;
    const id = box.dataset.pick;
    box.checked ? state.selectedCommentIds.add(id) : state.selectedCommentIds.delete(id);
    box.closest("tr")?.classList.toggle("selected", box.checked);
    syncCommentSelection();
  });
  $("#checkAllComments")?.addEventListener("change", (e) => {
    state.comments.filter((c) => !c.is_lead).forEach((c) => (e.target.checked ? state.selectedCommentIds.add(c.id) : state.selectedCommentIds.delete(c.id)));
    renderComments();
  });
  $("#commentSelCancel")?.addEventListener("click", () => {
    state.selectedCommentIds.clear();
    renderComments();
  });
  $("#commentSelDelete")?.addEventListener("click", () => deleteCommentRows({ ids: [...state.selectedCommentIds] }, "删掉了"));
  $("#commentSelRescore")?.addEventListener("click", () => {
    const ids = [...state.selectedCommentIds];
    if (!ids.length) return;
    rescoreComments({ ids, runImmediately: true });
  });
  $("#openRescoreBtn")?.addEventListener("click", openRescoreModal);
  $$("[data-close-rescore]").forEach((el) => el.addEventListener("click", closeRescoreModal));
  $("#rescoreScopeSeg")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rescore-scope]");
    if (!btn) return;
    state.rescoreScope = btn.dataset.rescoreScope === "all" ? "all" : "filtered";
    renderRescoreSheet();
  });
  $("#rescoreConfirmBtn")?.addEventListener("click", () => {
    const scope = state.rescoreScope === "filtered" ? "filtered" : "all";
    rescoreComments({ scope, runImmediately: true });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#rescoreModal")?.classList.contains("hidden")) closeRescoreModal();
  });
  $("#cleanNotLeadBtn")?.addEventListener("click", async () => {
    const n = state.commentBuckets?.notLead || 0;
    if (!n) return;
    if (!confirm(`把 ${n.toLocaleString()} 条「不是客户」的评论全部删掉？成了客户的不动，删完 10 秒内可以撤销。`)) return;
    await deleteCommentRows({ scope: "notLead" }, "清掉了");
  });
  $("#commentSelPage")?.addEventListener("click", () => {
    state.comments.filter((c) => !c.is_lead).forEach((c) => state.selectedCommentIds.add(c.id));
    renderComments();
  });
  // 每行右边的小垃圾桶：删这一条，不用勾
  $("#commentsTbody")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-del-comment]");
    if (b) deleteCommentRows({ ids: [b.dataset.delComment] }, "删掉了");
  });
  bindPagers(["#commentPagerTop", "#commentPager"], (p) => {
    state.commentPage = p;
    loadComments().then(() => scrollToList($("#view-comments .data-table-wrap"), $("#commentToolbar")));
  });
}

async function deleteSelectedWorks(only = null) {
  const pick = Array.isArray(only) ? only : [...state.selectedWorkIds];
  const ids = pick.filter((id) => !(state.works.find((w) => w.id === id)?.lead_count > 0));
  const locked = pick.length - ids.length;
  if (!ids.length) return toast("选中的作品都有客户，不能删（客户库回复要用）", "warn");
  const n = ids.reduce((sum, id) => sum + (state.works.find((w) => w.id === id)?.stored_comments || 0), 0);
  if (!confirm(`删掉 ${ids.length} 个作品和它们底下的 ${n} 条评论？${locked ? `另有 ${locked} 个有客户的作品不删。` : ""}删完 10 秒内可以撤销。`)) return;
  try {
    const r = await api("/api/works/delete", { method: "POST", body: { ids } });
    ids.forEach((id) => state.selectedWorkIds.delete(id));
    await loadWorks();
    const kept = r.kept + locked ? `，${r.kept + locked} 个有客户的没删` : "";
    showUndo(`删掉了 ${r.deleted} 个作品、${r.comments} 条评论${kept}`, r.undo, loadWorks);
  } catch (error) {
    toast(`没删成：${error.message}`, "error");
  }
}

/** 评论时间：今年显示「月日 时:分」，往年带上年份；没有时间显示 - */
function fmtCommentTime(value) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === new Date().getFullYear()
    ? `${md} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
    : `${d.getFullYear()}年${md}`;
}

function openCsvModal() {
  $("#csvModal").classList.remove("hidden");
  $("#csvModal").classList.remove("closing");
  syncBodyModalLock();
}

function closeCsvModal() {
  closeAllSelects();
  dismissModal($("#csvModal"));
}

async function submitCsvImport() {
  const csvText = $("#csvTextInput").value.trim();
  if (!csvText) {
    toast("请先选择 CSV 文件或粘贴内容", "error");
    return;
  }
  const btn = $("#csvSubmitBtn");
  btn.disabled = true;
  btn.textContent = "导入中…";
  try {
    const res = await api("/api/import/csv", {
      method: "POST",
      body: {
        keyword: $("#csvKeyword").value.trim() || "CSV导入",
        platform: $("#csvPlatform").value || "csv",
        csvText,
      },
    });
    closeCsvModal();
    $("#csvTextInput").value = "";
    $("#csvFileInput").value = "";
    toast(`导入成功：${res.worksCount} 篇作品，新增 ${res.insertedComments}/${res.parsedComments} 条评论`);
    await loadState();
    await loadWorks();
    await loadComments();
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "导入入库";
  }
}

function showCommentProgress(job) {
  $("#commentProgressCard").classList.remove("hidden");
  $("#commentProgressPhase").textContent = job.phase || "分片筛选中";
  $("#commentProgressSub").textContent = job.status === "error"
    ? "出错了（剩余分片保留 pending 可重跑）"
    : job.logs && job.logs.length
      ? job.logs[job.logs.length - 1].message
      : job.status === "done" ? "本轮分片筛选完成" : "每批 60 条分片处理中…";
  $("#commentProgressPercent").textContent = `${job.percent || 0}%`;
  $("#commentProgressBar").style.width = `${job.percent || 0}%`;
  $("#commentProgressLog").innerHTML = (job.logs || [])
    .slice(-10)
    .map((row) => `<div><time>${fmtDate(row.at).slice(-5)}</time><span>${escapeHtml(row.message)}</span></div>`)
    .join("");
  $("#commentProgressLog").scrollTop = $("#commentProgressLog").scrollHeight;
}

async function runChunkScore() {
  closeRescoreModal();
  const pending = Number(state.commentSummary?.pending) || 0;
  const notLead = Number(state.commentBuckets?.notLead) || 0;
  if (!pending && notLead > 0) {
    openRescoreModal();
    return;
  }
  const btn = $("#runChunkScoreBtn");
  const softBtn = $("#openRescoreBtn");
  btn.disabled = true;
  if (softBtn) softBtn.disabled = true;
  try {
    const done = await flowScore({ slot: "comments" });
    if (done?.status === "error") toast(done.error || "分片筛选失败", "error");
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    btn.disabled = false;
    if (softBtn) softBtn.disabled = false;
  }
}

function exportLeadsCsv() {
  const params = new URLSearchParams();
  if (state.leadStatus) params.set("status", state.leadStatus);
  if (state.leadPlatform) params.set("platform", state.leadPlatform);
  if (state.leadQuery) params.set("q", state.leadQuery);
  window.location.href = `/api/leads/export.csv?${params.toString()}`;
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

// Apple SF Symbols 风格矢量对勾：胶囊用 checkmark.circle.fill 镂空反白比例，进度节点用圆润 checkmark
const LEAD_CHECK_SVG =
  '<svg class="sf-check-badge" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor" fill-opacity="0.24"/><path d="M4.85 8.25L7.05 10.45L11.35 5.65" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SF_CHECK_MINI =
  '<svg class="sf-check-mini" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.6 6.2L4.95 8.55L9.45 3.65" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/></svg>';

let leadQueuePollTimer = null;
let leadCountdownTimer = null;

function fmtShortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fmtDate(iso).slice(-5);
  const pad = (n) => String(n).padStart(2, "0");
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const sameDay = sameYear && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return hm;
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return sameYear ? md : `${d.getFullYear()}-${md}`;
}

function parseLeadError(lead) {
  const raw = String(lead?.sendStatus || "").trim();
  if (!raw || !raw.startsWith("error")) return null;
  let action = lead?.lastErrorAction === "reply" ? "reply" : "dm";
  let msg = raw;
  const typed = /^error:(dm|reply):([\s\S]*)$/i.exec(raw);
  if (typed) {
    action = typed[1].toLowerCase();
    msg = typed[2].trim();
  } else {
    msg = raw.replace(/^error:\s*/i, "").trim();
  }
  const translated =
    typeof window.humanizeError === "function"
      ? window.humanizeError(msg, msg || "发送未完成，请重试")
      : msg;
  const cleanText = String(translated || msg || "发送未完成，请重试")
    .replace(/Expected one user profile header,\s*found 0/gi, "抖音主页加载偏慢，未识别到主页头部")
    .replace(/Current work identity is missing,\s*ambiguous or different/gi, "抖音页面未切到目标视频")
    .replace(/Filled text differs from requested text|The composer still holds text after clearing|The editor does not hold the requested text/gi, "抖音评论框残留草稿或字数校验不一致，已拦截防错发");
  if (lead?.platform === "xhs") action = "reply";
  return {
    action,
    prefix: action === "reply" ? "回评论未完成" : "私信未完成",
    text: cleanText,
  };
}

function activeDraftTabFor(lead) {
  if (!lead || lead.platform === "xhs") return "reply";
  if (state.leadDraftTabs.has(lead.id)) return state.leadDraftTabs.get(lead.id);
  const err = parseLeadError(lead);
  if (err?.action === "reply") return "reply";
  if ((lead.dmCount > 0 || lead.dmSentAt) && !(lead.replyCount > 0 || lead.replySentAt)) return "reply";
  return "dm";
}

function computeLiveItemProgress(item) {
  if (!item) return { pct: 0, timer: "", phase: "", stateKey: "run" };
  const isDone = item.status === "done";
  if (isDone) {
    return {
      pct: 100,
      timer: "",
      phase: item.phase || (item.action === "reply" ? "回复评论已发出" : "私信已发出"),
      stateKey: "done",
    };
  }
  let pct = Math.max(8, Math.min(96, Number(item.progress) || 12));
  let timer = "";
  let phase = item.phase || "排队中";
  if (item.cancelRequested) {
    return { pct, timer: "", phase: item.phase || "正在安全取消（绝不发出消息）…", stateKey: "wait" };
  }
  const waitingTimer = Boolean(item.waitEndsAt && item.waitEndsAt > Date.now());
  if (waitingTimer) {
    const leftSec = Math.max(1, Math.ceil((item.waitEndsAt - Date.now()) / 1000));
    const total = Math.max(leftSec, Number(item.waitTotalSec) || 60);
    const ratio = Math.max(0, Math.min(1, (total - leftSec) / total));
    pct = Math.round(15 + ratio * 22);
    timer = `剩 ${leftSec}s`;
    phase = "防风控随机等待中…";
    return { pct, timer, phase, stateKey: "wait" };
  }
  const stepIdx = Number(item.stepIndex) || 0;
  const isWaiting = item.status === "queued" || (stepIdx === 0 && /排队|等待/.test(phase));
  return { pct, timer, phase, stateKey: isWaiting ? "wait" : "run" };
}

function buildSendProgressHtml(item) {
  const isReply = item.action === "reply";
  const isDone = item.status === "done";
  const isCancelling = Boolean(item.cancelRequested && !isDone);
  const { pct, timer, phase, stateKey } = computeLiveItemProgress(item);
  const stepIdx = isDone ? 4 : Number(item.stepIndex) || 0;
  const steps = isReply ? ["排队等待", "跳回视频", "定位评论", "发出回复"] : ["排队等待", "关注核验", "建立会话", "发出私信"];
  const kindLabel = isDone ? "已完成" : stateKey === "wait" ? "等间隔" : isReply ? "回评论" : "发私信";
  const stepHtml = steps
    .map((label, idx) => {
      const done = isDone || idx < stepIdx;
      const cls = done ? "done" : idx === stepIdx ? "active" : "";
      const mark = done ? SF_CHECK_MINI : String(idx + 1);
      return `<span class="send-step ${cls}" data-step-idx="${idx}"><i>${mark}</i>${label}</span>`;
    })
    .join("");
  return `
    <div class="send-prog-box st-${stateKey} ${isDone ? "done" : ""} ${isCancelling ? "cancelling" : ""}" data-prog-box="${escapeHtml(item.leadId)}" data-prog-action="${escapeHtml(item.action)}">
      <div class="send-prog-top">
        <span class="send-prog-phase">
          <span class="send-prog-spinner">${isDone ? SF_CHECK_MINI : ""}</span>
          <span class="send-kind-tag">${kindLabel}</span>
          <span class="send-prog-phase-txt">${escapeHtml(phase)}</span>
        </span>
        <span class="send-prog-meta">
          <span class="send-prog-timer" style="${timer ? "" : "display:none"}">${escapeHtml(timer)}</span>
          <span class="send-prog-pct">${pct}%</span>
          ${isDone ? "" : `<button type="button" class="send-cancel-btn" data-lead-action="cancelSend" data-queue-id="${escapeHtml(item.id)}" data-id="${escapeHtml(item.leadId)}" ${isCancelling ? "disabled" : ""}>${isCancelling ? "取消中…" : "取消"}</button>`}
        </span>
      </div>
      <div class="send-prog-track"><div class="send-prog-fill" style="width:${pct}%"></div></div>
      <div class="send-prog-steps">${stepHtml}</div>
    </div>`;
}

/** 就地更新进度条 DOM，绝不覆写 innerHTML → 彻底消除每秒闪动 */
function updateSendProgressDom(slot, item) {
  const box = slot.querySelector(`[data-prog-box="${CSS.escape(item.leadId)}"]`);
  if (!box || box.dataset.progAction !== item.action) {
    slot.innerHTML = buildSendProgressHtml(item);
    return;
  }
  const isDone = item.status === "done";
  const isReply = item.action === "reply";
  const isCancelling = Boolean(item.cancelRequested && !isDone);
  const { pct, timer, phase, stateKey } = computeLiveItemProgress(item);
  const stepIdx = isDone ? 4 : Number(item.stepIndex) || 0;

  box.classList.toggle("done", isDone);
  box.classList.toggle("cancelling", isCancelling);
  box.classList.toggle("st-wait", stateKey === "wait");
  box.classList.toggle("st-run", stateKey === "run");
  box.classList.toggle("st-done", stateKey === "done");
  const kindEl = box.querySelector(".send-kind-tag");
  if (kindEl) {
    const nextLabel = isDone ? "已完成" : stateKey === "wait" ? "等间隔" : isReply ? "回评论" : "发私信";
    if (kindEl.textContent !== nextLabel) kindEl.textContent = nextLabel;
  }
  const spin = box.querySelector(".send-prog-spinner");
  if (spin) {
    if (isDone && !spin.querySelector("svg")) spin.innerHTML = SF_CHECK_MINI;
    else if (!isDone && spin.innerHTML) spin.innerHTML = "";
  }
  const phaseEl = box.querySelector(".send-prog-phase-txt");
  if (phaseEl && phaseEl.textContent !== phase) phaseEl.textContent = phase;
  const timerEl = box.querySelector(".send-prog-timer");
  if (timerEl) {
    if (timer) {
      timerEl.textContent = timer;
      timerEl.style.display = "";
    } else {
      timerEl.style.display = "none";
    }
  }
  const pctEl = box.querySelector(".send-prog-pct");
  if (pctEl) pctEl.textContent = `${pct}%`;
  const fillEl = box.querySelector(".send-prog-fill");
  if (fillEl) fillEl.style.width = `${pct}%`;
  const cancelBtn = box.querySelector(".send-cancel-btn");
  if (cancelBtn) {
    if (isDone) cancelBtn.remove();
    else {
      cancelBtn.textContent = isCancelling ? "取消中…" : "取消";
      cancelBtn.disabled = isCancelling;
      cancelBtn.dataset.queueId = item.id;
    }
  }
  box.querySelectorAll(".send-step").forEach((el, idx) => {
    const done = isDone || idx < stepIdx;
    const active = !isDone && idx === stepIdx;
    el.classList.toggle("done", done);
    el.classList.toggle("active", active);
    const ico = el.querySelector("i");
    if (ico) {
      if (done) {
        if (!ico.querySelector("svg")) ico.innerHTML = SF_CHECK_MINI;
      } else if (ico.querySelector("svg") || ico.textContent !== String(idx + 1)) {
        ico.textContent = String(idx + 1);
      }
    }
  });
}

function buildLeadLiveSlotHtml(lead) {
  const live = state.leadSendMap.get(lead.id);
  if (live) return buildSendProgressHtml(live);
  const err = parseLeadError(lead);
  if (err) {
    const retryLabel = err.action === "reply" ? "重试回评" : "重试私信";
    const fullText = `${err.prefix}：${err.text}`;
    return `
      <div class="lead-err-bar">
        <span class="lead-err-dot"></span>
        <span class="lead-err-txt" title="${escapeHtml(fullText)}">${escapeHtml(fullText)}</span>
        <span class="lead-err-acts">
          <button type="button" class="lead-err-retry" data-lead-action="retry" data-send-kind="${err.action}" data-id="${lead.id}">${retryLabel}</button>
          <button type="button" class="lead-err-clear" data-lead-action="clearError" data-id="${lead.id}" title="清除这条失败记录" aria-label="清除错误">×</button>
        </span>
      </div>`;
  }
  if (lead.sendStatus === "dry-run" && !lead.dmSentAt && !lead.replySentAt) {
    return `<div class="lead-dry-note">演练过，未真发（去设置「发送红线」关演练即可真发）</div>`;
  }
  return "";
}

function syncLeadSendMapFromQueue(qState) {
  if (!qState) return;
  state.lastQueueState = qState;
  const activeIds = new Set();
  for (const item of qState.queue || []) {
    if (!item?.leadId) continue;
    activeIds.add(item.leadId);
    state.leadSendMap.set(item.leadId, { ...item });
  }
  const now = Date.now();
  // 清理已经离开 queue 的条目（保留刚完成 1.4 秒的高光动画）
  for (const [leadId, prev] of [...state.leadSendMap.entries()]) {
    if (activeIds.has(leadId)) continue;
    if (prev.status === "done" && prev.doneAt && now - prev.doneAt < 1400) continue;
    const finished = (qState.recent || []).find((r) => r.id === prev.id);
    if (finished && finished.status === "done" && !prev.doneAt) {
      state.leadSendMap.set(leadId, { ...finished, progress: 100, stepIndex: 4, doneAt: now });
      setTimeout(() => {
        const cur = state.leadSendMap.get(leadId);
        if (cur && cur.id === finished.id && cur.status === "done") {
          state.leadSendMap.delete(leadId);
          loadState();
          loadLeads({ silent: true });
        }
      }, 1350);
    } else {
      state.leadSendMap.delete(leadId);
    }
  }
  ensureLeadQueueLiveTimers();
}

function patchLeadLiveDom() {
  for (const lead of state.leads) {
    const slot = document.querySelector(`[data-live-slot="${CSS.escape(lead.id)}"]`);
    if (!slot) continue;
    const live = state.leadSendMap.get(lead.id);
    const card = slot.closest(".lead-card");
    if (card) {
      const st = live ? computeLiveItemProgress(live).stateKey : "";
      card.classList.toggle("is-sending", Boolean(live && live.status !== "done"));
      card.classList.toggle("just-sent", Boolean(live && live.status === "done"));
      card.classList.toggle("st-wait", st === "wait");
      card.classList.toggle("st-run", st === "run");
      card.querySelectorAll(".lead-act-btn.sending-now").forEach((b) => {
        b.classList.toggle("st-wait", st === "wait");
        b.classList.toggle("st-run", st === "run");
        if (st === "wait") b.textContent = "等待中…";
        else if (live?.action === "reply") b.textContent = "回评中…";
        else if (live?.action === "dm") b.textContent = "私信中…";
      });
    }
    if (live) {
      updateSendProgressDom(slot, live);
    }
  }
  if (state.lastQueueState) renderQueueBanner(state.lastQueueState);
}

function ensureLeadQueueLiveTimers() {
  const hasActive = (state.lastQueueState?.queue || []).length > 0 || [...state.leadSendMap.values()].some((x) => x.status !== "done");
  if (hasActive) {
    if (!leadCountdownTimer) {
      leadCountdownTimer = setInterval(() => {
        patchLeadLiveDom();
      }, 1000);
    }
    if (!leadQueuePollTimer) {
      leadQueuePollTimer = setInterval(async () => {
        try {
          const qState = await api("/api/queue");
          const prevActive = state.leadSendMap.size;
          syncLeadSendMapFromQueue(qState);
          renderQueueBanner(qState);
          patchLeadLiveDom();
          if (prevActive > 0 && (qState.queue || []).length === 0 && !state.leadSendMap.size) {
            await loadState();
            await loadLeads({ silent: true });
          }
        } catch {
          /* ignore */
        }
      }, 1400);
    }
  } else {
    if (leadCountdownTimer) {
      clearInterval(leadCountdownTimer);
      leadCountdownTimer = null;
    }
    if (leadQueuePollTimer) {
      clearInterval(leadQueuePollTimer);
      leadQueuePollTimer = null;
    }
  }
}

async function loadLeads(options = {}) {
  const listEl = $("#leadList");
  if (!options.silent) showSkeleton(listEl, 5);
  try {
    const params = new URLSearchParams();
    if (state.leadStatus) params.set("status", state.leadStatus);
    if (state.leadPlatform) params.set("platform", state.leadPlatform);
    if (state.leadQuery) params.set("q", state.leadQuery);
    const [data, qState, accts] = await Promise.all([
      api(`/api/leads?${params.toString()}`),
      api("/api/queue"),
      api("/api/accounts").catch(() => null),
    ]);
    state.leads = data.leads;
    const sig = params.toString();
    if (sig !== state.leadSig) {
      state.leadSig = sig;
      state.leadPage = 0;
    }
    if (accts) state.accounts = accts;
    syncLeadSendMapFromQueue(qState);
    renderLeads();
    renderQueueBanner(qState);
    syncLeadStatCardsUi();
    if ($("#statTotal")) animateNumber($("#statTotal"), state.counts.leads || state.leads.length);
    if ($("#statNew")) animateNumber($("#statNew"), state.counts.new || 0);
    if ($("#statDmSent")) animateNumber($("#statDmSent"), state.counts.dmSent || 0);
    if ($("#statReplySent")) animateNumber($("#statReplySent"), state.counts.replySent || 0);
    if ($("#statContacted")) animateNumber($("#statContacted"), state.counts.contacted || 0);
    if ($("#statWon")) animateNumber($("#statWon"), state.counts.won || 0);
  } catch (error) {
    if (!options.silent) clearSkeleton(listEl);
    toast(`加载客户库失败：${error.message}`, "error");
  }
}

function syncLeadStatCardsUi() {
  const wrap = $("#leadStatCards");
  if (wrap) {
    wrap.querySelectorAll("[data-stat-filter]").forEach((btn) => {
      btn.classList.toggle("on", (btn.dataset.statFilter || "") === (state.leadStatus || ""));
    });
  }
  const chips = $("#leadFilters");
  if (chips) {
    let activeChip = null;
    chips.querySelectorAll(".chip").forEach((c) => {
      const hit = (c.dataset.status || "") === (state.leadStatus || "");
      c.classList.toggle("active", hit);
      if (hit) activeChip = c;
    });
    if (activeChip && typeof moveThumb === "function") moveThumb(chips, ".thumb", ".active", prefersReducedMotion());
  }
}

function isLeadCardInViewport(leadId) {
  if (!leadId || state.activeTab !== "leads") return false;
  const el = document.querySelector(`#leadList .lead-card[data-id="${CSS.escape(leadId)}"]`);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.bottom > 90 && r.top < window.innerHeight - 50;
}

function locateLeadCard(leadId) {
  if (!leadId) return;
  const idx = state.leads.findIndex((l) => l.id === leadId);
  if (idx >= 0) {
    const targetPage = Math.floor(idx / LEAD_PAGE);
    if (state.leadPage !== targetPage) {
      state.leadPage = targetPage;
      renderLeads();
    }
  }
  requestAnimationFrame(() => {
    const card = document.querySelector(`#leadList .lead-card[data-id="${CSS.escape(leadId)}"]`);
    if (!card) return;
    card.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
    card.classList.add("locate-flash");
    setTimeout(() => card.classList.remove("locate-flash"), 1400);
    if (state.lastQueueState) setTimeout(() => renderQueueBanner(state.lastQueueState), 420);
  });
}

function renderQueueBanner(qState) {
  const banner = $("#queueBanner");
  if (!banner || !qState) return;
  const queue = qState.queue || [];
  const queued = queue.length;
  const paused = Boolean(qState.paused);
  if (!paused && !queued) {
    banner.classList.add("hidden");
    banner.classList.remove("paused", "st-wait", "st-run");
    return;
  }
  const cur = queue[0];
  const cardVisible = cur ? isLeadCardInViewport(cur.leadId) : false;
  // 按需露头：单条发送且卡片就在视野内时自动隐藏，彻底消除上下两条重复进度条
  if (!paused && queued === 1 && cardVisible) {
    banner.classList.add("hidden");
    banner.classList.remove("paused", "st-wait", "st-run");
    return;
  }
  banner.classList.remove("hidden");
  banner.classList.toggle("paused", paused);
  const pctEl = $("#queueBannerPct");
  const cancelBtn = $("#cancelQueueBtn");
  const locateBtn = $("#locateQueueBtn");
  if (paused) {
    banner.classList.remove("st-wait", "st-run");
    $("#queueBannerText").textContent = `${qState.pauseReason || "队列已熔断暂停"}（待发 ${queued} 条，处理完验证码或限流后再恢复）`;
    if (pctEl) pctEl.textContent = "已暂停";
    if (cancelBtn) cancelBtn.classList.add("hidden");
    if (locateBtn) locateBtn.classList.add("hidden");
  } else {
    const kindCn = cur?.action === "reply" ? "回评论" : "发私信";
    const { pct, timer, phase, stateKey } = computeLiveItemProgress(cur);
    banner.classList.toggle("st-wait", stateKey === "wait");
    banner.classList.toggle("st-run", stateKey !== "wait");
    const tail = queued > 1 ? ` · 队列共 ${queued} 条` : !cardVisible ? " · 目标卡在视野外" : "";
    $("#queueBannerText").textContent = `正在给「${cur?.nickname || "客户"}」${kindCn} · ${phase}${timer ? `（${timer}）` : ""}${tail}`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (locateBtn && cur) {
      locateBtn.classList.toggle("hidden", cardVisible);
      locateBtn.dataset.leadId = cur.leadId;
    }
    if (cancelBtn && cur) {
      cancelBtn.classList.remove("hidden");
      cancelBtn.dataset.queueId = cur.id;
      cancelBtn.dataset.leadId = cur.leadId;
      cancelBtn.disabled = Boolean(cur.cancelRequested);
      cancelBtn.textContent = cur.cancelRequested ? "取消中…" : "取消发送";
    }
  }
  $("#resumeQueueBtn").classList.toggle("hidden", !paused);
}

async function resumeSendQueue() {
  try {
    const qState = await api("/api/queue/resume", { method: "POST" });
    renderQueueBanner(qState);
    toast("已解除熔断，队列恢复执行");
  } catch (error) {
    toast(error.message, "error");
  }
}

const LEAD_STATUS_OPTIONS = [
  ["new", "待联系"],
  ["review", "待你确认"],
  ["contacted", "已联系"],
  ["replied", "已回复"],
  ["won", "已成交"],
  ["ignored", "不联系"],
];

function statusLabel(lead) {
  if (lead.sendStatus === "sent") return { text: `已发 · ${fmtDate(lead.sentAt).slice(-5)}`, ok: true };
  if (lead.sendStatus === "dry-run") return { text: "演练过，没真发", ok: true };
  if (lead.sendStatus && lead.sendStatus.startsWith("error")) return { text: lead.sendStatus, ok: false };
  if (lead.status === "review") return { text: "AI 已拟好稿，等你确认", ok: true };
  if (lead.status === "won") return { text: "已成交", ok: true };
  if (lead.status === "replied") return { text: "对方回复了", ok: true };
  if (lead.status === "contacted") return { text: "已联系", ok: true };
  if (lead.status === "ignored") return { text: "已标不联系", ok: false };
  return null;
}

/** 今天还能联系几个人：每个能用的号，今天剩下的私信额度（小红书号算回复评论额度）相加 */
function todayQuotaLeft() {
  const a = state.accounts;
  if (!a?.platforms) return Math.max(0, (Number(state.settings?.dailyLimit) || 20) - (Number(state.counts?.sentToday) || 0));
  const limit = Number(a.limit) || 20;
  let left = 0;
  for (const [p, info] of Object.entries(a.platforms)) {
    const act = p === "xhs" ? "reply" : "dm";
    for (const acc of info.accounts || []) {
      if (acc.loginStatus !== "ok" || acc.limitedToday) continue;
      left += Math.max(0, limit - (Number(acc.used?.[act]) || 0));
    }
  }
  return left;
}

/** 「今天先发」：待联系的客户已按分数从高到低排，取前 N 个（N = 今天剩下的额度） */
function todayFirstIds() {
  const n = todayQuotaLeft();
  return new Set(state.leads.filter((l) => l.status === "new").slice(0, n).map((l) => l.id));
}

function syncLeadViewButtons() {
  const seg = $("#leadViewToggle");
  if (!seg) return;
  seg.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === state.leadViewMode);
  });
}

function buildLeadBadgesHtml(lead, today) {
  const pills = [];
  const dmCnt = Number(lead.dmCount) || (lead.dmSentAt ? 1 : 0);
  const rpCnt = Number(lead.replyCount) || (lead.replySentAt ? 1 : 0);
  const both = dmCnt > 0 && rpCnt > 0;
  if (dmCnt > 0) {
    const cntHtml = dmCnt > 1 ? `<span class="pill-cnt">×${dmCnt}</span>` : "";
    const timePart = !both && lead.dmSentAt ? ` · ${escapeHtml(fmtShortTime(lead.dmSentAt))}` : "";
    const fullTip = lead.dmSentAt ? ` · 最近 ${fmtDate(lead.dmSentAt)}` : "";
    pills.push(`<span class="lead-sent-pill" title="已真实发送 ${dmCnt} 条私信${escapeHtml(fullTip)}">${LEAD_CHECK_SVG}已私信${cntHtml}${timePart}</span>`);
  }
  if (rpCnt > 0) {
    const cntHtml = rpCnt > 1 ? `<span class="pill-cnt">×${rpCnt}</span>` : "";
    const timePart = !both && lead.replySentAt ? ` · ${escapeHtml(fmtShortTime(lead.replySentAt))}` : "";
    const fullTip = lead.replySentAt ? ` · 最近 ${fmtDate(lead.replySentAt)}` : "";
    pills.push(`<span class="lead-sent-pill" title="已真实回复 ${rpCnt} 条评论${escapeHtml(fullTip)}">${LEAD_CHECK_SVG}已回评${cntHtml}${timePart}</span>`);
  }
  if (!pills.length && lead.sendStatus === "sent" && lead.sentAt) {
    pills.push(`<span class="lead-sent-pill" title="已真实发送 · ${escapeHtml(fmtDate(lead.sentAt))}">${LEAD_CHECK_SVG}已发送 · ${escapeHtml(fmtShortTime(lead.sentAt))}</span>`);
  }
  if (!pills.length && today) {
    pills.push('<span class="lead-today" title="按分数排在前面、今天额度够发，建议今天先联系">今天先发</span>');
  }
  if (!pills.length && lead.status === "review") {
    pills.push('<span class="tag intent">待确认</span>');
  }
  return pills.length ? `<span class="lead-badges">${pills.join("")}</span>` : "";
}

/** 话术盒：左「评论话术」｜右「私信话术」，与底部左「回评论」｜右「发私信」一一垂直对齐 */
function buildLeadDraftBoxHtml(lead, forceTall = false) {
  const isXhs = lead.platform === "xhs";
  const tab = activeDraftTabFor(lead);
  const val = tab === "reply" ? lead.replyDraft || "" : lead.draft || "";
  const placeholder =
    tab === "reply"
      ? "写一条公开评论区答疑回复（留空直接点「回评论」将沿用私信内容）"
      : "写给对方的第一条私信（礼貌自然，不群发感）";
  const tip = tab === "reply" ? "公开答疑口气，不硬广" : "1对1私聊，直切需求";
  return `
    <div class="lead-draft-box">
      <div class="lead-draft-tabs">
        <div class="lead-draft-seg">
          <button type="button" class="lead-draft-tab ${tab === "reply" ? "on" : ""}" data-lead-action="draftTab" data-tab="reply" data-id="${lead.id}">评论话术</button>
          ${isXhs ? "" : `<button type="button" class="lead-draft-tab ${tab === "dm" ? "on" : ""}" data-lead-action="draftTab" data-tab="dm" data-id="${lead.id}">私信话术</button>`}
        </div>
        <span class="lead-draft-tip">${tip}</span>
      </div>
      <textarea class="lead-draft-input${forceTall ? " tall" : ""}" data-draft="${lead.id}" data-draft-kind="${tab}" rows="2" placeholder="${placeholder}">${escapeHtml(val)}</textarea>
    </div>`;
}

/** 底部双发送按钮：左「回评论」｜右「发私信」，发完始终恢复正常名称支持追发，与话术页签双向高亮联动 */
function buildLeadSendBtnsHtml(lead) {
  const isXhs = lead.platform === "xhs";
  const tab = activeDraftTabFor(lead);
  const live = state.leadSendMap.get(lead.id);
  const st = live ? computeLiveItemProgress(live).stateKey : "";
  const replySending = live && live.action === "reply" && live.status !== "done";
  const dmSending = live && live.action === "dm" && live.status !== "done";
  const replyCls = replySending ? `sending-now st-${st}` : tab === "reply" ? "active-send" : "secondary-send";
  const dmCls = dmSending ? `sending-now st-${st}` : tab === "dm" ? "active-send" : "secondary-send";
  const replyLabel = replySending ? (st === "wait" ? "等待中…" : "回评中…") : "回评论";
  const dmLabel = dmSending ? (st === "wait" ? "等待中…" : "私信中…") : "发私信";
  const replyBtn = `<button type="button" class="lead-act-btn ${replyCls}" data-lead-action="sendReply" data-id="${lead.id}">${replyLabel}</button>`;
  const dmBtn = isXhs
    ? ""
    : `<button type="button" class="lead-act-btn ${dmCls}" data-lead-action="sendDm" data-id="${lead.id}">${dmLabel}</button>`;
  return `${replyBtn}${dmBtn}`;
}

function renderLeads() {
  const list = $("#leadList");
  syncLeadViewButtons();
  const isRows = state.leadViewMode === "rows";
  list.classList.toggle("mode-compact", !isRows);
  list.classList.toggle("mode-rows", isRows);
  const pages = Math.max(1, Math.ceil(state.leads.length / LEAD_PAGE));
  state.leadPage = Math.min(state.leadPage || 0, pages - 1);
  renderPagers({ top: "#leadPagerTop", bottom: "#leadPager", page: state.leadPage, total: state.leads.length, per: LEAD_PAGE, unit: "个" });
  if (!state.leads.length) {
    list.innerHTML = `
      <div class="empty">
        <div class="empty-mark">02</div>
        <h3>这里还没有客户</h3>
        <p>先去「采集客户」扫一轮，AI 挑完会自动送到这里。</p>
      </div>`;
    return;
  }
  const firstIds = todayFirstIds();
  const lastFirst = [...firstIds].pop();
  const moreNew = state.leads.some((l) => l.status === "new" && !firstIds.has(l.id));
  const slice = state.leads.slice(state.leadPage * LEAD_PAGE, (state.leadPage + 1) * LEAD_PAGE);

  list.innerHTML = slice
    .map((lead) => {
      const today = firstIds.has(lead.id);
      const divider = lead.id === lastFirst && moreNew ? '<div class="lead-today-line">今天额度到这里，下面的明天接着联系</div>' : "";
      const live = state.leadSendMap.get(lead.id);
      const liveSt = live ? computeLiveItemProgress(live).stateKey : "";
      const sendCls = live ? (live.status === "done" ? " just-sent" : ` is-sending st-${liveSt}`) : "";
      const scoreTitle = `意向分 ${lead.score}：AI 读评论判断买的可能性，0–100 分，客户库按它从高到低排。${lead.aiProvider ? (String(lead.aiProvider).startsWith("综合 ") ? `几个模型一起打的：${lead.aiProvider}。综合分 50 以上才进客户库。` : String(lead.aiProvider).includes(" · ") ? `几个模型各给的分：${lead.aiProvider}。` : `这条由 ${lead.aiProvider} 打分，55 分以上才进客户库。`) : ""}`;
      const statusSel = `<select class="lead-status-select compact" data-lead-status="${lead.id}" aria-label="跟进状态" title="跟进状态：对方回了就改成已回复，成交了改成已成交">${LEAD_STATUS_OPTIONS.map(([v, t]) => `<option value="${v}" ${lead.status === v ? "selected" : ""}>${t}</option>`).join("")}</select>`;

      if (isRows) {
        const expanded = state.leadExpandedRowId === lead.id;
        const tab = activeDraftTabFor(lead);
        const previewDraft = tab === "reply" ? lead.replyDraft || lead.draft || "" : lead.draft || "";
        return `
        <article class="lead-card lead-row-card ${lead.status}${sendCls}" data-id="${lead.id}">
          <div class="lead-row-top">
            <div class="lead-row-score${lead.score >= 80 ? " hi" : ""}" title="${escapeHtml(scoreTitle)}">${lead.score}</div>
            <div class="lead-row-mid">
              <div class="lead-row-line1">
                ${platformBadge(lead.platform)}
                <span class="lead-name">${escapeHtml(lead.nickname)}</span>
                <span class="tag intent">${escapeHtml(lead.intent)}</span>
                ${buildLeadBadgesHtml(lead, today)}
              </div>
              <div class="lead-row-line2" title="${escapeHtml(lead.comment)}"><b>“${escapeHtml(lead.comment)}”</b> · ${tab === "reply" ? "评" : "私"}：${escapeHtml(previewDraft || "（未填话术）")}</div>
            </div>
            <div class="lead-row-right">
              <button type="button" class="lead-act-btn" data-lead-action="toggleEdit" data-id="${lead.id}">${expanded ? "收起话术" : "改话术"}</button>
              ${lead.secUid || lead.profileUrl ? `<button type="button" class="lead-act-btn" data-lead-action="openProfile" data-id="${lead.id}">主页</button>` : ""}
              ${statusSel}
              ${buildLeadSendBtnsHtml(lead)}
            </div>
          </div>
          <div class="lead-live-slot" data-live-slot="${lead.id}">${buildLeadLiveSlotHtml(lead)}</div>
          ${expanded ? buildLeadDraftBoxHtml(lead, true) : ""}
        </article>${divider}`;
      }

      return `
      <article class="lead-card lead-compact-card ${lead.status}${sendCls}" data-id="${lead.id}">
        <div class="lead-c-head">
          <div class="lead-c-main">
            ${platformBadge(lead.platform)}
            <span class="lead-name" title="${escapeHtml(lead.nickname)}">${escapeHtml(lead.nickname)}</span>
            ${buildLeadBadgesHtml(lead, today)}
          </div>
          <span class="lead-c-score${lead.score >= 80 ? " hi" : ""}" title="${escapeHtml(scoreTitle)}">${lead.score}<small>分</small></span>
        </div>
        <div class="lead-c-quote" title="${escapeHtml(lead.comment)}">“${escapeHtml(lead.comment)}”</div>
        <div class="lead-c-meta" title="${escapeHtml(`${lead.reason || "判断为潜在客户"} · ${lead.videoTitle || ""}`)}">AI：${escapeHtml(lead.reason || "判断为潜在客户")}</div>
        <div class="lead-work-area">
          <div class="lead-live-slot" data-live-slot="${lead.id}">${buildLeadLiveSlotHtml(lead)}</div>
          ${buildLeadDraftBoxHtml(lead, false)}
        </div>
        <div class="lead-c-acts">
          <button type="button" class="lead-act-btn" data-lead-action="copy" data-id="${lead.id}" title="复制当前选中的话术">复制</button>
          ${lead.secUid || lead.profileUrl ? `<button type="button" class="lead-act-btn" data-lead-action="openProfile" data-id="${lead.id}">主页</button>` : ""}
          ${statusSel}
          <span class="lead-c-acts-right">${buildLeadSendBtnsHtml(lead)}</span>
        </div>
      </article>${divider}`;
    })
    .join("");
}

async function saveDraft(id, value, kind = "dm") {
  try {
    const body = kind === "reply" ? { replyDraft: value } : { draft: value };
    const { lead } = await api(`/api/leads/${id}`, { method: "PATCH", body });
    const local = state.leads.find((l) => l.id === id);
    if (local) {
      local.draft = lead.draft;
      local.replyDraft = lead.replyDraft;
    }
  } catch (error) {
    toast(error.message, "error");
  }
}

async function quickSendLead(id, action) {
  const lead = state.leads.find((l) => l.id === id);
  if (!lead) return;
  const act = lead.platform === "xhs" ? "reply" : action === "reply" ? "reply" : "dm";
  if (lead.platform !== "xhs") state.leadDraftTabs.set(id, act);

  // 先读取页面上当前输入框里最新修改的话术（防还没触发 change 事件）
  const activeTa = document.querySelector(`textarea[data-draft="${CSS.escape(id)}"][data-draft-kind="${act}"]`);
  const body = { action: act, dryRun: Boolean(state.settings?.dryRun) };
  if (activeTa) {
    const val = activeTa.value.trim();
    if (act === "reply") {
      body.replyDraft = val;
      lead.replyDraft = val;
    } else {
      body.draft = val;
      lead.draft = val;
    }
  }
  const effectiveText = act === "reply" ? String(lead.replyDraft || lead.draft || "").trim() : String(lead.draft || "").trim();
  if (!effectiveText) {
    toast(act === "reply" ? "请先填写评论话术再发送" : "请先填写私信话术再发送", "warn");
    renderLeads();
    return;
  }

  try {
    const { item } = await api(`/api/leads/${id}/confirm`, { method: "POST", body });
    if (lead.sendStatus && String(lead.sendStatus).startsWith("error")) lead.sendStatus = null;
    state.leadSendMap.set(id, { ...item });
    state.lastQueueState = {
      ...(state.lastQueueState || {}),
      queue: [...(state.lastQueueState?.queue || []).filter((q) => q.id !== item.id), item],
    };
    renderLeads();
    renderQueueBanner(state.lastQueueState);
    ensureLeadQueueLiveTimers();
    const kindCn = act === "reply" ? "回评论" : "发私信";
    toast(body.dryRun ? `已加入演练队列（${kindCn}，不会真发）` : `已加入${kindCn}队列，卡片上可实时看进度`);
    followQueue(item.id);
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  }
}

async function cancelLeadSend(queueId, leadId) {
  const target = queueId || leadId;
  if (!target) return;
  try {
    const res = await api(`/api/queue/${encodeURIComponent(target)}/cancel`, { method: "POST" });
    if (res?.state) {
      syncLeadSendMapFromQueue(res.state);
      renderQueueBanner(res.state);
    }
    if (res?.cancelled || res?.immediate) {
      if (leadId) state.leadSendMap.delete(leadId);
      renderLeads();
      toast("已安全取消发送（未发出消息，不占额度）");
    } else {
      if (leadId && state.leadSendMap.has(leadId)) {
        const cur = state.leadSendMap.get(leadId);
        cur.cancelRequested = true;
        cur.phase = "正在安全取消（绝不发出消息）…";
      }
      patchLeadLiveDom();
      toast("已发送安全取消指令，将在下一步前停下");
    }
  } catch (error) {
    toast(error.message || "取消失败，可能刚刚已经发出", "warn");
    await loadLeads({ silent: true });
  }
}

async function clearLeadError(id) {
  try {
    const { lead } = await api(`/api/leads/${id}`, { method: "PATCH", body: { sendStatus: "" } });
    const local = state.leads.find((l) => l.id === id);
    if (local && lead) local.sendStatus = lead.sendStatus;
    renderLeads();
    toast("已清除该条报错记录");
  } catch (error) {
    toast(error.message, "error");
  }
}

function openSendModal(id, preferredAction = "") {
  const lead = state.leads.find((l) => l.id === id);
  if (!lead) return;
  state.currentLead = lead;
  $("#modalName").textContent = lead.nickname;
  $("#modalComment").textContent = `“${lead.comment}”`;
  $("#modalDelay").textContent = `${state.settings.delayMin}–${state.settings.delayMax}`;
  $("#modalDryRun").checked = Boolean(state.settings.dryRun);
  // 抖音：回复评论 / 私信（左评右私与卡片对齐）；小红书没有私信，只能回复评论
  const actions = lead.platform === "xhs" ? ["reply"] : ["reply", "dm"];
  state.sendAction = preferredAction && actions.includes(preferredAction) ? preferredAction : activeDraftTabFor(lead);
  $("#modalDraft").value = state.sendAction === "reply" ? lead.replyDraft || lead.draft || "" : lead.draft || "";
  $("#modalActions").innerHTML = actions
    .map((act) => `<button type="button" class="send-action-btn" data-send-action="${act}">${ACTION_LABEL[act]}</button>`)
    .join("") + (lead.platform === "xhs" ? '<span class="send-action-tip">小红书没有私信工具，只能回复</span>' : "");
  renderSendAction();
  $("#sendModal").classList.remove("hidden");
  $("#sendModal").classList.remove("closing");
  syncBodyModalLock();
}

function renderSendAction() {
  const act = state.sendAction || "dm";
  document.querySelectorAll("[data-send-action]").forEach((b) => b.classList.toggle("on", b.dataset.sendAction === act));
  // 和后端发送队列同样的兜底：没设或设成 0 时按 30–90 秒
  const dMin = Math.max(1, Number(state.settings.delayMin) || 30);
  const delay = `${dMin}–${Math.max(dMin, Number(state.settings.delayMax) || 90)}`;
  const isXhs = state.currentLead?.platform === "xhs";
  $("#modalDraftLabel").textContent = act === "dm" ? "私信内容（可以直接改）" : "回复内容（公开的，可以直接改）";
  $("#modalPlan").innerHTML =
    act === "dm"
      ? `<div><b>1</b> 关注对方</div><div><b>2</b> 等 <span id="modalDelay">${delay}</span> 秒（拟人化）</div><div><b>3</b> 发出私信</div>`
      : `<div><b>1</b> 打开来源${isXhs ? "笔记" : "视频"}</div><div><b>2</b> 等 <span id="modalDelay">${delay}</span> 秒（拟人化）</div><div><b>3</b> 在他的评论下回复</div>`;
  const dry = $("#modalDryRun").checked;
  $("#modalNote").textContent = dry
    ? "这次只演练：只生成计划，不会真的发，也不占额度。"
    : act === "dm"
      ? "点确认后会先关注对方，再等一会儿发出私信。用当前号发，满了自动换下一个号。"
      : "回复是公开的，评论区所有人都能看到：写成答疑口气，别像打广告。用当前号发，满了自动换下一个号。";
}

function closeSendModal() {
  dismissModal($("#sendModal"));
  state.currentLead = null;
}

function dismissModal(el) {
  if (!el || el.classList.contains("hidden")) return;
  if (prefersReducedMotion()) {
    el.classList.add("hidden");
    syncBodyModalLock();
    return;
  }
  el.classList.add("closing");
  setTimeout(() => {
    el.classList.remove("closing");
    el.classList.add("hidden");
    syncBodyModalLock();
  }, 180);
}

async function confirmSend() {
  const lead = state.currentLead;
  if (!lead) return;
  const draft = $("#modalDraft").value.trim();
  if (!draft) {
    toast("发送内容不能是空的", "error");
    return;
  }
  const dryRun = $("#modalDryRun").checked;
  const button = $("#modalSend");
  button.disabled = true;
  button.textContent = "排队…";
  const act = state.sendAction || "dm";
  try {
    const patchBody = act === "reply" ? { replyDraft: draft } : { draft };
    await api(`/api/leads/${lead.id}`, { method: "PATCH", body: patchBody });
    const { item } = await api(`/api/leads/${lead.id}/confirm`, {
      method: "POST",
      body: { dryRun, action: act },
    });
    closeSendModal();
    state.leadSendMap.set(lead.id, { ...item });
    renderLeads();
    ensureLeadQueueLiveTimers();
    toast(dryRun ? "已放进演练队列" : "已放进发送队列，卡片上可实时看进度");
    await followQueue(item.id);
    await loadState();
    await loadLeads({ silent: true });
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    button.disabled = false;
    button.textContent = "确认";
  }
}

async function followQueue(itemId) {
  for (let i = 0; i < 240; i++) {
    const qState = await api("/api/queue");
    syncLeadSendMapFromQueue(qState);
    renderQueueBanner(qState);
    patchLeadLiveDom();
    const { queue, recent, waiting, authAlert } = qState;
    const item = [...(queue || []), ...(waiting || []), ...(recent || [])].find((row) => row.id === itemId);
    if (!item) {
      toast("队列里找不到这一条了", "error");
      return;
    }
    if (item.status === "waiting") {
      if (authAlert) handleSendAuthAlert(authAlert, { force: true });
      else toast(item.phase || "今日额度已满，等待明天或扫码新号", "warn");
      return;
    }
    if (item.status === "cancelled") {
      if (item.leadId) state.leadSendMap.delete(item.leadId);
      renderLeads();
      toast("已安全取消发送，未发出消息");
      return;
    }
    if (item.status === "done") {
      toast(item.phase || (item.dryRun ? "演练完成，没有真的发" : item.action === "reply" ? "评论回复已发出" : "私信已发出"));
      return;
    }
    if (item.status === "error") {
      if (authAlert && authAlert.kind === "expired") {
        handleSendAuthAlert(authAlert, { force: true });
        return;
      }
      toast(item.error || "发送失败", "error");
      await loadLeads({ silent: true });
      if (item.code === "NEED_CHAT") {
        const targetId = item.leadId || state.leads.find((l) => l.nickname === item.nickname)?.id;
        if (targetId) {
          try {
            await api(`/api/leads/${targetId}/open-profile`, { method: "POST" });
            toast("主页窗口已显示：点头像旁的「私信/发消息」，只点开窗口不用发内容，再回来重试");
          } catch (error) {
            toast(error.message, "error");
          }
        }
      }
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1400));
  }
  toast("还在队列里，等它跑完再看");
}

async function onLeadAction(action, id, button = null) {
  const lead = state.leads.find((l) => l.id === id);
  if (!lead) return;
  if (action === "draftTab") {
    const nextTab = button?.dataset?.tab === "reply" ? "reply" : "dm";
    state.leadDraftTabs.set(id, lead.platform === "xhs" ? "reply" : nextTab);
    renderLeads();
    return;
  }
  if (action === "toggleEdit") {
    state.leadExpandedRowId = state.leadExpandedRowId === id ? null : id;
    renderLeads();
    return;
  }
  if (action === "clearError") {
    await clearLeadError(id);
    return;
  }
  if (action === "cancelSend") {
    await cancelLeadSend(button?.dataset?.queueId || "", id);
    return;
  }
  if (action === "retry") {
    const kind = button?.dataset?.sendKind === "reply" ? "reply" : "dm";
    await quickSendLead(id, kind);
    return;
  }
  if (action === "sendReply") {
    await quickSendLead(id, "reply");
    return;
  }
  if (action === "sendDm") {
    await quickSendLead(id, "dm");
    return;
  }
  if (action === "copy") {
    const tab = activeDraftTabFor(lead);
    const txt = tab === "reply" ? lead.replyDraft || lead.draft || "" : lead.draft || "";
    try {
      await navigator.clipboard.writeText(txt);
      toast(tab === "reply" ? "评论话术已复制" : "私信话术已复制");
    } catch {
      toast("浏览器限制了自动复制，请直接在草稿框里 Ctrl+C", "warn");
    }
    return;
  }
  if (action === "ignore") {
    const status = lead.status === "ignored" ? "new" : "ignored";
    await api(`/api/leads/${id}`, { method: "PATCH", body: { status } });
    await loadState();
    await loadLeads();
    return;
  }
  if (action === "openProfile") {
    try {
      const res = await api(`/api/leads/${id}/open-profile`, { method: "POST" });
      if (res?.externalUrl) {
        const safeUrl = safeHttpUrl(res.externalUrl);
        if (safeUrl) window.open(safeUrl, "_blank", "noopener");
        toast("已在新标签页打开对方主页");
      } else {
        toast("已在抖音窗口打开对方主页，可先点一次「私信」建立会话");
      }
    } catch (error) {
      const safeUrl = safeHttpUrl(lead.profileUrl);
      if (safeUrl) window.open(safeUrl, "_blank", "noopener");
      else toast(error.message, "error");
    }
    return;
  }
  if (action === "send") openSendModal(id);
}

/* ---------------- viral ---------------- */

function fillViralBatches() {
  const select = $("#viralBatch");
  const statB = $("#viralStatBatches");
  if (statB) animateNumber(statB, state.batches.length || 0);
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
          (item) => `<div class="template-card"><h4>${escapeHtml(item.name)}</h4><p>${escapeHtml(item.structure)}</p><pre>${escapeHtml(item.example)}</pre><div class="works-actions" style="margin-top:8px"><button class="mini-btn" data-rewrite-name="${escapeHtml(item.name)}" data-rewrite-structure="${escapeHtml(item.structure)}">按此模板原创仿写</button></div></div>`,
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
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    button.disabled = false;
    button.textContent = "拆这一批";
  }
}

async function runOriginalRewrite({ templateName = "痛点避坑结构", structure = "" } = {}) {
  const btn = $("#quickRewriteBtn");
  if (btn) btn.disabled = true;
  toast("正在按你的业务生成原创仿写稿…");
  try {
    const res = await api("/api/viral/rewrite", {
      method: "POST",
      body: {
        templateName,
        structure,
        targetPlatform: $("#rewritePlatform")?.value || "douyin",
      },
    });
    if (res.fallback) {
      toast(`AI 没连上，这篇是规则模板稿，不是 AI 写的，发之前请改一改。原因：${res.fallbackReason}`, "warn");
    } else {
      toast(`原创仿写已保存到本地内容库（${res.provider}）`);
    }
    await loadContentDrafts();
  } catch (error) {
    if (error.status === 429 && error.data?.authAlert) {
      closeSendModal();
      handleSendAuthAlert(error.data.authAlert, { force: true });
    } else {
      toast(error.message, "error");
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function loadContentDrafts() {
  const box = $("#contentDraftList");
  if (!box) return;
  try {
    const { drafts } = await api("/api/content-drafts");
    const statD = $("#viralStatDrafts");
    if (statD) animateNumber(statD, (drafts || []).length);
    if (!drafts.length) {
      box.innerHTML = `<div class="empty" style="padding:24px"><p style="margin:0;color:var(--ink-3)">还没有保存的原创仿写稿。点上方「直接按业务生成原创仿写」或任意拆解模板即可生成。</p></div>`;
      return;
    }
    box.innerHTML = drafts
      .map(
        (d) => `
        <article class="panel" style="margin-bottom:14px">
          <div class="toolbar" style="margin-bottom:8px">
            <div class="works-actions">
              ${platformBadge(d.targetPlatform)}
              <strong>${escapeHtml(d.templateName || "原创仿写")}</strong>
              <span class="work-kw-sub" style="margin:0">${fmtDate(d.createdAt)} · ${escapeHtml(d.aiProvider || "AI")}</span>
              ${d.aiProvider === "rules" ? `<span class="draft-tpl-tag" title="AI 没连上时用规则模板生成，不是 AI 写的">模板稿</span>` : ""}
            </div>
            <div class="works-actions">
              <button class="mini-btn" data-draft-copy="${escapeHtml(d.id)}">复制全文</button>
              <button class="mini-btn" data-draft-del="${escapeHtml(d.id)}">删除</button>
            </div>
          </div>
          <div style="margin-bottom:8px;font-size:13px">
            <b>3 个备选标题：</b>
            ${(d.titles || []).map((t, i) => `<div>${i + 1}. ${escapeHtml(t)}</div>`).join("")}
          </div>
          <pre data-draft-body="${escapeHtml(d.id)}" style="white-space:pre-wrap;margin:0;padding:12px;border-radius:10px;background:var(--cream);font-size:13px;line-height:1.6">${escapeHtml(d.body)}</pre>
        </article>`,
      )
      .join("");
  } catch (error) {
    toast(error.message, "error");
  }
}

/* ---------------- settings ---------------- */

function syncReasoningEffortSeg(val = state.settings?.reasoningEffort || "auto") {
  const seg = $("#reasoningEffortSeg");
  if (!seg) return;
  const cur = ["auto", "none", "low", "medium", "high"].includes(val) ? val : "auto";
  seg.dataset.value = cur;
  seg.querySelectorAll("button[data-effort]").forEach((b) => {
    const on = b.dataset.effort === cur;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
  });
}

function getReasoningEffort() {
  return $("#reasoningEffortSeg")?.dataset.value || state.settings?.reasoningEffort || "auto";
}

function bindReasoningEffortSeg() {
  const seg = $("#reasoningEffortSeg");
  if (!seg || seg.dataset.bound) return;
  seg.dataset.bound = "1";
  seg.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-effort]");
    if (!btn) return;
    const next = btn.dataset.effort;
    if (next === getReasoningEffort()) return;
    syncReasoningEffortSeg(next);
    if (state.settings) state.settings.reasoningEffort = next;
    saveSettings({ silent: true });
    window.onSettingsChanged?.();
  });
}
window.syncReasoningEffortSeg = syncReasoningEffortSeg;

function fillSettings() {
  const s = state.settings;
  if (!s) return;
  $("#setIndustry").value = s.industry || "";
  fillBusiness(s);
  $("#setAiMode").value = s.aiMode || "auto";
  syncAiFallbackSeg();
  $("#setApiBase").value = s.apiBase || "";
  $("#setApiModel").value = s.apiModel || "";
  $("#setApiKey").value = s.apiKey || "";
  syncReasoningEffortSeg(s.reasoningEffort || "auto");
  fillScoreModels(s);
  renderScoreModels();
  // 存的是 0 或空：框里留空显示建议值，实际按建议值执行
  $("#setDailyLimit").value = Number(s.dailyLimit) > 0 ? s.dailyLimit : "";
  $("#setDelayMin").value = Number(s.delayMin) > 0 ? s.delayMin : "";
  $("#setDelayMax").value = Number(s.delayMax) > 0 ? s.delayMax : "";
  renderSendRuleNow();
  $("#setDryRun").checked = Boolean(s.dryRun);
  if ($("#setWebhookType")) $("#setWebhookType").value = s.webhookType || "auto";
  if ($("#setWebhookUrl")) $("#setWebhookUrl").value = s.webhookUrl || "";
  if ($("#setFeishuAppId")) $("#setFeishuAppId").value = s.feishuAppId || "";
  if ($("#setFeishuAppSecret")) $("#setFeishuAppSecret").value = s.feishuAppSecret || "";
  if ($("#setFeishuAppToken")) $("#setFeishuAppToken").value = s.feishuBitableAppToken || "";
  if ($("#setFeishuTableId")) $("#setFeishuTableId").value = s.feishuBitableTableId || "";
  if ($("#setXhsMcpUrl")) $("#setXhsMcpUrl").value = s.xhsMcpUrl || "http://127.0.0.1:18060/mcp";
  if ($("#setXhsMcpExe")) $("#setXhsMcpExe").value = s.xhsMcpExe || "";
  if ($("#setTikhubApiKey")) $("#setTikhubApiKey").value = s.tikhubApiKey || "";
  if ($("#setTikhubApiBase")) $("#setTikhubApiBase").value = s.tikhubApiBase || "https://api.tikhub.io";
  if ($("#setTikhubConcurrency")) $("#setTikhubConcurrency").value = s.tikhubConcurrency ?? 5;
  window.syncNumSteppers?.();
  const defSrc = defaultSources();
  for (const [id, v] of [["#setSrcDouyin", defSrc.douyin], ["#setSrcXhs", defSrc.xhs]]) {
    if (!$(id)) continue;
    $(id).value = v;
    $(id).dataset.last = v;
    syncSelectLabel($(id));
  }
  // 用 .value 赋值不会触发 MutationObserver，需要手动同步自定义下拉的显示文字
  ["#setWebhookType"].forEach((sel) => {
    if ($(sel)) syncSelectLabel($(sel));
  });
  renderDyIndicator();
  renderMagpieUi();
  window.renderSearchProfiles?.();
}

function renderDyIndicator() {
  const dy = state.dy || {};
  const ok = dy.ok && dy.authenticated;
  const node = $("#dyIndicator");
  if (!node) return;
  node.className = `dy-indicator ${dy.ok ? (ok ? "ok" : "bad") : ""}`;
  let failText = "dy 不可用";
  const raw = dy.error || "";
  if (raw) {
    if (/browser_not_running|not running|浏览器/i.test(raw)) failText = "本地浏览器未启动";
    else if (/login|登录|未登录/i.test(raw)) failText = "抖音未登录";
    else if (/verify|验证码|verify/i.test(raw)) failText = "需要过验证码";
    else if (raw.length <= 24) failText = raw;
  }
  node.querySelector("span").textContent = ok
    ? "已登录"
    : dy.ok
      ? dy.verificationRequired
        ? "需要先过验证码"
        : "未登录"
      : failText;
}

let autoSaveHintTimer = null;
function setAutoSaveHint(text, cls = "") {
  const pill = $("#settingsAutoSaveHint");
  if (!pill) return;
  pill.textContent = text;
  pill.className = `settings-save-pill ${cls}`.trim();
  clearTimeout(autoSaveHintTimer);
  if (cls === "saved") {
    autoSaveHintTimer = setTimeout(() => {
      pill.textContent = "修改后自动保存";
      pill.className = "settings-save-pill";
    }, 2400);
  }
}

/* 发送规则：建议值、允许范围；和后端 /api/settings 的校验一致 */
const SEND_RULES = {
  dailyLimit: { id: "#setDailyLimit", def: 20, min: 1, max: 50, name: "每天最多" },
  delayMin: { id: "#setDelayMin", def: 30, min: 20, max: 300, name: "最短等待" },
  delayMax: { id: "#setDelayMax", def: 90, min: 20, max: 600, name: "最长等待" },
};

/** 读三个框：空着 = 恢复建议值；填错的项不保存，返回原因 */
function readSendRules() {
  const out = {};
  const errors = [];
  for (const [key, r] of Object.entries(SEND_RULES)) {
    const raw = String($(r.id)?.value || "").trim();
    if (!raw) {
      out[key] = 0; // 后端将 0 恢复为默认建议值
      continue;
    }
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < r.min || n > r.max) {
      errors.push(`${r.name}要填 ${r.min}–${r.max}`);
      continue;
    }
    out[key] = n;
  }
  const effMin = out.delayMin === 0 ? SEND_RULES.delayMin.def : out.delayMin ?? (Number(state.settings?.delayMin) || SEND_RULES.delayMin.def);
  const effMax = out.delayMax === 0 ? SEND_RULES.delayMax.def : out.delayMax ?? (Number(state.settings?.delayMax) || SEND_RULES.delayMax.def);
  if (effMax < effMin) {
    errors.push("最长等待要比最短等待大");
    delete out.delayMin;
    delete out.delayMax;
  }
  return { values: out, errors };
}

function renderSendRuleNow() {
  const el = $("#sendRuleNow");
  if (!el) return;
  const { values, errors } = readSendRules();
  const s = state.settings || {};
  const pick = (key) => {
    if (values[key] === 0) return SEND_RULES[key].def;
    return values[key] ?? (Number(s[key]) > 0 ? Number(s[key]) : SEND_RULES[key].def);
  };
  const limit = pick("dailyLimit");
  const dMin = pick("delayMin");
  const dMax = Math.max(dMin, pick("delayMax"));
  el.classList.toggle("warn", errors.length > 0);
  el.textContent = errors.length
    ? `填的不对：${errors.join("；")}。没改对之前，这一项先不保存。`
    : `现在实际执行：每个号每天私信、回复评论各 ${limit} 条，每发一条随机等 ${dMin}–${dMax} 秒。`;
}

async function saveSettings({ silent = false, extraBody = null } = {}) {
  const sendRules = readSendRules();
  renderSendRuleNow();
  try {
    setAutoSaveHint("保存中…", "saving");
    const { settings, providers } = await api("/api/settings", {
      method: "POST",
      body: {
        industry: $("#setIndustry").value,
        ...businessForSave(),
        aiMode: $("#setAiMode").value,
        apiBase: $("#setApiBase").value,
        apiModel: $("#setApiModel").value,
        reasoningEffort: getReasoningEffort(),
        ...($("#setApiKey") ? { apiKey: $("#setApiKey").value } : {}),
        scoreModels: scoreModelsForSave(),
        ...sendRules.values,
        dryRun: $("#setDryRun").checked,
        webhookType: $("#setWebhookType")?.value || "auto",
        webhookUrl: $("#setWebhookUrl")?.value || "",
        feishuAppId: $("#setFeishuAppId")?.value || "",
        ...($("#setFeishuAppSecret") ? { feishuAppSecret: $("#setFeishuAppSecret").value } : {}),
        feishuBitableAppToken: $("#setFeishuAppToken")?.value || "",
        feishuBitableTableId: $("#setFeishuTableId")?.value || "",
        ...($("#setXhsMcpUrl") ? { xhsMcpUrl: $("#setXhsMcpUrl").value || "" } : {}),
        xhsMcpExe: $("#setXhsMcpExe")?.value || "",
        ...($("#setTikhubApiKey") ? { tikhubApiKey: $("#setTikhubApiKey").value } : {}),
        tikhubApiBase: $("#setTikhubApiBase")?.value || "https://api.tikhub.io",
        tikhubConcurrency: Number($("#setTikhubConcurrency")?.value) || 5,
        ...($("#setSrcDouyin") ? { searchSources: { douyin: $("#setSrcDouyin").value, xhs: $("#setSrcXhs").value } } : {}),
        ...(extraBody && typeof extraBody === "object" ? extraBody : {}),
      },
    });
    state.settings = settings;
    window.onSettingsChanged?.();
    renderSendRuleNow();
    applyDefaultSearchAdapter();
    state.providers = providers;
    updateStatusBar();
    refreshXhsStatus();
    setAutoSaveHint("已自动保存", "saved");
    if (!silent) toast("已自动保存");
    return true;
  } catch (error) {
    setAutoSaveHint("保存失败", "");
    toast(error.message, "error");
    return false;
  }
}

/* ---------------- 发信账号：多账号扫码登记（抖音 / 小红书） ---------------- */

const ACCT_PLATFORMS = {
  douyin: { name: "抖音", app: "打开抖音 App，点左上角「扫一扫」", interval: 3000 },
  xhs: { name: "小红书", app: "打开小红书 App，点「扫一扫」", interval: 4000 },
};
const ACTION_LABEL = { dm: "私信", reply: "回复评论" };
const acctQr = { run: null, resumeAfterLogin: false };

/* ---------------- 发送掉登录 / 满额弹窗提醒（方案 A：确认弹窗 -> 拉起现有扫码窗 -> 扫完自动续发） ---------------- */
const sendAuthUi = { current: null, seenId: "" };

function clearSendAuthWarnBar() {
  const bar = $("#sendAuthWarnBar");
  if (bar) bar.classList.add("hidden");
  sendAuthUi.current = null;
}

function ensureSendAuthWarnBar() {
  let bar = $("#sendAuthWarnBar");
  if (bar) return bar;
  bar = document.createElement("div");
  bar.id = "sendAuthWarnBar";
  bar.className = "send-auth-bar hidden";
  bar.innerHTML = `<span id="sendAuthWarnText"></span><button type="button" id="sendAuthWarnBtn">立即扫码</button><button type="button" class="send-auth-bar-x" id="sendAuthWarnClose" aria-label="关闭提醒">×</button>`;
  bar.addEventListener("click", (e) => {
    if (e.target.closest("#sendAuthWarnClose")) {
      bar.classList.add("hidden");
      return;
    }
    if (e.target.closest("#sendAuthWarnBtn") && sendAuthUi.current) {
      startScanFromAuthAlert(sendAuthUi.current);
    }
  });
  const topbar = $(".topbar");
  if (topbar && topbar.parentNode) topbar.after(bar);
  else document.body.appendChild(bar);
  return bar;
}

function showSendAuthWarnBar(alert) {
  const bar = ensureSendAuthWarnBar();
  const pName = ACCT_PLATFORMS[alert.platform]?.name || alert.platform;
  const actName = ACTION_LABEL[alert.action] || "发送";
  const canScan = alert.kind === "expired" || (alert.nextSlot || 0) > 0;
  const pendingTxt = alert.pending > 0 ? `，${alert.pending} 条任务已暂停` : "";
  $("#sendAuthWarnText").textContent =
    alert.kind === "expired"
      ? `${alert.accountName || `${pName}第 ${alert.slot || 1} 个号`}掉登录${pendingTxt}`
      : `${pName}今日${actName}额度已满（${alert.limit || 20}/${alert.limit || 20}）${pendingTxt}`;
  const btn = $("#sendAuthWarnBtn");
  btn.classList.toggle("hidden", !canScan);
  btn.textContent = alert.kind === "expired" ? "立即扫码" : `去扫第 ${alert.nextSlot} 个号`;
  bar.classList.remove("hidden");
}

function ensureSendAuthModal() {
  let modal = $("#sendAuthModal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "sendAuthModal";
  modal.className = "ai-confirm-backdrop hidden";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "sendAuthTitle");
  modal.innerHTML = `
    <div class="ai-confirm-card send-auth-card">
      <div class="send-auth-ico" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>
        </svg>
      </div>
      <h3 id="sendAuthTitle">账号需要重新登录</h3>
      <p id="sendAuthDesc"></p>
      <div class="send-auth-info" id="sendAuthInfo"></div>
      <div class="ai-confirm-acts">
        <button type="button" class="ai-confirm-cancel" data-auth-act="cancel">暂不处理</button>
        <button type="button" class="send-auth-ok" data-auth-act="ok">去扫码登录</button>
      </div>
    </div>`;
  modal.addEventListener("click", (e) => {
    if (e.target === modal || e.target.closest('[data-auth-act="cancel"]')) {
      closeSendAuthModal(true);
      return;
    }
    if (e.target.closest('[data-auth-act="ok"]') && sendAuthUi.current) {
      const a = sendAuthUi.current;
      closeSendAuthModal(false);
      startScanFromAuthAlert(a);
    }
  });
  document.body.appendChild(modal);
  return modal;
}

function closeSendAuthModal(showBar = false) {
  const modal = $("#sendAuthModal");
  if (modal) modal.classList.add("hidden");
  if (showBar && sendAuthUi.current) showSendAuthWarnBar(sendAuthUi.current);
}

async function startScanFromAuthAlert(alert) {
  const platform = alert.platform === "xhs" ? "xhs" : "douyin";
  const slot = alert.kind === "expired" ? Number(alert.slot) || 1 : Number(alert.nextSlot) || 0;
  if (!slot) {
    toast("10 个账号位置都已用满，明天 0 点自动恢复额度", "warn");
    return;
  }
  try {
    const curSlots = Number(state.accounts?.platforms?.[platform]?.slots || state.settings?.accountSlots?.[platform] || 1);
    if (slot > curSlots) {
      await api("/api/accounts/slots", { method: "POST", body: { platform, count: slot } });
      await loadAccounts().catch(() => {});
    }
  } catch {
    /* 槽位扩展失败不阻塞尝试打开扫码 */
  }
  acctQr.resumeAfterLogin = true;
  openAcctQr(platform, slot, false);
}

function handleSendAuthAlert(alert, { force = false } = {}) {
  if (!alert || !alert.kind) return;
  sendAuthUi.current = alert;
  // 1 号主号掉登录时，顶栏对应平台色点立即切红，不等 30 秒轮询
  if (alert.kind === "expired" && Number(alert.slot || 1) === 1) {
    if (alert.platform === "douyin") {
      state.dy = { ...(state.dy || {}), ok: true, authenticated: false, loginRequired: true };
      updateStatusBar();
    } else if (alert.platform === "xhs") {
      updateTopbarXhs({ ok: true, authenticated: false });
    }
  }
  // 扫码弹窗已开着就不叠加弹窗；同一事件非强制不重复弹
  if (!$("#acctQrModal").classList.contains("hidden")) return;
  if (!force && alert.id && sendAuthUi.seenId === alert.id) {
    showSendAuthWarnBar(alert);
    return;
  }
  if (alert.id) sendAuthUi.seenId = alert.id;

  const modal = ensureSendAuthModal();
  const pName = ACCT_PLATFORMS[alert.platform]?.name || alert.platform;
  const actName = ACTION_LABEL[alert.action] || "发送";
  const okBtn = modal.querySelector('[data-auth-act="ok"]');
  const cancelBtn = modal.querySelector('[data-auth-act="cancel"]');
  const pending = Number(alert.pending) || 0;

  if (alert.kind === "expired") {
    const name = alert.accountName || `${pName}第 ${alert.slot || 1} 个号`;
    $("#sendAuthTitle").textContent = `${name}掉登录了`;
    $("#sendAuthDesc").textContent = "发送队列已自动暂停，避免漏发或报错。要不要现在去扫码重新登录？";
    $("#sendAuthInfo").innerHTML = `
      <div><span>掉线账号</span><b>${escapeHtml(name)}</b></div>
      <div><span>队列状态</span><b>${pending > 0 ? `已暂停 ${pending} 条待发` : "已安全暂停"}</b></div>
      <div><span>扫完之后</span><b>自动关窗、顶栏变绿并恢复续发</b></div>`;
    cancelBtn.textContent = "暂不处理";
    okBtn.textContent = "去扫码登录";
    okBtn.classList.remove("hidden");
  } else {
    const limit = Number(alert.limit) || 20;
    const nextSlot = Number(alert.nextSlot) || 0;
    const isNoAcct = alert.reasonCode === "NO_ACCOUNT";
    $("#sendAuthTitle").textContent = isNoAcct ? `${pName}还没登记发信号` : `${pName}今日${actName}额度已满（${limit}/${limit}）`;
    $("#sendAuthDesc").textContent =
      nextSlot > 0
        ? isNoAcct
          ? `发信前需要先扫码登记一个${pName}账号，要不要现在去扫码？`
          : `已登录的${pName}号今天都发满了（每号限 ${limit} 条）。要不要扫码登记第 ${nextSlot} 个号接着发？`
        : `${pName}最多 10 个位置今天都已发满，明天 0 点自动恢复额度。`;
    $("#sendAuthInfo").innerHTML = `
      <div><span>单号今日上限</span><b>${limit} 条 / 天（${fmtDelayRange()}随机间隔）</b></div>
      <div><span>待发任务</span><b>${pending > 0 ? `${pending} 条等待中` : "本次发送待执行"}</b></div>
      <div><span>${nextSlot > 0 ? "扫完之后" : "恢复时间"}</span><b>${nextSlot > 0 ? `自动切第 ${nextSlot} 个号继续发` : "明天 0 点自动恢复"}</b></div>`;
    cancelBtn.textContent = nextSlot > 0 ? "等明天 0 点" : "知道了";
    if (nextSlot > 0) {
      okBtn.textContent = isNoAcct ? "去扫码登记" : `去扫第 ${nextSlot} 个号`;
      okBtn.classList.remove("hidden");
    } else {
      okBtn.classList.add("hidden");
    }
  }
  modal.classList.remove("hidden");
}

function acctName(a) {
  return a.alias || a.nickname || (a.uid ? `ID …${a.uid.slice(-4)}` : `第 ${a.slot} 个号`);
}

async function loadAccounts() {
  state.accounts = await api("/api/accounts");
  return state.accounts;
}

function qrPanelVisible() {
  const modal = $("#settingsModal");
  const panel = document.querySelector('.settings-panel[data-panel="platform"]');
  return Boolean(modal && !modal.classList.contains("hidden") && panel && panel.classList.contains("active"));
}

const acctEmptyOpen = new Set(); // 哪个平台展开了空位列表，重渲染后保持

const ICON_MORE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="18.5" cy="12" r="1.5"/></svg>';
const ICON_CHEV = '<svg class="acct-chev" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.2 2.4L7.8 6L4.2 9.6"/></svg>';

function acctEmptyRow(p, slot) {
  return `<div class="acct-row is-empty">
      <span class="acct-no is-empty">${slot}</span>
      <div class="acct-row-main"><div class="acct-row-name">空位</div><small>${slot === 1 ? "原来扫过的号点一下就能登记" : "还没登记"}</small></div>
      <button class="ghost-btn small" data-acct="scan" data-p="${p}" data-slot="${slot}">扫码登记</button>
    </div>`;
}

function acctSlotHtml(p, a, slot) {
  if (!a) return acctEmptyRow(p, slot);
  const expired = a.loginStatus !== "ok";
  const tag = expired
    ? '<span class="badge warn dot">登录过期</span>'
    : a.limitedToday
      ? '<span class="badge warn dot">今天被限流</span>'
      : '<span class="badge good dot">登录有效</span>';
  return `<div class="acct-row" data-id="${a.id}">
    <span class="acct-no">${slot}</span>
    <div class="acct-row-main">
      <div class="acct-row-name" data-acct-name="${a.id}">${escapeHtml(acctName(a))}</div>
      <small>${ACCT_PLATFORMS[p].name}${a.uid ? ` ID …${escapeHtml(a.uid.slice(-6))}` : ""}${slot === 1 ? " · 也用来搜作品" : ""}</small>
    </div>
    ${tag}
    ${expired ? `<button class="ghost-btn small" data-acct="scan" data-p="${p}" data-slot="${slot}">重新扫码</button>` : ""}
    <div class="acct-more">
      <button class="icon-btn" data-acct-menu="${a.id}" title="更多操作" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false">${ICON_MORE}</button>
      <div class="acct-menu" role="menu">
        <button role="menuitem" data-acct="alias" data-id="${a.id}">改备注</button>
        <button role="menuitem" data-acct="check" data-id="${a.id}">查登录</button>
        <button role="menuitem" class="danger" data-acct="remove" data-id="${a.id}">解除</button>
      </div>
    </div>
  </div>`;
}

function renderAccountMgr() {
  const box = $("#accountMgr");
  if (!box || !state.accounts) return;
  const { limit, platforms } = state.accounts;
  box.innerHTML = Object.entries(ACCT_PLATFORMS)
    .map(([p, cfg]) => {
      const info = platforms[p];
      const bySlot = new Map(info.accounts.map((a) => [a.slot, a]));
      const ok = info.accounts.filter((a) => a.loginStatus === "ok").length;
      const slots = Array.from({ length: info.slots }, (_, i) => i + 1);
      const missing = slots.some((n) => !bySlot.get(n) || bySlot.get(n).loginStatus !== "ok");
      const quota = info.actions.map((act) => `${ACTION_LABEL[act]} ${ok * limit} 条`).join("、");
      const filled = slots.filter((n) => bySlot.get(n)).map((n) => acctSlotHtml(p, bySlot.get(n), n)).join("");
      const empties = slots.filter((n) => !bySlot.get(n));
      let emptyHtml = "";
      if (empties.length === 1) emptyHtml = acctEmptyRow(p, empties[0]);
      else if (empties.length > 1) {
        const open = acctEmptyOpen.has(p);
        emptyHtml = `<button class="acct-row more" type="button" data-acct-empty="${p}" aria-expanded="${open}">
            <span class="acct-no is-empty">+</span>
            <div class="acct-row-main"><div class="acct-row-name">还有 ${empties.length} 个空位</div><small>点开逐个扫码，或用上面的「一键依次扫码」</small></div>
            ${ICON_CHEV}
          </button>
          <div class="acc-rows${open ? " open" : ""}"><div>${empties.map((n) => acctEmptyRow(p, n)).join("")}</div></div>`;
      }
      return `<section class="acct-plat">
        <div class="acct-plat-head">
          <div class="acct-plat-meta"><h3>${cfg.name}</h3><span class="acct-sub" title="已登录 ${ok}/${info.slots} 个 · 每个号每天${info.actions.map((x) => ACTION_LABEL[x]).join("、")}${info.actions.length > 1 ? "各" : ""} ${limit} 条，今天最多能${quota}">已登 ${ok}/${info.slots} · 今日${info.actions.length > 1 ? "私信/回评各" : "回评"} ${ok * limit || limit} 条</span></div>
          <div class="acct-ctrl">
            <div class="stepper" role="group" aria-label="${cfg.name}准备登记几个号">
              <button type="button" data-acct="step" data-p="${p}" data-delta="-1" aria-label="少登记一个" ${info.slots <= 1 ? "disabled" : ""}>−</button>
              <span>${info.slots} 个</span>
              <button type="button" data-acct="step" data-p="${p}" data-delta="1" aria-label="多登记一个" ${info.slots >= 10 ? "disabled" : ""}>+</button>
            </div>
            <button class="primary-btn small" data-acct="scanAll" data-p="${p}" ${missing ? "" : "disabled"}>${missing ? "一键依次扫码" : "都登好了"}</button>
          </div>
        </div>
        <div class="acct-list">${filled}${emptyHtml}</div>
      </section>`;
    })
    .join("");
}

function nextMissingSlot(p, after = 0) {
  const info = state.accounts?.platforms?.[p];
  if (!info) return 0;
  for (let n = after + 1; n <= info.slots; n++) {
    const a = info.accounts.find((x) => x.slot === n);
    if (!a || a.loginStatus !== "ok") return n;
  }
  return 0;
}

function renderAcctQrModal(view) {
  const run = acctQr.run;
  if (!run) return;
  const cfg = ACCT_PLATFORMS[run.p];
  const info = state.accounts?.platforms?.[run.p];
  $("#acctQrTitle").textContent = `${cfg.name} · 登记第 ${run.slot} 个号`;
  $("#acctQrSteps").innerHTML = info
    ? Array.from({ length: info.slots }, (_, i) => {
        const n = i + 1;
        const a = info.accounts.find((x) => x.slot === n);
        const cls = n === run.slot ? "now" : a && a.loginStatus === "ok" ? "done" : "";
        return `<i class="${cls}">${n}</i>`;
      }).join("")
    : "";
  const others = (info?.accounts || []).filter((a) => a.loginStatus === "ok" && a.slot !== run.slot).map(acctName);
  $("#acctQrText").textContent =
    `用${run.slot === 1 ? "" : "另一个"}${cfg.name}号${cfg.app}，扫下面的码。` +
    (others.length ? `已经登好的（${others.join("、")}）不会被顶掉。` : "") +
    (run.chain ? "扫完自动出下一个。" : "");
  const img = $("#acctQrImg");
  const wait = $("#acctQrWait");
  const blocked = view.kind === "blocked" || view.kind === "browser";
  $("#acctQrBlock").classList.toggle("hidden", view.kind !== "blocked");
  $("#acctQrText").classList.toggle("hidden", blocked);
  img.closest(".acct-qr-box").classList.toggle("hidden", view.kind === "blocked");
  $("#acctQrRefresh").classList.toggle("hidden", blocked);
  img.classList.toggle("hidden", view.kind !== "qr");
  wait.classList.toggle("hidden", view.kind === "qr");
  if (view.kind === "qr" && img.getAttribute("src") !== view.qr) img.src = view.qr;
  if (view.text) wait.textContent = view.text;
  $("#acctQrVerify").classList.toggle("hidden", view.kind !== "verify");
  const labels = { ok: "登记好了", error: "出错了", verify: "要过验证", loading: "准备中", blocked: "被小红书拦了", browser: "在浏览器里操作" };
  const st = $("#acctQrState");
  st.dataset.state = view.kind;
  st.textContent = view.kind === "qr" ? (view.scanned ? "已扫码，请在手机上确认" : "等你扫码，二维码过期会自动换新") : labels[view.kind] || "准备中";
}

async function pollAcctQr({ refresh = false } = {}) {
  const run = acctQr.run;
  if (!run || run.stopped) return;
  const seq = (run.reqSeq = (run.reqSeq || 0) + 1);
  let view;
  let res = null;
  try {
    res = await api(`/api/login/qr/${run.p}?slot=${run.slot}${refresh ? "&refresh=1" : ""}`);
    if (!res.ok) view = { kind: "error", text: res.error || "取二维码失败" };
    else if (res.loggedIn) view = { kind: "ok", text: "登记好了" };
    else if (res.qr) view = { kind: "qr", qr: res.qr, scanned: res.scanned };
    else if (res.verify) view = { kind: "verify", text: "抖音要先过一下滑块验证，点「打开验证窗口」拖一下就好" };
    else if (res.blocked) view = { kind: "blocked" };
    else view = { kind: "loading", text: "正在取二维码…" };
  } catch (error) {
    view = { kind: "error", text: error.message };
  }
  if (run.stopped || acctQr.run !== run || seq !== run.reqSeq) return;
  renderAcctQrModal(view);
  if (view.kind === "ok") {
    const pName = ACCT_PLATFORMS[run.p].name;
    const shouldResume = acctQr.resumeAfterLogin || sendAuthUi.current?.platform === run.p;
    acctQr.resumeAfterLogin = false;
    await loadAccounts().catch(() => {});
    renderAccountMgr();
    if (run.slot === 1) {
      if (run.p === "douyin") {
        try {
          state.dy = await api("/api/dy/status");
          updateStatusBar();
        } catch {
          /* 顶栏下次刷新会更新 */
        }
      } else {
        await refreshXhsStatus();
      }
    }
    if (shouldResume) {
      clearSendAuthWarnBar();
      try {
        const qState = await api("/api/queue/resume", { method: "POST" });
        renderQueueBanner(qState);
        toast(`${pName}第 ${run.slot} 个号登录成功，已自动恢复发送队列`);
      } catch {
        toast(`${pName}第 ${run.slot} 个号登记好了`);
      }
      if (state.activeTab === "dm") loadDm().catch(() => {});
      loadLeads().catch(() => {});
      loadState().catch(() => {});
    } else {
      toast(`${pName}第 ${run.slot} 个号登记好了`);
    }
    const next = run.chain ? nextMissingSlot(run.p, run.slot) : 0;
    if (next) openAcctQr(run.p, next, true);
    else closeAcctQr();
    return;
  }
  // 被拦了：停下来等用户点「打开浏览器」，不再反复取码
  if (view.kind === "blocked") return;
  const delay = view.kind === "error" ? 10_000 : ACCT_PLATFORMS[run.p].interval;
  run.timer = setTimeout(() => pollAcctQr(), delay);
}

async function startXhsBrowser() {
  const run = acctQr.run;
  if (!run) return;
  const btn = $("#acctQrBlockOk");
  btn.disabled = true;
  try {
    const res = await api("/api/login/xhs-browser", { method: "POST", body: { slot: run.slot } });
    renderAcctQrModal({ kind: "browser", text: res.message || "浏览器已打开" });
    pollXhsBrowser();
  } catch (error) {
    renderAcctQrModal({ kind: "error", text: error.message });
  } finally {
    btn.disabled = false;
  }
}

async function pollXhsBrowser() {
  const run = acctQr.run;
  if (!run || run.stopped) return;
  let res;
  try {
    res = await api(`/api/login/xhs-browser?slot=${run.slot}`);
  } catch (error) {
    res = { state: "waiting", message: error.message };
  }
  if (run.stopped || acctQr.run !== run) return;
  if (res.state === "ok") {
    // 登录已存好：走一遍正常取码，接口会直接返回已登录并登记
    renderAcctQrModal({ kind: "loading", text: "登录成功，正在登记…" });
    pollAcctQr();
    return;
  }
  if (res.state === "error") {
    renderAcctQrModal({ kind: "blocked" });
    toast(res.message || "浏览器登录没成功", "error");
    return;
  }
  renderAcctQrModal({ kind: "browser", text: res.message || "等你在浏览器里操作" });
  run.timer = setTimeout(pollXhsBrowser, 3000);
}

function openAcctQr(p, slot, chain = false) {
  stopAcctQr();
  acctQr.run = { p, slot, chain, stopped: false, timer: null };
  const modal = $("#acctQrModal");
  modal.classList.remove("hidden", "closing");
  syncBodyModalLock();
  renderAcctQrModal({ kind: "loading", text: "正在取二维码…" });
  pollAcctQr();
}

function stopAcctQr() {
  const run = acctQr.run;
  if (!run) return;
  run.stopped = true;
  clearTimeout(run.timer);
}

function closeAcctQr() {
  stopAcctQr();
  acctQr.run = null;
  dismissModal($("#acctQrModal"));
}

// 打开「平台接入」页时刷新账号列表（不自动取码）
function showQrIdle() {
  loadAccounts()
    .then(renderAccountMgr)
    .catch((error) => {
      const box = $("#accountMgr");
      if (box) box.innerHTML = `<div class="panel-note">账号列表读取失败：${escapeHtml(error.message)}</div>`;
    });
}

function stopAllQr() {
  closeAcctQr();
}

function startAliasEdit(id) {
  const el = document.querySelector(`[data-acct-name="${CSS.escape(id)}"]`);
  if (!el || el.querySelector("input")) return;
  const a = state.accounts.platforms[id.split(":")[0]].accounts.find((x) => x.id === id);
  el.innerHTML = `<input class="acct-alias-input" maxlength="30" placeholder="比如：小王" value="${escapeHtml(a?.alias || "")}" />`;
  const input = el.querySelector("input");
  input.focus();
  let done = false;
  const save = async () => {
    if (done) return;
    done = true;
    try {
      await api(`/api/accounts/${encodeURIComponent(id)}`, { method: "PATCH", body: { alias: input.value } });
      await loadAccounts();
    } catch (error) {
      toast(error.message, "error");
    }
    renderAccountMgr();
  };
  input.addEventListener("blur", save);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
    if (e.key === "Escape") {
      done = true;
      renderAccountMgr();
    }
  });
}

/* ---------------- 双向智能体一键互联中心（方案 A） ---------------- */

async function loadAgentsOverview({ manual = false } = {}) {
  const mcpGrid = $("#mcpClientsGrid");
  const brainGrid = $("#localBrainsGrid");
  if (!mcpGrid && !brainGrid) return;
  try {
    const data = await api(manual ? "/api/agents/overview?force=1" : "/api/agents/overview");
    state.agentsOverview = data;
    renderAgentsOverview();
    if (manual) toast("已重新扫描本机智能体与可用大脑");
  } catch (error) {
    if (mcpGrid) mcpGrid.innerHTML = `<div class="panel-note" style="margin:0">读取本机智能体失败：${escapeHtml(error.message)}</div>`;
  }
}

function renderAgentsOverview() {
  const data = state.agentsOverview;
  if (!data) return;
  const promptBox = $("#unifiedMcpPromptBox");
  if (promptBox) promptBox.textContent = data.unifiedPrompt || "";

  const clients = Array.isArray(data.clients) ? data.clients : [];
  const installedCount = clients.filter((c) => c.installed).length;
  const cap = $("#mcpClientsCap");
  if (cap) {
    cap.textContent = `直接点「一键写 MCP」（本机已扫出 ${installedCount} 个 MCP 客户端，写入前自动备份原配置）`;
  }
  const mcpGrid = $("#mcpClientsGrid");
  if (mcpGrid) {
    mcpGrid.innerHTML = clients
      .map((c) => {
        const dotCls = c.connected ? "ok" : c.installed ? "ready" : "";
        const btnCls = c.connected ? "primary-btn is-active-brain" : "ghost-btn";
        const btnHtml = c.connected
          ? `${LEAD_CHECK_SVG}<span>已接入</span>`
          : c.installed
            ? "一键写 MCP"
            : "写入 MCP";
        const tag = c.connected ? '<span class="ag-tag">已接入</span>' : c.installed ? "" : '<span class="ag-tag mute">未装</span>';
        return `<div class="ag-card${c.connected ? " connected" : ""}" data-mcp-client="${escapeHtml(c.id)}">
          <span class="ag-ico ${escapeHtml(c.icoClass || "ag")}" aria-hidden="true">${escapeHtml(c.ico || "AI")}</span>
          <div class="ag-info">
            <div class="ag-name"><i class="ag-dot ${dotCls}"></i>${escapeHtml(c.name)}${tag}</div>
            <div class="ag-sub" title="${escapeHtml(c.configPath || "")}">${escapeHtml(c.shortSub || c.tip || "")}</div>
          </div>
          <button class="${btnCls} small ag-btn" type="button" data-auto-connect="${escapeHtml(c.id)}" aria-pressed="${Boolean(c.connected)}">${btnHtml}</button>
        </div>`;
      })
      .join("");
  }

  const brains = Array.isArray(data.brains) ? data.brains : [];
  // 本机检测到 Magpie 等兼容网关时，直接在「免密钥 AI」主卡区展示，免得老用户找不到
  const mainBrains = brains.filter((b) => b.group !== "advanced" || b.showInMain);
  const advBrains = brains.filter((b) => b.group === "advanced" && !b.showInMain);
  const shortModelLabel = (m) => {
    const raw = String(m || "").split("/").pop().replace(/-(max|latest|preview)$/i, "");
    return raw.replace(/[-_]+/g, " ");
  };

  const brainGrid = $("#localBrainsGrid");
  if (brainGrid) {
    brainGrid.innerHTML = mainBrains
      .map((b) => {
        const connected = Boolean(b.loggedIn || b.ready);
        const dotCls = connected ? "ok" : "";
        const tag = b.active
          ? '<span class="ag-tag">正在用</span>'
          : connected
            ? `<span class="ag-tag">${b.authSupported ? "已登录" : "已就绪"}</span>`
            : b.recommended
              ? '<span class="ag-tag rec">推荐</span>'
              : `<span class="ag-tag mute">${b.authSupported ? "未登录" : "未装"}</span>`;

        let btnHtml = "";
        if (b.id === "magpie") {
          btnHtml = b.ready
            ? `<button class="${b.active ? "primary-btn is-active-brain" : "ghost-btn"} small ag-btn" type="button" data-brain-use="magpie" aria-pressed="${Boolean(b.active)}">${b.active ? `${LEAD_CHECK_SVG}<span>已启用</span>` : "切到这家"}</button>`
            : `<button class="ghost-btn small ag-btn" type="button" data-brain-probe="magpie">检测网关</button>`;
        } else if (connected) {
          btnHtml = `<button class="${b.active ? "primary-btn is-active-brain" : "ghost-btn"} small ag-btn" type="button" data-brain-use="${escapeHtml(b.id)}" aria-pressed="${Boolean(b.active)}">${b.active ? `${LEAD_CHECK_SVG}<span>已启用</span>` : "切到这家"}</button>`;
        } else if (b.authSupported) {
          btnHtml = `<button class="ghost-btn small ag-btn" type="button" data-brain-login="${escapeHtml(b.id)}">${escapeHtml(b.loginMethod || "一键登录")}</button>`;
        } else {
          btnHtml = `<button class="ghost-btn small ag-btn" type="button" data-brain-install="${escapeHtml(b.id)}">复制安装口令</button>`;
        }

        const models = Array.isArray(b.models) ? b.models : [];
        let footLeft = b.authSupported
          ? '<span class="login-foot-tip">登录后自动拉取内置模型，左下角随时切换</span>'
          : b.id === "ollama"
            ? '<span class="login-foot-tip">运行 Ollama 拉取模型后点「刷新状态」即连</span>'
            : '<span class="login-foot-tip">装好命令行并登录后点「刷新状态」即用</span>';
        if (connected && models.length) {
          const curModel = b.activeModel || (b.id === "magpie" ? state.settings?.apiModel : "") || models[0];
          const primaryModel = models.includes(curModel) ? curModel : models[0];
          const isOn = b.active && primaryModel === curModel;
          const curPill = `<button type="button" class="model-pill${isOn ? " on" : ""}" data-brain-model="${escapeHtml(b.id)}|${escapeHtml(primaryModel)}" title="${escapeHtml(primaryModel)}">${escapeHtml(shortModelLabel(primaryModel))}</button>`;
          const moreBtn =
            models.length > 1
              ? `<button type="button" class="model-pill model-more-btn" data-brain-more="${escapeHtml(b.id)}" aria-haspopup="listbox" aria-expanded="false">全部 ${models.length} 个<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.6L6 7.6L9 4.6"/></svg></button>`
              : "";
          footLeft = curPill + moreBtn;
        } else if (connected && !models.length) {
          footLeft = '<span class="login-foot-tip">本机已就绪，点右侧按钮立即设为默认</span>';
        } else if (b.id === "magpie" && !b.ready) {
          footLeft = '<span class="login-foot-tip">启动本机兼容网关后点右侧「检测网关」即连</span>';
        }

        return `<div class="login-card${b.active ? " active" : connected ? " connected" : ""}" data-brain-card="${escapeHtml(b.id)}">
          <div class="login-card-top">
            <span class="ag-ico ${escapeHtml(b.icoClass || "mp")}" aria-hidden="true">${escapeHtml(b.ico || "AI")}</span>
            <div class="ag-info">
              <div class="ag-name"><i class="ag-dot ${dotCls}"></i>${escapeHtml(b.name)}${tag}</div>
              <div class="ag-sub" title="${escapeHtml(b.sub || "")}">${escapeHtml(b.sub || "")}</div>
            </div>
          </div>
          <div class="login-card-foot">
            <div class="login-models-mini">${footLeft}</div>
            ${btnHtml}
          </div>
        </div>`;
      })
      .join("");
  }

  const advGrid = $("#advancedBrainsGrid");
  if (advGrid) {
    advGrid.innerHTML = advBrains
      .map((b) => {
        const dotCls = b.ready ? "ok" : "";
        const tag = b.active
          ? '<span class="ag-tag">正在用</span>'
          : b.ready
            ? '<span class="ag-tag">已就绪</span>'
            : '<span class="ag-tag mute">未装</span>';
        const btnHtml = b.ready
          ? `<button class="${b.active ? "primary-btn is-active-brain" : "ghost-btn"} small ag-btn" type="button" data-brain-use="${escapeHtml(b.id)}" aria-pressed="${Boolean(b.active)}">${b.active ? `${LEAD_CHECK_SVG}<span>已启用</span>` : "切到这家"}</button>`
          : b.id === "magpie"
            ? `<button class="ghost-btn small ag-btn" type="button" data-brain-probe="magpie">检测网关</button>`
            : `<button class="ghost-btn small ag-btn" type="button" data-brain-install="${escapeHtml(b.id)}">复制安装口令</button>`;
        return `<div class="ag-card${b.active ? " connected" : ""}" data-brain-card="${escapeHtml(b.id)}">
          <span class="ag-ico ${escapeHtml(b.icoClass || "ag")}" aria-hidden="true">${escapeHtml(b.ico || "AI")}</span>
          <div class="ag-info">
            <div class="ag-name"><i class="ag-dot ${dotCls}"></i>${escapeHtml(b.name)}${tag}</div>
            <div class="ag-sub" title="${escapeHtml(b.sub || "")}">${escapeHtml(b.sub || "")}</div>
          </div>
          ${btnHtml}
        </div>`;
      })
      .join("");
  }
  syncAiFallbackSeg();
  renderScoreModels();
}

let aiLoginTimer = null;
let aiLoginProvider = "";

function closeAiLoginModal({ cancelBackend = false } = {}) {
  clearInterval(aiLoginTimer);
  aiLoginTimer = null;
  const prov = aiLoginProvider;
  aiLoginProvider = "";
  $("#aiLoginModal")?.classList.add("hidden");
  if (cancelBackend && prov) {
    api("/api/agents/login/cancel", { method: "POST", body: { provider: prov } }).catch(() => {});
  }
}

function renderAiLoginState(st) {
  if (!st) return;
  $("#aiLoginMsg").textContent = st.message || "正在准备登录…";
  $("#aiLoginFill").style.width = `${Math.max(8, Math.min(100, Number(st.progress || 12)))}%`;
  const linkWrap = $("#aiLoginLinkWrap");
  const link = $("#aiLoginLink");
  const errEl = $("#aiLoginErr");
  const retryBtn = $("#aiLoginRetryBtn");

  if (st.authUrl && /^https:\/\/[^\s]+$/i.test(st.authUrl)) {
    link.href = st.authUrl;
    linkWrap.classList.remove("hidden");
  } else {
    linkWrap.classList.add("hidden");
  }
  if (st.phase === "error") {
    errEl.textContent = st.error || "登录未完成，请重试。";
    errEl.classList.remove("hidden");
    retryBtn.classList.remove("hidden");
  } else {
    errEl.classList.add("hidden");
    retryBtn.classList.add("hidden");
  }
}

async function activateLoggedInProvider(provider) {
  const brain = (state.agentsOverview?.brains || []).find((b) => b.id === provider);
  const firstModel = brain?.models?.[0] || "";
  const { settings } = await api("/api/settings", {
    method: "POST",
    body: { aiMode: provider, ...(firstModel ? { cliModel: firstModel } : {}) },
  });
  if (settings) state.settings = settings;
  const sel = $("#setAiMode");
  if (sel) {
    sel.value = provider;
    syncSelectLabel(sel);
  }
  window.onSettingsChanged?.();
  renderScoreModels();
  updateStatusBar();
  await loadAgentsOverview();
}

async function pollAiLoginOnce({ manual = false } = {}) {
  if (!aiLoginProvider) return;
  const checkBtn = $("#aiLoginCheckBtn");
  if (manual && checkBtn) {
    checkBtn.disabled = true;
    checkBtn.textContent = "正在真机探活检测…";
  }
  try {
    const q = manual ? "&verify=1" : "";
    const st = await api(`/api/agents/login/status?provider=${encodeURIComponent(aiLoginProvider)}${q}`);
    renderAiLoginState(st);
    if (st.phase === "done" && st.loggedIn) {
      const doneProv = aiLoginProvider;
      closeAiLoginModal({ cancelBackend: false });
      await activateLoggedInProvider(doneProv);
      const label = doneProv === "codebuddy" ? "腾讯 WorkBuddy" : doneProv === "qwen" ? "通义千问 Qwen" : "月之暗面 Kimi";
      toast(`${label} 真机验证通过！已自动启用，可在卡片底部随时切换内置模型`);
      return;
    }
    if (st.phase === "error") {
      clearInterval(aiLoginTimer);
      aiLoginTimer = null;
    } else if (manual) {
      toast(st.message || "还没检测到登录完成，请先在弹窗里完成扫码授权", "warn");
    }
  } catch (error) {
    if (manual) toast(`查询状态失败：${error.message}`, "error");
  } finally {
    if (manual && checkBtn) {
      checkBtn.disabled = false;
      checkBtn.textContent = "我已完成扫码，立即检测";
    }
  }
}

async function openAiLoginModal(provider) {
  const brain = (state.agentsOverview?.brains || []).find((b) => b.id === provider);
  aiLoginProvider = provider;
  const slashCmd = provider === "qwen" ? "/auth" : "/login";
  $("#aiLoginTitle").textContent =
    provider === "codebuddy" ? "微信扫码登录腾讯 WorkBuddy" : `网页授权登录 ${brain?.name || provider}`;
  $("#aiLoginHint").textContent =
    provider === "codebuddy"
      ? "全程无黑框：将直接打开浏览器腾讯官方页，微信扫码并点「同意授权」后此处自动变绿。"
      : "全程无黑框：将直接打开浏览器官方授权页，登录完成后点下方「我已完成扫码，立即检测」。";
  $("#aiLoginErr").classList.add("hidden");
  $("#aiLoginRetryBtn").classList.add("hidden");
  $("#aiLoginLinkWrap").classList.add("hidden");
  $("#aiLoginFill").style.width = "14%";
  $("#aiLoginMsg").textContent = "正在后台静默检查官方登录组件…";
  $("#aiLoginModal")?.classList.remove("hidden");
  clearInterval(aiLoginTimer);
  try {
    const st = await api("/api/agents/login/start", { method: "POST", body: { provider } });
    renderAiLoginState(st);
    aiLoginTimer = setInterval(() => pollAiLoginOnce({ manual: false }), 1500);
  } catch (error) {
    renderAiLoginState({ phase: "error", progress: 100, message: "启动登录失败", error: error.message });
  }
}

async function copyTextWithFeedback(text, label) {
  if (!text) return toast("内容为空", "error");
  try {
    await navigator.clipboard.writeText(text);
    toast(`已复制${label}，直接粘给智能体发出去就行`);
  } catch {
    const box = $("#unifiedMcpPromptBox");
    if (box) {
      box.textContent = text;
      box.classList.remove("hidden");
    }
    toast(`浏览器限制了自动复制，已在下方展开${label}，请手动 Ctrl+C`, "warn");
  }
}

let brainPopState = { brainId: "", trigger: null };

function closeBrainModelPop() {
  const pop = $("#brainModelPop");
  if (pop) pop.classList.add("hidden");
  if (brainPopState.trigger) brainPopState.trigger.setAttribute("aria-expanded", "false");
  brainPopState = { brainId: "", trigger: null };
}

function renderBrainModelPopList(query = "") {
  const listEl = $("#brainModelPopList");
  if (!listEl || !brainPopState.brainId) return;
  const brain = (state.agentsOverview?.brains || []).find((b) => b.id === brainPopState.brainId);
  const all = Array.isArray(brain?.models) ? brain.models : [];
  const q = String(query || "").trim().toLowerCase();
  const cur =
    brainPopState.brainId === "magpie"
      ? state.settings?.apiModel || ""
      : state.settings?.aiMode === brainPopState.brainId
        ? state.settings?.cliModel || all[0] || ""
        : "";
  const order = typeof VENDOR_ORDER !== "undefined" ? VENDOR_ORDER : [];
  const filtered = all
    .filter((m) => !q || m.toLowerCase().includes(q) || (typeof modelVendor === "function" && modelVendor(m)[1].toLowerCase().includes(q)))
    .sort((a, b) => {
      if (typeof modelVendor !== "function") return a.localeCompare(b);
      const va = order.indexOf(modelVendor(a)[1]);
      const vb = order.indexOf(modelVendor(b)[1]);
      return va - vb || a.localeCompare(b);
    });
  if (!filtered.length) {
    listEl.innerHTML = '<div class="brain-model-pop-empty">没有匹配的模型</div>';
    return;
  }
  listEl.innerHTML = filtered
    .map((m) => {
      const [k, , t] = typeof modelVendor === "function" ? modelVendor(m) : ["fx", "其他", "模"];
      const ch = m.includes("/") ? m.split("/")[0] : brain?.name || "";
      const label = m.split("/").pop().replace(/-(max|latest|preview)$/i, "").replace(/[-_]+/g, " ");
      const on = m === cur;
      return `<button type="button" role="option" class="ai-model-opt${on ? " on" : ""}" aria-selected="${on}" data-pop-model="${escapeHtml(brainPopState.brainId)}|${escapeHtml(m)}"><span class="vd ${k}" aria-hidden="true">${t}</span><span class="nm" title="${escapeHtml(m)}">${escapeHtml(label)}</span><small>${escapeHtml(ch)}</small></button>`;
    })
    .join("");
  listEl.querySelector(".ai-model-opt.on")?.scrollIntoView({ block: "nearest" });
}

function openBrainModelPop(brainId, trigger) {
  const pop = $("#brainModelPop");
  const search = $("#brainModelSearch");
  if (!pop || !trigger) return;
  if (!pop.classList.contains("hidden") && brainPopState.brainId === brainId) {
    closeBrainModelPop();
    return;
  }
  closeBrainModelPop();
  brainPopState = { brainId, trigger };
  trigger.setAttribute("aria-expanded", "true");
  if (search) search.value = "";
  renderBrainModelPopList("");
  const listEl = $("#brainModelPopList");
  if (listEl) listEl.style.maxHeight = "270px";
  pop.classList.remove("hidden");

  const r = trigger.getBoundingClientRect();
  const pw = pop.offsetWidth || 286;
  const spaceBelow = window.innerHeight - r.bottom - 14;
  const spaceAbove = r.top - 14;
  const left = Math.max(12, Math.min(r.left, window.innerWidth - pw - 12));
  if (spaceBelow >= 210 || spaceBelow >= spaceAbove) {
    if (listEl) listEl.style.maxHeight = `${Math.max(140, Math.min(270, Math.floor(spaceBelow - 56)))}px`;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(r.bottom + 6)}px`;
  } else {
    if (listEl) listEl.style.maxHeight = `${Math.max(140, Math.min(270, Math.floor(spaceAbove - 56)))}px`;
    const ph = pop.offsetHeight || 260;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.max(12, Math.round(r.top - ph - 6))}px`;
  }
  setTimeout(() => search?.focus(), 20);
}

async function selectBrainModel(id, model) {
  if (!id || !model) return;
  closeBrainModelPop();
  try {
    const nextMode = id === "magpie" ? "api" : id;
    const sel = $("#setAiMode");
    if (sel) {
      sel.value = nextMode;
      syncSelectLabel(sel);
    }
    if (id === "magpie") {
      if ($("#setApiBase")) $("#setApiBase").value = MAGPIE_API_BASE;
      if ($("#setApiModel")) $("#setApiModel").value = model;
      renderMagpieUi();
    } else {
      state.settings = {
        ...(state.settings || {}),
        aiMode: nextMode,
        ...(id === "ollama" ? { ollamaModel: model } : { cliModel: model }),
      };
      renderScoreModels();
    }
    const body =
      id === "magpie"
        ? { aiMode: "api", apiBase: MAGPIE_API_BASE, apiModel: model, scoreModels: scoreModelsForSave() }
        : id === "ollama"
          ? { aiMode: "ollama", ollamaModel: model, scoreModels: scoreModelsForSave() }
          : { aiMode: id, cliModel: model, scoreModels: scoreModelsForSave() };
    const { settings } = await api("/api/settings", { method: "POST", body });
    if (settings) state.settings = settings;
    syncAiFallbackSeg();
    renderScoreModels();
    window.onSettingsChanged?.();
    updateStatusBar();
    await loadAgentsOverview();
    toast(`已切换模型：${model.split("/").pop()}`);
  } catch (error) {
    toast(`切换模型失败：${error.message}`, "error");
  }
}

function syncAiFallbackSeg() {
  const mode = $("#setAiMode")?.value || state.settings?.aiMode || "auto";
  const key = mode === "auto" ? "auto" : mode === "rules" ? "rules" : "lock";
  $$("#aiFallbackSeg button[data-fb]").forEach((b) => {
    const on = b.dataset.fb === key;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", String(on));
  });
  const desc = $("#aiFallbackDesc");
  if (desc) {
    const lockNames = {
      api: "OpenAI 兼容接口（自定义 / 本地网关）",
      codebuddy: "腾讯 WorkBuddy",
      qwen: "通义千问 Qwen",
      kimi: "月之暗面 Kimi",
      antigravity: "Antigravity 反重力",
      codex: "Codex 命令行",
      claude: "Claude Code",
      ollama: "本地 Ollama",
    };
    desc.textContent =
      key === "auto"
        ? "当前通道不通时自动顺延下一家，都不通再退回关键词规则"
        : key === "rules"
          ? "完全不调 AI，只按关键词规则快速筛（零额度消耗）"
          : `已锁定仅用「${lockNames[mode] || mode}」，失败不自动切换其他渠道`;
  }
}

function bindAiFallbackSeg() {
  $("#aiFallbackSeg")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-fb]");
    if (!btn) return;
    const fb = btn.dataset.fb;
    const curMode = $("#setAiMode")?.value || state.settings?.aiMode || "auto";
    let nextMode = "auto";
    if (fb === "rules") nextMode = "rules";
    else if (fb === "lock") nextMode = curMode === "auto" || curMode === "rules" ? "api" : curMode;
    if ($("#setAiMode")) $("#setAiMode").value = nextMode;
    syncAiFallbackSeg();
    const ok = await saveSettings({ silent: true });
    if (ok) {
      await loadAgentsOverview();
      toast(fb === "auto" ? "已设为自动顺延兜底" : fb === "rules" ? "已切为只用关键词规则" : "已锁定仅用当前通道");
    }
  });
}

function bindAgentsHub() {
  $("#refreshAgentsBtn")?.addEventListener("click", () => loadAgentsOverview({ manual: true }));
  $("#copyUnifiedMcpBtn")?.addEventListener("click", async () => {
    if (!state.agentsOverview) await loadAgentsOverview();
    await copyTextWithFeedback(state.agentsOverview?.unifiedPrompt || "", "「MCP 接入指令」");
  });
  $("#toggleUnifiedPromptBtn")?.addEventListener("click", async () => {
    if (!state.agentsOverview) await loadAgentsOverview();
    const box = $("#unifiedMcpPromptBox");
    if (!box) return;
    const hidden = box.classList.toggle("hidden");
    $("#toggleUnifiedPromptBtn").textContent = hidden ? "看 MCP 指令" : "收起 MCP 指令";
  });
  $("#mcpClientsGrid")?.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-auto-connect]");
    if (!btn || btn.disabled) return;
    const clientId = btn.dataset.autoConnect;
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "写入中…";
    try {
      const res = await api("/api/agents/mcp/connect", { method: "POST", body: { clientId } });
      if (state.agentsOverview && Array.isArray(res.clients)) {
        state.agentsOverview.clients = res.clients;
        renderAgentsOverview();
      } else {
        await loadAgentsOverview();
      }
      toast(`${res.name} 已写入 MCP 配置（原配置已自动备份）：${res.tip}`);
    } catch (error) {
      btn.disabled = false;
      btn.textContent = oldText;
      toast(`接入失败：${error.message}`, "error");
    }
  });
  const handleBrainGridClick = async (event) => {
    const moreBtn = event.target.closest("[data-brain-more]");
    if (moreBtn) {
      event.stopPropagation();
      openBrainModelPop(moreBtn.dataset.brainMore, moreBtn);
      return;
    }
    const loginBtn = event.target.closest("[data-brain-login]");
    if (loginBtn) {
      closeBrainModelPop();
      await openAiLoginModal(loginBtn.dataset.brainLogin);
      return;
    }
    const modelBtn = event.target.closest("[data-brain-model]");
    if (modelBtn) {
      const [id, model] = String(modelBtn.dataset.brainModel || "").split("|");
      await selectBrainModel(id, model);
      return;
    }
    const probeBtn = event.target.closest("[data-brain-probe]");
    if (probeBtn) {
      await probeMagpie({ manual: true });
      await loadAgentsOverview();
      return;
    }
    const instBtn = event.target.closest("[data-brain-install]");
    if (instBtn) {
      const id = instBtn.dataset.brainInstall;
      const brain = (state.agentsOverview?.brains || []).find((b) => b.id === id);
      await copyTextWithFeedback(brain?.installPrompt || "", `「${brain?.name || id} 安装口令」`);
      return;
    }
    const useBtn = event.target.closest("[data-brain-use]");
    if (!useBtn || useBtn.disabled) return;
    const id = useBtn.dataset.brainUse;
    const brain = (state.agentsOverview?.brains || []).find((b) => b.id === id);
    if (brain?.active) {
      toast(`当前正在使用：${brain.name}`);
      return;
    }
    useBtn.disabled = true;
    try {
      if (id === "magpie") {
        await applyMagpie();
        await loadAgentsOverview();
        return;
      }
      const sel = $("#setAiMode");
      if (sel) {
        sel.value = id;
        syncSelectLabel(sel);
      }
      syncAiFallbackSeg();
      const extraBody = {};
      const models = Array.isArray(brain?.models) ? brain.models : [];
      if (id === "ollama" && models.length) {
        const cur = String(state.settings?.ollamaModel || "").trim();
        if (!cur || !models.includes(cur)) extraBody.ollamaModel = brain?.activeModel || models[0];
      } else if (["codebuddy", "qwen", "kimi"].includes(id) && models.length) {
        const cur = String(state.settings?.cliModel || "").trim();
        if (!cur || !models.includes(cur)) extraBody.cliModel = brain?.activeModel || models[0];
      }
      if (Object.keys(extraBody).length) {
        state.settings = { ...(state.settings || {}), aiMode: id, ...extraBody };
      }
      renderScoreModels();
      const ok = await saveSettings({ silent: true, extraBody });
      if (ok) {
        const names = {
          codebuddy: "腾讯 WorkBuddy",
          qwen: "通义千问 Qwen",
          kimi: "月之暗面 Kimi",
          ollama: "本地 Ollama",
          antigravity: "Antigravity 反重力命令行",
          claude: "Claude Code 命令行",
          codex: "Codex 命令行",
        };
        toast(`已切换工作台默认 AI 为：${names[id] || id}`);
        renderScoreModels();
        await loadAgentsOverview();
      }
    } finally {
      useBtn.disabled = false;
    }
  };
  $("#localBrainsGrid")?.addEventListener("click", handleBrainGridClick);
  $("#advancedBrainsGrid")?.addEventListener("click", handleBrainGridClick);
  $("#brainModelSearch")?.addEventListener("input", (e) => renderBrainModelPopList(e.target.value));
  $("#brainModelPopList")?.addEventListener("click", async (e) => {
    const opt = e.target.closest("[data-pop-model]");
    if (!opt) return;
    const [id, model] = String(opt.dataset.popModel || "").split("|");
    await selectBrainModel(id, model);
  });
  $("#brainModelPop")?.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", (e) => {
    if (!$("#brainModelPop")?.classList.contains("hidden") && !e.target.closest("#brainModelPop") && !e.target.closest("[data-brain-more]")) {
      closeBrainModelPop();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#brainModelPop")?.classList.contains("hidden")) {
      e.stopPropagation();
      closeBrainModelPop();
    }
  }, true);
  $(".settings-panels")?.addEventListener("scroll", () => {
    if (!$("#brainModelPop")?.classList.contains("hidden")) closeBrainModelPop();
  });
  $("#aiLoginModal")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-close-ailogin]")) closeAiLoginModal({ cancelBackend: true });
  });
  $("#aiLoginCheckBtn")?.addEventListener("click", () => pollAiLoginOnce({ manual: true }));
  $("#aiLoginRetryBtn")?.addEventListener("click", () => {
    if (aiLoginProvider) openAiLoginModal(aiLoginProvider);
  });
}

function bindQrCards() {
  const box = $("#accountMgr");
  if (box) {
    box.addEventListener("change", async (e) => {
      const p = e.target.dataset.acctSlots;
      if (!p) return;
      try {
        state.accounts = await api("/api/accounts/slots", { method: "POST", body: { platform: p, count: Number(e.target.value) } });
        renderAccountMgr();
      } catch (error) {
        toast(error.message, "error");
      }
    });
    box.addEventListener("click", async (e) => {
      const menuBtn = e.target.closest("[data-acct-menu]");
      const openMenus = box.querySelectorAll(".acct-more.open");
      openMenus.forEach((m) => {
        if (!menuBtn || m !== menuBtn.parentElement) {
          m.classList.remove("open");
          m.querySelector("[data-acct-menu]")?.setAttribute("aria-expanded", "false");
        }
      });
      if (menuBtn) {
        const wrap = menuBtn.parentElement;
        const open = !wrap.classList.contains("open");
        wrap.classList.toggle("open", open);
        menuBtn.setAttribute("aria-expanded", String(open));
        return;
      }
      const emptyBtn = e.target.closest("[data-acct-empty]");
      if (emptyBtn) {
        const p = emptyBtn.dataset.acctEmpty;
        const open = !acctEmptyOpen.has(p);
        if (open) acctEmptyOpen.add(p);
        else acctEmptyOpen.delete(p);
        emptyBtn.setAttribute("aria-expanded", String(open));
        emptyBtn.nextElementSibling?.classList.toggle("open", open);
        return;
      }
      const btn = e.target.closest("[data-acct]");
      if (!btn) return;
      const { acct, p, id } = btn.dataset;
      if (acct === "step") {
        const cur = state.accounts.platforms[p].slots;
        const count = Math.max(1, Math.min(10, cur + Number(btn.dataset.delta)));
        if (count === cur) return;
        try {
          state.accounts = await api("/api/accounts/slots", { method: "POST", body: { platform: p, count } });
          renderAccountMgr();
        } catch (error) {
          toast(error.message, "error");
        }
        return;
      }
      // 菜单里的项点完就收起菜单（「解除」要点两下，第一下保持打开）
      if (acct !== "remove") btn.closest(".acct-more")?.classList.remove("open");
      if (acct === "scan") openAcctQr(p, Number(btn.dataset.slot), false);
      if (acct === "scanAll") {
        const n = nextMissingSlot(p);
        if (n) openAcctQr(p, n, true);
      }
      if (acct === "alias") startAliasEdit(id);
      if (acct === "check") {
        btn.disabled = true;
        btn.textContent = "查询中…";
        try {
          const { account } = await api(`/api/accounts/${encodeURIComponent(id)}/check`, { method: "POST" });
          toast(account.loginStatus === "ok" ? "登录有效" : "登录过期了，点「重新扫码」", account.loginStatus === "ok" ? "" : "error");
          await loadAccounts();
        } catch (error) {
          toast(error.message, "error");
        }
        renderAccountMgr();
      }
      if (acct === "remove") {
        // 点两下才解除，防手滑
        if (btn.dataset.armed !== "1") {
          btn.dataset.armed = "1";
          btn.textContent = "再点一下确认";
          setTimeout(() => {
            if (btn.isConnected) {
              btn.dataset.armed = "";
              btn.textContent = "解除";
              btn.closest(".acct-more")?.classList.remove("open");
            }
          }, 3000);
          return;
        }
        try {
          state.accounts = await api(`/api/accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
          toast("已解除登记");
        } catch (error) {
          toast(error.message, "error");
        }
        renderAccountMgr();
      }
    });
  }
  // 点账号列表外面，收起「⋯」菜单
  document.addEventListener("click", (e) => {
    if (e.target.closest(".acct-more")) return;
    document.querySelectorAll(".acct-more.open").forEach((m) => {
      m.classList.remove("open");
      m.querySelector("[data-acct-menu]")?.setAttribute("aria-expanded", "false");
    });
  });
  document.querySelectorAll("[data-close-acctqr]").forEach((el) => el.addEventListener("click", closeAcctQr));
  $("#acctQrRefresh")?.addEventListener("click", () => {
    const run = acctQr.run;
    if (!run) return;
    clearTimeout(run.timer);
    renderAcctQrModal({ kind: "loading", text: "正在换新二维码…" });
    pollAcctQr({ refresh: true });
  });
  $("#acctQrBlockOk")?.addEventListener("click", startXhsBrowser);
  $("#acctQrBlockCancel")?.addEventListener("click", closeAcctQr);
  $("#acctQrSkip")?.addEventListener("click", () => {
    const run = acctQr.run;
    if (!run) return;
    const next = nextMissingSlot(run.p, run.slot);
    if (next) openAcctQr(run.p, next, run.chain);
    else closeAcctQr();
  });
  $("#acctQrVerify")?.addEventListener("click", async () => {
    try {
      await api("/api/dy/show-window", { method: "POST", body: { slot: acctQr.run?.slot || 1 } });
      toast("验证窗口已打开，拖完滑块回来这里等二维码");
    } catch (error) {
      toast(error.message, "error");
    }
  });
}

/* ---------------- monitors (T2.1) ---------------- */

async function loadMonitors() {
  const tbody = $("#monitorsTbody");
  if (!tbody) return;
  try {
    const data = await api("/api/monitors");
    const list = data.monitors || [];
    const statRun = $("#monStatRunning");
    const statTot = $("#monStatTotal");
    if (statRun) animateNumber(statRun, list.filter((m) => Boolean(m.enabled)).length);
    if (statTot) animateNumber(statTot, list.length);
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="5"><div class="empty"><div class="empty-mark">03</div><h3>还没有监控任务</h3><p>在上面填一个关键词或作品链接，就会按周期自动跑。</p></div></td></tr>`;
      return;
    }
    tbody.innerHTML = list
      .map(
        (m) => `
        <tr>
          <td><span class="badge mute">${m.type === "keyword_radar" ? "关键词雷达" : "评论监控"}</span></td>
          <td class="comment-content-cell"><div class="mon-target">${escapeHtml(m.target)}</div>
            <div class="work-kw-sub">${m.platform === "xhs" ? "小红书" : "抖音"} · ${m.channel === "tikhub" ? "TikHub" : "本地通道"}</div></td>
          <td class="mon-cron">${escapeHtml(monCronLabel(m.cron_expr))}</td>
          <td>${monStatusBadge(m.last_status)}${m.last_run_at ? `<div class="work-kw-sub">${fmtDate(m.last_run_at)}</div>` : ""}</td>
          <td>
            <div class="mon-actions">
              <button class="mini-btn" data-mon-action="run" data-id="${escapeHtml(m.id)}">试跑</button>
              <button class="icon-btn mon-del" data-mon-action="delete" data-id="${escapeHtml(m.id)}" title="删除监控" aria-label="删除监控">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>
              </button>
              <input type="checkbox" class="ios-switch" data-mon-toggle="${escapeHtml(m.id)}" data-enabled="${m.enabled ? "1" : "0"}" ${m.enabled ? "checked" : ""} title="${m.enabled ? "开着，点一下暂停" : "暂停中，点一下开启"}" aria-label="开启监控" />
            </div>
          </td>
        </tr>`,
      )
      .join("");
  } catch (error) {
    toast(error.message, "error");
  }
}

/** 监控周期显示成大白话 */
function monCronLabel(expr) {
  const map = { "every:60m": "每 1 小时", "every:30m": "每 30 分钟", "0 9,20 * * *": "每天 9 点、20 点" };
  return map[expr] || expr || "";
}

/** 监控结果徽章：有新增走绿、要处理走黄、失败走红，其余常态退中性灰 */
function monStatusBadge(text) {
  const t = String(text || "未运行");
  let cls = "mute";
  if (/失败|错误|error|出错/i.test(t)) cls = "crit dot";
  else if (/验证|过期|登录|限流|暂停/.test(t)) cls = "warn dot";
  else if (/新增\s*[1-9]|新客户\s*[1-9]|找到\s*[1-9]/.test(t)) cls = "good dot";
  return `<span class="badge ${cls}" title="${escapeHtml(t)}">${escapeHtml(t.length > 18 ? `${t.slice(0, 18)}…` : t)}</span>`;
}

async function addMonitor() {
  const target = $("#monTarget").value.trim();
  if (!target) {
    toast("请先填写监控关键词或作品链接", "error");
    return;
  }
  try {
    await api("/api/monitors", {
      method: "POST",
      body: {
        type: $("#monType").value,
        platform: $("#monPlatform").value,
        channel: $("#monChannel").value,
        target,
        cronExpr: $("#monCron").value,
      },
    });
    $("#monTarget").value = "";
    toast("监控任务已添加");
    await loadMonitors();
  } catch (error) {
    toast(error.message, "error");
  }
}

async function onMonitorAction(action, id, enabled, btn = null) {
  if (btn) btn.disabled = true;
  try {
    if (action === "toggle") {
      await api(`/api/monitors/${id}`, { method: "PATCH", body: { enabled: enabled !== "1" } });
      await loadMonitors();
    } else if (action === "delete") {
      await api(`/api/monitors/${id}`, { method: "DELETE" });
      toast("已删除监控任务");
      await loadMonitors();
    } else if (action === "run") {
      const { job } = await api(`/api/monitors/${id}/run`, { method: "POST" });
      toast("监控试跑已启动，请稍候…");
      const done = await pollJob(job.id);
      if (done.status === "error") toast(done.error || "监控试跑失败", "error");
      else toast(done.result?.summary || "监控试跑完成");
      await loadMonitors();
      await loadState();
    }
  } catch (error) {
    toast(error.message, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------------- events ---------------- */

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/* ---------------- 自定义下拉（maitian-select） ----------------
 * 浮层（.ms-panel）打开时挂到所在弹窗根节点（.modal）或 body 下，用 position:fixed 定位，
 * 这样不会被设置弹窗的 overflow 裁掉，也不会被底栏盖住。
 * 可选能力（写在 <select> 的 data 属性上）：
 *   data-ms-search="1"  顶部搜索框，按全名不区分大小写包含匹配
 *   data-ms-group="1"   按「斜杠前前缀」分组，组内只显示斜杠后的名字
 *   data-ms-empty="…"   搜索无结果时的提示
 *   <option data-ms-hidden="1"> 不出现在列表里（用作占位）
 *   <option data-group="…" data-short="…"> 手动指定分组和显示名
 */

const MS_GAP = 6; // 列表与下拉框的间距
const MS_EDGE = 12; // 列表与视口边缘的最小距离
const MS_FLIP_THRESHOLD = 240; // 下方空间不足这个值且上方更大时向上弹

function closeAllSelects(except) {
  $$(".maitian-select.open").forEach((wrap) => {
    if (wrap === except) return;
    if (typeof wrap._msClose === "function") wrap._msClose();
  });
}

/** 筛选面板里的下拉换成苹果分段按钮：原生 select 仍是数据来源，按钮只负责显示和点选 */
function syncSegSelect(select) {
  let seg = select.nextElementSibling;
  if (!seg || !seg.classList.contains("seg")) {
    seg = document.createElement("div");
    seg.className = "seg";
    seg.dataset.for = select.id;
    seg.setAttribute("role", "radiogroup");
    select.after(seg);
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(() => {
        if (seg.offsetWidth) moveThumb(seg, ".thumb", ".on", true);
      }).observe(seg);
    }
    seg.addEventListener("click", (event) => {
      event.preventDefault();
      const btn = event.target.closest("button[data-value]");
      if (!btn || select.value === btn.dataset.value) return;
      select.value = btn.dataset.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      syncSegSelect(select);
    });
  }
  // 选项没变就原地切 .on，滑块才能从旧位置滑过去；选项变了（比如 AI 设了 14 天）才重建按钮
  const opts = [...select.options];
  const btns = [...seg.querySelectorAll("button[data-value]")];
  const same = btns.length === opts.length && btns.every((b, i) => b.dataset.value === opts[i].value);
  if (!same) {
    btns.forEach((b) => b.remove());
    seg.insertAdjacentHTML(
      "beforeend",
      opts
        .map((opt) => `<button type="button" role="radio" data-value="${escapeHtml(opt.value)}">${escapeHtml(opt.dataset.short || opt.textContent)}</button>`)
        .join(""),
    );
  }
  seg.querySelectorAll("button[data-value]").forEach((b) => {
    const on = b.dataset.value === select.value;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
  });
  if (seg.offsetWidth) moveThumb(seg, ".thumb", ".on", !same || prefersReducedMotion());
}

function initSegSelects() {
  $$("select.seg-select").forEach(syncSegSelect);
}

function syncSelectLabel(select) {
  if (!select) return;
  if (select.classList.contains("card-select")) {
    syncCardSelect(select);
    return;
  }
  if (select.classList.contains("seg-select")) {
    syncSegSelect(select);
    renderFilterSummary();
    return;
  }
  const wrap = select.closest(".maitian-select");
  if (!wrap) return;
  const label = wrap.querySelector(".ms-label");
  const opt = select.options[select.selectedIndex];
  if (label) label.textContent = opt ? opt.textContent : "";
}

function initCustomSelects() {
  $$("select").forEach((select) => {
    if (select.closest(".maitian-select") || select.classList.contains("lead-status-select") || select.classList.contains("seg-select") || select.classList.contains("card-select")) return;

    const searchable = select.dataset.msSearch === "1";
    const grouped = select.dataset.msGroup === "1";
    const emptyText = select.dataset.msEmpty || "没有匹配项";

    const wrap = document.createElement("div");
    wrap.className = "maitian-select";
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);
    select.classList.add("ms-native");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ms-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    if (select.getAttribute("aria-label")) btn.setAttribute("aria-label", select.getAttribute("aria-label"));
    const label = document.createElement("span");
    label.className = "ms-label";
    const caret = document.createElement("span");
    caret.className = "ms-caret";
    caret.innerHTML =
      '<svg viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    btn.append(label, caret);
    wrap.appendChild(btn);

    const panel = document.createElement("div");
    panel.className = "ms-panel" + (searchable ? " ms-searchable" : "");

    let searchInput = null;
    if (searchable) {
      const box = document.createElement("div");
      box.className = "ms-search";
      searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.autocomplete = "off";
      searchInput.spellcheck = false;
      searchInput.placeholder = "输入关键字筛选，如 glm";
      searchInput.setAttribute("aria-label", "筛选选项");
      box.appendChild(searchInput);
      panel.appendChild(box);
    }

    const list = document.createElement("div");
    list.className = "ms-list";
    list.setAttribute("role", "listbox");
    panel.appendChild(list);
    // 初始放在 wrap 里，打开时再挂到弹窗根节点 / body
    wrap.appendChild(panel);

    let visible = []; // [{ el, idx }]，idx 是 select.options 里的下标
    let highlightIdx = -1;

    const ensureVisible = (el) => {
      if (!el) return;
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    };

    const setHighlight = (vi, scroll = true) => {
      highlightIdx = vi;
      visible.forEach((it, i) => it.el.classList.toggle("highlight", i === vi));
      if (scroll && visible[vi]) ensureVisible(visible[vi].el);
    };

    const isOpen = () => wrap.classList.contains("open");

    const close = ({ focusBtn = false } = {}) => {
      if (!isOpen()) return;
      wrap.classList.remove("open");
      panel.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
      if (!prefersReducedMotion()) {
        panel.classList.add("closing");
        setTimeout(() => panel.classList.remove("closing"), 130);
      }
      if (focusBtn) btn.focus({ preventScroll: true });
    };

    const choose = (optIdx) => {
      const changed = select.selectedIndex !== optIdx;
      select.selectedIndex = optIdx;
      if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
      syncSelectLabel(select);
      close({ focusBtn: true });
    };

    const renderList = (preferSelected) => {
      const q = searchInput ? searchInput.value.trim().toLowerCase() : "";
      list.innerHTML = "";
      visible = [];
      let lastGroup = null;
      [...select.options].forEach((opt, idx) => {
        if (opt.dataset.msHidden === "1") return;
        const full = opt.textContent;
        if (q && !full.toLowerCase().includes(q) && !String(opt.value).toLowerCase().includes(q)) return;

        let group = "";
        let name = full;
        if (grouped) {
          if (opt.dataset.group !== undefined) {
            group = opt.dataset.group;
            name = opt.dataset.short || full;
          } else {
            const slash = full.indexOf("/");
            if (slash > 0) {
              group = full.slice(0, slash);
              name = full.slice(slash + 1);
            }
          }
          if (group !== lastGroup) {
            if (group) {
              const head = document.createElement("div");
              head.className = "ms-group";
              head.textContent = group;
              list.appendChild(head);
            }
            lastGroup = group;
          }
        }

        const selected = idx === select.selectedIndex;
        const item = document.createElement("div");
        item.className = "ms-option" + (selected ? " selected" : "");
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(selected));
        item.title = full;
        const text = document.createElement("span");
        text.className = "ms-opt-text";
        text.textContent = name;
        item.appendChild(text);
        const vi = visible.length;
        item.addEventListener("mousemove", () => {
          if (highlightIdx !== vi) setHighlight(vi, false);
        });
        // 不让点击选项抢走搜索框焦点
        item.addEventListener("mousedown", (event) => event.preventDefault());
        item.addEventListener("click", () => choose(idx));
        list.appendChild(item);
        visible.push({ el: item, idx });
      });

      if (!visible.length) {
        const empty = document.createElement("div");
        empty.className = "ms-empty";
        empty.textContent = emptyText;
        list.appendChild(empty);
        highlightIdx = -1;
        return;
      }
      const selVi = preferSelected ? visible.findIndex((v) => v.idx === select.selectedIndex) : -1;
      setHighlight(selVi >= 0 ? selVi : 0, false);
    };

    const position = () => {
      const r = btn.getBoundingClientRect();
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      const below = vh - r.bottom - MS_GAP;
      const above = r.top - MS_GAP;
      const up = below < MS_FLIP_THRESHOLD && above > below;
      const space = (up ? above : below) - MS_EDGE;
      const cap = searchable ? 380 : 300;
      panel.style.maxHeight = `${Math.max(96, Math.min(cap, space))}px`;
      panel.style.minWidth = `${Math.min(r.width, vw - MS_EDGE * 2)}px`;
      panel.style.maxWidth = `${Math.min(searchable ? 380 : 320, vw - MS_EDGE * 2)}px`;
      const w = panel.offsetWidth;
      const left = Math.max(MS_EDGE, Math.min(r.left, vw - MS_EDGE - w));
      panel.style.left = `${left}px`;
      if (up) {
        panel.style.top = "auto";
        panel.style.bottom = `${vh - r.top + MS_GAP}px`;
      } else {
        panel.style.bottom = "auto";
        panel.style.top = `${r.bottom + MS_GAP}px`;
      }
      panel.classList.toggle("up", up);
    };

    const open = () => {
      if (isOpen()) return;
      closeAllSelects();
      const host = wrap.closest(".modal") || document.body;
      if (panel.parentNode !== host) host.appendChild(panel);
      if (searchInput) searchInput.value = "";
      renderList(true);
      panel.classList.remove("closing");
      wrap.classList.add("open");
      panel.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
      position();
      if (visible[highlightIdx]) ensureVisible(visible[highlightIdx].el);
      if (searchInput) searchInput.focus({ preventScroll: true });
    };

    wrap._msClose = () => close();
    wrap._msPosition = position;

    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (isOpen()) close();
      else open();
    });

    const onKey = (event) => {
      if (event.key === "Escape") {
        if (isOpen()) {
          event.preventDefault();
          event.stopPropagation(); // 只关下拉，不关设置弹窗
          close({ focusBtn: true });
        }
        return;
      }
      if (event.key === "Tab") {
        if (isOpen()) close();
        return;
      }
      const isSpaceOnBtn = event.key === " " && event.currentTarget === btn;
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key) && !isSpaceOnBtn) return;
      event.preventDefault();
      if (!isOpen()) {
        open();
        return;
      }
      if (!visible.length) return;
      if (event.key === "ArrowDown") setHighlight((highlightIdx + 1) % visible.length);
      else if (event.key === "ArrowUp") setHighlight((highlightIdx - 1 + visible.length) % visible.length);
      else {
        const it = visible[highlightIdx];
        if (it) choose(it.idx);
      }
    };
    btn.addEventListener("keydown", onKey);
    if (searchInput) {
      searchInput.addEventListener("keydown", onKey);
      searchInput.addEventListener("input", () => {
        renderList(false);
        list.scrollTop = 0;
      });
    }

    select.addEventListener("change", () => syncSelectLabel(select));
    if (window.MutationObserver) {
      new MutationObserver(() => {
        syncSelectLabel(select);
        if (isOpen()) {
          renderList(true);
          position();
        }
      }).observe(select, {
        attributes: true,
        childList: true,
      });
    }
    select.tabIndex = -1;
    const ownerLabel = select.closest("label");
    if (ownerLabel) {
      ownerLabel.addEventListener("click", (event) => {
        if (event.target.closest(".ms-btn, .ms-panel")) return;
        event.preventDefault();
        btn.click();
      });
    }
    syncSelectLabel(select);
  });
}

document.addEventListener("click", (event) => {
  if (!event.target.closest(".maitian-select, .ms-panel")) closeAllSelects();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeAllSelects();
});
window.addEventListener(
  "resize",
  debounce(() => $$(".maitian-select.open").forEach((wrap) => wrap._msPosition && wrap._msPosition()), 60),
);
// 外层容器滚动时，浮层会和下拉框脱节，直接收起；列表自身滚动不受影响
document.addEventListener(
  "scroll",
  (event) => {
    if (event.target instanceof Element && event.target.closest(".ms-panel")) return;
    closeAllSelects();
  },
  true,
);

function bindEvents() {
  const themeToggle = $("#themeToggle");
  if (themeToggle) {
    themeToggle.addEventListener("click", (event) => {
      if (window.RadarAppearance?.toggleLightDark) {
        window.RadarAppearance.toggleLightDark(event);
        return;
      }
      const root = document.documentElement;
      const toDark = !root.classList.contains("theme-dark");
      root.classList.toggle("theme-dark", toDark);
      try { localStorage.setItem("aiLeadTheme", toDark ? "dark" : "light"); } catch {}
    });
  }

  const topbarDy = $("#topbarDy");
  if (topbarDy) {
    topbarDy.addEventListener("click", async () => {
      // 已登录但卡在验证码页：直接把后台抖音窗口拿到屏幕上，拖完滑块就好
      if (state.dy?.authenticated && state.dy?.verificationRequired) {
        try {
          await api("/api/dy/show-window", { method: "POST", body: { slot: 1 } });
          toast("抖音窗口已打开：过完验证把窗口最小化，再点右上角刷新，顶栏就会变绿");
        } catch (error) {
          toast(error.message, "error");
        }
        return;
      }
      openSettingsPanel("platform");
    });
  }
  const topbarXhs = $("#topbarXhs");
  if (topbarXhs) {
    topbarXhs.addEventListener("click", () => openSettingsPanel("platform"));
  }
  const aiPillBtn = $("#aiPill");
  if (aiPillBtn) {
    aiPillBtn.addEventListener("click", () => openSettingsPanel("ai"));
  }
  [["#progressToggle", "#progressCard"], ["#commentProgressToggle", "#commentProgressCard"], ["#quickProgressToggle", "#quickProgressCard"]].forEach(([toggleSel, cardSel]) => {
    const toggle = $(toggleSel);
    const card = $(cardSel);
    if (toggle && card) {
      toggle.addEventListener("click", () => {
        const open = card.classList.toggle("open");
        toggle.setAttribute("aria-expanded", String(open));
      });
    }
  });

  window.addEventListener("resize", debounce(refreshAllThumbs, 120));
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => refreshAllThumbs());
  }

  $$(".nav-item, .text-btn").forEach((item) => {
    if (item.dataset.tab) item.addEventListener("click", () => switchTab(item.dataset.tab));
  });

  const settingsNav = $("#settingsNav");
  if (settingsNav) {
    settingsNav.addEventListener("click", (event) => {
      const item = event.target.closest(".settings-nav-item");
      if (!item || !settingsNav.contains(item)) return;
      const panel = item.dataset.panel;
      if (!panel) return;
      closeAllSelects();
      const navItems = $$("#settingsNav .settings-nav-item");
      const from = navItems.findIndex((navItem) => navItem.classList.contains("active"));
      const to = navItems.indexOf(item);
      navItems.forEach((navItem) => {
        navItem.classList.toggle("active", navItem === item);
      });
      // 顶部分段页签：主色实心滑块滑过去；只换下方内容区，按方向横向滑入
      const instant = settingsNav.dataset.instant === "1";
      moveThumb(settingsNav, ".thumb", ".active", instant || prefersReducedMotion() || from === to);
      // 窄屏页签横向滚动或宽屏左侧栏竖向滚动时，把选中项滚进可见区
      const navBox = settingsNav.getBoundingClientRect();
      const itemBox = item.getBoundingClientRect();
      if (window.innerWidth <= 720) {
        if (itemBox.right > navBox.right || itemBox.left < navBox.left) {
          settingsNav.scrollTo({ left: item.offsetLeft - (settingsNav.clientWidth - item.offsetWidth) / 2, behavior: instant ? "auto" : "smooth" });
        }
      } else if (itemBox.bottom > navBox.bottom || itemBox.top < navBox.top) {
        settingsNav.scrollTo({ top: item.offsetTop - (settingsNav.clientHeight - item.offsetHeight) / 2, behavior: instant ? "auto" : "smooth" });
      }
      $$(".settings-panel").forEach((panelItem) => {
        const on = panelItem.dataset.panel === panel;
        panelItem.classList.toggle("active", on);
        panelItem.classList.remove("slide-r", "slide-l");
        if (on && !instant && from !== to && from >= 0) panelItem.classList.add(to > from ? "slide-r" : "slide-l");
      });
      const panelsBox = $(".settings-panels");
      if (panelsBox) panelsBox.scrollTop = 0;
      if (panel === "platform") showQrIdle();
      else stopAllQr();
      if (panel === "ai" || panel === "ai-api" || panel === "ai-mcp") loadAgentsOverview();
      if (panel === "look") setTimeout(() => window.RadarAppearance?.syncThumbs(true), 40);
      requestAnimationFrame(() => {
        const activePanel = document.querySelector(`.settings-panel[data-panel="${panel}"]`);
        activePanel?.querySelectorAll(".seg[data-for]").forEach((s) => s.offsetWidth && moveThumb(s, ".thumb", ".on", true));
        if (panel === "ai-api" && $("#scoreModeSeg")?.offsetWidth) moveThumb($("#scoreModeSeg"), ".thumb", "button.on", true);
      });
    });
  }

  const mobileTabbar = $("#mobileTabbar");
  if (mobileTabbar) {
    mobileTabbar.addEventListener("click", (event) => {
      const btn = event.target.closest(".mobile-tab");
      if (!btn || !mobileTabbar.contains(btn)) return;
      switchTab(btn.dataset.tab);
    });
  }

  $("#worksSearchForm").addEventListener("submit", startWorksSearch);
  $("#quickCollectBtn").addEventListener("click", startCollect);
  $("#quickRunBtn").addEventListener("click", quickRun);
  $("#quickResult").addEventListener("click", (event) => {
    if (event.target.id === "quickGoLeads") switchTab("leads");
  });
  $("#refreshBtn").addEventListener("click", async (event) => {
    const btn = event.currentTarget;
    if (btn.classList.contains("spinning")) return;
    btn.classList.add("spinning");
    btn.setAttribute("aria-busy", "true");
    const spinStart = performance.now();
    try {
      await loadState();
      const tab = state.activeTab;
      const current = {
        home: () => renderHome(),
        works: () => loadWorks(),
        comments: () => loadComments(),
        leads: () => loadLeads(),
        dm: () => loadDm(),
        monitor: () => loadMonitors(),
        viral: () => Promise.all([fillViralBatches(), loadViralPreview(), loadContentDrafts()]),
      }[tab];
      await Promise.all([
        tab === "works" ? null : loadWorks(),
        tab === "comments" ? null : loadComments(),
        current ? current() : null,
      ]);
      toast("已刷新，登录状态在后台检查");
      // 查登录要拉起浏览器，实测 6–12 秒；不让刷新键陪着一起转，
      // 改成顶栏抖音、小红书两段色点呼吸，查完自己停
      const pills = ["#topbarDy", "#topbarXhs"].map((id) => $(id)).filter(Boolean);
      pills.forEach((p) => p.classList.add("checking"));
      refreshLoginStatus({ force: true }).finally(() => pills.forEach((p) => p.classList.remove("checking")));
    } catch (error) {
      toast(`刷新失败：${error.message}`, "error");
    } finally {
      // 数据回来得太快时至少转满一圈（0.6 秒），不然看着像没点上
      const left = 600 - (performance.now() - spinStart);
      if (left > 0) await new Promise((r) => setTimeout(r, left));
      btn.classList.remove("spinning");
      btn.removeAttribute("aria-busy");
    }
  });

  $("#workSyncFilters").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip[data-synced]");
    if (!chip) return;
    state.workSyncedFilter = chip.dataset.synced || "";
    syncWorkStatCardsUi();
    switchChip(event.currentTarget, chip, () => loadWorks(), $("#worksTbody"));
  });

  $("#workStatCards")?.addEventListener("click", (event) => {
    const card = event.target.closest(".lead-stat-card[data-work-stat]");
    if (!card) return;
    const target = card.dataset.workStat || "";
    state.workSyncedFilter = target;
    state.workPage = 0;
    syncWorkStatCardsUi();
    const chips = $("#workSyncFilters");
    const chip = chips?.querySelector(`.chip[data-synced="${target}"]`);
    if (chips && chip) {
      switchChip(chips, chip, () => loadWorks(), $("#worksTbody"));
    } else {
      loadWorks();
    }
  });

  let workSearchTimer = null;
  $("#workFilterInput").addEventListener("input", (event) => {
    clearTimeout(workSearchTimer);
    workSearchTimer = setTimeout(() => {
      state.workQuery = event.target.value.trim();
      loadWorks();
    }, 250);
  });

  $("#worksTbody").addEventListener("click", (event) => {
    if (event.target.closest("a")) return;
    const del = event.target.closest("[data-del-work]");
    if (del) return void deleteSelectedWorks([del.dataset.delWork]);
    const tr = event.target.closest("tr[data-work-id]");
    if (!tr) return;
    const idx = Number(tr.dataset.workIdx);
    const id = tr.dataset.workId;
    if (event.shiftKey && state.lastWorkIdx !== null) {
      const [s, e] = [Math.min(state.lastWorkIdx, idx), Math.max(state.lastWorkIdx, idx)];
      for (let i = s; i <= e; i++) {
        if (state.works[i]) state.selectedWorkIds.add(state.works[i].id);
      }
    } else {
      if (state.selectedWorkIds.has(id)) state.selectedWorkIds.delete(id);
      else state.selectedWorkIds.add(id);
      state.lastWorkIdx = idx;
    }
    renderWorks();
  });

  $("#checkAllWorks").addEventListener("change", (event) => {
    if (event.target.checked) state.works.forEach((w) => state.selectedWorkIds.add(w.id));
    else state.works.forEach((w) => state.selectedWorkIds.delete(w.id));
    renderWorks();
  });

  $("#collectSelectedBtn").addEventListener("click", () => collectSelectedComments());
  $("#retryFailedWorksBtn").addEventListener("click", () => collectSelectedComments(state.failedWorkIds));
  $("#deleteSelectedWorksBtn")?.addEventListener("click", () => deleteSelectedWorks());
  $("#worksSelCancel")?.addEventListener("click", () => {
    state.selectedWorkIds.clear();
    renderWorks();
  });
  $("#worksSelPage")?.addEventListener("click", () => {
    state.works.forEach((w) => state.selectedWorkIds.add(w.id));
    renderWorks();
  });
  bindPagers(["#worksPagerTop", "#worksPager"], (p) => {
    state.workPage = p;
    loadWorks().then(() => scrollToList($("#view-works .data-table-wrap"), $("#worksToolbar")));
  });
  bindPagers(["#leadPagerTop", "#leadPager"], (p) => {
    state.leadPage = p;
    renderLeads();
    if (state.lastQueueState) renderQueueBanner(state.lastQueueState);
    scrollToList($("#leadList"), $("#leadToolbar"));
  });
  bindCommentPool();

  $("#commentStatusFilters").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    state.commentAiStatus = chip.dataset.aiStatus || "";
    syncCommentStatCardsUi();
    switchChip(event.currentTarget, chip, () => loadComments(), $("#commentsTbody") || $("#commentTbody"));
  });

  $("#commentStatCards")?.addEventListener("click", (event) => {
    const card = event.target.closest(".lead-stat-card[data-comment-stat]");
    if (!card) return;
    const target = card.dataset.commentStat || "";
    state.commentAiStatus = target;
    state.commentPage = 0;
    syncCommentStatCardsUi();
    const chips = $("#commentStatusFilters");
    const chip = chips?.querySelector(`.chip[data-ai-status="${target}"]`);
    if (chips && chip) {
      switchChip(chips, chip, () => loadComments(), $("#commentsTbody") || $("#commentTbody"));
    } else {
      loadComments();
    }
  });

  $("#commentLocFilter").addEventListener("change", (event) => {
    state.commentLoc = event.target.value;
    loadComments();
  });
  $("#commentDaysFilter").addEventListener("change", (event) => {
    state.commentDays = event.target.value;
    loadComments();
  });
  $("#commentPlatformFilter").addEventListener("change", (event) => {
    state.commentPlatform = event.target.value;
    loadComments();
  });
  $("#commentSourceFilter").addEventListener("change", (event) => {
    state.commentSource = event.target.value;
    loadComments();
  });


  $("#openCsvModalBtn").addEventListener("click", openCsvModal);
  $("#csvModal").addEventListener("click", (event) => {
    if (event.target.closest("[data-close-csv]")) closeCsvModal();
  });
  $("#csvFileInput").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    $("#csvTextInput").value = text;
    if (!$("#csvKeyword").value.trim()) {
      $("#csvKeyword").value = file.name.replace(/\.csv$/i, "");
    }
  });
  $("#csvSubmitBtn").addEventListener("click", submitCsvImport);
  $("#runChunkScoreBtn").addEventListener("click", runChunkScore);
  $("#liveCollectScoreBtn")?.addEventListener("click", runChunkScore);
  bindAgentsHub();
  // MCP 接入：按本机路径取配置后复制
  $("#mcpCopyList")?.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-mcp-copy]");
    if (!btn) return;
    const names = {
      prompt: "给 AI 的一段话",
      deployPrompt: "从 GitHub 部署的一段话",
      json: "JSON 配置",
      jsonFullPath: "完整路径版 JSON 配置",
      toml: "Codex 配置",
      claudeCmd: "Claude Code 命令",
    };
    try {
      state.mcpConfig = state.mcpConfig || (await api("/api/mcp/config"));
    } catch (error) {
      toast(`读取接入配置失败：${error.message}`, "error");
      return;
    }
    const text = state.mcpConfig[btn.dataset.mcpCopy] || "";
    const name = names[btn.dataset.mcpCopy] || "";
    if (!text) {
      toast(btn.dataset.mcpCopy === "deployPrompt" ? "package.json 里没写仓库地址（repository），生成不了部署说明" : "这项配置是空的", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      $("#mcpCopyFallback")?.remove();
      toast(`已复制${name}`);
    } catch {
      // 剪贴板不可用（页面没拿到焦点或浏览器限制）时，把内容摆出来让用户手动复制
      let box = $("#mcpCopyFallback");
      if (!box) {
        box = document.createElement("textarea");
        box.id = "mcpCopyFallback";
        box.className = "mcp-copy-fallback";
        box.readOnly = true;
        $("#mcpCopyList").after(box);
      }
      box.value = text;
      box.rows = Math.min(14, text.split("\n").length + 1);
      box.focus();
      box.select();
      toast(`没能自动复制，${name}已显示在下方并选中，按 Ctrl+C 复制`, "warn");
    }
  });
  $("#liveCollectCloseBtn")?.addEventListener("click", () => {
    $("#liveCollectCard").classList.add("hidden");
    state.liveNewIds = new Set();
    renderComments();
  });
  $("#exportLeadsBtn").addEventListener("click", exportLeadsCsv);
  $("#exportSendReportBtn").addEventListener("click", () => {
    window.location.href = "/api/queue/report.csv";
  });
  $("#resumeQueueBtn").addEventListener("click", resumeSendQueue);
  $("#pushLeadsWebhookBtn").addEventListener("click", async () => {
    try {
      const res = await api("/api/notify/webhook", { method: "POST", body: {} });
      toast(`已推送 ${res.sent || 0} 位客户到群机器人（${res.channel || "webhook"}）`);
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("#testWebhookBtn").addEventListener("click", async () => {
    try {
      const res = await api("/api/notify/webhook", {
        method: "POST",
        body: {
          testOnly: true,
          webhookUrl: $("#setWebhookUrl").value.trim(),
          webhookType: $("#setWebhookType").value === "auto" ? "" : $("#setWebhookType").value,
        },
      });
      toast(`测试卡片发送成功（${res.channel}）`);
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("#syncBitableBtn").addEventListener("click", async () => {
    try {
      const res = await api("/api/notify/feishu-bitable", {
        method: "POST",
        body: {
          appId: $("#setFeishuAppId").value.trim(),
          appSecret: $("#setFeishuAppSecret").value.trim(),
          appToken: $("#setFeishuAppToken").value.trim(),
          tableId: $("#setFeishuTableId").value.trim(),
        },
      });
      toast(`同步完成：新增 ${res.created} 条，跳过重复 ${res.skippedDuplicates} 条`);
    } catch (error) {
      toast(error.message, "error");
    }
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

  $("#leadPlatformFilter").addEventListener("change", (event) => {
    state.leadPlatform = event.target.value;
    loadLeads();
  });

  bindQrCards();

  $("#checkXhsBtn").addEventListener("click", async () => {
    try {
      const res = await api("/api/adapters/xhs-mcp/health");
      toast(res.message || (res.ok ? "小红书 MCP 已连通" : "小红书 MCP 未连通"), res.ok ? "normal" : "error");
    } catch (error) {
      toast(error.message, "error");
    }
  });
  if ($("#checkTikhubBtn")) {
    $("#checkTikhubBtn").addEventListener("click", async () => {
      try {
        await saveSettings({ silent: true });
        const res = await api("/api/adapters/tikhub-douyin/health");
        toast(res.message || (res.ok ? "TikHub 已连通" : "TikHub 未连通"), res.ok ? "normal" : "error");
      } catch (error) {
        toast(error.message, "error");
      }
    });
  }

  $("#leadFilters").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    state.leadStatus = chip.dataset.status || "";
    syncLeadStatCardsUi();
    switchChip(event.currentTarget, chip, () => loadLeads(), $("#leadList"));
  });

  $("#leadStatCards")?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-stat-filter]");
    if (!card) return;
    state.leadStatus = card.dataset.statFilter || "";
    syncLeadStatCardsUi();
    loadLeads();
  });

  $("#cancelQueueBtn")?.addEventListener("click", (event) => {
    const btn = event.currentTarget;
    cancelLeadSend(btn.dataset.queueId || "", btn.dataset.leadId || "");
  });
  $("#locateQueueBtn")?.addEventListener("click", (event) => {
    locateLeadCard(event.currentTarget.dataset.leadId || "");
  });
  let queueScrollRaf = 0;
  const onQueueViewportScroll = () => {
    if (queueScrollRaf || state.activeTab !== "leads") return;
    if (!(state.lastQueueState?.queue || []).length) return;
    queueScrollRaf = requestAnimationFrame(() => {
      queueScrollRaf = 0;
      if (state.lastQueueState) renderQueueBanner(state.lastQueueState);
    });
  };
  document.querySelector(".main")?.addEventListener("scroll", onQueueViewportScroll, { passive: true });
  window.addEventListener("scroll", onQueueViewportScroll, { passive: true });

  let searchTimer = null;
  $("#leadSearch").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.leadQuery = event.target.value.trim();
      loadLeads();
    }, 250);
  });

  $("#leadViewToggle")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-view]");
    if (!btn) return;
    state.leadViewMode = btn.dataset.view === "rows" ? "rows" : "cards";
    try {
      localStorage.setItem("aiLeadViewMode", state.leadViewMode);
    } catch {
      /* ignore */
    }
    renderLeads();
  });

  $("#leadList").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-lead-action]");
    if (!button) return;
    onLeadAction(button.dataset.leadAction, button.dataset.id, button);
  });

  $("#leadList").addEventListener("change", async (event) => {
    const textarea = event.target.closest("textarea[data-draft]");
    if (textarea) saveDraft(textarea.dataset.draft, textarea.value, textarea.dataset.draftKind || "dm");
    const sel = event.target.closest("select[data-lead-status]");
    if (sel) {
      try {
        await api(`/api/leads/${sel.dataset.leadStatus}`, { method: "PATCH", body: { status: sel.value } });
        toast(`已改成「${sel.options[sel.selectedIndex].textContent}」`);
        await loadState();
        await loadLeads();
      } catch (error) {
        toast(error.message, "error");
      }
    }
  });

  $("#modalSend").addEventListener("click", confirmSend);
  $("#modalActions").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-send-action]");
    if (!btn) return;
    state.sendAction = btn.dataset.sendAction;
    if (state.currentLead) {
      $("#modalDraft").value = state.sendAction === "reply" ? state.currentLead.replyDraft || state.currentLead.draft || "" : state.currentLead.draft || "";
    }
    renderSendAction();
  });
  $("#modalDryRun").addEventListener("change", renderSendAction);
  // 看板上的「去扫码登记 / 去重扫」
  $("#dmAccountBoard").addEventListener("click", (event) => {
    if (event.target.closest("[data-open-platform]")) openSettingsPanel("platform");
  });
  $("#sendModal").addEventListener("click", (event) => {
    if (event.target.closest("[data-close]")) closeSendModal();
  });
  $("#modalDraft").addEventListener("input", () => {
    if (state.currentLead) state.currentLead.draft = $("#modalDraft").value;
  });

  $("#viralBtn").addEventListener("click", startViral);
  $("#viralBatch").addEventListener("change", loadViralPreview);
  $("#quickRewriteBtn").addEventListener("click", () => runOriginalRewrite());
  $("#viralResult").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-rewrite-name]");
    if (!btn) return;
    runOriginalRewrite({
      templateName: btn.dataset.rewriteName,
      structure: btn.dataset.rewriteStructure || "",
    });
  });
  $("#contentDraftList").addEventListener("click", async (event) => {
    const copyBtn = event.target.closest("button[data-draft-copy]");
    if (copyBtn) {
      const pre = $(`pre[data-draft-body="${copyBtn.dataset.draftCopy}"]`);
      if (pre) {
        try {
          await navigator.clipboard.writeText(pre.textContent || "");
          toast("原创正文已复制");
        } catch {
          toast("浏览器限制了自动复制，请手动选中正文复制", "warn");
        }
      }
      return;
    }
    const delBtn = event.target.closest("button[data-draft-del]");
    if (delBtn) {
      if (!window.confirm("确定删掉这篇原创草稿吗？")) return;
      try {
        await api(`/api/content-drafts/${delBtn.dataset.draftDel}`, { method: "DELETE" });
        toast("草稿已删除");
        await loadContentDrafts();
      } catch (error) {
        toast(error.message, "error");
      }
    }
  });
  const settingsModal = $("#settingsModal");
  if (settingsModal) {
    settingsModal.addEventListener("click", (event) => {
      if (event.target.closest("[data-close-settings]")) closeSettingsModal();
    });
    // 数字步进器：− / + 改的是旁边那个输入框，改完发 change，自动保存照旧
    const syncNumStepper = (input) => {
      const box = input?.closest(".num-stepper");
      if (!box) return;
      const v = Number(input.value);
      box.querySelector('[data-num-step="-1"]').disabled = v <= Number(input.min);
      box.querySelector('[data-num-step="1"]').disabled = v >= Number(input.max);
    };
    settingsModal.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-num-step]");
      if (!btn) return;
      const input = btn.closest(".num-stepper").querySelector("input");
      const lo = Number(input.min) || 0;
      const hi = Number(input.max) || 999;
      const next = Math.max(lo, Math.min(hi, (Number(input.value) || lo) + Number(btn.dataset.numStep)));
      if (String(next) === input.value) return;
      input.value = String(next);
      input.dispatchEvent(new Event("change", { bubbles: true }));
      syncNumStepper(input);
    });
    settingsModal.addEventListener("input", (event) => syncNumStepper(event.target));
    $$(".num-stepper input").forEach(syncNumStepper);
    window.syncNumSteppers = () => $$(".num-stepper input").forEach(syncNumStepper);
    let settingsDebounce = null;
    const scheduleAutoSave = (immediate = false) => {
      clearTimeout(settingsDebounce);
      if (immediate) {
        saveSettings({ silent: false });
      } else {
        setAutoSaveHint("输入中…", "saving");
        settingsDebounce = setTimeout(() => saveSettings({ silent: false }), 450);
      }
    };
    // 地址或模式变了，「接入 Magpie」按钮和模型框的形态要跟着变
    const syncMagpieOn = (el) => {
      if (el.id === "setApiBase" || el.id === "setAiMode") renderMagpieUi();
    };
    settingsModal.addEventListener("input", (event) => {
      const el = event.target;
      if (!el || !el.id || !el.id.startsWith("set")) return;
      syncMagpieOn(el);
      scheduleAutoSave(false);
    });
    settingsModal.addEventListener("change", (event) => {
      const el = event.target;
      if (!el || !el.id || !el.id.startsWith("set")) return;
      syncMagpieOn(el);
      scheduleAutoSave(true);
    });
  }
  const apiModelSelect = $("#apiModelSelect");
  if (apiModelSelect) {
    // 选中即写入设置并生效，不需要再点按钮
    apiModelSelect.addEventListener("change", () => {
      const value = apiModelSelect.value;
      if (!value) return;
      $("#setApiModel").value = value;
      saveSettings({ silent: true });
      renderModelField();
    });
  }
  $("#addMonitorBtn").addEventListener("click", addMonitor);
  $("#scriptGenBtn").addEventListener("click", generateScript);
  if ($("#magpieProbeBtn")) $("#magpieProbeBtn").addEventListener("click", () => probeMagpie({ manual: true }));
  if ($("#magpieApplyBtn")) $("#magpieApplyBtn").addEventListener("click", applyMagpie);
  if ($("#readModelsBtn")) $("#readModelsBtn").addEventListener("click", readApiModels);
  bindScoreModels();
  bindReasoningEffortSeg();
  bindBusiness();
  bindAiFallbackSeg();
  $("#homeQuick").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-home-go]");
    if (btn) switchTab(btn.dataset.homeGo);
  });
  $("#dmResumeBtn").addEventListener("click", async () => {
    try {
      await api("/api/queue/resume", { method: "POST" });
      toast("已解除熔断，队列恢复执行");
      await loadDm();
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("#dmPauseBtn").addEventListener("click", async () => {
    try {
      await api("/api/queue/pause", { method: "POST", body: { reason: "已手动暂停队列" } });
      toast("队列已暂停");
      await loadDm();
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("#monitorsTbody").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-mon-action]");
    if (!btn || btn.disabled) return;
    onMonitorAction(btn.dataset.monAction, btn.dataset.id, btn.dataset.enabled, btn);
  });
  // 开关：先让拨钮弹过去，再调接口；接口失败时 loadMonitors 会把开关还原
  $("#monitorsTbody").addEventListener("change", (event) => {
    const sw = event.target.closest("input[data-mon-toggle]");
    if (!sw) return;
    onMonitorAction("toggle", sw.dataset.monToggle, sw.dataset.enabled);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      // 扫码弹窗 / 掉登录提醒弹窗在最上层：优先关闭
      if ($("#sendAuthModal") && !$("#sendAuthModal").classList.contains("hidden")) {
        closeSendAuthModal(true);
        return;
      }
      if (!$("#acctQrModal").classList.contains("hidden")) {
        closeAcctQr();
        return;
      }
      if (!$("#sendModal").classList.contains("hidden")) closeSendModal();
      if (!$("#csvModal").classList.contains("hidden")) closeCsvModal();
      if ($("#settingsModal") && !$("#settingsModal").classList.contains("hidden")) closeSettingsModal();
    }
  });
}

async function boot() {
  bindEvents();
  initCustomSelects();
  initSegSelects();
  initCollectFilters();
  initBatchDrop();
  try {
    await loadState();
    await Promise.all([loadWorks(), loadComments()]);
    refreshXhsStatus();
    const initial = location.hash.replace("#", "");
    const valid = ["home", "works", "comments", "dm", "script", "monitor", "leads", "quick", "viral", "settings", "help", "collect"];
    switchTab(valid.includes(initial) ? initial : "home");
    refreshAllThumbs();
  } catch (error) {
    toast(humanizeError(error, "连不上本地服务，请双击「启动获客雷达.bat」重新启动后台"), "error");
  }
}

boot();

/* ---------------- 右侧 AI 对话面板 ---------------- */

function appendAiMessage(role, text, tone = "") {
  const body = $("#aiBody");
  if (!body) return;
  const node = document.createElement("div");
  node.className = `ai-msg ${role === "user" ? "ai-msg-user" : "ai-msg-ai"}${tone ? ` ${tone}` : ""}`;
  const p = document.createElement("p");
  p.textContent = text;
  node.appendChild(p);
  body.appendChild(node);
  body.scrollTop = body.scrollHeight;
  return node;
}

function bindAiPanel() {
  const panel = $("#aiPanel");
  const collapseBtn = $("#aiCollapseBtn");
  if (!panel || !collapseBtn) return;
  // 宽屏（>1280）AI 面板占右侧一栏；窄一些时改成右侧浮层，默认收成右下角圆按钮，不挤主内容
  const compactMq = window.matchMedia("(max-width: 1280px)");
  const keyFor = () => (compactMq.matches ? "aiLeadPanelCollapsedCompact" : "aiLeadPanelCollapsed");
  const appShell = document.querySelector(".app");
  let aiMoveTimer = 0;
  const applyCollapsed = (collapsed, persist = true, animate = true) => {
    clearTimeout(aiMoveTimer);
    if (appShell) {
      if (!animate) {
        appShell.classList.add("ai-instant");
      } else {
        appShell.classList.remove("ai-instant");
        appShell.classList.add("ai-moving");
      }
    }
    panel.classList.toggle("collapsed", collapsed);
    if (appShell) appShell.classList.toggle("ai-collapsed", collapsed);
    const label = collapsed ? "打开 AI 助手" : "收起面板";
    collapseBtn.title = label;
    collapseBtn.setAttribute("aria-label", label);
    if (appShell) {
      if (!animate) {
        requestAnimationFrame(() => appShell.classList.remove("ai-instant"));
      } else {
        aiMoveTimer = setTimeout(() => {
          appShell.classList.remove("ai-moving");
          if (typeof refreshAllThumbs === "function") refreshAllThumbs();
        }, 340);
      }
    }
    if (!persist) return;
    try {
      localStorage.setItem(keyFor(), collapsed ? "1" : "0");
    } catch {}
  };
  const restore = () => {
    let saved = null;
    try {
      saved = localStorage.getItem(keyFor());
    } catch {}
    applyCollapsed(saved === null ? compactMq.matches : saved === "1", false, false);
  };
  restore();
  compactMq.addEventListener?.("change", restore);
  collapseBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    applyCollapsed(!panel.classList.contains("collapsed"));
  });
  // 收起后整栏消失，从顶栏右边的「AI 助手」打开
  $("#aiOpenBtn")?.addEventListener("click", (event) => {
    event.stopPropagation();
    applyCollapsed(false);
    setTimeout(() => $("#aiInput")?.focus({ preventScroll: true }), 340);
  });
  // 浮层模式下：点面板外面或按 Esc 收起
  document.addEventListener("click", (event) => {
    if (!compactMq.matches || panel.classList.contains("collapsed")) return;
    if (panel.contains(event.target) || event.target.closest(".modal")) return;
    applyCollapsed(true);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !compactMq.matches || panel.classList.contains("collapsed")) return;
    if (document.querySelector(".modal:not(.hidden)")) return;
    applyCollapsed(true);
  });
  // 发送、停止、插一句、权限档位在 ai-run.js 里绑定
}

bindAiPanel();
