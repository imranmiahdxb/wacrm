-- ============================================================
-- 111 — The AI note-taker: a running summary per client, shown when
-- Imran opens them and given to the reply drafter.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS ai_summary          text,
  ADD COLUMN IF NOT EXISTS ai_summary_at       timestamptz,
  ADD COLUMN IF NOT EXISTS ai_summary_messages integer;
