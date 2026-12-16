// Feature switches kept in the settings table (was: script properties). Read often, so cached for 15 s per process.
import { q, many } from "../db/pool.js";

export const DEFAULTS = {
  writes: true,          // false = practice mode: every save is checked but nothing is written (SD_WRITES)
  mode: "live",          // live | test | off for the cadence job (SC_MODE)
  alerts: true,          // e-mail SLA alerts
  nudge: { on: true, wa: true, since: "2026-12-01" },
  callMails: { on: true, wa: true, intro: true },
  push: { on: true },
  reports: { daily: true, dayEnd: true },
  demo: { minutes: 30, days: 5, hours: [11, 19], leadMinH: 2 },
};
let cache = null, at = 0;
export async function settings() {
  if (cache && Date.now() - at < 15000) return cache;
  const rows = await many("SELECT key, value FROM settings");
  const out = structuredClone(DEFAULTS);
  for (const r of rows) if (!r.key.startsWith("dev_")) out[r.key] = r.value && typeof r.value === "object" && !Array.isArray(r.value) && typeof out[r.key] === "object" ? { ...out[r.key], ...r.value } : r.value;
  cache = out; at = Date.now();
  return out;
}
export async function setSetting(key, value) {
  await q("INSERT INTO settings(key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [key, JSON.stringify(value)]);
  cache = null;
}
export function clearSettingsCache() { cache = null; }
