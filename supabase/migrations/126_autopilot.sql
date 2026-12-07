-- ============================================================
-- 126 — Autopilot: unit ↔ client matching jobs, stuck-deal chases and
-- the morning brief / evening wrap (bell + note to himself).
-- ============================================================

ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS brief_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS last_wrap_on  date;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN ('conversation_assigned', 'hot_lead', 'brief'));

CREATE INDEX IF NOT EXISTS tasks_plan_key_account_idx ON tasks (account_id, plan_key) WHERE plan_key IS NOT NULL;
