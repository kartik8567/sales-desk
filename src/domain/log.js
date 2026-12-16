// Saving a call outcome (port of SalesDeskApi.gs sdLog_) and adding a lead by hand (sdAdd_).
// Same rules, same messages; the writes happen in one transaction with the lead row locked.
import { brand } from "../brand.js";
import { tx, one } from "../db/pool.js";
import { settings } from "./settings.js";
import { clean, okEmail, last10 } from "./text.js";
import { ddMMM, hm, day0, toYmd } from "./time.js";
import { afterLogCalendar } from "./calendar.js";

export class UserError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; this.expose = true; } }
const fail = (m) => { throw new UserError(m); };
export const OUTCOMES = ["no_answer", "busy", "spoke", "not_interested", "wrong_number", "bought", "note", "update"];
const pick = (list, want) => list.find((x) => x.toLowerCase() === String(want || "").toLowerCase()) || "";
const like = (list, re) => list.find((x) => re.test(x)) || "";
const REC_OK = /^(https:\/\/\S+|https?:\/\/[^\s/]+\/api\/recordings\/[0-9a-f-]{36}\/audio)$/, OWN_REC = /\/api\/recordings\/([0-9a-f-]{36})\/audio$/;

/**
 * b: { id, tab, outcome, note, stage, lost, grade, follow (YYYY-MM-DD), cb (HH:MM), rec, wa, who, yrs, budget, goal, fields }
 * user: { id, name }. Returns what the app shows (same keys as the Apps Script version).
 */
export async function logCall(b, user, now = new Date()) {
  const B = brand(), S = await settings();
  const id = String(b.id || "").trim(), outcome = String(b.outcome || "");
  const note = String(b.note || "").replace(/\s+/g, " ").trim().slice(0, 1200), by = clean(user.name + " (desk)", 40);
  if (!/^L\d+$/.test(id)) fail("Bad lead id.");
  const rec = String(b.rec || "").trim().slice(0, 400), cbm = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(b.cb || ""));
  if (rec && !REC_OK.test(rec)) fail("The recording link must start with https://");
  if (!OUTCOMES.includes(outcome)) fail("Pick what happened on the call.");
  if ((outcome === "spoke" || outcome === "note") && note.length < 8) fail("Write a short note: what they said and what happens next.");
  if (outcome === "spoke") {
    if (B.grades.length && !b.grade) fail("Pick how keen they are.");
    if (!/\bnext: /i.test(note)) fail("Pick the next step.");
    if (note.length < 20) fail("Write what they said: their worry, what you answered, what they will do.");
  }
  if (outcome === "not_interested" && b.lost && note.length < 4) fail("Write in a few words why they said no.");
  if (outcome === "bought" && note.length < 4) fail("Pick how they paid.");

  return tx(async (c) => {
    const r = (await c.query("SELECT * FROM leads WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!r) fail("Lead " + id + " is not in the CRM any more. Refresh the list.");
    const cur = r.stage || "";
    const tab = String(b.tab || "").trim() || r.tab;
    let stage = pick(B.stages, b.stage), lost = pick(B.lostReasons, b.lost), text, follow = null, cbAt = null;
    const grade = pick(B.grades, b.grade), update = outcome === "update";
    // lead details typed in the app (only with "update")
    const set = {};
    if (update && b.fields && typeof b.fields === "object") {
      const F = b.fields;
      if (F.email !== undefined) { const e = clean(F.email, 120); if (e && !okEmail(e)) fail("That email does not look right."); set.email = e; }
      if (F.city !== undefined) set.city = clean(F.city, 60);
      if (F.country !== undefined) set.country = clean(F.country, 60);
      if (F.deal !== undefined) { const d = clean(F.deal, 20).replace(/[^\d.]/g, ""); set.deal_value = d ? +d : null; }
      for (const k of Object.keys(set)) if (String(r[k] == null ? "" : r[k]).trim() === String(set[k] == null ? "" : set[k])) delete set[k];
    }
    const whoTxt = b.who === "student" ? "student" : b.who === "working" ? "working professional" : "";
    const bits = [whoTxt, b.yrs ? b.yrs + " yrs experience" : "", b.budget ? "budget " + String(b.budget).slice(0, 40) : "", b.goal ? "goal: " + String(b.goal).slice(0, 80) : ""].filter(Boolean).join(", ");
    const open = !cur || /^(new|not reachable)$/i.test(cur);
    const at = " (" + hm(now) + ")";
    if (outcome === "no_answer") { text = "Called, no answer" + at + (b.wa ? ", sent the missed-call WhatsApp" : ""); if (!stage && (!cur || /^new$/i.test(cur))) stage = like(B.stages, /not reachable/i); }
    else if (outcome === "busy") { text = "Called, busy: asked to call back" + at; if (!stage && (!cur || /^new$/i.test(cur))) stage = like(B.stages, /^contacted$/i); }
    else if (outcome === "spoke") { text = "Spoke: " + (bits ? bits + ". " : ""); if (!stage && open) stage = like(B.stages, /^contacted$/i); }
    else if (outcome === "not_interested") { text = "Spoke: not interested" + (lost ? " (" + lost + ")" : ""); stage = stage || like(B.stages, /will not buy|not interested/i); if (!lost) fail("Pick the reason."); }
    else if (outcome === "wrong_number") { text = "Wrong number"; stage = like(B.stages, /will not buy|not interested/i); lost = like(B.lostReasons, /wrong/i) || lost; }
    else if (outcome === "bought") { text = "Enrolled: payment done"; stage = like(B.stages, /^bought$/i); }
    else text = "";
    text = (text + (note ? (text && !/[.:] $/.test(text) ? ". " : "") + note : "")).trim();
    const closing = /^(not_interested|wrong_number|bought)$/.test(outcome);
    if (!closing && !(update && !b.follow)) {
      const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(b.follow || ""));
      if (!m) fail("Pick the next follow-up date.");
      follow = new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0);
      if (follow < day0(now)) fail("The next follow-up date is in the past.");
      if (cbm) {
        cbAt = new Date(+m[1], +m[2] - 1, +m[3], +cbm[1], +cbm[2], 0);
        if (cbAt.getTime() < now.getTime() - 5 * 60000) fail("That call-back time has already passed.");
        const cbTxt = "Call back at " + hm(cbAt) + ", " + ddMMM(cbAt);
        text = text ? text.replace(/[. ]+$/, "") + ". " + cbTxt : cbTxt;
      }
    }
    if (update && !text && !follow && !lost && !grade && !rec && !Object.keys(set).length && (!stage || stage === cur)) fail("Nothing to change.");
    // remark: same stamp the CRM puts on a typed remark, e.g. "⚪ 04 Oct · text" (the lead's existing dot colour is kept)
    const lastRem = (await c.query("SELECT text FROM remarks WHERE lead_id = $1 ORDER BY at DESC, id DESC LIMIT 1", [id])).rows[0];
    const dm = lastRem && /^(\S+)\s+\d\d? [A-Za-z]{3} · /.exec(lastRem.text);
    const stamped = text ? (dm ? dm[1] : "⚪") + " " + ddMMM(now) + " · " + text : "";
    const would = { id, tab, row: 0, remark: stamped, stage: stage || cur, follow: follow ? toYmd(follow) : "", followMs: follow ? follow.getTime() : 0, lost, grade,
      rec, cbMs: cbAt ? cbAt.getTime() : 0, fields: Object.fromEntries(Object.entries(set).map(([k, v]) => [k === "deal_value" ? "Deal Value" : k[0].toUpperCase() + k.slice(1), v])) };

    const practice = !S.writes;
    let actId = null;
    if (!practice) {
      if (stamped) await c.query("INSERT INTO remarks(lead_id, at, text, by_name) VALUES ($1, $2, $3, $4)", [id, now, stamped, by]);
      const upd = { ...set };
      if (grade) upd.grade = grade;
      if (stage && stage !== cur) upd.stage = stage;
      if (follow) upd.follow_up = toYmd(follow);
      if (lost) upd.lost_reason = lost;
      if (!update) upd.last_contacted = now;
      const keys = Object.keys(upd);
      if (keys.length) await c.query(`UPDATE leads SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => upd[k])]);
      if (rec && OWN_REC.test(rec)) {
        await c.query("UPDATE recordings SET lead_id = $1, status = CASE WHEN status = 'uploading' THEN status ELSE 'done' END WHERE id = $2 AND (lead_id IS NULL OR lead_id = $1)", [id, OWN_REC.exec(rec)[1]]);
      }
      const via = "Desk: " + outcome + (Object.keys(set).length ? " (" + Object.keys(would.fields).join(", ") + ")" : "") + (rec && update ? " (recording)" : "");
      actId = (await c.query(`INSERT INTO activities(at, lead_id, lead_name, by_name, user_id, stage, grade, remark, follow_up, rec, via, tab, call_type, outcome)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [now, id, r.name, by, user.id || null, stage || cur, grade || r.grade || "", text, follow ? toYmd(follow) : null, rec, via, tab, update ? "" : "Outbound", outcome])).rows[0].id;
      // a new date without a time clears an older call-back time
      if (cbAt) await c.query("INSERT INTO callbacks(lead_id, at) VALUES ($1, $2) ON CONFLICT (lead_id) DO UPDATE SET at = EXCLUDED.at", [id, cbAt]);
      else if (follow || closing) await c.query("DELETE FROM callbacks WHERE lead_id = $1", [id]);
      await afterLogCalendar(c, { id, name: r.name, outcome, closing, cbAt, by });
      // a call answers a nudge: the lead is no longer parked
      if (/^(spoke|bought|not_interested|wrong_number)$/.test(outcome)) await c.query("UPDATE nudges SET status = 'ended', updated_at = now() WHERE lead_id = $1 AND status IN ('parked', 'back')", [id]);
    }
    return Object.assign({ saved: !practice, practice, activityId: actId }, would);
  });
}

/** a lead typed in by hand (sdAdd_). The new backend gives it a Lead ID at once (the sheet's CRM script did that later). */
export async function addLead(b, user, opts = {}) {
  const B = brand(), S = await settings();
  const name = clean(b.name, 80), phone = clean(b.phone, 24).replace(/[^\d+ ]/g, ""), email = clean(b.email, 120), course = clean(b.course, 60);
  const city = clean(b.city, 60), country = clean(b.country, 60), note = clean(b.note, 500), by = clean(b.by || user.name, 40).replace(" (desk)", "");
  const dg = phone.replace(/\D/g, "");
  if (name.length < 2) fail("Enter the name.");
  if (!/^\+/.test(phone) || dg.length < 8 || dg.length > 15) fail(`Enter the phone number with + and the country code, for example ${B.phonePlaceholder}.`);
  if (email && !okEmail(email)) fail("That email does not look right.");
  if (!course) fail("Pick the course.");
  if (!B.addCourses.includes(course)) fail("Pick the course from the list.");
  const hit = await one("SELECT id, name, tab FROM leads WHERE phone_key = $1 LIMIT 1", [last10(dg)]);
  if (hit) return { duplicate: true, id: hit.id, name: hit.name, tab: hit.tab };
  const practice = !S.writes && !opts.force;
  if (practice) return { saved: false, practice: true, name, phone, course };
  return tx(async (c) => {
    const id = "L" + (await c.query("SELECT nextval('lead_no_seq') AS n")).rows[0].n;
    const now = new Date();
    await c.query(`INSERT INTO leads(id, name, phone, email, city, country, source, tab, stage, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'New', $9)`,
      [id, name, phone, email, city, country || (phone.replace(/\s/g, "").startsWith(B.phonePrefix) ? B.country : ""), opts.source || "Added by hand", course, now]);
    await c.query("INSERT INTO enquiries(lead_id, tab, at, text) VALUES ($1, $2, $3, $4)", [id, course, now, (opts.enquiry || B.addTab + ": added by " + by) + (note ? ": " + note : "")]);
    if (note) await c.query("INSERT INTO remarks(lead_id, at, text, by_name) VALUES ($1, $2, $3, $4)", [id, now, "⚪ " + ddMMM(now) + " · " + note, by]);
    await c.query("INSERT INTO activities(at, lead_id, lead_name, by_name, user_id, stage, remark, via, tab) VALUES ($1, $2, $3, $4, $5, 'New', '', $6, $7)",
      [now, id, name, by, user.id || null, "Desk: add", course]);
    return { saved: true, practice: false, id, name, phone, course };
  });
}
