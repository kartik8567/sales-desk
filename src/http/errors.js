// One error type for "the caller did something wrong": its message is safe to show in the app.
export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.expose = true; if (extra) Object.assign(this, extra); }
}
export const badRequest = (m) => new HttpError(400, m);
export const notFound = (m = "Not found.") => new HttpError(404, m);
