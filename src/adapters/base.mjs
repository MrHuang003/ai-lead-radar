/**
 * 数据源适配器标准契约（对应 docs/SPEC.md 第五节）。
 * 所有平台采集器与导入器均需实现该基类并声明自身能力边界。
 */
export class BaseSourceAdapter {
  constructor({ id, name, platform, capabilities = {} }) {
    if (!id || !name || !platform) {
      throw new Error("SourceAdapter requires id, name, and platform.");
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
    return { ok: false, authenticated: false, message: "healthCheck not implemented" };
  }

  async searchWorks() {
    throw new Error(`Adapter ${this.id} does not support searchWorks.`);
  }

  async fetchComments() {
    throw new Error(`Adapter ${this.id} does not support fetchComments.`);
  }

  async importFile() {
    throw new Error(`Adapter ${this.id} does not support importFile.`);
  }

  async sendDm() {
    throw new Error(`Adapter ${this.id} does not support sendDm.`);
  }
}

export function validateAdapter(adapter) {
  if (!adapter || typeof adapter.id !== "string" || typeof adapter.healthCheck !== "function") {
    throw new Error("Invalid SourceAdapter instance.");
  }
  return adapter;
}
