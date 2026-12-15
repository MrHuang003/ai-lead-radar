# 贡献指南 · Contributing Guide

欢迎参与 **AI 自动获客工作台（AI Lead Radar）** 的开源共建！无论是修一个界面小问题、补充新平台适配器、完善英文文档，还是分享行业筛选词库，都非常欢迎。

## 一、合规红线（提交前必读）

本项目定位为 **本地优先、合规、人在回路（Human-in-the-Loop）** 的社媒线索与内容情报工作台。以下内容**严禁合入主仓**：

- 任何平台逆向签名算法（如 `a_bogus` 等私有签名逆向）
- 绕过验证码、滑块风控或平台权限限制的脚本
- 免登录高并发爬虫或无人值守自动群发/刷屏工具
- 真实用户的 Cookie、API 密钥、本机绝对路径或运行数据库（`data/`、`*.sqlite`、`.env`）

## 二、本地开发与测试

前置环境：Node.js `>= 22.19`（ESM 模块，支持 Windows 与 macOS）。

```bash
git clone https://github.com/MrHuang003/ai-lead-radar.git
cd ai-lead-radar
npm install
npm run dev      # 本地热重载启动（默认 http://127.0.0.1:4173）
```

提交 Pull Request 前请先在本地跑通以下检查：

```bash
npm run check    # 全仓语法自检
npm test         # 单元测试
```

## 三、如何贡献新平台适配器或新功能

1. 涉及数据库表结构、适配器契约、AI 分片协议或 MCP 工具定义前，请先阅读 [docs/SPEC.md](./docs/SPEC.md)。
2. 适配器统一继承 `src/adapters/base.mjs`，仅通过合规本地浏览器工具、官方开放接口或用户自行导入的 CSV / Excel 表格获取公开数据。
3. 任何外发互动动作必须默认开启演练模式（`dryRun: true`），经人工审核后按限流与随机延迟执行。
4. 涉及前端界面改动，请在桌面、半屏、窄屏三种宽度下确认无横向溢出且浏览器控制台零报错。
5. 建议先在 [GitHub Discussions](https://github.com/MrHuang003/ai-lead-radar/discussions) 或 Issue 中简述方案，确认方向一致后再提 PR，避免重复劳动。

---

## English Quick Guide

Contributions are warmly welcome!

1. **Compliance first**: Never submit reverse-engineered signing algorithms, anti-bot/CAPTCHA bypasses, unattended spam scripts, or personal credentials/data (`data/`, `*.sqlite`, `.env`).
2. **Setup**: Requires Node.js `>= 22.19`. Run `npm install && npm run dev`.
3. **Verify before PR**: Run `npm run check && npm test` and update [docs/SPEC.md](./docs/SPEC.md) if you modify database schemas, adapter contracts, or MCP tool definitions.
