# AI自动获客工作台 · 架构与技术规格书（SPEC）

版本：v1.0-draft  
更新日期：2026-12-15  
适用范围：v1.0 开源核心底座及 v1.1 / v1.2 演进基线。涉及表结构、适配器契约、AI 分片协议与 MCP 工具变更时，必须同步维护本文档。

---

## 一、产品定位与开源合规红线

### 1.1 定位
面向中小商家、独立开发者与增长团队的**本地优先（Local-First）、插件化、多平台、MCP 原生**的开源 AI 社媒线索与内容情报工作台。

### 1.2 开源主仓合规边界（不可突破）

| 维度 | 开源主仓做什么 | 开源主仓绝不做什么 |
| --- | --- | --- |
| 数据采集 | 标准化适配器接口、本地合规浏览器工具接入（如 `dy` / MCP）、通用表格（CSV/Excel）导入 | 不包含逆向签名（如 `a_bogus`）、不写免登录高并发暴力爬虫、不绕过滑块验证码 |
| 线索筛选 | 分片并发 AI 意图打分、行业打分模板、同行/广告黑名单、本地 SQLite 线索库 | 不买卖/聚合第三方隐私数据、不上传用户数据到云端 |
| 外发触达 | AI 生成个性化草稿、人在回路人工审核、默认演练模式、30–90 秒随机延迟、日上限与熔断 | 不写绕过前端风控的接口重放群发、不做无人值守全自动轰炸 |
| 协作与生态 | 飞书/企微/钉钉通知、飞书多维表格同步、标准 MCP Server 暴露 | 不强绑定单一云服务或付费 SaaS |

---

## 二、总体分层架构

```mermaid
flowchart TD
    classDef main fill:#7fbb8c,stroke:#2d5a3d,color:#16301f
    classDef emph fill:#2d5a3d,stroke:#2d5a3d,color:#ffffff
    classDef card fill:#e6f1ea,stroke:#2d5a3d,color:#16301f
    classDef inner fill:#cfe2d6,stroke:#3a7a4c,color:#16301f
    classDef warn fill:#e8c878,stroke:#a67c1a,color:#3a2a08

    UI["本地网页面板（v1.0）<br/>后期套轻量桌面壳（v1.2）"]:::emph
    MCP["模型上下文协议服务（v1.1）<br/>供外部 AI 代理直接调用工作台"]:::emph

    subgraph APP["应用服务层（Express API + 任务队列）"]
        JOB["异步任务中心<br/>进度追踪、失败重试、断点续跑"]:::main
        SCHED["定时监控调度器<br/>关键词雷达与评论增量轮询"]:::card
        HITL["人在回路安全触达队列<br/>演练模式、随机延迟、日限与熔断"]:::warn
    end

    subgraph ENGINE["核心引擎层"]
        AI["AI 分片并发筛选引擎<br/>黑名单预过滤 + 每批 60 条并发打分"]:::main
        VIRAL["爆款结构拆解与仿写引擎<br/>标题套路、开头钩子、痛点归桶"]:::card
    end

    subgraph DATA["本地持久层（SQLite）"]
        DB["单文件关系库<br/>作品库、评论池、线索库、发送日志、监控配置"]:::card
    end

    subgraph ADAPTER["可插拔数据源适配器层"]
        A1["抖音适配器（本地浏览器 CLI）"]:::inner
        A2["通用表格导入器（CSV/Excel）"]:::inner
        A3["小红书适配器（v1.2 扩展）"]:::inner
    end

    subgraph SINK["外部协作输出层"]
        S1["群机器人推送（飞书/企微/钉钉）"]:::card
        S2["多维表格双向/追加同步"]:::card
        S3["本地 CSV 导出"]:::card
    end

    UI --> APP
    MCP --> APP
    APP --> ENGINE
    APP --> DATA
    ENGINE --> DATA
    APP -- "统一适配器契约" --> ADAPTER
    APP -- "高意向线索流转" --> SINK
```

---

## 三、技术栈与目标目录结构

- **运行时**：Node.js `>= 22.19`（纯 ESM），跨平台支持 Windows 与 macOS。
- **Web 服务**：Express 4/5，默认仅绑定 `127.0.0.1:4173`。
- **数据库**：优先使用 Node 22 内置 `node:sqlite`（零原生 C++ 编译依赖，最利于 `npx` 开箱即用）；若运行环境不支持则回退 `better-sqlite3`。
- **前端**：v1.0 保持轻量无构建静态前端（`public/`）降低贡献门槛；v1.2 打包桌面端采用 **Tauri**。

目标目录结构（阶段一改造后）：

```text
├── AGENTS.md                 # AI 接手规矩与红线
├── PLAN.md                   # 分阶段任务清单
├── PROGRESS.md               # 动态进度交接单
├── README.md                 # 项目说明与快速开始
├── LICENSE                   # MIT 开源协议
├── docs/
│   └── SPEC.md               # 本技术规格书
├── src/
│   ├── server.mjs            # HTTP 入口与路由装配
│   ├── db/
│   │   ├── schema.sql        # SQLite 建表语句
│   │   ├── client.mjs        # 数据库封装与查询方法
│   │   └── migrate-json.mjs  # 旧 data/db.json 一次性迁移工具
│   ├── adapters/
│   │   ├── base.mjs          # 适配器标准接口与类型约束
│   │   ├── registry.mjs      # 适配器注册表
│   │   ├── tikhub-douyin.mjs # 抖音 TikHub 高速免登录适配器（读写分离读侧主力）
│   │   ├── douyin-dy.mjs     # 抖音本地浏览器适配器（触达与免费采集兜底）
│   │   ├── xhs-mcp.mjs       # 小红书合规适配器（对接 xiaohongshu-mcp）
│   │   ├── tikhub-xhs.mjs    # 小红书 TikHub 高速免登录适配器（与抖音共用 TikHub Key）
│   │   ├── channel.mjs       # 通道适配器：tikhub / local，一次搜抖音+小红书
│   │   └── csv-import.mjs    # 通用 CSV/Excel 评论导入适配器
│   ├── engine/
│   │   ├── ai-pipeline.mjs   # AI 分片并发挑客与断点续跑引擎
│   │   ├── providers.mjs     # codex / claude / OpenAI API / 规则兜底
│   │   ├── viral.mjs         # 爆款拆解与原创仿写引擎
│   │   └── send-queue.mjs    # 人在回路触达队列与熔断保护
│   ├── routes/               # 按领域拆分的 REST 路由
│   └── mcp/                  # v1.1 MCP Server 入口
├── public/                   # 前端界面
└── data/                     # 运行时数据目录（.gitignore 忽略）
    └── radar.sqlite
```

---

## 四、SQLite 核心数据表结构

所有时间戳统一使用 ISO-8601 UTC 字符串；外键约束开启（`PRAGMA foreign_keys = ON;`）；开启 WAL 模式（`PRAGMA journal_mode = WAL;`）支持读写并发。

```sql
-- 1. 作品库（作品采集结果，与评论采集解耦）
CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,              -- 平台作品 ID，如 douyin:7529388849701735726
  platform TEXT NOT NULL,           -- douyin | xhs | csv | ...
  platform_work_id TEXT NOT NULL,   -- 原始作品 ID
  keyword TEXT DEFAULT '',          -- 命中的搜索词
  title TEXT DEFAULT '',
  author_name TEXT DEFAULT '',
  author_url TEXT DEFAULT '',
  work_url TEXT DEFAULT '',
  like_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  published_at TEXT DEFAULT '',
  collected_at TEXT NOT NULL,
  comments_synced_at TEXT DEFAULT NULL,
  UNIQUE(platform, platform_work_id)
);

-- 2. 评论池（原始评论全量留存，支持分片筛选与断点续跑）
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,              -- platform:comment_id 或内容哈希
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  platform_comment_id TEXT DEFAULT '',
  author_name TEXT DEFAULT '',
  author_uid TEXT DEFAULT '',       -- 如抖音 sec_uid
  author_url TEXT DEFAULT '',
  ip_location TEXT DEFAULT '',      -- 属地（如 广东、安徽）
  content TEXT NOT NULL,
  like_count INTEGER DEFAULT 0,
  commented_at TEXT DEFAULT '',
  collected_at TEXT NOT NULL,
  ai_status TEXT NOT NULL DEFAULT 'pending', -- pending | filtered_noise | scored | failed
  ai_batch_id TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_comments_work ON comments(work_id);
CREATE INDEX IF NOT EXISTS idx_comments_ai_status ON comments(ai_status);

-- 3. 线索库（AI 挑出的意向客户，跨作品按用户去重）
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  author_uid TEXT DEFAULT '',
  author_name TEXT NOT NULL,
  author_url TEXT DEFAULT '',
  ip_location TEXT DEFAULT '',
  comment_id TEXT REFERENCES comments(id) ON DELETE SET NULL,
  work_id TEXT REFERENCES works(id) ON DELETE SET NULL,
  comment_text TEXT NOT NULL,
  intent_level TEXT NOT NULL,       -- high | medium | low
  intent_tag TEXT DEFAULT '',       -- 问价 | 比选 | 找地址 | 想报名 | 其他
  score INTEGER NOT NULL DEFAULT 0, -- 0-100
  reason TEXT DEFAULT '',           -- AI 判定理由（<= 30 字）
  draft_message TEXT DEFAULT '',    -- 个性化首条私信草稿（1 对 1 私聊）
  reply_draft TEXT DEFAULT '',      -- 公开评论区答疑回复草稿（与私信分开存）
  ai_provider TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new', -- new | contacted | ignored | converted
  follow_status TEXT DEFAULT NULL,
  send_status TEXT DEFAULT NULL,
  sent_at TEXT DEFAULT NULL,
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_dedup
  ON leads(platform, author_uid)
  WHERE author_uid != '';
CREATE INDEX IF NOT EXISTS idx_leads_status_score ON leads(status, score DESC);

-- 4. 发送与演练审计日志
CREATE TABLE IF NOT EXISTS send_logs (
  id TEXT PRIMARY KEY,
  lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  account_alias TEXT DEFAULT 'default',
  mode TEXT NOT NULL,               -- dry | real
  message_text TEXT NOT NULL,
  result TEXT NOT NULL,             -- planned | sent | failed | blocked
  error_message TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

-- 5. 定时监控任务配置（v1.1）
CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,               -- keyword_radar | work_comments
  platform TEXT NOT NULL,
  target TEXT NOT NULL,             -- 关键词或作品 URL
  cron_expr TEXT NOT NULL,          -- 如 "0 9,20 * * *"
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT DEFAULT NULL,
  last_status TEXT DEFAULT ''
);

-- 6. 系统配置键值表
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 7. 采集批次视图表（兼容 v0.1 批次与爆款拆解存储）
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  keyword TEXT NOT NULL,
  created_at TEXT NOT NULL,
  analyzed_at TEXT DEFAULT NULL,
  summary TEXT DEFAULT '',
  work_ids_json TEXT NOT NULL DEFAULT '[]',
  viral_json TEXT DEFAULT NULL,
  viral_provider TEXT DEFAULT NULL
);

-- 8. 本地内容库（爆款原创仿写稿持久化）
CREATE TABLE IF NOT EXISTS content_drafts (
  id TEXT PRIMARY KEY,
  target_platform TEXT NOT NULL DEFAULT 'douyin',
  template_name TEXT DEFAULT '',
  structure TEXT DEFAULT '',
  titles_json TEXT NOT NULL DEFAULT '[]',
  body TEXT NOT NULL,
  ai_provider TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
```

---

## 五、可插拔数据源适配器契约（Adapter Interface）

所有平台采集器必须实现以下最小接口（定义在 `src/adapters/base.mjs`），核心引擎只认该契约，不感知具体平台细节：

```js
/**
 * @typedef {Object} SourceAdapter
 * @property {string} id                 - 唯一标识，如 "douyin-dy" | "csv-import" | "xhs-mcp"
 * @property {string} name               - 展示名，如 "抖音（本地浏览器）"
 * @property {string} platform           - 归属平台，如 "douyin" | "xhs" | "csv"
 * @property {{ searchWorks: boolean, fetchComments: boolean, sendDm: boolean, importFile: boolean }} capabilities
 *
 * @property {() => Promise<{ ok: boolean, authenticated: boolean, message?: string }>} healthCheck
 * @property {(params: { keyword: string, limit: number, filters?: WorkFilters, accept?: (w: WorkItem) => boolean, onPage?: (p: PageReport) => void }) => Promise<WorkItem[]>} [searchWorks]
 * @property {(params: { platformWorkId: string, limit: number, accept?: (c: CommentItem) => boolean, onPage?: (p: PageReport) => void }) => Promise<CommentItem[]>} [fetchComments]
 * @property {(params: { filePath: string, columnMap?: Object }) => Promise<{ works: WorkItem[], comments: CommentItem[] }>} [importFile]
 * @property {(params: { authorUid: string, authorName: string, text: string, requestId: string }) => Promise<{ ok: boolean, code?: string, message?: string }>} [sendDm]
 */
```

### 5.0a 数据源通道（`src/adapters/channel.mjs`）

- 搜索面板、首页快捷开始、设置「默认搜索来源」只露出两个通道：`tikhub`（TikHub：`tikhub-douyin` + `tikhub-xhs`）、`local`（本地浏览器插件：`douyin-dy` + `xhs-mcp`）。`defaultSearchAdapter` 取值 `auto` / `tikhub` / `local`；老值 `tikhub-douyin` 视为 `tikhub`，`douyin-dy` / `xhs-mcp` 视为 `local`。单平台 ID 仍可直接传给接口和 MCP。
- 按平台组合通道（2026-12-12）：抖音、小红书可各选 `tikhub` / `local` / `off`。两边相同时仍传 `tikhub` 或 `local`；不同时传 `mix:douyin=<通道>,xhs=<通道>`（如 `mix:douyin=tikhub,xhs=local`、`mix:douyin=off,xhs=local`），由 `getAdapter` 临时组成 `ChannelAdapter`；两边都是 `off` 视为无效。组合通道里有平台走本地时，采评论按单路串行。
- 设置新增 `searchSources: { douyin, xhs }`（取值 `tikhub` / `local` / `off`，至少一个不是 `off`），作为搜作品、采评论的默认通道；为 `null` 时按旧逻辑：填了 TikHub Key 两边都走 TikHub，没填都走本地。`defaultSearchAdapter` 保留兼容，前端不再写入。
- `searchWorks`：每个成员平台各取 `limit` 篇，合并返回；某个平台失败只写日志，全部失败才报错。可选参数 `log(message)` 写任务日志。
- `memberFor(platform)` 返回通道里对应平台的适配器。`POST /api/comments/collect` 的 `adapterId` 传通道时按作品 `platform` 分派；前端采评论带上当前数据源通道。走 `local`（及 `douyin-dy` / `xhs-mcp`）单路串行，走 TikHub 按 `tikhubConcurrency` 并发。
- `tikhub-xhs` 搜索：`GET /api/v1/xiaohongshu/app_v2/search_notes`。`sort_type` 用 general / popularity_descending / time_descending，`note_type` 用 不限 / 视频笔记 / 普通笔记，`time_filter` 用 不限 / 一天内 / 一周内 / 半年内；翻页带 `search_id`、`search_session_id`。上游返回 HTTP 400（不扣费）时自动重试，共 3 次。
- `tikhub-xhs` 评论：`GET /api/v1/xiaohongshu/app_v2/get_note_comments`，`sort_strategy=latest_v2`，翻页带 `cursor`、`index`、`pageArea`。评论不带归属地，这条通道跳过归属地筛选。

### 5.0 搜作品 / 采评论筛选条件（`src/engine/collect-filters.mjs`）

- `POST /api/works/search` 可带 `filters`：`publishDays`（0 不限，天数）、`sortType`（"0" 综合 / "1" 最多点赞 / "2" 最新发布）、`contentType`（"0" 不限 / "1" 视频 / "2" 图文）、`minComments`（最少评论数）。
- `POST /api/comments/collect` 可带 `filters`：`sinceDays`（0 不限）、`locations`、`includeWords`、`excludeWords`（字符串用逗号/顿号/空格分隔，或数组）。
- TikHub 通道：`sortType`、`contentType` 直接传给 `fetch_general_search_v2`；`publishDays` 映射到接口的 `publish_time`（0/1/7/180 四档，取能覆盖的最小一档），再本地按 `publishedAt` 精筛；小红书同理映射到 `time_filter`。界面档位：作品发布时间、评论时间都是 不限 / 1 / 3 / 7 / 30 / 90 天。
- 适配器收到 `accept` 时只把通过的条目计入 `limit`；TikHub 评论开筛选后最多翻 25 页（约 500 条）补够数；路由层对所有适配器的返回再过一遍 `accept`。
- 拿不到对应字段时不丢弃（本地浏览器通道没有发布时间、评论数）；开了归属地筛选时，没有归属地的评论丢弃。
- 抖音评论接口无排序参数，按平台默认顺序抓取。
- 默认筛选存服务端设置 `collectFilters`（`{ work, comment }`，`POST /api/settings` 保存），默认作品近 90 天、类型不限、评论 ≥ 20。作品页「筛选条件」面板改动后自动保存。
- 各入口取用规则：以 `collectFilters` 为底，请求里带了哪项就覆盖哪项（`resolveWorkFilters` / `resolveCommentFilters`）。覆盖入口：`/api/works/search`、`/api/comments/collect`、`/api/collect`（一步快扫、首页快捷开始，`filters: { work, comment }`）、AI 助手动作（`collect` / `search_works` 可带 `publishDays`、`sortType`、`contentType`、`minComments`、`sinceDays`、`locations`、`includeWords`、`excludeWords`，前端先写进面板并保存再执行）、MCP 工具、评论监控（只用默认筛选）。
- 通道整体没有归属地时（本地浏览器 `dy`），归属地条件跳过不生效，避免评论全被丢掉。

### 5.0b 搜索词库与扩词搜索（`src/engine/search-plan.mjs`，2026-12-12）

- 设置 `searchProfiles`：`[{ city, industry, region[], words[], exclude[] }]`，一项业务 = 一个城市 + 一个行业，三组词只在同一项里组合；最多 20 项、每组 40 个词。`null` = 没存过，按 `industry` 第一个词猜一项（只回给前端，不写库）。`GET /api/settings`、`GET /api/state`、`POST /api/settings` 都回补好的 `searchProfiles`。
- 内置地名表 `src/engine/cn-places.json`：从 `china-division@2.7.0`（MIT）抽「城市 → 区县」「省 → 城市」，去掉市/区/县等后缀，约 37KB，不装 npm 包。
- `POST /api/search-profiles/draft` `{ city, industry }` → `{ profile, knownCity, copiedFrom }`：地区词从地名表带出；行业词先抄别的同行业业务，没有就用出厂近义词；排除词默认 旅游、探店、美食、打卡。只回草稿，前端加进列表后随设置保存。
- `POST /api/search-profiles/suggest` `{ kind: region|words, city, industry, existing[] }` → `{ words[], source }`：行业词先用 TikHub `/api/v1/douyin/search/fetch_search_suggest`（抖音下拉词），没 Key 或没结果再问 AI；地区词问 AI 补本地叫法。只给建议，不改词库。
- `POST /api/works/search` 搜法：① 搜索词开头对上某项业务的地区词、剩下部分对上它的行业词 → 用这项业务；对不上就按地名表认地名，只搜原词。② 搜索词清单：原词排第一，`filters.expand`（默认 true）时接「城市 + 每个行业词」，`filters.deep`（默认 false）时再接「区县 + 原行业词」。③ 逐个搜，作品 ID 去重；每篇判断：含排除词丢、没有任一地区词丢、没有任一行业词丢（看标题+作者名），再过时间、评论数筛选。④ 每个词扩词时最多翻 5 页，适配器 `stopAfterEmpty: 2` 连续 2 页零收下就换下一个词；够数就停。⑤ 结果多 `target`、`short`（不够数）、`profile`、`queries[{ q, kind, added, dup, irrelevant, filtered, error }]`、`searchedQueries`、`plannedQueries`、`dropped{ duplicate, irrelevant, filtered }`。不够数不凑。
- TikHub 适配器 `searchWorks` 新参数 `maxPages`、`stopAfterEmpty`，组合通道照传。
- AI 助手 `search_works` / `collect` 可带 `only: true`（用户说只搜这个词）→ 这次 `expand: false`；不够数时助手报实际篇数并给「放宽到近 30 天 / 打开深挖区县 / 就这些，采评论」按钮。

### 5.1 扫码登录接口（`lib/qr-login.mjs`）

界面只显示二维码，后台取码，不弹浏览器窗口；前端每 3–4 秒轮询，返回 `loggedIn` 即收起二维码。

| 接口 | 说明 | 返回 |
| --- | --- | --- |
| `GET /api/login/qr/douyin?refresh=1` | 复用 `~/.dy/chrome` 资料目录，Chrome 放屏幕外静默运行，CDP 读登录面板二维码；以 `sessionid` Cookie 判定已登录；`refresh=1` 重开抖音首页换新码 | `{ ok, loggedIn }` / `{ ok, qr, scanned }` / `{ ok, verify }` / `{ ok, loading }` / `{ ok:false, error }` |
| `GET /api/login/qr/xhs?refresh=1` | 本机 `xiaohongshu-mcp` 未运行时后台静默拉起（路径优先级：设置 `xhsMcpExe` > 环境变量 `XHS_MCP_EXE` > 常见默认位置），调用其 `check_login_status` / `get_login_qrcode` | `{ ok, loggedIn }` / `{ ok, qr, expiresAt }` / `{ ok:false, error }` |
| `POST /api/dy/show-window` | 抖音要求滑块验证时把后台窗口临时挪回屏幕，由人手动拖动 | `{ ok }` |

- 不绕过验证码：遇到验证只提示人工处理。
- 前端打开「平台接入」不自动取码，按已知登录状态显示；用户点「显示二维码」才开始轮询，点「刷新」带 `refresh=1`。
- 二维码与登录状态不落库，登录态由 dy 的 Chrome 资料目录与 xiaohongshu-mcp 的 `cookies.json` 各自保存在本机，不进仓库。

### 5.2 发信账号与轮流发（`src/engine/accounts.mjs`）

- 每个平台最多 10 个位置（设置 `accountSlots`），位置顺序就是轮换顺序；当前在用的号存在 `currentAccount`。
- 第 1 个位置沿用原登录（抖音 `~/.dy`、小红书程序目录 `cookies.json`），搜作品、采评论也用它。
- 第 2 个位置起每个号单独一份登录：抖音 `data/accounts/douyin/slot-N`（传给 dy 的 `DY_STATE_DIR`），小红书 `data/accounts/xhs/slot-N/cookies.json`（`COOKIES_PATH`），端口 `18160+N`。目录可用 `RADAR_ACCOUNTS_DIR` 覆盖。
- 表 `send_accounts`：`id`(platform:slot)、`platform`、`slot`、`uid`、`nickname`、`alias`、`login_status`(ok/expired/unknown)、`logged_in_at`、`limited_at`、`limited_reason`。
- `send_logs` 新增 `action`（`dm` 私信 / `reply` 回复评论）；`account_alias` 写 `send_accounts.id`。
- 动作：抖音 `dm`、`reply`；小红书只有 `reply`（xiaohongshu-mcp 没有私信工具）。
- 额度：每个号每天私信、回复各自单独算，上限都是 `dailyLimit`（没设或为 0 时按 20）。只算 `mode='real'` 且结果为 sent/uncertain 的条数。
- 轮换：当前号还能发就用；用满、当天被限流或登录过期就按位置顺序换下一个；同一平台全部用不了时条目进等待列表，过 0 点或登记新号后自动放回队列。
- 熔断：报限流/验证码时整个队列暂停，该号记 `limited_at` 当天不再轮到；报未登录时该号标 `expired`。

| 接口 | 说明 |
| --- | --- |
| `GET /api/login/qr/:platform?slot=N&refresh=1` | 给第 N 个位置取二维码；登录成功写入 `send_accounts` 并返回 `{ ok, loggedIn, account }` |
| `GET /api/accounts` | 看板数据：`{ limit, platforms: { douyin|xhs: { slots, actions, accounts[{..., used: {dm, reply}, current}] } } }` |
| `POST /api/accounts/slots` | `{ platform, count }` 改准备登记几个号（1–10） |
| `PATCH /api/accounts/:id` | `{ alias }` 改备注名 |
| `POST /api/accounts/:id/check` | 去平台查一次登录是否有效 |
| `DELETE /api/accounts/:id` | 解除登记；第 2 个号起连本地登录文件一起删 |
| `POST /api/leads/:id/confirm` | 新增 `action`（dm/reply），默认平台第一个可用动作；所有号额度都满时返回 429 |
| `POST /api/login/xhs-browser` | `{ slot }` 小红书被安全验证拦住时，打开看得见的 Chrome（资料目录 `data/accounts/xhs/slot-N/browser`），人工过验证并扫码登录 |
| `GET /api/login/xhs-browser?slot=N` | 浏览器登录进度：`waiting` / `ok` / `error`；`ok` 时已把 cookie 写成该号的 `cookies.json`（保留原 `seed`，覆盖前留 `.bak-时间戳`），重启该号服务并登记 |

- 小红书取码 45 秒没返回，按被安全验证拦住处理，`/api/login/qr/xhs` 返回 `{ ok, blocked: true }`，前端先弹提示，用户确认后才开浏览器。
- 浏览器登录判定：有 `id_token` cookie，且页面侧栏没有「登录」按钮；登录成功后自动关浏览器。10 分钟没登上或浏览器被关，返回 `error`。

### 5.2b 评论池按评论时间筛选

- `GET /api/comments` 新增 `sinceDays`（0 = 不限）：只返回 `commented_at` 在最近 N 天内的评论；没有评论时间的不算在内。前端档位 不限/1/3/7/30/90 天。
- 同一接口新增 `platform`（douyin/xhs/csv）和 `source`（作品的搜索关键词）；返回里多 `sources`（每个关键词的评论数、挑出的客户数）和 `platforms`。评论池不再提供按评论内容搜索，找客户交给 AI 分片挑客户。

### 5.2d 客户跟进状态、追发计数与安全取消

- `leads.status`：`new` 待联系、`review` AI 拟好稿待你确认、`contacted` 已联系、`replied` 已回复、`won` 已成交、`ignored` 不联系。`PATCH /api/leads/:id` 接受上述状态，并支持独立更新 `draftMessage`、`replyDraft` 与清空 `sendStatus`（`null` / `""`）。
- 触达聚合与筛选：`listLeads` / `getLead` 实时聚合 `send_logs` 返回 `dmSentAt`、`replySentAt`、`dmCount`、`replyCount`、`lastErrorAction`，支持 `status=dm_sent|reply_sent|both_sent`；`getLeadCounts()` 返回 `dmSent`、`replySent`。
- 发送成功后状态改为 `contacted`（原 `replied` / `won` 保持不变）；允许对同一客户追发私信或追发评论并在顶部实心主色胶囊累计次数（`×2 / ×3`），仅保留同条在队防连点去重保护；单通道胶囊自动按跨日格式化（当天 `HH:mm`、今年跨日 `MM-DD`、跨年 `YYYY-MM-DD`，悬停看完整月日时分），双通道同时触达时自动切紧凑态（`已私信`＋`已回评`，追发带 `×N`），卡片右上角分数固定同行不掉行；发送中进度条原地覆盖在话术框位置（`.lead-work-area`）且网格采用 `align-items: start`，发信时卡片总高零变化、不撑高邻居卡，并采用全站三态语义进度色（等待暖琥珀 `#D97706 → #F59E0B`、执行活氧蓝 `#007AFF → #06B6D4`、完成翠绿 `#16A34A → #22C55E`、熔断警戒红 `#DC2626`，暗夜自适应）；顶部 `#queueBanner` 升级为按需露头极简状态条（去重复长进度条，单发且卡片在视野内自动隐藏，连发/离屏/熔断时同步三态色露头并带「回到这张卡」与「取消」按钮）。
- 安全取消状态机（`POST /api/queue/:id/cancel`）：支持按队列项 ID 或 `leadId` 取消；30–90 秒等待期可毫秒级唤醒中断，执行期在每步边界及按下真实发送键前再次校验，取消后不发出消息、不扣今日额度、不写失败日志、不污染 `leads.send_status`，归档状态为 `cancelled`。

### 5.2c MCP 接入配置（`GET /api/mcp/config`）

- 按当前代码所在目录生成路径，别人克隆后生成的是他们自己的路径。默认命令用 `node`，另给 `jsonFullPath`（node 完整路径）兜底。
- `deployPrompt`：给新电脑的一段话，克隆 `package.json` 里 `repository` 的地址、`npm install`、接 MCP、调 `radar_get_status` 确认。fork 后自动换成 fork 的地址。

- `GET /api/agents/overview`（支持 `?force=1` 强刷绕过缓存；2026-12-15 升级为 7 主卡 + 折叠高级分组 + 9 大 MCP 客户端）：扫描本机 9 大 MCP 客户端安装与接入态（WorkBuddy / Trae / Cursor / Claude Code / Claude Desktop / Codex / Windsurf / Gemini CLI / Antigravity）；模型接入分为 `group: "main"` 7 主卡（腾讯 WorkBuddy / 通义千问 Qwen / 月之暗面 Kimi / Ollama 本地免费模型 / Antigravity 反重力命令行 `agy` / Claude Code / Codex）与 `group: "advanced"` 折叠高级项（本机 OpenAI 兼容网关，检测到本机 Magpie 运行时以 `showInMain: true` 浮出主卡区）；腾讯 WorkBuddy 通过零积分 ACP 探测 `probeCodebuddyAcp({ force })` 实时拉取账号全部真实开放模型（含限时免费 `hy4flash-free` 等，超时不写入 5 分钟失败缓存）。
- `POST /api/agents/login/start`、`GET /api/agents/login/status?provider=&verify=1`、`POST /api/agents/login/cancel`（2026-12-15）：支持 `codebuddy`（腾讯 WorkBuddy，走零黑框 ACP `initialize` → `authenticate { methodId: "internal" }` 直接拉起浏览器微信扫码）、`qwen`、`kimi` 三通道后台静默无黑框安装官方组件（带 2 秒跳秒计时防假死）并拉起官方网页授权，支持真机探活校验（严禁以桌面端缓存目录误判已登录）。
- `POST /api/agents/mcp/connect`（2026-12-13）：`{ clientId }` 自动备份原配置文件（`.bak-时间戳`）后，原子合并写入对应 JSON（`mcpServers["ai-lead-radar"]`）或 Codex TOML（`[mcp_servers.ai_lead_radar]`），不覆盖其他已有服务。
- MCP Server 新增 2 个零 Key 挑客闭环工具（总数升至 9 个）：`radar_fetch_pending_comments`（黑名单预过滤后拉待筛评论与业务设定交由外部智能体自判）和 `radar_save_scored_leads`（按 `commentId` 精准回填作品/作者信息并将客户与草稿写入「待你确认」，同步标记已阅评论 `scored`）。
- 正向 AI 链路（`lib/ai.mjs`、`chat-stream.mjs`、`viral.mjs`）支持 `codebuddy`（腾讯 WorkBuddy 微信扫码，调用 `codebuddy -p` 时透传 `--setting-sources local --tools "" --strict-mcp-config --mcp-config '{"mcpServers":{}}' --no-session-persistence` 隔离用户个人全局 Stop 钩子，并识别退出码 0 但 stderr 报鉴权/429 额度耗尽的错误翻成中文）、`qwen`、`kimi`、`antigravity`（Antigravity 反重力 `agy -p` 命令行，透传 `--model` 与 `--effort`）和 `ollama`（`127.0.0.1:11434/v1` 本地免费模型），并通过设置字段 `cliModel` 支持在卡片胶囊与右侧 AI 助手左下角直接切换账号内置模型（`--model`）；「免密钥 AI」点击任意一家「切到这家」或选模型时四处实时联动（免密钥卡片高亮、右侧对话模型、顶栏 AI 胶囊、「API 与打分」通道与打分模型列表同步落盘）。

### 5.2e 登录状态、小红书工具路径、发送规则范围

- `GET /api/login/status?force=1`：顶栏实时登录状态，返回 `{ dy, xhs }`。抖音看后台浏览器 `sessionid` cookie（缓存 10 秒，带 `verificationRequired` 表示页面卡在验证码），小红书调工具 `check_login_status`（缓存 60 秒）。前端首次打开、切回页面或点刷新时按需查询（不挂高频定时轮询），服务端带并发去重锁。
- 设置 `xhsMcpExe`：小红书工具 xiaohongshu-mcp 的位置；优先级 设置 > 环境变量 `XHS_MCP_EXE` > 默认位置；文件名必须包含 `xiaohongshu-mcp`，找不到时报错并提示去「平台接入 → 高级设置」填。
- `POST /api/settings` 校验发送规则范围：`dailyLimit` 1–50、`delayMin` 20–300、`delayMax` 20–600、`commentLimit` 5–500、`tikhubConcurrency` 1–10，且最长不小于最短；超范围返回 400。传 `0` 或空时恢复建议值（20 条、30–90 秒）；调高 `dailyLimit` 自动唤醒等待队列。敏感密钥在 GET 接口中脱敏返回，POST 传脱敏占位串不覆盖原密钥。

### 5.3 评论监控通道

- `monitors` 新增 `channel`：`local`（默认，本地浏览器，不花钱）/ `tikhub`（按次扣费）。
- 适配器：抖音 local=`douyin-dy`、tikhub=`tikhub-douyin`；小红书 local=`xhs-mcp`、tikhub=`tikhub-xhs`。选 TikHub 但没填 Key 时直接报错。
- 作品链接自动认平台：抖音 `/video/`、`/note/`、`modal_id`；小红书 `/explore/`、`/discovery/item/`，链接里的 `xsec_token` 一起带给适配器。分享短链接（v.douyin.com、xhslink.com）提示先打开再复制完整链接。
- `POST /api/monitors` 新增 `channel`；作品监控以链接里的平台为准。

---

### 5.4 读取模型列表（`POST /api/ai/models`）

- 请求体 `{ base, key }`：`base` 为 OpenAI 兼容接口地址（必须 http/https），`key` 可空，空时用设置里已存的 `apiKey`。Key 只走请求体，不进网址、不写日志。
- 服务端请求 `GET {base}/models`（8 秒超时），返回 `{ ok: true, models: [...] }` 或 `{ ok: false, error }`；401/403 提示 Key 不对。
- 设置页「AI 与模型」点「读取模型」调用它，读到后模型框换成可搜索下拉。

### 5.5 任务过程流（`src/engine/job-feed.mjs`，2026-12-12）

- 搜作品（`search_works`）、采评论（`collect_comments`）、AI 挑客户（`score_pipeline`）三种任务多带四个字段：`feed`（过程条目）、`feedSeq`（最新序号）、`counters`（计数）、`lanes`（平台跑道）。挑客户另带 `chunks: { total, done, failed, running[] }` 和 `provider`。
- `feed` 条目：`{ seq, kind, ... }`。`kind` 取 `work`（platform、title、author、likes、comments）、`comment`（platform、who、loc、text、work）、`judge`（who、loc、text、hit、score、intent）。只放展示用的截短字段，最多留最近 240 条。
- `counters` 键：搜作品 `pages` / `seen` / `kept` / `dropped` / `saved`；采评论 `pages` / `seen` / `kept` / `dropped`；挑客户 `judged` / `noise` / `hits`。
- `lanes[platform]`：`{ page, hits, status: running|done|error, paged, error }`。`paged=false` 表示这条通道一次返回全部（本地浏览器），前端显示「等结果…」。
- `GET /api/jobs/:id?since=<seq>` 只回 `seq > since` 的条目；不带 `since` 时回全部。
- `POST /api/jobs/:id/cancel`：给任务打停止标记，返回任务。搜作品在下一页之前停；采评论不再领新作品；挑客户不再领新分片。已拿到的数据照常保存，采评论结果带 `stopped: true`。任务不存在返回 404。
- 适配器约定：`searchWorks` / `fetchComments` 可选参数 `onPage({ platform?, page, got, kept[], dropped })`，每翻完一页调一次；回调抛错就中止翻页。`ChannelAdapter.searchWorks` 把 `onPage` 传给成员，另有可选 `onMemberDone({ platform, works, error? })`。本地适配器不调 `onPage`，路由在结果回来后补推条目。
- `runChunkedScoringPipeline` 新增可选参数 `shouldStop()`；`onProgress` 额外可能带 `prefilter`、`chunksPlanned`、`chunkStart`、`chunkDone`（含 `hits[]`、`others[]` 样本、`provider`）、`chunkFail`。

### 5.6 AI 助手流式对话（`POST /api/chat/stream`，2026-12-12）

- 流式对话架构：工作台后台直接调 OpenAI 兼容 `/chat/completions`（`stream: true`），不经过外层 CLI 壳。实现在 `src/engine/chat-stream.mjs`。
- 请求体 `{ message, history?: [{ role: user|ai, text }], attachments?: [...], mode?: "chat", model? }`。`history` 只取最后 8 条；`mode: "chat"` 时不返回动作（前端已不再传）。`attachments` 最多 6 个：`{ name, kind: "csv"|"text", text, rows }`（text 只取前 6000 字写进提示词）或 `{ name, kind: "image", dataUrl }`（png/jpeg/webp/gif 的 base64，最多 3 张、每张 < 3 MB）。有图片时用多段内容（text + image_url）发给接口，失败就去掉图片再试一次，`done.note` 会说明。
- 返回 SSE：`event: provider`（`{ provider }`）→ 多个 `event: delta`（`{ text }`）→ `event: done`（`{ provider, reply, actions[], stopped, note }`）；出错发 `event: error`（`{ message }`）。前端断开连接即中止上游请求。
- 模型回复格式：先写给用户看的话，需要操作时最后单独一行 `<<<ACTIONS>>>` 后跟 JSON 数组。标记后的内容不发给前端。兼容旧的 `{"reply","actions"}` 整段 JSON。
- 做事边界（2026-12-12）：用户点名做到哪一步就只做那一步；「搜/采 N 篇视频」只出 `search_works`，明确要一条龙或挑客户才出 `collect`；拿不准选步骤最少的动作；keyword 照抄用户原话。前端收到 `collect` 先弹确认（确认全部跑完 / 只搜作品 / 先不跑），不点不跑。关键词兜底 `ruleIntent` 同样默认 `search_works`。
- 动作 `type`：`collect`（keyword、workLimit、commentLimit + 筛选键）、`search_works`、`collect_comments`、`score`、`set_filters`、`set_sources`（douyin、xhs）、`nav`（tab）、`export_leads`、`theme`（mode）、`prepare_send`、`import_csv`（file 附件名、score 是否接着挑客户；前端用本地留着的整份表格调 `/api/import/csv`）。私信、关注、评论只能用 `prepare_send`，只带用户去客户库。
- 降级顺序：`aiMode` 为 `api` 或（`auto` 且填了 `apiBase`）时先走流式接口；接口不通且还没吐字时退回 `codex` → `claude` 命令（一次回完）；都不行用关键词规则（`ruleIntent`）。`lib/ai.mjs` 的 `runChat` 新增内部模式 `auto-cli`，只试两个命令行。
- 旧接口 `POST /api/chat` 保留，前端不再调用。
- 前端 `public/ai-run.js`：过程面板 `RunPanel`（三步共用，作品页、评论池页各有一个挂载位 `.run-slot`），AI 助手 `AiChat`（2026-12-12 改版：去掉权限三档，说了就干；输入框上面打字、下面左边「+」加附件（也能粘贴截图、拖进面板），右边发送；回复或干活时出现「打断」键（Esc 同效），打断后已说出的话保留并标「已打断」；回复中直接发新的一句 = 打断并发送，合并原话重答；`/` 弹出常用指令只填进输入框；AI 回复下有「复制」「重新回答」；标题旁显示当前模型）。2026-12-12 起模型名挪到输入框左下角的小胶囊，写成短名（如「DeepSeek V4 Pro」），点开列出 `/api/ai/models` 读到的模型，选中即存进 `apiModel`。发送键「箭头起飞」（2026-12-12）：进回复中时复制一份箭头放进停止键往上飞 22px 淡出，小方块晚 0.12s 从 0.2 倍弹到原大；等待期间停止键外圈主色光一呼一吸（去掉原来转圈的环）；结束或被打断时箭头从下方 16px 落回；开了减少动态效果不播。过程面板 2026-12-12 布局：四个统计数字并进标题行，原来的左栏改成标题下面一条横条（搜作品按平台、采评论按作品、挑客户按分片各一格，右边写正在干什么）；中间列表高度按屏幕剩余高度自动算（`--run-feed-h`，220–560 像素），整块面板放进一屏。作品采集页标题区压成一张卡片：标题一行、搜索框变矮、筛选只占一行，三句使用提示收进「使用提示」悬停显示。
- 历史会话（`src/routes/conversations.mjs`）：`GET /api/conversations` 列表（按更新时间倒序）、`GET /api/conversations/:id`、`PUT /api/conversations/:id`（body `{ messages: [{ role, text, files, note, at }] }`，标题取第一句用户的话）、`DELETE /api/conversations/:id`。id 形如 `c_<字母数字>`，存 `data/conversations/<id>.json`（data/ 不进仓库），只存文字和附件名，不存附件内容，最多留 100 段。前端当前会话 id 存 `localStorage.aiChatConvId`，老的 `localStorage.aiChatHistory` 第一次打开时搬成一段会话；历史浮层带 5 秒超时与重试按钮，二次打开先秒出缓存、后台静默刷新，空历史直接展示空态不再卡「读取中…」。
- 思考强度（2026-12-14）：设置字段 `reasoningEffort`（`auto` / `none` / `low` / `medium` / `high`，默认 `auto`），`POST /api/settings` 校验落盘，`POST /api/chat/stream` 支持单轮覆盖；`lib/ai.mjs` 与 `src/engine/chat-stream.mjs` 仅在非 `auto` 时向 OpenAI 兼容接口透传 `reasoning_effort`，若旧模型返回 400/422 提示不支持则自动去参重试一次。前端 AI 助手左下角模型选择器采用反重力风格二级菜单（桌面端悬停或点 `›` 向左侧悬浮展开 5 档思考强度，窄屏自动切入菜单内带「‹ 返回模型」的二级视图），并与设置「API 与打分」分段控件双向同步。

### 5.7 评论池翻页、评论和作品删除（2026-12-12）

- `GET /api/comments` 新增返回 `total`（按当前条件的总条数，翻页用）、`filteredNotLead`（当前筛选条件下可重新筛选的已筛非客户数）和 `buckets`（`{ total, pending, notLead, lead }`，分类按钮上的数量）；每条评论多一个 `is_lead`（1 = 已成客户）。`aiStatus` 新增两个值：`lead`（挑中成客户的）、`notLead`（AI 判过、不是客户的，含已过滤噪音）。前端每页 50 条，用 `limit` / `offset` 翻页。
- `POST /api/comments/reset-status`（2026-12-17 新增）：支持 `{ ids: string[] }`、`{ scope: "filtered", filters }` 或 `{ scope: "all" }`，将 `scored` / `filtered_noise` 且未成客户的评论重置为 `pending`（`ai_batch_id = NULL`），已成客户的评论严格保护不重置；`POST /api/pipeline/score` 同步支持可选 `commentIds[]` 仅重跑指定评论。前端评论池采用苹果风自适应主按钮＋居中毛玻璃弹层（`#commentScoreActions` + `#rescoreModal`）：取消传统分裂小箭头与说明书式下拉框，有待筛选评论时明摆淡雾次按钮「重新筛选」（`#openRescoreBtn`）＋主按钮「AI 挑客户 · N」（`#runChunkScoreBtn`），待筛选为 0 且存在已筛评论时自动合体为唯一主色按钮「重新筛选 · N」；点击打开 macOS 居中 Sheet（`#rescoreModal`），仅在当前存在筛选条件且命中数小于全库时展示苹果滑块分段器（当前筛选条件 / 全库已筛），否则自动合并为单行摘要消除重复计数；勾选条 `#commentSelBar` 保留「重新筛选」按钮（`#commentSelRescore`）支持局部多选重筛。
- `GET /api/works` 每个作品多一个 `lead_count`（它底下有几个客户），并新增全库聚合 `summary: { total, pending, synced }` 供作品采集页头右侧统计白卡展示。
- `POST /api/comments/delete`：body `{ ids: string[] }` 或 `{ scope: "notLead" }`（一次清掉所有「不是客户」）。成了客户的评论跳过不删。返回 `{ ok, deleted, kept, undo }`。
- `POST /api/works/delete`：body `{ ids: string[] }`，连同作品底下的评论一起删；有客户的作品跳过不删。返回 `{ ok, deleted, comments, kept, undo }`。
- `POST /api/trash/restore`：body `{ undo }`，把这次删掉的作品和评论原样插回。撤销凭证只存在内存里，10 分钟后失效，重启服务也会失效。
- 前端（2026-12-12 方案 A）：评论池每页 50 条、作品库每页 50 个（走 `/api/works?limit=&offset=`）、客户库每页 20 个（接口仍一次返回全部，前端分页，「今天先发」按全部客户算）。三处工具条都吸在顶栏下面，右边放「1–50 / 513 ‹ ›」，表格底下另有完整页码；勾选后工具条原地变成「已选 N · 全选这一页 · 删除」，每行右边悬停出小垃圾桶删单条。

### 5.8 苹果极简外观体系、统一收展动效与设置页重排（2026-12-13）

- **独立外观引擎（`public/appearance.js`）**：全部偏好写入 `localStorage["aiLeadAppearance"]`（同时缓存解析后的 CSS 变量，由 `index.html` `<head>` 内联脚本在首屏绘制前同步注入，彻底防闪白），并保持 `localStorage["aiLeadTheme"]` 向后兼容：
  - **18 套主题**：6 套浅色（`cloud` / `green` / `paper` / `iris` / `sea` / `teal`）× 3 档护眼亮度（`standard` / `soft` / `eye` 默认）＋ 12 套暗夜莫兰迪（`deep` / `soft` × 6 种低饱和哑光点缀）；切换走 `document.startViewTransition` 520ms 圆形扩散。
  - **4 档 macOS 毛玻璃材质**：`solid` / `soft` / `standard`（默认）/ `vivid`，联动三色主题径向光斑（`.glow`）与顶部镜面高光细边。
  - **7 档焦点胶囊微动效**（`none` / `rim` 默认 / `pulse` / `sheen` / `edge` / `aurora` / `breath`）与 **5 档全站字体大小**（`compact 92%` ～ `xlarge 118%`，仅作用于内容层，不缩放 `100vh` 外壳）。
- **右侧 AI 栏统一 320ms 收展动画**：废除 `display: none` 硬切；宽屏（`>= 1281px`）始终维持三栏网格，在 `.app` 上定义 `--chat-slot-w: calc(var(--chat-w, 350px) + 10px)`（收起态 `0px`），避免挂在 `:root` 导致拖宽后的 `--chat-w` 失效；展开静息态内部容器 `min-width: 0; width: 100%` 防 `zoom` 与拖宽裁切发送键，仅在 `.ai-moving` / `.ai-collapsed` 320ms 过渡期按 `calc(var(--chat-w) / var(--ui-zoom))` 锁宽并暂关毛玻璃保 60fps；半屏/窄屏（`<= 1280px`）采用与左侧抽屉镜像的 `translate3d` 抽屉滑入滑出；中缝抓手支持双击还原 `350px`。
- **设置页重组与全站视觉统一（2026-12-15 精修收紧）**：新增「界面外观」专页（18 套浅/暗主题置顶，毛玻璃强弱、焦点胶囊微动效与字体大小归组置于下方，并接入 `Ctrl+K` Spotlight）；左侧主导航「账号与设置」固定到底部左下角；设置弹窗桌面端改为 176px 左侧分组导航，窄屏（`<= 720px`）退回顶部横向分段胶囊条；「发送红线」的每日上限/最短等待/最长等待改为三列并排紧凑数字卡；「平台接入」抖音与小红书账号区副标题精简并锁定头部同行不换行对齐；原「AI 与模型」拆分的 3 个专页——**「免密钥 AI」（7 主卡含 Antigravity CLI，本机检测到 Magpie 自动浮出）**、**「API 与打分」**、**「MCP 接入」（9 客户端置顶、万能接法沉底）**——全部统一为一行可展开的 3 步说明折叠条（`.ai-step-fold`）；切换页签自动将 `.settings-panels.scrollTop` 归零。
- **全站分段控件主色统一、隐藏面板滑块保活与纯正苹果矢量对勾（2026-12-15）**：① 全站 5 处分段选择控件（`.seg` 平台接入与采集筛选、`.sm-seg` 挑客户打分、`.reason-seg` 思考强度、`.ai-fallback-row .seg` 出错兜底、`.glass-seg` 界面外观档位）全部统一为**主题主色实心胶囊＋白字（`background: var(--accent); color: #fff`）**；② `.seg[data-for]` 创建时绑定 `ResizeObserver` 并在 `#settingsNav` 切换面板后通过 `requestAnimationFrame` 强制对位，根治隐藏面板切出时滑块宽度为 0 显空白的问题；③ 状态卡片主次规范全站拉齐：「免密钥 AI」当前启用卡（「已启用」）与「MCP 接入」已接入卡（「已接入」）统一使用**主题主色实心按钮＋Apple SF Symbols 镂空圆环矢量对勾（`LEAD_CHECK_SVG`）＋主色边框高亮**（全站严禁混用丑文本 `✓`），未启用/未接入的「切到这家 / 扫码登录 / 一键写 MCP / 复制安装口令」统一浅色次级按钮（`ghost-btn`）。
- **静态资源防缓存与动态版本指纹（2026-12-15）**：`server.mjs` 对 `.html`/`.js`/`.mjs`/`.css` 统一返回 `Cache-Control: no-store, no-cache, must-revalidate`（禁用 `etag`/`lastModified` 启发式强缓存），并在响应 `/` 与 `/index.html` 时按文件 `mtimeMs` 动态给 `/styles.css`、`/appearance.js`、`/app.js`、`/search-profiles.js`、`/ai-run.js`、`/ui-shell.js` 拼入 `?v=<mtime>` 指纹，确保修改前端后普通 `F5` 立即生效无需 `Ctrl+F5`。
- **全站 7 页统一紧凑页头与尺度（2026-12-15）**：首页、作品采集、评论池、客户池、自动私信、评论监控、爆款拆解全部统一 `.view > .page-head`（`H1` 统一 `22px`、一行 `12px` 副标题、小节 `H2` 统一 `15px`、`margin: 15px 0 8px`）；除首页保留 4 张总览大白卡外，其余 6 个业务页右侧全部统一为客户池同款紧凑圆角统计白卡（高 `52px`、数字 `18px`、页头总高齐平 `64px`），作品采集/评论池/客户池白卡支持点击联动下方筛选胶囊与滑块；自动私信演练提示收为一行紧凑提示条，评论监控去除重复介绍段，窄屏（`<= 720px`）自动换行贴齐零空隙。

## 六、AI 分片并发筛选流水线规范

- AI 链路顺序（2026-12-12）：`aiMode=auto` 且填了 `apiBase` 时，挑客户（`runAi`）、拆爆款仿写（`src/engine/viral.mjs`）、对话（`runChat`）都先走 OpenAI 兼容接口（用 `apiModel`），不通再按已登录免 Key 渠道与命令行（codebuddy / qwen / kimi / codex / claude / ollama → rules）依次降级；没填 `apiBase` 优先走免 Key 渠道。
- 全通道多模型联合打分（2026-12-15 升级）：设置 `scoreModels`（字符串数组，最多 3 个，保存时校验）。除 OpenAI 兼容 API（含 Magpie）外，`src/engine/ai-pipeline.mjs` 与前端「API 与打分」同步放开 `codebuddy`（WorkBuddy）、`qwen`、`kimi`、`ollama` 多模型并发打分；候选清单自动随当前激活 AI 通道切换，并在浏览器 `localStorage["aiScoreModelsByChannel"]` 按通道独立记忆上次勾选（切走再切回原封不动恢复）。每片评论同时发给 2–3 个模型，合并规则 `mergeVotes` 算综合分；全部模型都失败时退回单模型链路，多模型时分片并发降为 2。
- 综合分（2026-12-12，方案乙，替换上面的「过半数 + 平均」）：多模型时 `mergeVotes` 算 综合分 = 说是客户（≥ 55）的模型平均分 × 一致系数 × 新鲜系数，`≥ COMPOSITE_MIN`（50）才进客户库，`leads.score` 存综合分。一致系数 `agreeFactor`：判成的模型全说是 1，过半数 0.85，只有一个 0.6；新鲜系数 `freshFactor(commented_at)`：7 天内 1，30 天内 0.9，更早 0.75，没有时间不扣。`ai_provider` 写成 `综合 57 = 平均 68 × 一致 0.85 × 新鲜 1 · 模型A 71 · 模型B 64 · 模型C 没选`。单模型仍按原始分 ≥ 55。
- 客户排序：`listLeads` 改为 `ORDER BY score DESC, created_at DESC`（分高的在前）。客户库前端按今天剩余额度（每个已登录、没被限流的号：抖音算私信、小红书算回复评论，`limit - used` 相加）给最前面的「待联系」客户标「今天先发」，只是标记，不自动发送。
- 业务情况分栏（2026-12-12）：设置 `businessFields: { product, people, area, edge, deny, price }`（每栏 ≤ 300 字，可为 null）。前端把分栏拼成一段存进 `business`，AI 照旧只读 `business`。`POST /api/business/split` 请求体 `{ text, industry? }`（text ≤ 2000 字），走 `runChat` 让模型拆成上面 6 个字段，返回 `{ ok, fields, provider }`，不写设置。
- 打分提示词（`buildPrompt` 的 leads 模式）每条评论带「属地」；同时写搜索关键词和设置里的行业（两者不同时都写）；新增规则：属地明显对不上降分，已经买过/在学、只分享经历的不算。

解决原型版“单次塞入截断 + 最多 20 人”的瓶颈，按以下四步流转：

1. **前置规则过滤（零 Token 成本）**：
   - 先用用户配置的**同行/广告黑名单**（昵称关键词 + 评论关键词，如“教练/招生/加V/私聊”）与长度过滤（纯表情含抖音/小红书 `[赞]`、`[捂脸]` 等中文方括号表情，或 < 2 字），直接将命中评论标为 `ai_status = 'filtered_noise'`。
2. **固定分片切块**：
   - 从 `comments` 表中取出 `ai_status = 'pending'` 的评论，按每片 **50–60 条**切分为独立分片。
3. **有限并发执行与断点续跑**：
   - 默认并发度 `2`（OpenAI 兼容 API 可调至 `3–5`，本机 `codex`/`claude` CLI 保持 `1–2`）。
   - 每完成一个分片立刻写入 `leads` 表并更新该片评论为 `scored`；若中途报错或用户暂停，下次重跑只处理剩余 `pending` 分片。
4. **Provider 兜底顺序**：
   - `aiMode=auto` 且已填 `apiBase` 时先走 OpenAI 兼容接口，不通再降级免 Key CLI 通道 → 本机 Ollama → 本地关键词规则；未填 `apiBase` 时优先走免 Key 渠道。支持在设置页锁定单一模式。

---

## 七、人在回路安全触达红线

- **演练优先**：新安装默认 `dryRun = true`，任何发送动作仅写入 `send_logs(mode='dry')` 并展示执行计划。
- **二次确认**：界面发信必须经过草稿人工查看/修改与显式点击确认，不提供“未看草稿一键全发”。
- **节奏与限额**：两次真实发送之间随机等待 `30–90` 秒（可调下限不低于 20 秒）；每个号每天私信、回复评论各自上限默认 `20` 条，用满自动换下一个已登录的号（见 5.2）。
- **回复评论**：公开可见，仍需逐条人工确认，不做无人值守自动评论。
- **熔断机制**：适配器返回验证码、频率限制或风控错误码时，队列立即暂停并标红告警，等待人工处理后再恢复。

---

## 八、MCP Server 工具契约（v1.2 · 9 个工具）

对外暴露标准 Model Context Protocol（stdio 传输）服务，供 WorkBuddy / Codex / Antigravity / Trae / Claude Code / Cursor 等 AI 代理直接编排工作台（支持用外部智能体自带大模型完成零 Key 挑客闭环）：

| 工具名 | 用途 | 关键入参 | 返回摘要 |
| --- | --- | --- | --- |
| `radar_get_status` | 查看工作台存储统计与适配器状态 | 无 | 作品/评论/线索总数、适配器列表与业务配置 |
| `radar_search_works` | 按关键词采集作品入库 | `platform`, `keyword`, `limit`，可选 `publishDays`, `sortType`, `contentType`, `minComments` | 新增作品数与作品 ID 列表 |
| `radar_collect_comments` | 采集指定作品的评论 | `workIds[]`, `limitPerWork`，可选 `sinceDays`, `locations`, `includeWords`, `excludeWords` | 新增评论数与跳过重复数 |
| `radar_fetch_pending_comments` | 零 Key 挑客第 1 步：黑名单过滤后拉待筛评论与业务设定给外部智能体自判 | `workIds[]`（可选）, `limit`（5–120）, `sinceDays`（可选） | 业务介绍、过滤噪音数与精简待判评论列表 |
| `radar_save_scored_leads` | 零 Key 挑客第 2 步：按 `commentId` 回填并将外部智能体挑出的客户与草稿写入「待你确认」 | `leads[]`, `scannedCommentIds[]`, `provider`（可选） | 写入客户数与标记已阅评论数 |
| `radar_score_comments` | 触发后端 AI 分片筛选 | `workIds[]` 或 `allPending` | 扫描条数、新增高/中意向客户数 |
| `radar_list_leads` | 查询本地线索池 | `intentLevel`, `status`, `keyword`, `limit` | 结构化线索列表（含草稿与主页链接） |
| `radar_prepare_outreach` | 把挑好的客户和草稿送进工作台「待你确认」（`status = review`），不发送任何消息 | `leadIds[]`, `drafts{}`（可选） | 送达条数、跳过原因 |
| `radar_notify_leads` | 将指定线索推至群机器人或飞书表 | `leadIds[]`, `channel` | 推送成功/跳过统计 |

> 注意：MCP 工具**不暴露**无确认直接真发私信的接口，真发私信仅允许在本地界面经人工点击确认触发。
