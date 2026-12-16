// Call recordings (port of RecUpload.gs, RecordingsMatcher.gs and SdXRecordings.gs).
//   Upload from the desk: the app sends the file in base64 pieces (same protocol as before); each piece becomes one
//   S3 multipart part, so a 40 MB recording never sits in memory and a retried piece simply replaces its part.
//   Inbox: recordings copied from the phone into the bucket's inbox/ prefix are matched to a lead by the phone number in
//   the file name ("Call recording +91 98450 12345_20261214_153012.mp3"); the rest wait for a Lead ID on Home.
import { randomBytes } from "node:crypto";
import { many, one, q } from "../db/pool.js";
import { storage } from "../services/storage.js";
import { settings } from "./settings.js";
import { last10 } from "./text.js";
import { config } from "../config.js";

/** the app's own link to a recording (it redirects to a short-lived signed storage URL) */
export const recUrl = (id) => config().APP_ORIGIN.replace(/\/$/, "") + "/api/recordings/" + id + "/audio";

export const CHUNK = 5 * 1048576, MAX = 40 * 1048576;
const bad = (m, status = 400) => Object.assign(new Error(m), { status, expose: true });
const safeName = (s) => String(s || "recording").replace(/[^\w.\- ()+]/g, "_").slice(0, 120);

export async function startUpload(b, user) {
  const size = Number(b.size), name = safeName(b.name);
  if (!Number.isInteger(size) || size < 1000) throw bad("That file is empty.");
  if (size > MAX) throw bad("That recording is over 40 MB. Pick a shorter one.");
  if (!/\.(mp3|m4a|aac|amr|wav|3gp|3gpp|ogg|oga|opus|webm|mp4|flac|wma)$/i.test(name) && !/^audio\//.test(String(b.mime || ""))) throw bad("That is not an audio file.");
  const lead = /^L\d+$/.test(String(b.lead || "")) ? b.lead : null;
  const key = `recordings/${new Date().toISOString().slice(0, 10)}/${randomBytes(6).toString("hex")}-${name}`;
  const uploadId = await storage().startMultipart(key, String(b.mime || "audio/mpeg"));
  const rec = await one(`INSERT INTO recordings(lead_id, file_name, s3_key, size, mime, source, status, uploaded_by, call_at) VALUES ($1, $2, $3, $4, $5, 'desk', 'uploading', $6, now()) RETURNING id`,
    [lead, name, key, size, String(b.mime || ""), user.name]);
  const uid = randomBytes(12).toString("hex");
  await q("INSERT INTO upload_sessions(uid, recording_id, s3_upload_id, size, chunk, user_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6, now() + interval '2 hours')",
    [uid, rec.id, uploadId, size, CHUNK, user.id]);
  return { uid, chunk: CHUNK, name };
}

/** one piece. Returns { next } or, after the last piece, { done, id, url, name, size } */
export async function putChunk(uid, i, data, user) {
  const s = await one("SELECT u.*, r.s3_key, r.file_name FROM upload_sessions u JOIN recordings r ON r.id = u.recording_id WHERE u.uid = $1", [uid]);
  if (!s || s.expires_at < new Date()) throw bad("The upload expired. Try again.", 410);
  if (s.user_id !== user.id) throw bad("The upload is missing.", 404);
  const parts = Math.ceil(s.size / s.chunk);
  if (!Number.isInteger(i) || i < 0 || i >= parts) throw bad("Bad piece number.");
  const buf = Buffer.from(String(data || ""), "base64");
  const want = i === parts - 1 ? s.size - i * s.chunk : s.chunk;
  if (buf.length !== want) throw bad("A piece arrived with the wrong size. Try again.");
  const etag = await storage().putPart(s.s3_key, s.s3_upload_id, i + 1, buf);
  // record the part atomically; parts may arrive more than once (retries) and that is fine
  const row = await one(`UPDATE upload_sessions SET parts = parts || jsonb_build_object($2::text, $3::text) WHERE uid = $1 RETURNING parts`, [uid, String(i + 1), etag]);
  const have = Object.keys(row.parts).length;
  if (have < parts) return { next: i + 1 };
  const list = Object.entries(row.parts).map(([n, e]) => ({ PartNumber: +n, ETag: e })).sort((a, b) => a.PartNumber - b.PartNumber);
  await storage().complete(s.s3_key, s.s3_upload_id, list);
  await q("UPDATE recordings SET status = 'done' WHERE id = $1", [s.recording_id]);
  await q("DELETE FROM upload_sessions WHERE uid = $1", [uid]);
  return { done: true, id: s.recording_id, url: recUrl(s.recording_id), name: s.file_name, size: s.size };
}

export async function audioUrl(id) {
  const r = await one("SELECT s3_key FROM recordings WHERE id = $1 AND status IN ('done', 'matched', 'unmatched')", [id]);
  return r ? storage().signedGet(r.s3_key, 600) : null;
}

/** phone number and call time from a recorder's file name */
export function parseName(name) {
  const base = String(name || "").replace(/\.[a-z0-9]+$/i, "");
  const num = (/(\+?\d[\d\s-]{8,16}\d)/.exec(base) || [])[1] || "";
  const t = /(20\d\d)[-_]?(\d\d)[-_]?(\d\d)[-_ ]?(\d\d)[-_:]?(\d\d)[-_:]?(\d\d)?/.exec(base);
  const callAt = t ? new Date(+t[1], +t[2] - 1, +t[3], +t[4], +t[5], +(t[6] || 0)) : null;
  const contact = base.replace(/call ?recording/i, "").replace(num, "").replace(t ? t[0] : "", "").replace(/[_-]+/g, " ").trim();
  return { num: num.replace(/[^\d+]/g, ""), callAt, contact: /\d{4}/.test(contact) ? "" : contact };
}

/** the inbox job: claim new files under inbox/, match by phone number, move them under recordings/ */
export async function runMatcher() {
  const files = await storage().list("inbox/");
  let matched = 0, unmatched = 0;
  for (const f of files) {
    if (f.size < 1000) continue;
    const known = await one("SELECT 1 FROM recordings WHERE s3_key = $1", [f.key]);
    if (known) continue;
    const name = f.key.slice("inbox/".length), p = parseName(name), key = "recordings/inbox/" + randomBytes(4).toString("hex") + "-" + safeName(name);
    const leads = p.num ? await many("SELECT id, name FROM leads WHERE phone_key = $1 LIMIT 2", [last10(p.num)]) : [];
    const lead = leads.length === 1 ? leads[0] : null;
    await storage().move(f.key, key);
    await q(`INSERT INTO recordings(lead_id, file_name, s3_key, size, source, status, call_at, number, contact, how, detail, matched_at) VALUES ($1, $2, $3, $4, 'inbox', $5, $6, $7, $8, $9, $10, $11)`,
      [lead && lead.id, name, key, f.size, lead ? "matched" : "unmatched", p.callAt || f.at, p.num, p.contact, lead ? "phone number in the file name" : "",
        lead ? "Attached to " + lead.name : leads.length > 1 ? "Two leads have this number" : p.num ? "No lead has the number " + p.num : "No phone number in the file name", lead ? new Date() : null]);
    if (lead) {
      matched++;
      await q("INSERT INTO activities(lead_id, lead_name, by_name, remark, rec, via) VALUES ($1, $2, 'Auto: recordings', '', $3, 'Desk: recording (auto)')",
        [lead.id, lead.name, recUrl((await one("SELECT id FROM recordings WHERE s3_key = $1", [key])).id)]);
    } else unmatched++;
  }
  await q("INSERT INTO settings(key, value) VALUES ('recordings_last_run', to_jsonb($1::bigint)) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [Date.now()]);
  return { matched, unmatched, files: files.length };
}

const rowOut = (r) => ({ fileId: r.id, file: r.file_name, link: recUrl(r.id), at: r.created_at.getTime(), callAt: r.call_at ? r.call_at.getTime() : 0,
  timeFrom: r.call_at ? "name" : "created", num: r.number, contact: r.contact, status: r.status, lead: r.lead_id || "", leadName: r.lead_name || "", tab: r.tab || "",
  how: r.how, detail: r.detail, fix: r.status === "unmatched" });

export async function recordingsView(leadId) {
  const S = await settings();
  const last = await one("SELECT value FROM settings WHERE key = 'recordings_last_run'");
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const [today, un, recent] = await Promise.all([
    many("SELECT status, count(*)::int AS n FROM recordings WHERE source = 'inbox' AND created_at >= $1 GROUP BY status", [day0]),
    many("SELECT r.*, NULL AS lead_name, NULL AS tab FROM recordings r WHERE r.status = 'unmatched' ORDER BY r.created_at DESC LIMIT 30"),
    many(`SELECT r.*, l.name AS lead_name, l.tab FROM recordings r LEFT JOIN leads l ON l.id = r.lead_id WHERE r.status IN ('matched', 'done') ${leadId ? "AND r.lead_id = $1" : ""} ORDER BY r.created_at DESC LIMIT 20`, leadId ? [leadId] : []),
  ]);
  const t = Object.fromEntries(today.map((r) => [r.status, r.n]));
  return Object.assign({ configured: true, writes: !!S.writes, lastRun: last ? Number(last.value) : 0,
    today: { matched: t.matched || 0, unmatched: t.unmatched || 0, skipped: t.skipped || 0, errors: t.error || 0 },
    unmatched: un.map(rowOut), recent: recent.map(rowOut) }, leadId ? { lead: leadId } : {});
}

export async function fixRecording(file, lead, user) {
  const S = await settings();
  if (!/^L\d{1,7}$/.test(String(lead || ""))) throw bad("Type the Lead ID, like L1234.");
  const L = await one("SELECT id, name FROM leads WHERE id = $1", [lead]);
  if (!L) throw bad("There is no lead " + lead + ".", 404);
  const r = await one("SELECT id FROM recordings WHERE id::text = $1 AND status = 'unmatched'", [String(file)]);
  if (!r) throw bad("That recording is already attached.", 409);
  if (!S.writes) return { saved: false, practice: true, file, lead };
  await q("UPDATE recordings SET lead_id = $2, status = 'matched', how = 'attached by hand', detail = $3, matched_at = now() WHERE id = $1", [r.id, L.id, "Attached to " + L.name + " by " + user.name]);
  await q("INSERT INTO activities(lead_id, lead_name, by_name, remark, rec, via) VALUES ($1, $2, $3, '', $4, 'Desk: recording')", [L.id, L.name, user.name + " (desk)", recUrl(r.id)]);
  return { saved: true, practice: false, file, lead };
}
