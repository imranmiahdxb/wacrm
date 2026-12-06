-- ============================================================
-- 110 — style_examples (account_id, wa_id) as a plain unique index.
-- The partial index from 109 can't be used by an upsert's ON CONFLICT
-- (PostgREST sends no WHERE), so history pairs were rejected. NULL
-- wa_ids stay allowed many times: NULLs never clash in a unique index.
-- ============================================================

DROP INDEX IF EXISTS style_examples_account_wa_id;
CREATE UNIQUE INDEX IF NOT EXISTS style_examples_account_wa_id_key ON style_examples (account_id, wa_id);
