// Phone notifications (port of SdXPush.gs + api/push.js). After each call-list rebuild the worker works out what
// needs a buzz, sends each thing once, one per lead (the most urgent), at most 4 per phone per run, only in the shift.
import { brand } from "../brand.js";
import { many, q, one } from "../db/pool.js";
import { pusher, PUSH_HOST, cleanNote } from "../services/webpush.js";
import { settings } from "./settings.js";
import { inWork, hmUp, dayKey } from "./time.js";
import { courseName } from "./cadence.js";

export const MAX_SUBS = 8, PER_DEVICE = 4;

export async function subscribe(user, sub, dev) {
  if (!sub || typeof sub.endpoint !== "string" || !PUSH_HOST.test(sub.endpoint)) throw Object.assign(new Error("That is not a push address this app can use."), { status: 400, expose: true });
  if (!sub.keys || typeof sub.keys.p256dh !== "string" || typeof sub.keys.auth !== "string") throw Object.assign(new Error("The push keys are missing."), { status: 400, expose: true });
  await q(`INSERT INTO push_subscriptions(endpoint, keys, user_id, role, device) VALUES ($1, $2::jsonb, $3, $4, $5)
    ON CONFLICT (endpoint) DO UPDATE SET keys = EXCLUDED.keys, user_id = EXCLUDED.user_id, role = EXCLUDED.role, device = EXCLUDED.device`,
  [sub.endpoint, JSON.stringify({ p256dh: sub.keys.p256dh, auth: sub.keys.auth }), user.id, user.role, cleanNote(dev, 60)]);
  // keep the newest few devices
  await q("DELETE FROM push_subscriptions WHERE id NOT IN (SELECT id FROM push_subscriptions ORDER BY created_at DESC LIMIT $1)", [MAX_SUBS]);
  return { saved: true };
}
export async function unsubscribe(user, endpoint) {
  const r = await q("DELETE FROM push_subscriptions WHERE endpoint = $1 AND (user_id = $2 OR $3 = 'manager')", [String(endpoint || ""), user.id, user.role]);
  return { removed: r.rowCount };
}
export async function sendTest(sub) {
  if (!sub || !PUSH_HOST.test(String(sub.endpoint || ""))) throw Object.assign(new Error("That is not a push address this app can use."), { status: 400, expose: true });
  await pusher().send(sub, { title: brand().appName, body: "Notifications are on. This is what a new lead looks like.", tag: "test", url: "/#calls" });
  return { sent: true };
}

/** events from a cadence build B: [{key, lead, urgency, to: 'all'|'sales', title, body, url}] (pure) */
export function events(B, snap, now, paidRows = [], attendeeAdds = 0) {
  const ev = [], w = brand().shift;
  for (const a of B.alerts) {
    const breach = /breach/.test(a.key);
    ev.push({ key: "alert|" + a.key, lead: a.L.id, urgency: breach ? 0 : 1, to: breach ? "all" : "sales", title: (breach ? "Missed: " : "Hurry: ") + a.L.name, body: cleanNote(a.text + ". " + courseName(a.L.tab)), url: "/#lead/" + encodeURIComponent(a.L.id) });
  }
  for (const r of snap.q) {
    if (r.st === "fix") continue;
    if (r.p === 1) ev.push({ key: "p1|" + r.id + "|" + (r.due || 0), lead: r.id, urgency: 2, to: "sales", title: "Call now: " + r.name, body: cleanNote(r.why), url: "/#lead/" + encodeURIComponent(r.id) });
    else if (r.callable && r.calls === 0 && r.last && now - r.last < 2 * 3600000) ev.push({ key: "new|" + r.id, lead: r.id, urgency: 3, to: "sales", title: "New lead: " + r.name, body: cleanNote(courseName(r.tab) + ". " + r.why), url: "/#lead/" + encodeURIComponent(r.id) });
  }
  for (const [id, ms] of Object.entries(snap.cb || {})) {
    if (ms > now.getTime() && ms - now.getTime() <= 10 * 60000) {
      const l = snap.all.find((a) => a[0] === id);
      ev.push({ key: "cb|" + id + "|" + ms, lead: id, urgency: 1, to: "sales", title: "Call back " + (l ? l[1] : id), body: "Asked for " + hmUp(new Date(ms)) + ".", url: "/#lead/" + encodeURIComponent(id) });
    }
  }
  for (const p of paidRows) ev.push({ key: "paid|" + p.id, lead: p.lead_id || "pay-" + p.id, urgency: 4, to: "all", title: "Paid: " + (p.name || "a new student"), body: cleanNote([p.course, p.amt].filter(Boolean).join(" · ")), url: "/#home" });
  if (attendeeAdds) ev.push({ key: "webinar-list|" + dayKey(now), lead: "webinar", urgency: 3, to: "sales", title: "Webinar list is in", body: attendeeAdds + " attendees to call first.", url: "/#calls" });
  const start = new Date(now); start.setHours(w.start[0], w.start[1], 0, 0);
  if (now >= start && now - start < 30 * 60000) {
    ev.push({ key: "sod|" + dayKey(now), lead: "sod", urgency: 5, to: "sales", title: "Good afternoon! " + snap.counts.total + " calls today", body: snap.counts.sla + " speed-to-lead · open the app to start.", url: "/#calls" });
  }
  return ev;
}

/** send what is new. First run ever only records the existing events (no flood after install). */
export async function sendPush(B, snap, now = new Date()) {
  const S = await settings();
  if (!S.push.on || !inWork(now)) return { sent: 0, skipped: "off or outside the shift" };
  const paid = await many("SELECT p.id, p.lead_id, p.name, p.course, p.amount, p.currency FROM payments p WHERE p.received_at > now() - interval '30 minutes'");
  const { money } = await import("./paid.js");
  const ev = events(B, snap, now, paid.map((p) => ({ ...p, amt: money(p.amount, p.currency) })), Object.keys(B.att || {}).length && B.toAdd ? B.toAdd.length : 0);
  const firstRun = !(await one("SELECT 1 FROM sent_keys WHERE kind = 'push' LIMIT 1"));
  const fresh = [];
  for (const e of ev) {
    const ins = await one("INSERT INTO sent_keys(key, kind) VALUES ($1, 'push') ON CONFLICT DO NOTHING RETURNING key", [e.key]);
    if (ins) fresh.push(e);
  }
  await q("DELETE FROM sent_keys WHERE kind = 'push' AND at < now() - interval '7 days'");
  if (firstRun || !fresh.length) return { sent: 0, firstRun };
  // one per lead: the most urgent
  const byLead = {};
  for (const e of fresh.sort((a, b) => a.urgency - b.urgency)) if (!byLead[e.lead]) byLead[e.lead] = e;
  const list = Object.values(byLead);
  const subs = await many("SELECT * FROM push_subscriptions");
  let sent = 0;
  for (const s of subs) {
    const mine = list.filter((e) => e.to === "all" || s.role === "sales");
    if (!mine.length) continue;
    const top = mine.slice(0, PER_DEVICE);
    if (mine.length > PER_DEVICE) top[PER_DEVICE - 1] = { ...top[PER_DEVICE - 1], body: top[PER_DEVICE - 1].body + ` · ${mine.length - PER_DEVICE + 1} more need you` };
    for (const e of top) {
      try {
        await pusher().send({ endpoint: s.endpoint, keys: s.keys }, { title: e.title, body: e.body, tag: e.key.split("|").slice(0, 2).join("-"), url: e.url });
        sent++;
        await q("UPDATE push_subscriptions SET last_ok_at = now() WHERE id = $1", [s.id]);
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) { await q("DELETE FROM push_subscriptions WHERE id = $1", [s.id]); break; }
      }
    }
  }
  return { sent, events: list.length };
}
