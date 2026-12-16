// The REST API the app calls. Each route is one "op" of the original single endpoint (see README, API reference);
// answers keep the original shape inside { data } so the app's code did not change.
import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { one, many } from "../db/pool.js";
import { HttpError } from "../http/errors.js";
import { login, logout, publicUser, requireRole, requireUser } from "../http/auth.js";
import { idempotent } from "../http/idempotency.js";
import { hit } from "../http/rate.js";
import { queue, leadDetail } from "../domain/snapshot.js";
import { logCall, addLead } from "../domain/log.js";
import { managerReport } from "../domain/reports.js";
import { startUpload, putChunk, audioUrl, recordingsView, fixRecording } from "../domain/recordings.js";
import { subscribe, unsubscribe, sendTest } from "../domain/push.js";
import { demoSlots, bookDemo } from "../domain/calendar.js";
import { campaignStats, waHistory } from "../domain/campaigns.js";
import { nudgeView } from "../domain/nudge.js";
import { paidView } from "../domain/paid.js";
import { listCallMails, decideCallMail } from "../domain/callMails.js";
import { ask, draftReply } from "../domain/assistant.js";
import { settings } from "../domain/settings.js";
import { repName } from "../domain/data.js";
import { pusher } from "../services/webpush.js";
import { latestMigration, codeMigration } from "../db/migrate.js";

const LEAD_ID = /^L\d{1,9}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ok = (res, data, status = 200) => res.status(status).json({ data });
const leadId = (req) => {
  if (!LEAD_ID.test(req.params.id)) throw new HttpError(400, "That is not a Lead ID.");
  return req.params.id;
};
/** validate a body with zod; the first problem becomes the error the app shows */
function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) { const i = r.error.issues[0]; throw new HttpError(400, (i.path.length ? i.path.join(".") + ": " : "") + i.message); }
  return r.data;
}
const str = (n) => z.string().max(n).optional();
/** a form value: text (or a number / null the form may send), capped */
const val = (n) => z.union([z.string().max(n), z.number(), z.boolean(), z.null()]).optional();
const scalar = z.union([z.string().max(1200), z.number(), z.boolean(), z.null()]);

const logBody = z.object({
  id: z.string(), tab: val(80), outcome: z.string().max(40), note: val(4000), stage: val(60), lost: val(80), grade: val(20),
  follow: val(10), cb: val(5), rec: val(400), wa: z.any().optional(), who: val(80), yrs: val(40), budget: val(80), goal: val(200),
  fields: z.record(z.string().max(40), scalar).optional(),
}).passthrough();
const addBody = z.object({ name: z.string().max(80), phone: z.string().max(30), email: str(120), course: str(80), city: str(60), country: str(60), note: str(500), force: z.boolean().optional() });
const subBody = z.object({ sub: z.object({ endpoint: z.string().url().max(800), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }).passthrough(), dev: str(80) });

export function apiRouter() {
  const r = Router();

  // ---------------------------------------------------------------- session
  r.get("/session", (req, res) => {
    if (!req.user) throw new HttpError(401, "Please log in.");
    res.json(publicUser(req.user));
  });
  r.post("/session", async (req, res) => res.json(await login(req, res)));
  r.delete("/session", async (req, res) => res.json(await logout(req, res)));

  r.use(requireUser);

  // ---------------------------------------------------------------- the desk
  r.get("/queue", async (req, res) => ok(res, await queue({ fresh: !!req.query.fresh })));
  r.get("/leads/:id", async (req, res) => {
    const L = await leadDetail(leadId(req));
    if (!L) throw new HttpError(404, "There is no lead " + req.params.id + ".");
    ok(res, L);
  });
  r.post("/leads/:id/activities", idempotent, async (req, res) => {
    const b = parse(logBody, req.body);
    if (b.id !== leadId(req)) throw new HttpError(400, "The Lead ID in the address and the form are different.");
    ok(res, await logCall(b, req.user));
  });
  r.post("/leads", idempotent, async (req, res) => ok(res, await addLead(parse(addBody, req.body), req.user, { force: !!req.body.force })));
  r.get("/leads/:id/whatsapp", async (req, res) => {
    const id = leadId(req), L = await one("SELECT phone FROM leads WHERE id = $1", [id]);
    ok(res, await waHistory(id, L ? L.phone : ""));
  });
  r.get("/leads/:id/demo-slots", async (req, res) => ok(res, await demoSlots(leadId(req))));
  r.post("/leads/:id/demo-bookings", async (req, res) => {
    const b = parse(z.object({ id: z.string(), tab: str(80), start: z.number().int().positive(), email: str(120) }), { ...req.body, id: leadId(req) });
    ok(res, await bookDemo(b, req.user));
  });

  // ---------------------------------------------------------------- recordings (upload in pieces, matcher, playback)
  r.post("/recordings/uploads", async (req, res) => {
    const b = parse(z.object({ lead: str(12), leadName: str(80), name: z.string().max(200), size: z.number().int(), mime: str(80) }), req.body);
    ok(res, await startUpload(b, req.user));
  });
  r.put("/recordings/uploads/:uid/parts/:i", async (req, res) => {
    if (!/^[0-9a-f]{24}$/.test(req.params.uid) || !/^\d{1,3}$/.test(req.params.i)) throw new HttpError(400, "Bad upload address.");
    const b = parse(z.object({ data: z.string().min(1).max(7200000) }), req.body);
    ok(res, await putChunk(req.params.uid, Number(req.params.i), b.data, req.user));
  });
  r.get("/recordings", async (req, res) => ok(res, await recordingsView(LEAD_ID.test(String(req.query.lead || "")) ? req.query.lead : undefined)));
  r.post("/recordings/match", async (req, res) => {
    const b = parse(z.object({ file: z.string().max(60), lead: z.string().max(12) }), req.body);
    ok(res, await fixRecording(b.file, b.lead.trim().toUpperCase(), req.user));
  });
  r.get("/recordings/:id/audio", async (req, res) => {
    if (!UUID.test(req.params.id)) throw new HttpError(400, "Bad recording id.");
    const url = await audioUrl(req.params.id);
    if (!url) throw new HttpError(404, "That recording is not there.");
    res.set("cache-control", "no-store").redirect(302, url);
  });

  // ---------------------------------------------------------------- side panels: nudges, payments, demo, WhatsApp
  r.get("/nudges", async (_req, res) => ok(res, await nudgeView()));
  r.get("/payments", async (_req, res) => ok(res, await paidView()));

  // ---------------------------------------------------------------- push notifications
  r.get("/push/key", (_req, res) => {
    const key = pusher().publicKey;
    if (!key) throw new HttpError(503, "Notifications are not set up on the server yet.");
    res.json({ key });
  });
  r.post("/push/subscriptions", async (req, res) => { const b = parse(subBody, req.body); ok(res, await subscribe(req.user, b.sub, b.dev)); });
  r.delete("/push/subscriptions", async (req, res) => ok(res, await unsubscribe(req.user, parse(z.object({ endpoint: z.string().max(800) }), req.body).endpoint)));
  r.post("/push/test", async (req, res) => {
    const b = parse(subBody.pick({ sub: true }), req.body);
    try { await sendTest(b.sub); } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) throw new HttpError(502, "This phone's notification address has expired. Turn notifications off and on again.");
      if (e.expose) throw e;
      throw new HttpError(502, "The push service did not accept the message. Try again in a minute.");
    }
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- the assistant and the Reply Helper
  r.post("/assistant", async (req, res) => {
    if (await hit("assistant:" + req.user.id, 10 * 60000, 40)) throw new HttpError(429, "Too many questions in a few minutes. Wait a little and ask again.");
    const b = parse(z.object({ mode: str(10), q: str(2000), msg: str(4000), chat: str(6000), lang: str(4), history: z.array(z.any()).max(20).optional(),
      context: z.any().optional(), lead: z.any().optional() }), req.body);
    const rep = (await repName()) || req.user.name;
    res.json(b.mode === "reply" ? await draftReply(b, rep) : await ask(b, rep));
  });

  // ---------------------------------------------------------------- manager only
  r.get("/reports", requireRole("manager"), async (_req, res) => {
    const [rep, S, print] = await Promise.all([managerReport(), settings(), latestMigration()]);
    ok(res, { ...rep, writes: !!S.writes, mode: S.mode, print, sitePrint: codeMigration() });
  });
  r.get("/campaigns", requireRole("manager"), async (_req, res) => ok(res, await campaignStats()));
  r.get("/call-mails", requireRole("manager"), async (req, res) => {
    const status = req.query.status ? parse(z.enum(["awaiting_ok", "queued", "sent", "test_sent", "cancelled", "expired", "skipped", "error"]), req.query.status) : undefined;
    ok(res, await listCallMails({ status, before: /^\d+$/.test(String(req.query.before || "")) ? req.query.before : undefined, limit: req.query.limit }));
  });
  r.post("/call-mails/:id/decision", requireRole("manager"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) throw new HttpError(400, "Bad id.");
    ok(res, await decideCallMail(Number(req.params.id), parse(z.object({ send: z.boolean() }), req.body).send, req.user));
  });
  /** activity log, newest first, keyset-paginated: ?before=<id>&limit=<n>&lead=<id> */
  r.get("/activities", requireRole("manager"), async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200), args = [limit], where = [];
    if (/^\d+$/.test(String(req.query.before || ""))) { args.push(Number(req.query.before)); where.push("id < $" + args.length); }
    if (LEAD_ID.test(String(req.query.lead || ""))) { args.push(req.query.lead); where.push("lead_id = $" + args.length); }
    const items = await many(`SELECT id, at, lead_id, lead_name, by_name, stage, grade, remark, follow_up, via, outcome FROM activities
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT $1`, args);
    ok(res, { items, next: items.length === limit ? String(items[items.length - 1].id) : null });
  });
  r.get("/settings", requireRole("manager"), async (_req, res) => ok(res, { ...(await settings()), origin: config().APP_ORIGIN }));

  r.use((_req, _res, next) => next(new HttpError(404, "Unknown action.")));
  return r;
}
