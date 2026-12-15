-- Every phone format (+971…, 00971…, 05…) matches on its last 9 digits.
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS phone9 text
  GENERATED ALWAYS AS (right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 9)) STORED;
CREATE INDEX IF NOT EXISTS contacts_phone9_idx ON contacts (account_id, phone9);
