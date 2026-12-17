import { Router } from "express";
import { getDb, getSettings, upsertWorks, upsertComments, queryComments, countComments, commentBuckets, deleteComments, resetCommentsToPending, deleteWorks, restoreDeleted } from "../db/index.mjs";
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
import { buildSearchPlan, makeRelevance, profilesFromSettings } from "../engine/search-plan.mjs";
import { initFeed, pushFeed, bump, setLane, clip } from "../engine/job-feed.mjs";

/** 过程流里一篇作品的精简卡片 */
function workCard(w) {
  return {
    id: w.id,
    platform: w.platform || "douyin",
    title: clip(w.title || w.platformWorkId, 60),
    author: clip(w.authorName, 16),
    likes: Number(w.likeCount) || 0,
    comments: Number(w.commentCount) || 0,
  };
}

/** 过程流里一条评论的精简卡片 */
function commentCard(c, work) {
  return {
    platform: c.platform || work?.platform || "douyin",
    who: clip(c.authorName || "匿名", 14),
    loc: clip(c.ipLocation, 8),
    text: clip(c.content, 70),
    work: clip(work?.title || "", 14),
  };
}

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
    const summaryRow = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN comments_synced_at IS NULL THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN comments_synced_at IS NOT NULL THEN 1 ELSE 0 END) AS synced
         FROM works`,
      )
      .get();
    const items = db
      .prepare(
        `SELECT w.*,
          (SELECT COUNT(*) FROM comments c WHERE c.work_id = w.id) AS stored_comments,
                (SELECT COUNT(*) FROM leads l WHERE l.work_id = w.id) AS lead_count,
          (SELECT COUNT(*) FROM comments c WHERE c.work_id = w.id AND c.ai_status = 'pending') AS pending_comments
         FROM works w
         ${whereSql}
         ORDER BY w.collected_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    res.json({
      total: totalRow ? totalRow.n : 0,
      summary: {
        total: Number(summaryRow?.total || 0),
        pending: Number(summaryRow?.pending || 0),
        synced: Number(summaryRow?.synced || 0),
      },
      works: items,
    });
  });

  // 第一步：仅搜索作品并入库 works 表，不立刻拉评论
  router.post("/api/works/search", (req, res) => {
    const keyword = String(req.body?.keyword || "").trim();
    if (!keyword) return res.status(400).json({ error: "请填写搜索关键词。" });
    const adapterId = String(req.body?.adapterId || "local");
    const limit = Math.max(1, Math.min(150, Number(req.body?.limit) || 20));
    const settings = getSettings();
    const filters = resolveWorkFilters(req.body?.filters, settings);
    // 搜索词库：认业务、排搜索词、判精准（见 src/engine/search-plan.mjs）
    const plan = buildSearchPlan({ keyword, profiles: profilesFromSettings(settings), expand: filters.expand, deep: filters.deep });
    const relevant = makeRelevance(plan);
    const basePass = makeWorkPredicate(filters);
    const keptIds = new Set(); // 前面的搜索词已经收下的作品，后面再搜到算重复
    const adapter = getAdapter(adapterId);
    if (!adapter || !adapter.capabilities.searchWorks) {
      return res.status(400).json({ error: `适配器 ${adapterId} 不支持作品搜索。` });
    }

    const job = initFeed(newJob("search_works"));
    // 跑道：组合通道按成员平台分道，单个适配器就一条道
    const lanePlatforms = adapter.members ? adapter.members.map((m) => m.platform) : [adapter.platform === "multi" ? "douyin" : adapter.platform];
    lanePlatforms.forEach((p) => setLane(job, p, { page: 0, hits: 0, status: "running", paged: false }));
    const pushedIds = new Set();
    const onPage = ({ platform, page, got, kept, dropped }) => {
      if (job.cancelRequested) throw new Error("已停止");
      const p = platform || lanePlatforms[0];
      setLane(job, p, { page: (job.lanes[p]?.page || 0) + 1, hits: (job.lanes[p]?.hits || 0) + kept.length, paged: true });
      bump(job, "pages");
      bump(job, "seen", got);
      bump(job, "kept", kept.length);
      bump(job, "dropped", dropped);
      for (const w of kept) {
        pushedIds.add(w.id);
        pushFeed(job, "work", workCard(w));
      }
    };
    const onMemberDone = ({ platform, works, error }) =>
      setLane(job, platform, { status: error ? "error" : "done", error: error ? clip(error, 60) : "", hits: works.length });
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
        if (plan.matched) {
          logJob(job, `按业务「${plan.profileName}」判断：地区词 ${plan.region.length} 个、行业词 ${plan.words.length} 个、排除词 ${plan.exclude.length} 个；要搜 ${plan.queries.length} 个词，够数就停`);
        } else if (plan.region.length || plan.words.length) {
          logJob(job, `搜索词库里没有对上的业务，只搜原词，按「${[plan.region[0], plan.words[0]].filter(Boolean).join(" + ")}」判断精准`);
        }
        const works = [];
        const perQuery = [];
        const total = { seen: 0, dup: 0, region: 0, industry: 0, exclude: 0, filtered: 0 };
        let anyPublishedAt = false;
        for (const { q, kind } of plan.queries) {
          if (works.length >= limit || job.cancelRequested) break;
          const st = { q, kind, added: 0, dup: 0, irrelevant: 0, filtered: 0, error: "" };
          const qKept = [];
          // 分类一篇作品：只在第一次看到时记数
          const judge = (w) => {
            total.seen += 1;
            if (w.publishedAt) anyPublishedAt = true;
            if (keptIds.has(w.id)) return (st.dup += 1, total.dup += 1, false);
            const r = relevant(w);
            if (r !== "ok") return (st.irrelevant += 1, total[r] += 1, false);
            if (!basePass(w)) return (st.filtered += 1, total.filtered += 1, false);
            return true;
          };
          const adapterAccept = (w) => {
            const ok = judge(w);
            if (ok) qKept.push(w);
            return ok;
          };
          let raw = [];
          try {
            raw = await adapter.searchWorks({
              keyword: q,
              limit: limit - works.length,
              filters,
              accept: adapterAccept,
              onPage,
              onMemberDone,
              maxPages: plan.queries.length > 1 ? 5 : 10,
              stopAfterEmpty: 2,
              log: (m) => logJob(job, m),
            });
          } catch (error) {
            if (job.cancelRequested) break;
            st.error = clip(error.message, 60);
            if (plan.queries.length === 1) throw error;
          }
          // 本地浏览器通道一次返回全部、不走 accept：在这里补判，并依次放进过程流
          for (const w of raw) {
            if (pushedIds.has(w.id)) continue;
            const p = w.platform || lanePlatforms[0];
            const ok = adapterAccept(w);
            bump(job, "seen");
            bump(job, ok ? "kept" : "dropped");
            if (ok) {
              pushedIds.add(w.id);
              pushFeed(job, "work", workCard(w));
            }
            if (!job.lanes[p]?.paged) setLane(job, p, { hits: (job.lanes[p]?.hits || 0) + (ok ? 1 : 0) });
          }
          for (const w of qKept) {
            if (works.length >= limit) break;
            keptIds.add(w.id);
            works.push(w);
            st.added += 1;
          }
          perQuery.push(st);
          logJob(job, `「${q}」${kind === "原词" ? "" : `（${kind}）`}：新增 ${st.added} 篇，重复 ${st.dup}，不相关 ${st.irrelevant}，不符合筛选 ${st.filtered}${st.error ? `，出错：${st.error}` : ""}；累计 ${works.length}/${limit}`);
        }
        for (const p of lanePlatforms) if (job.lanes[p]?.status === "running") setLane(job, p, { status: "done" });
        if (hasWorkLocalFilter(filters) && total.seen && !anyPublishedAt && filters.publishDays) {
          logJob(job, "提示：这条通道拿不到发布时间，「发布时间」筛选没生效");
        }
        const irrelevant = total.region + total.industry + total.exclude;
        if (!works.length && total.seen) {
          throw new Error(
            `搜到 ${total.seen} 篇，没有符合条件的：不相关 ${irrelevant} 篇（缺地区词 ${total.region}、缺行业词 ${total.industry}、含排除词 ${total.exclude}），不符合筛选 ${total.filtered} 篇${desc ? `（${desc}）` : ""}。没拿不相关的凑数。`,
          );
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
        job.counters.saved = ids.length;
        const short = ids.length < limit;
        logJob(job, `作品已入库：共 ${ids.length} 篇${short ? `（要 ${limit} 篇，精准的只有这么多，没拿不相关的凑数）` : ""}`, 95);
        finishJob(job, {
          keyword,
          adapterId,
          count: ids.length,
          workIds: ids,
          target: limit,
          short,
          profile: plan.profileName,
          queries: perQuery,
          searchedQueries: perQuery.length,
          plannedQueries: plan.queries.length,
          dropped: { duplicate: total.dup, irrelevant, filtered: total.filtered },
        });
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

    const job = initFeed(newJob("collect_comments"));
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
            let paged = false;
            let xsecToken = "";
            if (work.work_url) {
              try {
                xsecToken = new URL(work.work_url).searchParams.get("xsec_token") || "";
              } catch {
                /* ignore */
              }
            }
            const rawItems = await adapter.fetchComments({
              platformWorkId: work.platform_work_id,
              platform: work.platform,
              limit: limitPerWork,
              xsecToken,
              accept,
              onPage: ({ page, got, kept, dropped }) => {
                if (job.cancelRequested) throw new Error("已停止");
                paged = true;
                bump(job, "pages");
                bump(job, "seen", got);
                bump(job, "kept", kept.length);
                bump(job, "dropped", dropped);
                const w = workState(workId);
                if (w) Object.assign(w, { page, got: (w.got || 0) + kept.length });
                for (const c of kept.slice(-12)) pushFeed(job, "comment", commentCard(c, work));
              },
            });
            const items = accept ? rawItems.filter(accept) : rawItems;
            if (!paged) {
              // 本地浏览器一次返回整篇：按条放进过程流
              bump(job, "seen", rawItems.length);
              bump(job, "kept", items.length);
              bump(job, "dropped", rawItems.length - items.length);
              for (const c of items.slice(-20)) pushFeed(job, "comment", commentCard(c, work));
            }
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
          while (cursorIdx < workIds.length && !job.cancelRequested) {
            const wid = workIds[cursorIdx++];
            await processOne(wid);
          }
        });
        await Promise.all(workers);

        finishJob(job, {
          stopped: Boolean(job.cancelRequested),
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
    const filters = { workId, aiStatus, ipLocation, keyword, since, sinceDays, platform, source };
    const comments = queryComments({ ...filters, limit, offset });
    const total = countComments(filters);
    const filteredNotLead = countComments({ ...filters, aiStatus: "notLead" });
    const buckets = commentBuckets();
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
      total,
      filteredNotLead,
      buckets: { total: buckets?.total || 0, pending: buckets?.pending || 0, notLead: buckets?.notLead || 0, lead: buckets?.lead || 0 },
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

  /* ---------------- 删除评论 / 作品，10 分钟内可撤销（限容防内存膨胀） ---------------- */
  const trash = new Map();
  const MAX_TRASH_SNAPSHOTS = 5;
  const MAX_TRASH_ROWS = 5000;
  function keepForUndo(data) {
    const totalRows = (data.works?.length || 0) + (data.comments?.length || 0);
    if (totalRows > MAX_TRASH_ROWS) return "";
    const token = `del_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    trash.set(token, data);
    while (trash.size > MAX_TRASH_SNAPSHOTS) {
      const oldest = trash.keys().next().value;
      trash.delete(oldest);
    }
    setTimeout(() => trash.delete(token), 10 * 60 * 1000).unref?.();
    return token;
  }

  router.post("/api/comments/delete", (req, res) => {
    const scope = req.body?.scope === "notLead" ? "notLead" : "";
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!scope && !ids.length) return res.status(400).json({ error: "没选要删的评论" });
    const { deleted, kept } = deleteComments({ ids, scope });
    const undo = deleted.length ? keepForUndo({ works: [], comments: deleted }) : "";
    res.json({ ok: true, deleted: deleted.length, kept, undo });
  });

  // 重置已筛选评论为 pending（支持按勾选 ID、当前筛选范围或全部已筛）
  router.post("/api/comments/reset-status", (req, res) => {
    const scope = ["filtered", "all"].includes(req.body?.scope) ? req.body.scope : "";
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const rawFilters = req.body?.filters && typeof req.body.filters === "object" ? req.body.filters : {};
    if (!scope && !ids.length) return res.status(400).json({ error: "请先选择要重新筛选的范围或勾选评论" });
    const filters = {
      platform: String(rawFilters.platform || "").trim(),
      source: String(rawFilters.source || "").trim(),
      ipLocation: String(rawFilters.ipLocation || "").trim(),
      keyword: String(rawFilters.keyword || "").trim(),
      workId: String(rawFilters.workId || "").trim(),
      sinceDays: Math.max(0, Math.min(3650, Math.round(Number(rawFilters.sinceDays)) || 0)),
    };
    const result = resetCommentsToPending({ ids, scope, filters });
    res.json({ ok: true, ...result });
  });

  router.post("/api/works/delete", (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) return res.status(400).json({ error: "没选要删的作品" });
    const { works, comments, kept } = deleteWorks(ids);
    const undo = works.length ? keepForUndo({ works, comments }) : "";
    res.json({ ok: true, deleted: works.length, comments: comments.length, kept, undo });
  });

  router.post("/api/trash/restore", (req, res) => {
    const token = String(req.body?.undo || "");
    const data = trash.get(token);
    if (!data) return res.status(404).json({ error: "超过 10 分钟或已经撤销过了，恢复不了" });
    trash.delete(token);
    const restored = restoreDeleted(data);
    res.json({ ok: true, ...restored });
  });

  return router;
}
