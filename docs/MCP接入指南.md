# MCP 接入指南（Claude Code / Codex / Cursor / WorkBuddy / Antigravity）

本项目内置零依赖标准 stdio MCP Server（`src/mcp/server.mjs`），兼容换行 JSON-RPC 与 `Content-Length` 两种帧格式。

- 不需要联网，不需要 Key。
- 不需要先开网页服务：MCP Server 直接读写本地 SQLite（`data/radar.sqlite`），和网页共用同一份数据。
- 需要 Node.js 22.19 或更高版本。

> 安全边界：MCP 只暴露状态查询、搜作品、采评论、AI 分片挑客、查线索池、群/飞书表推送 6 个工具；不暴露无人工确认直接真发私信的接口。

---

## 0. 最省事：让 AI 帮你接

1. 打开工作台「账号与设置 → AI 与模型 → 外部 AI 接工具（MCP）」。
2. 点「复制给 AI 的一段话」，粘贴给你要接入的 AI。
3. 这段话里已经填好你这台电脑上的 `node` 路径和 `server.mjs` 路径，AI 会自己改配置，并调用一次 `radar_get_status` 确认接通。

不想用界面，也可以把下面第 1～3 节对应的配置手动填进去。

---

## 1. Claude Code（一行命令）

在终端运行（把路径换成你本机的；设置页「Claude Code 一行命令」按钮会自动填好）：

```bash
claude mcp add ai-lead-radar --scope user -- node "E:/项目总部/AI自动获客工作台/src/mcp/server.mjs"
```

跑完用 `claude mcp list` 看到 `ai-lead-radar` 显示已连接即可。

---

## 2. Codex（`~/.codex/config.toml`）

Windows 在 `C:\Users\<你的用户名>\.codex\config.toml`，macOS 在 `~/.codex/config.toml`，追加：

```toml
[mcp_servers.ai_lead_radar]
command = "node"
args = ["E:/项目总部/AI自动获客工作台/src/mcp/server.mjs"]
```

---

## 3. Cursor / WorkBuddy / Antigravity / Claude Desktop（标准 JSON）

在客户端的 MCP 配置文件（如 `.cursor/mcp.json`、WorkBuddy MCP 设置、Antigravity `mcp_config.json`）的 `mcpServers` 里加入：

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

- 换电脑或用 macOS 时，把 `args` 里的路径改成本机项目路径。
- 如果 AI 客户端找不到 `node`，把 `command` 改成 node 的完整路径（设置页复制出来的配置已经是完整路径）。

---

## 4. 怎么确认接通

对 AI 说：

```text
调用 radar_get_status，告诉我工作台里作品、评论、线索各有多少条。
```

能回出数字就算接通。回不出来，按第 6 节排查。

---

## 5. 6 个工具和示例说法

| 工具 | 做什么 | 主要参数 | 示例说法 |
|---|---|---|---|
| `radar_get_status` | 看数据统计、已注册的采集方式、业务设定 | 无 | “看看获客工作台现在的状态。” |
| `radar_search_works` | 按关键词搜同行作品并入库 | `keyword`、`platform`（默认 `douyin-dy`，填 TikHub Key 后可用 `tikhub-douyin`）、`limit` | “用 tikhub-douyin 搜 20 篇「合肥驾校」作品入库。” |
| `radar_collect_comments` | 按作品 ID 采评论，自动去重 | `workIds`、`limitPerWork` | “把刚搜到的作品每篇采 50 条评论。” |
| `radar_score_comments` | AI 分片挑意向客户，支持断点续跑 | `workIds`（可选）、`chunkSize`、`aiMode` | “把评论池里待筛的评论挑一遍。” |
| `radar_list_leads` | 查客户库 | `intentLevel`、`status`、`keyword`、`limit` | “列出所有高意向、还没联系的客户。” |
| `radar_notify_leads` | 推到群机器人或飞书多维表格 | `leadIds`（可选）、`channel` | “把刚挑出的高意向客户推到飞书群。” |

一句话串起整条流程：

```text
用 radar_search_works 搜 20 篇「合肥驾校」作品，再用 radar_collect_comments 每篇采 50 条评论，然后 radar_score_comments 挑客户，最后 radar_list_leads 把高意向客户列给我。
```

---

## 6. 接不上时排查

- 提示找不到 `node`：把 `command` 改成 node 完整路径，如 `D:/软件安装点/nodejs/node.exe`。
- 提示找不到文件：检查 `args` 路径，Windows 路径用正斜杠 `/`。
- 搜作品或采评论报错：`douyin-dy` 需要先在网页里扫码登录抖音；`tikhub-douyin` 需要在设置里填 TikHub Key；小红书需要本机先启动 `xiaohongshu-mcp`。
- 推送报错：先在「通知同步」里填群机器人地址或飞书表信息。
