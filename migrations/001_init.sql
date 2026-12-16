-- Sales Desk schema. Every table the Apps Script version kept in sheet tabs, script properties or the cache.

CREATE TABLE users (
  id            bigserial PRIMARY KEY,
  username      text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{2,40}$'),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  email         text,
  role          text NOT NULL CHECK (role IN ('sales', 'manager')),
  password_hash text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,               -- sha256 of the cookie value; the raw token is never stored
  user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  ip          text,
  user_agent  text
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

-- Feature switches (was: script properties such as SD_WRITES, SC_MODE, SDX_*).
CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE lead_no_seq START 1001;

-- One row per person (the sheet had one row per course tab, merged by Lead ID at read time).
CREATE TABLE leads (
  id             text PRIMARY KEY CHECK (id ~ '^L[0-9]+$'),
  name           text NOT NULL DEFAULT '',
  phone          text NOT NULL DEFAULT '',
  phone_key      text GENERATED ALWAYS AS (right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)) STORED,
  email          text NOT NULL DEFAULT '',
  city           text NOT NULL DEFAULT '',
  country        text NOT NULL DEFAULT '',
  source         text NOT NULL DEFAULT '',
  assigned_to    text NOT NULL DEFAULT '',
  tab            text NOT NULL,                     -- main course tab (highest priority of its enquiries)
  stage          text NOT NULL DEFAULT 'New',
  grade          text NOT NULL DEFAULT '',
  lost_reason    text NOT NULL DEFAULT '',
  follow_up      date,
  deal_value     numeric(12, 2),
  web_score      text NOT NULL DEFAULT '',
  last_contacted timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leads_phone_key_idx ON leads(phone_key);
CREATE INDEX leads_email_idx ON leads(lower(email)) WHERE email <> '';
CREATE INDEX leads_stage_idx ON leads(stage);
CREATE INDEX leads_follow_idx ON leads(follow_up);

-- Every enquiry (website form, ad form, chatbot, webinar sign-up): the "Enquiry History" cell of each course tab.
CREATE TABLE enquiries (
  id       bigserial PRIMARY KEY,
  lead_id  text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  tab      text NOT NULL,
  at       timestamptz NOT NULL,
  text     text NOT NULL DEFAULT ''
);
CREATE INDEX enquiries_lead_idx ON enquiries(lead_id, at);

-- Remarks ("⚪ 04 Oct · text"), oldest first.
CREATE TABLE remarks (
  id       bigserial PRIMARY KEY,
  lead_id  text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  at       timestamptz NOT NULL DEFAULT now(),
  text     text NOT NULL CHECK (length(text) <= 2000),
  by_name  text NOT NULL DEFAULT ''
);
CREATE INDEX remarks_lead_idx ON remarks(lead_id, at, id);

-- The CRM's Activity log: one row per change.
CREATE TABLE activities (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  lead_id    text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  lead_name  text NOT NULL DEFAULT '',
  by_name    text NOT NULL DEFAULT '',
  user_id    bigint REFERENCES users(id) ON DELETE SET NULL,
  stage      text NOT NULL DEFAULT '',
  grade      text NOT NULL DEFAULT '',
  remark     text NOT NULL DEFAULT '',
  follow_up  date,
  rec        text NOT NULL DEFAULT '',
  via        text NOT NULL DEFAULT '',
  tab        text NOT NULL DEFAULT '',
  call_type  text NOT NULL DEFAULT '',
  outcome    text
);
CREATE INDEX activities_lead_idx ON activities(lead_id, at DESC);
CREATE INDEX activities_at_idx ON activities(at);

-- "Call me at 6:30": the date lives on the lead, the time here (was: SD_CB property).
CREATE TABLE callbacks (
  lead_id text PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  at      timestamptz NOT NULL
);

-- Webinar Follow-ups tab: the ranked attendee list after each webinar.
CREATE TABLE webinar_attendees (
  id         bigserial PRIMARY KEY,
  webinar    text NOT NULL,
  webinar_at timestamptz,
  lead_id    text REFERENCES leads(id) ON DELETE SET NULL,
  name       text NOT NULL DEFAULT '',
  phone      text NOT NULL DEFAULT '',
  email      text NOT NULL DEFAULT '',
  course     text NOT NULL DEFAULT '',
  level      smallint NOT NULL DEFAULT 3 CHECK (level BETWEEN 1 AND 6),
  rank       int NOT NULL DEFAULT 0,
  minutes    int NOT NULL DEFAULT 0,
  said       text NOT NULL DEFAULT '',
  cared      text NOT NULL DEFAULT '',
  match      text NOT NULL DEFAULT '',
  first_seen timestamptz NOT NULL DEFAULT now(),
  added_at   timestamptz
);
CREATE INDEX webinar_attendees_lead_idx ON webinar_attendees(lead_id);

-- Website visits and checkout clicks (HotLeads: pressed Pay but did not pay, came back to the site).
CREATE TABLE web_events (
  id        bigserial PRIMARY KEY,
  at        timestamptz NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('visit', 'checkout')),
  what      text NOT NULL DEFAULT '',          -- visit tag, or checkout step: 'Pressed Pay', 'Typed details', 'Paid'
  phone     text NOT NULL DEFAULT '',
  phone_key text GENERATED ALWAYS AS (right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)) STORED,
  email     text NOT NULL DEFAULT '',
  name      text NOT NULL DEFAULT '',
  country   text NOT NULL DEFAULT '',
  course    text NOT NULL DEFAULT '',
  total     text NOT NULL DEFAULT '',
  visits    int NOT NULL DEFAULT 0,
  ext_id    text UNIQUE                         -- the sender's event id: a retried webhook is stored once
);
CREATE INDEX web_events_phone_idx ON web_events(phone_key, at);
CREATE INDEX web_events_at_idx ON web_events(at);

-- Online payments from the payment provider's webhook (no checkout lives in this app).
CREATE TABLE payments (
  id          text PRIMARY KEY,                -- provider payment id: retries of the same webhook are no-ops
  at          timestamptz NOT NULL,
  name        text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  phone_key   text GENERATED ALWAYS AS (right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)) STORED,
  email       text NOT NULL DEFAULT '',
  amount      numeric(12, 2) NOT NULL CHECK (amount >= 0),
  currency    text NOT NULL DEFAULT 'INR',
  course      text NOT NULL DEFAULT '',
  lead_id     text REFERENCES leads(id) ON DELETE SET NULL,
  written_at  timestamptz,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_at_idx ON payments(at DESC);

-- Email and WhatsApp campaigns, and every message sent or still to go.
CREATE TABLE campaigns (
  id      bigserial PRIMARY KEY,
  kind    text NOT NULL CHECK (kind IN ('email', 'whatsapp')),
  title   text NOT NULL,
  sub     text NOT NULL DEFAULT '',
  url     text NOT NULL DEFAULT '',
  active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE messages (
  id           bigserial PRIMARY KEY,
  campaign_id  bigint REFERENCES campaigns(id) ON DELETE SET NULL,
  lead_id      text REFERENCES leads(id) ON DELETE SET NULL,
  channel      text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  recipient    text NOT NULL,
  item         text NOT NULL DEFAULT '',        -- which email / template
  status       text NOT NULL CHECK (status IN ('scheduled', 'sent', 'delivered', 'opened', 'clicked', 'read', 'failed')),
  why          text NOT NULL DEFAULT '',
  provider_id  text UNIQUE,                     -- the WhatsApp/email provider's message id (status webhooks)
  test         boolean NOT NULL DEFAULT false,
  scheduled_at timestamptz,
  sent_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_campaign_idx ON messages(campaign_id, status);
CREATE INDEX messages_lead_idx ON messages(lead_id, created_at DESC);
CREATE INDEX messages_recipient_idx ON messages(recipient);
CREATE INDEX messages_sent_idx ON messages(sent_at);

-- Never email again after a bounce or an unsubscribe; never WhatsApp after STOP.
CREATE TABLE suppressions (
  recipient text PRIMARY KEY,
  reason    text NOT NULL,
  at        timestamptz NOT NULL DEFAULT now()
);

-- Call-outcome mails: intro (automatic), missed and recap (need a manager's OK).
CREATE TABLE call_mails (
  id           bigserial PRIMARY KEY,
  lead_id      text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('intro', 'missed', 'recap')),
  status       text NOT NULL CHECK (status IN ('awaiting_ok', 'queued', 'sent', 'test_sent', 'cancelled', 'expired', 'skipped', 'error')),
  activity_id  bigint REFERENCES activities(id) ON DELETE SET NULL,
  email        text NOT NULL DEFAULT '',
  subject      text NOT NULL DEFAULT '',
  detail       text NOT NULL DEFAULT '',
  approved_by  text,
  approved_at  timestamptz,
  send_after   timestamptz,
  sent_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (activity_id, kind)
);
CREATE INDEX call_mails_status_idx ON call_mails(status, send_after);
CREATE INDEX call_mails_lead_idx ON call_mails(lead_id, created_at DESC);

-- Auto-nudges for leads called 3+ times and never reached.
CREATE TABLE nudges (
  lead_id    text PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  status     text NOT NULL CHECK (status IN ('parked', 'done', 'back', 'stopped', 'skipped', 'ended')),
  step       smallint NOT NULL DEFAULT 0,
  parked_at  timestamptz NOT NULL DEFAULT now(),
  last_at    timestamptz,
  calls      int NOT NULL DEFAULT 0,
  note       text NOT NULL DEFAULT '',
  back_why   text NOT NULL DEFAULT '',
  back_at    timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE push_subscriptions (
  id         bigserial PRIMARY KEY,
  endpoint   text NOT NULL UNIQUE,
  keys       jsonb NOT NULL,
  user_id    bigint REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL,
  device     text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz
);

-- Keys of things already announced once (push events, SLA alerts, webinar auto-adds).
CREATE TABLE sent_keys (
  key  text PRIMARY KEY,
  kind text NOT NULL,
  at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sent_keys_kind_at_idx ON sent_keys(kind, at);

-- Call recordings: uploads from the desk (S3 multipart) and files dropped into the inbox/ prefix (auto-matched).
CREATE TABLE recordings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     text REFERENCES leads(id) ON DELETE SET NULL,
  file_name   text NOT NULL,
  s3_key      text NOT NULL UNIQUE,
  size        bigint NOT NULL CHECK (size >= 0),
  mime        text NOT NULL DEFAULT '',
  source      text NOT NULL CHECK (source IN ('desk', 'inbox')),
  status      text NOT NULL CHECK (status IN ('uploading', 'done', 'matched', 'unmatched', 'skipped', 'error')),
  call_at     timestamptz,
  number      text NOT NULL DEFAULT '',
  contact     text NOT NULL DEFAULT '',
  how         text NOT NULL DEFAULT '',
  detail      text NOT NULL DEFAULT '',
  uploaded_by text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  matched_at  timestamptz
);
CREATE INDEX recordings_lead_idx ON recordings(lead_id);
CREATE INDEX recordings_status_idx ON recordings(status, created_at DESC);

CREATE TABLE upload_sessions (
  uid          text PRIMARY KEY,
  recording_id uuid NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  s3_upload_id text NOT NULL,
  size         bigint NOT NULL,
  chunk        int NOT NULL,
  parts        jsonb NOT NULL DEFAULT '{}'::jsonb,   -- part number -> ETag
  received     bigint NOT NULL DEFAULT 0,
  user_id      bigint REFERENCES users(id) ON DELETE CASCADE,
  expires_at   timestamptz NOT NULL
);

-- Call-backs and 1:1 demos (was: Google Calendar).
CREATE TABLE calendar_events (
  id         bigserial PRIMARY KEY,
  lead_id    text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('callback', 'demo')),
  start_at   timestamptz NOT NULL,
  end_at     timestamptz NOT NULL CHECK (end_at > start_at),
  title      text NOT NULL,
  email      text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'moved', 'cancelled')),
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calendar_events_time_idx ON calendar_events(start_at) WHERE status = 'booked';
CREATE UNIQUE INDEX calendar_one_open_per_lead ON calendar_events(lead_id, kind) WHERE status = 'booked';

-- The call list, rebuilt every 10 minutes by the worker (was: CacheService chunks).
CREATE TABLE queue_snapshots (
  id       bigserial PRIMARY KEY,
  built_at timestamptz NOT NULL DEFAULT now(),
  data     jsonb NOT NULL
);
CREATE INDEX queue_snapshots_built_idx ON queue_snapshots(built_at DESC);

-- Reports e-mailed by the worker.
CREATE TABLE reports (
  id      bigserial PRIMARY KEY,
  kind    text NOT NULL CHECK (kind IN ('daily', 'day_end', 'alerts')),
  day     date NOT NULL,
  subject text NOT NULL,
  flags   jsonb NOT NULL DEFAULT '[]'::jsonb,
  html    text NOT NULL,
  sent_to text NOT NULL DEFAULT '',
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, day)
);

-- Knowledge base for the assistant.
CREATE TABLE kb_notes (
  id         text PRIMARY KEY,
  title      text NOT NULL,
  tags       text[] NOT NULL DEFAULT '{}',
  text       text NOT NULL,
  as_of      date,
  confidence text NOT NULL DEFAULT 'high'
);

-- Scheduled jobs (cron) and their run history. The worker claims due jobs with FOR UPDATE SKIP LOCKED,
-- so any number of worker replicas can run without doing a job twice.
CREATE TABLE jobs (
  name         text PRIMARY KEY,
  cron         text NOT NULL,
  enabled      boolean NOT NULL DEFAULT true,
  next_run_at  timestamptz NOT NULL DEFAULT now(),
  locked_by    text,
  locked_until timestamptz,
  last_run_at  timestamptz,
  last_status  text,
  last_error   text,
  last_ms      int
);
CREATE TABLE job_runs (
  id          bigserial PRIMARY KEY,
  job         text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text NOT NULL,
  result      jsonb,
  error       text
);
CREATE INDEX job_runs_job_idx ON job_runs(job, started_at DESC);

-- Responses of write requests sent with an Idempotency-Key header: a retried save returns the first answer.
CREATE TABLE idempotency_keys (
  key        text NOT NULL,
  user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  route      text NOT NULL,
  status     int NOT NULL,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idempotency_keys_created_idx ON idempotency_keys(created_at);

-- WhatsApp messages people sent us (from the WhatsApp webhook): a reply brings a nudged lead back, STOP suppresses.
CREATE TABLE inbound_messages (
  id        bigserial PRIMARY KEY,
  at        timestamptz NOT NULL,
  phone     text NOT NULL,
  phone_key text GENERATED ALWAYS AS (right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)) STORED,
  text      text NOT NULL DEFAULT '',
  wa_id     text UNIQUE
);
CREATE INDEX inbound_messages_phone_idx ON inbound_messages(phone_key, at);

-- Sliding-window rate limits shared by every app instance (login failures, assistant questions).
CREATE TABLE rate_events (
  id     bigserial PRIMARY KEY,
  bucket text NOT NULL,
  at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rate_events_bucket_idx ON rate_events(bucket, at);
