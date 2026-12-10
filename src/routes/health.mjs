import { Router } from "express";

export function createHealthRouter({ version = "1.0.0", adapters = [] } = {}) {
  const router = Router();

  router.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "ai-lead-radar",
      version,
      node: process.version,
      adapters,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
