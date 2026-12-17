# Sales Desk

A mobile-first calling desk for an inside-sales team. The rep opens one app on the phone and works the day's calls:
who to call next and why, a one-tap dial, a short guided call form, WhatsApp reply drafts, call recordings, follow-ups.
The manager gets reports, campaign charts, a daily report by email and alerts when a hot lead is waiting too long.

It is a production rebuild of an internal tool I wrote for an online-course company's inside-sales team, where it is
used every day. The original ran on Vercel serverless functions with Google Apps Script and a Google Sheets CRM behind
it. This version keeps **the same product** (every screen, style, animation and flow of the original frontend; see
[docs/PARITY.md](docs/PARITY.md)) and replaces the backend with a long-running Node.js service, PostgreSQL, a
background worker, S3 and SMTP. The brand is a setting: the demo runs as the fictional **Brightpath Academy**.

| Today (phone) | Call list | Lead brief | Call form |
|---|---|---|---|
| ![Today](docs/screenshots/today-phone.png) | ![Calls](docs/screenshots/calls-phone.png) | ![Lead](docs/screenshots/lead-phone.png) | ![Call form](docs/screenshots/call-form-phone.png) |

| Reply Helper | Ask (assistant) | Login |
|---|---|---|
| ![Reply Helper](docs/screenshots/reply-phone.png) | ![Ask](docs/screenshots/ask-phone.png) | ![Login](docs/screenshots/login-phone.png) |

Manager view on a laptop:

![Today on desktop](docs/screenshots/today-desktop.png)
![Reports](docs/screenshots/reports-desktop.png)
![Campaigns](docs/screenshots/campaigns-desktop.png)

More: [calls](docs/screenshots/calls-desktop.png) · [leads](docs/screenshots/leads-desktop.png) ·
[follow-ups](docs/screenshots/followups-desktop.png) · [pipeline](docs/screenshots/pipeline-desktop.png) ·
[message templates](docs/screenshots/messages-desktop.png)

## The problem

An inside-sales rep at a course company gets leads from ads, webinars, the website and WhatsApp. They sit in a CRM
spreadsheet with one tab per course. Every morning the rep had to work out by hand who to call first, scroll through
remarks to remember what each person said, and type a remark in a fixed format after every call. Leads who pressed
"Pay" but did not finish, or who attended last night's webinar, waited hours. The manager could not see what happened
until someone built a report by hand.

Sales Desk turns that into a call queue with a reason for every position, a call form that will not save an incomplete
call, and background jobs that watch the funnel: alerts, nudges, follow-up mails, reports.

## Features

**For the rep (phone first, iOS look):**
- **Today**: greeting, "Up next" card, counters (to call now, follow-ups, overdue, new), call-back bell, panels for
  nudges, payments, call recordings and push/install cards.
- **Call queue** in urgency order: webinar attendees first (ranked), 1:1-demo deadlines, then callable-now leads by
  **priority score (0-100)** with the reasons as chips ("+10 flagship course", "-9 3 calls not answered"), abroad
  leads by their local call window, the old backlog, and "fix the log" rows last. SLA labels (overdue / due / soon),
  a **waiting timer** on hot leads.
- **Lead brief** before the call: who they are, experience, worries, promises, enquiries, history, events timeline,
  recordings, WhatsApp history, nudge state, paid panel.
- **Call form** with required steps: outcome, how keen, who they are, next step, follow-up date, call-back time, lost
  reason. A call is refused until the note says what they said and what happens next. Saves queue up on a weak signal
  and retry with the same idempotency key, so nothing is saved twice.
- **Reply Helper**: paste a WhatsApp message, get two reply drafts (built-in reply kit at once; Claude when a key is
  set), English or Hinglish, open straight in WhatsApp.
- **Ask**: a floating assistant that answers from the team's notes (BM25 search; Claude on top when a key is set),
  with masking of phone numbers and emails and a block list for promises the team must not make.
- **1:1 demo booking** from free slots, with an ICS calendar invite by email.
- **Call recordings**: upload an mp3 from the phone in 5 MB pieces (S3 multipart), or drop files in the bucket's
  `inbox/` and the matcher attaches them to the lead by the phone number in the file name.
- **Push notifications** (Web Push, VAPID): alerts, due call-backs, new hot leads, payments, start of day.
- **PWA**: installable, service-worker shell cache and offline page, pull to refresh, voice-to-text on notes.

**For the manager:** Reports (today, hour by hour, 7 days, stages, courses, sources, a playbook check), Campaigns
(email and WhatsApp charts, what is still to go, open/read rates), CSV export, call-outcome mail approvals, a daily
report at 09:00 and an end-of-shift report at 22:00 by email, SLA alert mails.

**Background:** call-outcome emails and WhatsApp (intro automatic; missed-call and recap after approval; quiet hours
and limits), auto-nudges for leads called three times without an answer, online payments matched to leads (webhook),
website "pressed pay / came back" signals, webinar attendees added as leads.

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Rep's phone / manager's laptop"]
    PWA["PWA: public/ (app.js, feat/*.js, sw.js)"]
  end
  PWA -- "HTTPS, cookie session" --> ALB["Load balancer"]
  ALB --> APP["app: Node 24 + Express 5<br/>REST API, auth, validation"]
  APP --> PG[("PostgreSQL 16")]
  APP -- "multipart upload, presigned GET" --> S3[("S3 / MinIO<br/>call recordings")]
  APP -. "assistant, Reply Helper" .-> CLAUDE["Claude API<br/>(mock without a key)"]
  WORKER["worker: job runner<br/>cron in Postgres, SKIP LOCKED"] --> PG
  WORKER --> S3
  WORKER -- SMTP --> MAIL["SES / Mailpit"]
  WORKER -. "templates" .-> WA["WhatsApp Cloud API<br/>(mock without a key)"]
  WORKER -. "Web Push" .-> PUSH["Push services"]
  PAY["Payment provider"] -- "HMAC-signed webhook" --> APP
  SITE["Website tracking"] -- "HMAC-signed webhook" --> APP
  META["WhatsApp webhooks"] -- "X-Hub-Signature-256" --> APP
```

- **app** (`src/server.js`, `src/app.js`): stateless HTTP. helmet with the original CSP, pino logs with a request id
  on every line (`X-Request-Id`), one error shape `{ error, requestId }`, `/healthz` (process up) and `/readyz`
  (database + object storage), graceful shutdown on SIGTERM (readiness goes 503, in-flight requests finish, pool closes).
- **worker** (`src/worker.js`): runs the scheduled jobs. Each job is a row in `jobs` with a cron and `next_run_at`; a
  worker claims a due row with `SELECT ... FOR UPDATE SKIP LOCKED` and a lease, so any number of replicas can run and
  each job still runs once. Every run is recorded in `job_runs`.
- **setup** (`scripts/setup.js`): one-shot: migrations (under an advisory lock), bucket, demo seed, dev VAPID keys,
  first call list.
- **Integrations** sit behind small interfaces in `src/services/` (mail, WhatsApp, Claude, web-push, storage). Each
  uses an in-memory mock unless its keys are set, so the whole product runs offline and tests never call the internet.
- **Frontend**: the original `public/` files. Only the fetch layer (`api()` in `public/app.js` maps each original
  "op" to a REST route), brand strings and a username field changed.

### Code map

```
src/
  app.js, server.js, worker.js     HTTP app, web process, worker process
  config.js, brand.js, logger.js   zod-validated env, brand config, pino
  db/        pool.js (pg pool, tx), migrate.js
  http/      auth.js (sessions, bcrypt), guard.js (same-origin + JSON-only writes), idempotency.js, rate.js
  routes/    api.js (REST API), webhooks.js (HMAC-verified webhooks)
  domain/    cadence.js (queue + score), snapshot.js, log.js (save a call), reports.js, campaigns.js, nudge.js,
             paid.js, hotLeads.js, callMails.js, calendar.js, recordings.js, push.js, assistant.js, ...
  jobs/      cron.js, scheduler.js, definitions.js
  services/  mail.js, whatsapp.js, claude.js, webpush.js, storage.js
  web/       pages.js (index.html + manifest + brand.js/brand.css rendered from config/brand.json)
public/      the PWA (unchanged UI)       migrations/  SQL       scripts/  setup, seed, load test, screenshots
```

## Data model

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ push_subscriptions : has
  leads ||--o{ enquiries : "asked for"
  leads ||--o{ remarks : "notes"
  leads ||--o{ activities : "calls and edits"
  leads ||--o| callbacks : "next call-back"
  leads ||--o{ recordings : has
  leads ||--o{ calendar_events : "1:1 demos"
  leads ||--o{ call_mails : "after-call mails"
  leads ||--o| nudges : "auto-nudge state"
  leads ||--o{ messages : "email / WhatsApp"
  campaigns ||--o{ messages : sends
  leads ||--o{ webinar_attendees : attended
  leads ||--o{ payments : paid
  recordings ||--o| upload_sessions : "upload in progress"
  jobs ||--o{ job_runs : history
```

Other tables: `web_events` (site visits / checkout steps), `suppressions` (STOP, bounces), `inbound_messages`
(WhatsApp replies), `queue_snapshots` (the built call list as JSON), `reports` (one per kind per day), `kb_notes`
(assistant notes), `settings` (feature switches), `sent_keys` (once-only sends), `idempotency_keys`, `rate_events`.

Constraints do the integrity work the spreadsheet could not: an indexed last-10-digits phone key for duplicate checks, one open demo per lead
(partial unique index), one report per kind and day, unique payment / web-event / WhatsApp message ids (webhook
retries are no-ops), foreign keys with `ON DELETE CASCADE`, check constraints on ids, roles, kinds, statuses and amounts.
See [migrations/001_init.sql](migrations/001_init.sql).

## Scheduled jobs

All in the team's time zone (`TZ`, default Asia/Kolkata). They replace the Apps Script time triggers.

| Job | Cron | What it does |
|---|---|---|
| `snapshot` | `*/10 * * * *` (+ on start) | Rebuild the call list and scores; add webinar attendees as leads; SLA alert mail (once per lead and reason, in shift hours); phone push events |
| `call-mails` | `*/10 * * * *` | Intro mail/WhatsApp for new enquiries; missed-call and recap mails after the manager's OK; quiet hours 22:00-09:30; limits; 24 h expiry |
| `nudges` | `5 * * * *` | Leads called 3 times with no answer: email day 0, WhatsApp day 2, email day 5; replies bring them back to the top |
| `payments` | `*/15 * * * *` | Match online payments to leads and mark them Bought (the webhook also does it at once) |
| `recordings` | `*/10 * * * *` | Attach files dropped in `inbox/` to leads by the phone number in the file name |
| `daily-report` | `0 9 * * *` | The manager's morning report about yesterday: calls, conversations, playbook flags, follow-ups missed |
| `day-end` | `0 22 * * *` | End-of-shift report about today |
| `cleanup` | `30 3 * * *` | Expired sessions, idempotency keys, rate-limit rows, old job runs, abandoned uploads |

Run one by hand: `docker compose exec worker node src/worker.js --once daily-report`.

## Why not serverless + Sheets

The original worked, and it was the right call to ship fast. It stopped being the right shape once the team relied on it:

- **Concurrency.** Two people saving the same lead raced on a spreadsheet row; Apps Script needed a global lock that
  serialised every save. Here a save locks one lead row (`SELECT ... FOR UPDATE`) inside a transaction, and a demo
  slot is re-checked under the lock so two bookings of the same minute give one booking and one clear error.
- **Data integrity.** A sheet has no types, keys or constraints: duplicate leads, a date typed as text, a stage spelt
  three ways. Postgres has foreign keys, unique and check constraints, and idempotency keys for retried saves and
  webhooks.
- **Quotas and limits.** Apps Script has a 6-minute run limit, daily trigger and mail quotas and a cap of 20 triggers
  per user (the original hit it). Vercel functions time out and cannot hold a schedule. The worker has no such limits
  and scales by adding replicas.
- **Speed.** Reading a 10-sheet CRM took 5-20 s, so the original cached the call list. Here the list is a single
  indexed read; see the load test below.
- **Observability.** Apps Script logs are per-execution and hard to search. Here every request and job run has
  structured JSON logs with a request id, job history in `job_runs`, and health/readiness endpoints for the load balancer.
- **Security.** One shared password per role became real user accounts with bcrypt, httpOnly session cookies,
  login rate limiting, same-origin checks on writes and HMAC-verified webhooks.

## Run it

Requirements: Docker. One command:

```bash
docker compose up --build
```

Then open **http://localhost:8201** (best in a phone-sized window, or on a laptop for the manager view).

| Role | Username | Password |
|---|---|---|
| Sales rep | `asha` | `Desk-demo-2026` |
| Manager | `neha` | `Manager-demo-2026` |

Also running: Mailpit (every mail the app sends) at http://localhost:8221, MinIO console at http://localhost:9202
(`salesdesk` / `salesdesk-dev-secret`). The seed creates 240 synthetic leads, two weeks of calls, webinar attendees,
payments, campaigns, nudges and recordings, so every screen is full on first run. Reset: `docker compose down -v`.

Without Docker (Node 24 and a PostgreSQL 16 you run yourself): `cp .env.example .env`, edit it, then
`npm ci && npm run setup && npm start` and `npm run worker` in a second terminal.

## Configuration and branding

- **Environment**: [.env.example](.env.example). Validated with zod at start; a bad value stops the process with a
  clear message (and production refuses to start without `COOKIE_SECURE=true`).
- **Brand**: everything the user sees about the company comes from [config/brand.json](config/brand.json) and
  `public/brand/`: name, short name, logo and mark (SVG), colours, phone prefix and placeholder, currency, locale and
  time zone, shift hours, courses (names, tabs, score points, fees, syllabus lines used by the reply kit), webinars,
  stages, lost reasons, grades, WhatsApp templates, links. The server renders `index.html`, the manifest, `/brand.js`
  and `/brand.css` from it; `npm run icons` rebuilds the PNG app icons from the mark. To rebrand: edit the JSON,
  replace the two SVGs, restart.
- **Integrations**: set the key and the real client is used; leave it empty and the mock is used.
  `ANTHROPIC_API_KEY` (assistant and Reply Helper), `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`,
  `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` (in development `setup` generates a pair into the database; it is never
  written to the repo or printed), `SMTP_*`, `S3_*`.

## API reference

All JSON. Answers are `{ data: ... }`; errors are `{ error, requestId }`. Cookie session; writes must be same-origin
JSON. `Idempotency-Key` is honoured on saves.

| Method and path | Who | What |
|---|---|---|
| `GET /api/session` · `POST /api/session` · `DELETE /api/session` | anyone | who am I, log in (`{username, password}`, 8 failures / 15 min), log out |
| `GET /api/queue[?fresh=1]` | rep | the call list, counts, leads, meta |
| `GET /api/leads/:id` | rep | lead brief, notes, history, events |
| `POST /api/leads/:id/activities` | rep | save a call / note / edit (idempotent) |
| `POST /api/leads` | rep | add a lead (duplicate check by phone; idempotent) |
| `GET /api/leads/:id/whatsapp` | rep | WhatsApp history with the lead |
| `GET /api/leads/:id/demo-slots` · `POST /api/leads/:id/demo-bookings` | rep | free 1:1 demo slots; book (409 if taken) |
| `POST /api/recordings/uploads` · `PUT /api/recordings/uploads/:uid/parts/:i` | rep | start an upload; send a 5 MB piece |
| `GET /api/recordings[?lead=]` · `POST /api/recordings/match` · `GET /api/recordings/:id/audio` | rep | list, attach to a lead, play (302 to a presigned URL) |
| `GET /api/nudges` · `GET /api/payments` | rep | nudge panel, paid panel |
| `GET /api/push/key` · `POST/DELETE /api/push/subscriptions` · `POST /api/push/test` | rep | Web Push |
| `POST /api/assistant` | rep | Ask (`{q}`) or Reply Helper (`{mode:"reply", msg}`); 40 per 10 min |
| `GET /api/reports` · `GET /api/campaigns` | manager | Reports page, Campaigns page |
| `GET /api/call-mails[?status=&before=&limit=]` · `POST /api/call-mails/:id/decision` | manager | after-call mails waiting for an OK; send or cancel |
| `GET /api/activities[?before=&limit=&lead=]` · `GET /api/settings` | manager | activity log (cursor pagination), feature switches |
| `POST /api/webhooks/payments` · `POST /api/webhooks/site-events` | signed | `X-Timestamp` (ms) + `X-Signature` = hex HMAC-SHA256(`WEBHOOK_SECRET`, `"<ts>.<raw body>"`), 5 min window |
| `GET/POST /api/webhooks/whatsapp` | Meta | verify token handshake; `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET` |
| `GET /healthz` · `GET /readyz` | probes | liveness; readiness (database + storage) |

## Testing

```bash
docker compose up -d postgres     # or any PostgreSQL 16; TEST_DATABASE_URL overrides the default
npm ci
npm run lint
npm test
```

31 tests (node:test + Supertest) run against a real PostgreSQL database (`salesdesk_test`, created and reset by the
tests) with the demo seed: the priority score and cron parser, remark classifiers and call-mail rules, auth (wrong
password, sessions, logout, login rate limit), cross-site write protection, manager-only routes, the call queue order,
call-saving validation and writes, idempotent retries, duplicate leads, chunked recording upload, demo double booking,
the assistant with a fake model (including the blocked-phrase guard), cursor pagination, signed payment webhooks, and
the worker (two workers never claim the same job, run history, attendees added once, recordings matched, mails sent
once, one daily report per day). CI (`.github/workflows/ci.yml`) runs lint and tests with a postgres:16 service and
builds the Docker image.

## Load test

`npm run loadtest` (autocannon; `BASE_URL`, `DURATION`, `CONNECTIONS`) against `docker compose up` on a laptop
(Windows 11, Docker Desktop, one app container, one pool of 10 connections, with other stacks running alongside).

Measured on 17 Dec 2026, `DURATION=15 CONNECTIONS=20`. Important context: the Docker VM had 4 vCPUs and 1.9 GB RAM
shared with seven other projects' stacks (load average about 22, swap in use), so these are a floor, not a ceiling;
the same queries took about a tenth of the time on an idle machine.

| Endpoint | req/s | p50 | p99 | errors |
|---|---|---|---|---|
| `GET /healthz` | 653 | 19 ms | 197 ms | 0 |
| `GET /api/queue` (call list, 240 leads, about 300 KB JSON) | 22 | 687 ms | 2434 ms | 0 |
| `GET /api/leads/:id` (lead brief) | 23 | 290 ms | 4104 ms | 0 |
| `GET /api/reports` (manager, 10 connections) | 12 | 468 ms | 4062 ms | 0 |
| `POST /api/leads/:id/activities` (save a call, transaction + row lock) | 39 | 212 ms | 5899 ms | 0 |

No request failed and no save was lost or doubled under concurrent writes to the same 40 leads. The original
serverless + Sheets version took 5-20 s to build the call list once; here the slowest p50 is under 0.7 s even on a
starved machine. Next steps if it needed more: gzip the queue JSON, cache it per snapshot id with an ETag, and run
more app tasks (the app is stateless).

The call list is served from the latest snapshot (rebuilt by the worker every 10 minutes, or on demand with
`?fresh=1`), with today's saves overlaid live, so the hot read path is a few indexed queries plus JSON. A save is a
transaction that locks one lead row.

## Deploying to AWS

A written guide; nothing here deploys anything.

1. **Image**: build and push to ECR (`docker build -t <acct>.dkr.ecr.<region>.amazonaws.com/sales-desk:<sha> .`).
2. **Database**: RDS for PostgreSQL 16, Multi-AZ, in private subnets; storage encryption on; automated backups.
   Create a user for the app; put `DATABASE_URL` in **Secrets Manager**. For many app tasks add RDS Proxy.
3. **Recordings**: an S3 bucket with Block Public Access on, SSE-S3 (or KMS), a lifecycle rule (e.g. Glacier after
   180 days) and an abort-incomplete-multipart rule (1 day). The task role gets `s3:PutObject/GetObject/ListBucket/
   DeleteObject` on that bucket only. Leave `S3_ENDPOINT` empty and set `S3_REGION`, `S3_BUCKET`,
   `S3_FORCE_PATH_STYLE=false`; drop the access keys (the SDK uses the task role).
4. **Mail**: SES with a verified domain (DKIM, SPF, DMARC); out of the sandbox; SMTP credentials in Secrets Manager.
5. **Compute**: ECS on Fargate, one cluster, three task definitions from the same image:
   - `setup`: `node scripts/setup.js` with `SEED_DEMO=false`, run once per release as a one-off task (migrations).
   - `app`: `node src/server.js`, 2+ tasks across AZs behind an **ALB** (HTTPS with an ACM certificate, health check
     `/readyz`, deregistration delay 15 s to match graceful shutdown). Auto-scale on CPU or ALB request count.
   - `worker`: `node src/worker.js`, 1-2 tasks, no load balancer. Replicas are safe (SKIP LOCKED leases).
   Secrets (`SESSION_SECRET`, `WEBHOOK_SECRET`, `ANTHROPIC_API_KEY`, `WHATSAPP_*`, `VAPID_*`, SMTP) come from
   Secrets Manager via the task definition; set `NODE_ENV=production`, `COOKIE_SECURE=true`, `APP_ORIGIN`,
   `TRUST_PROXY=1`.
6. **Schedules**: the worker keeps its own cron in Postgres, so nothing else is needed. If you prefer the worker to
   scale to zero, use **EventBridge Scheduler** to run `node src/worker.js --once <job>` as an ECS task per job.
7. **Webhooks**: point the payment provider, the site tracker and Meta at `https://<host>/api/webhooks/...`; they
   go through the same ALB. Optionally put AWS WAF in front with a rate rule on `/api/session`.
8. **Observability**: logs to CloudWatch Logs (JSON, query by `reqId` in Logs Insights), alarms on ALB 5xx, target
   health, RDS CPU/connections and a metric filter on `"job error"`.

## Roadmap

- Per-rep queues and lead assignment (the original had one rep; the schema has `user_id` on activities already).
- An admin screen for users, settings and call-mail approvals (today: API only).
- Server-Sent Events so a save on one device updates the other without the 5-minute refresh.
- OpenTelemetry traces; a Grafana board for job durations.
- Full-text search on remarks with `pg_trgm`.
- Move the queue build to incremental updates instead of a full rebuild on every save.

## License

MIT, see [LICENSE](LICENSE).
