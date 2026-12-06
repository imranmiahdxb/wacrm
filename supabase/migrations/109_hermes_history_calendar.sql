-- ============================================================
-- 109 — Learning from chat history, and the calendar feed.
--
-- style_examples.wa_id: the WhatsApp id of Imran's reply, so history
-- uploaded in pieces (and more than once) never stores a pair twice.
--
-- assistant_settings.calendar_token: the private part of his calendar
-- feed address (to-dos and follow-ups as calendar events). Anyone with
-- the address can read the feed, so it is long and random, and can be
-- replaced from the To-do page.
-- ============================================================

ALTER TABLE style_examples ADD COLUMN IF NOT EXISTS wa_id text;
CREATE UNIQUE INDEX IF NOT EXISTS style_examples_account_wa_id ON style_examples (account_id, wa_id) WHERE wa_id IS NOT NULL;

ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS calendar_token text NOT NULL DEFAULT (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  ADD COLUMN IF NOT EXISTS history_messages integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_tick_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_sweep_on date;
CREATE UNIQUE INDEX IF NOT EXISTS assistant_settings_calendar_token ON assistant_settings (calendar_token);
