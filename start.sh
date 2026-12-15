#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 没找到 Node.js，请先安装 Node.js 22.19 以上：https://nodejs.org"
  exit 1
fi

node -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<22||(a===22&&b<19)){console.error('❌ 当前 Node.js 版本过低：v'+process.versions.node+'，需要 22.19 以上：https://nodejs.org'); process.exit(2)}"

if [ ! -d "node_modules/express" ]; then
  echo "首次运行，正在安装依赖……"
  npm install --no-audit --no-fund
fi

mkdir -p data

URL="http://127.0.0.1:${PORT:-4173}"
if curl -fsS "$URL/api/health" >/dev/null 2>&1; then
  echo "服务已在运行：$URL"
  (command -v open >/dev/null 2>&1 && open "$URL") || (command -v xdg-open >/dev/null 2>&1 && xdg-open "$URL") || true
  exit 0
fi

echo "正在启动 AI 自动获客工作台（$URL）……"
(
  for _ in $(seq 1 30); do
    if curl -fsS "$URL/api/health" >/dev/null 2>&1; then
      (command -v open >/dev/null 2>&1 && open "$URL") || (command -v xdg-open >/dev/null 2>&1 && xdg-open "$URL") || true
      break
    fi
    sleep 0.4
  done
) &

exec node scripts/launch.mjs
