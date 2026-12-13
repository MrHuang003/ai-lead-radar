# AI 自动获客工作台（AI Lead Radar）

[English](./README.en.md) | 简体中文

本地优先（Local-First）、插件化、多平台、支持 MCP 接入的开源 **AI 社媒线索与内容情报工作台**。

输入行业关键词或导入评论表格 → 采集合规公开评论 → AI 分片识别高意向客户并拟定首条私信草稿 → 人工审核确认后按拟人化节奏触达，同时拆解同行爆款结构。

> **合规声明**：本项目开源主仓严禁包含任何平台逆向签名算法、绕过验证码/风控的私有协议、免登录高并发爬虫或无人值守自动群发脚本。所有外发互动默认开启演练模式（`dryRun: true`），必须由人工确认后执行，仅供合法合规的自有账号运营与研究使用。

---

## 一键部署：复制下面这段话，粘给你的 AI

适用于 Claude Code、Codex、Cursor、WorkBuddy 这类能在你电脑上执行命令的 AI。点代码块右上角的复制按钮，粘过去就行，它会帮你装好并打开工作台。

```text
请帮我在这台电脑上装好「AI 获客雷达」工作台并打开：
1. 确认已装 Node.js 22.19 以上和 Google Chrome，没有就先装。
2. 克隆 https://github.com/MrHuang003/ai-lead-radar.git ，进目录运行 npm install。
3. 在克隆目录运行 npm start（Windows 也可以双击「启动获客雷达.bat」）。
4. 用浏览器打开 http://127.0.0.1:4173 ，告诉我打开了没有。
```

打开后在「账号与设置」里填 AI 和 TikHub Key、扫码登录抖音和小红书，就能用右边的「AI 助手」直接对话干活。程序和数据都在你自己电脑上，不经过任何云端。

---

## 核心特性

- **本地优先，数据不出本机**：所有评论、线索与配置均保存在本地 `data/` 目录（默认已被 `.gitignore` 忽略），不上传云端。
- **插件化数据源架构**：通过统一适配器契约接入合规本地浏览器工具（抖音 `shuadouyin` / 小红书 `xiaohongshu-mcp`）、TikHub 免登录通道及通用 CSV 评论表格导入（见 [docs/SPEC.md](./docs/SPEC.md)）。
- **双向免 Key 智能体与多级 AI 兜底**：工作台内支持 Magpie、腾讯 CodeBuddy CLI（微信扫码）、Codex CLI、Claude CLI、本机 Ollama、自定义 API（支持多模型共同打分）及关键词规则自动兜底；对外内置 9 工具标准 MCP Server，在「账号与设置 → AI 与模型 → ② MCP 接入」可一键写入 WorkBuddy / Codex / Antigravity / Trae / Claude Code / Cursor 配置，实现用外部智能体自带大模型零 Key 挑客写稿。
- **苹果极简风与 4 档 macOS 毛玻璃**：内置 18 套护眼主题（6 浅色 × 3 档护眼亮度＋12 套暗夜莫兰迪）、4 档毛玻璃与联动光斑、7 档焦点微动效、5 档字号缩放及左右侧栏 320ms 统一收展动效（见「账号与设置 → 界面外观」）。
- **人在回路安全护栏**：默认演练模式、人工逐条改稿确认、30–90 秒随机间隔、单号每日上限 20 条与异常熔断。
- **爆款结构拆解**：提取标题套路、开头钩子与评论区高频痛点，生成只学结构不抄原文的创作模板。

---

## 快速开始

### 环境要求

- Node.js `>= 22.19`（ESM 模块），支持 Windows 与 macOS
- 如需使用抖音本地采集适配器：安装 Chrome 与 `npm install -g shuadouyin`

### 安装与启动

```bash
git clone https://github.com/MrHuang003/ai-lead-radar.git
cd ai-lead-radar
npm install
npm start
```

启动后在浏览器打开 `http://127.0.0.1:4173`。

### 高级：接入你自己的 AI（MCP，可选）

普通用户用工作台自带的「AI 助手」就够了，不需要这一步。如果你平时整天开着 Claude Code、Codex、Cursor，想在那里顺手调用工作台，可以接 MCP。把 `<克隆目录>` 换成你克隆到的位置，以 Claude Code 为例：

```bash
claude mcp add ai-lead-radar --scope user -- \
  node <克隆目录>/src/mcp/server.mjs
```

MCP 能搜作品、采评论、挑客户、把稿子送进「待你确认」，但不能发送。扫码登录和确认发送都要回工作台网页做。其他客户端写法见 [docs/MCP接入指南.md](./docs/MCP接入指南.md)。

### 语法自检与单元测试

```bash
npm run check
npm test
```

---

## 首次使用步骤

1. 进入「账号与设置 → 平台接入」，点击「扫码登记」，使用**抖音/小红书小号**扫码（勿用发内容主号）。
2. 在「基础业务」填写行业关键词、业务情况分栏与搜索词库，AI 将据此判断意向客户与拟稿。
3. 回到「作品采集」，输入关键词试跑一轮，扫完采评论并挑出意向客户进入「客户池」。
4. 逐条审阅并修改私信草稿，先在默认演练模式下确认流程，再按需在设置中关闭演练。

---

## 项目文档与路线图

本项目采用 3+1 跨窗口协作文档结构：

- 架构、SQLite 表结构、适配器契约与 MCP 协议：[docs/SPEC.md](./docs/SPEC.md)
- MCP 智能体接入指南（WorkBuddy / Codex / Claude Code / Cursor）：[docs/MCP接入指南.md](./docs/MCP接入指南.md)
- 分阶段开发路线图与任务清单：[PLAN.md](./PLAN.md)
- 当前进度与交接快照：[PROGRESS.md](./PROGRESS.md)
- AI 协作与开发红线：[AGENTS.md](./AGENTS.md)

---

## 开源协议

基于 [MIT License](./LICENSE) 开源。
