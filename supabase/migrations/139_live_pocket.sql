-- Live (on the portals) vs pocket (his, not advertised) listings, with the portal reference.
-- Matched to chats by tower + unit number, never by owner name (portal listings hide it).
ALTER TABLE units
  ADD COLUMN IF NOT EXISTS listing_kind text CHECK (listing_kind IN ('live', 'pocket')),
  ADD COLUMN IF NOT EXISTS listing_ref  text,
  ADD COLUMN IF NOT EXISTS portal_url   text;
UPDATE units SET listing_kind = 'live' WHERE listing_stage = 'live' AND listing_kind IS NULL;
