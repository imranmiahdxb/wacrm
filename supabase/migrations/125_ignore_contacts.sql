-- ============================================================
-- 125 — "Ignore" for adverts, bots and spam (Property Finder, Amazon…):
-- kept as personal and never messaged, and no job is ever made for them.
-- ============================================================

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS ignored boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION tasks_skip_ignored() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts WHERE id = NEW.contact_id AND ignored) THEN
    RETURN NULL; -- quietly not created
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tasks_skip_ignored ON tasks;
CREATE TRIGGER tasks_skip_ignored BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION tasks_skip_ignored();
