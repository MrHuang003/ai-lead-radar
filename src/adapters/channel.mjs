import { BaseSourceAdapter } from "./base.mjs";

/**
 * 通道适配器：把一个通道下的抖音、小红书适配器打包成一个选项，一次搜两个平台。
 * - searchWorks：每个平台各取 limit 篇，结果合在一起；一个平台失败不影响另一个，失败原因写进日志。
 * - fetchComments：按作品所属平台转给对应的成员适配器（见 memberFor）。
 */
export class ChannelAdapter extends BaseSourceAdapter {
  constructor({ id, name, members, resolve }) {
    super({
      id,
      name,
      platform: "multi",
      capabilities: { searchWorks: true, fetchComments: true, sendDm: false, importFile: false },
    });
    this.members = members; // [{ platform, label, adapterId }]
    this.resolve = resolve; // (adapterId) => adapter
  }

  memberFor(platform) {
    const m = this.members.find((x) => x.platform === platform);
    return m ? this.resolve(m.adapterId) : null;
  }

  async healthCheck() {
    const parts = await Promise.all(
      this.members.map(async (m) => {
        const a = this.resolve(m.adapterId);
        const h = a ? await a.healthCheck().catch((e) => ({ ok: false, message: e.message })) : { ok: false, message: "未注册" };
        return { ...m, ok: Boolean(h.ok), message: h.message || "" };
      }),
    );
    return {
      ok: parts.some((p) => p.ok),
      authenticated: parts.some((p) => p.ok),
      members: parts,
      message: parts.map((p) => `${p.label}：${p.ok ? "可用" : p.message || "不可用"}`).join("；"),
    };
  }

  async searchWorks({ keyword, limit = 20, filters = null, accept = null, log = null, onPage = null, onMemberDone = null, maxPages = 10, stopAfterEmpty = 0 }) {
    const results = await Promise.all(
      this.members.map(async (m) => {
        const a = this.resolve(m.adapterId);
        if (!a) return { m, works: [], error: "适配器未注册" };
        try {
          const works = await a.searchWorks({ keyword, limit, filters, accept, onPage, maxPages, stopAfterEmpty });
          onMemberDone?.({ platform: m.platform, works });
          return { m, works };
        } catch (error) {
          onMemberDone?.({ platform: m.platform, works: [], error: error.message });
          return { m, works: [], error: error.message };
        }
      }),
    );
    for (const r of results) {
      if (log) log(r.error ? `${r.m.label}没搜到：${r.error}` : `${r.m.label}搜到 ${r.works.length} 篇`);
    }
    if (results.every((r) => r.error)) {
      throw new Error(results.map((r) => `${r.m.label}：${r.error}`).join("；"));
    }
    return results.flatMap((r) => r.works);
  }

  async fetchComments({ platform, ...rest }) {
    const a = this.memberFor(platform);
    if (!a) throw new Error(`${this.name} 不支持平台 ${platform}`);
    return a.fetchComments(rest);
  }
}
