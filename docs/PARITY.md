# Parity checklist

This checklist was written before any backend code. It lists every screen and feature of the original Sales Desk
(a PWA on Vercel functions + Google Apps Script + a Google Sheets CRM). Each line is ticked once it is ported and
checked against the running app (`docker compose up --build`, seeded data) on 16-17 Dec 2026 with a scripted
Edge walkthrough (phone viewport as the rep, desktop as the manager) plus the API tests. Items marked *(code + test)*
need a real phone feature (speech, push service, going offline) and were checked in code and through the API, not by hand.

Frontend rule: `public/` is the original frontend, copied file for file. Only these kinds of edits were made:
fetch calls pointed at the new REST API (one mapping table in `api()`), brand strings/links/courses read from
`config/brand.json`, real data removed, and a username field added to the login card (the original had one shared
password per role; the new backend has real user accounts).

## Screens (public/app.js + public/feat/*.js)

- [x] Login card: logo, "Sales Desk", password, error line, rate-limited (now username + password)
- [x] Loading: top progress bar, "Still loading…" note after 4 s / 11 s, skeleton on first load
- [x] Saved snapshot on device (12 h) shown at once, then refreshed; "Saved list from … · updating…"
- [x] Sidebar (desktop) / iOS tab bar (phone) with Today, Calls, Reply, Leads, More sheet
- [x] Today (home): greeting with first name and date, counters, "Call next" card, feature panels (push card, install card, nudges, paid today, recordings, campaigns summary for manager)
- [x] Calls: today's call queue in urgency order, P1–P3 badge with score, "Why P1" chips (+points reasons), waiting timer, webinar attendee tag/card, SLA labels (overdue/due/soon/later), one-tap dial, call form
- [x] Call form: outcomes (No answer, Busy, Spoke, Sent a message, Enrolled, Not interested, Wrong number, Add a note), required call steps (who they are, budget, decision maker, when they join, next step, remark ≥ 15 chars), grade, follow-up date, call-back time, lost reason, recording drop zone, summary line, Ctrl+Enter
- [x] Save queue: saves run one after another, "Saving…" pill, red "did not go through" bar with Try again / Open the lead / Dismiss
- [x] Call-back bell with count, toast + notification when a call-back is due
- [x] Reply (Reply Helper page): paste a WhatsApp message, two drafts (built-in kit instantly, AI when a key is set), English/Hinglish, copy, open in WhatsApp, log on lead
- [x] Leads: filters (new not called, called recently, by stage/course/grade), search, add a lead, CSV export (manager)
- [x] Lead panel / full lead page: brief (who, years, pitch, worries, promises), priority and why, notes (remarks), history, events timeline, info (email, city, source, deal), edit details, recordings, "Send on WhatsApp" strip, WhatsApp history, 1:1 demo booking, nudge state, paid panel
- [x] Follow-ups: due today / overdue / upcoming
- [x] Pipeline: stages board with counts
- [x] Messages: WhatsApp templates per stage (missed, hello, after, check, demo, pay) with {name}{course}{rep}
- [x] Reports (manager only): today's numbers, 7 days, hours heat map, first/last call, playbook-check rows (compliance flags), refresh
- [x] Campaigns (manager only): totals, charts (per-day email/WhatsApp, 21 days), email + WhatsApp campaign tables, what is still to go, problems
- [x] Global search (name, phone, ID) with results dropdown and Cancel on phones
- [x] Pull-to-refresh, refresh button, auto refresh every 5 min when idle
- [x] Floating "Ask" button + assistant chat (chips, history, sources, BM25 search fallback)
- [x] Toasts (iOS-style drop-down), offline banner, practice-mode banner (offline: *code + test*)
- [x] PWA: manifest, icons, service worker shell cache + offline page, install card (Android prompt / iPhone instructions)
- [x] Push notifications: turn-on card, More-sheet row, test notification, turn off, resubscribe on key change (sw.js) (delivery: *code + test*; mock sender without a push service)
- [x] Voice-to-text button on note fields (browser speech API) *(code + test)*

## API (original op → new route)

| Original op | New route | Ported |
|---|---|---|
| GET /api/desk (who am I) | GET /api/session | [x] |
| login | POST /api/session | [x] |
| logout | DELETE /api/session | [x] |
| queue | GET /api/queue | [x] |
| lead | GET /api/leads/:id | [x] |
| log | POST /api/leads/:id/activities | [x] |
| add | POST /api/leads | [x] |
| manager | GET /api/reports | [x] |
| up_start / up_chunk | POST /api/recordings/uploads, PUT /api/recordings/uploads/:uid/parts/:i | [x] |
| x_nudge | GET /api/nudges | [x] |
| x_paid | GET /api/payments | [x] |
| x_recordings / x_recfix | GET /api/recordings, POST /api/recordings/match | [x] |
| x_push_sub / x_push_unsub | POST / DELETE /api/push/subscriptions | [x] |
| /api/push GET / POST test | GET /api/push/key, POST /api/push/test | [x] |
| x_demo_slots / x_demo_book | GET /api/leads/:id/demo-slots, POST /api/leads/:id/demo-bookings | [x] |
| x_campaigns_mgr | GET /api/campaigns (manager) | [x] |
| x_wahist | GET /api/leads/:id/whatsapp | [x] |
| /api/assistant (ask + reply mode) | POST /api/assistant | [x] |
| (new) payments webhook | POST /api/webhooks/payments (HMAC signed) | [x] |
| (new) site events webhook | POST /api/webhooks/site-events (HMAC signed) | [x] |
| (new) WhatsApp delivery + replies | GET/POST /api/webhooks/whatsapp (Meta signature) | [x] |
| (new) activity log | GET /api/activities (manager, cursor pagination) | [x] |
| (new) call-mail approvals (was a sheet tab) | GET /api/call-mails, POST /api/call-mails/:id/decision | [x] |

## Backend logic (Apps Script → Node modules)

- [x] Priority score and reasons (SalesCadence `scScoreWhy_`) → `scoreWhy` in `src/domain/cadence.js`
- [x] Lead merge across course tabs, touches, who/years, worries, promises (`scLeads_`, `scTouches_`) → `src/domain/cadence.js`
- [x] Call queue build: demo SLA, webinar attendees first, reached-no-follow-up, 6-attempt cadence, backlog cap, nurture, fix-the-log rows, sort order, counts (`scBuild_`) → `src/domain/cadence.js`
- [x] Shift / working-time helpers, lead local-time call window by country code (`scWorkAdd_`, `scWindow_`)
- [x] Queue snapshot every 10 min + on demand (`fresh`) → worker job `snapshot`, table `queue_snapshots`
- [x] SLA alerts by email, once per alert key, in work hours (`scAlert_`) → part of job `snapshot`
- [x] Hot-lead routing: pressed Pay but not paid, came back to the site (`HotLeads.gs`) → `src/domain/hotLeads.js`
- [x] Call logging rules and validation, auto stages, remark stamp, activity row, call-back map, done-today, practice mode (`sdLog_`)
- [x] Add a lead with duplicate check on last 10 digits (`sdAdd_`)
- [x] Lead detail: notes, history, events timeline, info (`sdLead_`)
- [x] Manager report: 7 days, hours, today, playbook-check rows (`sdManager_`, `scCompliance_`)
- [x] Auto-nudge for parked never-reached leads: email day 0, WhatsApp day 2, email day 5; comes-back signals; snapshot hook (`SdXNudge.gs`) → job `nudges`
- [x] Online payments matched to leads, Bought stage written, snapshot hook (`SdXPaid.gs`) → webhook + job `payments`
- [x] Push events (alerts, call-backs, P1, new leads, webinar list, paid, start of day), once each, 4 per device (`SdXPush.gs`) → `src/domain/push.js`, part of job `snapshot`
- [x] Recordings: chunked upload (now S3 multipart), auto-match inbox by phone number in the file name, manual fix (`RecUpload.gs`, `RecordingsMatcher.gs`, `SdXRecordings.gs`) → job `recordings`
- [x] Demo slots and booking, call-back events, ICS invite (`SdXCalendar.gs`; Google Calendar → own `calendar_events` table + ICS email)
- [x] Campaign stats and per-lead WhatsApp history (`SdXCampaigns.gs`) → `messages` + `campaigns` tables
- [x] Call-outcome emails/WhatsApp: intro auto, missed/recap need approval, quiet hours, limits, expiry (`CallOutcomeMails.gs`) → job `call-mails`
- [x] Daily supervision report at 9 AM about yesterday (the original manager report script, renamed "daily report") → job `daily-report`
- [x] End-of-day report at 10 PM (`SdXDayReport.gs`) → job `day-end`
- [x] Assistant: BM25 over the knowledge base, Claude when a key is set, masking, blocked phrases, Reply Helper mode, 40 per 10 min (`api/assistant.js`)
- [x] Push sender with host allow-list and payload cleaning (`api/push.js`)

## Not ported, and why

- **Payment checkout / payment links.** The owner asked to drop the checkout. The Sales Desk never took payments itself;
  it only read the payment provider's export. That is kept as a generic HMAC-signed webhook (`/api/webhooks/payments`)
  with no provider branding. "Fee + seat link" WhatsApp buttons use `seatUrl` from `config/brand.json`.
- **Google Calendar / Google Drive / Google Sheets.** Replaced by Postgres tables, S3 and ICS email invites. The
  spreadsheet itself (and the manager editing rows in it) has no screen in the original desk, so none was added; the
  "Outgoing emails" approval tab became two API routes.
- **Real course facts, prices, coupons, trainers, phone numbers and the recordings-only price pitch.** Replaced by the
  fictional Brightpath Academy catalogue in `config/brand.json`; hidden coupon codes were never ported.
- **Approving after-call mails in a screen.** The original approval happened in a sheet tab, not in the desk, so it
  stays API-only here (`/api/call-mails`); an admin screen is on the roadmap.
- **Google Fonts.** Inter is loaded from the system font stack fallback when offline; the stylesheet link is kept and allowed in the CSP.
