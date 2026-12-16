// Synthetic demo data for the fictional "Brightpath Academy": two users and a few hundred leads with calls, remarks,
// follow-ups, call-backs, webinar attendees, website signals, payments, campaigns, nudges, recordings and demo bookings,
// all dated relative to now so every screen looks alive on the first run. Every name, phone and email is made up
// (phones are in fake ranges, emails use example.com). Deterministic: the same seed gives the same people.
//   node scripts/seed.js            seeds only an empty database
//   node scripts/seed.js --reset    wipes the data tables first
import { pathToFileURL } from "node:url";
import { brand } from "../src/brand.js";
import { db, q, one, tx, closeDb } from "../src/db/pool.js";
import { hashPassword } from "../src/http/auth.js";
import { fileNotes } from "../src/domain/assistant.js";
import { storage } from "../src/services/storage.js";
import { ddMMM, hm, toYmd, addDays, day0 } from "../src/domain/time.js";

export const DEMO_USERS = [
  { username: "asha", name: "Asha Verma", role: "sales", password: process.env.SEED_SALES_PASSWORD || "Desk-demo-2026" },
  { username: "neha", name: "Neha Kapoor", role: "manager", password: process.env.SEED_MANAGER_PASSWORD || "Manager-demo-2026" },
];

let seed = 20261216;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const weighted = (pairs) => { const t = pairs.reduce((s, p) => s + p[1], 0); let r = rnd() * t; for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; } return pairs[0][0]; };

const FIRST = ["Aarav", "Vivaan", "Aditya", "Arjun", "Reyansh", "Ishaan", "Kabir", "Rohan", "Karan", "Siddharth", "Nikhil", "Pranav", "Varun", "Yash", "Harsh", "Manish",
  "Anika", "Diya", "Ishita", "Kavya", "Meera", "Priya", "Riya", "Sneha", "Tanvi", "Pooja", "Nandini", "Shreya", "Aditi", "Divya", "Lakshmi", "Farah", "Zoya", "Sana",
  "Imran", "Faizan", "Gurpreet", "Harleen", "Joseph", "Maria", "Thomas", "Anjali", "Deepak", "Suresh", "Ramesh", "Lavanya", "Bhavna", "Chetan", "Gaurav", "Tarun"];
const LAST = ["Sharma", "Iyer", "Nair", "Reddy", "Patel", "Shah", "Gupta", "Menon", "Rao", "Kulkarni", "Joshi", "Das", "Bose", "Chatterjee", "Pillai", "Fernandes",
  "Khan", "Qureshi", "Singh", "Gill", "Mathew", "Thomas", "Agarwal", "Bansal", "Mishra", "Pandey", "Saxena", "Bhatt", "Desai", "Hegde"];
const CITIES = ["Pune", "Bengaluru", "Hyderabad", "Chennai", "Mumbai", "Delhi", "Noida", "Gurugram", "Kochi", "Jaipur", "Indore", "Lucknow", "Ahmedabad", "Kolkata", "Nagpur"];
const ABROAD = [["United States", "+1 415 555 01", "San Jose"], ["United Kingdom", "+44 7700 9000", "Leeds"], ["United Arab Emirates", "+971 50 555 0", "Dubai"], ["Canada", "+1 647 555 01", "Toronto"]];
const SOURCES = ["Website form", "Meta lead form", "Google ad", "Instagram", "Referral", "YouTube", "Webinar registration", "WhatsApp"];
const WORRIES = ["fee is high, wants EMI", "timing clashes with office on Saturday", "not sure about coding", "wants to talk to parents first", "asked about placement support",
  "comparing with another institute", "wants a demo class first", "asked if recordings are available", "asked about the certificate"];
const NEXT = ["send fee and payment link", "send syllabus PDF", "book a 1:1 demo", "call back to close", "invite to the webinar", "waiting for their reply"];
const GOALS = ["move into an AI role", "switch from testing to data", "get a first job in tech", "grow in current role", "freelance projects", "move abroad"];

const sql = (text, params) => q(text, params);

async function wipe() {
  await sql(`TRUNCATE users, sessions, settings, leads, enquiries, remarks, activities, callbacks, webinar_attendees, web_events, payments,
    campaigns, messages, suppressions, call_mails, nudges, push_subscriptions, sent_keys, recordings, upload_sessions, calendar_events, queue_snapshots,
    reports, kb_notes, idempotency_keys, inbound_messages, rate_events, job_runs RESTART IDENTITY CASCADE`);
  await sql("ALTER SEQUENCE lead_no_seq RESTART WITH 1001");
}

/** a time on day d (days ago) inside the shift, before now */
function shiftTime(now, daysAgo, B) {
  const d = addDays(day0(now), -daysAgo), [sh] = B.shift.start, [eh] = B.shift.end;
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), int(sh, eh - 1), int(0, 59));
  return t > now ? new Date(now.getTime() - int(5, 90) * 60000) : t;
}
/** a tiny silent MP3 (about 1 s), so the recording links really play */
function silentMp3() {
  const frame = Buffer.alloc(417); frame[0] = 0xff; frame[1] = 0xfb; frame[2] = 0x90; frame[3] = 0x64;
  return Buffer.concat(Array.from({ length: 38 }, () => frame));
}

export async function seedDemo({ reset = false, log = console } = {}) {
  const B = brand(), now = new Date();
  if (reset) await wipe();
  const have = await one("SELECT count(*)::int AS n FROM users");
  if (have.n > 0) { log.info("seed: users exist, nothing to do (use --reset to start again)"); return { skipped: true }; }

  // ---------------------------------------------------------------- users, settings, knowledge base
  const users = {};
  for (const u of DEMO_USERS) {
    users[u.role] = (await one("INSERT INTO users(username, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id, name",
      [u.username, u.name, u.role, await hashPassword(u.password)]));
  }
  const rep = users.sales.name, by = rep + " (desk)";
  await sql("INSERT INTO settings(key, value) VALUES ('writes', 'true'), ('mode', '\"live\"'), ('nudge', $1::jsonb)", [JSON.stringify({ on: true, wa: true, since: toYmd(addDays(now, -40)) })]);
  for (const n of fileNotes()) await sql("INSERT INTO kb_notes(id, title, tags, text, as_of, confidence) VALUES ($1, $2, $3, $4, $5, $6)", [n.id, n.title, n.tags || [], n.text, n.asOf || null, n.confidence || "high"]);

  // ---------------------------------------------------------------- leads
  const courseTabs = B.courses.map((c) => [c.tab, c.key === "AIE" ? 30 : c.key === "DS" ? 22 : 10]);
  const webinarTabs = B.courses.flatMap((c) => c.webinarTabs);
  const leads = [];
  const usedPhones = new Set();
  const N = 240;
  for (let i = 0; i < N; i++) {
    const first = pick(FIRST), last = pick(LAST), abroad = chance(0.09) ? pick(ABROAD) : null;
    let phone;
    do { phone = abroad ? abroad[1] + String(int(10, 99)) : "+91 " + pick(["98", "97", "96", "93", "90", "88", "79", "70"]) + String(int(100, 999)) + " " + String(int(10000, 99999)); }
    while (usedPhones.has(phone.replace(/\D/g, "").slice(-10)));
    usedPhones.add(phone.replace(/\D/g, "").slice(-10));
    // age: a few brand new today (speed-to-lead), most in the last 6 weeks
    const ageDays = i < 9 ? 0 : i < 20 ? int(1, 2) : int(3, 45);
    const created = ageDays === 0 ? new Date(now.getTime() - int(6, 200) * 60000) : shiftTime(now, ageDays, B);
    const tab = i % 11 === 0 && webinarTabs.length ? pick(webinarTabs) : weighted(courseTabs);
    const stage = ageDays === 0 ? "New" : weighted([["New", 18], ["Contacted", 22], ["Not reachable", 16], ["Interested", 14], ["Demo booked", 5], ["Payment pending", 6], ["Bought", 8], ["Will not buy", 11]]);
    leads.push({ i, name: first + " " + last, phone, email: chance(0.85) ? `${first}.${last}${int(1, 99)}@example.com`.toLowerCase() : "", city: abroad ? abroad[2] : pick(CITIES),
      country: abroad ? abroad[0] : chance(0.7) ? B.country : "", source: tab.startsWith("Webinar") ? "Webinar registration" : pick(SOURCES), tab, stage, created, ageDays,
      demo: chance(0.12), grade: "", lost: "", follow: null, deal: null });
  }

  const ids = [];
  await tx(async (c) => {
    for (const L of leads) {
      const id = "L" + (await c.query("SELECT nextval('lead_no_seq') AS n")).rows[0].n;
      L.id = id; ids.push(id);
      await c.query(`INSERT INTO leads(id, name, phone, email, city, country, source, tab, stage, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [id, L.name, L.phone, L.email, L.city, L.country, L.source, L.tab, L.stage, L.created]);
      const course = B.courseNames[L.tab] || L.tab;
      await c.query("INSERT INTO enquiries(lead_id, tab, at, text) VALUES ($1, $2, $3, $4)", [id, L.tab, L.created, `${L.source}: ${course} enquiry`]);
      if (L.demo) await c.query("INSERT INTO enquiries(lead_id, tab, at, text) VALUES ($1, $2, $3, $4)", [id, L.tab, new Date(L.created.getTime() + 60000), "Demo request from the website"]);
      if (chance(0.15) && L.ageDays > 3) {
        const other = weighted(courseTabs), at = shiftTime(now, int(0, Math.min(3, L.ageDays - 1)), B);
        await c.query("INSERT INTO enquiries(lead_id, tab, at, text) VALUES ($1, $2, $3, $4)", [id, other, at, `Website form: ${B.courseNames[other] || other} enquiry (came back)`]);
      }
    }
  });

  // ---------------------------------------------------------------- calls, remarks, follow-ups (the history the call list is built from)
  const act = [], rem = [];
  const addCall = (L, at, outcome, extra = "") => {
    let text;
    if (outcome === "no_answer") text = "Called, no answer (" + hm(at) + ")" + (chance(0.5) ? ", sent the missed-call WhatsApp" : "");
    else if (outcome === "busy") text = "Called, busy: asked to call back (" + hm(at) + ")";
    else if (outcome === "spoke") {
      const who = chance(0.6) ? "working professional, " + int(1, 12) + " yrs experience" : "student";
      text = `Spoke: ${who}, budget ${pick(["can pay in full", "wants EMI", "has a tight budget", "company may pay"])}, goal: ${pick(GOALS)}. ${pick(WORRIES)}. next: ${extra || pick(NEXT)}`;
    } else text = extra;
    act.push([at, L.id, L.name, by, users.sales.id, L.stage, L.grade, text, L.follow, "", "Desk: " + outcome, L.tab, outcome === "note" ? "" : "Outbound", outcome]);
    rem.push([L.id, at, "⚪ " + ddMMM(at) + " · " + text, rep]);
  };
  for (const L of leads) {
    if (L.stage === "New") continue;
    const calls = L.stage === "Not reachable" ? int(1, 4) : int(1, 3);
    const days = [...new Set(Array.from({ length: calls }, () => int(0, Math.max(0, Math.min(L.ageDays - 1, 20)))))].sort((a, b) => b - a);
    for (const d of days) {
      const at = shiftTime(now, d, B);
      if (at < L.created) continue;
      const reached = !/not reachable/i.test(L.stage) && (d === days[days.length - 1] || chance(0.3));
      addCall(L, at, reached ? "spoke" : chance(0.85) ? "no_answer" : "busy");
    }
    if (/interested|demo|payment|contacted/i.test(L.stage)) L.grade = weighted([["Hot", /payment|demo/i.test(L.stage) ? 6 : 2], ["Warm", 4], ["Cold", 2]]);
    if (L.stage === "Will not buy") L.lost = pick(B.lostReasons.filter((r) => r !== "Other"));
    if (!/bought|will not buy/i.test(L.stage)) L.follow = toYmd(addDays(now, int(-3, 6)));
    if (L.stage === "Payment pending") L.deal = Number(String((B.courseByTab[L.tab] || B.courses[0]).fee.IN || "0").replace(/\D/g, "")) || null;
    const last = act.filter((a) => a[1] === L.id).map((a) => a[0]).sort((a, b) => b - a)[0];
    await sql("UPDATE leads SET grade = $2, lost_reason = $3, follow_up = $4, deal_value = $5, last_contacted = $6 WHERE id = $1", [L.id, L.grade, L.lost, L.follow, L.deal, last || null]);
  }
  // a few leads called 3 times with no answer: what the auto-nudges pick up
  const unreach = leads.filter((L) => L.stage === "Not reachable" && L.ageDays > 8).slice(0, 8);
  for (const L of unreach) for (let k = 0; k < 3 - act.filter((a) => a[1] === L.id).length; k++) addCall(L, shiftTime(now, int(4, 8), B), "no_answer");
  await tx(async (c) => {
    for (const a of act) await c.query(`INSERT INTO activities(at, lead_id, lead_name, by_name, user_id, stage, grade, remark, follow_up, rec, via, tab, call_type, outcome)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`, a);
    for (const r of rem) await c.query("INSERT INTO remarks(lead_id, at, text, by_name) VALUES ($1, $2, $3, $4)", r);
  });

  // call-backs the rep promised for later today and tomorrow
  const open = leads.filter((L) => /contacted|interested|payment/i.test(L.stage));
  for (const [k, L] of open.slice(0, 4).entries()) {
    const at = new Date(now.getTime() + (k < 2 ? (k + 1) * 50 : 60 * 22 + k * 30) * 60000);
    await sql("INSERT INTO callbacks(lead_id, at) VALUES ($1, $2) ON CONFLICT (lead_id) DO UPDATE SET at = EXCLUDED.at", [L.id, at]);
    await sql("UPDATE leads SET follow_up = $2 WHERE id = $1", [L.id, toYmd(at)]);
  }

  // ---------------------------------------------------------------- webinar attendees (the Webinar Follow-ups list)
  const wTab = webinarTabs[0] || B.courses[0].tab, wAt = new Date(addDays(day0(now), -1).getTime() + 20 * 3600000);
  const SAID = ["Asked how the projects are reviewed", "Wants to know the batch timings", "Asked about EMI", "Stayed for the whole Q&A", "Asked if beginners can join", "Shared their LinkedIn", ""];
  const attendees = leads.filter((L) => L.stage !== "Bought" && L.ageDays > 2).slice(10, 32);
  for (const [k, L] of attendees.entries()) {
    const level = Math.min(5, 1 + Math.floor(k / 4));
    await sql(`INSERT INTO webinar_attendees(webinar, webinar_at, lead_id, name, phone, email, course, level, rank, minutes, said, cared, match, first_seen)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'high', $13)`,
    [wTab, wAt, L.id, L.name, L.phone, L.email, L.tab, level, k + 1, Math.max(8, 95 - k * 4), pick(SAID), pick(["career switch", "projects", "fees", "timings", ""]), new Date(wAt.getTime() + 2 * 3600000)]);
  }
  for (let k = 0; k < 3; k++) { // attendees not in the CRM yet: the worker adds them as leads on its first run
    const nm = pick(FIRST) + " " + pick(LAST), ph = "+91 99" + int(100, 999) + " " + int(10000, 99999);
    await sql(`INSERT INTO webinar_attendees(webinar, webinar_at, name, phone, email, course, level, rank, minutes, said, match, first_seen) VALUES ($1, $2, $3, $4, $5, $6, 2, $7, 70, 'Asked about the next batch', 'high', $8)`,
      [wTab, wAt, nm, ph, nm.toLowerCase().replace(" ", ".") + "@example.com", "", 30 + k, new Date(wAt.getTime() + 2 * 3600000)]);
  }

  // ---------------------------------------------------------------- website signals: pressed Pay but did not pay, came back 3 times
  const hot = leads.filter((L) => /interested|payment/i.test(L.stage));
  for (const L of hot.slice(0, 2)) {
    const course = B.courseNames[L.tab] || L.tab, fee = (B.courseByTab[L.tab] || B.courses[0]).fee.IN || "";
    await sql("INSERT INTO web_events(at, kind, what, phone, email, name, course, total) VALUES ($1, 'checkout', 'Typed details', $2, $3, $4, $5, $6)", [new Date(now.getTime() - 52 * 60000), L.phone, L.email, L.name, course, fee]);
    await sql("INSERT INTO web_events(at, kind, what, phone, email, name, course, total) VALUES ($1, 'checkout', 'Pressed Pay', $2, $3, $4, $5, $6)", [new Date(now.getTime() - 47 * 60000), L.phone, L.email, L.name, course, fee]);
  }
  for (const L of hot.slice(2, 4)) for (let d = 2; d >= 0; d--) {
    await sql("INSERT INTO web_events(at, kind, what, phone, email, name, course, visits) VALUES ($1, 'visit', $2, $3, $4, $5, $6, $7)",
      [new Date(now.getTime() - (d * 20 + 2) * 3600000), pick(["fees page", "syllabus page", "course page"]), L.phone, L.email, L.name, B.courseNames[L.tab] || L.tab, 3 - d + 1]);
  }

  // ---------------------------------------------------------------- online payments (webhook data), most matched to leads
  const payers = leads.filter((L) => L.stage === "Payment pending").slice(0, 4);
  for (const [k, L] of payers.entries()) {
    const c0 = B.courseByTab[L.tab] || B.courses[0], abroad = L.country && L.country !== B.country && c0.fee.US;
    await sql("INSERT INTO payments(id, at, name, phone, email, amount, currency, course) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      ["pay_demo_" + (k + 1), new Date(now.getTime() - (k * 30 + 3) * 3600000), L.name, L.phone, L.email,
        Number(String(abroad ? c0.fee.US : c0.fee.IN).replace(/[^\d]/g, "")), abroad ? "USD" : "INR", c0.name]);
  }
  await sql("INSERT INTO payments(id, at, name, phone, email, amount, currency, course) VALUES ('pay_demo_9', $1, 'Ritika Sen', '+91 98000 11223', 'ritika.sen@example.com', 22000, 'INR', 'Data Analytics with Power BI')",
    [new Date(now.getTime() - 26 * 3600000)]);
  const { writePayments } = await import("../src/domain/paid.js");
  await writePayments();

  // ---------------------------------------------------------------- campaigns and their messages
  const camp = async (kind, title, sub, url) => (await one("INSERT INTO campaigns(kind, title, sub, url, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id", [kind, title, sub, url, addDays(now, -21)])).id;
  const cE1 = await camp("email", "Webinar invite: " + (B.webinars[0] ? B.webinars[0].title : "Free webinar"), "Invite, reminder and recording to all open leads", "");
  const cE2 = await camp("email", B.offer ? B.offer.label + " reminders" : "Offer reminders", "Course leads who asked about the fee", "");
  const cW1 = await camp("whatsapp", "Webinar reminders", "Approved template, sent 1 day and 1 hour before", "");
  const cW2 = await camp("whatsapp", "Batch starting soon", "Leads who spoke to sales in the last 30 days", "");
  const msgs = [];
  const ladder = (ch) => ch === "email" ? weighted([["sent", 10], ["delivered", 30], ["opened", 35], ["clicked", 15], ["failed", 3]]) : weighted([["sent", 8], ["delivered", 35], ["read", 50], ["failed", 6]]);
  const send = (cid, ch, item, pool, daysAgo, n) => {
    for (const L of pool.slice(0, n)) {
      const at = shiftTime(now, daysAgo, B), st = ladder(ch);
      msgs.push([cid, L.id, ch, ch === "email" ? L.email || L.phone : L.phone, item, st, st === "failed" ? (ch === "email" ? "Mailbox full" : "Not a WhatsApp number") : "", at]);
    }
  };
  const mailable = leads.filter((L) => L.email && L.stage !== "Bought");
  send(cE1, "email", "Invite", mailable.slice(0, 80), 12, 80);
  send(cE1, "email", "Reminder (2 days before)", mailable.slice(0, 70), 4, 70);
  send(cE2, "email", "Offer reminder 1", mailable.slice(40, 100), 9, 60);
  send(cW1, "whatsapp", "webinar_reminder_1d", leads.slice(0, 60), 2, 60);
  send(cW1, "whatsapp", "webinar_reminder_1h", leads.slice(0, 55), 1, 55);
  send(cW2, "whatsapp", "batch_starting_soon", leads.slice(60, 100), 6, 40);
  await tx(async (c) => {
    for (const m of msgs) await c.query("INSERT INTO messages(campaign_id, lead_id, channel, recipient, item, status, why, sent_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)", m);
    for (const L of mailable.slice(0, 50)) await c.query("INSERT INTO messages(campaign_id, lead_id, channel, recipient, item, status, scheduled_at) VALUES ($1, $2, 'email', $3, 'Recording + next steps', 'scheduled', $4)",
      [cE1, L.id, L.email, new Date(day0(addDays(now, 2)).getTime() + 9.5 * 3600000)]);
    for (const L of leads.slice(100, 130)) await c.query("INSERT INTO messages(campaign_id, lead_id, channel, recipient, item, status, scheduled_at) VALUES ($1, $2, 'whatsapp', $3, 'batch_starting_soon', 'scheduled', $4)",
      [cW2, L.id, L.phone, new Date(day0(addDays(now, 1)).getTime() + 11 * 3600000)]);
  });
  await sql("INSERT INTO suppressions(recipient, reason) VALUES ($1, 'bounced'), ($2, 'said STOP')", [mailable[5].email, mailable[6].phone.replace(/\D/g, "")]);

  // ---------------------------------------------------------------- auto-nudges: parked leads, one who came back
  for (const [k, L] of unreach.slice(0, 5).entries()) {
    const status = k === 0 ? "back" : "parked";
    await sql(`INSERT INTO nudges(lead_id, status, step, parked_at, last_at, calls, back_why, back_at) VALUES ($1, $2, $3, $4, $5, 3, $6, $7)`,
      [L.id, status, Math.min(3, k + 1), addDays(now, -(k + 2)), addDays(now, -1), status === "back" ? "replied on WhatsApp" : "", status === "back" ? new Date(now.getTime() - 35 * 60000) : null]);
    for (let s = 1; s <= Math.min(3, k + 1); s++) {
      await sql("INSERT INTO messages(lead_id, channel, recipient, item, status, sent_at) VALUES ($1, $2, $3, $4, 'delivered', $5)",
        [L.id, s === 2 ? "whatsapp" : "email", s === 2 ? L.phone : L.email || L.phone, "Auto-nudge " + s, addDays(now, -(k + 2) + s)]);
    }
  }
  if (unreach[0]) await sql("INSERT INTO inbound_messages(at, phone, text, wa_id) VALUES ($1, $2, 'Hi, sorry I missed your calls. Can you call after 6?', 'wamid.demo1')", [new Date(now.getTime() - 35 * 60000), unreach[0].phone]);

  // ---------------------------------------------------------------- call-outcome mails waiting for the manager's OK
  const spokeToday = act.filter((a) => a[13] === "spoke").slice(-6);
  for (const [k, a] of spokeToday.entries()) {
    const L = leads.find((x) => x.id === a[1]);
    if (!L.email) continue;
    const actId = (await one("SELECT id FROM activities WHERE lead_id = $1 AND at = $2 LIMIT 1", [L.id, a[0]])).id;
    await sql(`INSERT INTO call_mails(lead_id, kind, status, activity_id, email, subject, detail, send_after, sent_at) VALUES ($1, 'recap', $2, $3, $4, $5, $6, $7, $8)`,
      [L.id, k < 3 ? "awaiting_ok" : "sent", actId, L.email, "Your call with " + B.shortName + " today", "after the call: " + a[7].slice(0, 80), new Date(a[0].getTime() + 15 * 60000), k < 3 ? null : new Date(a[0].getTime() + 20 * 60000)]);
  }

  // ---------------------------------------------------------------- recordings: a few attached, two waiting for a Lead ID, two in the inbox
  const mp3 = silentMp3(), store = storage();
  await store.ensureBucket();
  const withCalls = leads.filter((L) => act.some((a) => a[1] === L.id && a[13] === "spoke")).slice(0, 6);
  for (const L of withCalls) {
    const key = `recordings/${toYmd(now)}/demo-${L.id}.mp3`;
    await store.put(key, mp3, "audio/mpeg");
    await sql(`INSERT INTO recordings(lead_id, file_name, s3_key, size, mime, source, status, call_at, number, uploaded_by, created_at, matched_at)
      VALUES ($1, $2, $3, $4, 'audio/mpeg', 'desk', 'done', $5, $6, $7, $5, $5)`, [L.id, "Call with " + L.name + ".mp3", key, mp3.length, shiftTime(now, 1, B), L.phone, rep]);
  }
  for (const k of [1, 2]) {
    const key = `recordings/${toYmd(now)}/unmatched-${k}.mp3`, num = "+91 9" + int(100000000, 999999999);
    await store.put(key, mp3, "audio/mpeg");
    await sql(`INSERT INTO recordings(file_name, s3_key, size, mime, source, status, call_at, number, contact, how, detail, created_at)
      VALUES ($1, $2, $3, 'audio/mpeg', 'inbox', 'unmatched', $4, $5, '', 'number not in the CRM', 'no lead has this number', $4)`,
    [`Call recording ${num}_${toYmd(now).replace(/-/g, "")}_1${k}3012.mp3`, key, mp3.length, new Date(now.getTime() - k * 3600000), num]);
  }
  for (const L of withCalls.slice(0, 2)) { // dropped from the phone: the worker's matcher attaches these on its first run
    await store.put(`inbox/Call recording ${L.phone}_${toYmd(now).replace(/-/g, "")}_14${int(10, 59)}00.mp3`, mp3, "audio/mpeg");
  }

  // ---------------------------------------------------------------- demo bookings
  const demoLeads = leads.filter((L) => L.stage === "Demo booked").slice(0, 3);
  for (const [k, L] of demoLeads.entries()) {
    const d = addDays(day0(now), k + 1), start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12 + k * 2, 0);
    await sql(`INSERT INTO calendar_events(lead_id, kind, start_at, end_at, title, email, created_by) VALUES ($1, 'demo', $2, $3, $4, $5, $6)`,
      [L.id, start, new Date(start.getTime() + 30 * 60000), `1:1 demo: ${B.courseNames[L.tab] || L.tab} with ${L.name}`, L.email, rep]);
  }

  log.info(`seed: ${leads.length} leads, ${act.length} calls, ${attendees.length + 3} webinar attendees, ${await one("SELECT count(*)::int AS n FROM messages").then((r) => r.n)} messages`);
  return { leads: leads.length, calls: act.length, ids: ids.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  db();
  seedDemo({ reset: process.argv.includes("--reset") })
    .then(() => closeDb(), async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
