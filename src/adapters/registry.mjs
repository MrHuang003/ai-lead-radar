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

/** 按平台选通道：每个平台 tikhub / local / off */
export const SOURCE_MEMBERS = {
  douyin: { label: "抖音", tikhub: "tikhub-douyin", local: "douyin-dy" },
  xhs: { label: "小红书", tikhub: "tikhub-xhs", local: "xhs-mcp" },
};
const SOURCE_NAMES = { tikhub: "TikHub", local: "本地浏览器" };

/** 解析 mix:douyin=tikhub,xhs=local；格式不对返回 null */
export function parseMixId(id) {
  const m = /^mix:(.+)$/.exec(String(id || ""));
  if (!m) return null;
  const sources = {};
  for (const part of m[1].split(",")) {
    const [platform, channel] = part.split("=");
    if (!SOURCE_MEMBERS[platform] || !["tikhub", "local", "off"].includes(channel)) return null;
    sources[platform] = channel;
  }
  return Object.values(sources).some((c) => c !== "off") ? sources : null;
}

function mixAdapter(id, sources) {
  const members = Object.entries(sources)
    .filter(([, c]) => c !== "off")
    .map(([platform, c]) => ({ platform, label: SOURCE_MEMBERS[platform].label, adapterId: SOURCE_MEMBERS[platform][c] }));
  const name = Object.entries(sources)
    .filter(([, c]) => c !== "off")
    .map(([p, c]) => `${SOURCE_MEMBERS[p].label}走${SOURCE_NAMES[c]}`)
    .join("、");
  return new ChannelAdapter({ id, name, members, resolve: (x) => registry.get(x) || null });
}

export function getAdapter(id) {
  if (registry.has(id)) return registry.get(id);
  const sources = parseMixId(id);
  return sources ? mixAdapter(id, sources) : null;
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
