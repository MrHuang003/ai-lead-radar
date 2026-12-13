# MCP 接入指南（Claude Code / Codex / Cursor / WorkBuddy / Antigravity）

本项目内置零依赖标准 stdio MCP Server（`src/mcp/server.mjs`），兼容换行 JSON-RPC 与 `Content-Length` 两种帧格式。

- 不需要联网，不需要 Key。
- 不需要先开网页服务：MCP Server 直接读写本地 SQLite（`data/radar.sqlite`），和网页共用同一份数据。
- 需要 Node.js 22.19 或更高版本。

> 安全边界：MCP 只暴露状态查询、搜作品、采评论、AI 分片挑客、查线索池、送待确认、群/飞书表推送 7 个工具；不暴露任何直接发私信或发评论的接口。AI 拟好的稿只会进工作台「待你确认」，要用户在界面上点确认才发。

---

## 0. 先把代码拉到本机

MCP 读的是你本机工作台的数据库，所以要先把仓库克隆下来。下面的 `<克隆目录>` 都换成你克隆到的位置。

```bash
git clone https://github.com/MrHuang003/ai-lead-radar.git
cd ai-lead-radar
npm install
```

想同时用网页界面，再运行 `npm start`，浏览器打开 `http://127.0.0.1:4173`。只用 MCP 不开网页也行。

---

## 1. 最省事：让 AI 帮你接

- **已经装好的电脑**：打开工作台「账号与设置 → AI 与模型 → 高级：接入你自己的 AI（MCP）」，点「复制给 AI 的一段话」，粘给你的 AI。里面的路径是这台电脑自动生成的，不用改。
- **新电脑还没装**：在已经装好的电脑上点「新电脑从 GitHub 部署」，把那段话粘给新电脑上的 AI，它会克隆仓库、装依赖、接好 MCP。

也可以照下面第 2～4 节手动配。

---

## 2. Claude Code（一行命令）

```bash
claude mcp add ai-lead-radar --scope user -- \
  node <克隆目录>/src/mcp/server.mjs
```

跑完用 `claude mcp list` 看到 `ai-lead-radar` 显示已连接即可。

---

## 3. Codex（`~/.codex/config.toml`）

Windows 在 `C:\Users\<你的用户名>\.codex\config.toml`，macOS 在 `~/.codex/config.toml`，追加：

```toml
[mcp_servers.ai_lead_radar]
command = "node"
args = ["<克隆目录>/src/mcp/server.mjs"]
```

---

## 4. Cursor / WorkBuddy / Antigravity / Claude Desktop（标准 JSON）

在客户端的 MCP 配置文件（如 `.cursor/mcp.json`、WorkBuddy MCP 设置、Antigravity `mcp_config.json`）的 `mcpServers` 里加入：

```json
{
  "mcpServers": {
    "ai-lead-radar": {
      "command": "node",
      "args": ["<克隆目录>/src/mcp/server.mjs"]
    }
  }
}
```

- Windows 路径用正斜杠 `/`，比如 `D:/code/ai-lead-radar/src/mcp/server.mjs`。
- AI 客户端找不到 `node` 时，把 `command` 改成 node 的完整路径。设置页「找不到 node 时用这个」按钮会按本机自动填好。

---

## 5. 怎么确认接通

对 AI 说：

```text
调用 radar_get_status，告诉我工作台里作品、评论、线索各有多少条。
```

能回出数字就算接通。回不出来，按第 7 节排查。

---

## 6. 7 个工具和示例说法

| 工具 | 做什么 | 主要参数 | 示例说法 |
|---|---|---|---|
| `radar_get_status` | 看数据统计、已注册的采集方式、业务设定 | 无 | “看看获客工作台现在的状态。” |
| `radar_search_works` | 按关键词搜同行作品并入库 | `keyword`、`platform`（`douyin-dy` / `tikhub-douyin` / `xhs-mcp` / `tikhub-xhs` / `tikhub` / `local`）、`limit`、`publishDays`、`sortType`、`contentType`、`minComments` | “用 tikhub-douyin 搜 20 篇「合肥驾校」作品入库。” |
| `radar_collect_comments` | 按作品 ID 采评论，自动去重 | `workIds`、`limitPerWork`、`sinceDays`、`locations`、`includeWords`、`excludeWords` | “把刚搜到的作品每篇采 50 条评论。” |
| `radar_score_comments` | AI 分片挑意向客户，支持断点续跑 | `workIds`（可选）、`chunkSize`、`aiMode` | “把评论池里待筛的评论挑一遍。” |
| `radar_list_leads` | 查客户库 | `intentLevel`、`status`、`keyword`、`limit` | “列出所有高意向、还没联系的客户。” |
| `radar_prepare_outreach` | 把挑好的客户和草稿送进工作台「待你确认」，不发送 | `leadIds`、`drafts`（可选，按线索 ID 改草稿） | “把这 5 个高意向客户的私信稿改得口语一点，送去待确认。” |
| `radar_notify_leads` | 推到群机器人或飞书多维表格 | `leadIds`（可选）、`channel` | “把刚挑出的高意向客户推到飞书群。” |

一句话串起整条流程：

```text
用 radar_search_works 搜 20 篇「合肥驾校」作品，再用 radar_collect_comments 每篇采 50 条评论，然后 radar_score_comments 挑客户，然后 radar_list_leads 把高意向客户列给我，最后 radar_prepare_outreach 把稿送去待确认。
```

---

## 7. 接不上时排查

- 提示找不到 `node`：把 `command` 改成 node 完整路径。Windows 上在终端运行 `where node` 能查到，macOS 用 `which node`。
- 提示找不到文件：检查 `args` 路径，Windows 路径用正斜杠 `/`。
- 搜作品或采评论报错：`douyin-dy` 需要先在网页里扫码登录抖音；`tikhub-douyin` 需要在设置里填 TikHub Key；小红书需要本机先启动 `xiaohongshu-mcp`。
- 推送报错：先在「通知同步」里填群机器人地址或飞书表信息。
