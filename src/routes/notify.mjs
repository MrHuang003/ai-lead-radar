import { Router } from "express";
import { getSettings, listLeads } from "../db/index.mjs";
import { sendWebhookNotification, syncLeadsToFeishuBitable } from "../engine/notifiers.mjs";

export function createNotifyRouter() {
  const router = Router();

  router.post("/api/notify/webhook", async (req, res) => {
    const settings = getSettings();
    const webhookUrl = String(req.body?.webhookUrl || settings.webhookUrl || "").trim();
    const webhookType = String(req.body?.webhookType || settings.webhookType || "").trim();
    const testOnly = Boolean(req.body?.testOnly);

    try {
      let targetLeads = [];
      if (testOnly) {
        targetLeads = [
          {
            nickname: "测试客户（演示）",
            intentLevel: "high",
            score: 92,
            ipLocation: "安徽",
            comment: "请问周末班学费多少钱，想下周报名",
            reason: "连通性测试卡片",
            videoTitle: "AI自动获客工作台 · Webhook 测试",
            profileUrl: "",
          },
        ];
      } else {
        const ids = Array.isArray(req.body?.leadIds) ? new Set(req.body.leadIds.map(String)) : null;
        const all = listLeads({ status: req.body?.status || "" });
        targetLeads = ids && ids.size ? all.filter((l) => ids.has(l.id)) : all.slice(0, 10);
      }

      if (!targetLeads.length) {
        return res.status(400).json({ error: "当前没有可推送的意向客户。" });
      }
      const result = await sendWebhookNotification({
        webhookUrl,
        webhookType,
        leads: targetLeads,
        title: testOnly ? "获客工作台 · 群机器人连通测试" : "发现新的高意向客户",
      });
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.post("/api/notify/feishu-bitable", async (req, res) => {
    const settings = getSettings();
    const appId = String(req.body?.appId || settings.feishuAppId || process.env.FEISHU_APP_ID || "").trim();
    const appSecret = String(req.body?.appSecret || settings.feishuAppSecret || process.env.FEISHU_APP_SECRET || "").trim();
    const appToken = String(req.body?.appToken || settings.feishuBitableAppToken || process.env.FEISHU_BITABLE_APP_TOKEN || "").trim();
    const tableId = String(req.body?.tableId || settings.feishuBitableTableId || process.env.FEISHU_BITABLE_TABLE_ID || "").trim();

    try {
      const ids = Array.isArray(req.body?.leadIds) ? new Set(req.body.leadIds.map(String)) : null;
      const all = listLeads();
      const targetLeads = ids && ids.size ? all.filter((l) => ids.has(l.id)) : all;
      const result = await syncLeadsToFeishuBitable({
        leads: targetLeads,
        appId,
        appSecret,
        appToken,
        tableId,
      });
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}
