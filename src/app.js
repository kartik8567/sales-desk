// The HTTP app: security headers, request ids and logs, the brand-filled app shell, the API and the error handler.
// createApp() has no side effects, so tests mount it with supertest against a real Postgres.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { q } from "./db/pool.js";
import { authenticate } from "./http/auth.js";
import { sameOrigin } from "./http/guard.js";
import { apiRouter } from "./routes/api.js";
import { webhookRouter } from "./routes/webhooks.js";
import { pages } from "./web/pages.js";
import { storage } from "./services/storage.js";

const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));
const state = { shuttingDown: false };
export const markShuttingDown = () => { state.shuttingDown = true; };

function trustProxy(v) {
  if (/^\d+$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return /^true$/i.test(v);
  return v;
}

/** CORS for the extra origins in CORS_ORIGINS (the app itself is same-origin and needs none) */
function cors(req, res, next) {
  const origin = req.get("origin");
  if (origin && config().CORS_ORIGINS.includes(origin)) {
    res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", Vary: "Origin" });
    if (req.method === "OPTIONS") {
      res.set({ "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE", "Access-Control-Allow-Headers": "content-type,idempotency-key", "Access-Control-Max-Age": "600" });
      return res.sendStatus(204);
    }
  }
  next();
}

export function createApp() {
  const c = config();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxy(c.TRUST_PROXY));
  app.set("etag", "strong");

  app.use(pinoHttp({
    logger: logger(),
    genReqId: (req, res) => {
      const given = req.headers["x-request-id"];
      const id = typeof given === "string" && /^[\w.-]{8,100}$/.test(given) ? given : randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    autoLogging: { ignore: (req) => req.url === "/healthz" || req.url === "/readyz" },
    customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
    serializers: { req: (r) => ({ id: r.id, method: r.method, url: r.url }), res: (r) => ({ statusCode: r.statusCode }) },
  }));

  // the same policy the original site sent, plus nothing new: scripts only from here, fonts from Google Fonts
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["https://fonts.gstatic.com"], imgSrc: ["'self'", "data:"], mediaSrc: ["'self'", "blob:"], connectSrc: ["'self'"],
      frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], objectSrc: ["'none'"],
      upgradeInsecureRequests: c.COOKIE_SECURE ? [] : null,
    } },
    strictTransportSecurity: c.COOKIE_SECURE ? { maxAge: 15552000 } : false,
    referrerPolicy: { policy: "no-referrer" },
    crossOriginEmbedderPolicy: false,
  }));
  app.use((_req, res, next) => { res.set("X-Robots-Tag", "noindex, nofollow"); next(); });

  // ---------------------------------------------------------------- health
  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  app.get("/readyz", async (_req, res) => {
    if (state.shuttingDown) return res.status(503).json({ ok: false, why: "shutting down" });
    const checks = {};
    try { await q("SELECT 1"); checks.db = "ok"; } catch (e) { checks.db = e.message; }
    try { await storage().ping(); checks.storage = "ok"; } catch (e) { checks.storage = e.message; }
    const ok = Object.values(checks).every((v) => v === "ok");
    res.status(ok ? 200 : 503).json({ ok, checks });
  });

  // ---------------------------------------------------------------- the app shell (brand filled in)
  const shell = (res, type, body, cache = "no-cache") => res.type(type).set("cache-control", cache).send(body);
  app.get(["/", "/index.html"], (_req, res) => shell(res, "html", pages().index));
  app.get("/manifest.webmanifest", (_req, res) => shell(res, "application/manifest+json", pages().manifest));
  app.get("/brand.js", (_req, res) => shell(res, "application/javascript", pages().brandJs));
  app.get("/brand.css", (_req, res) => shell(res, "text/css", pages().brandCss));
  app.use(express.static(PUBLIC, {
    index: false, extensions: false, fallthrough: true,
    setHeaders: (res, path) => res.set("cache-control", /[\\/](icons|brand)[\\/]/.test(path) ? "public, max-age=86400" : "no-cache"),
  }));

  // ---------------------------------------------------------------- the API
  const raw = (req, _res, buf) => { req.rawBody = buf.toString("utf8"); };
  app.use("/api/webhooks", express.json({ limit: "1mb", verify: raw }), webhookRouter());
  app.use("/api", cors, (req, _res, next) => { res_noStore(_res); next(); });
  app.put("/api/recordings/uploads/:uid/parts/:i", express.json({ limit: "8mb" }));
  app.use("/api", express.json({ limit: "200kb" }), sameOrigin, authenticate, apiRouter());

  app.use((req, res) => (req.accepts("html") ? res.status(404).type("text").send("Not found") : res.status(404).json({ error: "Not found." })));

  // ---------------------------------------------------------------- errors: one shape, { error }, and a request id to quote
  app.use((err, req, res, _next) => {
    let status = err.status || err.statusCode || 500, message = err.expose ? err.message : "Something went wrong on the server.";
    if (err.type === "entity.parse.failed") message = "Bad JSON.";
    if (err.type === "entity.too.large") { status = 413; message = "That piece is too big."; }
    if (status >= 500) req.log.error({ err }, "request failed");
    if (res.headersSent) return;
    res.status(status).json({ error: message, ...(status >= 500 ? { requestId: req.id } : {}) });
  });
  return app;
}

function res_noStore(res) { res.set("cache-control", "no-store"); }
