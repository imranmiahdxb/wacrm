-- ============================================================
-- 138 — Keys for outside AIs (Grok, Claude…) to read Hermes over MCP.
-- Only a hash is stored; the key is shown once when it's made.
-- An AI with a key can look things up, send WhatsApp messages through Hermes's
-- protected path (people who have messaged him, caps, human pace), and tick off jobs.
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  label         text NOT NULL DEFAULT 'AI',
  key_hash      text NOT NULL UNIQUE,
  key_prefix    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
ALTER TABLE ai_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_keys_select ON ai_keys;
CREATE POLICY ai_keys_select ON ai_keys FOR SELECT USING (is_account_member(account_id));
