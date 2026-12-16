// Campaign stats for the manager's Campaigns page and the per-lead WhatsApp history (port of SdXCampaigns.gs).
// One messages table replaces the mailer sheets: each row's status is the furthest it got (sent < delivered < opened < clicked; read for WhatsApp).
import { many } from "../db/pool.js";
import { dayKey, day0, addDays, DAY3, MON3, hmUp } from "./time.js";
import { last10 } from "./text.js";

const SENT = ["sent", "delivered", "opened", "clicked", "read"];
const when = (d) => (d ? DAY3[d.getDay()] + " " + d.getDate() + " " + MON3[d.getMonth()] + ", " + hmUp(d) : "");

export async function campaignStats(now = new Date()) {
  const [camps, agg, ahead, perDay, out] = await Promise.all([
    many("SELECT * FROM campaigns ORDER BY created_at DESC"),
    many(`SELECT campaign_id, item, count(*) FILTER (WHERE status = ANY($1) AND NOT test)::int AS sent,
        count(*) FILTER (WHERE status IN ('delivered', 'opened', 'clicked', 'read') AND NOT test)::int AS delivered,
        count(*) FILTER (WHERE status IN ('opened', 'clicked'))::int AS opened, count(*) FILTER (WHERE status = 'clicked')::int AS clicked,
        count(*) FILTER (WHERE status = 'read')::int AS read, count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status = 'scheduled')::int AS waiting, count(*) FILTER (WHERE test)::int AS test,
        max(sent_at) AS last, min(scheduled_at) FILTER (WHERE status = 'scheduled') AS next
      FROM messages WHERE campaign_id IS NOT NULL GROUP BY campaign_id, item ORDER BY min(coalesce(sent_at, scheduled_at))`, [SENT]),
    many(`SELECT m.channel, c.title, c.active, m.item, min(m.scheduled_at) AS at, count(*)::int AS n FROM messages m JOIN campaigns c ON c.id = m.campaign_id
      WHERE m.status = 'scheduled' AND m.scheduled_at BETWEEN $1 AND $2 GROUP BY 1, 2, 3, 4 ORDER BY 5`, [now, new Date(now.getTime() + 7 * 86400000)]),
    many(`SELECT to_char(sent_at, 'YYYY-MM-DD') AS d, channel, count(*)::int AS n FROM messages
      WHERE status = ANY($1) AND NOT test AND sent_at >= $2 GROUP BY 1, 2`, [SENT, addDays(day0(now), -20)]),
    many(`SELECT channel, count(*) FILTER (WHERE sent_at IS NULL)::int AS undated, count(*) FILTER (WHERE sent_at < $2)::int AS older
      FROM messages WHERE status = ANY($1) AND NOT test GROUP BY 1`, [SENT, addDays(day0(now), -20)]),
  ]);
  const byCamp = {};
  for (const a of agg) (byCamp[a.campaign_id] = byCamp[a.campaign_id] || []).push(a);
  const card = (c) => {
    const rows = (byCamp[c.id] || []).map((r) => Object.assign({ name: r.item, when: r.last ? "Last sent " + when(r.last) : r.next ? "" : "", sent: r.sent, failed: r.failed,
      delivered: r.delivered, opened: r.opened, clicked: r.clicked, waiting: r.waiting, test: r.test, read: r.read }, r.next && !r.sent ? { at: r.next.getTime(), when: when(r.next) } : {}));
    const last = Math.max(0, ...(byCamp[c.id] || []).map((r) => (r.last ? r.last.getTime() : 0)));
    return { kind: c.kind === "email" ? "email" : "wa", title: c.title, sub: c.sub, on: c.active, url: c.url || "", rows, last, ahead: rows.some((r) => r.waiting) };
  };
  const email = camps.filter((c) => c.kind === "email").map(card).filter((c) => c.rows.length);
  const whatsapp = camps.filter((c) => c.kind === "whatsapp").map(card).filter((c) => c.rows.length);
  const sum = (list, k) => list.reduce((s, c) => s + c.rows.reduce((t, r) => t + (r[k] || 0), 0), 0);
  const days = [];
  for (let i = 20; i >= 0; i--) {
    const d = dayKey(addDays(day0(now), -i));
    days.push({ d, email: (perDay.find((x) => x.d === d && x.channel === "email") || {}).n || 0, wa: (perDay.find((x) => x.d === d && x.channel === "whatsapp") || {}).n || 0 });
  }
  const o = (ch) => { const r = out.find((x) => x.channel === ch) || {}; return { undated: r.undated || 0, older: r.older || 0 }; };
  const aheadList = ahead.map((a) => ({ kind: a.channel === "email" ? "email" : "wa", campaign: a.title, item: a.item + (a.n > 1 ? ` (${a.n})` : ""), at: a.at.getTime(), when: when(a.at), on: a.active }));
  return { at: now.getTime(),
    totals: { emailSent: sum(email, "sent"), emailOpened: sum(email, "opened"), emailClicked: sum(email, "clicked"), waSent: sum(whatsapp, "sent"), waRead: sum(whatsapp, "read"),
      waFailed: sum(whatsapp, "failed"), ahead: ahead.reduce((s, a) => s + a.n, 0), emailCampaigns: email.length, waCampaigns: whatsapp.length },
    ahead: aheadList, email, whatsapp, problems: [], days, dayOut: { email: o("email"), wa: o("whatsapp") } };
}

/** every WhatsApp message to one lead, newest first (x_wahist) */
export async function waHistory(id, phone) {
  const p = last10(phone);
  const rows = await many(`SELECT m.*, c.title FROM messages m LEFT JOIN campaigns c ON c.id = m.campaign_id
    WHERE m.channel = 'whatsapp' AND (m.lead_id = $1 OR ($2 <> '' AND right(regexp_replace(m.recipient, '[^0-9]', '', 'g'), 10) = $2))
    ORDER BY coalesce(m.sent_at, m.scheduled_at, m.created_at) DESC LIMIT 60`, [id, p]);
  return { items: rows.map((m) => ({ t: (m.sent_at || m.scheduled_at || m.created_at).getTime(), what: m.item, from: m.title || (/nudge/i.test(m.item) ? "Auto-nudge" : "Call follow-up"),
    status: m.status === "opened" || m.status === "clicked" ? "read" : m.status, why: m.why })), problems: [] };
}
