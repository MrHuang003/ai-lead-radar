import { BaseSourceAdapter } from "./base.mjs";
import { getSettings } from "../db/index.mjs";
import { tikhubPublishTime } from "../engine/collect-filters.mjs";

const DEFAULT_TIKHUB_BASE = "https://api.tikhub.io";

/**
 * 抖音 TikHub 合规高速免登录适配器（读写分离架构的“读”侧主力）。
 * 仅通过用户自配的 TikHub API Key 调用官方公开数据接口，主仓零逆向代码、零封号风险。
 */
export class TikHubDouyinAdapter extends BaseSourceAdapter {
  constructor(options = {}) {
    super({
      id: "tikhub-douyin",
      name: "抖音（TikHub 高速免登录）",
      platform: "douyin",
      capabilities: {
        searchWorks: true,
        fetchComments: true,
        sendDm: false,
        importFile: false,
      },
    });
    this.customBase = options.apiBase || "";
    this.customKey = options.apiKey || "";
  }

  getConfig() {
    const s = getSettings();
    return {
      apiBase: String(this.customBase || s.tikhubApiBase || process.env.TIKHUB_API_BASE || DEFAULT_TIKHUB_BASE)
        .trim()
        .replace(/\/+$/, ""),
      apiKey: String(this.customKey || s.tikhubApiKey || process.env.TIKHUB_API_KEY || "").trim(),
      concurrency: Math.max(1, Math.min(10, Number(s.tikhubConcurrency) || 5)),
    };
  }

  async request(pathWithQuery, { method = "GET", body = null, timeout = 25_000 } = {}) {
    const { apiBase, apiKey } = this.getConfig();
    if (!apiKey) {
      throw new Error("未配置 TikHub API Key，请先在「账号与设置 → 平台接入」填写。");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const headers = {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
      };
      if (body !== null) headers["content-type"] = "application/json";
      const resp = await fetch(`${apiBase}${pathWithQuery}`, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await resp.text();
      if (!resp.ok) {
        throw new Error(`TikHub 返回 HTTP ${resp.status}：${text.slice(0, 180)}`);
      }
      const json = JSON.parse(text);
      if (typeof json.code === "number" && json.code !== 200 && json.code !== 0) {
        throw new Error(`TikHub 接口错误（${json.code}）：${json.message || json.msg || text.slice(0, 140)}`);
      }
      return json.data ?? json;
    } finally {
      clearTimeout(timer);
    }
  }

  async healthCheck() {
    const { apiBase, apiKey, concurrency } = this.getConfig();
    if (!apiKey) {
      return {
        ok: false,
        authenticated: false,
        configured: false,
        endpoint: apiBase,
        message: "未填写 TikHub API Key（填写后即可免登录高速搜作品与采评论）",
      };
    }
    try {
      const data = await this.request("/api/v1/tikhub/user/get_user_info");
      const email = data?.email || data?.username || data?.user_info?.email || "";
      return {
        ok: true,
        authenticated: true,
        configured: true,
        endpoint: apiBase,
        concurrency,
        message: email ? `TikHub 已连通（${email}，${concurrency} 路并发）` : `TikHub 已连通（${concurrency} 路并发）`,
      };
    } catch (error) {
      return {
        ok: false,
        authenticated: false,
        configured: true,
        endpoint: apiBase,
        message: error.message,
      };
    }
  }

  async searchWorks({ keyword, limit = 20, filters = null, accept = null, onPage = null, maxPages = 10, stopAfterEmpty = 0 }) {
    let emptyPages = 0; // 连续几页一篇都没收下
    const f = filters || {};
    const target = Math.max(1, Math.min(150, Number(limit) || 20));
    const works = [];
    const seen = new Set();
    let cursor = 0;
    let searchId = "";
    let backtrace = "";

    for (let page = 0; page < Math.min(10, maxPages) && works.length < target; page++) {
      const body = {
        keyword,
        cursor,
        count: 20,
        sort_type: String(f.sortType || "0"),
        publish_time: tikhubPublishTime(f.publishDays),
        content_type: String(f.contentType || "0"),
      };
      if (searchId) body.search_id = searchId;
      if (backtrace) body.backtrace = backtrace;
      const data = await this.request("/api/v1/douyin/search/fetch_general_search_v2", {
        method: "POST",
        body,
      });

      // v2 综合搜索把结果放在 business_data[].data.aweme_info，翻页参数在 business_config 里
      const list = Array.isArray(data?.business_data)
        ? data.business_data
        : Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data?.aweme_list)
            ? data.aweme_list
            : Array.isArray(data?.items)
              ? data.items
              : [];

      if (!list.length) break;
      const pageKept = [];
      let pageDropped = 0;

      for (const item of list) {
        const aweme = item?.data?.aweme_info || item?.aweme_info || item || {};
        const awemeId = String(aweme.aweme_id || aweme.id || "").trim();
        if (!awemeId || seen.has(awemeId)) continue;
        seen.add(awemeId);

        const author = aweme.author || {};
        const stats = aweme.statistics || {};
        const secUid = String(author.sec_uid || "").trim();
        const work = {
          id: `douyin:${awemeId}`,
          platform: "douyin",
          platformWorkId: awemeId,
          keyword,
          title: String(aweme.desc || aweme.title || awemeId).trim(),
          authorName: String(author.nickname || "").trim(),
          authorUrl: secUid ? `https://www.douyin.com/user/${secUid}` : "",
          workUrl: `https://www.douyin.com/video/${awemeId}`,
          likeCount: Number(stats.digg_count ?? aweme.like_count) || 0,
          commentCount: Number(stats.comment_count ?? aweme.comment_count) || 0,
          publishedAt: aweme.create_time ? new Date(Number(aweme.create_time) * 1000).toISOString() : "",
        };
        if (accept && !accept(work)) { pageDropped += 1; continue; }
        works.push(work);
        pageKept.push(work);
        if (works.length >= target) break;
      }
      onPage?.({ platform: "douyin", page: page + 1, got: list.length, kept: pageKept, dropped: pageDropped });
      // 连续 N 页一篇都不收（多半已经搜到不相关的补位结果了），不再往后翻
      emptyPages = pageKept.length ? 0 : emptyPages + 1;
      if (stopAfterEmpty && emptyPages >= stopAfterEmpty) break;

      const config = data?.business_config || {};
      const nextPage = config.next_page || {};
      const hasMoreRaw = config.has_more ?? data?.has_more;
      const hasMore = hasMoreRaw === 1 || hasMoreRaw === true;
      const nextCursor = Number(nextPage.cursor ?? data?.cursor ?? cursor + list.length);
      searchId = String(nextPage.search_id || searchId || "");
      backtrace = String(config.backtrace || backtrace || "");
      if (!hasMore || nextCursor <= cursor) break;
      cursor = nextCursor;
    }

    return works;
  }

  async fetchComments({ platformWorkId, limit = 100, accept = null, onPage = null }) {
    const awemeId = String(platformWorkId || "").trim();
    const target = Math.max(5, Math.min(500, Number(limit) || 100));
    const comments = [];
    const seen = new Set();
    let cursor = 0;

    // 开了筛选会丢掉一部分，多翻几页补够数，但最多翻 25 页（约 500 条）防止费用失控
    const maxPages = accept ? 25 : Math.min(25, Math.ceil(target / 20) + 2);
    for (let page = 0; page < maxPages && comments.length < target; page++) {
      const qs = new URLSearchParams({
        aweme_id: awemeId,
        cursor: String(cursor),
        count: "20",
      });
      const data = await this.request(`/api/v1/douyin/app/v3/fetch_video_comments?${qs.toString()}`);
      const list = Array.isArray(data?.comments) ? data.comments : Array.isArray(data?.items) ? data.items : [];
      if (!list.length) break;
      const pageKept = [];
      let pageDropped = 0;

      for (const c of list) {
        const text = String(c.text || c.content || "").trim();
        if (!text) continue;
        const cid = String(c.cid || c.id || "");
        if (cid && seen.has(cid)) continue;
        if (cid) seen.add(cid);

        const user = c.user || {};
        const secUid = String(user.sec_uid || "").trim();
        const item = {
          workId: `douyin:${awemeId}`,
          platform: "douyin",
          platformCommentId: cid,
          authorName: String(user.nickname || "匿名").trim(),
          authorUid: secUid,
          authorUrl: secUid ? `https://www.douyin.com/user/${secUid}` : "",
          ipLocation: String(c.ip_label || c.ip_location || "").trim(),
          content: text,
          likeCount: Number(c.digg_count ?? c.likes) || 0,
          commentedAt: c.create_time ? new Date(Number(c.create_time) * 1000).toISOString() : "",
        };
        if (accept && !accept(item)) { pageDropped += 1; continue; }
        comments.push(item);
        pageKept.push(item);
        if (comments.length >= target) break;
      }
      onPage?.({ page: page + 1, got: list.length, kept: pageKept, dropped: pageDropped });

      const hasMore = data?.has_more === 1 || data?.has_more === true;
      const nextCursor = Number(data?.cursor ?? cursor + list.length);
      if (!hasMore || nextCursor <= cursor) break;
      cursor = nextCursor;
    }

    return comments;
  }
}
