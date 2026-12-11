# AI 自动获客工作台（AI Lead Radar）

[English](./README.en.md) | 简体中文

本地优先（Local-First）、插件化、多平台、支持 MCP 接入的开源 **AI 社媒线索与内容情报工作台**。

输入行业关键词或导入评论表格 → 采集合规公开评论 → AI 分片识别高意向客户并拟定首条私信草稿 → 人工审核确认后按拟人化节奏触达，同时拆解同行爆款结构。

> **合规声明**：本项目开源主仓严禁包含任何平台逆向签名算法、绕过验证码/风控的私有协议、免登录高并发爬虫或无人值守自动群发脚本。所有外发互动默认开启演练模式（`dryRun: true`），必须由人工确认后执行，仅供合法合规的自有账号运营与研究使用。

---

## 一键部署：复制下面这段话，粘给你的 AI

适用于 Claude Code、Codex、Cursor、WorkBuddy 这类能在你电脑上执行命令的 AI。点代码块右上角的复制按钮，粘过去就行，它会自己装好并确认接通。

```text
请帮我在这台电脑上部署「AI 获客雷达」，并接成你的 MCP 工具：
1. 确认已装 Node.js 22.19 以上，没有就先装。
2. 克隆 https://github.com/MrHuang003/ai-lead-radar.git ，进目录运行 npm install。
3. 加一个 MCP 服务：服务名 ai-lead-radar，启动命令 node <克隆目录>/src/mcp/server.mjs（本地 stdio，不要 Key）。
4. 调用 radar_get_status，告诉我作品、评论、线索各有多少条，确认接通。
5. 告诉我怎么打开网页界面：在克隆目录运行 npm start，浏览器打开 http://127.0.0.1:4173 。
```

> 程序和数据都在你自己电脑上运行和保存，不经过任何云端。MCP 只是让你的 AI 能调用这个工作台；扫码登录、确认发送私信，还是要在网页界面里操作。

---

## 核心特性

- **本地优先，数据不出本机**：所有评论、线索与配置均保存在本地 `data/` 目录（默认已被 `.gitignore` 忽略），不上传云端。
- **插件化数据源架构**：通过统一适配器契约接入合规本地浏览器工具（当前内置 `shuadouyin` / `dy`）及通用表格导入（规划中，见 [docs/SPEC.md](./docs/SPEC.md)）。
- **四级 AI 兜底链**：按本机 `codex` CLI → `claude` CLI → OpenAI 兼容 API → 关键词规则自动降级，并提供「复制给 AI」一键导出。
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

### 接成 AI 的 MCP 工具（可选）

把 `<克隆目录>` 换成上面克隆到的位置，以 Claude Code 为例：

```bash
claude mcp add ai-lead-radar --scope user -- \
  node <克隆目录>/src/mcp/server.mjs
```

Codex、Cursor、WorkBuddy 的写法见 [docs/MCP接入指南.md](./docs/MCP接入指南.md)。工作台设置页「外部 AI 接工具（MCP）」也能一键复制按本机路径填好的配置。

### 语法自检

```bash
npm run check
```

---

## 首次使用步骤

1. 进入「设置 → 抖音登录」，点击「打开扫码登录」，使用**抖音小号**扫码（勿用发内容主号）。
2. 在「业务设定」填写你的行业关键词和业务介绍，AI 将据此判断意向客户与拟稿。
3. 回到「采集客户」，输入关键词试跑一轮，扫完自动挑出意向客户并进入「客户池」。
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
