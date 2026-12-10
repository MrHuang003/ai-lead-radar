# AI Lead Radar

English | [简体中文](./README.md)

A **local-first, plugin-based, multi-platform, MCP-ready** open-source workbench for AI social media lead qualification and content intelligence.

Search public works or import comment spreadsheets → qualify high-intent leads with AI → draft personalized outreach messages → review & confirm with human-in-the-loop guardrails, plus viral structure breakdown.

> **Compliance Notice**: This open-source repository strictly excludes private reverse-engineered signing algorithms, CAPTCHA/anti-bot bypasses, unauthenticated high-concurrency scrapers, or unattended spam bots. All outbound actions default to `dryRun: true` and require explicit human approval.

---

## Key Features

- **Local-First Privacy**: All comments, leads, and settings stay on your machine under `data/` (ignored by `.gitignore`).
- **Pluggable Adapter Architecture**: Standard adapter interface for compliant local browser tools (currently `shuadouyin` / `dy`) and generic CSV/Excel imports (see [docs/SPEC.md](./docs/SPEC.md)).
- **4-Tier AI Fallback**: Automatically falls back across local `codex` CLI → `claude` CLI → OpenAI-compatible API → keyword rules, with one-click prompt copy.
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

### Syntax Check

```bash
npm run check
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
