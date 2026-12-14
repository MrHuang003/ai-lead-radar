PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;

-- 1. 作品库（作品采集结果，与评论采集解耦）
CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  platform_work_id TEXT NOT NULL,
  keyword TEXT DEFAULT '',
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

CREATE INDEX IF NOT EXISTS idx_works_platform_keyword ON works(platform, keyword);
CREATE INDEX IF NOT EXISTS idx_works_collected_at ON works(collected_at DESC);

-- 2. 评论池（原始评论全量留存，支持分片筛选与断点续跑）
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  platform_comment_id TEXT DEFAULT '',
  author_name TEXT DEFAULT '',
  author_uid TEXT DEFAULT '',
  author_url TEXT DEFAULT '',
  ip_location TEXT DEFAULT '',
  content TEXT NOT NULL,
  like_count INTEGER DEFAULT 0,
  commented_at TEXT DEFAULT '',
  collected_at TEXT NOT NULL,
  ai_status TEXT NOT NULL DEFAULT 'pending',
  ai_batch_id TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_comments_work ON comments(work_id);
CREATE INDEX IF NOT EXISTS idx_comments_ai_status ON comments(ai_status);
CREATE INDEX IF NOT EXISTS idx_comments_ip_location ON comments(ip_location);
CREATE INDEX IF NOT EXISTS idx_comments_platform_status ON comments(platform, ai_status);
CREATE INDEX IF NOT EXISTS idx_comments_collected_at ON comments(collected_at DESC);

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
  batch_id TEXT DEFAULT '',
  keyword TEXT DEFAULT '',
  video_title TEXT DEFAULT '',
  video_url TEXT DEFAULT '',
  comment_text TEXT NOT NULL,
  intent_level TEXT NOT NULL,
  intent_tag TEXT DEFAULT '',
  score INTEGER NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  draft_message TEXT DEFAULT '',
  reply_draft TEXT DEFAULT '',
  ai_provider TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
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
CREATE INDEX IF NOT EXISTS idx_leads_intent_score ON leads(intent_level, score DESC);
CREATE INDEX IF NOT EXISTS idx_leads_batch ON leads(batch_id);
CREATE INDEX IF NOT EXISTS idx_leads_comment_id ON leads(comment_id);
CREATE INDEX IF NOT EXISTS idx_leads_work_id ON leads(work_id);

-- 4. 发送与演练审计日志
CREATE TABLE IF NOT EXISTS send_logs (
  id TEXT PRIMARY KEY,
  lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  account_alias TEXT DEFAULT 'default',
  nickname TEXT DEFAULT '',
  mode TEXT NOT NULL,
  message_text TEXT NOT NULL,
  result TEXT NOT NULL,
  error_message TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_send_logs_mode_created ON send_logs(mode, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_send_logs_lead_mode ON send_logs(lead_id, mode, result);
CREATE INDEX IF NOT EXISTS idx_send_logs_account_created ON send_logs(account_alias, mode, result, created_at DESC);

-- 4b. 发信账号（多账号轮流发）：每个平台最多 10 个位置，slot 就是轮换顺序
CREATE TABLE IF NOT EXISTS send_accounts (
  id TEXT PRIMARY KEY,              -- platform:slot，比如 douyin:2
  platform TEXT NOT NULL,           -- douyin / xhs
  slot INTEGER NOT NULL,            -- 1-10
  uid TEXT DEFAULT '',              -- 平台用户 ID（拿得到才有）
  nickname TEXT DEFAULT '',
  alias TEXT DEFAULT '',            -- 用户自己填的备注名
  login_status TEXT NOT NULL DEFAULT 'unknown', -- ok / expired / unknown
  logged_in_at TEXT DEFAULT NULL,
  limited_at TEXT DEFAULT NULL,     -- 当天被平台限流的时间，当天不再轮到它
  limited_reason TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(platform, slot)
);

-- 5. 定时监控任务配置（v1.1）
CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  platform TEXT NOT NULL,
  target TEXT NOT NULL,
  cron_expr TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT DEFAULT NULL,
  last_status TEXT DEFAULT ''
);

-- 6. 系统配置与元信息键值表
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 7. 采集批次视图表（兼容 v0.1 批次列表与爆款拆解结果存储）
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

CREATE INDEX IF NOT EXISTS idx_batches_created_at ON batches(created_at DESC);

-- 8. 本地内容库（爆款原创仿写稿持久化，T2.3）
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

CREATE INDEX IF NOT EXISTS idx_content_drafts_created ON content_drafts(created_at DESC);
