import { Router } from "express";

export function createHealthRouter({ version = "1.0.0", adapters = [], getStorageInfo = null } = {}) {
  const router = Router();

  router.get("/api/health", (_req, res) => {
    const storage = typeof getStorageInfo === "function" ? getStorageInfo() : { engine: "json" };
    res.json({
      ok: true,
      service: "ai-lead-radar",
      version,
      node: process.version,
      storage,
      adapters,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
