// Call-back reminders and 1:1 demo booking (port of SdXCalendar.gs). Google Calendar is replaced by the
// calendar_events table; the lead's invite is an .ics file sent by email.
import { brand } from "../brand.js";
import { one, many, tx } from "../db/pool.js";
import { config } from "../config.js";
import { mailer } from "../services/mail.js";
import { settings } from "./settings.js";
import { okEmail, esc, firstName } from "./text.js";
import { courseName } from "./cadence.js";
import { DAY3, MON3, hmUp, ddMMM, dayKey } from "./time.js";

export class SlotError extends Error { constructor(m) { super(m); this.status = 409; this.expose = true; } }

/** after a call save (inside its transaction): a call-back time becomes a 10-minute event; a closing outcome cancels open events */
export async function afterLogCalendar(c, { id, name, closing, cbAt, by }) {
  if (closing) { await c.query("UPDATE calendar_events SET status = 'cancelled' WHERE lead_id = $1 AND status = 'booked'", [id]); return; }
  if (!cbAt) return;
  await c.query("UPDATE calendar_events SET status = 'moved' WHERE lead_id = $1 AND kind = 'callback' AND status = 'booked'", [id]);
  await c.query("INSERT INTO calendar_events(lead_id, kind, start_at, end_at, title, created_by) VALUES ($1, 'callback', $2, $3, $4, $5)",
    [id, cbAt, new Date(cbAt.getTime() + 10 * 60000), "Call back " + name, by]);
}

const dayLbl = (d) => DAY3[d.getDay()] + " " + d.getDate() + " " + MON3[d.getMonth()];
const slotLbl = (d) => hmUp(d);
export const whenLbl = (d) => dayLbl(d) + ", " + hmUp(d);

/** free 30-minute slots for the next working days (lead must have at least 2 h notice; busy times excluded) */
export async function demoSlots(leadId, now = new Date()) {
  const S = await settings(), B = brand(), D = S.demo;
  const mins = D.minutes || 30, [h0, h1] = D.hours || [11, 19];
  const end = new Date(now.getTime() + 14 * 86400000);
  const busy = await many("SELECT start_at, end_at FROM calendar_events WHERE status = 'booked' AND start_at < $2 AND end_at > $1", [now, end]);
  const booked = leadId ? await one("SELECT id, start_at FROM calendar_events WHERE lead_id = $1 AND kind = 'demo' AND status = 'booked' AND start_at > now()", [leadId]) : null;
  const days = [];
  for (let d = new Date(now.getFullYear(), now.getMonth(), now.getDate()); days.length < (D.days || 5) && d < end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    if (!B.shift.days.includes(d.getDay())) continue;
    const slots = [];
    for (let m = h0 * 60; m + mins <= h1 * 60; m += mins) {
      const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(m / 60), m % 60), e = new Date(s.getTime() + mins * 60000);
      if (s.getTime() < now.getTime() + (D.leadMinH || 2) * 3600000) continue;
      if (busy.some((b) => b.start_at < e && b.end_at > s && !(booked && b.start_at.getTime() === booked.start_at.getTime()))) continue;
      slots.push({ t: s.getTime(), label: slotLbl(s) });
    }
    days.push({ key: dayKey(d), label: dayLbl(d), slots });
  }
  return { minutes: mins, hours: [h0, h1], tz: B.tzLabel, days, link: !!B.links.meeting, live: !!S.writes, booked: booked ? { label: whenLbl(booked.start_at), t: booked.start_at.getTime() } : null };
}

export function ics({ uid, start, end, title, description, location, organizer, attendee }) {
  const f = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const line = (s) => String(s).replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Sales Desk//Demo booking//EN", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:" + uid, "DTSTAMP:" + f(new Date()),
    "DTSTART:" + f(start), "DTEND:" + f(end), "SUMMARY:" + line(title), "DESCRIPTION:" + line(description), "LOCATION:" + line(location),
    "ORGANIZER:mailto:" + organizer, "ATTENDEE;RSVP=TRUE:mailto:" + attendee, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}

/** book (or move) the lead's 1:1 demo. b: { id, tab, start (ms), email } */
export async function bookDemo(b, user, now = new Date()) {
  const B = brand(), S = await settings();
  const id = String(b.id || "");
  const lead = await one("SELECT id, name, email, tab, stage FROM leads WHERE id = $1", [id]);
  if (!lead) throw new SlotError("Lead not found.");
  const email = String(b.email || "").trim() || lead.email;
  if (!email || !okEmail(email)) throw Object.assign(new Error("Type the lead's email: the calendar invite goes there."), { status: 400, expose: true });
  if (!B.links.meeting) throw Object.assign(new Error("The demo meeting link is not set yet."), { status: 400, expose: true });
  const start = new Date(Number(b.start));
  const free = await demoSlots(id, now);
  const slot = free.days.flatMap((d) => d.slots).find((s) => s.t === start.getTime());
  if (!slot) throw new SlotError("That time is no longer free. Pick a time from the list.");
  const end = new Date(start.getTime() + free.minutes * 60000), when = whenLbl(start), course = courseName(b.tab || lead.tab);
  const title = `1:1 demo: ${course} with ${firstName(lead.name, "lead")}`;
  if (!S.writes) return { practice: true, why: "Practice mode: nothing was booked and no invite was sent.", start: start.getTime(), when, link: B.links.meeting, title, email, hosts: [user.name] };
  const out = await tx(async (c) => {
    const prev = (await c.query("SELECT id FROM calendar_events WHERE lead_id = $1 AND kind = 'demo' AND status = 'booked' FOR UPDATE", [id])).rows[0];
    // the slot is re-checked under the lock: two people booking the same minute get one booking and one "no longer free"
    const clash = (await c.query("SELECT 1 FROM calendar_events WHERE status = 'booked' AND start_at < $2 AND end_at > $1 AND lead_id <> $3 LIMIT 1", [start, end, id])).rows[0];
    if (clash) throw new SlotError("That time is no longer free. Pick a time from the list.");
    if (prev) await c.query("UPDATE calendar_events SET status = 'moved' WHERE id = $1", [prev.id]);
    const ev = (await c.query("INSERT INTO calendar_events(lead_id, kind, start_at, end_at, title, email, created_by) VALUES ($1, 'demo', $2, $3, $4, $5, $6) RETURNING id",
      [id, start, end, title, email, user.name])).rows[0];
    const remark = "⚪ " + ddMMM(now) + " · 1:1 demo " + (prev ? "moved to " : "booked for ") + when;
    const stage = /^(new|contacted|not reachable|interested)$/i.test(lead.stage || "New") ? (B.stages.find((s) => /demo/i.test(s)) || lead.stage) : lead.stage;
    await c.query("INSERT INTO remarks(lead_id, at, text, by_name) VALUES ($1, $2, $3, $4)", [id, now, remark, user.name]);
    await c.query("UPDATE leads SET stage = $2, email = CASE WHEN email = '' THEN $3 ELSE email END, updated_at = now() WHERE id = $1", [id, stage, email]);
    await c.query("INSERT INTO activities(at, lead_id, lead_name, by_name, user_id, stage, remark, via, tab, outcome) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Desk: demo', $8, 'update')",
      [now, id, lead.name, user.name + " (desk)", user.id || null, stage, remark.replace(/^⚪ \d\d \w{3} · /, ""), b.tab || lead.tab]);
    return { eventId: ev.id, moved: !!prev, remark, stage };
  });
  const c = config();
  await mailer().send({
    to: email, from: c.MAIL_FROM, subject: `${title}: ${when} (${B.tzLabel})`,
    html: `<p>Hi ${esc(firstName(lead.name))},</p><p>Your free 1:1 walkthrough of <b>${esc(course)}</b> is ${out.moved ? "moved to" : "booked for"} <b>${esc(when)} (${esc(B.tzLabel)})</b>, ${free.minutes} minutes.</p><p>Join here at that time: <a href="${esc(B.links.meeting)}">${esc(B.links.meeting)}</a></p><p>– ${esc(user.name)}, ${esc(B.name)}</p>`,
    icalEvent: { method: "REQUEST", filename: "demo.ics", content: ics({ uid: "demo-" + out.eventId + "@sales-desk", start, end, title, description: "Join: " + B.links.meeting, location: B.links.meeting, organizer: B.supportEmail, attendee: email }) },
  }).catch(() => {});
  return { practice: false, start: start.getTime(), when, link: B.links.meeting, title, email, hosts: [user.name], remark: out.remark, stage: out.stage, moved: out.moved, eventId: out.eventId };
}
