<div align="center">

# ⚡ AI 自动获客工作台（AI Lead Radar）

**🌐 简体中文** ｜ **[English README →](./README.en.md)**

[![CI](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f883d.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.19%2B-0969da.svg)](https://nodejs.org)
[![MCP Server](https://img.shields.io/badge/MCP_Server-9_Tools-7a5af8.svg)](./docs/MCP接入指南.md)
[![Local-First](https://img.shields.io/badge/Privacy-100%25_Local--First-2d5a3d.svg)](#-核心特性)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)
[![GitHub Stars](https://img.shields.io/github/stars/MrHuang003/ai-lead-radar?style=social)](https://github.com/MrHuang003/ai-lead-radar)

**本地优先、插件化、支持 9 工具标准 MCP 的开源 AI 社媒线索与内容情报工作台**

搜同行作品或导入评论表格 → AI 分片识别高意向客户并同步拟好「评论＋私信」双话术 → 人工审核确认后按拟人化节奏安全触达，同时拆解同行爆款结构。

[30 秒上手](#-30-秒快速上手) · [对比传统方案](#-为什么用它而不是脚本或云端-saas) · [9 大 MCP 生态](#-ai-模型与-9-大-mcp-客户端生态) · [界面实拍](#-界面实拍与首次使用步骤) · [社区与交流群](#-社区交流与新平台投票)

<br />

<img src="./docs/assets/demo.gif" alt="AI 获客雷达 12 秒全流程演示" width="880" />

</div>

---

## ✨ 核心特性

- **100% 本地优先，数据不出本机**：所有作品、评论、客户与 SQLite 数据库全部留在你电脑的 `data/` 目录（默认已被 `.gitignore` 忽略），不上传任何云端服务器。
- **抖音 / 小红书全闭环 ＋ 通用表格导入**：通过统一适配器接入合规本地浏览器（抖音 `shuadouyin` / 小红书 `xiaohongshu-mcp`）、[TikHub](https://user.tikhub.io/register?ref=raAd4ufg) 免登录通道（含作者推荐链接），以及任意平台导出的 CSV / Excel 评论表（详见 [docs/SPEC.md](./docs/SPEC.md)）。
- **7 大免 Key AI 通道 ＋ 多模型联合打分**：开箱支持 **腾讯 WorkBuddy（微信扫码）、通义千问 Qwen、月之暗面 Kimi、本机 Antigravity CLI、本机 Ollama、Claude Code、Codex CLI**，兼容任意 OpenAI `/v1` 接口（DeepSeek / 火山方舟 / 硅基流动 / OpenRouter 等）并支持最多 3 个模型共同打分，最后有关键词规则兜底。
- **9 工具标准 MCP 双向互联**：一键写入 **WorkBuddy / Trae / Cursor / Claude Code / Claude Desktop / Codex / Windsurf / Gemini CLI / Antigravity** 配置，用外部 AI 客户端自带大模型零 Key 挑客写稿并写回「待你确认」。
- **人在回路防封号护栏与双通道触达**：新装默认演练模式（`dryRun: true`），必须逐条人工改稿确认才发；支持抖音私信＋兜底回评、小红书关注＋评论区精准回复、30–90 秒随机间隔、单号每日上限 20 条、多号自动轮换、执行期安全取消与风控自动熔断。
- **开箱即用的清爽高颜值界面**：自带苹果极简毛玻璃风格、18 套护眼浅/暗色主题、5 档字号缩放与右侧流式 AI 助手，一句话即可遥控采集与筛选。

---

## 🔍 为什么用它而不是脚本或云端 SaaS？

| 对比维度 | 开源爬虫/群发脚本 | 收费云端获客 SaaS | ⚡ AI 自动获客工作台 |
| --- | --- | --- | --- |
| **数据与账号隐私** | 易误传配置或硬编码 Cookie | 账号/客户全放别人云端 | **100% 本地 SQLite，数据不出本机** |
| **封号风险控制** | 高频群发极易触发风控 | 黑盒调度，出事难追溯 | **默认演练＋逐条人工审稿＋限额熔断** |
| **AI 使用门槛** | 要买 API Key、自己写提示词 | 按条加价，绑定固定模型 | **7 家免 Key 通道＋任意 OpenAI 接口＋9 家 MCP** |
| **上手与可维护性** | 改代码跑命令，报错难看懂 | 按月付费、功能锁死 | **AI 一键部署＋中文大白话报错＋MIT 开源可二开** |

---

## 🚀 30 秒快速上手

### 方式一：复制给你的 AI 一键部署（最省事）

适用于 WorkBuddy、Trae、Cursor、Claude Code、Codex 等能在电脑上执行命令的 AI 工具，直接复制发给它：

```text
请帮我在这台电脑上装好「AI 获客雷达」工作台并打开：
1. 确认已装 Node.js 22.19 以上和 Google Chrome，没有就先装。
2. 克隆 https://github.com/MrHuang003/ai-lead-radar.git ，进目录运行 npm install。
3. 在克隆目录运行 npm start（Windows 也可以双击「启动获客雷达.bat」）。
4. 用浏览器打开 http://127.0.0.1:4173 ，告诉我打开了没有。
```

### 方式二：手动 4 行命令启动

前置环境：Node.js `>= 22.19`（支持 Windows 与 macOS）；如需使用抖音本地采集，另装 Chrome 与 `npm install -g shuadouyin`。

```bash
git clone https://github.com/MrHuang003/ai-lead-radar.git
cd ai-lead-radar
npm install
npm start
```

启动后在浏览器打开 `http://127.0.0.1:4173`。

---

## 🔌 AI 模型与 9 大 MCP 客户端生态

| 接入层级 | 开箱支持的国内外工具 |
| --- | --- |
| **免填 API Key 主卡（7 家）** | 腾讯 WorkBuddy（微信扫码） · 通义千问 Qwen · 月之暗面 Kimi · 本机 Antigravity CLI · 本机 Ollama · Claude Code · Codex CLI |
| **OpenAI 兼容接口** | DeepSeek · 火山方舟豆包 · 硅基流动 · OpenAI · OpenRouter · LM Studio · 任意本机 `/v1` 兼容网关 |
| **一键写入 MCP 客户端（9 家）** | WorkBuddy · Trae · Cursor · Claude Code · Claude Desktop · Codex · Windsurf · Gemini CLI · Antigravity |

在工作台「账号与设置 → AI 与模型 → ② MCP 接入」可一键自动合并写入配置文件（写入前自动备份，不覆盖已有服务）；也可以手动加入以下标准 JSON（详见 [docs/MCP接入指南.md](./docs/MCP接入指南.md)）：

```json
{
  "mcpServers": {
    "ai-lead-radar": {
      "command": "node",
      "args": ["<克隆目录>/src/mcp/server.mjs"]
    }
  }
}
```

> 安全边界：MCP 只暴露搜作品、采评论、挑客户、拟稿送入「待你确认」和群/飞书表推送等 9 个工具，**绝不暴露任何自动发私信或发评论接口**；扫码登录与确认发送一律回网页人工把关。

---

## 🖥 界面实拍与首次使用步骤

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/ui-comments.png" alt="评论池与 AI 助手" />
      <p align="center"><sub>评论池自动去重、AI 分片筛选与右侧流式 AI 助手</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/assets/ui-leads.png" alt="客户池与私信草稿" />
      <p align="center"><sub>高意向客户卡片：综合评分、判断理由与可编辑私信草稿</sub></p>
    </td>
  </tr>
</table>

1. **接 AI 模型**：打开「账号与设置 → AI 与模型」，用微信/网页扫码登录 WorkBuddy / 通义千问 / Kimi，或接入 Ollama / 自定义 API。
2. **填基础业务**：在「基础业务」贴一段业务介绍让 AI 自动拆栏，或配置搜索词库与行业关键词。
3. **登小号或导表格**：在「平台接入」用抖音/小红书小号扫码登记（勿用发内容主号），也可直接在评论池导入 CSV / Excel 评论表。
4. **挑客与审稿**：回到「作品采集」输入关键词或让右侧 AI 助手遥控跑一轮，进「客户库」逐条改稿确认；先在默认演练模式下确认节奏无误，再按需关闭演练。

---

## 🛡 合规声明与文档导航

> **合规红线声明**：本项目开源主仓严禁包含任何平台逆向签名算法、绕过验证码/风控的私有协议、免登录高并发爬虫或无人值守自动群发脚本。所有外发互动默认开启演练模式（`dryRun: true`），必须经人工审核确认后按拟人化节奏执行，仅供合法合规的自有账号运营与研究使用。

- 架构设计、SQLite 表结构、适配器契约与 MCP 协议：[docs/SPEC.md](./docs/SPEC.md)
- MCP 智能体接入指南（中文）：[docs/MCP接入指南.md](./docs/MCP接入指南.md) ｜ [English MCP Guide](./docs/MCP-GUIDE.en.md)
- 贡献指南与新平台适配规范：[CONTRIBUTING.md](./CONTRIBUTING.md) ｜ 安全与合规政策：[SECURITY.md](./SECURITY.md)
- 版本更新日志：[CHANGELOG.md](./CHANGELOG.md) ｜ 路线图：[PLAN.md](./PLAN.md) ｜ 当前进度：[PROGRESS.md](./PROGRESS.md)
- 语法自检与单元测试：`npm run check && npm test`

---

## 💬 社区交流与新平台投票

- **投票决定下一个适配平台**（快手 / B站 / 视频号 / TikTok / X / LinkedIn）或分享你的行业搜索词库、挑客提示词：欢迎前往 [GitHub Discussions 讨论区](https://github.com/MrHuang003/ai-lead-radar/discussions) 留言交流。
- **微信交流群**：想和同行交流行业词库、AI 挑客模板与部署避坑，欢迎点进 [Discussions 置顶「微信交流群」贴](https://github.com/MrHuang003/ai-lead-radar/discussions) 扫码进群（正式公开后将放置长期有效活码入口）。
- **提交问题与建议**：遇到部署报错或想要新功能，欢迎直接提 [Issue](https://github.com/MrHuang003/ai-lead-radar/issues/new/choose) 或 PR。

---

## 📈 Star 趋势与开源协议

[![Star History Chart](https://api.star-history.com/svg?repos=MrHuang003/ai-lead-radar&type=Date)](https://star-history.com/#MrHuang003/ai-lead-radar&Date)

基于 [MIT License](./LICENSE) 开源。如果这个项目帮你省了找客户的时间，欢迎点一个 ⭐ **Star** 支持持续迭代！
