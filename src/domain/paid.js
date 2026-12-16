// Online payments (port of SdXPaid.gs). The payment provider calls our signed webhook; each payment is matched to a
// lead by phone (last 10 digits) or email and written once: Stage = Bought, a remark and an Activity row.
// There is no checkout in this app: payments are only read.
import { brand } from "../brand.js";
import { many, one, tx } from "../db/pool.js";
import { settings } from "./settings.js";
import { clean, last10 } from "./text.js";
import { ddMMM } from "./time.js";

export const money = (amount, currency = "INR") => {
  const sym = { INR: "₹", USD: "US $", EUR: "€", GBP: "£" }[currency] || currency + " ";
  return sym + Number(amount).toLocaleString(currency === "INR" ? "en-IN" : "en-US", { maximumFractionDigits: 2 });
};

/** store a payment (a retried webhook with the same id changes nothing) and write it to its lead */
export async function recordPayment(p) {
  const id = clean(p.id, 100);
  if (!id) throw Object.assign(new Error("Payment id is required."), { status: 400, expose: true });
  const amount = Number(p.amount);
  if (!Number.isFinite(amount) || amount < 0) throw Object.assign(new Error("Amount must be a number."), { status: 400, expose: true });
  const at = p.at ? new Date(p.at) : new Date();
  if (isNaN(at)) throw Object.assign(new Error("Bad payment time."), { status: 400, expose: true });
  const ins = await one(`INSERT INTO payments(id, at, name, phone, email, amount, currency, course) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    ON CONFLICT (id) DO NOTHING RETURNING id`, [id, at, clean(p.name, 80), clean(p.phone, 24), clean(p.email, 120).toLowerCase(), amount, clean(p.currency || "INR", 3).toUpperCase(), clean(p.course, 80)]);
  const written = await writePayments();
  return { stored: !!ins, duplicate: !ins, written };
}

/** match unmatched payments, then write the matched ones that are not written yet (runs from the webhook and every 15 min) */
export async function writePayments() {
  const S = await settings();
  await many(`UPDATE payments p SET lead_id = l.id FROM leads l
    WHERE p.lead_id IS NULL AND ((p.phone_key <> '' AND length(p.phone_key) >= 8 AND l.phone_key = p.phone_key) OR (p.email <> '' AND lower(l.email) = p.email)) RETURNING p.id`);
  if (!S.writes) return 0;
  const todo = await many("SELECT * FROM payments WHERE lead_id IS NOT NULL AND written_at IS NULL ORDER BY at LIMIT 50");
  const bought = brand().stages.find((s) => /^bought$/i.test(s)) || "Bought";
  let n = 0;
  for (const p of todo) {
    await tx(async (c) => {
      const L = (await c.query("SELECT id, name, tab FROM leads WHERE id = $1 FOR UPDATE", [p.lead_id])).rows[0];
      const claimed = (await c.query("UPDATE payments SET written_at = now() WHERE id = $1 AND written_at IS NULL RETURNING id", [p.id])).rows[0];
      if (!L || !claimed) return;
      const txt = `Paid online: ${money(p.amount, p.currency)}${p.course ? " for " + p.course : ""} (${ddMMM(p.at)})`;
      await c.query("UPDATE leads SET stage = $2, lost_reason = '', updated_at = now() WHERE id = $1", [L.id, bought]);
      await c.query("INSERT INTO remarks(lead_id, at, text, by_name) VALUES ($1, now(), $2, 'Auto: online payment')", [L.id, "⚪ " + ddMMM(new Date()) + " · " + txt]);
      await c.query("INSERT INTO activities(lead_id, lead_name, by_name, stage, remark, via, tab) VALUES ($1, $2, 'Auto: online payment', $3, $4, 'Desk: paid (auto)', $5)",
        [L.id, L.name, bought, txt, L.tab]);
      await c.query("DELETE FROM callbacks WHERE lead_id = $1", [L.id]);
      n++;
    });
  }
  return n;
}

/** the last 7 days of payments (x_paid) */
export async function paidView(now = new Date()) {
  const S = await settings();
  const rows = await many(`SELECT p.*, l.tab FROM payments p LEFT JOIN leads l ON l.id = p.lead_id WHERE p.at > $1 ORDER BY p.at DESC`, [new Date(now.getTime() - 7 * 86400000)]);
  const list = rows.map((p) => Object.assign({ at: p.at.getTime(), name: p.name || "(no name)", course: p.course, amt: money(p.amount, p.currency), id: p.lead_id || "", tab: p.tab || "",
    matched: !!p.lead_id, written: !!p.written_at }, p.lead_id ? {} : { phone: p.phone, email: p.email }));
  const map = {};
  for (const p of rows) if (p.lead_id && !map[p.lead_id]) map[p.lead_id] = [p.at.getTime(), money(p.amount, p.currency), p.course];
  return { days: 7, list, count: list.length, unmatched: list.filter((p) => !p.matched).length, map, writes: !!S.writes };
}
export { last10 };
