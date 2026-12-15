# 更新日志 · Changelog

本项目采用语义化版本号记录重要里程碑。

## [v1.0.0] - 2026-12-15

首个开源正式版本发布 🎉

### ✨ 核心能力
- **100% 本地优先架构**：基于 Node.js 22+ 原生 SQLite 持久化存储，数据完全留在本机 `data/` 目录，默认零云端上传。
- **双平台合规采集 ＋ 通用表格导入**：内置抖音（`shuadouyin`）、小红书（`xiaohongshu-mcp`）本地浏览器适配器、TikHub 免登录通道，以及任意平台 CSV / Excel 评论表导入与自动去重。
- **7 大免密钥 AI 通道 ＋ 多模型联合打分**：支持腾讯 WorkBuddy（微信扫码）、通义千问 Qwen、月之暗面 Kimi、本机 Antigravity CLI、本机 Ollama、Claude Code、Codex CLI，以及任意 OpenAI `/v1` 兼容接口；支持最多 3 模型联合打分与关键词兜底。
- **9 工具标准 MCP Server**：一键安全合并写入 9 大主流 AI 客户端配置（WorkBuddy / Trae / Cursor / Claude Code / Claude Desktop / Codex / Windsurf / Gemini CLI / Antigravity），写入前自动备份，安全隔离外发动作。
- **人在回路防封号触达引擎**：默认开启演练模式（`dryRun: true`）；支持抖音私信＋兜底回评、小红书关注＋评论区精准回复、1–10 账号轮换、单号每日额度看板、30–90 秒随机延迟、风控自动熔断与执行期安全取消。
- **苹果极简风界面与流式 AI 助手**：18 套护眼浅/暗色主题、4 档毛玻璃质感、5 档字号缩放、紧凑双通道客户卡与三态语义进度条，右侧内置流式 AI 助手支持自然语言遥控采集、筛选与爆款拆解。
- **中文大白话报错与高可用保活**：前后端统一中文报错翻译、服务端异常防崩保活与 `data/server.log` 自动轮转日志，Windows 一键无黑框后台启动脚本。
