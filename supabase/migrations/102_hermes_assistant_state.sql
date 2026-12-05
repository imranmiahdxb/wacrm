-- ============================================================
-- 102_hermes_assistant_state.sql
--
-- Working state for the WhatsApp assistant's operator channel:
-- which task Imran is on right now (so "done" / "notes: …" know what
-- they refer to) and until when cover mode is on. Idempotent.
-- ============================================================

ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS current_task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cover_until     timestamptz;

-- Dedupe webhook deliveries (wacrm retries/duplicates are possible).
CREATE TABLE IF NOT EXISTS hermes_processed_events (
  event_id     text PRIMARY KEY,
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  processed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hermes_processed_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hermes_processed_events_select ON hermes_processed_events;
CREATE POLICY hermes_processed_events_select ON hermes_processed_events FOR SELECT
  USING (is_account_member(account_id));
