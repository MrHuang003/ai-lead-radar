/* ============================================================
   全站外观引擎（苹果极简风主题、毛玻璃材质、微动效与字号缩放）
   - 18 套主题：6 套浅色 × 3 档护眼亮度 + 12 套暗夜护眼莫兰迪（2 底色 × 6 点缀）
   - 4 档 macOS 毛玻璃材质：纯净实色 / 轻柔 / 标准（默认）/ 通透 + 三色联动光斑
   - 7 档焦点胶囊微动效 + 5 档全站字体大小缩放
   - 切主题圆形扩散动画（ViewTransition）+ 本地持久化和首屏防闪白缓存
   ============================================================ */
(() => {
  const STORAGE_KEY = "aiLeadAppearance";
  const LEGACY_THEME_KEY = "aiLeadTheme";

  const DARK_BASES = {
    deep: { id: "deep", name: "深空碳黑", bg: "#0e1014", card: "#181b21", inner: "#22262f", sideBg: "rgba(20,23,28,.92)", muted: "#a6adb9" },
    soft: { id: "soft", name: "柔和炭灰", bg: "#15181e", card: "#222630", inner: "#282d38", sideBg: "rgba(27,31,39,.92)", muted: "#9aa3b2" },
  };

  const DARK_ACCENTS = [
    { key: "blue",  name: "哑光雾蓝", desc: "低饱和莫兰迪雾蓝，沉稳不刺眼", accent: "#4e7fb5", accentTint: "rgba(78,127,181,.18)" },
    { key: "green", name: "哑光苔绿", desc: "低饱和苔藓森林绿，夜间最护眼", accent: "#468566", accentTint: "rgba(70,133,102,.18)" },
    { key: "paper", name: "哑光暖茶", desc: "低饱和暖茶琥珀色，低蓝光久看不累", accent: "#a87e4f", accentTint: "rgba(168,126,79,.18)" },
    { key: "iris",  name: "哑光灰紫", desc: "低饱和雾面薰衣紫，安静高级感", accent: "#7a78b5", accentTint: "rgba(122,120,181,.18)" },
    { key: "sea",   name: "哑光灰青", desc: "低饱和海盐雾青蓝，通透柔和", accent: "#4a859e", accentTint: "rgba(74,133,158,.18)" },
    { key: "teal",  name: "哑光松烟", desc: "低饱和松烟青翠色，柔和零疲劳", accent: "#45877e", accentTint: "rgba(69,135,126,.18)" },
  ];

  const UI_THEMES = [
    {
      id: "cloud", name: "苹果云白", desc: "极浅冷灰底＋苹果蓝点缀",
      chip: ["#f5f5f7", "#0071e3"],
      vars: { bg: "#f5f5f7", card: "#ffffff", inner: "#f2f2f5", ink: "#1d1d1f", muted: "#6e6e73", accent: "#0071e3", accentTint: "#e6f0fc", mLine: "rgba(0,0,0,.07)" },
    },
    {
      id: "green", name: "薄荷护眼", desc: "极淡薄荷雾白底，森林绿护眼",
      chip: ["#eff5f1", "#246b45"],
      vars: { bg: "#eff5f1", card: "#ffffff", inner: "#edf3ef", ink: "#15291d", muted: "#526a5c", accent: "#246b45", accentTint: "#e3f2e9", mLine: "rgba(21,41,29,.07)" },
    },
    {
      id: "paper", name: "暖纸米白", desc: "纸墨温润米白底，暖琥珀久看不累",
      chip: ["#f6f3ec", "#b85d19"],
      vars: { bg: "#f6f3ec", card: "#fffdf9", inner: "#f2ede3", ink: "#26211b", muted: "#6b6052", accent: "#b85d19", accentTint: "#faece0", mLine: "rgba(42,32,20,.07)" },
    },
    {
      id: "iris", name: "暮光薰衣", desc: "极浅雾紫灰底，苹果靛紫效率感",
      chip: ["#f4f3f9", "#5e5ce6"],
      vars: { bg: "#f4f3f9", card: "#ffffff", inner: "#efedf7", ink: "#1d1c29", muted: "#5e5c73", accent: "#5e5ce6", accentTint: "#ececfe", mLine: "rgba(30,28,56,.07)" },
    },
    {
      id: "sea", name: "海盐晴蓝", desc: "冰川雾蓝底，深海蓝理性通透",
      chip: ["#f0f5fa", "#0a66d1"],
      vars: { bg: "#f0f5fa", card: "#ffffff", inner: "#eaf1f8", ink: "#142333", muted: "#52687e", accent: "#0a66d1", accentTint: "#e4effc", mLine: "rgba(20,40,68,.07)" },
    },
    {
      id: "teal", name: "松烟青瓷", desc: "极淡青瓷雾白底，松烟青翠耐看",
      chip: ["#eef6f5", "#1f7a70"],
      vars: { bg: "#eef6f5", card: "#ffffff", inner: "#e7f2f0", ink: "#132927", muted: "#4d6b68", accent: "#1f7a70", accentTint: "#dff2ef", mLine: "rgba(19,41,39,.07)" },
    },
    ...[DARK_BASES.deep, DARK_BASES.soft].flatMap((b) =>
      DARK_ACCENTS.map((a) => ({
        id: b.id === "deep" ? (a.key === "blue" ? "dark" : `dark-${a.key}`) : `soft-${a.key}`,
        name: `${b.name} · ${a.name}`,
        shortName: a.name,
        desc: a.desc,
        chip: [b.bg, a.accent],
        dark: true,
        darkBase: b.id,
        darkAccent: a.key,
        vars: {
          bg: b.bg, card: b.card, inner: b.inner, ink: "#f0f2f7", muted: b.muted,
          accent: a.accent, accentTint: a.accentTint, mLine: "rgba(255,255,255,.08)",
        },
      })),
    ),
  ];

  const LIGHT_TONES = {
    standard: { bgK: 0.95, cardMix: 0.35, cardK: 0.985, innerK: 0.955 },
    soft:     { bgK: 0.89, cardMix: 0.50, cardK: 0.955, innerK: 0.905 },
    eye:      { bgK: 0.84, cardMix: 0.58, cardK: 0.915, innerK: 0.855 },
  };

  const VALID_GLASS = ["solid", "soft", "standard", "vivid"];
  const VALID_CAP = ["none", "rim", "pulse", "sheen", "edge", "aurora", "breath"];
  const VALID_TONE = ["standard", "soft", "eye"];
  const VALID_FONT = ["compact", "standard", "comfort", "large", "xlarge"];

  const GLASS_LABELS = { solid: "纯净实色", soft: "轻柔毛玻璃", standard: "标准毛玻璃", vivid: "通透毛玻璃" };
  const CAP_LABELS = { none: "纯净静止", rim: "虹彩流边", pulse: "灵动脉冲", sheen: "镜面斜扫", edge: "镜面棱线", aurora: "液态极光", breath: "心跳光晕" };
  const TONE_LABELS = { standard: "标准", soft: "柔和", eye: "护眼灰" };
  const FONT_LABELS = { compact: "紧凑 92%", standard: "标准 100%", comfort: "舒适 106%", large: "大号 112%", xlarge: "特大 118%" };

  const hex2rgb = (h) => {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgb2hex = (a) => "#" + a.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const scaleHex = (h, k) => rgb2hex(hex2rgb(h).map((v) => v * k));
  const mixHex = (a, b, t) => {
    const x = hex2rgb(a);
    const y = hex2rgb(b);
    return rgb2hex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t));
  };
  const resolveLightVars = (tv, tone) => {
    const L = LIGHT_TONES[tone] || LIGHT_TONES.eye;
    return {
      ...tv,
      bg: scaleHex(tv.bg, L.bgK),
      card: scaleHex(mixHex(tv.card, tv.bg, L.cardMix), L.cardK),
      inner: scaleHex(tv.inner, L.innerK),
    };
  };

  const reduceMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function loadState() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"); } catch {}
    let legacyDark = false;
    try { legacyDark = localStorage.getItem(LEGACY_THEME_KEY) === "dark"; } catch {}
    const defTheme = legacyDark ? "dark" : "cloud";
    const theme = UI_THEMES.some((x) => x.id === saved?.theme) ? saved.theme : defTheme;
    const tObj = UI_THEMES.find((x) => x.id === theme) || UI_THEMES[0];
    return {
      theme,
      lastLight: UI_THEMES.some((x) => x.id === saved?.lastLight && !x.dark) ? saved.lastLight : (tObj.dark ? "cloud" : theme),
      lastDark: UI_THEMES.some((x) => x.id === saved?.lastDark && x.dark) ? saved.lastDark : (tObj.dark ? theme : "dark"),
      lightTone: VALID_TONE.includes(saved?.lightTone) ? saved.lightTone : "eye",
      darkBase: saved?.darkBase === "soft" ? "soft" : (tObj.darkBase || "deep"),
      glass: VALID_GLASS.includes(saved?.glass) ? saved.glass : "standard",
      capAnim: VALID_CAP.includes(saved?.capAnim) ? saved.capAnim : "rim",
      fontSize: VALID_FONT.includes(saved?.fontSize) ? saved.fontSize : "standard",
    };
  }

  const state = loadState();
  let uiBound = false;

  function computeThemeVars(themeObj) {
    return themeObj.dark ? themeObj.vars : resolveLightVars(themeObj.vars, state.lightTone);
  }

  function persistState(themeObj, tv) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        ...state,
        dark: !!themeObj.dark,
        vars: tv,
      }));
      localStorage.setItem(LEGACY_THEME_KEY, themeObj.dark ? "dark" : "light");
    } catch {}
  }

  function applyDomVars(themeObj, tv) {
    const root = document.documentElement;
    root.classList.toggle("theme-dark", !!themeObj.dark);
    root.dataset.theme = themeObj.id;
    root.dataset.lightTone = state.lightTone;
    root.dataset.glass = state.glass;
    root.dataset.capAnim = state.capAnim;
    root.dataset.fontSize = state.fontSize;
    const pairs = [
      ["--bg", tv.bg], ["--card", tv.card], ["--inner", tv.inner],
      ["--ink", tv.ink], ["--t1", tv.ink], ["--muted", tv.muted], ["--t2", tv.muted],
      ["--accent", tv.accent], ["--accent-tint", tv.accentTint], ["--m-line", tv.mLine],
      ["--cream", tv.inner],
    ];
    for (const [k, v] of pairs) root.style.setProperty(k, v);
  }

  function notify(msg) {
    if (typeof window.toast === "function") window.toast(msg);
  }

  function applyTheme(themeId, ev, silent = false) {
    const next = UI_THEMES.find((x) => x.id === themeId) || UI_THEMES[0];
    const doApply = () => {
      state.theme = next.id;
      if (next.dark) {
        state.lastDark = next.id;
        state.darkBase = next.darkBase;
      } else {
        state.lastLight = next.id;
      }
      const tv = computeThemeVars(next);
      applyDomVars(next, tv);
      persistState(next, tv);
      renderDarkGrid();
      syncUi(false);
    };

    if (ev && !reduceMotion() && typeof document.startViewTransition === "function") {
      try {
        const x = typeof ev.clientX === "number" ? ev.clientX : window.innerWidth / 2;
        const y = typeof ev.clientY === "number" ? ev.clientY : window.innerHeight / 2;
        const endR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        const vt = document.startViewTransition(doApply);
        vt.ready
          .then(() => {
            document.documentElement.animate(
              { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endR}px at ${x}px ${y}px)`] },
              { duration: 520, easing: "cubic-bezier(.22, 1, .36, 1)", pseudoElement: "::view-transition-new(root)" },
            );
          })
          .catch(() => {});
        if (!silent) notify(`已切换配色：${next.name}`);
        return;
      } catch {}
    }
    doApply();
    if (!silent) notify(`已切换配色：${next.name}`);
  }

  function toggleLightDark(ev) {
    const isDark = document.documentElement.classList.contains("theme-dark");
    applyTheme(isDark ? state.lastLight : state.lastDark, ev, true);
  }

  function applyLightTone(tone) {
    state.lightTone = VALID_TONE.includes(tone) ? tone : "eye";
    const cur = UI_THEMES.find((x) => x.id === state.theme) || UI_THEMES[0];
    const tv = computeThemeVars(cur);
    applyDomVars(cur, tv);
    persistState(cur, tv);
    syncUi(false);
    notify(`浅色护眼档：${TONE_LABELS[state.lightTone]}`);
  }

  function applyGlass(level) {
    state.glass = VALID_GLASS.includes(level) ? level : "standard";
    const cur = UI_THEMES.find((x) => x.id === state.theme) || UI_THEMES[0];
    const tv = computeThemeVars(cur);
    applyDomVars(cur, tv);
    persistState(cur, tv);
    syncUi(false);
    notify(`界面材质：${GLASS_LABELS[state.glass]}`);
  }

  function applyCapAnim(mode) {
    state.capAnim = VALID_CAP.includes(mode) ? mode : "rim";
    const cur = UI_THEMES.find((x) => x.id === state.theme) || UI_THEMES[0];
    const tv = computeThemeVars(cur);
    applyDomVars(cur, tv);
    persistState(cur, tv);
    syncUi(false);
    notify(`焦点微动效：${CAP_LABELS[state.capAnim]}`);
  }

  function applyFontSize(size) {
    state.fontSize = VALID_FONT.includes(size) ? size : "standard";
    const cur = UI_THEMES.find((x) => x.id === state.theme) || UI_THEMES[0];
    const tv = computeThemeVars(cur);
    applyDomVars(cur, tv);
    persistState(cur, tv);
    syncUi(false);
    if (typeof window.refreshAllThumbs === "function") setTimeout(() => window.refreshAllThumbs(), 60);
    notify(`字体大小：${FONT_LABELS[state.fontSize]}`);
  }

  function syncSegThumb(segId, instant) {
    const seg = document.getElementById(segId);
    if (!seg || !seg.offsetParent) return;
    const act = seg.querySelector("button.on");
    if (!act) return;
    let th = seg.querySelector(":scope > .seg-thumb");
    if (!th) {
      th = document.createElement("span");
      th.className = "seg-thumb";
      th.setAttribute("aria-hidden", "true");
      th.style.transition = "none";
      seg.insertBefore(th, seg.firstChild);
      instant = true;
    }
    if (instant) th.style.transition = "none";
    th.style.width = `${act.offsetWidth}px`;
    th.style.height = `${act.offsetHeight}px`;
    th.style.transform = `translate3d(${act.offsetLeft}px, ${act.offsetTop}px, 0)`;
    if (instant) {
      void th.offsetWidth;
      th.style.transition = "";
    }
  }

  function syncThumbs(instant = false) {
    ["lookGlassSeg", "lookCapSeg", "lookToneSeg", "lookDarkBaseSeg", "lookFontSeg"].forEach((id) => syncSegThumb(id, instant));
  }

  function renderDarkGrid() {
    const grid = document.getElementById("lookDarkGrid");
    if (!grid) return;
    grid.innerHTML = UI_THEMES.filter((t) => t.dark && t.darkBase === state.darkBase)
      .map((t) => `
        <button type="button" class="theme-card${t.id === state.theme ? " on" : ""}" data-theme-pick="${t.id}">
          <span class="theme-swatch" style="background:linear-gradient(135deg,${t.chip[0]} 50%,${t.chip[1]} 50%)"></span>
          <span class="theme-meta"><b>${t.shortName}</b><span>${t.desc}</span></span>
          <span class="theme-check"><svg viewBox="0 0 12 12" aria-hidden="true"><polyline points="2.2 6.3 4.8 8.9 9.8 3.3"/></svg></span>
        </button>`)
      .join("");
  }

  function syncUi(instant = false) {
    document.querySelectorAll("[data-glass-pick]").forEach((b) => b.classList.toggle("on", b.dataset.glassPick === state.glass));
    document.querySelectorAll("[data-cap-pick]").forEach((b) => b.classList.toggle("on", b.dataset.capPick === state.capAnim));
    document.querySelectorAll("[data-tone-pick]").forEach((b) => b.classList.toggle("on", b.dataset.tonePick === state.lightTone));
    document.querySelectorAll("[data-dark-base]").forEach((b) => b.classList.toggle("on", b.dataset.darkBase === state.darkBase));
    document.querySelectorAll("[data-font-pick]").forEach((b) => b.classList.toggle("on", b.dataset.fontPick === state.fontSize));
    document.querySelectorAll("[data-theme-pick]").forEach((b) => b.classList.toggle("on", b.dataset.themePick === state.theme));
    syncThumbs(instant);
  }

  function mountLookPanel() {
    const box = document.getElementById("lookPanelBody");
    if (!box || uiBound) return;
    uiBound = true;

    const glassOpts = [["solid", "纯净实色"], ["soft", "轻柔"], ["standard", "标准"], ["vivid", "通透"]];
    const capOpts = [["none", "纯净静止"], ["rim", "虹彩流边"], ["pulse", "灵动脉冲"], ["sheen", "镜面斜扫"], ["edge", "镜面棱线"], ["aurora", "液态极光"], ["breath", "心跳光晕"]];
    const toneOpts = [["standard", "标准"], ["soft", "柔和"], ["eye", "护眼灰"]];
    const darkBaseOpts = [["deep", "深空碳黑"], ["soft", "柔和炭灰"]];
    const fontOpts = [["compact", "紧凑"], ["standard", "标准"], ["comfort", "舒适"], ["large", "大号"], ["xlarge", "特大"]];

    const lightCards = UI_THEMES.filter((t) => !t.dark)
      .map((t) => `
        <button type="button" class="theme-card${t.id === state.theme ? " on" : ""}" data-theme-pick="${t.id}">
          <span class="theme-swatch" style="background:linear-gradient(135deg,${t.chip[0]} 50%,${t.chip[1]} 50%)"></span>
          <span class="theme-meta"><b>${t.name}</b><span>${t.desc}</span></span>
          <span class="theme-check"><svg viewBox="0 0 12 12" aria-hidden="true"><polyline points="2.2 6.3 4.8 8.9 9.8 3.3"/></svg></span>
        </button>`)
      .join("");

    box.innerHTML = `
      <h2>界面外观</h2>
      <p class="panel-note">自由切换 18 套护眼主题、4 档 macOS 毛玻璃质感、7 档焦点微动效与 5 档字号，设置自动保存在本机浏览器。</p>

      <div class="look-head-row" style="margin-top:8px">
        <div class="look-section-title">浅色主题（6 套 × 3 档护眼亮度）</div>
        <div class="glass-seg" id="lookToneSeg">${toneOpts.map(([k, l]) => `<button type="button" data-tone-pick="${k}" class="${k === state.lightTone ? "on" : ""}">${l}</button>`).join("")}</div>
      </div>
      <div class="theme-grid">${lightCards}</div>

      <div class="look-head-row">
        <div class="look-section-title">暗夜护眼（2 档底色 × 6 种莫兰迪点缀＝12 套）</div>
        <div class="glass-seg" id="lookDarkBaseSeg">${darkBaseOpts.map(([k, l]) => `<button type="button" data-dark-base="${k}" class="${k === state.darkBase ? "on" : ""}">${l}</button>`).join("")}</div>
      </div>
      <div class="theme-grid" id="lookDarkGrid"></div>

      <div class="look-section-title" style="margin-top:18px">质感、动效与字号</div>
      <div class="glass-row">
        <div>
          <b>毛玻璃强弱</b>
          <small>默认「标准」兼顾通透质感与流畅度；切「通透」玻璃感最强，切「纯净实色」最省性能</small>
        </div>
        <div class="glass-seg" id="lookGlassSeg">${glassOpts.map(([k, l]) => `<button type="button" data-glass-pick="${k}" class="${k === state.glass ? "on" : ""}">${l}</button>`).join("")}</div>
      </div>

      <div class="glass-row cap-anim-row">
        <div class="cap-anim-top">
          <div>
            <b>焦点胶囊微动效</b>
            <small>作用于左侧导航选中滑块、设置页签滑块与当前焦点，克制不抢视线</small>
          </div>
          <span class="cap-anim-preview" aria-hidden="true"><i></i>实时预览 · 选中焦点</span>
        </div>
        <div class="glass-seg" id="lookCapSeg">${capOpts.map(([k, l]) => `<button type="button" data-cap-pick="${k}" class="${k === state.capAnim ? "on" : ""}">${l}</button>`).join("")}</div>
      </div>

      <div class="glass-row">
        <div>
          <b>字体大小</b>
          <small>5 档全站缩放（紧凑 92% ～ 特大 118%），仅缩放内容层不撑坏窗口骨架</small>
        </div>
        <div class="glass-seg" id="lookFontSeg">${fontOpts.map(([k, l]) => `<button type="button" data-font-pick="${k}" class="${k === state.fontSize ? "on" : ""}">${l}</button>`).join("")}</div>
      </div>
    `;
    renderDarkGrid();

    box.addEventListener("click", (e) => {
      const g = e.target.closest("[data-glass-pick]");
      if (g) { applyGlass(g.dataset.glassPick); return; }
      const c = e.target.closest("[data-cap-pick]");
      if (c) { applyCapAnim(c.dataset.capPick); return; }
      const t = e.target.closest("[data-tone-pick]");
      if (t) { applyLightTone(t.dataset.tonePick); return; }
      const d = e.target.closest("[data-dark-base]");
      if (d) {
        state.darkBase = d.dataset.darkBase === "soft" ? "soft" : "deep";
        const cur = UI_THEMES.find((x) => x.id === state.theme) || UI_THEMES[0];
        persistState(cur, computeThemeVars(cur));
        renderDarkGrid();
        syncUi(false);
        return;
      }
      const f = e.target.closest("[data-font-pick]");
      if (f) { applyFontSize(f.dataset.fontPick); return; }
      const th = e.target.closest("[data-theme-pick]");
      if (th) { applyTheme(th.dataset.themePick, e, false); }
    });
  }

  // 立即应用已存或默认的外观配置
  const initialTheme = UI_THEMES.find((x) => x.id === state.theme) || UI_THEMES[0];
  const initialVars = computeThemeVars(initialTheme);
  applyDomVars(initialTheme, initialVars);
  persistState(initialTheme, initialVars);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountLookPanel);
  } else {
    mountLookPanel();
  }
  window.addEventListener("resize", () => syncThumbs(true));

  window.RadarAppearance = {
    applyTheme,
    toggleLightDark,
    applyLightTone,
    applyGlass,
    applyCapAnim,
    applyFontSize,
    syncThumbs,
    getState: () => ({ ...state }),
  };
})();
