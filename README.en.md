# AI Lead Radar

English | [简体中文](./README.md)

A **local-first, plugin-based, multi-platform, MCP-ready** open-source workbench for AI social media lead qualification and content intelligence.

Search public works or import comment spreadsheets → qualify high-intent leads with AI → draft personalized outreach messages → review & confirm with human-in-the-loop guardrails, plus viral structure breakdown.

> **Compliance Notice**: This open-source repository strictly excludes private reverse-engineered signing algorithms, CAPTCHA/anti-bot bypasses, unauthenticated high-concurrency scrapers, or unattended spam bots. All outbound actions default to `dryRun: true` and require explicit human approval.

---

## One-click setup: paste this to your AI

Works with AI tools that can run commands on your computer (Claude Code, Codex, Cursor, WorkBuddy). Copy the block and paste it; the AI installs and opens the workbench.

```text
Please install the "AI Lead Radar" workbench on this computer and open it:
1. Make sure Node.js 22.19+ and Google Chrome are installed; install them if not.
2. Clone https://github.com/MrHuang003/ai-lead-radar.git and run npm install in it.
3. Run npm start in the clone dir (on Windows you can also double-click 启动获客雷达.bat).
4. Open http://127.0.0.1:4173 in a browser and tell me whether it opened.
```

Then fill in your AI and TikHub keys under Settings, scan to log in to Douyin and Xiaohongshu, and talk to the built-in AI assistant on the right. Everything runs and is stored on your own computer.

Advanced: to call the workbench from your own AI client, add it as an MCP server — see [docs/MCP接入指南.md](./docs/MCP接入指南.md). MCP can search, collect, score and queue drafts for review, but cannot send.

---

## Key Features

- **Local-First Privacy**: All comments, leads, and settings stay on your machine under `data/` (ignored by `.gitignore`).
- **Pluggable Adapter Architecture**: Standard adapter interface for compliant local browser tools (currently `shuadouyin` / `dy`) and generic CSV/Excel imports (see [docs/SPEC.md](./docs/SPEC.md)).
- **Bidirectional Zero-Key Agent Hub & Multi-Tier AI Fallback**: Automatically detects and switches between local zero-key brains (Magpie, Tencent CodeBuddy CLI, Codex CLI, Claude CLI, Ollama), custom OpenAI-compatible APIs (with multi-model consensus scoring), and local keyword rules; ships a 9-tool stdio MCP server with one-click MCP setup for WorkBuddy, Codex, Antigravity, Trae, Claude Code, and Cursor.
- **Apple Minimalist UI & 4-Level Liquid Glass**: 18 eye-care themes (6 light × 3 brightness tones + 12 dark Morandi palettes), 4-level macOS frosted glass with theme-linked ambient orbs, 7 focus micro-animations, 5 font-size presets, and unified 320ms sidebar/AI-drawer collapse animations.
- **Human-in-the-Loop Guardrails**: Default dry-run mode, manual draft review, 30–90s randomized delay, daily quota cap (default 20/day), and circuit breaker on rate limits.
- **Viral Breakdown**: Extracts title patterns, opening hooks, and audience pain points into reusable templates.

---

## Quick Start

### Prerequisites

- Node.js `>= 22.19` (Windows / macOS)
- Optional for Douyin local adapter: Chrome + `npm install -g shuadouyin`

### Run Locally

```bash
npm install
npm start
```

Open `http://127.0.0.1:4173` in your browser.

### Syntax Check & Unit Tests

```bash
npm run check
npm test
```

---

## Documentation & Roadmap

- Architecture, SQLite schema, adapter contract & MCP tools: [docs/SPEC.md](./docs/SPEC.md)
- Phased roadmap & tasks: [PLAN.md](./PLAN.md)
- Live progress snapshot: [PROGRESS.md](./PROGRESS.md)
- AI collaboration rules: [AGENTS.md](./AGENTS.md)

---

## License

Released under the [MIT License](./LICENSE).
