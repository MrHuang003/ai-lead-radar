<div align="center">

# ⚡ AI 自动获客工作台（AI Lead Radar）

**🌐 简体中文** ｜ **[English README →](./README.en.md)**

[![CI](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f883d.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.19%2B-0969da.svg)](https://nodejs.org)
[![MCP Server](https://img.shields.io/badge/MCP_Server-9_Tools-7a5af8.svg)](./docs/MCP接入指南.md)
[![Glama MCP Server](https://glama.ai/mcp/servers/MrHuang003/ai-lead-radar/badges/score.svg)](https://glama.ai/mcp/servers/MrHuang003/ai-lead-radar)
[![Local-First](https://img.shields.io/badge/Privacy-100%25_Local--First-2d5a3d.svg)](#-为什么开发者和商家都选它4-大核心差异化)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)
[![GitHub Stars](https://img.shields.io/github/stars/MrHuang003/ai-lead-radar?style=social)](https://github.com/MrHuang003/ai-lead-radar)

### 把抖音 / 小红书评论区，直接变成你的精准客户池

独家 **「双向 AI 互联」** 开源获客工作台 —— **往里接**你已有的 AI 订阅（0 API 费，微信扫码即用 17+ 国产大模型），**往外供** 9 大 AI 客户端直接遥控（MCP 一键接入）；AI 多模型挑真客＋拟「评论＋私信」双话术，逐条人工审稿＋多号防封轮发。

[30 秒上手](#-30-秒快速上手) · [双向 AI 互联](#-为什么开发者和商家都选它4-大核心差异化) · [对比传统方案](#-为什么用它而不是脚本或云端-saas) · [9 大 MCP 生态](#-ai-模型与-9-大-mcp-客户端生态) · [界面实拍](#-界面实拍与首次使用步骤) · [社区与交流群](#-社区交流与新平台投票)

</div>

https://github.com/user-attachments/assets/f85d7797-779c-4900-95b7-70f77748593c

---

## ✨ 为什么开发者和商家都选它（4 大核心差异化）

| 核心差异化 | 解决什么痛点，直接带来什么结果 |
| --- | --- |
| **往里接已有 AI 订阅 · 0 API 费** | 直接复用你已有的 **腾讯 WorkBuddy（微信扫码直连 17+ 国产模型）、通义千问 Qwen、月之暗面 Kimi、Antigravity CLI、Ollama、Claude Code、Codex CLI** 或任意 OpenAI `/v1` 接口，不用另买 API Key，且支持 2–3 个模型并行联合打分。 |
| **往外供 9 大 AI 遥控 · 原生 MCP** | 内置 9 工具标准 MCP Server，一键合并写入 **WorkBuddy / Trae / Cursor / Claude Code / Claude Desktop / Codex / Windsurf / Gemini CLI / Antigravity**（自动备份不覆盖），在你熟悉的 AI 对话窗里一句话完成搜作品、挑客户、写草稿。 |
| **不止采集 · 直出真客＋双话术** | 支持抖音（`shuadouyin`）、小红书（`xiaohongshu-mcp`）、[TikHub](https://user.tikhub.io/register?ref=raAd4ufg) 免登录通道与任意 CSV/Excel 表格导入；先滤广告同行，再按你的业务与属地打分挑真客，同步生成「评论区答疑＋私信破冰」两套话术，并可拆解同行爆款。 |
| **100% 本地优先 · 防封号护栏** | 全部作品、评论与客户留在你电脑的 `data/` 本地 SQLite（不传云端）；新装默认演练模式（`dryRun: true`），必须逐条人工改稿确认才发；内置 30–90 秒拟人间隔、单号日限 20 条、1–10 号自动轮换、执行期安全取消与风控熔断。 |

---

## 🌟 更多亮点

- **苹果极简高颜值界面**：自带 18 套护眼浅/暗色主题、4 档 macOS 毛玻璃、5 档字号缩放、统一主色分段胶囊与右侧流式 AI 助手。
- **全站中文大白话报错与开箱即用**：底层英文网络/平台报错自动翻成中文，提供 Windows 双击启动脚本与 macOS/Linux 一键启动脚本，以及「复制给 AI 30 秒自动装好」零门槛部署方式。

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
1. 确认已装 Node.js 22.19 以上和 Chrome 或微软 Edge 浏览器，没有就先装。
2. 克隆 https://github.com/MrHuang003/ai-lead-radar.git ，进目录运行 npm install。
3. 在克隆目录运行 npm start（Windows 也可以双击「启动获客雷达.bat」）。
4. 用浏览器打开 http://127.0.0.1:4173 ，告诉我打开了没有。
```

### 方式二：手动 4 行命令启动

前置环境：Node.js `>= 22.19`（支持 Windows 与 macOS）；如需使用抖音本地采集，电脑有 Chrome 或 Windows 自带微软 Edge 即可，并执行 `npm install -g shuadouyin`。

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

在工作台「账号与设置 → MCP 接入」可一键自动合并写入配置文件（写入前自动备份，不覆盖已有服务）；也可以手动加入以下标准 JSON（详见 [docs/MCP接入指南.md](./docs/MCP接入指南.md)）：

<p align="center">
  <img src="./docs/assets/ui-ai-mcp.png" alt="双向 AI 往外供：一键写入 9 大 MCP 客户端配置界面" width="840" />
  <br />
  <sub>工作台「账号与设置 → MCP 接入」实拍：自动扫描本机客户端、一键合并写入并保留原配置备份</sub>
</p>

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

> **写入后激活提示**：WorkBuddy 写入后需重启并在左侧「连接器」点一次信任；Antigravity 点一次「刷新/重载 MCP 服务」或重启会话即可原生挂载；其他客户端重启即可生效。
>
> **安全边界**：MCP 只暴露搜作品、采评论、挑客户、拟稿送入「待你确认」和群/飞书表推送等 9 个工具，**绝不暴露任何自动发私信或发评论接口**；扫码登录与确认发送一律回网页人工把关。

---

## 🖥 界面实拍与首次使用步骤

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/ui-works.png" alt="① 右侧 AI 助手遥控搜作品" />
      <p align="center"><sub>① 右侧 AI 助手一句话遥控 · 实时搜出高互动同行作品入库</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/assets/ui-comments.png" alt="② 评论池去重与 AI 分片挑客" />
      <p align="center"><sub>② 评论池自动去重、AI 分片过滤广告同行与隐私自动脱敏</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/assets/ui-leads.png" alt="③ 高意向客户库与双话术实发" />
      <p align="center"><sub>③ 高意向客户卡片：意向评分、「评论＋私信」双话术与人工核对实发</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/assets/ui-ai-zero-key.png" alt="④ 双向 AI 往里接：免密钥接入 17+ 模型" />
      <p align="center"><sub>④ 免密钥 AI 接入：微信扫码共享 WorkBuddy 17+ 模型，0 API 费开跑</sub></p>
    </td>
  </tr>
</table>

1. **接 AI 模型**：打开「账号与设置 → 免密钥 AI」，用微信/网页扫码登录 WorkBuddy / 通义千问 / Kimi，或接入 Ollama / 自定义 API。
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

## 💬 社区交流与关注作者

- **投票决定下一个适配平台**（快手 / B站 / 视频号 / TikTok / X / LinkedIn）或分享你的行业搜索词库、挑客提示词：欢迎前往 [GitHub Discussions 讨论区](https://github.com/MrHuang003/ai-lead-radar/discussions) 留言交流。
- **微信交流群**：想和同行交流行业词库、AI 挑客模板与部署避坑，欢迎点进 [Discussions 置顶「微信交流群」贴](https://github.com/MrHuang003/ai-lead-radar/discussions) 扫码进群。
- **提交问题与建议**：遇到部署报错或想要新功能，欢迎直接提 [Issue](https://github.com/MrHuang003/ai-lead-radar/issues/new/choose) 或 PR。

### 👋 关注作者「睡衣哥拆AI」（实测真能干活的 AI 工具与自研开源项目）

<table>
  <tr>
    <td valign="top">
      <ul>
        <li><b>抖音</b>：<a href="https://v.douyin.com/X88-lfsBLXw/">睡衣哥拆AI</a>（抖音号：<code>huangjinjin001</code>）</li>
        <li><b>小红书</b>：<a href="https://www.xiaohongshu.com/user/profile/6a49787a000000000f03b000">睡衣哥拆AI</a>（小红书号：<code>95947377649</code>）</li>
        <li><b>B 站（Bilibili）</b>：<a href="https://space.bilibili.com/1099906936">睡衣哥拆AI</a></li>
        <li><b>X（Twitter）</b>：<a href="https://x.com/neohuang003">@neohuang003</a></li>
        <li><b>微信视频号</b>：微信搜 <code>睡衣哥拆AI</code> 或直接扫右侧名片码</li>
      </ul>
    </td>
    <td align="center" width="190">
      <img src="./docs/assets/wechat-channels-qr.jpg" alt="微信视频号：睡衣哥拆AI" width="155" /><br/>
      <sub>微信扫码关注视频号</sub>
    </td>
  </tr>
</table>

---

## 📈 Star 趋势与开源协议

[![Star History Chart](https://api.star-history.com/svg?repos=MrHuang003/ai-lead-radar&type=Date)](https://star-history.com/#MrHuang003/ai-lead-radar&Date)

基于 [MIT License](./LICENSE) 开源。如果这个项目帮你省了找客户的时间，欢迎点一个 ⭐ **Star** 支持持续迭代！
