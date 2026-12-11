import { Router } from "express";
import { getDb, getSettings, upsertWorks, upsertComments, queryComments } from "../db/index.mjs";
import { getAdapter } from "../adapters/registry.mjs";
import {
  resolveWorkFilters,
  resolveCommentFilters,
  makeWorkPredicate,
  makeCommentPredicate,
  hasWorkLocalFilter,
  hasCommentFilter,
  describeWorkFilters,
  describeCommentFilters,
} from "../engine/collect-filters.mjs";

/**
 * T1.4 作品采集与评论采集两步解耦路由。
 * 支持：单搜作品入库 -> 多选作品批量采评论（断点重试、自动去重）-> 评论池多维筛选。
 */
export function createWorksCommentsRouter({ newJob, logJob, finishJob, failJob }) {
  const router = Router();

  router.get("/api/works", (req, res) => {
    const db = getDb();
    const platform = String(req.query.platform || "").trim();
    const keyword = String(req.query.keyword || "").trim();
    const synced = String(req.query.synced || "").trim(); // "yes" | "no" | ""
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 150));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const where = [];
    const params = [];
    if (platform) {
      where.push("w.platform = ?");
      params.push(platform);
    }
    if (keyword) {
      where.push("(w.keyword LIKE ? OR w.title LIKE ? OR w.author_name LIKE ?)");
      const like = `%${keyword}%`;
      params.push(like, like, like);
    }
    if (synced === "yes") where.push("w.comments_synced_at IS NOT NULL");
    if (synced === "no") where.push("w.comments_synced_at IS NULL");

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM works w ${whereSql}`).get(...params);
    const items = db
      .prepare(
        `SELECT w.*,
          (SELECT COUNT(*) FROM comments c WHERE c.work_id = w.id) AS stored_comments,
          (SELECT COUNT(*) FROM comments c WHERE c.work_id = w.id AND c.ai_status = 'pending') AS pending_comments
         FROM works w
         ${whereSql}
         ORDER BY w.collected_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    res.json({
      total: totalRow ? totalRow.n : 0,
      works: items,
    });
  });

  // 第一步：仅搜索作品并入库 works 表，不立刻拉评论
  router.post("/api/works/search", (req, res) => {
    const keyword = String(req.body?.keyword || "").trim();
    if (!keyword) return res.status(400).json({ error: "请填写搜索关键词。" });
    const adapterId = String(req.body?.adapterId || "local");
    const limit = Math.max(1, Math.min(150, Number(req.body?.limit) || 20));
    const filters = resolveWorkFilters(req.body?.filters, getSettings());
    const accept = makeWorkPredicate(filters);
    const adapter = getAdapter(adapterId);
    if (!adapter || !adapter.capabilities.searchWorks) {
      return res.status(400).json({ error: `适配器 ${adapterId} 不支持作品搜索。` });
    }

    const job = newJob("search_works");
    (async () => {
      try {
        const desc = describeWorkFilters(filters);
        logJob(job, `通过 ${adapter.name} 搜索「${keyword}」，最多取 ${limit} 篇作品${desc ? `（筛选：${desc}）` : ""}`, 10);
        const memberIds = adapter.members ? adapter.members.map((m) => m.adapterId) : [adapter.id];
        const isTikHub = memberIds.every((x) => ["tikhub", "tikhub-douyin", "tikhub-xhs"].includes(x));
        const allLocal = memberIds.every((x) => ["douyin-dy", "xhs-mcp", "local"].includes(x));
        if (!isTikHub && (filters.sortType !== "0" || filters.contentType !== "0")) {
          logJob(job, "提示：排序和内容类型只有 TikHub 通道支持，这条通道按平台默认结果返回");
        }
        const raw = await adapter.searchWorks({ keyword, limit, filters, accept, log: (m) => logJob(job, m) });
        const works = raw.filter(accept);
        if (hasWorkLocalFilter(filters) && raw.length && !raw.some((w) => w.publishedAt) && filters.publishDays) {
          logJob(job, "提示：这条通道拿不到发布时间，「发布时间」筛选没生效");
        }
        if (!works.length && raw.length) {
          throw new Error(`搜到 ${raw.length} 篇，但都不符合筛选条件（${desc}）。放宽发布时间或最少评论数再试。`);
        }
        if (!works.length) {
          const hint =
            isTikHub && desc
              ? `TikHub 没搜到符合条件（${desc}）的作品。放宽发布时间、最少评论数，或换个关键词再试。`
              : isTikHub
              ? "TikHub 返回 0 条。请检查 TikHub Key 余额是否充足，或换个关键词再试。"
              : adapter.id === "local" || (allLocal && memberIds.length > 1)
                ? "未搜到作品。可能是抖音或小红书没登录、触发了验证码，或关键词太窄。"
                : !allLocal && memberIds.length > 1
                ? "未搜到作品。TikHub 那边请检查 Key 余额；本地浏览器那边可能没登录或触发了验证码。"
                : adapter.id === "xhs-mcp"
                ? "未搜到作品。可能是小红书没登录、触发了验证码，或关键词太窄。"
                : "未搜到作品。可能是抖音没登录、触发了验证码，或关键词太窄。";
          throw new Error(hint);
        }
        const ids = upsertWorks(works);
        logJob(job, `作品已入库：共 ${ids.length} 篇（可勾选后进入评论采集）`, 95);
        finishJob(job, { keyword, adapterId, count: ids.length, workIds: ids });
      } catch (error) {
        failJob(job, error);
      }
    })();

    res.json({ job });
  });

  // 第二步：按勾选的 workIds 批量采集评论；已配 TikHub Key 时自动走 5 路并发高速拉评论
  router.post("/api/comments/collect", (req, res) => {
    const workIds = Array.isArray(req.body?.workIds) ? [...new Set(req.body.workIds.map(String).filter(Boolean))] : [];
    if (!workIds.length) return res.status(400).json({ error: "请先勾选至少 1 篇作品。" });
    const limitPerWork = Math.max(5, Math.min(500, Number(req.body?.limitPerWork) || 50));
    const overrideAdapterId = String(req.body?.adapterId || "").trim();
    const commentFilters = resolveCommentFilters(req.body?.filters, getSettings());
    const filterOn = hasCommentFilter(commentFilters);
    const acceptComment = filterOn ? makeCommentPredicate(commentFilters) : null;
    // TikHub 小红书评论不返回归属地：这条通道跳过归属地筛选，否则会把评论全丢掉
    const acceptNoLoc = filterOn ? makeCommentPredicate(commentFilters, Date.now(), { skipLocation: true }) : null;
    let warnedNoLoc = false;

    const db = getDb();
    const settings = getSettings();
    const hasTikHub = Boolean(String(settings.tikhubApiKey || process.env.TIKHUB_API_KEY || "").trim());
    // 走本地浏览器（dy / xiaohongshu-mcp）只能单路串行；走 TikHub 才并发
    const localIds = ["local", "douyin-dy", "xhs-mcp"];
    // 组合通道里只要有一个平台走本地，就按单路串行（本地浏览器不能并发）
    const mixUsesLocal = /^mix:/.test(overrideAdapterId) && /=local\b/.test(overrideAdapterId);
    const concurrency = hasTikHub && !localIds.includes(overrideAdapterId) && !mixUsesLocal
      ? Math.max(1, Math.min(10, Number(settings.tikhubConcurrency) || 5))
      : 1;

    const job = newJob("collect_comments");
    // 逐篇进度：前端用来实时划掉已采作品、显示每篇新增条数
    const titleStmt = db.prepare("SELECT title, platform_work_id FROM works WHERE id = ?");
    job.works = workIds.map((id) => {
      const row = titleStmt.get(id);
      return { id, title: String(row?.title || row?.platform_work_id || id).slice(0, 60), status: "pending", fetched: 0, inserted: 0, error: "" };
    });
    job.stats = { total: workIds.length, done: 0, failed: 0, fetched: 0, inserted: 0 };
    const workState = (id) => job.works.find((w) => w.id === id);
    const markWork = (id, patch) => {
      const w = workState(id);
      if (w) Object.assign(w, patch);
      job.stats.done = job.works.filter((x) => x.status === "done").length;
      job.stats.failed = job.works.filter((x) => x.status === "failed").length;
      job.stats.fetched = totalFetched;
      job.stats.inserted = totalInserted;
    };
    let totalFetched = 0;
    let totalInserted = 0;
    (async () => {
      const succeeded = [];
      const failed = [];
      let completed = 0;
      let cursorIdx = 0;

      try {
        logJob(
          job,
          `准备采集 ${workIds.length} 篇作品评论（每篇最多 ${limitPerWork} 条，${concurrency > 1 ? `TikHub ${concurrency} 路并发` : "单路串行"}）`,
          5,
        );
        if (filterOn) {
          logJob(job, `评论筛选：${describeCommentFilters(commentFilters)}。不符合的评论不入库；TikHub 会多翻几页补够数（最多扫约 500 条/篇）`);
        }

        const processOne = async (workId) => {
          const work = db.prepare("SELECT * FROM works WHERE id = ?").get(workId);
          if (!work) {
            failed.push({ workId, error: "作品不存在" });
            completed += 1;
            markWork(workId, { status: "failed", error: "作品不存在" });
            logJob(job, `跳过不存在的作品：${workId}`);
            return;
          }
          // 传的是通道（tikhub / local）时，按作品所属平台换成通道里对应的适配器
          const picked = overrideAdapterId ? getAdapter(overrideAdapterId) : null;
          const member = picked?.memberFor ? picked.memberFor(work.platform) : picked;
          const resolvedId =
            member?.id ||
            overrideAdapterId ||
            (work.platform === "xhs" ? (hasTikHub ? "tikhub-xhs" : "xhs-mcp") : hasTikHub ? "tikhub-douyin" : "douyin-dy");
          const adapter = getAdapter(resolvedId);
          if (!adapter || !adapter.capabilities.fetchComments) {
            failed.push({ workId, error: `平台 ${work.platform} 暂无可用评论采集适配器` });
            completed += 1;
            markWork(workId, { status: "failed", error: "没有可用的采集方式" });
            logJob(job, `跳过 ${workId}：适配器 ${resolvedId} 不支持评论采集`);
            return;
          }
          markWork(workId, { status: "running" });
          const noLoc = resolvedId === "tikhub-xhs";
          const accept = noLoc ? acceptNoLoc : acceptComment;
          if (noLoc && commentFilters.locations.length && !warnedNoLoc) {
            warnedNoLoc = true;
            logJob(job, "提示：TikHub 小红书评论不带归属地，小红书这部分不按归属地筛");
          }
          try {
            const rawItems = await adapter.fetchComments({
              platformWorkId: work.platform_work_id,
              limit: limitPerWork,
              accept,
            });
            const items = accept ? rawItems.filter(accept) : rawItems;
            const stat = upsertComments(items);
            totalFetched += stat.total;
            totalInserted += stat.inserted;
            db.prepare("UPDATE works SET comments_synced_at = ?, comment_count = MAX(comment_count, ?) WHERE id = ?").run(
              new Date().toISOString(),
              stat.total,
              workId,
            );
            succeeded.push({ workId, adapter: resolvedId, fetched: stat.total, inserted: stat.inserted });
            completed += 1;
            markWork(workId, { status: "done", fetched: stat.total, inserted: stat.inserted });
            const pct = Math.round(10 + (completed / workIds.length) * 85);
            logJob(
              job,
              `[${completed}/${workIds.length}] (${resolvedId}) ${(work.title || work.platform_work_id).slice(0, 22)} → 新增 ${stat.inserted}/${stat.total} 条`,
              pct,
            );
          } catch (error) {
            failed.push({ workId, error: error.message });
            completed += 1;
            markWork(workId, { status: "failed", error: String(error.message || error).slice(0, 80) });
            const pct = Math.round(10 + (completed / workIds.length) * 85);
            logJob(job, `[${completed}/${workIds.length}] 失败（可稍后重试）：${error.message}`, pct);
          }
        };

        const workers = Array.from({ length: Math.min(concurrency, workIds.length) }, async () => {
          while (cursorIdx < workIds.length) {
            const wid = workIds[cursorIdx++];
            await processOne(wid);
          }
        });
        await Promise.all(workers);

        finishJob(job, {
          totalWorks: workIds.length,
          concurrency,
          succeededCount: succeeded.length,
          failedCount: failed.length,
          totalFetched,
          totalInserted,
          failed,
        });
      } catch (error) {
        failJob(job, error);
      }
    })();

    res.json({ job });
  });

  // 评论池查询与统计
  router.get("/api/comments", (req, res) => {
    const db = getDb();
    const workId = String(req.query.workId || "").trim();
    const aiStatus = String(req.query.aiStatus || "").trim();
    const ipLocation = String(req.query.ipLocation || "").trim();
    const keyword = String(req.query.keyword || "").trim();
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    // since：只取这个时间点之后新入库的评论（ISO 时间），采集时增量刷新表格用
    const sinceRaw = String(req.query.since || "").trim();
    const since = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw).toISOString() : "";

    const sinceDays = Math.max(0, Math.min(3650, Math.round(Number(req.query.sinceDays)) || 0));
    const platform = String(req.query.platform || "").trim();
    const source = String(req.query.source || "").trim();
    const comments = queryComments({ workId, aiStatus, ipLocation, keyword, since, sinceDays, platform, source, limit, offset });
    const summary = db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN ai_status = 'pending' THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN ai_status = 'scored' THEN 1 ELSE 0 END) AS scored,
          SUM(CASE WHEN ai_status = 'filtered_noise' THEN 1 ELSE 0 END) AS filteredNoise
         FROM comments`,
      )
      .get();

    const locations = db
      .prepare(
        `SELECT ip_location AS name, COUNT(*) AS count
         FROM comments
         WHERE ip_location != ''
         GROUP BY ip_location
         ORDER BY count DESC
         LIMIT 20`,
      )
      .all();

    res.json({
      summary: {
        total: summary?.total || 0,
        pending: summary?.pending || 0,
        scored: summary?.scored || 0,
        filteredNoise: summary?.filteredNoise || 0,
      },
      locations,
      // 来源关键词：每个关键词采来多少条评论、挑出多少个客户，评论池「来源」下拉框用
      sources: db
        .prepare(
          `SELECT w.keyword AS name, COUNT(c.id) AS count,
                  (SELECT COUNT(*) FROM leads l WHERE l.work_id IN (SELECT id FROM works w2 WHERE w2.keyword = w.keyword)) AS leads
             FROM works w JOIN comments c ON c.work_id = w.id
            WHERE w.keyword != ''
            GROUP BY w.keyword
            ORDER BY count DESC
            LIMIT 30`,
        )
        .all(),
      platforms: db.prepare("SELECT platform AS name, COUNT(*) AS count FROM comments GROUP BY platform ORDER BY count DESC").all(),
      comments,
    });
  });

  return router;
}
