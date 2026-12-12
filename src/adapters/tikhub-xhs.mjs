import { BaseSourceAdapter } from "./base.mjs";
import { TikHubDouyinAdapter } from "./tikhub-douyin.mjs";
import { tikhubXhsTimeFilter } from "../engine/collect-filters.mjs";

/** 工作台筛选值 → 小红书 app_v2/search_notes 的参数 */
const XHS_SORT = { "0": "general", "1": "popularity_descending", "2": "time_descending" };
const XHS_NOTE_TYPE = { "0": "不限", "1": "视频笔记", "2": "普通笔记" };

const toNum = (v) => {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  const s = String(v).trim();
  const m = s.match(/^([\d.]+)\s*(万|w|k|千)?/i);
  if (!m) return Number(s) || 0;
  const base = Number(m[1]) || 0;
  const unit = (m[2] || "").toLowerCase();
  return Math.round(unit === "万" || unit === "w" ? base * 10000 : unit === "k" || unit === "千" ? base * 1000 : base);
};

const toIso = (t) => {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return "";
  return new Date(n > 1e12 ? n : n * 1000).toISOString();
};

/**
 * 小红书 TikHub 免登录适配器：搜笔记、采评论都走 TikHub App V2 接口，与抖音 TikHub 共用同一个 API Key。
 */
export class TikHubXhsAdapter extends BaseSourceAdapter {
  constructor(options = {}) {
    super({
      id: "tikhub-xhs",
      name: "小红书（TikHub 高速免登录）",
      platform: "xhs",
      capabilities: { searchWorks: true, fetchComments: true, sendDm: false, importFile: false },
    });
    // 复用抖音 TikHub 适配器的 Key 读取、鉴权和请求逻辑
    this.core = new TikHubDouyinAdapter(options);
  }

  async healthCheck() {
    return this.core.healthCheck();
  }

  /** 小红书接口外层 code=200，里层 data.code 非 0 表示上游失败 */
  async call(pathWithQuery) {
    const data = await this.core.request(pathWithQuery);
    const inner = data?.data && typeof data.data === "object" ? data : null;
    if (inner && inner.success !== undefined && String(inner.success) !== "true" && String(inner.code) !== "0") {
      throw new Error(`TikHub 小红书接口返回失败：${inner.msg || inner.message || inner.code}`);
    }
    return inner ? inner.data : data;
  }

  /** 小红书搜索上游时好时坏，返回 HTTP 400「请重试，本次不扣费」时自动再试 2 次 */
  async callWithRetry(pathWithQuery, tries = 3) {
    let lastError;
    for (let i = 0; i < tries; i++) {
      try {
        return await this.call(pathWithQuery);
      } catch (error) {
        lastError = error;
        if (!/HTTP 400/.test(error.message)) throw error;
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
      }
    }
    throw new Error(`${lastError.message.slice(0, 40)}…（TikHub 小红书搜索上游暂时不可用，已重试 ${tries} 次，未扣费，稍后再试）`);
  }

  async searchWorks({ keyword, limit = 20, filters = null, accept = null, onPage = null, maxPages = 10, stopAfterEmpty = 0 }) {
    let emptyPages = 0; // 连续几页一篇都没收下
    const f = filters || {};
    const target = Math.max(1, Math.min(150, Number(limit) || 20));
    const works = [];
    const seen = new Set();
    let searchId = "";
    let sessionId = "";

    for (let page = 1; page <= Math.min(10, maxPages) && works.length < target; page++) {
      const qs = new URLSearchParams({
        keyword,
        page: String(page),
        sort_type: XHS_SORT[f.sortType] || "general",
        note_type: XHS_NOTE_TYPE[f.contentType] || "不限",
        time_filter: tikhubXhsTimeFilter(f.publishDays),
      });
      if (searchId) qs.set("search_id", searchId);
      if (sessionId) qs.set("search_session_id", sessionId);
      let data;
      try {
        data = await this.callWithRetry(`/api/v1/xiaohongshu/app_v2/search_notes?${qs.toString()}`);
      } catch (error) {
        if (page === 1) throw new Error(`TikHub 小红书搜索失败：${error.message}`);
        break; // 翻页失败就用已拿到的结果
      }
      const list = Array.isArray(data?.items) ? data.items : Array.isArray(data?.notes) ? data.notes : Array.isArray(data) ? data : [];
      if (!list.length) break;
      const pageKept = [];
      let pageDropped = 0;

      for (const item of list) {
        const note = item?.note || item?.note_card || item?.noteCard || item;
        const noteId = String(note?.id || note?.note_id || item?.id || "").trim();
        if (!noteId || seen.has(noteId)) continue;
        if (item?.model_type && item.model_type !== "note") continue;
        seen.add(noteId);
        const user = note.user || {};
        const userId = String(user.userid || user.user_id || user.id || "").trim();
        const xsec = String(note.xsec_token || item.xsec_token || "").trim();
        const work = {
          id: `xhs:${noteId}`,
          platform: "xhs",
          platformWorkId: noteId,
          keyword,
          title: String(note.title || note.display_title || note.desc || noteId).trim().slice(0, 200),
          authorName: String(user.nickname || user.nick_name || "").trim(),
          authorUrl: userId ? `https://www.xiaohongshu.com/user/profile/${userId}` : "",
          workUrl: `https://www.xiaohongshu.com/explore/${noteId}${xsec ? `?xsec_token=${encodeURIComponent(xsec)}` : ""}`,
          likeCount: toNum(note.liked_count ?? note.likes ?? note.interact_info?.liked_count),
          commentCount: toNum(note.comments_count ?? note.comment_count ?? note.interact_info?.comment_count),
          publishedAt: toIso(note.timestamp ?? note.time ?? note.publish_time ?? note.create_time),
        };
        if (accept && !accept(work)) { pageDropped += 1; continue; }
        works.push(work);
        pageKept.push(work);
        if (works.length >= target) break;
      }
      onPage?.({ platform: "xhs", page, got: list.length, kept: pageKept, dropped: pageDropped });
      // 连续 N 页一篇都不收（多半已经搜到不相关的补位结果了），不再往后翻
      emptyPages = pageKept.length ? 0 : emptyPages + 1;
      if (stopAfterEmpty && emptyPages >= stopAfterEmpty) break;

      searchId = String(data?.search_id || searchId || "");
      sessionId = String(data?.search_session_id || data?.session_id || sessionId || "");
      if (data?.has_more === false || String(data?.has_more) === "false") break;
    }
    return works;
  }

  async fetchComments({ platformWorkId, limit = 100, accept = null, onPage = null }) {
    const noteId = String(platformWorkId || "").trim();
    const target = Math.max(5, Math.min(500, Number(limit) || 100));
    const comments = [];
    const seen = new Set();
    let cursor = "";
    let index = 0;
    let pageArea = "UNFOLDED";

    const maxPages = accept ? 25 : Math.min(25, Math.ceil(target / 10) + 2);
    for (let page = 0; page < maxPages && comments.length < target; page++) {
      const qs = new URLSearchParams({ note_id: noteId, index: String(index), pageArea, sort_strategy: "latest_v2" });
      if (cursor) qs.set("cursor", cursor);
      const data = await this.call(`/api/v1/xiaohongshu/app_v2/get_note_comments?${qs.toString()}`);
      const list = Array.isArray(data?.comments) ? data.comments : [];
      if (!list.length) break;
      const pageKept = [];
      let pageDropped = 0;

      for (const c of list) {
        const text = String(c.content || "").trim();
        const cid = String(c.id || "");
        if (!text || (cid && seen.has(cid))) continue;
        if (cid) seen.add(cid);
        const user = c.user || {};
        const uid = String(user.userid || user.user_id || "").trim();
        const item = {
          workId: `xhs:${noteId}`,
          platform: "xhs",
          platformCommentId: cid,
          authorName: String(user.nickname || "匿名").trim(),
          authorUid: uid,
          authorUrl: uid ? `https://www.xiaohongshu.com/user/profile/${uid}` : "",
          ipLocation: String(c.ip_location || c.ip_label || "").trim(),
          content: text,
          likeCount: toNum(c.like_count),
          commentedAt: toIso(c.time ?? c.create_time),
        };
        if (accept && !accept(item)) { pageDropped += 1; continue; }
        comments.push(item);
        pageKept.push(item);
        if (comments.length >= target) break;
      }
      onPage?.({ page: page + 1, got: list.length, kept: pageKept, dropped: pageDropped });

      const hasMore = data?.has_more === true || String(data?.has_more) === "true";
      const nextCursor = String(data?.cursor || "");
      if (!hasMore || !nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
      index += list.length;
      if (data?.pageArea) pageArea = String(data.pageArea);
    }
    return comments;
  }
}
