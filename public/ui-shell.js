/* ============================================================
   整站外壳交互（苹果极简风侧栏、抽屉、全局搜索与液态反馈）
   侧栏收展 / 窄屏抽屉 / AI 栏拖宽 / Ctrl+K 搜索 / 磨砂提示 /
   耗时按钮的液态进度与完成闪绿 / AI 输入框自动长高
   依赖 app.js 里的全局函数：switchTab、openSettingsModal、moveThumb、refreshAllThumbs
   ============================================================ */
(() => {
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => [...r.querySelectorAll(s)];
  const app = q(".app");
  const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const syncNavThumb = () => {
    const nav = q("#nav");
    if (nav && typeof moveThumb === "function") moveThumb(nav, ".thumb", ".active", true);
    if (typeof refreshAllThumbs === "function") refreshAllThumbs();
  };

  /* ---------- 侧栏收展：先 90ms 淡出文字，再 320ms 改宽，期间关毛玻璃 ---------- */
  const collapseBtn = q("#sideCollapseBtn");
  const setMini = (mini, persist = true) => {
    app.classList.add("side-moving");
    app.classList.toggle("side-mini", mini);
    if (collapseBtn) {
      const label = mini ? "展开侧栏" : "收起侧栏";
      collapseBtn.title = label;
      collapseBtn.setAttribute("aria-label", label);
    }
    if (persist) store.set("aiLeadSideMini", mini ? "1" : "0");
    setTimeout(() => { app.classList.remove("side-moving"); syncNavThumb(); }, 340);
  };
  if (store.get("aiLeadSideMini") === "1") setMini(true, false);
  // 宽屏：收起 / 展开（按钮就是左上角 logo，两种状态在同一个点）；窄屏抽屉里点它就是关抽屉
  const narrow = window.matchMedia("(max-width: 720px)");
  collapseBtn?.addEventListener("click", () => {
    if (narrow.matches) { app.classList.remove("side-open"); return; }
    setMini(!app.classList.contains("side-mini"));
  });
  // 收起后导航只剩图标，用 title 当提示
  qa(".nav-item").forEach((item) => {
    if (!item.title) item.title = item.querySelector("span")?.textContent.trim() || "";
  });

  /* ---------- 窄屏抽屉 ---------- */
  const setDrawer = (open) => app.classList.toggle("side-open", open);
  q("#menuBtn")?.addEventListener("click", () => setDrawer(true));
  q("#sideMask")?.addEventListener("click", () => setDrawer(false));
  q("#nav")?.addEventListener("click", (e) => { if (e.target.closest(".nav-item")) setDrawer(false); });

  /* ---------- AI 栏中缝拖宽（宽屏三栏时才有） ---------- */
  const resizer = q("#aiResizer");
  const panel = q("#aiPanel");
  const savedW = Number(store.get("aiLeadChatW"));
  if (savedW >= 300 && savedW <= 560) app.style.setProperty("--chat-w", `${savedW}px`);
  resizer?.addEventListener("pointerdown", (e) => {
    if (panel.classList.contains("collapsed")) return;
    e.preventDefault();
    app.classList.add("dragging");
    resizer.setPointerCapture(e.pointerId);
    let w = panel.offsetWidth;
    const move = (ev) => {
      w = Math.max(300, Math.min(560, window.innerWidth - ev.clientX - 10));
      app.style.setProperty("--chat-w", `${w}px`);
    };
    const up = () => {
      app.classList.remove("dragging");
      resizer.removeEventListener("pointermove", move);
      store.set("aiLeadChatW", String(Math.round(w)));
      syncNavThumb();
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up, { once: true });
    resizer.addEventListener("pointercancel", up, { once: true });
  });
  resizer?.addEventListener("dblclick", () => {
    if (panel.classList.contains("collapsed")) return;
    app.style.setProperty("--chat-w", "350px");
    store.set("aiLeadChatW", "350");
    setTimeout(syncNavThumb, 340);
  });

  /* ---------- AI 输入框自动长高 ---------- */
  const aiInput = q("#aiInput");
  const grow = () => { aiInput.style.height = "auto"; aiInput.style.height = `${Math.min(120, aiInput.scrollHeight)}px`; };
  aiInput?.addEventListener("input", grow);
  q("#aiSendBtn")?.addEventListener("click", () => setTimeout(grow));
  aiInput?.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) setTimeout(grow); });

  /* ---------- 弹窗通用：先落 DOM 再浮起已在 app.js；这里只补点背景关闭 ---------- */

  /* ---------- Ctrl+K 搜索（Spotlight） ---------- */
  const spot = document.createElement("div");
  spot.className = "spot";
  spot.innerHTML = `<div class="spot-bg" data-spot-close></div>
    <div class="spot-card" role="dialog" aria-modal="true" aria-label="搜索页面和操作">
      <div class="spot-in"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>
        <input id="spotInput" type="text" autocomplete="off" placeholder="搜页面或操作，比如「客户」「挑客户」" /><kbd>Esc</kbd></div>
      <div class="spot-list" id="spotList" role="listbox"></div>
    </div>`;
  document.body.appendChild(spot);
  const clickIf = (sel) => { const el = q(sel); if (el && !el.disabled) el.click(); };
  const later = (fn) => setTimeout(fn, 320);
  const pages = qa(".nav-item[data-tab]").map((n) => [n.querySelector("span")?.textContent.trim(), "页面", () => switchTab(n.dataset.tab)]);
  const ACTIONS = [
    ["搜作品", "操作", () => { switchTab("works"); later(() => q("#keywordInput")?.focus()); }],
    ["一步快扫", "操作", () => { switchTab("works"); later(() => q("#keywordInput")?.focus()); }],
    ["AI 分片挑客户", "操作", () => { switchTab("comments"); later(() => clickIf("#runChunkScoreBtn")); }],
    ["导出线索 CSV", "操作", () => { switchTab("leads"); later(() => clickIf("#exportLeadsBtn")); }],
    ["新增评论监控", "操作", () => { switchTab("monitor"); later(() => q("#monTarget")?.focus()); }],
    ["发送规则", "设置", () => openSettingsModal("send")],
    ["免密钥 AI（扫码/本地）", "设置", () => openSettingsModal("ai")],
    ["API 密钥与多模型打分", "设置", () => openSettingsModal("ai-api")],
    ["MCP 外部 AI 接入", "设置", () => openSettingsModal("ai-mcp")],
    ["界面外观", "设置", () => openSettingsModal("look")],
    ["切换深浅色", "操作", () => q("#themeToggle")?.click()],
    ["刷新数据", "操作", () => q("#refreshBtn")?.click()],
  ];
  const ALL = [...pages.filter((p) => p[0]), ...ACTIONS];
  let hits = ALL, sel = 0, closeT;
  const ICON = {
    页面: '<rect x="4" y="4" width="16" height="16" rx="3"/>',
    操作: '<path d="M13 3 4 14h7l-1 7 9-11h-7z"/>',
    设置: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2"/>',
  };
  const renderSpot = () => {
    const kw = q("#spotInput").value.trim().toLowerCase();
    hits = ALL.filter((h) => !kw || h[0].toLowerCase().includes(kw));
    sel = Math.min(sel, Math.max(0, hits.length - 1));
    q("#spotList").innerHTML = hits.length
      ? hits.map((h, i) => `<div class="spot-item${i === sel ? " on" : ""}" role="option" aria-selected="${i === sel}" data-si="${i}"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICON[h[1]]}</svg><span>${h[0]}</span><small>${h[1]}</small></div>`).join("")
      : '<div class="spot-empty">没有匹配项</div>';
  };
  const openSpot = () => {
    clearTimeout(closeT);
    q("#spotInput").value = "";
    sel = 0;
    renderSpot();
    spot.classList.add("mounted");
    void spot.offsetWidth; // 先落 DOM 并强制排版，再加 show 才有浮起过渡
    spot.classList.add("show");
    setTimeout(() => q("#spotInput").focus(), 30);
  };
  const closeSpot = () => {
    if (!spot.classList.contains("mounted")) return;
    spot.classList.remove("show");
    clearTimeout(closeT);
    closeT = setTimeout(() => spot.classList.remove("mounted"), 190);
  };
  const runSpot = (i) => { const h = hits[i]; if (!h) return; closeSpot(); setDrawer(false); h[2](); };
  q("#spotlightBtn")?.addEventListener("click", openSpot);
  spot.addEventListener("click", (e) => {
    if (e.target.closest("[data-spot-close]")) return closeSpot();
    const it = e.target.closest("[data-si]");
    if (it) runSpot(Number(it.dataset.si));
  });
  q("#spotInput").addEventListener("input", () => { sel = 0; renderSpot(); });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      spot.classList.contains("show") ? closeSpot() : openSpot();
      return;
    }
    if (!spot.classList.contains("mounted")) return;
    if (e.key === "Escape") { e.stopPropagation(); closeSpot(); }
    else if (e.key === "ArrowDown" && hits.length) { e.preventDefault(); sel = (sel + 1) % hits.length; renderSpot(); }
    else if (e.key === "ArrowUp" && hits.length) { e.preventDefault(); sel = (sel - 1 + hits.length) % hits.length; renderSpot(); }
    else if (e.key === "Enter") { e.preventDefault(); runSpot(sel); }
  }, true);

  /* ---------- 磨砂 Tooltip：接管带 title 的图标按钮和侧栏收起后的导航 ---------- */
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.setAttribute("role", "tooltip");
  document.body.appendChild(tip);
  let tipEl = null, tipT;
  const TIP_SEL = ".icon-btn[title], .topbar [title], .side-collapse, .st-group button, .lead-score[title], .app.side-mini .nav-item[title], .ai-send";
  const hideTip = () => {
    clearTimeout(tipT);
    tip.classList.remove("show");
    if (tipEl && tipEl.dataset.tipTitle) { tipEl.title = tipEl.dataset.tipTitle; delete tipEl.dataset.tipTitle; }
    tipEl = null;
  };
  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest(TIP_SEL);
    if (!t || t === tipEl) return;
    hideTip();
    const text = t.title || t.getAttribute("aria-label");
    if (!text) return;
    tipEl = t;
    t.dataset.tipTitle = t.title; // 先拿走原生 title，免得系统提示和磨砂提示叠在一起
    t.title = "";
    tipT = setTimeout(() => {
      if (tipEl !== t) return;
      tip.textContent = text;
      const r = t.getBoundingClientRect();
      const side = t.closest(".app.side-mini .nav") || (t.matches(".side-collapse") && app.classList.contains("side-mini"));
      const left = side ? r.right + 10 : r.left + r.width / 2 - tip.offsetWidth / 2;
      const top = side ? r.top + r.height / 2 - tip.offsetHeight / 2 : r.bottom + 8;
      tip.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, left))}px`;
      tip.style.top = `${Math.max(8, Math.min(window.innerHeight - tip.offsetHeight - 8, top))}px`;
      tip.classList.add("show");
    }, 320);
  });
  document.addEventListener("mouseout", (e) => {
    if (!tipEl) return;
    if (e.relatedTarget && tipEl.contains(e.relatedTarget)) return; // 移到按钮内部图标不算离开
    if (e.target.closest(TIP_SEL) !== tipEl) return;
    hideTip();
  });
  document.addEventListener("pointerdown", hideTip, true);
  window.addEventListener("scroll", () => { if (tip.classList.contains("show")) hideTip(); }, { passive: true, capture: true });

  /* ---------- 耗时按钮：点了以后变禁用 = 正在跑，显示液态进度 + 白色圆环；跑完闪绿 ---------- */
  const BTN_SEL = ".primary-btn, .ghost-btn, .mini-btn";
  let lastClicked = null, lastClickAt = 0;
  document.addEventListener("click", (e) => {
    const b = e.target.closest(BTN_SEL);
    if (b) { lastClicked = b; lastClickAt = performance.now(); }
  }, true);
  let lastErrorAt = 0;
  const toastEl = q("#toast");
  if (toastEl) {
    new MutationObserver(() => {
      if (!toastEl.classList.contains("hidden") && toastEl.classList.contains("error")) lastErrorAt = performance.now();
    }).observe(toastEl, { attributes: true, attributeFilter: ["class"] });
  }
  new MutationObserver((records) => {
    for (const r of records) {
      const b = r.target;
      if (!b.matches || !b.matches(BTN_SEL) || b.classList.contains("is-done")) continue;
      if (b.disabled && !b.classList.contains("busy")) {
        if (b !== lastClicked || performance.now() - lastClickAt > 1500) continue;
        b.classList.add("busy");
        b.dataset.busyAt = String(performance.now());
      } else if (!b.disabled && b.classList.contains("busy")) {
        b.classList.remove("busy");
        const ranLong = performance.now() - Number(b.dataset.busyAt || 0) > 400;
        const failed = performance.now() - lastErrorAt < 2500;
        delete b.dataset.busyAt;
        if (ranLong && !failed && !reduce()) {
          b.classList.add("flash-done");
          setTimeout(() => b.classList.remove("flash-done"), 850);
        }
      }
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });

  /* ---------- 作品页同屏只留一个实心主按钮：没选作品时「采集已选」退成淡雾主色 ---------- */
  const selCount = q("#selectedWorkCount");
  const collectBtn = q("#collectSelectedBtn");
  if (selCount && collectBtn) {
    const syncCollect = () => collectBtn.classList.toggle("is-idle", (Number(selCount.textContent) || 0) === 0);
    new MutationObserver(syncCollect).observe(selCount, { childList: true, characterData: true, subtree: true });
    syncCollect();
  }

  /* ---------- 窗口失焦柔和退灰（macOS 激活态，延时防误闪） ---------- */
  window.addEventListener("blur", () => {
    setTimeout(() => { if (!document.hasFocus()) document.body.classList.add("win-inactive"); }, 60);
  });
  window.addEventListener("focus", () => document.body.classList.remove("win-inactive"));

  /* ---------- 宽度变化后滑块重新对位（仅宽度真变才重算，不打断切页滑动） ---------- */
  const mainEl = q(".main");
  const navEl = q("#nav");
  if (mainEl) {
    let lastMainW = Math.round(mainEl.getBoundingClientRect().width);
    new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width || 0);
      if (!w || w === lastMainW) return;
      lastMainW = w;
      if (typeof moveThumb === "function") {
        qa(".chips", mainEl).forEach((box) => moveThumb(box, ".thumb", ".active", true));
        qa(".seg[data-for]", mainEl).forEach((seg) => seg.offsetWidth && moveThumb(seg, ".thumb", ".on", true));
      }
    }).observe(mainEl);
  }
  if (navEl) {
    let lastNavW = Math.round(navEl.getBoundingClientRect().width);
    new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width || 0);
      if (!w || w === lastNavW) return;
      lastNavW = w;
      if (typeof moveThumb === "function") moveThumb(navEl, ".thumb", ".nav-item.active", true);
    }).observe(navEl);
  }
})();
