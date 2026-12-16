// Environment configuration, validated once at startup. A bad or missing value stops the process with a clear message.
import { z } from "zod";

const bool = z.union([z.boolean(), z.string()]).transform((v) => v === true || /^(1|true|yes|on)$/i.test(String(v)));
const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  APP_ORIGIN: z.string().url().default("http://localhost:8201"),
  CORS_ORIGINS: z.string().default("").transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),
  TRUST_PROXY: z.string().default("loopback"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  BRAND_FILE: z.string().default("config/brand.json"),
  TZ: z.string().default("Asia/Kolkata"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  SESSION_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(14),
  COOKIE_SECURE: bool.default(false),

  S3_ENDPOINT: opt,
  S3_PUBLIC_ENDPOINT: opt,
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("sales-desk-recordings"),
  S3_ACCESS_KEY_ID: opt,
  S3_SECRET_ACCESS_KEY: opt,
  S3_FORCE_PATH_STYLE: bool.default(true),

  SMTP_HOST: opt,
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: opt,
  SMTP_PASS: opt,
  MAIL_FROM: z.string().default("Sales Desk <desk@example.com>"),
  ALERT_TO: z.string().default("").transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),
  REPORT_TO: z.string().default("").transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),

  ANTHROPIC_API_KEY: opt,
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-4-5"),
  WHATSAPP_TOKEN: opt,
  WHATSAPP_PHONE_NUMBER_ID: opt,
  WHATSAPP_API_VERSION: z.string().default("v21.0"),
  VAPID_PUBLIC_KEY: opt,
  VAPID_PRIVATE_KEY: opt,
  VAPID_SUBJECT: z.string().default("mailto:desk@example.com"),
  WEBHOOK_SECRET: opt,
  WHATSAPP_APP_SECRET: opt,
  WHATSAPP_VERIFY_TOKEN: opt,

  WORKER_POLL_MS: z.coerce.number().int().min(200).default(5000),
  WORKER_ID: z.string().default(() => "worker-" + process.pid),
});

let cached;
export function loadConfig(env = process.env) {
  const r = schema.safeParse(env);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error("Invalid environment configuration:\n" + msg);
  }
  const c = r.data;
  // all date maths (shift hours, "today", cron) runs in the team's time zone
  if (env === process.env && process.env.TZ !== c.TZ) process.env.TZ = c.TZ;
  if (c.NODE_ENV === "production" && !c.COOKIE_SECURE) throw new Error("Invalid environment configuration:\n  COOKIE_SECURE must be true in production");
  return c;
}
export function config() {
  if (!cached) cached = loadConfig();
  return cached;
}
/** tests swap the environment */
export function resetConfig() { cached = undefined; }
