-- ============================================================
-- 104_hermes_market_feed.sql — WhatsApp group market feed
--
-- group_posts: messages from broker groups Imran chose to monitor,
-- classified by AI (distress sale, listing, buyer or tenant
-- requirement) with the details pulled out.
-- requirements: what buyers and tenants are looking for (Imran's own
-- clients, or brokers' clients seen in groups), used for matching.
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS group_posts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source_msg_id text NOT NULL,              -- the WhatsApp message id, for de-duplication
  group_id      text NOT NULL,
  group_name    text,
  sender_name   text,
  sender_phone  text,                       -- digits only
  text          text NOT NULL,
  posted_at     timestamptz NOT NULL,
  kind          text CHECK (kind IN ('distress_sale','sale_listing','rent_listing','buyer_requirement','tenant_requirement','other')),
  extracted     jsonb NOT NULL DEFAULT '{}'::jsonb,
  matches       jsonb NOT NULL DEFAULT '[]'::jsonb,
  alerted_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, source_msg_id)
);
CREATE INDEX IF NOT EXISTS group_posts_account_time_idx ON group_posts (account_id, posted_at DESC);
CREATE INDEX IF NOT EXISTS group_posts_kind_idx ON group_posts (account_id, kind, posted_at DESC);

CREATE TABLE IF NOT EXISTS requirements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id      uuid REFERENCES contacts(id) ON DELETE CASCADE,   -- Imran's own client, if any
  group_post_id   uuid REFERENCES group_posts(id) ON DELETE CASCADE, -- or seen in a group
  kind            text NOT NULL CHECK (kind IN ('buy','rent')),
  buildings       text[] NOT NULL DEFAULT '{}',
  communities     text[] NOT NULL DEFAULT '{}',
  beds_min        numeric(3,1),
  beds_max        numeric(3,1),
  budget_max      numeric(14,2),           -- AED: price for buy, annual rent for rent
  move_by         date,
  notes           text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','matched','closed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS requirements_active_idx ON requirements (account_id, kind) WHERE status = 'active';

-- Which groups to read, by WhatsApp group id. Nothing else is read.
ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS monitored_groups jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{ "id": "...@g.us", "name": "NEW STOCK CHAT - DOWNTOWN" }]
  -- Cost control: at most this many group posts are read by the AI per day (the rest are stored, unread).
  ADD COLUMN IF NOT EXISTS groups_daily_ai_cap integer NOT NULL DEFAULT 300;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['group_posts','requirements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_write', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (is_account_member(account_id, ''agent'')) WITH CHECK (is_account_member(account_id, ''agent''))', t || '_write', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS requirements_touch_updated_at ON requirements;
CREATE TRIGGER requirements_touch_updated_at BEFORE UPDATE ON requirements
  FOR EACH ROW EXECUTE FUNCTION public.hermes_touch_updated_at();
