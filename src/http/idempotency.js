// Idempotency-Key for saves. The app sends a key with each call log / new lead and the same key again on "Try again",
// so a save whose answer was lost on a weak signal is never written twice.
//   first request:   reserve (user, key) -> run -> store the status and JSON answer
//   a retry:         the stored answer is returned as is (header Idempotent-Replay: true)
//   a parallel copy: 409 while the first one is still running
import { one, q } from "../db/pool.js";
import { HttpError } from "./errors.js";

const KEY = /^[A-Za-z0-9._:-]{8,100}$/;
export async function idempotent(req, res, next) {
  const key = req.get("idempotency-key");
  if (!key || !req.user) return next();
  if (!KEY.test(key)) return next(new HttpError(400, "Bad Idempotency-Key."));
  const route = req.method + " " + req.baseUrl + req.path;
  const got = await one(`INSERT INTO idempotency_keys(key, user_id, route, status, response) VALUES ($1, $2, $3, 0, '{}'::jsonb)
    ON CONFLICT (user_id, key) DO NOTHING RETURNING key`, [key, req.user.id, route]);
  if (!got) {
    const prev = await one("SELECT route, status, response FROM idempotency_keys WHERE user_id = $1 AND key = $2", [req.user.id, key]);
    if (prev && prev.route !== route) return next(new HttpError(422, "This Idempotency-Key was used for another request."));
    if (!prev || prev.status === 0) return next(new HttpError(409, "This save is still in progress."));
    res.set("Idempotent-Replay", "true");
    return res.status(prev.status).json(prev.response);
  }
  // capture the answer; a server error frees the key so the save can be tried again
  const json = res.json.bind(res);
  res.json = (body) => {
    const status = res.statusCode;
    const done = status >= 500 ? q("DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2", [req.user.id, key])
      : q("UPDATE idempotency_keys SET status = $3, response = $4::jsonb WHERE user_id = $1 AND key = $2", [req.user.id, key, status, JSON.stringify(body)]);
    done.catch((e) => req.log.error({ err: e }, "idempotency store failed")).finally(() => json(body));
    return res;
  };
  next();
}
