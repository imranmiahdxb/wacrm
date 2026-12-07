-- 127 — Commission per pipeline, as % of deal value (Leasing: 5% of the annual rent).
ALTER TABLE pipelines ADD COLUMN IF NOT EXISTS commission_pct numeric(5,2);
UPDATE pipelines SET commission_pct = 5 WHERE name = 'Leasing' AND commission_pct IS NULL;
