// 启动前校验 Node.js 版本（项目依赖内置 node:sqlite，需 >= 22.19）
const raw = String(process.versions.node || "0.0.0");
const [major = 0, minor = 0] = raw.split(".").map((n) => Number.parseInt(n, 10) || 0);

if (major < 22 || (major === 22 && minor < 19)) {
  console.error("");
  console.error(`❌ 当前 Node.js 版本过低：v${raw}（需要 Node.js 22.19 或更高版本）`);
  console.error("   请前往 https://nodejs.org 升级到 Node.js 22 LTS 或 24 LTS 后再启动。");
  console.error(`   Current Node.js v${raw} is unsupported. Please upgrade to Node.js >= 22.19.`);
  console.error("");
  process.exit(1);
}

await import("../server.mjs");
