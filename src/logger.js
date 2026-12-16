import pino from "pino";
import { config } from "./config.js";

let log;
export function logger() {
  if (!log) {
    const c = config();
    log = pino({ level: c.NODE_ENV === "test" ? "silent" : c.LOG_LEVEL, base: { service: process.argv[1] && /worker/.test(process.argv[1]) ? "worker" : "app" },
      redact: { paths: ["req.headers.cookie", "req.headers.authorization", "*.password", "*.password_hash", "res.headers['set-cookie']"], censor: "[redacted]" } });
  }
  return log;
}
