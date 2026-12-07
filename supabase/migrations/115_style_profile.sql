-- ============================================================
-- 115 — Imran's learned writing style: measured habits from all his
-- replies plus an AI-written style guide, refreshed weekly by the tick
-- and used by cover replies, drafts and follow-ups.
-- ============================================================
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS style_profile jsonb;
