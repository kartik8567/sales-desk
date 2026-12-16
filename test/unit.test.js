// Pure logic: no database. Cron, priority score, remark classifiers, call-mail rules, recordings, assistant helpers.
import "./helpers.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCron, nextRun } from "../src/jobs/cron.js";
import { scoreWhy, noTouch } from "../src/domain/cadence.js";
import { classify, classifyDesk, last10 } from "../src/domain/text.js";
import { decide, sendTime, limitReason } from "../src/domain/callMails.js";
import { parseName } from "../src/domain/recordings.js";
import { parseReplies, mask, BLOCK, REPLY_BLOCK, search, useNotes, fileNotes, searchAnswer } from "../src/domain/assistant.js";
import { inWork, workAdd } from "../src/domain/time.js";
import { sign } from "../src/routes/webhooks.js";
import { loadConfig } from "../src/config.js";

test("cron: steps, ranges, lists and the next run time", () => {
  const c = parseCron("*/10 9-17 * * 1-5");
  assert.deepEqual([...c.min], [0, 10, 20, 30, 40, 50]);
  assert.equal(c.hour.size, 9);
  // Wed 16 Dec 2026 10:03 -> 10:10 the same day
  assert.equal(nextRun("*/10 * * * *", new Date(2026, 11, 16, 10, 3)).getTime(), new Date(2026, 11, 16, 10, 10).getTime());
  // 22:00 daily, asked at 22:00 exactly -> the next day (strictly after)
  assert.equal(nextRun("0 22 * * *", new Date(2026, 11, 16, 22, 0)).getTime(), new Date(2026, 11, 17, 22, 0).getTime());
  // weekdays only: Friday 18:00 -> Monday 09:00
  assert.equal(nextRun("0 9 * * 1-5", new Date(2026, 11, 18, 18, 0)).getTime(), new Date(2026, 11, 21, 9, 0).getTime());
  assert.throws(() => parseCron("* * *"), /5 fields/);
  assert.throws(() => parseCron("61 * * * *"), /out of range/);
});

const lead = (o = {}) => ({ id: "L1", name: "Test Lead", phone: "+91 98000 00000", stage: "New", tab: "Applied AI", source: "", remarks: [], enquiries: 1, last: null, ...o });

test("priority score: funnel stage, webinar, abroad and missed calls move it, with reasons", () => {
  const now = new Date(2026, 11, 16, 15, 0);
  const base = scoreWhy(lead({ last: new Date(now - 10 * 86400000) }), noTouch(), false, now);
  const pay = scoreWhy(lead({ stage: "Payment pending", last: new Date(now - 10 * 86400000) }), noTouch(), true, now);
  assert.ok(pay.s >= base.s + 50, "payment pending + webinar adds a lot");
  assert.ok(pay.why.some(([n, w]) => n === 40 && /Payment pending/.test(w)));
  assert.ok(pay.why.some(([, w]) => /webinar/i.test(w)));
  // brand new and not called: "call fast"
  const fresh = scoreWhy(lead({ last: new Date(now - 3600000) }), noTouch(), false, now);
  assert.ok(fresh.why.some(([, w]) => /call fast/.test(w)));
  // three unanswered calls take points off
  const t = { ...noTouch(), calls: [now - 3e6, now - 2e6, now - 1e6].map((x) => new Date(x)) };
  const missed = scoreWhy(lead({ last: new Date(now - 10 * 86400000) }), t, false, now);
  assert.ok(missed.why.some(([n, w]) => n === -9 && /3 calls not answered/.test(w)));
  // positive reasons come first, then by size; the score stays within 0..100
  const order = pay.why.map(([n]) => n);
  assert.ok(order.findIndex((n) => n < 0) === -1 || order.findIndex((n) => n < 0) > order.findLastIndex((n) => n > 0));
  assert.ok(pay.s <= 100 && missed.s >= 0);
});

test("remark classifiers (daily report)", () => {
  assert.equal(classify("Called, she did not pick up"), "no answer");
  assert.equal(classify("Explained the fee and EMI, will decide by Friday"), "conversation");
  assert.equal(classify("Shared the brochure on WhatsApp"), "text / WhatsApp only");
  assert.equal(classifyDesk("Called, no answer (3:10 pm)"), "no answer");
  assert.equal(classifyDesk("Spoke: working professional. next: demo"), "conversation");
  assert.equal(last10("+91 98450-12345"), "9845012345");
});

test("call-outcome mails: which mail, when, and the limits", () => {
  assert.equal(decide("Not reachable", "")[0], "missed");
  assert.equal(decide("Interested", "")[0], "recap");
  assert.equal(decide("Contacted", "Explained the course, will decide")[0], "recap");
  assert.equal(decide("Contacted", "busy, call back tomorrow")[0], "");
  assert.equal(decide("Contacted", "not interested")[0], "");
  assert.equal(decide("Bought", "")[0], "");
  // a call logged at 23:00 waits for 09:30 the next morning
  assert.equal(sendTime(new Date(2026, 11, 16, 23, 0)).getTime(), new Date(2026, 11, 17, 9, 30).getTime());
  const now = new Date(2026, 11, 16, 15, 0);
  assert.match(limitReason("recap", [{ kind: "recap", status: "sent", sent_at: new Date(now - 5 * 86400000) }], now), /already sent/);
  assert.match(limitReason("missed", [{ kind: "intro", status: "sent", sent_at: new Date(now - 3600000) }], now), /20 hours/);
  assert.equal(limitReason("missed", [], now), "");
});

test("working hours: the clock stops outside the shift", () => {
  assert.equal(inWork(new Date(2026, 11, 16, 14, 0)), true);
  assert.equal(inWork(new Date(2026, 11, 16, 23, 0)), false);
  // 30 working minutes from 21:50 -> 20 minutes into the next shift
  const t = workAdd(new Date(2026, 11, 16, 21, 50), 30);
  assert.equal(t.getHours() * 60 + t.getMinutes(), 13 * 60 + 20);
});

test("recording file names give the phone number and call time", () => {
  const p = parseName("Call recording +91 98450 12345_20261214_153012.mp3");
  assert.equal(p.num, "+919845012345");
  assert.equal(p.callAt.getTime(), new Date(2026, 11, 14, 15, 30, 12).getTime());
});

test("assistant helpers: reply parsing, masking, blocked phrases, note search", () => {
  const r = parseReplies("REPLY 1: \"Hi Priya, happy to help.\"\nREPLY 2: Sure!\nNEXT STEP: call her at 6");
  assert.deepEqual(r.replies, ["Hi Priya, happy to help.", "Sure!"]);
  assert.equal(r.tip, "call her at 6");
  assert.deepEqual(parseReplies("Just one reply").replies, ["Just one reply"]);
  assert.equal(mask("mail a.b@x.com or call +91 98450 12345"), "mail [email] or call [number]");
  assert.ok(BLOCK.some((re) => re.test("Use coupon code: SAVE2026 at checkout")));
  assert.ok(REPLY_BLOCK.some((re) => re.test("We offer 100% placement")));
  const I = useNotes(fileNotes());
  const hits = search("EMI fee instalments", 3, I);
  assert.ok(hits.length > 0);
  assert.match(searchAnswer(hits), /\*\*/);
  assert.match(searchAnswer([]), /could not find/);
});

test("webhook signature and config validation", () => {
  assert.equal(sign("s", "1", "{}"), sign("s", "1", "{}"));
  assert.notEqual(sign("s", "1", "{}"), sign("s", "2", "{}"));
  assert.throws(() => loadConfig({ DATABASE_URL: "", SESSION_SECRET: "short" }), /DATABASE_URL|SESSION_SECRET/);
  assert.throws(() => loadConfig({ DATABASE_URL: "postgres://x", SESSION_SECRET: "x".repeat(40), NODE_ENV: "production" }), /COOKIE_SECURE/);
  const ok = loadConfig({ DATABASE_URL: "postgres://x", SESSION_SECRET: "x".repeat(40), CORS_ORIGINS: "https://a.example, https://b.example" });
  assert.deepEqual(ok.CORS_ORIGINS, ["https://a.example", "https://b.example"]);
});
