// Users, passwords (bcrypt) and server-side sessions. The cookie holds a random token; the database holds its sha256,
// so a leaked database cannot be replayed as a login. Roles: "sales" (the desk) and "manager" (also Reports, Campaigns).
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { config } from "../config.js";
import { one, q } from "../db/pool.js";
import { HttpError } from "./errors.js";
import { countRecent, record } from "./rate.js";

export const COOKIE = "sd_session";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const LOGIN_WINDOW = 15 * 60000, LOGIN_MAX = 8;
// a real hash to compare against when the user does not exist, so both paths take the same time
const DUMMY = bcrypt.hashSync("not-a-real-password", 10);

export const hashPassword = (pw) => bcrypt.hash(pw, 12);

function cookieOpts() {
  const c = config();
  return { httpOnly: true, secure: c.COOKIE_SECURE, sameSite: "strict", path: "/", maxAge: c.SESSION_HOURS * 3600 * 1000 };
}
const readCookie = (req) => {
  const raw = String(req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  return raw ? decodeURIComponent(raw.slice(COOKIE.length + 1)) : "";
};
export const publicUser = (u) => ({ role: u.role, name: u.name, username: u.username });

export async function login(req, res) {
  const username = String((req.body && req.body.username) || "").trim().toLowerCase().slice(0, 40);
  const password = String((req.body && req.body.password) || "");
  if (!username || !password) throw new HttpError(400, "Enter your username and password.");
  const bucket = "login:" + req.ip + ":" + username;
  if (await countRecent(bucket, LOGIN_WINDOW) >= LOGIN_MAX) throw new HttpError(429, "Too many tries. Wait 15 minutes.");
  const u = await one("SELECT id, username, name, role, password_hash, active FROM users WHERE username = $1", [username]);
  const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY);
  if (!u || !ok || !u.active) {
    await record(bucket);
    throw new HttpError(401, "Wrong username or password.");
  }
  const token = randomBytes(32).toString("base64url");
  await q("INSERT INTO sessions(token_hash, user_id, expires_at, ip, user_agent) VALUES ($1, $2, now() + make_interval(hours => $3), $4, $5)",
    [sha(token), u.id, config().SESSION_HOURS, req.ip, String(req.headers["user-agent"] || "").slice(0, 200)]);
  res.cookie(COOKIE, token, cookieOpts());
  req.log.info({ user: u.username }, "login");
  return publicUser(u);
}

export async function logout(req, res) {
  const token = readCookie(req);
  if (token) await q("DELETE FROM sessions WHERE token_hash = $1", [sha(token)]);
  const { maxAge: _m, ...o } = cookieOpts();
  res.clearCookie(COOKIE, o);
  return { ok: true };
}

/** middleware: req.user from the session cookie (or nothing) */
export async function authenticate(req, _res, next) {
  const token = readCookie(req);
  if (token) {
    const u = await one(`SELECT u.id, u.username, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(token)]);
    if (u) req.user = u;
  }
  next();
}
export function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, "Please log in."));
  next();
}
export const requireRole = (role) => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, "Please log in."));
  if (req.user.role !== role) return next(new HttpError(403, "Only the manager can open this."));
  next();
};
