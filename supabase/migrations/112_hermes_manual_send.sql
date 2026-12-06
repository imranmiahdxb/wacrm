-- ============================================================
-- 112 — Messages Imran types in the CRM inbox go out through the
-- reader on his Mac, as him. They wait in reply_outbox as kind
-- 'manual' (cover-mode replies are kind 'cover'), pointing at the
-- inbox message row they belong to, which is updated once sent.
-- Several manual messages to one person may wait at once; only cover
-- replies are limited to one waiting per person.
-- ============================================================

ALTER TABLE reply_outbox
  ADD COLUMN IF NOT EXISTS kind           text NOT NULL DEFAULT 'cover' CHECK (kind IN ('cover', 'manual')),
  ADD COLUMN IF NOT EXISTS message_row_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sent_by        uuid;

DROP INDEX IF EXISTS reply_outbox_one_waiting;
CREATE UNIQUE INDEX IF NOT EXISTS reply_outbox_one_waiting_cover
  ON reply_outbox (account_id, contact_id) WHERE status IN ('scheduled', 'sending') AND kind = 'cover';
CREATE INDEX IF NOT EXISTS reply_outbox_manual_due_idx ON reply_outbox (account_id, created_at) WHERE status = 'scheduled' AND kind = 'manual';
