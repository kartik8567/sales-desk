// The HTTP API against a real PostgreSQL with the demo seed: auth, roles, the call queue, saving calls,
// idempotency, adding leads, recordings upload, demo booking, the assistant, manager pages and webhooks.
import { ORIGIN, freshDb, closeAll, loginAs, tomorrow } from "./helpers.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../src/app.js";
import { one } from "../src/db/pool.js";
import { sign } from "../src/routes/webhooks.js";
import { setClaude } from "../src/services/claude.js";

let app, sales, manager;
before(async () => {
  await freshDb();
  app = createApp();
  sales = await loginAs(app, "asha");
  manager = await loginAs(app, "neha");
});
after(closeAll);

/** a lead from the call list that is not a "fix" row */
async function callable() {
  const r = await sales.get("/api/queue");
  return r.body.data.q.find((x) => x.st !== "fix");
}
const spoke = (id, extra = {}) => ({ id, outcome: "spoke", grade: "Warm", note: "Working in IT, worried about the fee. next: send the EMI options", follow: tomorrow(), ...extra });

test("health and readiness", async () => {
  assert.equal((await request(app).get("/healthz")).status, 200);
  const r = await request(app).get("/readyz");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, checks: { db: "ok", storage: "ok" } });
});

test("the app shell is served with the brand filled in, and security headers", async () => {
  const r = await request(app).get("/");
  assert.equal(r.status, 200);
  assert.match(r.text, /Brightpath Academy/);
  assert.doesNotMatch(r.text, /\{\{\w+\}\}/);
  assert.ok(r.headers["content-security-policy"]);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  const b = await request(app).get("/brand.js");
  assert.match(b.text, /window\.BRAND/);
});

test("auth: no session, wrong password, session details, logout", async () => {
  assert.equal((await request(app).get("/api/queue")).status, 401);
  const bad = await request(app).post("/api/session").set("Origin", ORIGIN).send({ username: "asha", password: "nope-nope" });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, "Wrong username or password.");
  const me = await sales.get("/api/session");
  assert.deepEqual(me.body, { role: "sales", name: "Asha Verma", username: "asha" });
  const temp = await loginAs(app, "asha");
  const cookie = (await temp.get("/api/session")).status;
  assert.equal(cookie, 200);
  assert.equal((await temp.delete("/api/session").set("Origin", ORIGIN)).status, 200);
  assert.equal((await temp.get("/api/session")).status, 401);
});

test("login rate limit: the 9th failure in 15 minutes is refused", async () => {
  const tries = [];
  for (let i = 0; i < 9; i++) tries.push((await request(app).post("/api/session").set("Origin", ORIGIN).send({ username: "nobody", password: "wrong-" + i })).status);
  assert.deepEqual(tries.slice(0, 8), Array(8).fill(401));
  assert.equal(tries[8], 429);
});

test("cross-site writes are refused: wrong Origin, or a body that is not JSON", async () => {
  const L = await callable();
  const r = await sales.post(`/api/leads/${L.id}/activities`).set("Origin", "https://evil.example").send(spoke(L.id));
  assert.equal(r.status, 403);
  const f = await sales.post(`/api/leads/${L.id}/activities`).set("Origin", ORIGIN).type("form").send("id=" + L.id);
  assert.equal(f.status, 415);
});

test("roles: Reports, Campaigns, call mails and the activity log are manager-only", async () => {
  for (const p of ["/api/reports", "/api/campaigns", "/api/call-mails", "/api/activities", "/api/settings"]) {
    assert.equal((await sales.get(p)).status, 403, p);
    assert.equal((await manager.get(p)).status, 200, p);
  }
  const rep = (await manager.get("/api/reports")).body.data;
  assert.ok(rep.today && Array.isArray(rep.days));
  assert.equal(rep.print, rep.sitePrint);
  const camp = (await manager.get("/api/campaigns")).body.data;
  assert.ok(camp);
});

test("the call queue: urgency order, priority score and its reasons", async () => {
  const d = (await sales.get("/api/queue")).body.data;
  assert.ok(d.q.length > 50 && d.all.length === 240);
  assert.ok(d.counts && typeof d.counts.sla === "number");
  const rows = d.q.filter((x) => x.st !== "fix");
  assert.ok(rows.every((x) => typeof x.score === "number"));
  assert.ok(rows.every((x) => Array.isArray(x.reasons) && typeof x.why === "string"));
  assert.ok(rows.some((x) => x.reasons.length && typeof x.reasons[0][0] === "number"));
  // urgency order: today's calls first, the old backlog after them, the "fix the log" rows last
  const back = rows.findIndex((x) => x.st === "backlog"), fix = d.q.findIndex((x) => x.st === "fix");
  assert.ok(back > 0 && rows.slice(back).every((x) => x.st === "backlog"));
  assert.ok(fix > 0 && d.q.slice(fix).every((x) => x.st === "fix"));
  assert.equal(rows[0].p, 1);
  assert.ok(d.meta && d.meta.stages.includes("Interested"));
});

test("lead brief: 400 for a bad id, 404 for an unknown one, details for a real one", async () => {
  assert.equal((await sales.get("/api/leads/abc")).status, 400);
  assert.equal((await sales.get("/api/leads/L99999999")).status, 404);
  const L = await callable();
  const r = await sales.get("/api/leads/" + L.id);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.id, L.id);
});

test("saving a call: the required steps are checked, then the remark, stage and follow-up are written", async () => {
  const L = await callable();
  const url = `/api/leads/${L.id}/activities`;
  const noGrade = await sales.post(url).set("Origin", ORIGIN).send(spoke(L.id, { grade: "" }));
  assert.equal(noGrade.status, 400);
  assert.equal(noGrade.body.error, "Pick how keen they are.");
  const noNext = await sales.post(url).set("Origin", ORIGIN).send(spoke(L.id, { note: "Spoke about the course and fees in detail" }));
  assert.equal(noNext.body.error, "Pick the next step.");
  const noDate = await sales.post(url).set("Origin", ORIGIN).send(spoke(L.id, { follow: "" }));
  assert.equal(noDate.body.error, "Pick the next follow-up date.");
  const mismatch = await sales.post(url).set("Origin", ORIGIN).send(spoke("L1"));
  assert.equal(mismatch.status, 400);

  const ok = await sales.post(url).set("Origin", ORIGIN).send(spoke(L.id));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.saved, true);
  assert.match(ok.body.data.remark, /Spoke: .*next: send the EMI options/);
  const row = await one("SELECT grade, follow_up::text AS f FROM leads WHERE id = $1", [L.id]);
  assert.equal(row.grade, "Warm");
  assert.equal(row.f, tomorrow());
  const act = await one("SELECT outcome, by_name FROM activities WHERE id = $1", [ok.body.data.activityId]);
  assert.equal(act.outcome, "spoke");
  assert.equal(act.by_name, "Asha Verma (desk)");
});

test("idempotency: a retried save with the same key is answered from the first save, not written twice", async () => {
  const L = await callable();
  const url = `/api/leads/${L.id}/activities`, key = "test-key-" + Date.now();
  const body = { id: L.id, outcome: "no_answer", follow: tomorrow() };
  const a = await sales.post(url).set("Origin", ORIGIN).set("Idempotency-Key", key).send(body);
  const b = await sales.post(url).set("Origin", ORIGIN).set("Idempotency-Key", key).send(body);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(b.headers["idempotent-replay"], "true");
  assert.deepEqual(b.body, a.body);
  const n = await one("SELECT count(*)::int AS n FROM activities WHERE lead_id = $1 AND id >= $2", [L.id, a.body.data.activityId]);
  assert.equal(n.n, 1);
  const other = await sales.post("/api/leads").set("Origin", ORIGIN).set("Idempotency-Key", key).send({ name: "X Y", phone: "+91 90000 00001", course: "Applied AI" });
  assert.equal(other.status, 422);
});

test("adding a lead: validation, duplicates by phone, then a new Lead ID", async () => {
  const bad = await sales.post("/api/leads").set("Origin", ORIGIN).send({ name: "Ravi Test", phone: "98450", course: "Applied AI" });
  assert.equal(bad.status, 400);
  const existing = await one("SELECT id, phone FROM leads ORDER BY id LIMIT 1");
  const dup = await sales.post("/api/leads").set("Origin", ORIGIN).send({ name: "Same Person", phone: existing.phone, course: "Applied AI" });
  assert.equal(dup.body.data.duplicate, true);
  assert.equal(dup.body.data.id, existing.id);
  const add = await sales.post("/api/leads").set("Origin", ORIGIN).send({ name: "Ravi Test", phone: "+91 91234 56789", course: "Applied AI", note: "walk-in" });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.match(add.body.data.id, /^L\d+$/);
  const row = await one("SELECT country, stage FROM leads WHERE id = $1", [add.body.data.id]);
  assert.deepEqual(row, { country: "India", stage: "New" });
});

test("recordings: an upload in pieces lands in storage and plays through a redirect", async () => {
  const L = await callable();
  const size = 3000, data = Buffer.alloc(size, 7);
  const start = await sales.post("/api/recordings/uploads").set("Origin", ORIGIN).send({ lead: L.id, name: "call.mp3", size, mime: "audio/mpeg" });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const { uid } = start.body.data;
  const wrong = await sales.put(`/api/recordings/uploads/${uid}/parts/0`).set("Origin", ORIGIN).send({ data: data.subarray(0, 10).toString("base64") });
  assert.equal(wrong.status, 400);
  const done = await sales.put(`/api/recordings/uploads/${uid}/parts/0`).set("Origin", ORIGIN).send({ data: data.toString("base64") });
  assert.equal(done.body.data.done, true);
  assert.match(done.body.data.url, /\/api\/recordings\/[0-9a-f-]{36}\/audio$/);
  const play = await sales.get(new URL(done.body.data.url).pathname);
  assert.equal(play.status, 302);
  // someone else cannot add pieces to my upload
  const s2 = await sales.post("/api/recordings/uploads").set("Origin", ORIGIN).send({ name: "b.mp3", size, mime: "audio/mpeg" });
  const theft = await manager.put(`/api/recordings/uploads/${s2.body.data.uid}/parts/0`).set("Origin", ORIGIN).send({ data: data.toString("base64") });
  assert.equal(theft.status, 404);
  assert.equal((await sales.post("/api/recordings/uploads").set("Origin", ORIGIN).send({ name: "notes.txt", size, mime: "text/plain" })).status, 400);
});

test("1:1 demo: free slots, a booking with an invite, and no double booking of the same time", async () => {
  const leads = (await sales.get("/api/queue")).body.data.q.filter((x) => x.st !== "fix").slice(0, 3);
  const slots = (await sales.get(`/api/leads/${leads[0].id}/demo-slots`)).body.data;
  const slot = slots.days.flatMap((d) => d.slots)[0];
  assert.ok(slot, "there is a free slot");
  const a = await sales.post(`/api/leads/${leads[0].id}/demo-bookings`).set("Origin", ORIGIN).send({ start: slot.t, email: "lead.one@example.com" });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const b = await sales.post(`/api/leads/${leads[1].id}/demo-bookings`).set("Origin", ORIGIN).send({ start: slot.t, email: "lead.two@example.com" });
  assert.equal(b.status, 409);
});

test("assistant: answers from the notes without a key, through the model with one; Reply Helper drafts", async () => {
  const s = await sales.post("/api/assistant").set("Origin", ORIGIN).send({ q: "Is EMI available?" });
  assert.equal(s.body.mode, "search");
  assert.ok(s.body.sources.length > 0);
  const off = await sales.post("/api/assistant").set("Origin", ORIGIN).send({ mode: "reply", msg: "what is the fee?" });
  assert.equal(off.body.mode, "off");
  const seen = [];
  setClaude({ kind: "fake", async ask(x) { seen.push(x); return { text: "REPLY 1: Hi! The fee can be paid in EMIs.\nREPLY 2: EMIs are available.\nNEXT STEP: call tonight", stop: "end_turn" }; } });
  try {
    const r = await sales.post("/api/assistant").set("Origin", ORIGIN).send({ mode: "reply", msg: "what is the fee? call me on +91 98450 12345", lead: { firstName: "Priya", course: "Applied AI Engineer" } });
    assert.equal(r.body.mode, "ai");
    assert.equal(r.body.replies.length, 2);
    assert.equal(r.body.tip, "call tonight");
    const blocked = { kind: "fake", async ask() { return { text: "Use coupon code: SAVE2026 for 20% off", stop: "end_turn" }; } };
    setClaude(blocked);
    const a = await sales.post("/api/assistant").set("Origin", ORIGIN).send({ q: "any discount?" });
    assert.equal(a.body.answer, "I can't help with that one. Please check with the manager.");
  } finally { setClaude(null); }
});

test("manager lists are paginated with a cursor", async () => {
  const p1 = (await manager.get("/api/activities?limit=5")).body.data;
  assert.equal(p1.items.length, 5);
  const p2 = (await manager.get("/api/activities?limit=5&before=" + p1.next)).body.data;
  assert.ok(Number(p2.items[0].id) < Number(p1.items[4].id));
  const cm = (await manager.get("/api/call-mails?status=awaiting_ok")).body.data;
  assert.ok(cm.items.length > 0);
  const id = cm.items[0].id;
  assert.equal((await manager.post(`/api/call-mails/${id}/decision`).set("Origin", ORIGIN).send({ send: true })).body.data.status, "queued");
  assert.equal((await manager.post(`/api/call-mails/${id}/decision`).set("Origin", ORIGIN).send({ send: false })).status, 409);
});

test("payment webhook: signed, stored once, retries change nothing", async () => {
  const L = await one("SELECT id, name, phone FROM leads WHERE stage <> 'Bought' ORDER BY id LIMIT 1");
  const body = JSON.stringify({ id: "pay_test_1", name: L.name, phone: L.phone, amount: 25000, currency: "INR", course: "Applied AI Engineer" });
  const post = (sig, ts = String(Date.now())) => request(app).post("/api/webhooks/payments").set("Content-Type", "application/json")
    .set("X-Timestamp", ts).set("X-Signature", sig === undefined ? sign("test-webhook-secret", ts, body) : sig).send(body);
  assert.equal((await post("00ff")).status, 401);
  assert.equal((await post(undefined, String(Date.now() - 10 * 60000))).status, 401);
  const a = await post();
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.stored, true);
  const b = await post();
  assert.equal(b.body.duplicate, true);
  const lead = await one("SELECT stage FROM leads WHERE id = $1", [L.id]);
  assert.equal(lead.stage, "Bought");
});
