// Every scheduled job, with its cron (team time zone). These replace the Apps Script time triggers:
//   snapshot      every 10 min  SalesCadence scTick: rebuild the call list, add webinar attendees, SLA alert mail, phone push
//   call-mails    every 10 min  CallOutcomeMails: intro / missed-call / recap mails and WhatsApp after a call
//   nudges        hourly        SdXNudge: 3 automatic messages for leads called 3 times with no answer
//   payments      every 15 min  SdXPaid: write online payments to their leads (the webhook also does it at once)
//   recordings    every 10 min  RecordingsMatcher: match recordings dropped into the inbox to leads
//   daily-report  09:00         the manager's morning report about yesterday
//   day-end       22:00         the end-of-shift report about today
//   cleanup       03:30         expired sessions, idempotency keys, rate-limit rows, old job runs, abandoned uploads
import { brand } from "../brand.js";
import { config } from "../config.js";
import { many, one, q } from "../db/pool.js";
import { mailer } from "../services/mail.js";
import { storage } from "../services/storage.js";
import { settings } from "../domain/settings.js";
import { repName } from "../domain/data.js";
import { rebuildSnapshot, callbacks } from "../domain/snapshot.js";
import { sendPush } from "../domain/push.js";
import { addLead } from "../domain/log.js";
import { runCallMails } from "../domain/callMails.js";
import { runNudges } from "../domain/nudge.js";
import { writePayments } from "../domain/paid.js";
import { runMatcher } from "../domain/recordings.js";
import { dailyReport, dayEndReport } from "../domain/reports.js";
import { inWork, fmt, dayKey } from "../domain/time.js";
import { esc } from "../domain/text.js";

/** scAlert_: one mail listing the leads past their response time, each lead+reason once a week, only in the shift */
export async function sendAlerts(B, tag = "") {
  const to = config().ALERT_TO;
  if (!to.length || !inWork(B.now)) return 0;
  await q("DELETE FROM sent_keys WHERE kind = 'alert' AND at < now() - interval '7 days'");
  const fresh = [];
  for (const a of B.alerts) {
    const ins = await one("INSERT INTO sent_keys(key, kind) VALUES ($1, 'alert') ON CONFLICT DO NOTHING RETURNING key", ["alert|" + a.key]);
    if (ins) fresh.push(a);
  }
  if (!fresh.length) return 0;
  const li = fresh.map((a) => `<li><b>${esc(a.L.name)}</b> (${esc(a.L.id)}, ${esc(a.L.tab)}, ${esc(a.L.phone)}): ${esc(a.text)}. Due ${esc(fmt(a.due))}.</li>`).join("");
  await mailer().send({ to: to.join(","), from: brand().alertsFrom,
    subject: `${tag}Call now: ${fresh.length} lead${fresh.length > 1 ? "s" : ""} past the response time`,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px"><p>These leads are waiting:</p><ul>${li}</ul><p>Open the <b>Calls</b> list in the ${esc(brand().appName)} for the full list.</p></div>` });
  return fresh.length;
}

/** scAttendeesAdd_: webinar attendees who are not in the CRM yet are added as leads, each once (15 per run) */
export async function addAttendees(B) {
  const b = brand(), added = [];
  const courseFor = (x) => {
    if (x.course && b.addCourses.includes(x.course)) return x.course;
    const byTab = b.courseByTab[x.web];
    if (byTab) return byTab.tab;
    const hit = b.courses.find((c) => c.match && new RegExp(c.match, "i").test(x.web));
    return hit ? hit.tab : "";
  };
  for (const x of (B.toAdd || []).slice(0, 15)) {
    const seen = await one("INSERT INTO sent_keys(key, kind) VALUES ($1, 'att_add') ON CONFLICT DO NOTHING RETURNING key", ["att|" + x.key]);
    if (!seen) continue;
    const course = courseFor(x);
    if (!course) continue;
    try {
      const out = await addLead({ name: x.name, phone: x.phone.startsWith("+") ? x.phone : "+" + x.phone, email: x.email, course, note: x.note, by: "Webinar list" },
        { id: null, name: "Webinar list" }, { source: "Webinar" });
      if (out.saved) { added.push(out.id); await q("UPDATE webinar_attendees SET lead_id = $1 WHERE id = $2", [out.id, x.rowId]); }
      else if (out.duplicate) await q("UPDATE webinar_attendees SET lead_id = $1 WHERE id = $2", [out.id, x.rowId]);
    } catch { /* a bad row stays marked as seen; the manager sees it in the attendee list */ }
  }
  return added.length;
}

async function storeReport(kind, day, r) {
  const S = await settings(), to = config().REPORT_TO;
  const row = await one(`INSERT INTO reports(kind, day, subject, flags, html, sent_to) VALUES ($1, $2, $3, $4::jsonb, $5, $6)
    ON CONFLICT (kind, day) DO NOTHING RETURNING id`, [kind, day, r.subject, JSON.stringify(r.flags || []), r.html, to.join(",")]);
  if (!row) return { already: true }; // one report per day, even if the job runs twice
  const on = kind === "daily" ? S.reports.daily : S.reports.dayEnd;
  if (on && to.length) await mailer().send({ to: to.join(","), from: brand().alertsFrom, subject: r.subject, html: r.html });
  return { id: row.id, mailed: on && to.length > 0 };
}

export const JOBS = {
  snapshot: { cron: "*/10 * * * *", runOnStart: true, async run(now) {
    const S = await settings();
    if (S.mode === "off") return { off: true };
    const { B, snap } = await rebuildSnapshot(now);
    const added = S.writes ? await addAttendees(B) : 0;
    const alerts = S.alerts ? await sendAlerts(B, S.mode === "live" ? "" : "[TEST] ") : 0;
    snap.cb = await callbacks();
    const push = await sendPush(B, snap, now);
    return { rows: snap.q.length, leads: snap.all.length, added, alerts, push: push.sent || 0 };
  } },
  "call-mails": { cron: "*/10 * * * *", run: async (now) => runCallMails(now, await repName()) },
  nudges: { cron: "5 * * * *", run: async (now) => runNudges(now, await repName()) },
  payments: { cron: "*/15 * * * *", run: async () => ({ written: await writePayments() }) },
  recordings: { cron: "*/10 * * * *", run: () => runMatcher() },
  "daily-report": { cron: "0 9 * * *", async run(now) {
    const r = await dailyReport(now, 1);
    return { day: r.day, flags: (r.flags || []).length, ...(await storeReport("daily", r.day, r)) };
  } },
  "day-end": { cron: "0 22 * * *", async run(now) {
    const r = await dayEndReport(now);
    return { day: r.day || dayKey(now), calls: r.calls, ...(await storeReport("day_end", r.day || dayKey(now), r)) };
  } },
  cleanup: { cron: "30 3 * * *", async run() {
    const out = {};
    out.sessions = (await q("DELETE FROM sessions WHERE expires_at < now()")).rowCount;
    out.idempotency = (await q("DELETE FROM idempotency_keys WHERE created_at < now() - interval '1 day'")).rowCount;
    out.rate = (await q("DELETE FROM rate_events WHERE at < now() - interval '1 day'")).rowCount;
    out.jobRuns = (await q("DELETE FROM job_runs WHERE started_at < now() - interval '30 days'")).rowCount;
    const stale = await many(`SELECT u.uid, u.s3_upload_id, r.s3_key, r.id FROM upload_sessions u JOIN recordings r ON r.id = u.recording_id WHERE u.expires_at < now()`);
    for (const s of stale) {
      await storage().abort(s.s3_key, s.s3_upload_id);
      await q("DELETE FROM recordings WHERE id = $1 AND status = 'uploading'", [s.id]);
      await q("DELETE FROM upload_sessions WHERE uid = $1", [s.uid]);
    }
    out.uploads = stale.length;
    return out;
  } },
};
