<div align="center">

# ⚡ AI Lead Radar

[简体中文](./README.md) | **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-1f883d.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.19%2B-0969da.svg)](https://nodejs.org)
[![MCP Server](https://img.shields.io/badge/MCP_Server-9_Tools-7a5af8.svg)](./docs/MCP-GUIDE.en.md)
[![Local-First](https://img.shields.io/badge/Privacy-100%25_Local--First-2d5a3d.svg)](#-key-features)

A **local-first, plugin-based, 9-tool MCP-ready** open-source AI workbench for social comment lead qualification, outreach drafting, and viral structure breakdown.

Collect public comments via built-in **Douyin / RedNote (Xiaohongshu)** adapters or import **CSV / Excel** spreadsheets from any platform → qualify high-intent leads with chunked AI scoring → review drafts with human-in-the-loop safety guardrails.

<br />

<img src="./docs/assets/demo.gif" alt="AI Lead Radar 12-second Live Demo" width="880" />

</div>

---

## ✨ Key Features

- **100% Local-First Privacy**: All works, comments, leads, and SQLite databases live on your own machine under `data/` (ignored by `.gitignore`). No cloud upload.
- **Pluggable Adapters + Universal CSV Import**: Ships with compliant Douyin (`shuadouyin`) & Xiaohongshu (`xiaohongshu-mcp`) local browser adapters, [TikHub](https://user.tikhub.io/register?ref=raAd4ufg) channel (referral link), and a universal CSV/Excel comment importer (extendable to any platform via [docs/SPEC.md](./docs/SPEC.md)).
- **6 Zero-Key AI Channels + Multi-Model Consensus**: Supports **WorkBuddy, Qwen, Kimi, local Ollama, Claude Code, Codex CLI**, plus any OpenAI-compatible `/v1` API (OpenAI, DeepSeek, OpenRouter, LM Studio, SiliconFlow) with up to 3-model consensus scoring and keyword fallback.
- **Native 9-Tool stdio MCP Server**: One-click config merging (with automatic backup) for **Claude Desktop, Claude Code, Cursor, Windsurf, Codex, Gemini CLI, Antigravity, Trae & WorkBuddy**.
- **Human-in-the-Loop Guardrails**: Defaults to `dryRun: true`. Manual draft review, 30–90s randomized delays, daily quota cap (default 20/day), multi-account rotation, and automatic rate-limit circuit breakers.
- **Refined Apple-Minimalist UI**: Ready out of the box with 18 eye-care light/dark themes, 4-level frosted glass, 5 font presets, and an integrated streaming AI copilot drawer.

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
| **Zero-Key Main Cards (6)** | WorkBuddy · Qwen · Kimi · Ollama (Local) · Claude Code · Codex CLI |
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
- Roadmap: [PLAN.md](./PLAN.md) · Progress Snapshot: [PROGRESS.md](./PROGRESS.md)
- Syntax check & unit tests: `npm run check && npm test`

---

## 📄 License

Released under the [MIT License](./LICENSE).
