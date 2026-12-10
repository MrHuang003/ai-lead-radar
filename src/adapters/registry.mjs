import { validateAdapter } from "./base.mjs";
import { DouyinDyAdapter } from "./douyin-dy.mjs";
import { TikHubDouyinAdapter } from "./tikhub-douyin.mjs";
import { XhsMcpAdapter } from "./xhs-mcp.mjs";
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
    registerAdapter(new CsvImportAdapter());
  }
  return listAdapters();
}
