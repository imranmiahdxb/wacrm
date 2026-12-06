-- ============================================================
-- 114 — Lead intelligence from the chats: portal links, what the
-- client wants (budget, move-in, bedrooms…) and viewings.
-- Viewings become tasks; viewing_key ties each to the viewing it's for
-- so a moved or cancelled viewing updates its task instead of adding one.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS lead_info          jsonb,
  ADD COLUMN IF NOT EXISTS lead_info_at       timestamptz,
  ADD COLUMN IF NOT EXISTS lead_info_messages integer,
  ADD COLUMN IF NOT EXISTS lead_check_needed  boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS contacts_lead_check_idx ON contacts (account_id) WHERE lead_check_needed;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS viewing_key text;
CREATE INDEX IF NOT EXISTS tasks_viewing_key_idx ON tasks (account_id, contact_id, viewing_key) WHERE viewing_key IS NOT NULL;
