-- ============================================================
-- 108 — Auto-sort: Hermes tags new chats by itself.
-- When it last looked at a contact, how many messages there were then
-- (so it looks again only once there's more to go on), and what it
-- understood (intent and timeline, in a few words).
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS auto_sorted_at     timestamptz,
  ADD COLUMN IF NOT EXISTS auto_sort_messages integer,
  ADD COLUMN IF NOT EXISTS auto_sort_note     text;
