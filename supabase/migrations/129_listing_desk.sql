-- ============================================================
-- 129 — Listing desk: every unit an owner offers is pushed until it's
-- live (checklist: title deed, owner ID, Form A, photos, price,
-- availability), one job per unit.
-- ============================================================

ALTER TABLE units
  ADD COLUMN IF NOT EXISTS listing_stage     text CHECK (listing_stage IN ('offered', 'collecting', 'ready', 'live')),
  ADD COLUMN IF NOT EXISTS listing_checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS offered_at        timestamptz,
  ADD COLUMN IF NOT EXISTS live_at           timestamptz,
  ADD COLUMN IF NOT EXISTS owner_contact_id  uuid REFERENCES contacts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS units_listing_open_idx ON units (account_id, listing_stage) WHERE listing_stage IN ('offered', 'collecting', 'ready');

-- Units owners offered in the last 30 days that aren't let: start the desk for them.
UPDATE units u SET listing_stage = 'offered', offered_at = u.created_at, owner_contact_id = cu.contact_id
  FROM contact_units cu
 WHERE cu.unit_id = u.id AND cu.role = 'owner' AND u.listing_stage IS NULL
   AND u.status IN ('listed', 'vacant') AND u.created_at > now() - interval '30 days';

-- The old "New listing: …" to-dos are replaced by the desk's job.
UPDATE tasks SET status = 'cancelled', completed_at = now() WHERE status = 'open' AND title LIKE 'New listing: %';
