-- ============================================================
-- 135 — Towers and areas. Every unit points at one tower (one proper
-- name, with the other spellings as aliases), and every tower sits in
-- an area, so listings read Area → Tower → Bedrooms. Layouts ("06
-- layout", "03 series") are kept apart from unit numbers.
-- ============================================================

CREATE TABLE IF NOT EXISTS towers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name        text NOT NULL,
  area        text,
  aliases     text[] NOT NULL DEFAULT '{}',
  set_by      text NOT NULL DEFAULT 'ai' CHECK (set_by IN ('ai', 'imran')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, name)
);
ALTER TABLE towers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS towers_select ON towers;
DROP POLICY IF EXISTS towers_update ON towers;
CREATE POLICY towers_select ON towers FOR SELECT USING (is_account_member(account_id));
CREATE POLICY towers_update ON towers FOR UPDATE USING (is_account_member(account_id, 'agent'));

ALTER TABLE units
  ADD COLUMN IF NOT EXISTS tower_id uuid REFERENCES towers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS layout   text;
CREATE INDEX IF NOT EXISTS units_tower_idx ON units (tower_id);
