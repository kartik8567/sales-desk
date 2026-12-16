// Call-outcome emails and WhatsApp (port of CallOutcomeMails.gs).
//   intro   a new course enquiry gets a welcome email + WhatsApp at once (automatic)
//   missed  she called and they did not answer -> "sorry we missed you" (needs the manager's OK)
//   recap   she spoke to them -> a recap with the course details (needs the manager's OK)
// A call is acted on 10 minutes after it is logged (so a quick correction is seen first). Nothing goes out between
// 22:00 and 09:30: it waits for 09:30. No OK within 24 h = expired. Limits: one recap ever, missed at most twice and 3+ days
// apart, nothing within 20 h of the last mail, never to a bounced / unsubscribed address.
import { brand } from "../brand.js";
import { many, one, q, tx } from "../db/pool.js";
import { config } from "../config.js";
import { mailer } from "../services/mail.js";
import { whatsapp } from "../services/whatsapp.js";
import { settings } from "./settings.js";
import { courseName } from "./cadence.js";
import { esc, firstName, okEmail, last10 } from "./text.js";

export const CM_RE = {
  never: /\b(will not buy|bought|payment pending|lost|dead)\b/i,
  notInt: /not\s*int(e)?r(e)?sted|no(t)? interest|did\s*n'?o?t\s*(request|apply|register|enquire|fill)|didnt (request|apply)|wrong (number|person)|don'?t call|do not call|not looking|no longer|already (joined|enrolled|took)|stop (calling|messag)/i,
  talked: /explained|discussed|discuss(ing)? (about|the)|spoke|talked|interested in|he said|she said|they said|asked (about|me|for the|regarding)|will (check|decide|discuss|go through|think|confirm|let)|convinc|emi|fee|discount|parents|join(ing)? (in|the|from)|planning to join|batch details? (explained|shared on call)/i,
  callback: /cal+ ?back|busy|driving|in (a )?meeting|callback|call (him|her|me) (later|tomorrow|tomo|tmrw|on|at|after)|want(s)? (a )?call/i,
  noTalk: /no answer|not answer|did\s*n'?o?t (pick|answer)|no response|not reachable|not ringing|voice ?mail|disconnect|switched off|unable to (call|reach)|not picking|number busy|num busy/i,
};
export const SETTLE_MIN = 10, OK_HOURS = 24;

/** 'missed' | 'recap' | '' and why. stage = the lead's stage now, remarks = her text of the last 2 days */
export function decide(stage, remarks) {
  const s = String(stage || "").trim(), r = String(remarks || "");
  if (!s || /^new$/i.test(s)) return ["", "stage " + (s || "blank")];
  if (CM_RE.never.test(s)) return ["", "stage " + s];
  if (CM_RE.notInt.test(r)) return ["", "not interested / did not enquire"];
  if (/^not reachable$/i.test(s)) return ["missed", "not reachable"];
  if (/^(interested|demo booked|demo scheduled)$/i.test(s)) return ["recap", "stage " + s];
  if (/^(contacted|follow-up)$/i.test(s)) {
    if (CM_RE.callback.test(r)) return ["", "call-back already agreed"];
    if (CM_RE.talked.test(r)) return CM_RE.noTalk.test(r) ? ["", "spoke briefly, then the call dropped"] : ["recap", "spoke to the lead"];
    if (CM_RE.noTalk.test(r)) return ["missed", "contacted but no answer"];
    return ["", "contacted, remark does not show a conversation"];
  }
  return ["", "stage " + s];
}
/** logged between 22:00 and 09:30 -> 09:30 (next day if after 22:00); otherwise now */
export function sendTime(now) {
  const h = now.getHours() + now.getMinutes() / 60;
  if (h >= 22) return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 30);
  if (h < 9.5) return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 30);
  return now;
}
/** why this mail must not go (limits) or "" */
export function limitReason(kind, history, now) {
  const sent = history.filter((h) => /^(sent|test_sent|queued)$/.test(h.status));
  if (sent.some((h) => now - h.sent_at < 20 * 3600000 || (!h.sent_at && h.status === "queued"))) return "another mail in the last 20 hours";
  if (kind === "recap" && sent.some((h) => h.kind === "recap")) return "a recap was already sent";
  if (kind === "missed") {
    const m = sent.filter((h) => h.kind === "missed");
    if (m.length >= 2) return "missed-call mail already sent twice";
    if (m.some((h) => now - (h.sent_at || h.created_at) < 3 * 86400000)) return "missed-call mail sent less than 3 days ago";
  }
  return "";
}

export function mailHtml(kind, L, rep) {
  const B = brand(), c = B.courseByTab[L.tab], course = courseName(L.tab), n = firstName(L.name);
  const unsub = String(B.links.unsubscribe || "").replace("{email}", encodeURIComponent(L.email));
  const facts = c ? `<ul>${[c.weeks ? c.weeks + " weeks of live classes" : "", c.batch ? "Next batch: " + c.batch : "", c.fee && c.fee.IN ? "Fee: " + c.fee.IN + " (EMI available at checkout)" : "",
    c.syllabus ? `<a href="${esc(c.syllabus)}">Syllabus PDF</a>` : ""].filter(Boolean).map((x) => "<li>" + (x.startsWith("<a") ? x : esc(x)) + "</li>").join("")}</ul>` : "";
  const subject = kind === "intro" ? `Thanks for your interest in ${course}` : kind === "missed" ? `${n}, sorry we missed you` : `${n}, here is what we discussed about ${course}`;
  const body = kind === "intro"
    ? `<p>Hi ${esc(n)},</p><p>Thank you for your enquiry about <b>${esc(course)}</b> at ${esc(B.name)}. ${esc(rep)} from our team will call you shortly.</p>${facts}`
    : kind === "missed"
      ? `<p>Hi ${esc(n)},</p><p>${esc(rep)} from ${esc(B.name)} tried to call you about <b>${esc(course)}</b> but couldn't reach you.</p><p>Reply to this email with a good time to call, or book a free 1:1 call: <a href="${esc(B.links.demo)}">${esc(B.links.demo)}</a></p>`
      : `<p>Hi ${esc(n)},</p><p>Thank you for your time on the call today. Here is a short recap of <b>${esc(course)}</b>:</p>${facts}<p>Any question at all, just reply to this email.</p>`;
  return { subject, html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;max-width:600px">${body}<p>– ${esc(rep)}, ${esc(B.name)}<br>${esc(B.address)}</p><p style="font-size:12px;color:#777"><a href="${esc(unsub)}">Unsubscribe</a></p></div>` };
}
const WA = { intro: "call_enquiry_received", missed: "call_missed_followup", recap: "call_recap_details" };

/** the 10-minute job: create intro / missed / recap rows, expire old ones, send what is approved and due */
export async function runCallMails(now = new Date(), rep = "Your advisor") {
  const S = await settings(), C = S.callMails;
  if (!C.on) return { off: true };
  let created = 0, sent = 0, expired;
  // 1) intro for new course enquiries of the last 2 days (automatic)
  if (C.intro) {
    const fresh = await many(`SELECT l.id, l.tab, l.email FROM leads l WHERE l.created_at > now() - interval '2 days' AND l.tab !~* '^webinar' AND l.stage IN ('', 'New')
      AND NOT EXISTS (SELECT 1 FROM call_mails m WHERE m.lead_id = l.id AND m.kind = 'intro')`);
    for (const L of fresh) {
      await q("INSERT INTO call_mails(lead_id, kind, status, email, send_after, detail) VALUES ($1, 'intro', 'queued', $2, $3, 'new enquiry')", [L.id, L.email, sendTime(now)]);
      created++;
    }
  }
  // 2) desk calls logged 10+ minutes ago, last 2 days, not looked at yet
  const calls = await many(`SELECT a.id, a.lead_id, a.at FROM activities a WHERE a.via LIKE 'Desk:%' AND a.outcome IN ('no_answer', 'busy', 'spoke', 'note')
    AND a.at BETWEEN now() - interval '2 days' AND $1 AND NOT EXISTS (SELECT 1 FROM call_mails m WHERE m.activity_id = a.id) ORDER BY a.at`, [new Date(now.getTime() - SETTLE_MIN * 60000)]);
  for (const a of calls) {
    const L = await one("SELECT id, stage, email, tab FROM leads WHERE id = $1", [a.lead_id]);
    if (!L) continue;
    const rem = (await many("SELECT text FROM remarks WHERE lead_id = $1 AND at > now() - interval '2 days'", [L.id])).map((r) => r.text).join(" · ");
    const [kind, why] = decide(L.stage, rem);
    const k = kind || "missed";
    await q(`INSERT INTO call_mails(lead_id, kind, status, activity_id, email, detail, send_after) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (activity_id, kind) DO NOTHING`,
      [L.id, k, kind ? "awaiting_ok" : "skipped", a.id, L.email, why, kind ? sendTime(now) : null]);
    if (kind) created++;
  }
  // 3) no OK within 24 h
  expired = (await q(`UPDATE call_mails SET status = 'expired' WHERE status = 'awaiting_ok' AND created_at < $1`, [new Date(now.getTime() - OK_HOURS * 3600000)])).rowCount;
  // 4) send what is queued and due
  const h = now.getHours() + now.getMinutes() / 60;
  if (h >= 9.5 && h < 22) {
    const due = await many("SELECT * FROM call_mails WHERE status = 'queued' AND (send_after IS NULL OR send_after <= $1) ORDER BY id LIMIT 30", [now]);
    const sup = new Set((await many("SELECT recipient FROM suppressions")).map((r) => r.recipient));
    for (const m of due) {
      const L = await one("SELECT id, name, phone, email, tab, stage FROM leads WHERE id = $1", [m.lead_id]);
      const hist = await many("SELECT kind, status, sent_at, created_at FROM call_mails WHERE lead_id = $1 AND id <> $2", [m.lead_id, m.id]);
      const why = !L ? "lead deleted" : /^(bought|will not buy)$/i.test(L.stage) ? "lead closed" : !okEmail(L.email) ? "no email" : sup.has(L.email.toLowerCase()) ? "bounced or unsubscribed" : limitReason(m.kind, hist, now);
      if (why) { await q("UPDATE call_mails SET status = 'skipped', detail = $2 WHERE id = $1", [m.id, why]); continue; }
      const { subject, html } = mailHtml(m.kind, L, rep);
      try {
        await mailer().send({ to: L.email, from: config().MAIL_FROM, subject, html });
        let waStatus = null;
        if (C.wa && last10(L.phone).length === 10 && !sup.has(last10(L.phone))) {
          try { await whatsapp().template(L.phone, WA[m.kind], [firstName(L.name), courseName(L.tab)]); waStatus = "sent"; } catch (e) { waStatus = "failed:" + String(e.message).slice(0, 120); }
        }
        await tx(async (c) => {
          await c.query("UPDATE call_mails SET status = 'sent', sent_at = $2, subject = $3 WHERE id = $1", [m.id, now, subject]);
          await c.query("INSERT INTO messages(lead_id, channel, recipient, item, status, sent_at) VALUES ($1, 'email', $2, $3, 'sent', $4)", [L.id, L.email.toLowerCase(), "Call follow-up: " + m.kind, now]);
          if (waStatus) await c.query("INSERT INTO messages(lead_id, channel, recipient, item, status, why, sent_at) VALUES ($1, 'whatsapp', $2, $3, $4, $5, $6)",
            [L.id, last10(L.phone), WA[m.kind], waStatus === "sent" ? "sent" : "failed", waStatus === "sent" ? "" : waStatus.slice(7), now]);
        });
        sent++;
      } catch (e) { await q("UPDATE call_mails SET status = 'error', detail = $2 WHERE id = $1", [m.id, String(e.message).slice(0, 300)]); }
    }
  }
  return { created, sent, expired };
}

/** the manager's approval list (was: the "Outgoing emails" sheet tab) */
export async function listCallMails({ status, before, limit = 50 } = {}) {
  const args = [Math.min(Math.max(Number(limit) || 50, 1), 200)], where = [];
  if (status) { args.push(status); where.push("m.status = $" + args.length); }
  if (before) { args.push(Number(before)); where.push("m.id < $" + args.length); }
  const rows = await many(`SELECT m.id, m.lead_id, l.name, l.tab, m.kind, m.status, m.email, m.subject, m.detail, m.created_at, m.send_after, m.sent_at, m.approved_by
    FROM call_mails m JOIN leads l ON l.id = m.lead_id ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY m.id DESC LIMIT $1`, args);
  return { items: rows, next: rows.length === args[0] ? String(rows[rows.length - 1].id) : null };
}
export async function decideCallMail(id, ok, user) {
  const r = await one(`UPDATE call_mails SET status = $2, approved_by = $3, approved_at = now() WHERE id = $1 AND status = 'awaiting_ok' RETURNING id, status`,
    [id, ok ? "queued" : "cancelled", user.name]);
  if (!r) throw Object.assign(new Error("That mail is not waiting for an OK any more."), { status: 409, expose: true });
  return r;
}
