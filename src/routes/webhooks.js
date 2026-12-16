// Webhooks: machines calling us. No cookie, no session: each request is verified by an HMAC signature of its raw body.
//   POST /api/webhooks/payments     a paid order from the payment provider (was: the shop's order sheet, SdXPaid.gs)
//   POST /api/webhooks/site-events  website visits and checkout steps (was: the site's tracking sheet, HotLeads.gs)
//   GET/POST /api/webhooks/whatsapp WhatsApp Cloud API: inbound messages (replies, STOP) and delivery statuses
// Our own signature: header X-Signature = hex HMAC-SHA256(WEBHOOK_SECRET, "<X-Timestamp>.<raw body>"), timestamp in ms,
// accepted for 5 minutes. Every write is idempotent (payment id, event id, WhatsApp message id), so retries are safe.
import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { q, tx } from "../db/pool.js";
import { HttpError } from "../http/errors.js";
import { recordPayment } from "../domain/paid.js";

const MAX_AGE = 5 * 60000;
const sameHex = (a, b) => { const x = Buffer.from(String(a), "hex"), y = Buffer.from(String(b), "hex"); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
export const sign = (secret, ts, raw) => createHmac("sha256", secret).update(ts + "." + raw).digest("hex");

function verified(req) {
  const secret = config().WEBHOOK_SECRET;
  if (!secret) throw new HttpError(503, "Webhooks are not set up (WEBHOOK_SECRET).");
  const ts = String(req.get("x-timestamp") || ""), sig = String(req.get("x-signature") || "").replace(/^sha256=/, "");
  if (!/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > MAX_AGE) throw new HttpError(401, "Too old or no timestamp.");
  if (!sameHex(sig, sign(secret, ts, req.rawBody || ""))) throw new HttpError(401, "Bad signature.");
}
function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) { const i = r.error.issues[0]; throw new HttpError(400, (i.path.length ? i.path.join(".") + ": " : "") + i.message); }
  return r.data;
}
const s = (n) => z.string().max(n).optional().default("");

const payment = z.object({ id: z.string().min(1).max(100), at: z.string().datetime({ offset: true }).optional(), name: s(80), phone: s(30), email: s(120),
  amount: z.number().nonnegative(), currency: z.string().length(3).optional().default("INR"), course: s(80) });
const event = z.object({ id: z.string().max(100).optional(), at: z.string().datetime({ offset: true }), kind: z.enum(["visit", "checkout"]), what: s(80),
  phone: s(30), email: s(120), name: s(80), country: s(60), course: s(80), total: s(40), visits: z.number().int().min(0).max(100000).optional().default(0) });

export function webhookRouter() {
  const r = Router();

  r.post("/payments", async (req, res) => {
    verified(req);
    res.json(await recordPayment(parse(payment, req.body)));
  });

  r.post("/site-events", async (req, res) => {
    verified(req);
    const { events } = parse(z.object({ events: z.array(event).min(1).max(500) }), req.body);
    const stored = await tx(async (c) => {
      let n = 0;
      for (const e of events) {
        const r2 = await c.query(`INSERT INTO web_events(at, kind, what, phone, email, name, country, course, total, visits, ext_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (ext_id) DO NOTHING`,
        [e.at, e.kind, e.what, e.phone, e.email.toLowerCase(), e.name, e.country, e.course, e.total, e.visits, e.id || null]);
        n += r2.rowCount;
      }
      return n;
    });
    res.json({ stored, duplicates: events.length - stored });
  });

  // WhatsApp Cloud API: the verification handshake, then signed deliveries (X-Hub-Signature-256 with the app secret)
  r.get("/whatsapp", (req, res) => {
    const c = config();
    if (c.WHATSAPP_VERIFY_TOKEN && req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === c.WHATSAPP_VERIFY_TOKEN) {
      return res.type("text/plain").send(String(req.query["hub.challenge"] || ""));
    }
    throw new HttpError(403, "Verification failed.");
  });
  r.post("/whatsapp", async (req, res) => {
    const secret = config().WHATSAPP_APP_SECRET;
    if (!secret) throw new HttpError(503, "The WhatsApp webhook is not set up (WHATSAPP_APP_SECRET).");
    const want = createHmac("sha256", secret).update(req.rawBody || "").digest("hex");
    if (!sameHex(String(req.get("x-hub-signature-256") || "").replace(/^sha256=/, ""), want)) throw new HttpError(401, "Bad signature.");
    let inbound = 0, statuses = 0;
    for (const entry of (req.body && req.body.entry) || []) {
      for (const ch of entry.changes || []) {
        const v = ch.value || {};
        for (const m of v.messages || []) {
          const text = m.text ? m.text.body : m.button ? m.button.text : m.interactive ? JSON.stringify(m.interactive).slice(0, 300) : "[" + (m.type || "message") + "]";
          const r2 = await q("INSERT INTO inbound_messages(at, phone, text, wa_id) VALUES (to_timestamp($1), $2, $3, $4) ON CONFLICT (wa_id) DO NOTHING",
            [Number(m.timestamp) || Date.now() / 1000, String(m.from || ""), String(text || "").slice(0, 2000), String(m.id || "") || null]);
          inbound += r2.rowCount;
        }
        for (const st of v.statuses || []) {
          if (!["sent", "delivered", "read", "failed"].includes(st.status)) continue;
          // never move a status backwards (a late "delivered" after "read")
          const r2 = await q(`UPDATE messages SET status = $2, why = CASE WHEN $2 = 'failed' THEN $3 ELSE why END
            WHERE provider_id = $1 AND array_position(ARRAY['scheduled','sent','delivered','read','failed'], status) < array_position(ARRAY['scheduled','sent','delivered','read','failed'], $2)`,
          [String(st.id || ""), st.status, String((st.errors && st.errors[0] && st.errors[0].title) || "").slice(0, 200)]);
          statuses += r2.rowCount;
        }
      }
    }
    res.json({ inbound, statuses });
  });

  r.use((_req, _res, next) => next(new HttpError(404, "Unknown webhook.")));
  return r;
}
