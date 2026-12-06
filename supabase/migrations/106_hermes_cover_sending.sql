-- ============================================================
-- 106 — Cover mode sending switch and the reply outbox.
--
-- Off by default. When Imran turns it on, cover mode may reply for
-- him through the WhatsApp reader on his Mac, but only:
--   - while cover mode is on,
--   - to people who messaged him in the last 24 hours (replies only,
--     never cold messages),
--   - inside his reply hours, at his own pace, within hourly and
--     daily caps.
-- Each reply waits in reply_outbox until its time comes; if he
-- answers himself first, it is cancelled.
-- ============================================================

ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS cover_send_enabled boolean  NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reply_hours_start  time     NOT NULL DEFAULT '08:30',
  ADD COLUMN IF NOT EXISTS reply_hours_end    time     NOT NULL DEFAULT '22:30',
  ADD COLUMN IF NOT EXISTS max_replies_hour   smallint NOT NULL DEFAULT 8  CHECK (max_replies_hour BETWEEN 1 AND 30),
  ADD COLUMN IF NOT EXISTS max_replies_day    smallint NOT NULL DEFAULT 40 CHECK (max_replies_day BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS reader_seen_at     timestamptz;

CREATE TABLE IF NOT EXISTS reply_outbox (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id       uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  to_phone         text NOT NULL,
  text             text NOT NULL CHECK (length(text) BETWEEN 1 AND 1500),
  -- WhatsApp id of the message being answered, so the reader can mark it read first.
  reply_to_wa_id   text,
  send_after       timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'scheduled'
                     CHECK (status IN ('scheduled','sending','sent','failed','cancelled')),
  claimed_at       timestamptz,
  sent_at          timestamptz,
  wa_message_id    text,
  error            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reply_outbox_due_idx ON reply_outbox (account_id, send_after) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS reply_outbox_sent_idx ON reply_outbox (account_id, sent_at) WHERE status = 'sent';
-- At most one waiting reply per person: a newer message replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS reply_outbox_one_waiting ON reply_outbox (account_id, contact_id) WHERE status IN ('scheduled','sending');

ALTER TABLE reply_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reply_outbox_select ON reply_outbox;
CREATE POLICY reply_outbox_select ON reply_outbox FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS reply_outbox_write ON reply_outbox;
CREATE POLICY reply_outbox_write ON reply_outbox FOR ALL
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP TRIGGER IF EXISTS reply_outbox_touch_updated_at ON reply_outbox;
CREATE TRIGGER reply_outbox_touch_updated_at BEFORE UPDATE ON reply_outbox
  FOR EACH ROW EXECUTE FUNCTION public.hermes_touch_updated_at();
