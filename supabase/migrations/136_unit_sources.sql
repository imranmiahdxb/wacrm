-- Who sent Hermes each unit (an owner, or an agent who feeds him stock).
ALTER TABLE units ADD COLUMN IF NOT EXISTS source_contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS units_source_idx ON units (account_id, source_contact_id);
-- Back-fill: the owner on file, else the first "shared by <name>" in the unit's notes.
UPDATE units u SET source_contact_id = u.owner_contact_id WHERE u.source_contact_id IS NULL AND u.owner_contact_id IS NOT NULL;
UPDATE units u SET source_contact_id = c.id
  FROM contacts c
 WHERE u.source_contact_id IS NULL AND c.account_id = u.account_id
   AND coalesce(c.name, c.phone) = substring(u.notes from 'shared by ([^,\n]+)');
