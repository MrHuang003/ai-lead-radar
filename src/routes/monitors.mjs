import { Router } from "express";

export function createMonitorsRouter({ scheduler, newJob, logJob, finishJob, failJob }) {
  const router = Router();

  router.get("/api/monitors", (_req, res) => {
    res.json({
      running: Boolean(scheduler.timer),
      activeIds: [...scheduler.runningIds],
      monitors: scheduler.listMonitors(),
    });
  });

  router.post("/api/monitors", (req, res) => {
    try {
      const monitor = scheduler.createMonitor({
        type: req.body?.type || "keyword_radar",
        platform: req.body?.platform || "douyin",
        channel: req.body?.channel || "local",
        target: req.body?.target || "",
        cronExpr: req.body?.cronExpr || "every:60m",
        enabled: req.body?.enabled !== false,
      });
      res.json({ monitor });
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  });

  router.patch("/api/monitors/:id", (req, res) => {
    const updated = scheduler.updateMonitor(req.params.id, {
      target: req.body?.target,
      cronExpr: req.body?.cronExpr,
      enabled: req.body?.enabled,
    });
    if (!updated) return res.status(404).json({ error: "监控任务不存在" });
    res.json({ monitor: updated });
  });

  router.delete("/api/monitors/:id", (req, res) => {
    const ok = scheduler.deleteMonitor(req.params.id);
    if (!ok) return res.status(404).json({ error: "监控任务不存在" });
    res.json({ ok: true });
  });

  router.post("/api/monitors/:id/run", (req, res) => {
    if (!scheduler.getMonitor(req.params.id)) {
      return res.status(404).json({ error: "监控任务不存在" });
    }
    const job = newJob("monitor_run");
    (async () => {
      try {
        const result = await scheduler.runMonitor(req.params.id, {
          aiModeOverride: typeof req.body?.aiMode === "string" ? req.body.aiMode : "",
          onProgress: ({ phase, message, percent }) => {
            if (phase) job.phase = phase;
            if (message) logJob(job, message, percent);
          },
        });
        finishJob(job, result);
      } catch (error) {
        failJob(job, error);
      }
    })();
    res.json({ job });
  });

  return router;
}
