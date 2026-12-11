import { validateAdapter } from "./base.mjs";
import { DouyinDyAdapter } from "./douyin-dy.mjs";
import { TikHubDouyinAdapter } from "./tikhub-douyin.mjs";
import { XhsMcpAdapter } from "./xhs-mcp.mjs";
import { TikHubXhsAdapter } from "./tikhub-xhs.mjs";
import { ChannelAdapter } from "./channel.mjs";
import { CsvImportAdapter } from "./csv-import.mjs";

const registry = new Map();

export function registerAdapter(adapter) {
  validateAdapter(adapter);
  registry.set(adapter.id, adapter);
  return adapter;
}

export function getAdapter(id) {
  return registry.get(id) || null;
}

export function listAdapters() {
  return [...registry.values()].map((a) => ({
    id: a.id,
    name: a.name,
    platform: a.platform,
    capabilities: a.capabilities,
  }));
}

export function initDefaultAdapters() {
  if (!registry.size) {
    registerAdapter(new TikHubDouyinAdapter());
    registerAdapter(new DouyinDyAdapter());
    registerAdapter(new XhsMcpAdapter());
    registerAdapter(new TikHubXhsAdapter());
    // 搜索面板只露出这两个通道，每个通道一次搜抖音+小红书
    registerAdapter(
      new ChannelAdapter({
        id: "tikhub",
        name: "TikHub（抖音+小红书）",
        members: [
          { platform: "douyin", label: "抖音", adapterId: "tikhub-douyin" },
          { platform: "xhs", label: "小红书", adapterId: "tikhub-xhs" },
        ],
        resolve: getAdapter,
      }),
    );
    registerAdapter(
      new ChannelAdapter({
        id: "local",
        name: "本地浏览器插件（抖音+小红书）",
        members: [
          { platform: "douyin", label: "抖音", adapterId: "douyin-dy" },
          { platform: "xhs", label: "小红书", adapterId: "xhs-mcp" },
        ],
        resolve: getAdapter,
      }),
    );
    registerAdapter(new CsvImportAdapter());
  }
  return listAdapters();
}
