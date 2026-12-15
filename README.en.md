<div align="center">

# ⚡ AI Lead Radar

**[简体中文](./README.md)** ｜ **🌐 English**

[![CI](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/MrHuang003/ai-lead-radar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f883d.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.19%2B-0969da.svg)](https://nodejs.org)
[![MCP Server](https://img.shields.io/badge/MCP_Server-9_Tools-7a5af8.svg)](./docs/MCP-GUIDE.en.md)
[![Local-First](https://img.shields.io/badge/Privacy-100%25_Local--First-2d5a3d.svg)](#-key-features)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)
[![GitHub Stars](https://img.shields.io/github/stars/MrHuang003/ai-lead-radar?style=social)](https://github.com/MrHuang003/ai-lead-radar)

A **local-first, plugin-based, 9-tool MCP-ready** open-source AI workbench for social comment lead qualification, dual-channel outreach drafting, and viral structure breakdown.

Collect public comments via built-in **Douyin / RedNote (Xiaohongshu)** adapters or import **CSV / Excel** spreadsheets from any platform → qualify high-intent leads with chunked AI scoring → review comment & DM drafts with human-in-the-loop safety guardrails.

[Quick Start](#-quick-start-30-seconds) · [Why AI Lead Radar](#-why-ai-lead-radar) · [9-Client MCP](#-ai-brains--9-client-mcp-ecosystem) · [UI Gallery](#-ui-gallery) · [Community](#-community--roadmap-voting)

<br />

<img src="./docs/assets/demo.gif" alt="AI Lead Radar 12-second Live Demo" width="880" />

</div>

---

## ✨ Key Features

- **100% Local-First Privacy**: All works, comments, leads, and SQLite databases live on your own machine under `data/` (ignored by `.gitignore`). No cloud upload.
- **Pluggable Adapters + Universal CSV Import**: Ships with compliant Douyin (`shuadouyin`) & Xiaohongshu (`xiaohongshu-mcp`) local browser adapters, [TikHub](https://user.tikhub.io/register?ref=raAd4ufg) channel (referral link), and a universal CSV/Excel comment importer (extendable to any platform via [docs/SPEC.md](./docs/SPEC.md)).
- **7 Zero-Key AI Channels + Multi-Model Consensus**: Supports **WorkBuddy, Qwen, Kimi, Antigravity CLI, local Ollama, Claude Code, Codex CLI**, plus any OpenAI-compatible `/v1` API (OpenAI, DeepSeek, OpenRouter, LM Studio, SiliconFlow) with up to 3-model consensus scoring and keyword fallback.
- **Native 9-Tool stdio MCP Server**: One-click config merging (with automatic backup) for **Claude Desktop, Claude Code, Cursor, Windsurf, Codex, Gemini CLI, Antigravity, Trae & WorkBuddy**.
- **Human-in-the-Loop Guardrails & Dual-Channel Outreach**: Defaults to `dryRun: true`. Manual review for both DM and comment-reply drafts, 30–90s randomized delays, daily quota cap (default 20/day), multi-account rotation, mid-flight safe cancel, and automatic rate-limit circuit breakers.
- **Refined Apple-Minimalist UI**: Ready out of the box with 18 eye-care light/dark themes, 4-level frosted glass, 5 font presets, and an integrated streaming AI copilot drawer.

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
1. Ensure Node.js 22.19+ and Google Chrome are installed.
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

> **Security Boundary**: MCP exposes 9 read/collect/score/draft/notify tools only. It **never** exposes direct DM or comment sending—all outbound messages queue into the web UI for explicit human approval.

---

## 🖥 UI Gallery

<table>
  <tr>
    <td width="50%">
      <img src="./docs/assets/ui-comments.png" alt="Comment Pool & AI Copilot" />
      <p align="center"><sub>Deduplicated comment pool, chunked AI scoring &amp; streaming AI copilot</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/assets/ui-leads.png" alt="Lead Pool & Outreach Drafts" />
      <p align="center"><sub>High-intent lead cards with composite scores, rationale &amp; editable drafts</sub></p>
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

## 💬 Community & Roadmap Voting

- **Vote for the next platform adapter** (TikTok, YouTube, X, LinkedIn, Bilibili, Kuaishou) or share your scoring prompts in [GitHub Discussions](https://github.com/MrHuang003/ai-lead-radar/discussions).
- **WeChat User Group (Chinese)**: Join via the pinned post in [GitHub Discussions](https://github.com/MrHuang003/ai-lead-radar/discussions) once the repository goes public.
- **Bug reports & feature ideas**: Open an [Issue](https://github.com/MrHuang003/ai-lead-radar/issues/new/choose) or send a Pull Request.

---

## 📈 Star History & License

[![Star History Chart](https://api.star-history.com/svg?repos=MrHuang003/ai-lead-radar&type=Date)](https://star-history.com/#MrHuang003/ai-lead-radar&Date)

Released under the [MIT License](./LICENSE). If this project saves you hours of lead hunting, a ⭐ **Star** is deeply appreciated!
