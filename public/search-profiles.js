/* 设置 → 基础业务 → 搜索词库（方案 A）
 * 一项业务 = 一个城市 + 一个行业，绑着三组词：地区词、行业词、排除词。左边业务列表，右边编辑选中的那项。
 * 改动随手存进设置 searchProfiles；「补词」只出建议，点了才加入。
 */
(() => {
  const GROUPS = [
    { key: "region", label: "地区词", tip: "作品里出现任一个就算地区对上；区县、本地叫法都放这里", ai: "补本地叫法", sugKind: "region" },
    { key: "words", label: "行业词", tip: "作品里出现任一个就算行业对上；会拿「城市 + 每个词」去搜", ai: "补近义词", sugKind: "words" },
    { key: "exclude", label: "排除词", tip: "作品里出现任一个就丢掉，比如旅游、探店", ai: "", sugKind: "" },
  ];
  const ui = { pick: 0, adding: false, sug: {}, loading: "" };
  const el = () => document.getElementById("spBlock");
  const esc = (s) => window.escapeHtml(String(s ?? ""));
  const list = () => (Array.isArray(state.settings?.searchProfiles) ? state.settings.searchProfiles : []);

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    const snapshot = JSON.parse(JSON.stringify(list()));
    saveTimer = setTimeout(async () => {
      try {
        setAutoSaveHint?.("保存中…", "saving");
        const { settings } = await api("/api/settings", { method: "POST", body: { searchProfiles: snapshot } });
        state.settings.searchProfiles = settings.searchProfiles;
        setAutoSaveHint?.("已自动保存", "saved");
        window.renderFilterSummary?.();
      } catch (error) {
        setAutoSaveHint?.("保存失败", "");
        toast(error.message, "error");
      }
    }, 400);
  }

  function groupHtml(g, p, i) {
    const words = p[g.key] || [];
    const sk = `${g.key}|${i}`;
    const sug = ui.sug[sk];
    const sugRow = sug
      ? `<div class="sp-sugrow">${esc(sug.source)}建议（点了才加入）：${
          sug.words.filter((w) => !words.includes(w)).map((w) => `<button type="button" class="sp-chip sug" data-take="${esc(sk)}|${esc(w)}">＋ ${esc(w)}</button>`).join("") || "没有新建议了"
        }<button type="button" class="sp-link" data-sugclose="${esc(sk)}">收起</button></div>`
      : "";
    return `<div class="sp-g">
      <div class="sp-g-h">${g.label}<small>${words.length} 个 · ${g.tip}</small><span class="sp-sp"></span>
        ${g.ai ? `<button class="ghost-btn small" type="button" data-sug="${esc(sk)}" ${ui.loading === sk ? "disabled" : ""}>${ui.loading === sk ? "正在想…" : g.ai}</button>` : ""}</div>
      <div class="sp-chips">${words
        .map((w) => `<span class="sp-chip">${esc(w)}<button type="button" data-del="${esc(sk)}|${esc(w)}" aria-label="删掉${esc(w)}">×</button></span>`)
        .join("")}<input class="sp-add" data-add="${esc(sk)}" placeholder="＋ 加词" aria-label="给${g.label}加词" /></div>
      ${sugRow}
    </div>`;
  }

  function render() {
    const box = el();
    if (!box) return;
    const B = list();
    const p = Math.max(0, Math.min(ui.pick, B.length - 1));
    ui.pick = p;
    const cur = B[p];
    const items =
      B.map(
        (b, i) =>
          `<button type="button" data-pick="${i}" class="${i === p ? "on" : ""}">${esc(b.city)} · ${esc(b.industry)}<small>地区 ${b.region.length} · 行业 ${b.words.length}</small></button>`,
      ).join("") +
      (ui.adding
        ? `<form class="sp-newform" data-newform="1"><input name="city" placeholder="城市，如 杭州" maxlength="20" /><input name="industry" placeholder="行业，如 全屋定制" maxlength="20" /><div class="sp-newbtns"><button class="primary-btn small" type="submit">加上</button><button class="ghost-btn small" type="button" data-cancelnew="1">取消</button></div></form>`
        : `<button type="button" class="sp-newbiz" data-newbiz="1">＋ 加一项业务</button>`);
    const pane = cur
      ? `<div class="sp-pane">
          <div class="sp-pane-h"><b>${esc(cur.city)} · ${esc(cur.industry)}</b><span class="sp-sp"></span><button class="sp-link danger" type="button" data-delbiz="${p}">删掉这项业务</button></div>
          <div class="sp-groups">${GROUPS.map((g) => groupHtml(g, cur, p)).join("")}</div>
        </div>`
      : `<div class="sp-pane sp-empty">还没有业务。点左边「加一项业务」，填城市和行业，地区词和行业词会自动带出来。</div>`;
    box.innerHTML = `<div class="field-head"><span>搜索词库</span><small>一项业务 = 一个城市 + 一个行业；做几项业务就加几项，词只在同一项业务里组合</small></div>
      <div class="sp-rule"><b>怎么搜：</b>搜「杭州全屋定制」会先搜原词，再按这项业务的行业词挨个搜「杭州定制衣柜」「杭州家装设计」…，够数就停。
      <b>怎么算精准：</b>标题、话题、作者名里同时有这项业务的任一个地区词和任一个行业词，并且没有排除词。不够数就报实际篇数，不拿不相关的凑数。</div>
      <div class="sp-two"><div class="sp-list">${items}</div>${pane}</div>`;
    if (ui.adding) box.querySelector('[data-newform] input[name="city"]')?.focus();
  }

  async function suggest(sk) {
    const [k, i] = sk.split("|");
    const p = list()[Number(i)];
    const g = GROUPS.find((x) => x.key === k);
    if (!p || !g?.sugKind) return;
    ui.loading = sk;
    render();
    try {
      const r = await api("/api/search-profiles/suggest", { method: "POST", body: { kind: g.sugKind, city: p.city, industry: p.industry, existing: p[k] } });
      ui.sug[sk] = { source: r.source || "AI", words: r.words || [] };
      if (!r.words?.length) toast("没想出新的词，你可以直接手动加。");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      ui.loading = "";
      render();
    }
  }

  async function addBiz(city, industry) {
    if (!city || !industry) return toast("城市和行业都要填。", "error");
    if (list().some((b) => b.city === city && b.industry === industry)) return toast("这项业务已经有了。", "error");
    try {
      const r = await api("/api/search-profiles/draft", { method: "POST", body: { city, industry } });
      state.settings.searchProfiles = [...list(), r.profile];
      ui.pick = list().length - 1;
      ui.adding = false;
      render();
      save();
      const notes = [];
      if (!r.knownCity) notes.push(`地名表里没认出「${city}」，地区词先只放了它本身，下面的区县请手动加`);
      if (r.copiedFrom) notes.push(`行业词、排除词从「${r.copiedFrom}」复制了一份，两边各改各的`);
      if (notes.length) toast(notes.join("；"));
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function onClick(e) {
    const t = e.target.closest("[data-pick],[data-del],[data-take],[data-sug],[data-sugclose],[data-newbiz],[data-cancelnew],[data-delbiz]");
    if (!t) return;
    const B = list();
    const d = t.dataset;
    const parse = (s) => {
      const [k, i, ...w] = s.split("|");
      return [k, Number(i), w.join("|")];
    };
    if (d.pick) ui.pick = Number(d.pick);
    else if (d.del) {
      const [k, i, w] = parse(d.del);
      if (k === "region" && w === B[i].city) return toast("城市名本身不能删，要换城市就删掉这项业务重新加。", "error");
      if (k === "words" && w === B[i].industry) return toast("行业名本身不能删。", "error");
      B[i][k] = B[i][k].filter((x) => x !== w);
      save();
    } else if (d.take) {
      const [k, i, w] = parse(d.take);
      if (!B[i][k].includes(w)) B[i][k].push(w);
      save();
    } else if (d.sug) return suggest(d.sug);
    else if (d.sugclose) delete ui.sug[d.sugclose];
    else if (d.newbiz) ui.adding = true;
    else if (d.cancelnew) ui.adding = false;
    else if (d.delbiz) {
      const b = B[Number(d.delbiz)];
      if (!window.confirm(`删掉「${b.city} · ${b.industry}」这项业务和它的词？`)) return;
      B.splice(Number(d.delbiz), 1);
      ui.pick = 0;
      ui.sug = {};
      save();
    }
    render();
  }

  function onKey(e) {
    const inp = e.target.closest("[data-add]");
    if (!inp || e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const sk = inp.dataset.add;
    const [k, i] = sk.split("|");
    const B = list();
    const added = inp.value.split(/[,，、\s]+/).map((s) => s.trim().slice(0, 20)).filter(Boolean);
    let changed = false;
    for (const w of added) {
      if (!B[i][k].includes(w)) {
        B[i][k].push(w);
        changed = true;
      }
    }
    if (changed) save();
    render();
    el()?.querySelector(`[data-add="${CSS.escape(sk)}"]`)?.focus();
  }

  function onSubmit(e) {
    const f = e.target.closest("[data-newform]");
    if (!f) return;
    e.preventDefault();
    addBiz(f.city.value.trim(), f.industry.value.trim());
  }

  document.addEventListener("DOMContentLoaded", () => {
    const box = el();
    if (!box) return;
    box.addEventListener("click", onClick);
    box.addEventListener("keydown", onKey);
    box.addEventListener("submit", onSubmit);
    render();
  });
  window.renderSearchProfiles = render;
})();
