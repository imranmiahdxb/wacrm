-- ============================================================
-- 119 — Hot lead alerts: when a client is ready to act and waiting
-- on Imran, he hears about it (Needs you, the bell, Google Calendar,
-- a note to himself on WhatsApp). On by default.
-- ============================================================

ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS hot_alerts boolean NOT NULL DEFAULT true;
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS hot_alert_at timestamptz,
  ADD COLUMN IF NOT EXISTS hot_reason   text;
CREATE INDEX IF NOT EXISTS contacts_hot_alert_idx ON contacts (account_id, hot_alert_at) WHERE hot_alert_at IS NOT NULL;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN ('conversation_assigned', 'hot_lead'));
