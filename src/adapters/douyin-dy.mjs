import { BaseSourceAdapter } from "./base.mjs";
import { ensureHiddenDyBrowser, DY_HOME } from "../../lib/qr-login.mjs";
import {
  dyStatus,
  searchVideos,
  listComments,
  openWork,
  listChats,
  followUser,
  openProfile,
  sendChat,
  secUidFromUrl,
} from "../../lib/dy.mjs";

/**
 * 抖音合规本地浏览器适配器（基于开源 CLI shuadouyin / dy）。
 * 不包含任何逆向签名或免登录爬虫，严格走本地真实浏览器登录态。
 */
export class DouyinDyAdapter extends BaseSourceAdapter {
  constructor() {
    super({
      id: "douyin-dy",
      name: "抖音（本地浏览器 dy）",
      platform: "douyin",
      capabilities: {
        searchWorks: true,
        fetchComments: true,
        sendDm: true,
        importFile: false,
      },
    });
  }

  async healthCheck() {
    const status = await dyStatus();
    return {
      ok: Boolean(status.ok),
      authenticated: Boolean(status.authenticated),
      loginRequired: Boolean(status.loginRequired),
      verificationRequired: Boolean(status.verificationRequired),
      userId: status.userId || null,
      message: status.error || (status.authenticated ? "已登录" : "未登录"),
    };
  }

  async searchWorks({ keyword, limit = 5 }) {
    await ensureHiddenDyBrowser(DY_HOME, { requireDy: true });
    const videos = await searchVideos(keyword, limit);
    return videos.map((v) => ({
      id: `douyin:${v.id}`,
      platform: "douyin",
      platformWorkId: String(v.id),
      keyword,
      title: v.title || "",
      workUrl: v.url || `https://www.douyin.com/video/${v.id}`,
    }));
  }

  async fetchComments({ platformWorkId, limit = 30, scrolls = 3 }) {
    await ensureHiddenDyBrowser(DY_HOME, { requireDy: true });
    await openWork(platformWorkId);
    const items = await listComments(platformWorkId, limit, scrolls);
    return items.map((c) => ({
      workId: `douyin:${platformWorkId}`,
      platform: "douyin",
      platformCommentId: c.id || "",
      authorName: c.author || "",
      authorUid: secUidFromUrl(c.authorUrl) || "",
      authorUrl: c.authorUrl || "",
      ipLocation: c.ipLocation || "",
      content: c.text,
      likeCount: c.likes ?? 0,
    }));
  }

  async sendDm({ authorUid, authorName, text, requestId }) {
    if (!authorUid) {
      return { ok: false, code: "NO_UID", message: "缺少用户 ID，无法关注和私信。" };
    }
    await openProfile(authorUid);
    await followUser(authorUid);
    const chats = await listChats();
    const secKey = authorUid ? `secuid:${authorUid}` : "";
    const nick = String(authorName || "").trim();
    const chat =
      (secKey && chats.find((c) => c.id === secKey)) ||
      (nick && nick !== "匿名" && chats.find((c) => c.name && c.name === nick)) ||
      null;
    if (!chat) {
      return {
        ok: false,
        code: "NEED_CHAT",
        message: "对方尚未建立私信会话，请先在主页手动点一次「私信」再重试。",
      };
    }
    await sendChat(chat.id, text, requestId);
    return { ok: true };
  }
}
