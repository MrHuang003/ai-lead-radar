# AI自动获客工作台 · 进度交接单

最后更新：2026-12-17

## 1. 当前进度

- 主路线图 12 项完成 11 项，只剩 `T3.2`（Tauri 桌面端打包，出 Windows / Mac 安装包）。
- 数据源两个通道：`tikhub`（TikHub 抖音 + 小红书，免登录，按次扣费）和 `local`（本地浏览器：抖音 `dy`、小红书 `xiaohongshu-mcp`）。
- 多账号轮流发：抖音、小红书各可登记 1–10 个号，「一键依次扫码」依次出码，每个号登录各存一份。每个号每天私信、回复评论各 20 条，用满自动换下一个号。抖音支持「关注 → 自动主页点私信 → 发私信；对方不接私信时自动兜底评论区回复」（已用真号实测跑通）；小红书支持「网页自动关注对方 + 评论区精准回复」（网页版个人号无主动私信入口）。「自动私信」页有按号的额度看板。
- 小红书被安全验证拦时：扫码弹窗先提示，确认后弹出 Chrome，人工过验证并直接扫码登录，成功后自动存登录、关浏览器。
- 顶栏登录状态每 30 秒刷新，切回页面马上刷新；抖音按后台浏览器的登录 cookie 判断，卡在验证码页时显示「抖音已登录 · 要验证」，点一下打开窗口拖滑块。
- 评论池：按平台、来源关键词（带评论数和客户数）、评论时间（1/3/7/30/90 天）、属地、AI 状态筛选；不提供手动搜索，找客户交给「AI 分片挑客户」。
- 客户库：状态有待联系、待你确认、已联系、已回复、已成交、不联系，卡片上可直接改；支持评论/私信双通道对齐发送、同客追发与顶部实心胶囊计数（单通道显当天 `HH:mm`/跨日 `MM-DD`，双触达自动切紧凑双胶囊防挤爆，悬停看完整时间）、安全取消、原地覆盖零撑高发送进度条、苹果三态语义进度色（暖琥珀等待 / 活氧蓝执行 / 翠绿完成 / 警戒红熔断）与按需露头的顶部极简定位条。
- 评论监控：每个任务自己选平台和通道（默认本地，不花钱），贴作品链接自动认抖音或小红书。
- 发送规则三个框有说明和建议值，填错拦住不保存，下方实时显示实际执行的条数和间隔，设置页按三列紧凑数字卡一屏排完。
- 免密钥 AI 现已支持 7 大主流入口（含本机 Antigravity 反重力 CLI `agy -p`，支持选模型与思考强度），与 API/MCP 三页共享统一的一行折叠式操作指南。
- MCP 降为高级功能（设置页默认折叠，README 放在「高级」小节），7 个工具；`radar_prepare_outreach` 只把稿送进「待你确认」，不发送。从 GitHub 新克隆一份实测能调通。
- 换机部署：README 顶部「复制给 AI 一键部署」会装好工作台并打开网页；`启动获客雷达.bat` 自动找系统 node，首次自动 `npm install`；小红书工具位置可在「平台接入 → 高级设置」填。
- 作品采集页：数据源、搜作品数、每篇评论并进「筛选条件」；筛选条件是搜索框下一整条浅蓝条，平时显示当前条件小标签，点开分「采集范围 / 搜作品时 / 采评论时」三栏，下拉换成分段按钮；「最近的采集批次」从页面底部挪进表格工具栏的「最近批次」下拉菜单。
- 整站界面采用苹果极简风重设计：悬浮毛玻璃侧栏（柔雾浅主色选中态＋弹簧滑块，可收成 64px 图标栏，窄屏变抽屉）、悬浮胶囊顶栏、iMessage 式 AI 对话栏（宽屏可拖宽，收起成右下角圆钮）、Ctrl+K 全局搜索、磨砂提示；全站 7 个主视图（首页 / 作品采集 / 评论池 / 客户池 / 自动私信 / 评论监控 / 爆款拆解）已统一 `22px` 紧凑页头与 `52px` 圆角统计白卡尺子（首页保留 4 张大数据总览白卡），作品采集/评论池/客户池白卡均支持点击联动筛选与滑块对齐。外壳交互在 `public/ui-shell.js`，样式在 `styles.css` 末尾「整站重设计层」。
- AI 助手（后台直连 OpenAI 兼容流式接口）：一句话就能让它操作工作台，例如「搜本地家装设计最近一周的视频并挑客户」。它会自己填关键词和筛选，说「搜/采 N 篇」只搜作品就停下，问要不要接着采评论；明确说一条龙才连跑，且开跑前先弹确认。回复逐字流式输出，支持停止、打断插话、附件上传、历史会话与快捷指令。对话里有任务卡同步进度，跑完给拍板按钮。私信、关注、评论仍只带去客户库人工确认。
- 过程面板：作品采集页（挑客户时在评论池页）搜索框下面一块面板，三步共用。每翻一页，作品、评论就从底部一条条往上贴；挑客户时被选中的评论亮蓝框并弹出意向分。面板上有平台跑道、逐篇进度、分片格，能停止，跑完可收成一行。
- 收费方向已定、未开工：开源部分全免费（含接自己的 API 和 MCP），收费只做必须走自己服务器的「免 Key 版 AI」。
- 开源推广与首发物料：仓库已正式公开开源，完成 `Dockerfile` / `glama.json` 打包与中英文 README 社媒矩阵；首期 63.0s 16:9 横屏口播实操成片（全片真软件柔焦铺底＋音画 0ms 校准）及 16:9 / 3:4 双版定稿封面均已验收归档，可随时发布。

## 2. 最近改动与提交号

- 2026-12-17（本轮）：将评论池「重新筛选」入口升级为苹果风自适应主按钮＋macOS 居中毛玻璃弹层（`public/index.html`、`public/styles.css`、`public/app.js`、`docs/SPEC.md`）：① 取消旧版分裂小箭头与三段式说明书下拉菜单，有待筛选评论时明摆淡雾次按钮 `↻ 重新筛选`＋主按钮 `AI 挑客户 · N`，待筛选为 0 且存在已筛评论时自动合体为唯一主色 `↻ 重新筛选 · N`；② 点重筛弹出居中毛玻璃 Sheet（`#rescoreModal`），仅在加了筛选条件且命中数小于全库时展示苹果滑块分段器（当前筛选条件 / 全库已筛），无筛选时自动合并为单行摘要消除重复计数，砍掉「仅重置暂不跑」技术中间项，保留底部勾选浮条局部多选重筛；③ 已删除临时预览页，经 `npm run check`（124 文件）、`npm test`（15/15）与真实工作台 1440/960/430 × 浅色/暗夜/大字号三宽浏览器实测及核图通过。
- `505c606` 2026-12-17：上线评论池「重新筛选」功能并优化 AI 预过滤与报错提示：① 后端新增 `resetCommentsToPending()`（`src/db/client.mjs`）与 `POST /api/comments/reset-status`（`src/routes/works-comments.mjs`），支持按勾选 ID、当前筛选条件或全库已筛非客户重置回 `pending`（严格保护已成客户评论），`GET /api/comments` 新增 `filteredNotLead` 实时计数，`POST /api/pipeline/score` 与 `runChunkedScoringPipeline` 支持 `commentIds[]` 定向重筛；② 前端评论池勾选条 `#commentSelBar` 新增「重新筛选」按钮；③ 同步清理 `lib/ai.mjs` 提示词残留驾校示例词为通用行业表述、`src/engine/ai-pipeline.mjs` 补齐抖音 `[赞][捂脸]` 中文方括号纯表情零成本预过滤、`public/ai-run.js` 全部分片失败时给出醒目红色报错。
- 2026-12-17（上轮交接）：未改项目源码结构与接口；完成首期开源宣发 16:9 横屏口播实操终稿（63.0s，0s 真人实景开场、24s 单卡特写、29s 饱满私信队列、全片黑场升级合规录屏柔焦铺底＋半透磨砂卡片、人像去两侧直切白边、片尾定格与 10ms 波形级 0ms 音画同步校准）及配套 16:9 横版 / 3:4 竖版定稿封面归档，并补齐此前遗漏入账的 `4743c62`、`4ecea45`、`5a20bd4` 提交号。
- `4743c62` 2026-12-16：新增 `Dockerfile`、`.dockerignore`、`glama.json` 并在中英文 README 补上 Glama MCP 徽章，用于 `awesome-mcp-servers` 与 Glama 收录。
- `4ecea45` 2026-12-16：中英文 README 补齐作者社媒矩阵（抖音 / 小红书 / B站 / X / 视频号二维码 `docs/assets/wechat-channels-qr.jpg`）。
- `5a20bd4` 2026-12-16：修复小红书本地浏览器通道（`XhsMcpAdapter`）因多传非法字段被 `xiaohongshu-mcp` 严格模式秒拒的真 Bug 并完成小红书真号闭环实测：① `src/adapters/xhs-mcp.mjs` 移除 `search_feeds` 多余的 `limit` 与 `get_feed_detail` 多余的 `note_id`（严格对齐 `additionalProperties: false`），`callMcpTool()` 补 `isError` 报错透传、将超时放宽至 60s 并在结果中直接返回 `xsecToken`；② 经真号扫码（自动存 `cookies.json` 关窗）后实测搜「合肥全屋定制」12.2 秒返 5 篇高评笔记、23.5 秒实采 10 条带 IP 属地真评；③ 至此不走 TikHub 的抖音＋小红书双平台本地浏览器自动化均已端到端实测打通。
- `a793185` 2026-12-16：本地浏览器通道补齐微软 Edge 自动兜底、修复抖音冷启动未自动拉起浏览器并清理源码个人盘符路径：① `lib/qr-login.mjs` `findChrome()` 新增优先 Chrome、缺失时自动兜底 Microsoft Edge（Windows/macOS/Linux），同步更新 `WIN_TASKBAR_PS` 同时兼容隐藏 `msedge.exe` 任务栏图标及 `lib/qr-login.mjs`、`lib/dy.mjs` 友好报错提示，并将 `XHS_DEFAULT_EXE` 改为跨平台标准目录 `~/.local/bin/xiaohongshu-mcp(.exe)`；② `src/adapters/douyin-dy.mjs` 在 `searchWorks()` 与 `fetchComments()` 开头补齐 `ensureHiddenDyBrowser(DY_HOME, { requireDy: true })`，根治冷启动或重启后直接搜作品/采评论报 `browser_not_running`；③ `tests/core.test.mjs` 补齐 `findChrome()` 与 `xhsExePath()` 断言，同步更新中英文 README；经 `npm run check`（124 文件）、`npm test`（14/14）、抖音冷启动真机搜作品＋采 5 条评论与小红书 MCP 后台静默拉起核验通过。
- `e57bd95` 2026-12-16：`ai-lead-radar` 正式切为 GitHub 公开开源仓库，补传 `Social preview` 苹果蓝双语转发封面图，并在公开状态下上传中英文 `< 10 MB` 1080p 高清定稿 MP4，将 `README.md` 与 `README.en.md` 首屏从占位 `demo.gif` 升级为原生高清视频播放器。
- `af660fc` 2026-12-16：修复 Ubuntu GitHub Actions CI 红叉并完成推送与私有门面收口：① `lib/qr-login.mjs` `isValidXhsExePath()` 先把反斜杠统一转 `/` 再用 `path.posix.basename()` 提取文件名，彻底解决 Linux 下无法识别 Windows 路径导致单测失败的问题，并在 `tests/core.test.mjs` 补齐 POSIX 路径正反断言；② 已补开本机 GitHub 令牌（已改名为「项目总部」）`workflow` 权限、将全部提交推送至 `origin/main`，并在 GitHub 仓库网页私有状态下配好 `Discussions`、`Issues`、`About` 双语简介与 20 个 `Topics`。
- `9ba7e4f` 2026-12-16：完成 GitHub 推广页第 4、5 块收官：① 更新 `docs/MCP接入指南.md`、`docs/MCP-GUIDE.en.md`、`README.md`、`README.en.md`，修正旧设置路径为「账号与设置 → MCP 接入」，补齐 WorkBuddy（连接器信任）与 Antigravity（刷新重载 MCP）激活提示，清除指南里最后一处旧示例词；② 产出完整上线与 48h 站内引爆包（`github-launch-kit.md`：PAT 解锁推送步骤、HD MP4 拖入 README 替换指南、About/20 Topics/Social Preview、Discussions 群活码与投票置顶模板、`v1.0.0` Release 文案、HelloGitHub/阮一峰周刊/awesome-mcp-servers 投稿文案）。
- `c9c97ab` 2026-12-16：完成 GitHub 宣传页第 2 块定稿收尾与第 3 块「操作过程秀」升级：① 基于桌面同款苹果风 4 步动态扫满进度条＋3.6s 动效片头＋5.0s 四卡便当格片尾＋OpenScreen 2K 30 帧点击追焦，输出中英文高清演示视频至桌面（中文 2K 母版 `28.04 MB`、中文 1080p 直显版 `9.84 MB`、英文 1080p 直显版 `9.68 MB`），并刷新仓库 `docs/assets/demo.gif`（`2.32 MB`）；② 基于隔离演示库（全线脱敏）补拍 5 张苹果云蓝静态高清操作图（`ui-works.png`、`ui-comments.png`、`ui-leads.png`、`ui-ai-zero-key.png`、`ui-ai-mcp.png`），同步升级 `README.md` / `README.en.md` 为 2×2 四步操作画廊与 9 客户端 MCP 实拍专区；经逐张读图目检（零漏码、零报错、零溢出）与 `npm run check`、`npm test` 全过。
- `e89cf98` 2026-12-16：修复 Windows 下抖音小号实发评论/私信卡死与漏建会话的 3 处真根因，并落地苹果蓝纯音乐全流程实测版 `docs/assets/demo.gif`（含实采 10 篇 `合肥全屋定制` 视频、169 条真实评论、AI 滚屏挑 28 客、真小号实发评论回复＋私信与抖音原页打码铁证）：① `lib/qr-login.mjs` 将屏外隐藏坐标由 Windows 最小化保留值 `-32000` 改为 `-2400, 0` 防 Chrome 渲染冻结导致点击/输入失效，并在 `ensureHiddenDyBrowser()` 已运行且端口同步时走快路径直接返回；② `lib/dy.mjs` 在 `openWork()`/`openProfileDm()` 前补 `Page.bringToFront`，在 `replyComment()` 前先关闭残留私信浮窗，将 `openProfileDm()` 未见编辑器时的等待延至 2.5s 匹配抖音新版消息列表同步节奏；经 `npm run check`（124 文件）、`npm test`（14/14）与抖音小号真发评论回复＋真发私信端到端核验通过。
- `cdd525f` 2026-12-15：全站分段主色统一、纯正苹果 SF Symbols 矢量对勾、MCP 状态按钮区分与静态资源防缓存治本：① `public/styles.css` 将全站 5 处分段控件（平台接入/采集筛选 `.seg`、挑客户打分 `.sm-seg`、思考强度 `.reason-seg`、出错兜底 `.ai-fallback-row .seg`、界面外观 `.glass-seg`）统一为主题主色实心胶囊＋白字；② `public/app.js` 给 `.seg[data-for]` 补 `ResizeObserver`＋切页 `rAF` 对位彻底消除刚进「平台接入」滑块空白，「免密钥 AI」已启用与「MCP 接入」已接入全部改用 `LEAD_CHECK_SVG`（Apple SF Symbols 镂空圆环矢量对勾）＋主色实心按钮＋主色框，清零丑文本 `✓`；③ `server.mjs` 对 `.html/.js/.css` 统一下发 `Cache-Control: no-store` 并在 `/` 自动注入 `?v=<mtime>` 指纹，普通 `F5` 即生效；④ `src/engine/agent-connect.mjs` 修正 WorkBuddy 冷启探测超时写入 5 分钟失败缓存问题并放宽超时至 11s；经 `npm run check`（124 文件）、`npm test`（14/14）、响应头校验与 5 页签 1440/960/430 截图核验全过，同步更新 `docs/SPEC.md` 与项目管理员 1:1 复刻规范。
- `2295b06` 2026-12-15：修复「免密钥 AI」点 Magpie「切到这家」无反应（`applyMagpie()` 改为强制切 `aiMode: "api"` 并四处实时同步落盘，切走前自动记忆原通道打分模型），并反转「已启用（实心主色唯一高亮）」vs「切到这家 / 扫码登录（浅色次级按钮）」视觉主次。
- `ffd9e2d` / `237264b` / `29dfca6` 2026-12-15：上线腾讯 WorkBuddy 零黑框 ACP 微信扫码、实时拉取账号全部 17 个国产模型（含限时免费 `hy4flash-free`）、`?force=1` 强刷绕过缓存、隔离用户个人全局 Stop 钩子（`--setting-sources local --tools "" --strict-mcp-config --no-session-persistence`）与全通道 2–3 模型并行打分联动；经 `hy4flash-free` 真机分片挑客实跑（23.8s，0 失败）与 1440/960/430 验收全过。
- `7f7daaf` 2026-12-15：根治 WorkBuddy/Qwen/Kimi 假登录误判、装包假死与打分渠道混淆：① `src/engine/agent-connect.mjs` 与 `server.mjs` 移除易误判的 `.workbuddy/user-*` 与空目录正则检测，新增 `verifyAccountLogin` 真机探活（`/api/agents/login/status?verify=1`）＋后台节流自动恢复、装包 2 秒跳秒计时、交互登录窗引导 `/login`（千问 `/auth`），并同步 WorkBuddy 官方最新模型清单；② `lib/ai.mjs` 在 `runProcess()` 识别退出码为 0 但 stderr 报 `Authentication required` 的未登录态，统一翻成中文提示并自动兼容过滤旧版下线模型名；③ `public/app.js` 与 `public/index.html` 在本机检测到 Magpie 兼容网关时直接在「免密钥 AI」主卡区展示，在「API 与打分」页明确标注当前正走哪个免密钥 AI 挑客，避免误以为切通道没生效；经 `npm run check`（124 文件）、`npm test`（14/14）与 1440/960/430 三宽视觉验收全过。
- `9f2eb36` 2026-12-15：清零开源公开前 6 处体检瑕疵：① 脱敏清理 `PROGRESS.md`、`AGENTS.md` 中的真实测试昵称与内部系统词；② 清空 `src/db/client.mjs` 默认写死的个人行业词（改为 `""`），全仓示例占位与单测样本统一换为中性「杭州全屋定制」；③ 新增 `scripts/launch.mjs` 入口与 `启动获客雷达.bat` Node.js `>= 22.19` 版本拦截，并新增 macOS/Linux 一键启动脚本 `start.sh`；④ 基于隔离临时演示库重拍最新版无鼠标 `ui-comments.png`、`ui-leads.png`、5 幕演练一致 `demo.gif` 及更新「7 大免 Key 模型」的 `social-preview.png`，逐张视觉核图验收通过。
- `f1678ac` 2026-12-15：补齐开源公开前全套 GitHub 工程与转化门面（仓库仍保持私有，备齐后再择日公开）：① 新增 `.github/workflows/ci.yml`（Ubuntu/Windows 双端 Node 22 自动跑 `npm run check`＋`npm test`）、`.github/ISSUE_TEMPLATE/`（Bug/功能建议表单与 Discussions 引导）、`.github/PULL_REQUEST_TEMPLATE.md`、`CONTRIBUTING.md`、`SECURITY.md`、`CHANGELOG.md`；② 升级中英文 `README.md` / `README.en.md`（同步 7 大免密钥主卡与双通道触达，新增 CI/Stars/PRs 徽章、对比传统脚本/云端 SaaS 表格、Discussions 投票＋微信交流群入口与 Star History 趋势图）；③ 跑通 `npm run check`（123 文件）、`npm test`（14/14）、PyYAML 校验（4/4）及全库＋全历史隐私密钥扫描（当前工作树 0 命中，全历史 0 密钥/Cookie 泄露）。
- `03ca991` 2026-12-15：上线「苹果三态语义进度色＋按需顶部极简状态条」：① 在 `public/styles.css` 定义浅色/暗夜双套三态语义变量（暖琥珀等待 `#D97706→#F59E0B`、苹果活氧蓝执行 `#007AFF→#06B6D4`、苹果翠绿完成 `#16A34A→#22C55E`、警戒红熔断 `#DC2626`），与 18 套皮肤解耦；② `public/app.js` 为 `.send-prog-box`、卡片边框、底部按钮同步切换 `st-wait`/`st-run`/`st-done`，顶部 `#queueBanner` 去除重复大长进度条，改为单发视野内自动隐藏、连发/离屏/熔断按需露头并带「回到这张卡」一键定位＋滚动监听；已删除临时预览页并同步 `docs/SPEC.md`。
- `20243ba` 2026-12-15：根治客户池发送中把同排邻居卡撑出底部大空白洞与右上角分数掉行：① `.lead-list.lead-list-compact` 新增 `align-items: start`，且将发送中 `.send-prog-box` 改为在 `.lead-work-area` 内原地绝对定位覆盖话术框（隐藏底层话术框保持原位占位），发送全程卡片总高 `208px` 零变化、旁边两张邻居卡零白洞零跳动；② `.lead-c-head` 拆分为左流 `.lead-c-main`＋右上角锁定 `.lead-c-score`，分数永不掉行；③ `fmtShortTime()` 跨日改简洁 `MM-DD`（当天 `HH:mm`，完整月日时分保留在悬停 `title`），7 字昵称＋跨日胶囊＋分数在 3 列卡稳稳一行排完；同步更新 `docs/SPEC.md`。
- `22cb0e7` 2026-12-15：客户池双触达胶囊采用方案 A 自动紧凑防挤爆：`public/app.js` `buildLeadBadgesHtml()` 单通道（仅私信或仅回评）继续展示跨日时间（当天 `HH:mm`、跨日 `MM-DD HH:mm`），同时有私信＋回评时自动切紧凑双胶囊（`已私信`＋`已回评`，追发带 `×N`），完整月日时分保留在悬停 `title`；`public/styles.css` `.lead-c-head` 补齐 `flex-wrap: wrap` 与昵称 `min-width: 3.5em` 兜底不挤爆不溢出，已同步 `docs/SPEC.md`。
- `8e3728f` 2026-12-15：设置页 4 项精修、反重力 CLI 接入与客户池跨日时间显示：① 客户池已发送胶囊升级 `fmtShortTime()`，当天显示 `HH:mm`，跨日同年自动显示 `MM-DD HH:mm`（如 `12-14 23:51`），跨年显示 `YYYY-MM-DD`，悬停展示完整日期时间；② 接入本机 Antigravity 反重力 CLI（`agy -p --output-format text --disable-slash-commands`，透传 `--model` 与 `--effort` 思考强度），`detectLocalBrains` 升至 7 主卡，`lib/ai.mjs`、`server.mjs`、`public/app.js`、`public/ai-run.js` 全链路支持 `aiMode: "antigravity"`；③ 设置页「发送红线 → 发送规则」改为三列并排紧凑数字卡，大幅节省高度；④ 「平台接入」精简抖音/小红书账号区副标题并锁头部同行不换行，两平台头尾 100% 对齐；⑤ 「API 与打分」「MCP 接入」的 3 步说明统一收成一行折叠条（`.ai-step-fold`），与「免密钥 AI」三页齐平；同步更新 `AGENTS.md` 与 `docs/SPEC.md`。
- `f953f9c` 2026-12-15：全站 7 页统一紧凑页头与统计白卡尺度（收口全站标题与留白割裂）：① 全站 `.view > .page-head` 统一 `H1` `22px`＋一行 `12px` 副标题＋`.section-head` `15px` 紧凑间距；② 除首页保留 4 张大数据总览白卡外，作品采集、评论池、客户池、自动私信、评论监控、爆款拆解 6 页右侧全部统一为客户池同款 `52px` 高紧凑圆角统计白卡（页头总高全齐平 `64px`）；③ `src/routes/works-comments.mjs` `GET /api/works` 新增全库 `summary: { total, pending, synced }`，作品采集与评论池统计白卡接通点击筛选与滑块同步（`DELTA=0`），自动私信演练说明收成一行浅主色胶囊条，评论监控删去重复两行介绍，并修复 `<= 720px` 窄屏 `flex-basis` 撑高空隙；已删临时预览页并同步 `docs/SPEC.md`。
- `706d23d` 2026-12-15：修复客户库第 1 页崩溃与进度条闪动，补齐发送安全取消、紧凑原版白卡、追发计数与苹果 SF Symbols 矢量对勾：① 修复 `public/app.js` `parseLeadError()` 调用 `window.humanizeError` 传参错位导致的 `clean.replace is not a function`（同时将 `draft_conflict`/`Filled text differs from requested text` 翻成大白话中文）；② `patchLeadLiveDom()` 改为就地更新节点，彻底消除发送中每秒闪动；③ `src/engine/send-queue.mjs` 与 `server.mjs` 新增安全取消状态机（`POST /api/queue/:id/cancel`，等待期瞬间中断、执行期步骤边界与按下发送键前安全停下，绝不发出/不扣额度/不写错）并开放同客追发；④ `src/db/client.mjs` 新增 `dmCount`/`replyCount`、`getLeadCounts().dmSent/replySent` 与 `dm_sent/reply_sent/both_sent` 筛选；⑤ 客户池顶部保留原版圆角统计白卡但压缩上下空隙至 ~52px 并可点击筛选，底部按钮发完永远恢复「回评论 / 发私信」，顶部胶囊升级苹果 SF Symbols 矢量对勾并自动标 `×2 / ×3`；已清理临时预览页。
- `7ab42e8` 2026-12-14：在「账号与设置 → 平台接入 → TikHub API Key」旁与中英文 README 新增 TikHub 推荐注册链接（`https://user.tikhub.io/register?ref=raAd4ufg`，推荐码 `raAd4ufg`），经 `npm run check`（123 文件）、`npm test`（12/12）与 Playwright 1440/960/430 × 浅色/深色/特大字号 4 场景实测并肉眼核图通过。
- `d202881` 2026-12-14：升级客户库为紧凑双通道与实时发送可视化：① 数据层与 AI：`leads` 表新增 `reply_draft` 独立存评论区答疑话术，`listLeads`/`getLead` 实时聚合 `send_logs` 返回 `dmSentAt`/`replySentAt`/`lastErrorAction`，`PATCH /api/leads/:id` 支持保存 `replyDraft` 与清空 `sendStatus`，AI 挑客提示词同步生成私信＋评论双话术；② 发送引擎优化：`SendQueueEngine` 对已关注客户自动跳过重跑主页关注、主页 `selector_changed` 偶发慢加载自动重试 1 次、分动作取对应话术，并实时暴露 `progress`/`stepIndex`/`waitEndsAt` 供前端展示进度条与每秒倒计时；③ 客户库界面：默认紧凑三列卡（可一键切换极密列表条，记忆偏好），话术页签与底部发送按钮严格左对左、右对右对齐（左「评论话术」配左「回评论」，右「私信话术」配右「发私信」，双向高亮联动；小红书仅显评论通道），点发送在卡片内原地展开 4 步进度条与呼吸微光、发完顶部弹出实心主色白字 `✓ 已私信 / ✓ 已回评` 胶囊，取消旧版已联系卡片发灰；报错条翻成大白话中文并自带「重试私信/重试回评」与「× 清除」；顶部队列横幅升级实时进度播报；已清理临时预览页。
- `46dc58f` 2026-12-14：修复抖音给陌生新客户发私信的两处连环 Bug（源自 `eb53bbc`）：① `lib/dy.mjs` `openProfileDm()` 点完主页「私信」按钮后兼容多弹窗/可见输入框检测，且无隐私拦截提示但容器尺寸暂时为 0 时不再直接误判抛 `DM_NOT_ALLOWED`，改为返回 `{ ok: true, unconfirmed: true }` 由 `src/engine/send-queue.mjs` 用 `listChats()` 实查（含 1.5s 同步延迟复查一次）确认是否已建出会话；② `lib/dy.mjs` `openWork()` 升级支持多账号 `home`、优先命中 `config.target_id`、等待视频页加载及验证码检测，并在 `replyComment()` 拉评论前先调用 `openWork()`，根治兜底/主动回评报 `Current work identity is missing, ambiguous or different`，同步补充中文错误翻译与单元测试（`npm run check` 123 文件、`npm test` 12/12 与真机 `openWork`+`listComments` 只读实测通过）。
- `e67ddf1` 2026-12-14：完成设置四页布局重排、两处体验 Bug 修复与反重力风格思考强度二级菜单：①「免密钥 AI」标题与「刷新状态」改为单行左右对齐，三步说明收成一行可点展开条，打开即一屏直见 6 张扫码大模型卡；② 修复「挑客户打分」下拉空白（修 `renderLocalGatewayUi()` 空态逻辑，并补开窗空态自动拉模型）；③「MCP 接入」改为 9 客户端一键写配置置顶、万能一键接法移到底部兜底；④「界面外观」将 18 套浅/暗主题置顶，毛玻璃强弱、焦点胶囊微动效与字体大小归为底部一组；⑤ 全栈新增思考强度 `reasoningEffort`（`auto/none/low/medium/high`，`lib/ai.mjs` 与 `chat-stream.mjs` 透传 `reasoning_effort` 并在旧模型报错时自动去参重试），右侧 AI 助手模型菜单做成反重力风格二级菜单（宽屏左侧悬浮弹出、窄屏菜单内二级切换）并与设置「API 与打分」双向同步；⑥ 修复历史对话偶发卡「读取中…」（加 5 秒超时＋重试按钮＋已加载缓存秒开）；已清理临时预览页，经 `npm run check`（123 文件）、`npm test`（11/11）与 Playwright 全矩阵实测通过，同步更新 `docs/SPEC.md`。
- `8ba1e3b` 2026-12-14：修复主侧栏上下切页时滑块无滑动动画的问题（根因：`public/ui-shell.js` 监听 `.main` 尺寸变化在切页改变页面高度/滚动条的同一帧强行对 `#nav > .thumb` 覆写 `transition: none`，且 `public/app.js` `moveThumb()` 瞬移后未恢复 `transition`、`public/styles.css` 失焦规则覆写 `transition`）；已将 `.main` 与 `#nav` 的 `ResizeObserver` 分拆并仅在各自宽度真变时重算、`moveThumb()` 瞬移后强制回流恢复 `transition`、失焦仅改 `filter`，经 `npm run check`（123 文件）、`npm test`（10/10）与内置浏览器实测全链路切页零 `transition: none` 注入、0 报错通过。
- `ace3405` 2026-12-14：主界面左侧栏选中态升级为「柔雾浅主色」（`public/styles.css`：浅色 13% `--accent` 混 `--card` 底＋26% 细描边＋主色文字/图标/数字徽标，深色 20% `--accent` 混 `--inner` 底＋58%–68% 提亮，底部「账号与设置」选中态同步；设置弹窗保留实心主色＋白字），兼容 18 套主题与 7 档焦点胶囊微动效；已清理临时预览页，经 `npm run check`（123 文件）、`npm test`（10/10）与 1440/960/430 三宽＋深浅色＋收展侧栏/设置弹窗回归实测零报错零溢出通过。
- `9d6c7c0` 2026-12-14：① 开源前与易用性改造（左侧栏「账号与设置」沉底、设置弹窗 macOS 左侧分组导航、AI 拆分为「免密钥 AI / API 与打分 / MCP 接入」三免折叠专页、修复「基础业务」6 栏回填竞态、脱敏与双语 README/MCP 指南/封面及动图）；② 后台高可用与全站中文报错兜底（新增 `src/engine/error-text.mjs` 并在 `server.mjs` `/api` 响应与 SSE 出口、`public/app.js` `api()`/`toast()`、`public/ai-run.js` 流式对话及 `src/adapters/base.mjs`、`lib/qr-login.mjs` 统一翻译 `Failed to fetch`/`ECONNREFUSED` 等底层英文错误；`server.mjs` 补齐 `uncaughtException`/`unhandledRejection` 防崩保活、`httpServer` 监听报错与 `data/server.log` 自动轮转日志；`启动获客雷达.bat` 升级为 WMI 无黑框独立后台常驻启动；本机已注册登录自启任务「AI自动获客工作台」并登记 06 号表；`npm run check` 123 文件、单测 10/10 与 Playwright 三宽+断联中文提示实测全过）。
- `c0c21a0` 2026-12-14：精简「AI 与模型」折叠高级区，移除重复横幅与 9 宫格渠道选择卡，收口为一行「出错兜底策略」三档分段键，1440/430 肉眼核图全过。
- `f299bcd` 2026-12-14：新增卡片内「全部 N 个 ▾」带搜索下拉模型弹层，统一本机网关模型列表口径。
- `1abe67f` 2026-12-14：「账号与设置 → AI 与模型」改版为扫码/网页登录主卡布局。
- `fd74e57` 2026-12-14：修复右侧 AI 助手输入框左下角模型切换弹层（`#aiModelMenu`）点不开/被裁切及首屏模型名偶发空白的问题——移除 `.ai-composer-left` 上的 `overflow: hidden` 并将 `#aiModelMenu` 锚定到 `.ai-composer`（保留 `.ai-model-btn` 自身 `overflow: hidden` 与右侧发送键防挤出保护），同时在 `loadState()` 补齐 `window.onSettingsChanged?.()`；经 Playwright 全矩阵实测（1440×300/350/480px、960px、430px × compact/standard/xlarge、真切模型持久化与恢复）并逐张肉眼看图验收通过。
- `43306cb` 2026-12-13：同步 `docs/SPEC.md`、`docs/MCP接入指南.md` 与中英文 `README`，补齐 9 工具 MCP、苹果极简外观体系与右侧 AI 抽屉文档。
- `0d6fed8` 2026-12-13：彻底修复自定义拖宽 AI 栏（`aiLeadChatW`）叠加大字号导致右侧发送键与顶栏图标消失的真根因——`--chat-slot-w` 此前定义在 `:root`，未继承 `.app` 上的动态 `--chat-w`，导致拖宽后外栏锁死 350px 而内容撑成 480px 裁掉发送键；已将 `--chat-slot-w` 迁至 `.app` 并在展开静息态取消 `min-width`、仅在收展动画期锁宽，同时修复设置弹窗切换页签未回顶的问题；经 Playwright 实测并逐张肉眼核查截图（300/350/480px 栏宽 × 紧凑/大号/特大字号 × 长模型名 × 多条消息）全部通过。
- `00ac341` 2026-12-13：修复 5 档字号缩放导致右侧 AI 助手发送键/顶栏图标被裁切的问题（`min-width` 按 `--ui-zoom` 折算并保护输入底栏右侧按钮不收缩，1440/960/430 × 5 档字号 15 组实测全过）；将「AI 与模型」设置页改为「① AI 模型接入」在上、「② MCP 接入」在下，并全部直白标明「MCP」（含「复制 MCP 接入指令」「一键写 MCP」及手工 MCP 配置折叠区归位）。
- `2f91f60` 2026-12-13：统一右侧 AI 助手收展动画并上线苹果极简外观体系：① 右侧 AI 助手删掉 `display: none` 硬切换，宽屏改为三栏网格 320ms 弹簧过渡＋内容 90ms 淡出＋动画期暂关毛玻璃防掉帧，半屏/窄屏改为与左侧镜像的抽屉滑入滑出，中缝支持双击还原 350px；② 新增 `public/appearance.js` 与设置「界面外观」专页，补齐 18 套护眼主题（6 浅色×3 档护眼亮度＋12 暗夜莫兰迪）、4 档 macOS 毛玻璃材质（默认「标准」）＋随主题联动的三色苹果光斑、7 档焦点胶囊微动效、5 档全站字体缩放、切主题圆形扩散动画与首屏防闪白预加载，Ctrl+K 新增「界面外观」直达；③ 自动清理临时预览页，1440/960/430 三宽 E2E 零报错零溢出通过。
- `0e6dc84` 2026-12-13：上线主流智能体「双向一键互联中心」（方案 A）：① 设置页「AI 与模型」升级为大白话双卡片——顶部「复制一键接入指令」统一傻瓜口令 + 自动扫描并一键安全合并写入 6 大客户端（WorkBuddy / Codex / Antigravity / Trae / Claude Code / Cursor，写入前自动备份不覆盖原配置）；② MCP Server 升级至 9 个工具，新增 `radar_fetch_pending_comments` + `radar_save_scored_leads`，让外部智能体用自带大模型零 Key 挑客并写回「待你确认」；③ 工作台正向大脑新增腾讯 CodeBuddy CLI（微信扫码）与本机 Ollama（流式支持），自动检测本机免密钥工具并支持一键切换，原有 API 地址/Key/多模型打分完整保留在高级折叠区。
- `e54e163` 2026-12-13：全仓深度体检与 34 项实锤修复全部落地并实测通过：① 后端：新建 `lib/exec-safe.mjs` 彻底去除 `shell: true` 防命令注入与 `DEP0190` 警告、SQLite 补 `busy_timeout` 与 5 个核心索引、`upsertWorks` 保留/刷新小红书 `xsec_token`、发信防重入队/等待期重读/兜底回评守 20 条上限/去昵称模糊匹配/熔断放回队头不丢单、抖音 `checkAccountLogin` 优先 Cookie 防误标过期、小红书过验证缓存一次性消费防二次扫码死锁与删号停服、密钥 GET 脱敏与 POST 防空串覆盖、修复 `businessFields: null` 误抹空业务介绍、本地 Origin/Host 防护与 `/api/ai/models` 同源防 SSRF、`open-profile` 兼容小红书、监控补 5 段 cron/透传 `xsecToken`/不覆盖原作品标题/按批次算新线索、外发通知全加 15s 超时、挑客防换行失联与单活防重扣费、MCP 修小红书适配器与指定线索推送；② 前端：全链 URL 协议白名单防 XSS、`RunPanel` 报错自动复位、扫码刷新 `reqSeq` 防并发轮询、`#sendModal`/`#csvModal` 点 `×` 中心可关闭、作品页「最近批次」移出筛选且 fixed 防裁切、960 半屏评论池主按钮外露、`#queueBanner` 挪回客户库、发送间隔与多模型说明联动设置、发送规则空值恢复建议值、补 `try/catch` 与表格合法骨架；③ 工程：清理死代码 `lib/db.mjs` 与临时预览页、清除 `启动获客雷达.bat` 与 `SPEC.md` 本机路径、`npm run check` 自动全量扫描 42 个文件、新增 `tests/core.test.mjs`（6/6 全过）并跑通 1440/960/430 三宽度全页签 E2E。
- `46dd75e` 2026-12-13：上线发信掉登录 & 今日 20 条满额无备用号提醒弹窗（方案 A）：自动安全暂停后弹出苹果风居中确认框，点「去扫码登录 / 去扫第 N 个号」自动扩槽位并拉起现有扫码窗，扫完自动关窗、1 号主号顶栏红点秒变绿点并自动恢复发送队列；点取消则在顶栏下方保留温和提醒条。
- `47f559f` 2026-12-13：小红书补齐「网页自动点关注 + 评论区精准回复」联动（无头 Chrome 注入账号 `cookies.json` 点关注，已关注自动跳过、风控/掉登录熔断、普通主页限制不阻塞回复评论）。
- `eb53bbc` 2026-12-13：抖音一键全自动发私信：修好 `listChats()` 兼容新版 `dy chat list` 对象展开格式、新增 `openProfileDm()` 自动在对方主页点「私信」建会话、对方不接受私信时自动兜底到原评论区回复（用户实测真发私信成功）。
- `e84db40` 2026-12-13：AI 助手历史会话上线方案 B 多选批量删除（左侧常驻淡圆勾选 + 勾即顶条切换 + 苹果风居中确认弹窗 + `POST /api/conversations/batch-delete`）。
- `f5016d0` 2026-12-13：Windows 专用后台 Chrome 从任务栏和 Alt+Tab 彻底隐身（`WS_EX_TOOLWINDOW`，点「开主页」或「要验证」自动恢复显身）；修 AI 助手 `.ai-head` `overflow: hidden` 裁掉历史会话浮层的问题。
- `ee5f6c0` 2026-12-13：修 `lib/dy.mjs` 解析 `stderr` JSON 翻成中文并保留错误码、发信中途 `browser_not_running` 自动重拉后台浏览器重试 1 次、收紧 `/login/i` 防止提示文案误触发熔断并把抖音号标成过期。
- `a9188b1` 2026-12-12：点「开主页」时把后台抖音窗口拉回屏幕显示。

- 2026-12-12：AI 筛选动画接通真实过程流：评论逐条上翻，扫描后在原位置亮起并显示意向分，或加删除线变淡；无独立 AI 区块。

- 2026-12-12：筛选面板改回竖排布局（通道/搜作品时/采评论时，宽屏三列并列，窄屏单列），每组内选项竖排。

- 2026-12-12：筛选条按步骤重排：通道/搜作品时/采评论时，各数字归位（搜几篇在搜作品时、每篇采几条在采评论时）；「评论至少」改名「作品评论数至少」；面板改横向排列压缩高度（1440 宽时 349px）。

- 2026-12-12：筛选条「搜作品数」「每篇评论」从固定档位改成自己填数（1–150 篇、5–500 条，超了自动拉回），本机记住；AI 助手篇数上限同步到 150。

- `ecb8e67` 2026-12-12：修筛选条「抖音/小红书走哪条」关掉工作台后回到 TikHub：改了马上存进设置（和「平台接入」同一份）；搜作品数、每篇评论记在本机，重开照旧。

- `01d1c7b` 2026-12-12：搜索词库 + 扩词搜索：设置「基础业务」加搜索词库（一项业务 = 城市 + 行业，地区词 / 行业词 / 排除词），内置全国地名表；搜作品按「原词 → 城市 × 每个行业词（可选深挖区县）」逐个搜、去重，地区词任一 且 行业词任一 才算精准，够数就停、不够不凑；补词用抖音下拉词或 AI，点了才加；AI 助手认「只搜」。

- `99c3ee5` 2026-12-12：设置页「挑客户打分」选模型改成下拉菜单：平时一行显示已选模型小标签和「已选 N/3」，点开才出搜索框和分组清单；点别处或 Esc 收起（Esc 不关设置弹窗）；去掉三个「空位」虚线框；窄屏标签单行省略号。

- `97bc645` 2026-12-12：AI 助手不再越界——提示词加做事边界、示例换成只搜作品、keyword 照抄原话；关键词兜底默认只搜作品；一条龙动作开跑前弹确认。

- `e81c5ee` 2026-12-12：翻页和删除改方案 A：评论池、作品库、客户库工具条吸顶，翻页在工具条右边，勾选后工具条原地变删除条，行尾悬停垃圾桶；作品库、客户库加翻页。

- `6441e4a` 2026-12-12：评论池每页 50 条翻页、分类带数量；评论、作品可勾选删除，10 分钟内可撤销，成了客户的不删；AI 助手模型名挪到输入框左下角、点开可换；内容区撑满（侧栏收起后和顶栏对齐）；修私信页账号卡挤成一团（.live 样式重名）、设置页分段键没选中态（`$$()` 多传了参数）和对齐。

- `5841f8a` 2026-12-12：AI 对话框发送键加「箭头起飞」动画，停止键外圈转圈环改呼吸光。

- `6259d08` 2026-12-12：作品采集页标题区压缩、过程面板紧凑化，整块面板一屏放下（方案 D）。

- `90b0987` 第七轮：新增 `POST /api/chat/stream`（SSE 流式对话）、`POST /api/jobs/:id/cancel`（停止任务）；任务加过程流 `feed` / `counters` / `lanes` / `chunks`，`GET /api/jobs/:id?since=` 只回新条目；TikHub 适配器加 `onPage` 每页回报；前端新增 `public/ai-run.js`（过程面板 + AI 助手），作品页「仅搜作品」「一步快扫」「采评论」和评论池「AI 分片挑客户」都改走过程面板。SPEC 新增 §5.5、§5.6。预览页已删。
- `4c8c93f` 第六轮：AI 栏收起键挪到左边、图标是左侧栏图标的镜像，标题居中，宽屏上下和侧栏收起键对齐（距顶 25px）；顶栏「刷新」不再等登录检查（`/api/login/status?force=1` 要 6–12 秒），重拉数据后转满 0.6 秒就停，登录检查改后台跑、状态胶囊色点呼吸；采集可视化改为「新条目从底部往上贴」＋后台直连流式接口。
- `808a96a` 第五轮：筛选条标签只展示、统一主色，只有「修改」能展开；数据源改成抖音、小红书各选 TikHub / 本地 / 不搜（新设置 `searchSources`，组合通道 `mix:`）；侧栏收起键放在名字右边，收起后只留按钮；顶栏抖音、小红书、AI 合成状态胶囊；意向分改右上角数字 + 说明；客户库等切换不再闪骨架；AI 与模型新增本地网关状态卡 + 「读取模型」（新接口 `POST /api/ai/models`）。
- `31f7ab8` 整站重设计第四轮：AI 栏收起改 320ms 缩成右侧细条（窄屏收成右上角按钮），开关键两种状态同一位置；侧栏收起键改成左上角 logo 本身；去掉左下角重复搜索；平台接入改「数据从哪来」在上、「用哪些号发」在下，账号登记改一行一个号的列表 + ⋯ 菜单 + 空位折叠 + −/+ 步进器；界面去掉小红书服务地址（后台仍用默认值或环境变量 XHS_MCP_URL）；「正在用」改主色；刷新点下就转并重拉当前页；去掉 ✓ 字符和弹窗英文眉标；AI 欢迎语去掉多余空白。
- `d5bf9e3` 整站重设计第三轮：私信队列改额度圆环 + 状态徽章 + 头像式队列列表，演练提示置顶；评论监控补页头，结果按真信号上色，启停改 iOS 开关，删除改图标键。
- `478415a` 整站重设计第二轮：设置弹窗改顶部主色分段页签 + iOS 设置行，客户库改卡片网格，次级按钮统一淡雾主色、已完成按钮退灰，顶栏登录状态恢复绿/黄/红柔底，折叠标题统一 SVG 尖角。
- `b766786` 整站界面重设计（`public/index.html`、`public/styles.css`、`public/app.js`、新增 `public/ui-shell.js`）。
- `60a5aa2` 作品采集页筛选整合 + 最近批次改下拉（`public/index.html`、`public/app.js`、`public/styles.css`）。
- `b70d285` 换机部署：启动脚本自动找 node 并装依赖；小红书工具路径可在设置填（`xhsMcpExe`）；README 一键部署改成装工作台，MCP 降为高级，设置页 MCP 折叠。
- `f5d94ff` README 顶部加「复制给 AI 一键部署」（中英文）。
- `a690e70` 评论池加平台、来源关键词筛选；客户加待你确认 / 已回复 / 已成交状态；同一客户同一动作防重复发（409）；MCP 新增 `radar_prepare_outreach`。
- `7d15923` 评论池去掉搜索框。
- `015ee16` 评论池按评论时间筛选、加评论时间列；MCP 配置默认用 `node`，新增「新电脑从 GitHub 部署」的一段话；`package.json` 写上 `repository`；接入指南和 README 去掉本机路径。
- `d22f2c7` 顶栏登录状态实时刷新；新增 `/api/login/status`；抖音按 cookie 判断登录。
- `f2e1ddb` 浏览器标签页图标 `public/favicon.svg`。
- `cf868fa` 发送规则加说明、建议值和填错拦截（前后端同一套范围：每天 1–50 条、最短 20–300 秒、最长 20–600 秒）。
- `7d79b9e` 评论监控可选平台和通道（`monitors.channel`）；小红书被拦时弹真浏览器登录（`/api/login/xhs-browser`）。
- `d07089c` 多账号轮流发：表 `send_accounts`、`send_logs.action`、`/api/accounts*`、`src/engine/accounts.mjs`。

## 3. 遗留卡点或风险

- 2026-12-12 用抖音 TikHub 真跑过一遍本地服务测试词（近 30 天、评论 ≥ 20、搜 3 篇、每篇 20 条）：入库 3 篇、新增 42 条评论，过程面板三步都正常。近 3 天 + 按最新排 + 评论 ≥ 20 的默认筛选搜不到作品。本地浏览器通道没有分页回报，跑道显示「等结果…」，结果回来后再依次贴上来。
- 「插一句」是停下当前这轮再合并重发，比真插话慢一两秒；附件上传待后续完善。
- 2026-12-15 实测抖音陌生新客发私信已累计 5 位测试用户端到端成功；抖音回评偶发 `draft_conflict`（评论框残留草稿或 `@昵称` 校验冲突）已翻成中文并带「重试回评 / × 清除」，若重试仍反复报 `draft_conflict` 需进一步核查 `dy comment reply` 清空输入框逻辑。
- 未用第 2 个抖音小号真测多号自动轮换切换；`dy comment reply` 要求评论已在页面上加载，排得很靠后的评论可能找不到。
- 真实库设置里 `dailyLimit`、`delayMin`、`delayMax` 都是 0，代码按 20 条、30–90 秒兜底，建议去设置里填上；TikHub Key 和 AI apiKey 之前被清空过，原因未查，需重新填。
- 抖音后台浏览器卡在验证码页，本地搜抖音会失败，点顶栏黄色标签过一下滑块。
- TikHub 小红书搜索接口 12 月 11 日多次 HTTP 400，还没用正常关键词搜成功过一次；小红书评论接口正常。
- MCP `radar_collect_comments` 曾对小红书作品寻找不存在的 `xhs` 适配器（已在 `e54e163` 修复）；需在真实外部客户端持续回归验证。
- 960 宽时作品页约 16px 横向溢出，待后续排查。
- Mac 安装包要苹果签名和公证，没查清。
- Glama MCP 收录审核与社区投稿仍在跟进中；如主攻抖音/小红书竖屏信息流，后续可按需补剪 9:16 竖屏大字版视频。

## 4. 下次开工第一步

1. 用已定稿的 63.0s 横屏终稿视频与 16:9 / 3:4 双版封面产出抖音、小红书、视频号、B站多平台发布文案包并正式发布，同步完成 `v1.0.0` Release、Discussions 置顶帖与 48 小时内站内外投稿，跟进 Glama MCP 审核结果。
2. 视首发数据按需补出 9:16 竖屏大字拆版，或领取 `PLAN.md` 唯一剩余项 `T3.2`（Tauri 桌面端打包）。
