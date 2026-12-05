-- ============================================================
-- 102_hermes_assistant_state.sql
--
-- Working state for the WhatsApp assistant's operator channel:
-- which task Imran is on right now (so "done" / "notes: …" know what
-- they refer to) and until when cover mode is on. Idempotent.
-- ============================================================

ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS current_task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cover_until     timestamptz,
  ADD COLUMN IF NOT EXISTS cover_started_at timestamptz,
  -- Imran's own chat with the business number, for alerts and hand-back.
  ADD COLUMN IF NOT EXISTS operator_conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  -- Max replies per client conversation in one cover window before handing to Imran.
  ADD COLUMN IF NOT EXISTS cover_max_replies smallint NOT NULL DEFAULT 6,
  -- Extra instructions in Imran's words (e.g. current availability, rules of thumb).
  ADD COLUMN IF NOT EXISTS cover_notes text,
  -- Approved WhatsApp template for follow-ups outside the 24-hour window.
  -- Body expected: "Hi {{1}}, {{2}}" style, {{1}} = first name, {{2}} = the follow-up line.
  ADD COLUMN IF NOT EXISTS followup_template_name text,
  ADD COLUMN IF NOT EXISTS followup_template_language text NOT NULL DEFAULT 'en';

-- A drafted message attached to a task (sent only when Imran says "send").
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS draft_message text;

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
