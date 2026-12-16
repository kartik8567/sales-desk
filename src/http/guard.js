// Cross-site request protection for cookie-authenticated writes:
//  1. the session cookie is SameSite=Strict;
//  2. a write must come from our own origin (Origin, or Referer when Origin is absent);
//  3. a write with a body must be JSON, which a cross-site HTML form cannot send without a CORS preflight.
// Webhooks are exempt: they carry no cookie and are verified by an HMAC signature instead.
import { config } from "../config.js";
import { HttpError } from "./errors.js";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
export function allowedOrigins(req) {
  const c = config();
  const own = req.protocol + "://" + req.get("host");
  return new Set([c.APP_ORIGIN, own, ...c.CORS_ORIGINS]);
}
export function sameOrigin(req, _res, next) {
  if (SAFE.has(req.method) || req.path.startsWith("/webhooks/")) return next();
  let origin = req.get("origin");
  if (!origin && req.get("referer")) { try { origin = new URL(req.get("referer")).origin; } catch { origin = "null"; } }
  if (origin && !allowedOrigins(req).has(origin)) return next(new HttpError(403, "Wrong origin."));
  const len = Number(req.get("content-length") || 0);
  if ((len > 0 || req.get("transfer-encoding")) && !req.is("application/json")) return next(new HttpError(415, "Send JSON."));
  next();
}
