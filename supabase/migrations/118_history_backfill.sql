-- ============================================================
-- 118 — Slow history scroll-back. The reader asks his phone for older
-- messages one chat at a time (as WhatsApp Desktop does when scrolling
-- up), clients first. Off until he switches it on.
-- ============================================================
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS backfill_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS backfill_requests    integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS backfill_stalls      integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS backfill_last_oldest text,
  ADD COLUMN IF NOT EXISTS backfill_done        boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS backfill_at          timestamptz;
