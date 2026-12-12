/**
 * 搜索词库：一项业务 = 一个城市 + 一个行业，绑着三组词（地区词、行业词、排除词）。
 * 搜作品时：认出是哪项业务 → 排出要搜的词（你输入的排第一，再接 城市 × 每个行业词，可选 区县 × 原行业词）
 * → 逐个搜、去重 → 每篇作品按「地区词任一 且 行业词任一、不含排除词」判断精准，够数就停，不够不凑数。
 * 地区词只用来判断，不拿去搜（区县只在「深挖区县」打开时才搜）。
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PLACES = JSON.parse(readFileSync(fileURLToPath(new URL("./cn-places.json", import.meta.url)), "utf8"));

/** 出厂自带的常见行业近义词：新建业务时行业对得上就带出来，之后只靠人增删 */
export const INDUSTRY_PRESETS = {
  贷款: ["贷款", "助贷", "房贷", "车贷", "抵押", "信用贷", "经营贷", "公积金贷", "征信", "贷款中介"],
  驾校: ["驾校", "学车", "驾照", "科目二", "科目三", "陪练"],
  装修: ["装修", "装饰", "全包", "半包", "翻新", "家装"],
  教育培训: ["培训", "辅导", "补习", "课程", "培训班"],
  医美: ["医美", "整形", "玻尿酸", "水光针", "双眼皮", "皮肤管理"],
  律师: ["律师", "律所", "法律咨询", "打官司", "起诉"],
  保险: ["保险", "重疾险", "医疗险", "车险", "理赔"],
  房产: ["房产", "买房", "二手房", "新房", "楼盘", "房价"],
};
export const DEFAULT_EXCLUDE = ["旅游", "探店", "美食", "打卡"];

const MAX_PROFILES = 20;
const MAX_WORDS = 40;

const cleanList = (v) =>
  [...new Set((Array.isArray(v) ? v : String(v || "").split(/[,，、\s]+/)).map((s) => String(s).trim().slice(0, 20)).filter(Boolean))].slice(0, MAX_WORDS);

/** 城市（或省）下辖的名字：合肥 → [合肥, 瑶海, 庐阳…]；安徽 → [安徽, 合肥, 芜湖…] */
export function placesFor(name) {
  const n = String(name || "").trim();
  if (!n) return [];
  if (PLACES.cities[n]) return [n, ...PLACES.cities[n]];
  if (PLACES.provinces[n]) return [n, ...PLACES.provinces[n]];
  return [n];
}

/** 新建一项业务时的默认三组词 */
export function profileDraft(city, industry) {
  const c = String(city || "").trim();
  const ind = String(industry || "").trim();
  const preset = INDUSTRY_PRESETS[ind] || Object.entries(INDUSTRY_PRESETS).find(([k]) => ind.includes(k) || k.includes(ind))?.[1];
  return { city: c, industry: ind, region: placesFor(c), words: preset ? [...new Set([ind, ...preset])] : [ind], exclude: [...DEFAULT_EXCLUDE] };
}

export function normalizeProfiles(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const p of raw.slice(0, MAX_PROFILES)) {
    const city = String(p?.city || "").trim().slice(0, 20);
    const industry = String(p?.industry || "").trim().slice(0, 20);
    if (!city || !industry) continue;
    if (out.some((x) => x.city === city && x.industry === industry)) continue;
    const region = cleanList(p.region);
    const words = cleanList(p.words);
    out.push({
      city,
      industry,
      region: region.includes(city) ? region : [city, ...region].slice(0, MAX_WORDS),
      words: words.includes(industry) ? words : [industry, ...words].slice(0, MAX_WORDS),
      exclude: cleanList(p.exclude),
    });
  }
  return out;
}

/** 从开头认地名：内置地名表里最长的那个前缀 */
function placePrefix(keyword) {
  let best = "";
  const test = (n) => {
    if (n.length > best.length && keyword.startsWith(n)) best = n;
  };
  for (const [city, ds] of Object.entries(PLACES.cities)) {
    test(city);
    for (const d of ds) test(d);
  }
  for (const p of Object.keys(PLACES.provinces)) test(p);
  return best;
}

/** 认业务：搜索词开头是这项业务的某个地区词，剩下的部分对得上它的行业词 */
export function matchProfile(keyword, profiles = []) {
  const kw = String(keyword || "").trim();
  let best = null;
  for (const p of profiles) {
    const r = [...p.region].sort((a, b) => b.length - a.length).find((x) => kw.startsWith(x));
    if (!r) continue;
    const rest = kw.slice(r.length);
    const hit = !rest || rest.includes(p.industry) || p.words.some((w) => rest.includes(w) || w.includes(rest));
    if (!hit) continue;
    if (!best || r.length > best.regionWord.length) best = { profile: p, regionWord: r, rest };
  }
  return best;
}

/**
 * 排出这次要搜的词和判断用的三组词。
 * expand=false（或用户说「只搜」）只搜原词；deep=true 时在后面追加「区县 × 原行业词」。
 */
export function buildSearchPlan({ keyword, profiles = [], expand = true, deep = false }) {
  const kw = String(keyword || "").trim();
  const m = matchProfile(kw, profiles);
  let region;
  let words;
  let exclude;
  let city;
  let rest;
  let profileName = "";
  if (m) {
    ({ region, words, exclude, city } = m.profile);
    rest = m.rest;
    profileName = `${m.profile.city}·${m.profile.industry}`;
  } else {
    // 词库里没有这项业务：认出地名就按「地名 + 剩下的词」判断，只搜原词
    const place = placePrefix(kw);
    rest = place ? kw.slice(place.length) : kw;
    city = place;
    region = place ? placesFor(place) : [];
    words = rest ? [rest] : [];
    exclude = [];
  }
  const queries = [{ q: kw, kind: "原词" }];
  if (m && expand) {
    for (const w of words) {
      const q = `${city}${w}`;
      if (!queries.some((x) => x.q === q)) queries.push({ q, kind: "近义词" });
    }
    if (deep) {
      const base = rest || m.profile.industry;
      for (const r of region) {
        if (r === city) continue;
        const q = `${r}${base}`;
        if (!queries.some((x) => x.q === q)) queries.push({ q, kind: "区县" });
      }
    }
  }
  return { profileName, matched: Boolean(m), region, words, exclude, queries };
}

/** 判断一篇作品：返回 ok / exclude / region / industry */
export function makeRelevance({ region = [], words = [], exclude = [] }) {
  const low = (a) => a.map((s) => s.toLowerCase());
  const R = low(region);
  const W = low(words);
  const X = low(exclude);
  return (w) => {
    const text = `${w.title || ""} ${w.authorName || ""}`.toLowerCase();
    if (X.some((x) => text.includes(x))) return "exclude";
    if (R.length && !R.some((x) => text.includes(x))) return "region";
    if (W.length && !W.some((x) => text.includes(x))) return "industry";
    return "ok";
  };
}

/** 第一次用、还没存过词库时：按「行业关键词」里的第一个词猜一项业务 */
export function seedProfiles(industrySetting) {
  const first = String(industrySetting || "").split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean)[0] || "";
  const place = first ? placePrefix(first) : "";
  const rest = place ? first.slice(place.length) : "";
  return place && rest ? [profileDraft(place, rest)] : [];
}

/** 设置里的词库；从没存过就按「行业关键词」先猜一项（不写库，用户一改就存下来） */
export function profilesFromSettings(settings) {
  return normalizeProfiles(Array.isArray(settings?.searchProfiles) ? settings.searchProfiles : seedProfiles(settings?.industry));
}
