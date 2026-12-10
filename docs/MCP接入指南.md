# MCP 接入指南（WorkBuddy / Codex / Claude Code / Cursor / Antigravity）

本项目内置零依赖标准 stdio **MCP Server**（`src/mcp/server.mjs`），自动兼容换行 JSON-RPC 与 `Content-Length` 双帧协议，可直接接入国内主流 AI 编程与办公智能体。

> **安全边界**：MCP 仅暴露状态查询、搜作品、采评论、AI 分片挑客、查线索池、群/飞书表推送 6 个只读或低风险协作工具；**不暴露**无人工确认直接真发私信的接口。

---

## 1. Codex 接入（`~/.codex/config.toml`）

在 `C:\Users\<你的用户名>\.codex\config.toml`（macOS 为 `~/.codex/config.toml`）中追加：

```toml
[mcp_servers.ai_lead_radar]
command = "node"
args = ["E:/项目总部/AI自动获客工作台/src/mcp/server.mjs"]
```

---

## 2. WorkBuddy / Claude Code / Cursor / Antigravity 接入（标准 JSON）

在客户端的 MCP 配置文件（如 WorkBuddy MCP 设置、`~/.claude.json`、`.cursor/mcp.json` 或 Antigravity `mcp_config.json`）的 `mcpServers` 中加入：

```json
{
  "mcpServers": {
    "ai-lead-radar": {
      "command": "node",
      "args": ["E:/项目总部/AI自动获客工作台/src/mcp/server.mjs"]
    }
  }
}
```

> 换电脑或 macOS 时，把 `args` 中的路径改成你本机的项目路径即可。

---

## 3. 接入后可以直接对 AI 怎么说

- “调用 `radar_get_status` 看看我本地获客工作台现在有多少作品和待筛评论。”
- “调用 `radar_score_comments` 把评论池里剩下的待筛评论分片挑一遍。”
- “调用 `radar_list_leads` 把所有高意向、待联系的客户列出来给我看。”
- “调用 `radar_notify_leads` 把刚挑出来的高意向客户推到飞书群里。”
