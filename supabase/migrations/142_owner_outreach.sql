-- ============================================================
-- 142 — Owner outreach. outreach_leads is the pool (owners Grok/Hercules
-- pulls from the cold-call sheet, plus owners Hermes already knows);
-- outreach_queue is each morning's batch: a drafted first message per
-- owner, approved one by one, sent at a human pace by the reader.
-- ============================================================

CREATE TABLE IF NOT EXISTS outreach_leads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  category      text NOT NULL CHECK (category IN ('regis_crown', 'expired', 'renewal', 'revival')),
  building      text,
  unit          text,
  note          text,
  renewal_date  date,
  source        text NOT NULL DEFAULT 'api',
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, contact_id, category)
);
CREATE INDEX IF NOT EXISTS outreach_leads_cat_idx ON outreach_leads (account_id, category);

CREATE TABLE IF NOT EXISTS outreach_queue (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_id      uuid REFERENCES outreach_leads(id) ON DELETE SET NULL,
  contact_id   uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  batch_date   date NOT NULL,
  position     int NOT NULL DEFAULT 0,
  category     text NOT NULL,
  building     text,
  unit         text,
  message      text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'sent', 'replied', 'skipped', 'failed')),
  outbox_id    uuid,
  approved_at  timestamptz,
  sent_at      timestamptz,
  replied_at   timestamptz,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, contact_id, batch_date)
);
CREATE INDEX IF NOT EXISTS outreach_queue_day_idx ON outreach_queue (account_id, batch_date);
CREATE INDEX IF NOT EXISTS outreach_queue_contact_idx ON outreach_queue (account_id, contact_id, sent_at);

ALTER TABLE outreach_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_queue ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS outreach_leads_select ON outreach_leads;
DROP POLICY IF EXISTS outreach_queue_select ON outreach_queue;
CREATE POLICY outreach_leads_select ON outreach_leads FOR SELECT USING (is_account_member(account_id));
CREATE POLICY outreach_queue_select ON outreach_queue FOR SELECT USING (is_account_member(account_id));

-- The ramp (10 a day, then 20, then 30) counts from the first batch.
ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS outreach_started_on date,
  ADD COLUMN IF NOT EXISTS outreach_paused     boolean NOT NULL DEFAULT false;
