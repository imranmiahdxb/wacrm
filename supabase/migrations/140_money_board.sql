-- Money Board: cash received, Salesforce link, next action, and "handled, no reply needed".
ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS salesforce_enquiry_id text,
  ADD COLUMN IF NOT EXISTS next_action text,
  ADD COLUMN IF NOT EXISTS amount_received numeric(12,2),
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;
CREATE INDEX IF NOT EXISTS deals_paid_idx ON deals (account_id, paid_at) WHERE paid_at IS NOT NULL;

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS salesforce_enquiry_id text;

-- He dealt with it another way (call, in person, "ok thanks"): off Reply Now until they write again.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS reply_cleared_at timestamptz;

ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS cash_target numeric(12,2) NOT NULL DEFAULT 50000;
