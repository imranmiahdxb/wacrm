-- ============================================================
-- 105 — Read-only mode support.
--
-- Sending to WhatsApp is switched off at the code level unless the
-- deployment sets WHATSAPP_SENDING=on. These columns support the
-- read-only workflow: replies drafted for pipeline clients, and the
-- Send list that Imran works through from his own phone.
-- ============================================================

ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS draft_replies boolean NOT NULL DEFAULT true;

-- When a draft was sent by hand from the phone (Send list "Sent").
ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS sent_by_hand_at timestamptz;

-- Prospecting targets only ended or ending tenancies and referrals.
-- Referrals are marked on the contact.
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS referred_by text;

CREATE INDEX IF NOT EXISTS tasks_account_draft_open_idx
  ON tasks (account_id, priority, due_at)
  WHERE status = 'open' AND draft_message IS NOT NULL;
