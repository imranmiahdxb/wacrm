-- ============================================================
-- 113 — Google Calendar, both ways.
--
-- One Google connection per account: the encrypted refresh token, the
-- "Hermes CRM" calendar the CRM created, and Google's sync token for
-- reading changes back. Server-only: RLS is on with no policies, so the
-- browser can never read the token; the CRM shows status through its API.
-- Tasks remember their Google event and a fingerprint of what was sent.
-- ============================================================

CREATE TABLE IF NOT EXISTS google_calendar_links (
  account_id    uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  google_email  text,
  refresh_token text NOT NULL,
  calendar_id   text NOT NULL,
  sync_token    text,
  connected_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  connected_at  timestamptz NOT NULL DEFAULT now(),
  last_sync_at  timestamptz,
  last_error    text
);
ALTER TABLE google_calendar_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS gcal_event_id text,
  ADD COLUMN IF NOT EXISTS gcal_hash     text;
CREATE INDEX IF NOT EXISTS tasks_gcal_event_idx ON tasks (account_id) WHERE gcal_event_id IS NOT NULL;
