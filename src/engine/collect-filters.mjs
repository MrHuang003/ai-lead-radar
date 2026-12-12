/**
 * 搜作品与采评论的筛选条件（前端可自定义）。
 * 平台接口能直接筛的交给接口，接口筛不了的在本地按字段再过一遍。
 * 拿不到对应字段（比如本地浏览器通道没有发布时间）时不丢弃，只在日志里提示。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const toInt = (v, min, max) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.max(min, Math.min(max, n));
};

const splitWords = (v) =>
  (Array.isArray(v) ? v : String(v || "").split(/[,，、\s]+/))
    .map((s) => String(s).trim())
    .filter(Boolean)
    .slice(0, 30);

export function normalizeWorkFilters(raw = {}) {
  const sortType = ["0", "1", "2"].includes(String(raw.sortType)) ? String(raw.sortType) : "0";
  const contentType = ["0", "1", "2"].includes(String(raw.contentType)) ? String(raw.contentType) : "0";
  return {
    publishDays: toInt(raw.publishDays, 0, 3650), // 0 = 不限
    sortType, // 0 综合 1 最多点赞 2 最新发布
    contentType, // 0 不限 1 视频 2 图文
    minComments: toInt(raw.minComments, 0, 1_000_000),
    // 扩展搜索：按搜索词库把城市 × 每个行业词挨个搜（默认开）；深挖区县：还不够数时再拿区县配原行业词（默认关）
    expand: raw.expand === undefined ? true : raw.expand === true || raw.expand === "1" || raw.expand === 1,
    deep: raw.deep === true || raw.deep === "1" || raw.deep === 1,
  };
}

export function normalizeCommentFilters(raw = {}) {
  return {
    sinceDays: toInt(raw.sinceDays, 0, 3650), // 0 = 不限
    locations: splitWords(raw.locations),
    includeWords: splitWords(raw.includeWords),
    excludeWords: splitWords(raw.excludeWords),
  };
}

/** 以设置里存的默认筛选为底，请求里带了哪项就覆盖哪项 */
export function resolveWorkFilters(raw, settings) {
  const base = settings?.collectFilters?.work || {};
  return normalizeWorkFilters({ ...base, ...(raw && typeof raw === "object" ? raw : {}) });
}

export function resolveCommentFilters(raw, settings) {
  const base = settings?.collectFilters?.comment || {};
  return normalizeCommentFilters({ ...base, ...(raw && typeof raw === "object" ? raw : {}) });
}

export function hasWorkLocalFilter(f) {
  return Boolean(f && (f.publishDays || f.minComments));
}

export function hasCommentFilter(f) {
  return Boolean(f && (f.sinceDays || f.locations.length || f.includeWords.length || f.excludeWords.length));
}

/** TikHub 搜索接口的 publish_time 只有 0/1/7/180 四档：取能覆盖所选天数的最小一档，再本地精筛 */
export function tikhubPublishTime(days) {
  if (!days) return "0";
  if (days <= 1) return "1";
  if (days <= 7) return "7";
  if (days <= 180) return "180";
  return "0";
}

/** 小红书 TikHub 搜索的 time_filter 只有 不限/一天内/一周内/半年内：同样取能覆盖的最小一档再本地精筛 */
export function tikhubXhsTimeFilter(days) {
  return { "0": "不限", "1": "一天内", "7": "一周内", "180": "半年内" }[tikhubPublishTime(days)];
}

export function makeWorkPredicate(f, now = Date.now()) {
  if (!hasWorkLocalFilter(f)) return () => true;
  const cutoff = f.publishDays ? now - f.publishDays * DAY_MS : 0;
  return (w) => {
    if (cutoff && w.publishedAt) {
      const t = Date.parse(w.publishedAt);
      if (Number.isFinite(t) && t < cutoff) return false;
    }
    if (f.minComments && w.commentCount != null && w.commentCount !== "" && Number(w.commentCount) < f.minComments) {
      // 本地浏览器通道不返回评论数（undefined），不按评论数丢
      return false;
    }
    return true;
  };
}

/** skipLocation：这条通道拿不到归属地时传 true，避免把评论全丢掉 */
export function makeCommentPredicate(f, now = Date.now(), { skipLocation = false } = {}) {
  if (!hasCommentFilter(f)) return () => true;
  const cutoff = f.sinceDays ? now - f.sinceDays * DAY_MS : 0;
  const locs = f.locations.map((s) => s.toLowerCase());
  const inc = f.includeWords.map((s) => s.toLowerCase());
  const exc = f.excludeWords.map((s) => s.toLowerCase());
  return (c) => {
    if (cutoff && c.commentedAt) {
      const t = Date.parse(c.commentedAt);
      if (Number.isFinite(t) && t < cutoff) return false;
    }
    if (locs.length && !skipLocation) {
      const ip = String(c.ipLocation || "").toLowerCase();
      // 归属地筛选开着时，没有归属地的评论也不要（没法判断是不是本地人）
      if (!ip || !locs.some((l) => ip.includes(l) || l.includes(ip))) return false;
    }
    const text = String(c.content || "").toLowerCase();
    if (inc.length && !inc.some((w) => text.includes(w))) return false;
    if (exc.length && exc.some((w) => text.includes(w))) return false;
    return true;
  };
}

export function describeWorkFilters(f) {
  const parts = [];
  if (f.publishDays) parts.push(`近 ${f.publishDays} 天发布`);
  if (f.sortType === "1") parts.push("按点赞排");
  if (f.sortType === "2") parts.push("按最新排");
  if (f.contentType === "1") parts.push("只要视频");
  if (f.contentType === "2") parts.push("只要图文");
  if (f.minComments) parts.push(`评论 ≥ ${f.minComments}`);
  return parts.join("、");
}

export function describeCommentFilters(f) {
  const parts = [];
  if (f.sinceDays) parts.push(`近 ${f.sinceDays} 天`);
  if (f.locations.length) parts.push(`归属地含 ${f.locations.join("/")}`);
  if (f.includeWords.length) parts.push(`含 ${f.includeWords.join("/")}`);
  if (f.excludeWords.length) parts.push(`排除 ${f.excludeWords.join("/")}`);
  return parts.join("、");
}
