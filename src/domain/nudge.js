// Auto-nudges (port of SdXNudge.gs). A lead called 3+ times and never reached is "parked": it leaves the call list
// and gets three automatic messages (day 0 email, day 2 WhatsApp, day 5 email). Any sign of life (a new enquiry,
// a site visit, a WhatsApp reply, a call-back or a promise in a note) brings it back to the top of the list as HOT.
import { brand } from "../brand.js";
import { many, q, tx } from "../db/pool.js";
import { config } from "../config.js";
import { mailer } from "../services/mail.js";
import { whatsapp } from "../services/whatsapp.js";
import { settings } from "./settings.js";
import { SC, PROMISE, touches, courseName } from "./cadence.js";
import { loadLeads, loadActivity } from "./data.js";
import { esc, firstName, last10 } from "./text.js";
import { ddMMM, day0 } from "./time.js";

export const NUDGE = { minCalls: 3, gapDays: [0, 2, 5], kinds: ["email", "whatsapp", "email"], window: [10, 20], perRun: 15, perDay: 40 };
const DAY = 86400000;

/** who should be parked now (pure): leads with 3+ calls, never reached, last call 1+ day ago, a course enquiry, not paid */
export function candidates(leads, T, now, since, paid = new Set()) {
  const out = [];
  const from = since ? new Date(new Date(since).getTime() - 7 * DAY) : null;
  for (const L of Object.values(leads)) {
    const t = T[L.id];
    if (!t || t.reached || t.calls.length < NUDGE.minCalls) continue;
    if (SC.closed.test(L.stage) || paid.has(L.id) || L.tabs.every((n) => /^webinar/i.test(n))) continue;
    if (from && L.first && L.first < from) continue;
    const last = t.calls[t.calls.length - 1];
    if (now - last < DAY) continue;
    out.push({ L, calls: t.calls.length, last });
  }
  return out;
}

function mail(L, step, rep) {
  const B = brand(), n = firstName(L.name), course = courseName(L.tab);
  const subj = step === 1 ? `${n}, a quick question about ${course}` : `Still thinking about ${course}, ${n}?`;
  const unsub = String(B.links.unsubscribe || "").replace("{email}", encodeURIComponent(L.email));
  const body = step === 1
    ? `<p>Hi ${esc(n)},</p><p>${esc(rep)} from ${esc(B.name)} here. I tried calling you a few times about <b>${esc(course)}</b> but couldn't get through.</p><p>Just reply to this email with a good time to call, or any question you have, and I'll take it from there.</p>`
    : `<p>Hi ${esc(n)},</p><p>One last note from me about <b>${esc(course)}</b>. If now is not the right time, no problem at all.</p><p>If you'd like a free 1:1 walkthrough, you can book one here: <a href="${esc(B.links.demo)}">${esc(B.links.demo)}</a></p>`;
  return { subject: subj, html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">${body}<p>– ${esc(rep)}, ${esc(B.name)}</p><p style="font-size:12px;color:#777"><a href="${esc(unsub)}">Unsubscribe</a></p></div>` };
}

/** the hourly job: park, detect who came back, send the next step. Returns counts. */
export async function runNudges(now = new Date(), rep = "Your advisor") {
  const S = await settings(), N = S.nudge;
  if (!N.on) return { off: true };
  const [leads, act, paidRows, state] = await Promise.all([loadLeads(), loadActivity(), many("SELECT DISTINCT lead_id FROM payments WHERE lead_id IS NOT NULL"),
    many("SELECT * FROM nudges")]);
  const T = touches(act), paid = new Set(paidRows.map((r) => r.lead_id)), by = Object.fromEntries(state.map((s) => [s.lead_id, s]));
  let parked = 0, back = 0, sent = 0;
  // 1) park new candidates
  for (const c of candidates(leads, T, now, N.since, paid)) {
    if (by[c.L.id]) continue;
    await q("INSERT INTO nudges(lead_id, status, step, parked_at, calls) VALUES ($1, 'parked', 0, $2, $3) ON CONFLICT DO NOTHING", [c.L.id, now, c.calls]);
    by[c.L.id] = { lead_id: c.L.id, status: "parked", step: 0, parked_at: now, calls: c.calls };
    parked++;
  }
  // 2) signals: anything after parking brings the lead back
  const active = Object.values(by).filter((s) => s.status === "parked" || s.status === "done");
  if (active.length) {
    const ids = active.map((s) => s.lead_id);
    const [enq, visits, replies, cbs, rems, sup] = await Promise.all([
      many("SELECT lead_id, max(at) AS at FROM enquiries WHERE lead_id = ANY($1) GROUP BY lead_id", [ids]),
      many("SELECT phone_key, lower(email) AS email, max(at) AS at FROM web_events WHERE kind = 'visit' AND at > now() - interval '30 days' GROUP BY 1, 2"),
      many("SELECT phone_key, max(at) AS at, bool_or(text ~* '^\\s*stop\\s*$') AS stop FROM inbound_messages WHERE at > now() - interval '30 days' GROUP BY 1"),
      many("SELECT lead_id, at FROM callbacks WHERE lead_id = ANY($1)", [ids]),
      many("SELECT lead_id, at, text FROM remarks WHERE lead_id = ANY($1) AND at > now() - interval '30 days'", [ids]),
      many("SELECT recipient FROM suppressions"),
    ]);
    const supSet = new Set(sup.map((s) => s.recipient));
    for (const s of active) {
      const L = leads[s.lead_id];
      if (!L) continue;
      const since = new Date(s.parked_at), p10 = last10(L.phone), mail = L.email.toLowerCase();
      let why = "";
      const rep = replies.find((r) => r.phone_key === p10 && r.at > since);
      if (rep && rep.stop) { await q("UPDATE nudges SET status = 'stopped', updated_at = now() WHERE lead_id = $1", [s.lead_id]); continue; }
      if (SC.closed.test(L.stage) || paid.has(L.id)) { await q("UPDATE nudges SET status = 'ended', updated_at = now() WHERE lead_id = $1", [s.lead_id]); continue; }
      if (supSet.has(mail) && supSet.has(p10)) { await q("UPDATE nudges SET status = 'skipped', note = 'unsubscribed', updated_at = now() WHERE lead_id = $1", [s.lead_id]); continue; }
      const e = enq.find((r) => r.lead_id === L.id && r.at > since);
      const v = visits.find((r) => ((p10 && r.phone_key === p10) || (mail && r.email === mail)) && r.at > since);
      const cb = cbs.find((r) => r.lead_id === L.id && r.at > since);
      const pr = rems.find((r) => r.lead_id === L.id && r.at > since && PROMISE.test(r.text) && !/^\S+ \d\d \w{3} · Auto-nudge/.test(r.text));
      if (rep) why = "replied on WhatsApp " + ddMMM(rep.at);
      else if (e) why = "enquired again " + ddMMM(e.at);
      else if (v) why = "came back to the website " + ddMMM(v.at);
      else if (cb) why = "a call-back time was set";
      else if (pr) why = "a note promises a call-back or decision";
      if (why) { await q("UPDATE nudges SET status = 'back', back_why = $2, back_at = $3, updated_at = now() WHERE lead_id = $1", [L.id, why, now]); s.status = "back"; back++; }
    }
  }
  // 3) send the next step, inside the sending window and the daily cap
  const h = now.getHours();
  if (h >= NUDGE.window[0] && h < NUDGE.window[1]) {
    const today = (await many("SELECT count(*)::int AS n FROM messages WHERE item LIKE 'Auto-nudge%' AND sent_at >= $1", [day0(now)]))[0].n;
    let budget = Math.min(NUDGE.perRun, NUDGE.perDay - today);
    const sup = new Set((await many("SELECT recipient FROM suppressions")).map((r) => r.recipient));
    for (const s of Object.values(by).filter((x) => x.status === "parked")) {
      if (budget <= 0) break;
      const L = leads[s.lead_id];
      if (!L) continue;
      let step = s.step + 1;
      if (step === 2 && !N.wa) step = 3;
      if (step > 3) { await q("UPDATE nudges SET status = 'done', updated_at = now() WHERE lead_id = $1", [L.id]); continue; }
      const dueAt = new Date(s.parked_at).getTime() + NUDGE.gapDays[step - 1] * DAY;
      if (now.getTime() < dueAt) continue;
      const kind = NUDGE.kinds[step - 1];
      const to = kind === "email" ? L.email.toLowerCase() : last10(L.phone);
      let status = "sent", why = "";
      if (!to || sup.has(to)) { status = "failed"; why = !to ? "no " + (kind === "email" ? "email" : "phone") : "unsubscribed"; }
      else {
        try {
          if (kind === "email") { const m = mail(L, step, rep); await mailer().send({ to: L.email, from: config().MAIL_FROM, subject: m.subject, html: m.html }); }
          else await whatsapp().template(L.phone, "lead_nudge_checkin", [firstName(L.name), courseName(L.tab)]);
        } catch (err) { status = "failed"; why = String(err.message || err).slice(0, 200); }
      }
      await tx(async (c) => {
        await c.query("INSERT INTO messages(lead_id, channel, recipient, item, status, why, sent_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
          [L.id, kind, to || "-", "Auto-nudge " + step, status, why, now]);
        await c.query("UPDATE nudges SET step = $2, last_at = $3, status = CASE WHEN $2 >= 3 THEN 'done' ELSE status END, updated_at = now() WHERE lead_id = $1", [L.id, step, now]);
        if (status === "sent") {
          const txt = `Auto-nudge ${step} sent (${kind === "email" ? "email" : "WhatsApp"})`;
          await c.query("INSERT INTO remarks(lead_id, at, text, by_name) VALUES ($1, $2, $3, 'Auto: nudge')", [L.id, now, "⚪ " + ddMMM(now) + " · " + txt]);
          await c.query("INSERT INTO activities(at, lead_id, lead_name, by_name, stage, remark, via, tab) VALUES ($1, $2, $3, 'Auto: nudge', $4, $5, 'Desk: nudge (auto)', $6)",
            [now, L.id, L.name, L.stage, txt, L.tab]);
        }
      });
      if (status === "sent") { sent++; budget--; }
    }
  }
  return { parked, back, sent };
}

/** what the Home panel and the lead panel show (x_nudge) */
export async function nudgeView(now = new Date()) {
  const S = await settings(), N = S.nudge;
  const [state, sentToday] = await Promise.all([
    many("SELECT n.*, l.name, l.tab FROM nudges n JOIN leads l ON l.id = n.lead_id WHERE n.status IN ('parked', 'done', 'back') ORDER BY n.parked_at DESC"),
    many("SELECT count(*)::int AS n FROM messages WHERE item LIKE 'Auto-nudge%' AND status = 'sent' AND sent_at >= $1", [day0(now)]),
  ]);
  let pending = [];
  if (!N.on || state.length < 5) { // when it is off, show who would be parked
    const [leads, act] = await Promise.all([loadLeads(), loadActivity()]);
    const T = touches(act), known = new Set(state.map((s) => s.lead_id));
    pending = candidates(leads, T, now, N.since).filter((c) => !known.has(c.L.id))
      .map((c) => ({ id: c.L.id, name: c.L.name, tab: c.L.tab, at: c.last.getTime(), step: 0, last: c.last.getTime(), calls: c.calls, pending: true, done: false, note: "" }));
  }
  const parked = state.filter((s) => s.status !== "back").map((s) => ({ id: s.lead_id, name: s.name, tab: s.tab, at: new Date(s.parked_at).getTime(), step: s.step,
    last: s.last_at ? new Date(s.last_at).getTime() : 0, calls: s.calls, pending: false, done: s.status === "done", note: s.note }));
  const back = state.filter((s) => s.status === "back").map((s) => ({ id: s.lead_id, name: s.name, tab: s.tab, at: new Date(s.back_at).getTime(), why: s.back_why }));
  return { on: !!N.on, wa: !!N.wa, steps: N.wa ? 3 : 2, at: now.getTime(), since: N.since, mail: true, parked: parked.concat(pending), back,
    sentToday: sentToday[0].n, backToday: back.filter((b) => b.at >= day0(now).getTime()).length };
}
