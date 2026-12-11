# AI自动获客工作台 · 进度交接单

最后更新：2026-12-11

## 1. 当前进度

- **换机部署与主次调整（新）**：README 一键部署改成"让 AI 装好工作台并打开网页"，MCP 挪到「高级」；设置页 MCP 默认折叠。`启动获客雷达.bat` 先找系统 node，首次自动 npm install；小红书工具位置可在「平台接入 → 高级设置」填（`xhsMcpExe`）。收费方案（免 Key 版走自己的服务器）只讨论未开工。
- **评论池与客户跟进（新）**：评论池去掉搜索框，加平台、来源关键词（带评论数和客户数）、评论时间筛选；客户加「待你确认 / 已回复 / 已成交」状态，卡片上可直接改；同一客户同一种联系方式只能真发一次。MCP 新增 `radar_prepare_outreach`，AI 拟好的稿只进「待你确认」，不发送。
- **评论监控可选通道（新）**：每个监控任务自己选平台和通道（本地浏览器 / TikHub），贴作品链接自动认抖音或小红书，小红书链接里的 `xsec_token` 一起带上。
- **小红书被拦时用真浏览器登录（新）**：取码 45 秒没出码就判定被安全验证拦了，扫码弹窗先出提示框，点「打开浏览器」弹出 Chrome，人在里面过验证并直接扫码登录，成功后自动关浏览器并登记。
- **多账号轮流发（新）**：设置「平台接入」改成「发信账号」，抖音、小红书各可选登记 1–10 个号，「一键依次扫码」在一个弹窗里依次出码，每个号登录各存一份；「自动私信」页顶部加抖音 / 小红书账号看板。每个号每天私信、回复评论各 20 条，用满自动换下一个号。抖音能私信 + 回复评论，小红书只能回复评论（工具没有私信）。
- **主路线图 12 项已完成 11 项（阶段一 6/6 + 阶段二 4/4 + 阶段三 `T3.1` 全绿）**，并额外落地了**读写分离高速架构——`TikHubDouyinAdapter`（免登录 5 路并发搜作品与拉评论，0 封号风控）**，仅剩最后一项 `T3.2`（Tauri 桌面端打包与发布）。
- 当前内置 4 大标准适配器：`tikhub-douyin`（抖音高速免登录读侧主力）、`douyin-dy`（抖音本地小号触达与免费兜底）、`xhs-mcp`（小红书）、`csv-import`（通用 CSV）。
- 「账号与设置」弹窗按修改方案完成改版：模型下拉不再被遮挡（浮层挂到弹窗根节点、自动上下翻转、分组 + 搜索）；两个模型框合并为一个；「接入 Magpie」及各卡片的连接类按钮统一放到卡片右下角；基础业务与群机器人补了大白话说明。
- 原创仿写在免 Key 的 Magpie 网关下可正常走 API；AI 失败退回规则模板时会弹黄色警告写明原因，内容库标「模板稿」。
- 评论采集改为边采边显示：采集开始自动跳到评论池，顶部实时进度卡显示「已读 x/y 篇 · 正在读哪几篇」、新增条数和每篇作品状态（待采/读取中/已采 +n/失败），每读完一篇就把新评论插到表格顶部并标绿，结束给总结和「下一步：AI 挑客户」按钮。
- MCP 接入：设置页「外部 AI 接工具」加 4 个复制按钮（给 AI 的一段话、JSON、Codex、Claude Code 命令），路径按本机自动生成（`GET /api/mcp/config`）；`docs/MCP接入指南.md` 补了一键接入、确认接通、6 个工具说明和排查。

## 2. 最近改动与提交号

- `7d79b9e` 监控可选通道 + 小红书浏览器登录：`src/engine/monitor-scheduler.mjs`（平台×通道选适配器、链接解析小红书和 `modal_id`、短链接提示）、`src/routes/monitors.mjs`、`monitors.channel` 列；`lib/qr-login.mjs`（取码超时返回 `blocked`、`startXhsBrowserLogin` 存 cookies.json）、`src/engine/accounts.mjs`、`server.mjs` 新增 `/api/login/xhs-browser`；小红书本地适配器调用前自动拉起本机服务；`public/*` 监控表单加平台、通道下拉框，扫码弹窗加被拦提示框；`docs/SPEC.md` 5.2、5.3。实测：测试库下链接解析、通道选择、TikHub 没 Key 报错都正确；真实小红书工具第 2 号取码被拦，弹窗正确显示提示框，点确认弹出 Chrome 打开小红书首页，关掉浏览器后回到提示框；1440/960/420 三宽无横向溢出，控制台零报错。
- `d07089c` 多账号轮流发：新增 `src/engine/accounts.mjs`、表 `send_accounts`、`send_logs.action`；`lib/qr-login.mjs` 扫码按号分登录目录（抖音 `DY_STATE_DIR`、小红书 `COOKIES_PATH` + 端口 18160+N）；`lib/dy.mjs` 各命令可指定号并新增 `replyComment`；`src/engine/send-queue.mjs` 按号按动作算额度、自动换号、全满进等待列表、限流只停用当前号；`server.mjs` 新增 `/api/accounts*`，`/api/login/qr/:platform` 支持 `slot`；小红书本地适配器作品链接带 `xsec_token`；`public/*` 账号管理、依次扫码弹窗、看板、发送弹窗选「私信 / 回复评论」；`docs/SPEC.md` 5.2。实测：模拟发送下 3 号轮换、各动作额度、熔断换号、全满等待均正确；测试库副本下抖音第 3 号真实拉起独立 Chrome 并出二维码；回复评论演练用真实线索跑通；1440/960/420 三宽无横向溢出，控制台零报错。
- `ae9d6e0` 数据源合并成两个通道 + 接入 TikHub 小红书：作品页「数据源」、首页快捷开始、设置「默认搜索来源」只剩 `tikhub`（TikHub 抖音+小红书）和 `local`（本地浏览器插件 dy + xiaohongshu-mcp），每个平台各取「搜作品数」篇合并入库，一个平台失败不影响另一个；采评论按作品平台分给通道里对应的适配器。新增 `src/adapters/tikhub-xhs.mjs`（搜笔记 `app_v2/search_notes`、评论 `app_v2/get_note_comments`）、`src/adapters/channel.mjs`。筛选档位改为 不限/1/3/7/30/90 天（作品、评论都是），类型默认不限，评论至少默认 20。更新 `src/adapters/registry.mjs`、`src/routes/works-comments.mjs`、`src/engine/collect-filters.mjs`、`src/db/client.mjs`、`server.mjs`、`public/*`、`package.json`、`docs/SPEC.md` 5.0a。真实 TikHub 实测：「合肥驾校」近 7 天抖音 3 篇入库、小红书上游 400 时只记日志不报错；小红书搜索接口有一次返回 3 篇且字段（标题/作者/点赞/评论数/发布时间）正确；小红书评论翻页 3 页 25 条无重复；1024/844/403 三宽无横向溢出，控制台零报错。
- `aa62ff7` 筛选接到所有入口：筛选条件改存服务端设置 `collectFilters`（不再存浏览器本地），「一步快扫」、首页快捷开始、AI 助手（动作可带 `publishDays`/`locations` 等，先写进面板再跑）、MCP 两个采集工具（可选筛选参数，没传的项沿用默认）、评论监控都按它抓。本地浏览器通道没有归属地时归属地条件跳过。更新 `server.mjs`、`src/engine/collect-filters.mjs`、`src/engine/monitor-scheduler.mjs`、`src/mcp/server.mjs`、`src/routes/works-comments.mjs`、`src/db/client.mjs`、`public/*`、`docs/SPEC.md`。用模拟 TikHub + 数据库副本实测：网页接口、评论监控、MCP 搜作品均按默认筛选传参与过滤，测试库 45 条评论全部符合条件；AI 动作改筛选后服务端已保存；快扫请求带上筛选。
- `dcdb3aa` 搜作品 / 采评论可自定义筛选：作品页加「筛选条件」折叠面板，作品按发布时间（不限/1/7/30/90/180/365 天）、排序（综合/点赞/最新）、类型（视频/图文）、最少评论数筛；评论按评论时间、归属地、必须含/排除关键词筛，不符合的不入库。TikHub 通道把排序、类型、发布时间档位直接传给接口，其余本地精筛；评论开筛选后多翻页补够数（每篇最多扫约 500 条）。作品表加「发布时间」列；重复入库时补写发布时间。条件存浏览器本地，默认作品近 90 天、评论 ≥ 10。新增 `src/engine/collect-filters.mjs`，更新 `src/adapters/tikhub-douyin.mjs`、`src/routes/works-comments.mjs`、`src/db/client.mjs`、`public/*`、`docs/SPEC.md` 5.0。用模拟 TikHub + 数据库副本实测：10 篇留 3 篇、请求参数正确；评论入库 30 条全部符合条件；1440/960/375 三宽无横向溢出，控制台零报错。
- `db2117a`扫码改为点了才出：设置「平台接入」打开不再自动取二维码，每张卡片有「显示二维码」按钮；「换一张」改名「刷新」，抖音刷新会重开页面换新码，小红书码没过期时提示直接扫。之前二维码 404 是旧服务进程（02:32 启动）没重启，没有扫码接口。更新 `public/*`、`lib/qr-login.mjs`、`server.mjs`、`docs/SPEC.md`。

- `53e7998`（扫码登录）：设置「平台接入」顶部改为抖音、小红书两张二维码卡片，打开即出码，登录成功自动收起；抖音 Chrome 放屏幕外静默运行，小红书后台拉起 `D:\软件安装点\小红书MCP\xiaohongshu-mcp.exe`（v2.8.0）。新增 `lib/qr-login.mjs`，接口见 `docs/SPEC.md` 5.1。
- `f64a3d2`（搜作品默认来源可选 + TikHub 搜索解析修复）：设置「平台接入」加「搜作品默认走哪条」（自动 / TikHub / 本地浏览器 / 小红书，字段 `defaultSearchAdapter`，默认 `auto`）；作品页「平台」框、首页快捷开始、AI 助手搜作品都按它走，不再写死本地浏览器。`TikHubDouyinAdapter.searchWorks` 改读 `business_data[].data.aweme_info`，翻页读 `business_config.next_page` 并带 `search_id`/`backtrace`，之前真实返回 17 篇也会被当成 0 条。更新 `public/index.html`、`public/app.js`、`server.mjs`、`src/db/client.mjs`、`src/adapters/tikhub-douyin.mjs`。
- `749fd3d`（设置弹窗两处修复）：右侧内容区改为固定高度 + 独立滚动，下半截不再被裁掉（1024/700/375 三宽实测能滚到底）；「接入 Magpie」不再强行把「用哪个」改成「只用 API」，只填地址、清 Key，选了「只用关键词规则」才切 API。更新 `public/styles.css`、`public/app.js`。
- `b5ed106`（中等宽度布局修复）：窗口 ≤1280 时 AI 助手改为右侧浮层，默认收成右下角圆按钮，点外面或 Esc 收起；721–960 侧栏收窄到 212px。主内容区 960 宽从约 370px 变为 708px，1200 宽从 550px 变为 920px。更新 `public/styles.css`、`public/app.js`、`PROGRESS.md`。
- `9dbf487`（评论实时采集可视化 + MCP 接入说明）：更新 `src/routes/works-comments.mjs`（任务带 `works`/`stats` 逐篇进度）、`src/db/client.mjs`（`queryComments` 支持 `since`）、`server.mjs`（`/api/mcp/config`）、`public/*`、`docs/MCP接入指南.md`、`PROGRESS.md`。
- `b2807d7`：仿写回退规则模板时返回原因并醒目提示。
- `072d0b5`（设置弹窗改版 + 仿写免 Key）：更新 `public/index.html`、`public/app.js`、`public/styles.css`、`src/engine/viral.mjs`、`PROGRESS.md`。
- `ac52c20`：接入 `TikHubDouyinAdapter` + 5 路并发评论采集。
- `849c39b` / `abcf0ce` / `dc16210` / `d5b8c79`：完成 AI 折叠铺满修复、弹窗滚动锁与即时自动保存、8 项黄金导航与居中设置弹窗、方案 2 清修与 Magpie 实测。

## 3. 遗留卡点或风险

- 小红书浏览器登录没走完真实登录：我扫不了码，没验证写出的 `cookies.json` 小红书工具认不认。用户第一次用时要看一下登记后「查登录」是否显示登录有效。
- 小红书被拦的原因是推测：12 月 11 日凌晨连续开了 7 次二维码没扫，可能被判定可疑。
- 多账号真发没实测：没用真号扫码登记第 2 个号，也没真发私信 / 回复。`dy comment reply` 要求评论在页面上加载出来，排得很靠后的评论可能找不到。
- xiaohongshu-mcp 取码卡住的原因已查明：小红书给它的后台浏览器弹了「用已登录 App 扫码验证身份」页，工具认不出来在干等；已改为弹真浏览器人工处理。
- 小红书回复要 `xsec_token`：TikHub 和本地适配器新搜的作品都会存，旧作品没存，需要重新搜一次。
- 真实库设置里 `dailyLimit`、`delayMin`、`delayMax` 都是 0（疑似同一次整表保存清空），代码兜底按 20 条、30–90 秒执行，建议去设置里重新填。
- 测试时 Chrome 在 `C:\Program Files\Google\Chrome\Application\temp` 误建了一个测试资料目录（相对路径 bug，已修），删除被权限拦截，需要手动删。
- `docs/方案-私信账号登记与看板-20261211-1310.md` 是早期文字方案，未提交，等用户决定删不删。
- TikHub 小红书搜索接口（`app_v2/search_notes`）2026-12-11 上游时好时坏，连续多次 HTTP 400（官方提示不扣费，连官方示例关键词也失败），已加自动重试 3 次；用正常中文关键词还没成功搜到过一次，需要过后再实测。小红书评论接口正常。
- TikHub 小红书评论不带归属地，这条通道跳过归属地筛选。
- 测试时写进库里 6 篇关键词乱码的作品（关键词显示为乱码，其中 3 篇小红书笔记跟驾校无关），没删，等用户决定。
- MCP `radar_collect_comments` 对小红书作品会找成 `xhs` 适配器（不存在），属原有问题，未改。
- 本轮已在浏览器实测（2026-12-11）：1440 / 960 / 420 三档宽度设置弹窗无横向溢出；窗口压到 420–480 高时模型下拉自动向上弹且完整显示，搜 `glm` 筛出 5/5；Esc 只关下拉；刷新后「已接入 ✓」和所选模型都保留；仿写 provider 显示 `api`；控制台零报错。
- 设置数据还没从服务端拉回就打开弹窗，字段会短暂显示为空（原有时序，不会把空值存回去）。
- 「行业关键词」当前为「合肥贷款」，与业务情况（合肥驾校）不一致；该字段会优先于采集关键词拼进挑客提示词，是否修改由用户决定。
- 评论实时采集用本地模拟 TikHub + 数据库副本实测通过（12 篇、3 路并发、新增 330 条、1 篇故意失败），尚未用真实 TikHub Key 或抖音登录实单跑。
- 小红书 `xiaohongshu-mcp` 本机未安装；抖音 `dy` 已装未登录（实测任何关键词都返回 0 条）。
- TikHub Key 与 AI apiKey 在 2026-12-11 02:49:17 被一次保存同时清空（之前 Key 长度 60，真实接口搜「合肥贷款」能返回 17 篇）。疑似设置弹窗在字段为空时整表保存，原因未查，需重新填 Key。
- 960 宽时作品页有约 16px 横向溢出（`#worksTable` 撑出），改动前的版本同样存在，未修。
- TikHub 搜索解析改动只用模拟返回验证（5 篇、翻页参数正确），填回 Key 后需真实搜一次。
- 真实 TikHub 下 `publish_time`、`sort_type` 的实际效果还没实单验证。「一步快扫」后端只走本地浏览器 `dy`（不看「默认走哪条」设置），`dy` 未登录，快扫里的筛选只验证了请求参数，没实跑；MCP 采评论固定走 `douyin-dy`，同样没实跑。
- 仅剩 `T3.2`（Tauri 桌面端打包与跨平台构建脚本）待开发。

## 4. 下次开工第一步

1. 新设备：装 Node 22.19+ 和 Chrome，克隆仓库，双击 `启动获客雷达.bat`；要带旧数据就把 `data/radar.sqlite` 拷过去。
1. 在「设置 → 平台接入」登记一个小红书号，被拦时点「打开浏览器」走完验证和登录，再点「查登录」确认有效。
1. 用真实小号在「设置 → 平台接入」登记第 2 个抖音号，演练模式关掉后给一位客户真发一条私信、一条回复，确认看板计数和换号。
1. 重新填 TikHub Key，用「合肥贷款」点「仅搜作品」确认能入库；再，在作品库勾选几篇点「采集已选评论」，确认评论池边采边进、标绿正常。
2. 领取 `PLAN.md` 最后一项 **`T3.2`（Tauri 桌面端打包与发布）**。
