export function detectWebhookChannel(url = "", explicit = "") {
  const hint = String(explicit || "").toLowerCase();
  if (["feishu", "wecom", "dingtalk"].includes(hint)) return hint;
  const u = String(url || "").toLowerCase();
  if (u.includes("qyapi.weixin.qq.com")) return "wecom";
  if (u.includes("oapi.dingtalk.com")) return "dingtalk";
  return "feishu";
}

function intentLabel(level) {
  if (level === "high") return "高意向";
  if (level === "medium") return "中意向";
  return "低意向";
}

export function buildWebhookPayload(leads, { channel = "feishu", title = "发现新的意向客户" } = {}) {
  const list = Array.isArray(leads) ? leads.slice(0, 10) : [];
  const total = Array.isArray(leads) ? leads.length : 0;

  if (channel === "wecom") {
    const lines = list.map(
      (l, i) =>
        `> **${i + 1}. ${l.nickname || "匿名"}**（${intentLabel(l.intentLevel)} · ${l.score || 0}分${l.ipLocation ? ` · ${l.ipLocation}` : ""}）\n> 原话：${l.comment || ""}\n> 理由：${l.reason || "-"}${l.profileUrl ? `\n> [查看主页](${l.profileUrl})` : ""}`,
    );
    return {
      msgtype: "markdown",
      markdown: {
        content: `### ${title}（共 ${total} 位）\n${lines.join("\n\n")}`,
      },
    };
  }

  if (channel === "dingtalk") {
    const lines = list.map(
      (l, i) =>
        `#### ${i + 1}. ${l.nickname || "匿名"}（${intentLabel(l.intentLevel)} · ${l.score || 0}分）\n- 原话：${l.comment || ""}\n- 理由：${l.reason || "-"}${l.profileUrl ? `\n- [主页链接](${l.profileUrl})` : ""}`,
    );
    return {
      msgtype: "markdown",
      markdown: {
        title,
        text: `### ${title}（共 ${total} 位）\n\n${lines.join("\n\n")}`,
      },
    };
  }

  // 默认飞书交互卡片
  const elements = list.map((l, i) => ({
    tag: "markdown",
    content: `**${i + 1}. ${l.nickname || "匿名"}**　\`${intentLabel(l.intentLevel)} · ${l.score || 0}分\`${l.ipLocation ? ` · ${l.ipLocation}` : ""}\n**原话**：${l.comment || ""}\n**判断**：${l.reason || "-"}\n**来源**：${l.videoTitle || l.keyword || "-"}${l.profileUrl ? `\n[点击打开对方主页](${l.profileUrl})` : ""}`,
  }));

  if (total > list.length) {
    elements.push({
      tag: "note",
      elements: [{ tag: "plain_text", content: `仅展示前 ${list.length} 位，其余 ${total - list.length} 位请在本地工作台查看。` }],
    });
  }

  return {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: "green",
        title: { tag: "plain_text", content: `${title}（共 ${total} 位）` },
      },
      elements,
    },
  };
}

export async function sendWebhookNotification({ webhookUrl, webhookType = "", leads = [], title = "发现新的意向客户" }) {
  const url = String(webhookUrl || "").trim();
  if (!url) throw new Error("未配置群机器人 Webhook 地址。");
  if (!leads.length) return { ok: true, sent: 0, skipped: true };

  const channel = detectWebhookChannel(url, webhookType);
  const payload = buildWebhookPayload(leads, { channel, title });

  const resp = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Webhook 返回 ${resp.status}：${text.slice(0, 180)}`);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  if (parsed && typeof parsed.code === "number" && parsed.code !== 0) {
    throw new Error(`飞书群机器人报错（${parsed.code}）：${parsed.msg || text.slice(0, 120)}`);
  }
  if (parsed && typeof parsed.errcode === "number" && parsed.errcode !== 0) {
    throw new Error(`群机器人报错（${parsed.errcode}）：${parsed.errmsg || text.slice(0, 120)}`);
  }
  return { ok: true, channel, sent: leads.length, response: parsed };
}

function dedupKeyForLead(lead) {
  const url = String(lead.profileUrl || lead.author_url || "").trim();
  if (url) return `url:${url}`;
  return `txt:${String(lead.nickname || "").trim()}|${String(lead.comment || "").trim()}`;
}

function dedupKeyFromBitableFields(fields = {}) {
  const rawLink = fields["主页链接"];
  const url = typeof rawLink === "string" ? rawLink.trim() : String(rawLink?.link || rawLink?.text || "").trim();
  if (url) return `url:${url}`;
  return `txt:${String(fields["昵称"] || "").trim()}|${String(fields["原话"] || "").trim()}`;
}

/**
 * 飞书多维表格按「主页链接」去重追加同步。
 */
export async function syncLeadsToFeishuBitable({
  leads = [],
  appId,
  appSecret,
  appToken,
  tableId,
  baseUrl = "https://open.feishu.cn",
}) {
  if (!appId || !appSecret || !appToken || !tableId) {
    throw new Error("请完整配置飞书 App ID、App Secret、多维表格 App Token 与 Table ID。");
  }
  if (!leads.length) {
    return { ok: true, total: 0, created: 0, skippedDuplicates: 0 };
  }

  const root = String(baseUrl).replace(/\/+$/, "");

  // 1. 获取 tenant_access_token
  const tokenResp = await fetch(`${root}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    signal: AbortSignal.timeout(15_000),
  });
  const tokenJson = await tokenResp.json();
  if (!tokenResp.ok || tokenJson.code !== 0 || !tokenJson.tenant_access_token) {
    throw new Error(`获取飞书令牌失败：${tokenJson.msg || tokenResp.status}`);
  }
  const accessToken = tokenJson.tenant_access_token;

  // 2. 拉取现有记录做主页链接去重
  const existingKeys = new Set();
  let pageToken = "";
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ page_size: "500" });
    if (pageToken) qs.set("page_token", pageToken);
    const listResp = await fetch(
      `${root}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records?${qs.toString()}`,
      {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    const listJson = await listResp.json();
    if (!listResp.ok || listJson.code !== 0) {
      throw new Error(`读取飞书多维表格失败：${listJson.msg || listResp.status}`);
    }
    const items = listJson.data?.items || [];
    for (const item of items) {
      existingKeys.add(dedupKeyFromBitableFields(item.fields || {}));
    }
    if (!listJson.data?.has_more || !listJson.data?.page_token) break;
    pageToken = listJson.data.page_token;
  }

  // 3. 过滤出新客户并分批追加
  const recordsToCreate = [];
  let skippedDuplicates = 0;
  for (const lead of leads) {
    const key = dedupKeyForLead(lead);
    if (existingKeys.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existingKeys.add(key);
    recordsToCreate.push({
      fields: {
        平台: lead.platform || "douyin",
        昵称: lead.nickname || "匿名",
        属地: lead.ipLocation || "",
        原话: lead.comment || "",
        来源帖子: lead.videoTitle || lead.keyword || "",
        主页链接: lead.profileUrl || "",
        意向高低: intentLabel(lead.intentLevel),
        意向分: Number(lead.score) || 0,
        私信草稿: lead.draft || "",
        有没有私信过: ["contacted", "replied", "won"].includes(lead.status) ? "已私信" : "未私信",
        跟进备注: lead.note || lead.reason || "",
      },
    });
  }

  let created = 0;
  for (let i = 0; i < recordsToCreate.length; i += 100) {
    const batch = recordsToCreate.slice(i, i + 100);
    const createResp = await fetch(
      `${root}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records/batch_create`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ records: batch }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const createJson = await createResp.json();
    if (!createResp.ok || createJson.code !== 0) {
      throw new Error(`写入飞书多维表格失败：${createJson.msg || createResp.status}`);
    }
    created += batch.length;
  }

  return {
    ok: true,
    total: leads.length,
    created,
    skippedDuplicates,
  };
}
