-- ============================================================
-- 121 — Move-in timeline check-ins (30/14/7 days before) for rental
-- enquiries, keyed so a new move-in date replaces the old plan.
-- ============================================================

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS plan_key text;
CREATE INDEX IF NOT EXISTS tasks_plan_key_idx ON tasks (contact_id, plan_key) WHERE plan_key IS NOT NULL;
