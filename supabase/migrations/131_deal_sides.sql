-- ============================================================
-- 131 — One deal per transaction, both sides: the owner (or seller) as
-- the tenant's (or buyer's) counterparty, and the unit it's about.
-- ============================================================

ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS counterparty_contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_label text;
CREATE INDEX IF NOT EXISTS deals_counterparty_idx ON deals (counterparty_contact_id) WHERE counterparty_contact_id IS NOT NULL;

-- Units already in deal titles ("Rent · Vida Residence 1601 · Dana").
UPDATE deals SET unit_label = trim(split_part(title, ' · ', 2))
 WHERE unit_label IS NULL AND array_length(string_to_array(title, ' · '), 1) = 3;
