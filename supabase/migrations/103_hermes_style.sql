-- ============================================================
-- 103_hermes_style.sql — how Imran writes
--
-- Pairs of (what the other person said → how Imran replied), imported
-- from WhatsApp chat exports, scrubbed of numbers, emails and IDs.
-- Cover mode picks the most relevant pairs as examples so replies
-- sound like him. Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS style_examples (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source       text NOT NULL,           -- export file name, e.g. "WhatsApp Chat - Owner 1601"
  context      text,                    -- what the other person said just before
  reply        text NOT NULL,           -- what Imran wrote
  is_opener    boolean NOT NULL DEFAULT false, -- Imran's first message in the chat
  sent_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS style_examples_account_idx ON style_examples (account_id);

ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS operator_name text NOT NULL DEFAULT 'Imran';

ALTER TABLE style_examples ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS style_examples_select ON style_examples;
CREATE POLICY style_examples_select ON style_examples FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS style_examples_write ON style_examples;
CREATE POLICY style_examples_write ON style_examples FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
