// The call-list snapshot the app reads (port of SalesDeskApi.gs sdRow_ / sdSnapshot_ / sdQueue_ / sdLead_).
// The worker rebuilds it every 10 minutes into queue_snapshots; "fresh" builds one on demand.
import { brand } from "../brand.js";
import { q, one, many } from "../db/pool.js";
import { build, scoreWhy, score, callWindow, callableNow, who, PITCH, WORRY, PROMISE, missedWa, noTouch, touches, SC } from "./cadence.js";
import { loadLeads, loadActivity, loadAttendees, loadWebEvents, repName } from "./data.js";
import { signals, makeHook } from "./hotLeads.js";
import { settings } from "./settings.js";
import { noteOf } from "./text.js";
import { money } from "./paid.js";
import { fmt, dayKey } from "./time.js";

export function statusOf(r, now) {
  return r.fix ? "fix" : r.p === 5 ? "nurture" : r.p === 4 ? "backlog" : r.p !== 1 && !r.callable ? "later"
    : r.web && !r.web.tries && r.due > now ? "due"
      : r.due < now && now - r.due > 15 * 60000 ? "overdue" : r.due <= now ? "due" : "soon";
}
/** P1 = a deadline (demo request, webinar attendee, hot signal) or a lead worth 60+; P2 = 35-59; P3 = the rest */
export const tier = (r) => (r.fix ? 0 : r.p === 1 || r.score >= 60 ? 1 : r.score >= 35 ? 2 : 3);

export function rowOf(r, now, rep) {
  const L = r.L, t = r.t, w = r.win || callWindow(L);
  const all = L.remarks.join(" · "), yrs = /(\d+)\s*\+?\s*(yrs?|years)/i.exec(all), w2 = L.who || who(all) || "";
  return {
    id: L.id, name: L.name, tab: L.tab, tabs: L.tabs, phone: L.phone, country: L.country, stage: L.stage, grade: L.grade, lost: L.lost,
    st: statusOf(r, now), p: r.p, score: r.fix ? null : r.score, pr: tier(r), reasons: r.fix ? [] : scoreWhy(L, t, !!r.att, now).why.slice(0, 8),
    win: w.label, callable: !!r.callable, why: r.why, todo: r.todo, due: r.due ? r.due.getTime() : null,
    who: w2, yrs: yrs ? +yrs[1] : null, pitch: PITCH[w2], worries: WORRY.filter((x) => x[0].test(all)).map((x) => x[1]),
    calls: t.calls.length, spoke: t.conv.length, enq: L.enquiries || 1, demo: !!L.demo,
    promised: !!(L.remarks.length && PROMISE.test(L.remarks[L.remarks.length - 1])),
    notes: L.remarks.slice(-8).reverse().map(noteOf),
    follow: L.follow ? L.follow.getTime() : null, first: L.first ? L.first.getTime() : null, last: L.last ? L.last.getTime() : null,
    history: String(L.history || "").split("\n").map((s) => s.trim()).filter((s, i, a) => s && a.indexOf(s) === i).slice(-6),
    wa: missedWa(L, rep), web: r.web || null,
  };
}

/** the positional "all" rows: every lead, small (see public/app.js ingest) */
function allRow(L, t0, attended, inQ, now) {
  const sw = SC.closed.test(L.stage) ? { s: 0, why: [] } : scoreWhy(L, t0, attended, now);
  return [L.id, L.name, L.phone, L.tab, L.stage, L.follow ? L.follow.getTime() : 0, noteOf(L.remarks[L.remarks.length - 1]).slice(0, 110), t0.calls.length, inQ ? 1 : 0,
    L.country, L.grade, L.last ? L.last.getTime() : 0, L.first ? L.first.getTime() : 0, t0.lastTouch ? t0.lastTouch.getTime() : 0, t0.conv.length, L.demo ? 1 : 0, L.lost,
    sw.s, L.source || "", L.email || "", (L.tabs || []).filter((x) => x !== L.tab).join("|"), L.city || "", L.rec ? 1 : 0,
    sw.why.filter((x) => x[0] > 0).slice(0, 3).map((x) => x[1]).join("|")];
}

/** loads everything and runs the cadence. Returns the build result B (used by the snapshot, alerts and push jobs). */
export async function runBuild(now = new Date()) {
  const [leads, act, attendeeRows, events, bought] = await Promise.all([
    loadLeads(), loadActivity(), loadAttendees(), loadWebEvents(4),
    many("SELECT phone_key, lower(email) AS email FROM leads WHERE stage ~* '^bought$' UNION SELECT '' AS phone_key, recipient AS email FROM suppressions"),
  ]);
  const skipP = new Set(bought.map((r) => r.phone_key).filter(Boolean)), skipE = new Set(bought.map((r) => r.email).filter(Boolean));
  const sigs = signals(events, now, (e, p) => skipP.has(p) || skipE.has(e));
  const acted = [];
  const B = build({ leads, act, attendeeRows, hot: makeHook(sigs, acted) }, now);
  B.signals = acted;
  return B;
}

export async function snapshotFrom(B) {
  const now = B.now, rep = await repName();
  const inQ = {}, attOf = {};
  let qRows = B.rows.map((r) => { if (!r.fix) inQ[r.L.id] = 1; if (r.att) attOf[r.L.id] = 1; return rowOf(r, now, rep); });
  const all = Object.keys(B.leads).map((id) => allRow(B.leads[id], B.T[id] || noTouch(), !!attOf[id], inQ[id], now));
  const snap = { at: now.getTime(), counts: { ...B.counts }, q: qRows, all, paid: {} };
  await paidHook(snap, now);
  await nudgeHook(snap, B, now, rep);
  return snap;
}

/** SdXPaid hook: paid in the last 7 days -> off the call list, shown as Bought */
async function paidHook(snap, now) {
  const rows = await many("SELECT lead_id, at, amount, currency, course FROM payments WHERE lead_id IS NOT NULL AND at > $1 ORDER BY at", [new Date(now.getTime() - 7 * 86400000)]);
  if (!rows.length) return;
  for (const p of rows) snap.paid[p.lead_id] = [p.at.getTime(), money(p.amount, p.currency), p.course];
  const before = snap.q.length;
  snap.q = snap.q.filter((r) => !snap.paid[r.id] || r.st === "fix");
  snap.counts.total = Math.max(0, snap.counts.total - (before - snap.q.length));
  const bi = brand().stages.find((s) => /^bought$/i.test(s)) || "Bought";
  for (const a of snap.all) if (snap.paid[a[0]]) { a[4] = bi; a[8] = 0; }
}

/** SdXNudge hook: parked leads leave the list while nudging is on; leads who came back go to the top */
async function nudgeHook(snap, B, now, rep) {
  const S = await settings();
  const rows = await many("SELECT lead_id, status, back_why FROM nudges WHERE status IN ('parked', 'back')");
  if (!rows.length) return;
  const parked = new Set(rows.filter((r) => r.status === "parked").map((r) => r.lead_id));
  if (S.nudge.on && parked.size) {
    const before = snap.q.length;
    snap.q = snap.q.filter((r) => !parked.has(r.id) || r.st === "fix");
    snap.counts.total = Math.max(0, snap.counts.total - (before - snap.q.length));
  }
  const back = rows.filter((r) => r.status === "back" && B.leads[r.lead_id]);
  const top = [];
  for (const b of back) {
    snap.q = snap.q.filter((r) => r.id !== b.lead_id || r.st === "fix");
    const L = B.leads[b.lead_id], t = B.T[b.lead_id] || noTouch();
    top.push(rowOf({ L, t, p: 1, due: now, att: false, score: score(L, t, false, now), win: callWindow(L), callable: callableNow(L, now),
      why: "Replied/came back after nudges: call now (" + (b.back_why || "signal") + ")", todo: "Call now: they answered the nudge. Start from what they asked." }, now, rep));
  }
  snap.q = top.concat(snap.q);
}

export async function saveSnapshot(snap) {
  await q("INSERT INTO queue_snapshots(built_at, data) VALUES (to_timestamp($1 / 1000.0), $2::jsonb)", [snap.at, JSON.stringify(snap)]);
  await q("DELETE FROM queue_snapshots WHERE id NOT IN (SELECT id FROM queue_snapshots ORDER BY built_at DESC LIMIT 5)");
}
export async function rebuildSnapshot(now = new Date()) {
  const B = await runBuild(now);
  const snap = await snapshotFrom(B);
  await saveSnapshot(snap);
  return { B, snap };
}
export async function latestSnapshot(maxAgeMs = 15 * 60000) {
  const r = await one("SELECT data FROM queue_snapshots ORDER BY built_at DESC LIMIT 1");
  return r && Date.now() - r.data.at < maxAgeMs ? r.data : null;
}

// ------------------------------------------------------------------ what the app gets

export function meta(rep) {
  const B = brand();
  return { stages: B.stages, lost: B.lostReasons, grades: B.grades, templates: B.templates, courses: B.courseNames, rep, addCourses: B.addCourses, canAdd: true };
}
/** call-back times newer than 36 h ago: { leadId: ms } */
export async function callbacks(id) {
  const rows = await many(`SELECT lead_id, at FROM callbacks WHERE at > now() - interval '36 hours' ${id ? "AND lead_id = $1" : ""}`, id ? [id] : []);
  return Object.fromEntries(rows.map((r) => [r.lead_id, r.at.getTime()]));
}

export async function queue({ fresh } = {}) {
  let snap = fresh ? null : await latestSnapshot();
  if (!snap) snap = (await rebuildSnapshot()).snap;
  const S = await settings();
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const done = await many(`SELECT DISTINCT ON (lead_id) lead_id AS id, at, outcome FROM activities
    WHERE at >= $1 AND via LIKE 'Desk:%' AND outcome IS NOT NULL AND outcome <> 'update' ORDER BY lead_id, at DESC`, [day0]);
  const B = brand();
  return { at: snap.at, counts: snap.counts, q: snap.q, all: snap.all, paid: snap.paid || {},
    done: done.map((d) => ({ id: d.id, day: dayKey(d.at), at: d.at.getTime(), outcome: d.outcome, practice: false })),
    meta: meta(await repName()), cb: await callbacks(), writes: !!S.writes, mode: S.mode, shift: { start: B.shift.start, end: B.shift.end, days: B.shift.days }, cadence: SC.cadence };
}

/** one lead, read live (sdLead_) */
export async function leadDetail(id) {
  const leads = await loadLeads([id]);
  const L = leads[id];
  if (!L) return null;
  const acts = await loadActivity({ ids: [id], auto: true });
  const T = touches(acts.filter((a) => !/\(auto\)|^auto:/i.test(a.by) && !/\(auto\)|^auto:/i.test(a.via)));
  const t = T[id] || noTouch(), now = new Date(), rep = await repName();
  const row = rowOf({ L, t, p: 3, due: L.follow || now, why: L.follow ? "Follow-up set for " + fmt(L.follow).split(",")[0] : "No follow-up date", todo: "",
    score: score(L, t, false, now), win: callWindow(L), callable: callableNow(L, now) }, now, rep);
  row.notes = L.remarks.slice().reverse().map(noteOf);
  row.st = SC.closed.test(L.stage) ? "closed" : row.st;
  row.history = String(L.history || "").split("\n").map((s) => s.trim()).filter((s, i, a) => s && a.indexOf(s) === i);
  row.info = { email: L.email, city: L.city, source: L.source, assigned: L.assigned, deal: String(L.deal == null ? "" : L.deal),
    lastContacted: L.lastContacted ? fmt(L.lastContacted) : "", also: L.tabs.filter((x) => x !== L.tab),
    rec: String(L.rec || "").split("\n").filter(Boolean), webScore: L.webScore || "" };
  row.cb = (await callbacks(id))[id] || 0;
  const seen = {};
  row.events = acts.slice().sort((a, b) => b.t - a.t).map((r) => ({ t: r.t.getTime(), by: r.by, stage: r.stage, note: r.remark, via: r.via, follow: r.follow }))
    .filter((e) => {
      const k = e.note ? "n|" + e.note + (/^(Called, |Spoke: )/.test(e.note) ? e.t : "") : "s|" + e.stage + "|" + e.follow + "|" + Math.floor(e.t / 60000);
      if (seen[k]) return false; seen[k] = 1; return true;
    }).slice(0, 60);
  return row;
}
