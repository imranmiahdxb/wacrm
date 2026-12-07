-- ============================================================
-- 116 — Who each of Imran's past replies was written to, so drafts to
-- clients learn only from his client chats (owners, tenants, buyers,
-- investors), and colleague/friend banter never leaks into them.
--   audience: client | colleague | personal | unclear (null = not sorted yet)
-- From the contact's type when the chat is known; otherwise the AI reads
-- the exchange (tick, in batches).
-- ============================================================
ALTER TABLE style_examples
  ADD COLUMN IF NOT EXISTS chat_phone text,
  ADD COLUMN IF NOT EXISTS audience   text CHECK (audience IN ('client', 'colleague', 'personal', 'unclear'));
CREATE INDEX IF NOT EXISTS style_examples_audience_idx ON style_examples (account_id, audience);
CREATE INDEX IF NOT EXISTS style_examples_unsorted_idx ON style_examples (account_id) WHERE audience IS NULL;

-- Replies whose chat is known: the contact's type decides.
UPDATE style_examples s
SET audience = CASE
      WHEN c.contact_type IN ('owner', 'tenant', 'buyer', 'investor') THEN 'client'
      WHEN c.contact_type = 'agent' THEN 'colleague'
      WHEN c.contact_type = 'other' THEN 'personal'
    END,
    chat_phone = c.phone
FROM messages m
JOIN conversations cv ON cv.id = m.conversation_id
JOIN contacts c ON c.id = cv.contact_id
WHERE m.message_id = s.wa_id AND cv.account_id = s.account_id AND s.audience IS NULL
  AND c.contact_type IN ('owner', 'tenant', 'buyer', 'investor', 'agent', 'other');

-- When he says who someone is (or the sorter decides), their past replies follow.
CREATE OR REPLACE FUNCTION hermes_style_audience_follow_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.contact_type IS DISTINCT FROM OLD.contact_type AND NEW.contact_type IS NOT NULL AND NEW.phone IS NOT NULL THEN
    UPDATE style_examples
    SET audience = CASE
          WHEN NEW.contact_type IN ('owner', 'tenant', 'buyer', 'investor') THEN 'client'
          WHEN NEW.contact_type = 'agent' THEN 'colleague'
          ELSE 'personal'
        END
    WHERE account_id = NEW.account_id
      AND regexp_replace(chat_phone, '\D', '', 'g') = regexp_replace(NEW.phone, '\D', '', 'g');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS contacts_style_audience ON contacts;
CREATE TRIGGER contacts_style_audience AFTER UPDATE OF contact_type ON contacts
  FOR EACH ROW EXECUTE FUNCTION hermes_style_audience_follow_contact();
