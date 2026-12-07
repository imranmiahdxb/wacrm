-- ============================================================
-- 120 — Imran checks the deals Hermes files. Each filed or moved
-- deal gets a "Check deal" card in Needs you (kept off Google
-- Calendar); his answers are kept and taught back to the reader.
-- ============================================================

ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS hermes_check text CHECK (hermes_check IN ('pending')),
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS not_a_deal boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES deals(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS tasks_deal_idx ON tasks (deal_id) WHERE deal_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS deal_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id  uuid REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id     uuid REFERENCES deals(id) ON DELETE SET NULL,
  verdict     text NOT NULL CHECK (verdict IN ('right', 'move', 'not_deal')),
  before      text,
  after       text,
  title       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deal_reviews_account_idx ON deal_reviews (account_id, created_at DESC);
ALTER TABLE deal_reviews ENABLE ROW LEVEL SECURITY;

-- The deals Hermes has filed so far: ask about each one.
UPDATE deals SET hermes_check = 'pending'
 WHERE notes LIKE 'Opened by Hermes%' AND confirmed_at IS NULL AND hermes_check IS NULL;
INSERT INTO tasks (account_id, contact_id, deal_id, type, source, title, reason, due_at, priority)
SELECT d.account_id, d.contact_id, d.id, 'approval', 'assistant',
       'Check deal: ' || coalesce(c.name, c.phone, 'client') || ' → ' || p.name || ' · ' || s.name,
       'Hermes filed this from the chat as ' || p.name || ' · ' || s.name || '. Is that right?',
       now(), 2
  FROM deals d
  JOIN pipelines p ON p.id = d.pipeline_id
  JOIN pipeline_stages s ON s.id = d.stage_id
  LEFT JOIN contacts c ON c.id = d.contact_id
 WHERE d.hermes_check = 'pending'
   AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.deal_id = d.id AND t.status = 'open');
