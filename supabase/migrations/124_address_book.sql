-- ============================================================
-- 124 — His phone's saved contact names, from the reader. A chat with
-- one of these numbers shows his name for them (his own naming wins,
-- e.g. "Swapan 3207"), including chats that only start later.
-- ============================================================

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS book_named boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS address_book (
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  phone       text NOT NULL,            -- digits only, with country code
  name        text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, phone)
);
ALTER TABLE address_book ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS address_book_read ON address_book;
CREATE POLICY address_book_read ON address_book FOR SELECT USING (is_account_member(account_id));

-- A saved name arrives: name the matching contact.
CREATE OR REPLACE FUNCTION address_book_names_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE contacts SET name = NEW.name, book_named = true, updated_at = now()
   WHERE account_id = NEW.account_id
     AND regexp_replace(phone, '\D', '', 'g') = NEW.phone
     AND (name IS DISTINCT FROM NEW.name OR NOT book_named);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS address_book_names_contact ON address_book;
CREATE TRIGGER address_book_names_contact AFTER INSERT OR UPDATE OF name ON address_book
  FOR EACH ROW EXECUTE FUNCTION address_book_names_contact();

-- A new chat from a saved number: start with his name for them.
CREATE OR REPLACE FUNCTION contacts_name_from_book() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE saved text;
BEGIN
  IF NEW.account_id IS NULL THEN RETURN NEW; END IF;
  SELECT name INTO saved FROM address_book
   WHERE account_id = NEW.account_id AND phone = regexp_replace(NEW.phone, '\D', '', 'g');
  IF saved IS NOT NULL THEN NEW.name := saved; NEW.book_named := true; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS contacts_name_from_book ON contacts;
CREATE TRIGGER contacts_name_from_book BEFORE INSERT ON contacts
  FOR EACH ROW EXECUTE FUNCTION contacts_name_from_book();
