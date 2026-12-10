import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataDir = path.join(root, "data");
const dbFile = path.join(dataDir, "db.json");

export const DEFAULT_SETTINGS = {
  industry: "合肥驾校",
  business: "合肥本地驾校招生，C1 / C2 都能报，可以分期，主推周末班。",
  aiMode: "auto",
  apiBase: "https://api.openai.com/v1",
  apiKey: "",
  apiModel: "gpt-4o-mini",
  dailyLimit: 20,
  delayMin: 30,
  delayMax: 90,
  dryRun: true,
  commentLimit: 30,
};

let cache = null;

function blank() {
  return { settings: { ...DEFAULT_SETTINGS }, batches: [], leads: [], sends: [], meta: {} };
}

function load() {
  if (cache) return cache;
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dbFile)) {
    cache = blank();
    save();
    return cache;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(dbFile, "utf8"));
    cache = {
      ...blank(),
      ...parsed,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
    };
  } catch {
    cache = blank();
  }
  return cache;
}

export function save() {
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${dbFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), "utf8");
  fs.renameSync(tmp, dbFile);
}

export function getSettings() {
  return { ...load().settings };
}

export function setSettings(patch) {
  const db = load();
  db.settings = { ...db.settings, ...patch };
  save();
  return { ...db.settings };
}

export function listBatches() {
  return load().batches.map((b) => ({
    id: b.id,
    keyword: b.keyword,
    createdAt: b.createdAt,
    videoCount: b.videos.length,
    commentCount: b.videos.reduce((n, v) => n + v.comments.length, 0),
    leadCount: load().leads.filter((l) => l.batchId === b.id).length,
    analyzedAt: b.analyzedAt || null,
  }));
}

export function getBatch(id) {
  return load().batches.find((b) => b.id === id) || null;
}

export function addBatch(batch) {
  const db = load();
  db.batches.unshift(batch);
  db.batches = db.batches.slice(0, 50);
  save();
  return batch;
}

export function updateBatch(id, patch) {
  const db = load();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) return null;
  Object.assign(batch, patch);
  save();
  return batch;
}

export function listLeads() {
  return load().leads;
}

export function addLeads(leads) {
  const db = load();
  const existing = new Set(db.leads.map((l) => l.secUid).filter(Boolean));
  const rows = [];
  for (const lead of leads) {
    if (lead.secUid && existing.has(lead.secUid)) continue;
    const row = {
      id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      status: "new",
      sendStatus: null,
      followStatus: null,
      sentAt: null,
      createdAt: new Date().toISOString(),
      ...lead,
    };
    rows.push(row);
    if (lead.secUid) existing.add(lead.secUid);
  }
  db.leads.unshift(...rows);
  save();
  return rows;
}

export function getLead(id) {
  return load().leads.find((l) => l.id === id) || null;
}

export function updateLead(id, patch) {
  const db = load();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) return null;
  Object.assign(lead, patch);
  save();
  return lead;
}

export function addSend(row) {
  const db = load();
  db.sends.unshift(row);
  db.sends = db.sends.slice(0, 500);
  save();
  return row;
}

export function sendsToday() {
  const day = new Date().toLocaleDateString("sv-SE");
  return load().sends.filter((s) => s.mode === "real" && String(s.at).slice(0, 10) === day).length;
}

export function getMeta(key) {
  return load().meta[key];
}

export function setMeta(key, value) {
  const db = load();
  db.meta[key] = value;
  save();
}
