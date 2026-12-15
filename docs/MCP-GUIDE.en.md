# MCP Integration Guide (9 Supported Clients)

AI Lead Radar ships with a zero-dependency standard stdio MCP server (`src/mcp/server.mjs`) that reads and writes the same local SQLite database (`data/radar.sqlite`) as the web UI—no API key or running web server required.

> **Safety Boundary**: The 9 MCP tools handle status checks, work search, comment collection, zero-key AI lead qualification, draft queuing, and webhook/Feishu notifications. Outbound DMs and comment replies are **never** exposed over MCP and always require manual confirmation inside the web UI.

---

## 1. One-Click Setup (Recommended)

Open the workbench (`http://127.0.0.1:4173`), navigate to **Settings → MCP Integration**, and click **One-Click MCP** for any of the 9 supported clients (an automatic timestamped backup `.bak-*` is created before merging, never overwriting existing MCP servers):

- **Claude Desktop** (`claude_desktop_config.json`)
- **Claude Code** (`~/.claude.json`)
- **Cursor** (`~/.cursor/mcp.json`)
- **Windsurf** (`~/.codeium/windsurf/mcp_config.json`)
- **Codex** (`~/.codex/config.toml`)
- **Gemini CLI** (`~/.gemini/settings.json`)
- **Antigravity** (`~/.gemini/antigravity/mcp_config.json`)
- **Trae** (`User/mcp.json`)
- **WorkBuddy** (`~/.workbuddy/mcp.json`)

> **Post-Write Activation**:
> - **WorkBuddy**: Restart client and click **Trust / Enable** once under Connectors/MCP.
> - **Antigravity**: Click **Refresh / Reload MCP Servers** (or reopen the session window) so all 9 native tools mount.
> - **Cursor / Codex / Claude Desktop / Trae / Windsurf**: Restart the client or refresh its MCP server list.

---

## 2. Manual Configuration

### Standard JSON (`Claude Desktop` / `Cursor` / `Windsurf` / `Gemini CLI` / `Antigravity` / `Trae` / `WorkBuddy`)

```json
{
  "mcpServers": {
    "ai-lead-radar": {
      "command": "node",
      "args": ["/absolute/path/to/ai-lead-radar/src/mcp/server.mjs"]
    }
  }
}
```

### Claude Code CLI

```bash
claude mcp add ai-lead-radar --scope user -- node /absolute/path/to/ai-lead-radar/src/mcp/server.mjs
```

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.ai_lead_radar]
command = "node"
args = ["/absolute/path/to/ai-lead-radar/src/mcp/server.mjs"]
```

---

## 3. Available MCP Tools (9)

| Tool | Purpose |
| --- | --- |
| `radar_get_status` | Inspect DB stats, registered adapters, and business settings |
| `radar_search_works` | Search public works by keyword and store into SQLite |
| `radar_collect_comments` | Collect and deduplicate comments for specified work IDs |
| `radar_fetch_pending_comments` | Step 1 of zero-key scoring: pre-filter noise and return pending comments |
| `radar_save_scored_leads` | Step 2 of zero-key scoring: save qualified leads & drafts into review queue |
| `radar_score_comments` | Trigger backend chunked AI scoring pipeline |
| `radar_list_leads` | Query leads by intent level, status, or keyword |
| `radar_prepare_outreach` | Move leads and custom drafts into the human review queue (never sends) |
| `radar_notify_leads` | Push selected leads to webhook bots or Feishu Bitable |
