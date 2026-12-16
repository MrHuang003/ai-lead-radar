<div align="center">

# ⚡ AI Lead Radar

**[简体中文](./README.md)** ｜ **🌐 English**

[![CI](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f883d.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.19%2B-0969da.svg)](https://nodejs.org)
[![MCP Server](https://img.shields.io/badge/MCP_Server-9_Tools-7a5af8.svg)](./docs/MCP-GUIDE.en.md)
[![Glama MCP Server](https://glama.ai/mcp/servers/MrHuang003/ai-lead-radar/badges/score.svg)](https://glama.ai/mcp/servers/MrHuang003/ai-lead-radar)
[![Local-First](https://img.shields.io/badge/Privacy-100%25_Local--First-2d5a3d.svg)](#-why-teams--builders-pick-ai-lead-radar)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)
[![GitHub Stars](https://img.shields.io/github/stars/MrHuang003/ai-lead-radar?style=social)](https://github.com/MrHuang003/ai-lead-radar)

### Turn Douyin & RedNote Comment Sections into a Qualified Lead Pipeline

Open-source **Bidirectional AI** lead workbench — **bring your existing AI subscriptions IN** ($0 extra API keys, 7 zero-key brains + multi-model consensus), and **let 9 AI agents drive the workbench OUT** via native 9-tool MCP. Qualify high-intent leads, draft dual-channel comment & DM replies, and reach out safely with human-in-the-loop guardrails.

[Quick Start](#-quick-start-30-seconds) · [Key Differentiators](#-why-teams--builders-pick-ai-lead-radar) · [Comparison](#-why-ai-lead-radar) · [9-Client MCP](#-ai-brains--9-client-mcp-ecosystem) · [UI Gallery](#-ui-gallery) · [Community](#-community--roadmap-voting)

</div>

https://github.com/user-attachments/assets/98d0f98f-6b24-4642-bb32-9c2922d3d924

---

## ✨ Why Teams & Builders Pick AI Lead Radar

| Differentiator | Real-World Outcome |
| --- | --- |
| **Bring Existing AI Subscriptions In ($0 API Cost)** | Reuse **WorkBuddy (WeChat QR → 17+ models), Qwen, Kimi, Antigravity CLI, local Ollama, Claude Code, Codex CLI**, or any OpenAI-compatible `/v1` endpoint—with 2–3 model parallel consensus scoring and zero extra API markup. |
| **Let 9 External AI Agents Drive It Out (MCP)** | Built-in 9-tool stdio MCP server with one-click safe config merging (auto-backup) for **WorkBuddy, Trae, Cursor, Claude Code, Claude Desktop, Codex, Windsurf, Gemini CLI & Antigravity**. |
| **Beyond Scraping: Qualified Leads + Dual Drafts** | Compliant Douyin (`shuadouyin`), RedNote (`xiaohongshu-mcp`), [TikHub](https://user.tikhub.io/register?ref=raAd4ufg) channel & universal CSV/Excel import. Pre-filters spam/competitors, scores intent against your business profile, and drafts both public comment replies and DMs. |
| **100% Local-First & Anti-Ban Guardrails** | Every work, comment, and lead stays in local SQLite (`data/`). Defaults to `dryRun: true` with explicit manual approval, 30–90s randomized delays, daily quota caps (20/day), 1–10 account rotation, safe mid-flight cancel, and automatic rate-limit breakers. |

---

## 🌟 Built for Daily Use

- **Apple-Minimalist UI**: 18 eye-care light/dark themes, 4-level frosted glass, 5 font presets, unified accent segmented controls, and a built-in streaming AI copilot drawer.
- **30-Second Setup**: Cross-platform Node.js 22.19+ (Windows `启动获客雷达.bat` & macOS/Linux `start.sh`), plus a one-paragraph prompt so your AI coding agent installs and opens it automatically.

---

## 🔍 Why AI Lead Radar?

| Dimension | Raw Scraping / Spam Scripts | Cloud Lead-Gen SaaS | ⚡ AI Lead Radar |
| --- | --- | --- | --- |
| **Data & Account Privacy** | Easy to leak cookies/keys | Accounts & leads stored on third-party clouds | **100% local SQLite — nothing leaves your machine** |
| **Account Safety** | Aggressive bursts risk instant bans | Black-box automation | **`dryRun` default + manual approval + rate-limit fuse** |
| **AI Flexibility** | Manual API key & prompt wiring | Locked-in markup pricing | **7 zero-key brains + any `/v1` API + 9-client MCP** |
| **Setup & Extensibility** | CLI-only, fragile debugging | Subscription lock-in | **30s AI-assisted setup + MIT open-source adapters** |

---

## 🚀 Quick Start (30 Seconds)

### Option A: Paste to Your AI Agent

Works with Claude Code, Codex, Cursor, Windsurf, Trae, or WorkBuddy:

```text
Please install "AI Lead Radar" on this computer and open it:
1. Ensure Node.js 22.19+ and Google Chrome or Microsoft Edge are installed.
2. Clone https://github.com/MrHuang003/ai-lead-radar.git and run npm install.
3. Run npm start (on Windows you can also double-click 启动获客雷达.bat).
4. Open http://127.0.0.1:4173 in a browser and confirm it loads.
```

### Option B: Run Manually

```bash
git clone https://github.com/MrHuang003/ai-lead-radar.git
cd ai-lead-radar
npm install
npm start   # Open http://127.0.0.1:4173
```

---

## 🔌 AI Brains & 9-Client MCP Ecosystem

| Layer | Supported Tools |
| --- | --- |
| **Zero-Key Main Cards (7)** | WorkBuddy · Qwen · Kimi · Antigravity CLI · Ollama (Local) · Claude Code · Codex CLI |
| **OpenAI-Compatible APIs** | OpenAI · DeepSeek · OpenRouter · Groq · LM Studio · Any `/v1` endpoint |
| **One-Click MCP Clients (9)** | WorkBuddy · Trae · Cursor · Claude Code · Claude Desktop · Codex · Windsurf · Gemini CLI · Antigravity |

Quick manual JSON config (full guide in [docs/MCP-GUIDE.en.md](./docs/MCP-GUIDE.en.md)):

<p align="center">
  <img src="./docs/assets/ui-ai-mcp.png" alt="Bidirectional AI OUT: 1-click MCP setup for 9 AI clients" width="840" />
  <br />
  <sub>One-click MCP client auto-detection &amp; safe config merge with automatic backup</sub>
</p>

```json
{
  "mcpServers": {
    "ai-lead-radar": {
      "command": "node",
      "args": ["/path/to/ai-lead-radar/src/mcp/server.mjs"]
    }
  }
}
```

> **Post-Write Activation**: Restart WorkBuddy and click **Trust** once under Connectors; in Antigravity click **Reload MCP** (or reopen session); restart other clients to activate.
>
> **Security Boundary**: MCP exposes 9 read/collect/score/draft/notify tools only. It **never** exposes direct DM or comment sending—all outbound messages queue into the web UI for explicit human approval.

---

## 🖥 UI Gallery

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/ui-works.png" alt="Step 1: AI Copilot 1-Prompt Discovery" />
      <p align="center"><sub>1. AI copilot sidebar drives live high-engagement video discovery</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/assets/ui-comments.png" alt="Step 2: Deduplicated Comment Pool & AI Scoring" />
      <p align="center"><sub>2. Deduplicated comment pool with chunked AI spam filtering &amp; privacy blur</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/assets/ui-leads.png" alt="Step 3: Qualified Leads & Dual Drafts" />
      <p align="center"><sub>3. High-intent lead cards with dual comment/DM drafts &amp; human approval pills</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/assets/ui-ai-zero-key.png" alt="Step 4: Zero-Key AI Subscriptions IN" />
      <p align="center"><sub>4. Bidirectional AI IN: reuse 17+ zero-key subscription models at $0 extra API cost</sub></p>
    </td>
  </tr>
</table>

---

## 🛡 Compliance, Tests & Documentation

> **Compliance Notice**: This repository strictly excludes reverse-engineered signing algorithms, CAPTCHA/anti-bot bypasses, unauthenticated high-concurrency scrapers, or unattended spam bots. All outbound actions default to `dryRun: true` and require explicit human approval.

- Architecture, SQLite Schema, Adapter Contract & MCP Spec: [docs/SPEC.md](./docs/SPEC.md)
- MCP Setup Guide: [English](./docs/MCP-GUIDE.en.md) | [简体中文](./docs/MCP接入指南.md)
- Contributing & Adapter Guide: [CONTRIBUTING.md](./CONTRIBUTING.md) · Security Policy: [SECURITY.md](./SECURITY.md)
- Changelog: [CHANGELOG.md](./CHANGELOG.md) · Roadmap: [PLAN.md](./PLAN.md) · Progress Snapshot: [PROGRESS.md](./PROGRESS.md)
- Syntax check & unit tests: `npm run check && npm test`

---

## 💬 Community & Follow the Author

- **Vote for the next platform adapter** (TikTok, YouTube, X, LinkedIn, Bilibili, Kuaishou) or share your scoring prompts in [GitHub Discussions](https://github.com/MrHuang003/ai-lead-radar/discussions).
- **WeChat User Group (Chinese)**: Join via the pinned post in [GitHub Discussions](https://github.com/MrHuang003/ai-lead-radar/discussions).
- **Bug reports & feature ideas**: Open an [Issue](https://github.com/MrHuang003/ai-lead-radar/issues/new/choose) or send a Pull Request.

### 👋 Follow the Author (`睡衣哥拆AI` / `@neohuang003`)

<table>
  <tr>
    <td valign="top">
      <ul>
        <li><b>X (Twitter)</b>: <a href="https://x.com/neohuang003">@neohuang003</a> — Open-source AI &amp; MCP builder updates</li>
        <li><b>Bilibili</b>: <a href="https://space.bilibili.com/1099906936">睡衣哥拆AI</a> — Full technical walkthroughs &amp; demos</li>
        <li><b>RedNote (Xiaohongshu)</b>: <a href="https://www.xiaohongshu.com/user/profile/6a49787a000000000f03b000">睡衣哥拆AI</a> (ID: <code>95947377649</code>)</li>
        <li><b>Douyin</b>: <a href="https://v.douyin.com/X88-lfsBLXw/">睡衣哥拆AI</a> (ID: <code>huangjinjin001</code>)</li>
        <li><b>WeChat Channels</b>: Search <code>睡衣哥拆AI</code> or scan the QR card on the right</li>
      </ul>
    </td>
    <td align="center" width="190">
      <img src="./docs/assets/wechat-channels-qr.jpg" alt="WeChat Channels: 睡衣哥拆AI" width="155" /><br/>
      <sub>Scan on WeChat</sub>
    </td>
  </tr>
</table>

---

## 📈 Star History & License

[![Star History Chart](https://api.star-history.com/svg?repos=MrHuang003/ai-lead-radar&type=Date)](https://star-history.com/#MrHuang003/ai-lead-radar&Date)

Released under the [MIT License](./LICENSE). If this project saves you hours of lead hunting, a ⭐ **Star** is deeply appreciated!
