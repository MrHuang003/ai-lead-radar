// 任务过程流：后台每翻一页、每判完一片，就把条目推进任务，前端轮询时按序号只取新的，一条条往上贴。
// 只放展示用的精简字段，环形保留最近 FEED_MAX 条，不把整批数据塞进轮询响应。

const FEED_MAX = 240;

export function initFeed(job) {
  job.feed = [];
  job.feedSeq = 0;
  job.counters = {};
  job.lanes = {};
  return job;
}

/** 推一条过程条目；kind：work（作品）/ comment（评论）/ judge（AI 判过的评论）/ lead（挑出的客户） */
export function pushFeed(job, kind, data) {
  if (!job.feed) initFeed(job);
  job.feedSeq += 1;
  job.feed.push({ seq: job.feedSeq, kind, ...data });
  if (job.feed.length > FEED_MAX) job.feed.splice(0, job.feed.length - FEED_MAX);
}

export function bump(job, key, n = 1) {
  if (!job.counters) job.counters = {};
  job.counters[key] = (job.counters[key] || 0) + n;
}

/** 平台跑道：抖音 / 小红书各自翻到第几页、命中几条 */
export function setLane(job, platform, patch) {
  if (!job.lanes) job.lanes = {};
  job.lanes[platform] = { ...(job.lanes[platform] || {}), ...patch };
}

/** 轮询时只回 since 之后的新条目 */
export function jobView(job, since = 0) {
  if (!job || !Array.isArray(job.feed)) return job;
  const after = Number(since) || 0;
  return { ...job, feed: job.feed.filter((f) => f.seq > after) };
}

export function clip(text, n = 80) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
