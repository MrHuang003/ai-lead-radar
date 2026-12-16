import { BaseSourceAdapter } from "./base.mjs";
import { getSettings } from "../db/index.mjs";
import { ensureXhsService } from "../../lib/qr-login.mjs";

const DEFAULT_XHS_MCP_URL = "http://127.0.0.1:18060/mcp";

/**
 * 小红书合规适配器（对接社区开源 xiaohongshu-mcp 服务，不含任何逆向签名或私有爬虫）。
 * 默认通过标准 JSON-RPC over HTTP 调用本地 xiaohongshu-mcp（http://127.0.0.1:18060/mcp）。
 */
export class XhsMcpAdapter extends BaseSourceAdapter {
  constructor(options = {}) {
    super({
      id: "xhs-mcp",
      name: "小红书（xiaohongshu-mcp）",
      platform: "xhs",
      capabilities: {
        searchWorks: true,
        fetchComments: true,
        sendDm: false,
        importFile: false,
      },
    });
    this.customEndpoint = options.endpoint || "";
    this.xsecTokenCache = new Map();
  }

  getEndpoint() {
    if (this.customEndpoint) return this.customEndpoint;
    const settings = getSettings();
    return String(settings.xhsMcpUrl || process.env.XHS_MCP_URL || DEFAULT_XHS_MCP_URL).trim();
  }

  async callMcpTool(toolName, args = {}) {
    const endpoint = this.getEndpoint();
    // 本机服务没开就后台静默拉起（和扫码登录同一套）；连不上远端地址时照旧报错
    if (!this.customEndpoint) {
      try {
        await ensureXhsService(getSettings());
      } catch {
        /* 下面的请求会给出具体错误 */
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: { name: toolName, arguments: args },
        }),
        signal: controller.signal,
      });
      const text = await resp.text();
      if (!resp.ok) {
        throw new Error(`xiaohongshu-mcp 返回 HTTP ${resp.status}：${text.slice(0, 160)}`);
      }
      // 兼容标准 JSON 与 SSE data: 行
      let json = null;
      if (text.trim().startsWith("{")) {
        json = JSON.parse(text);
      } else {
        const dataLines = text
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
          .filter(Boolean);
        for (let i = dataLines.length - 1; i >= 0; i--) {
          try {
            json = JSON.parse(dataLines[i]);
            break;
          } catch {
            /* continue */
          }
        }
      }
      if (!json) throw new Error("xiaohongshu-mcp 返回格式无法解析。");
      if (json.error) throw new Error(json.error.message || "MCP 调用失败");

      const contentText = json.result?.content?.[0]?.text;
      if (json.result?.isError) {
        throw new Error(String(contentText || "xiaohongshu-mcp 工具执行失败").slice(0, 200));
      }
      if (typeof contentText === "string") {
        try {
          return JSON.parse(contentText);
        } catch {
          return { text: contentText };
        }
      }
      return json.result || {};
    } finally {
      clearTimeout(timer);
    }
  }

  async healthCheck() {
    try {
      const data = await this.callMcpTool("check_login_status", {});
      const raw = JSON.stringify(data);
      const loggedIn =
        Boolean(data?.logged_in ?? data?.is_logged_in ?? data?.authenticated) ||
        (/已登录|logged.?in/i.test(raw) && !/未登录|not.?logged/i.test(raw));
      return {
        ok: true,
        authenticated: loggedIn,
        endpoint: this.getEndpoint(),
        message: loggedIn ? "小红书 MCP 已连接且已登录" : "小红书 MCP 已连接，需先扫码登录",
      };
    } catch (error) {
      return {
        ok: false,
        authenticated: false,
        endpoint: this.getEndpoint(),
        message: `未连接到 xiaohongshu-mcp（${error.message}）`,
      };
    }
  }

  async searchWorks({ keyword, limit = 20 }) {
    const data = await this.callMcpTool("search_feeds", { keyword });
    const feeds = Array.isArray(data?.feeds) ? data.feeds : Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    const results = [];
    for (const item of feeds.slice(0, limit)) {
      const noteCard = item.noteCard || item.note_card || item;
      const noteId = String(item.id || item.note_id || noteCard.noteId || noteCard.id || "").trim();
      if (!noteId) continue;
      const xsecToken = String(item.xsecToken || item.xsec_token || noteCard.xsecToken || "").trim();
      if (xsecToken) {
        this.xsecTokenCache.delete(noteId);
        this.xsecTokenCache.set(noteId, xsecToken);
        if (this.xsecTokenCache.size > 1000) {
          const oldest = this.xsecTokenCache.keys().next().value;
          this.xsecTokenCache.delete(oldest);
        }
      }
      const user = noteCard.user || item.user || {};
      const interact = noteCard.interactInfo || noteCard.interact_info || item.interactInfo || {};
      results.push({
        id: `xhs:${noteId}`,
        platform: "xhs",
        platformWorkId: noteId,
        keyword,
        title: String(noteCard.displayTitle || noteCard.title || item.title || noteId).trim(),
        authorName: String(user.nickname || user.nickName || item.author || "").trim(),
        authorUrl: user.userId || user.user_id ? `https://www.xiaohongshu.com/user/profile/${user.userId || user.user_id}` : "",
        // 带上 xsec_token：之后回复评论要用
        xsecToken,
        workUrl: `https://www.xiaohongshu.com/explore/${noteId}${xsecToken ? `?xsec_token=${encodeURIComponent(xsecToken)}` : ""}`,
        likeCount: Number(interact.likedCount ?? interact.liked_count ?? item.likes) || 0,
        commentCount: Number(interact.commentCount ?? interact.comment_count ?? item.commentsCount) || 0,
      });
    }
    return results;
  }

  async fetchComments({ platformWorkId, limit = 50, xsecToken: givenToken = "" }) {
    const noteId = String(platformWorkId || "").trim();
    const xsecToken = givenToken || this.xsecTokenCache.get(noteId) || "";
    const data = await this.callMcpTool("get_feed_detail", {
      feed_id: noteId,
      xsec_token: xsecToken,
      load_all_comments: true,
      limit: Math.max(10, Math.min(200, Number(limit) || 50)),
    });

    const rawComments =
      data?.comments?.list ||
      data?.data?.comments?.list ||
      (Array.isArray(data?.comments) ? data.comments : []) ||
      [];

    const normalized = [];
    const pushOne = (c) => {
      const content = String(c.content || c.text || "").trim();
      if (!content) return;
      const user = c.userInfo || c.user_info || c.user || {};
      const uid = String(user.userId || user.user_id || c.authorUid || "").trim();
      normalized.push({
        workId: `xhs:${noteId}`,
        platform: "xhs",
        platformCommentId: String(c.id || c.comment_id || ""),
        authorName: String(user.nickname || user.nickName || c.author || "匿名").trim(),
        authorUid: uid,
        authorUrl: uid ? `https://www.xiaohongshu.com/user/profile/${uid}` : String(c.authorUrl || ""),
        ipLocation: String(c.ipLocation || c.ip_location || "").trim(),
        content,
        likeCount: Number(c.likeCount ?? c.like_count ?? c.likes) || 0,
        commentedAt: c.createTime ? new Date(Number(c.createTime)).toISOString() : String(c.commentedAt || ""),
      });
    };

    for (const c of rawComments) {
      pushOne(c);
      if (Array.isArray(c.subComments || c.sub_comments)) {
        for (const sub of c.subComments || c.sub_comments) pushOne(sub);
      }
      if (normalized.length >= limit) break;
    }

    return normalized.slice(0, limit);
  }
}
