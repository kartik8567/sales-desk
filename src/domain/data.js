// Loads what the cadence code works on, straight from Postgres, in a handful of set-based queries.
import { many, one } from "../db/pool.js";
import { shapeLeads } from "./cadence.js";
import { dayKey } from "./time.js";
import { recUrl } from "./recordings.js";

const group = (rows, key = "lead_id") => rows.reduce((o, r) => ((o[r[key]] = o[r[key]] || []).push(r), o), {});

/** every lead (or just these ids), merged the way the sheet code merged them */
export async function loadLeads(ids) {
  const where = ids ? "WHERE id = ANY($1)" : "", args = ids ? [ids] : [];
  const [rows, enq, rem, rec] = await Promise.all([
    many(`SELECT id, name, phone, email, city, country, source, assigned_to, tab, stage, grade, lost_reason, follow_up::text AS follow_up, deal_value, web_score, last_contacted, created_at FROM leads ${where}`, args),
    many(`SELECT lead_id, tab, at, text FROM enquiries ${ids ? "WHERE lead_id = ANY($1)" : ""} ORDER BY at`, args),
    many(`SELECT lead_id, text FROM remarks ${ids ? "WHERE lead_id = ANY($1)" : ""} ORDER BY at, id`, args),
    many(`SELECT lead_id, id FROM recordings WHERE lead_id IS NOT NULL AND status IN ('done', 'matched') ${ids ? "AND lead_id = ANY($1)" : ""} ORDER BY created_at`, args),
  ]);
  const rg = group(rec);
  const recUrls = Object.fromEntries(Object.entries(rg).map(([k, v]) => [k, v.map((x) => recUrl(x.id))]));
  return shapeLeads(rows, group(enq), group(rem), recUrls);
}

/** the Activity log, in nvrActivity_ shape. auto=false drops rows written by the automatic modules (they are not her edits). */
export async function loadActivity({ ids, since, auto = false } = {}) {
  const cond = [], args = [];
  if (ids) { args.push(ids); cond.push(`lead_id = ANY($${args.length})`); }
  if (since) { args.push(since); cond.push(`at >= $${args.length}`); }
  if (!auto) cond.push("NOT (by_name ~* '\\(auto\\)|^auto:' OR via ~* '\\(auto\\)|^auto:')");
  const rows = await many(`SELECT id AS act_id, at, lead_id, lead_name, by_name, stage, grade, remark, follow_up::text AS follow_up, rec, via, tab, call_type, outcome
    FROM activities ${cond.length ? "WHERE " + cond.join(" AND ") : ""} ORDER BY at, id`, args);
  return rows.map((r) => ({ actId: r.act_id, t: r.at, day: dayKey(r.at), id: r.lead_id, name: r.lead_name, by: r.by_name, stage: r.stage, grade: r.grade,
    remark: r.remark, follow: r.follow_up ? new Date(r.follow_up + "T12:00:00").getTime() : 0, rec: r.rec, via: r.via, tab: r.tab, callType: r.call_type, outcome: r.outcome }));
}

export const loadAttendees = () => many("SELECT * FROM webinar_attendees WHERE webinar_at IS NULL OR webinar_at > now() - interval '8 days' ORDER BY id");
export const loadWebEvents = (days = 4) => many("SELECT * FROM web_events WHERE at > now() - make_interval(days => $1) ORDER BY at", [days]);

/** the person whose name goes into WhatsApp texts ("{rep}"): the first active sales user */
export async function repName() {
  const r = await one("SELECT name FROM users WHERE active AND role = 'sales' ORDER BY id LIMIT 1");
  return r ? String(r.name).split(/\s+/)[0] : "Your advisor";
}
