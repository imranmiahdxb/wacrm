-- ============================================================
-- 122 — The sorter learns from Imran's own labels. Each label he
-- gives keeps a short chat excerpt as an example; types the AI set
-- are re-checked every few labels (only if it wasn't very sure).
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS type_source          text CHECK (type_source IN ('imran', 'ai')),
  ADD COLUMN IF NOT EXISTS auto_sort_confidence real,
  ADD COLUMN IF NOT EXISTS type_recheck         boolean NOT NULL DEFAULT false;
ALTER TABLE assistant_settings ADD COLUMN IF NOT EXISTS type_lessons_since_recheck integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS type_lessons (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id  uuid NOT NULL UNIQUE REFERENCES contacts(id) ON DELETE CASCADE,
  label       text NOT NULL,
  ai_guess    text,
  excerpt     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS type_lessons_account_idx ON type_lessons (account_id, created_at DESC);
ALTER TABLE type_lessons ENABLE ROW LEVEL SECURITY;

-- Types the AI set so far, with how sure it was (from its own log).
UPDATE contacts c SET type_source = 'ai', auto_sort_confidence = a.conf
  FROM (
    SELECT DISTINCT ON (record_id) record_id, (payload->>'confidence')::real AS conf
      FROM activity_log WHERE action = 'auto_sort' AND payload ? 'confidence' AND coalesce(payload->>'unsure', 'false') <> 'true'
     ORDER BY record_id, created_at DESC
  ) a
 WHERE c.id = a.record_id AND c.contact_type IS NOT NULL AND c.type_source IS NULL;
