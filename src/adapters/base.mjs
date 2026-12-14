/**
 * 数据源适配器标准契约（对应 docs/SPEC.md 第五节）。
 * 所有平台采集器与导入器均需实现该基类并声明自身能力边界。
 */
export class BaseSourceAdapter {
  constructor({ id, name, platform, capabilities = {} }) {
    if (!id || !name || !platform) {
      throw new Error("数据源适配器缺少必要字段（编号、名称或平台）。");
    }
    this.id = id;
    this.name = name;
    this.platform = platform;
    this.capabilities = {
      searchWorks: Boolean(capabilities.searchWorks),
      fetchComments: Boolean(capabilities.fetchComments),
      sendDm: Boolean(capabilities.sendDm),
      importFile: Boolean(capabilities.importFile),
    };
  }

  async healthCheck() {
    return { ok: false, authenticated: false, message: "该适配器暂未实现连通检测" };
  }

  async searchWorks() {
    throw new Error(`适配器 ${this.id} 不支持搜索作品。`);
  }

  async fetchComments() {
    throw new Error(`适配器 ${this.id} 不支持采集评论。`);
  }

  async importFile() {
    throw new Error(`适配器 ${this.id} 不支持导入表格文件。`);
  }

  async sendDm() {
    throw new Error(`适配器 ${this.id} 不支持发送私信。`);
  }
}

export function validateAdapter(adapter) {
  if (!adapter || typeof adapter.id !== "string" || typeof adapter.healthCheck !== "function") {
    throw new Error("无效的数据源适配器实例。");
  }
  return adapter;
}
