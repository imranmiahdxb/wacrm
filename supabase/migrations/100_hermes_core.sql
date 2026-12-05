-- ============================================================
-- 100_hermes_core.sql — Hermes 2.0 core data model
--
-- Adds the tables that turn wacrm into Imran's leasing-first CRM:
-- units, tasks (one open next step per live contact), calls,
-- viewings, sequences, a document vault, rent cheque schedule,
-- an activity log, and per-account assistant settings.
--
-- Numbered 100+ so it never collides with upstream wacrm 0xx files.
-- RLS mirrors upstream: members read, agent+ write; settings admin+.
-- The assistant worker uses the service-role client (no auth.uid()).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ------------------------------------------------------------
-- Enums
-- ------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hermes_playbook') THEN
    CREATE TYPE hermes_playbook AS ENUM ('leasing', 'sales');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hermes_contact_type') THEN
    CREATE TYPE hermes_contact_type AS ENUM ('owner', 'tenant', 'buyer', 'investor', 'agent', 'other');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hermes_temperature') THEN
    CREATE TYPE hermes_temperature AS ENUM ('hot', 'warm', 'nurture', 'cold');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hermes_task_type') THEN
    CREATE TYPE hermes_task_type AS ENUM ('call', 'whatsapp', 'chase', 'viewing', 'paperwork', 'callback', 'approval', 'nudge');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hermes_task_status') THEN
    CREATE TYPE hermes_task_status AS ENUM ('open', 'done', 'snoozed', 'cancelled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hermes_doc_type') THEN
    CREATE TYPE hermes_doc_type AS ENUM ('title_deed', 'emirates_id', 'passport', 'ejari', 'tenancy_contract', 'form_a', 'form_f', 'other');
  END IF;
END $$;

-- ------------------------------------------------------------
-- Contacts: Hermes fields
-- ------------------------------------------------------------
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS contact_type     hermes_contact_type,
  ADD COLUMN IF NOT EXISTS temperature      hermes_temperature,
  ADD COLUMN IF NOT EXISTS do_not_contact   boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sale_interest    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS date_of_birth    date,
  ADD COLUMN IF NOT EXISTS language         text,
  ADD COLUMN IF NOT EXISTS closed_reason    text,
  -- Extra numbers for the same person (owners often have 2-3), digits only.
  ADD COLUMN IF NOT EXISTS alt_phones       text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS email_hermes     text,
  -- Where the record came from ("DXB expiry Dec 2026", "Burj Crown owners.xlsx").
  ADD COLUMN IF NOT EXISTS data_source      text;

-- ------------------------------------------------------------
-- Units
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS units (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  building          text NOT NULL,
  unit_no           text NOT NULL,
  community         text,
  beds              numeric(3,1),
  size_sqft         integer,
  furnished         boolean,
  status            text NOT NULL DEFAULT 'occupied'
                      CHECK (status IN ('occupied','vacant','listed','let','sold','off_plan')),
  current_rent      numeric(12,2),
  asking_rent       numeric(12,2),
  asking_price      numeric(14,2),
  cheques_accepted  smallint,
  tenancy_end_date  date,
  handover_date     date,
  title_deed_no     text,
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, building, unit_no)
);
CREATE INDEX IF NOT EXISTS units_account_tenancy_end_idx ON units (account_id, tenancy_end_date);

CREATE TABLE IF NOT EXISTS contact_units (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id  uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  unit_id     uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('owner','tenant','buyer_interest','poa')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contact_id, unit_id, role)
);

-- ------------------------------------------------------------
-- Tasks — the "next step" engine
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id  uuid REFERENCES contacts(id) ON DELETE CASCADE,
  deal_id     uuid REFERENCES deals(id) ON DELETE SET NULL,
  unit_id     uuid REFERENCES units(id) ON DELETE SET NULL,
  playbook    hermes_playbook NOT NULL DEFAULT 'leasing',
  type        hermes_task_type NOT NULL,
  title       text NOT NULL,
  reason      text,
  due_at      timestamptz NOT NULL,
  status      hermes_task_status NOT NULL DEFAULT 'open',
  priority    smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
  source      text NOT NULL DEFAULT 'user' CHECK (source IN ('assistant','sequence','user','rule','hermes')),
  completed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_account_open_due_idx ON tasks (account_id, due_at) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS tasks_contact_idx ON tasks (contact_id);

-- ------------------------------------------------------------
-- Calls — key points only, never audio or full transcripts
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS calls (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id   uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  channel      text NOT NULL DEFAULT 'phone' CHECK (channel IN ('phone','whatsapp_call','in_person')),
  consent      text NOT NULL CHECK (consent IN ('announced','refused','debrief_only')),
  summary      text,
  key_points   jsonb NOT NULL DEFAULT '{}'::jsonb,
  next_task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calls_contact_idx ON calls (contact_id, occurred_at DESC);

-- ------------------------------------------------------------
-- Viewings
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS viewings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  unit_id               uuid REFERENCES units(id) ON DELETE SET NULL,
  client_contact_id     uuid REFERENCES contacts(id) ON DELETE SET NULL,
  owner_contact_id      uuid REFERENCES contacts(id) ON DELETE SET NULL,
  scheduled_at          timestamptz NOT NULL,
  calendar_event_id     text,
  status                text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','done','cancelled','no_show')),
  broker_feedback       text,
  client_liked          text,
  client_disliked       text,
  likelihood            text CHECK (likelihood IN ('likely','unlikely','unsure')),
  owner_update_sent_at  timestamptz,
  client_recap_sent_at  timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS viewings_account_time_idx ON viewings (account_id, scheduled_at);

-- ------------------------------------------------------------
-- Sequences (follow-up tracks) and enrollments
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sequences (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name        text NOT NULL,
  playbook    hermes_playbook NOT NULL DEFAULT 'leasing',
  -- [{ "day": 0, "template": "owner_intro_v1" }, { "day": 5, ... }]
  steps       jsonb NOT NULL DEFAULT '[]'::jsonb,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sequence_enrollments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sequence_id    uuid NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  contact_id     uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  current_step   smallint NOT NULL DEFAULT 0,
  next_send_at   timestamptz,
  stopped_reason text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sequence_id, contact_id)
);
CREATE INDEX IF NOT EXISTS sequence_enrollments_due_idx
  ON sequence_enrollments (account_id, next_send_at) WHERE stopped_reason IS NULL;

-- ------------------------------------------------------------
-- Document vault (files live in a PRIVATE storage bucket)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id    uuid REFERENCES contacts(id) ON DELETE CASCADE,
  unit_id       uuid REFERENCES units(id) ON DELETE SET NULL,
  deal_id       uuid REFERENCES deals(id) ON DELETE SET NULL,
  doc_type      hermes_doc_type NOT NULL,
  storage_path  text NOT NULL,
  extracted     jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_on    date,
  uploaded_via  text NOT NULL DEFAULT 'whatsapp' CHECK (uploaded_via IN ('whatsapp','web','hermes')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_contact_idx ON documents (contact_id);

-- ------------------------------------------------------------
-- Rent cheque schedule
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rent_payments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  unit_id           uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  owner_contact_id  uuid REFERENCES contacts(id) ON DELETE SET NULL,
  tenant_contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  seq               smallint NOT NULL,
  due_date          date NOT NULL,
  amount            numeric(12,2) NOT NULL,
  cheque_no         text,
  status            text NOT NULL DEFAULT 'due' CHECK (status IN ('due','deposited','cleared','bounced')),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rent_payments_due_idx ON rent_payments (account_id, due_date) WHERE status = 'due';

-- ------------------------------------------------------------
-- Activity log
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS activity_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  actor        text NOT NULL CHECK (actor IN ('assistant','user','system','hermes')),
  action       text NOT NULL,
  record_type  text,
  record_id    uuid,
  payload      jsonb,
  result       text,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_log_account_time_idx ON activity_log (account_id, created_at DESC);

-- ------------------------------------------------------------
-- Assistant settings (one row per account)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assistant_settings (
  account_id            uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  operator_phone        text,
  session_size          smallint NOT NULL DEFAULT 10,
  session_start_time    time NOT NULL DEFAULT '09:30',
  timezone              text NOT NULL DEFAULT 'Asia/Dubai',
  daily_cold_cap        smallint NOT NULL DEFAULT 50,
  send_window_start     time NOT NULL DEFAULT '10:00',
  send_window_end       time NOT NULL DEFAULT '19:00',
  cover_after_minutes   smallint NOT NULL DEFAULT 15,
  callback_rules        jsonb NOT NULL DEFAULT '{}'::jsonb,
  autosend_templates    text[] NOT NULL DEFAULT '{}',
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- RLS: members read, agent+ write (settings: admin+ write;
-- activity_log: append-only from the app, no updates/deletes)
-- ------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['units','contact_units','tasks','calls','viewings',
                           'sequences','sequence_enrollments','documents','rent_payments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT WITH CHECK (is_account_member(account_id, ''agent''))', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE USING (is_account_member(account_id, ''agent''))', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE USING (is_account_member(account_id, ''agent''))', t || '_delete', t);
  END LOOP;
END $$;

ALTER TABLE activity_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS activity_log_select ON activity_log;
CREATE POLICY activity_log_select ON activity_log FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS activity_log_insert ON activity_log;
CREATE POLICY activity_log_insert ON activity_log FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));

ALTER TABLE assistant_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_settings_select ON assistant_settings;
CREATE POLICY assistant_settings_select ON assistant_settings FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS assistant_settings_write ON assistant_settings;
CREATE POLICY assistant_settings_write ON assistant_settings FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- updated_at triggers
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hermes_touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['units','tasks','viewings','assistant_settings']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_touch_updated_at', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION public.hermes_touch_updated_at()',
                   t || '_touch_updated_at', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- Private storage bucket for the document vault
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('hermes-documents', 'hermes-documents', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- ------------------------------------------------------------
-- View: live contacts with no open task (the "nobody forgotten" check)
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW hermes_contacts_without_next_step
WITH (security_invoker = true) AS
SELECT c.id AS contact_id, c.account_id, c.name, c.phone, c.contact_type, c.temperature
FROM contacts c
WHERE c.do_not_contact = false
  AND c.closed_reason IS NULL
  AND c.contact_type IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM tasks t
    WHERE t.contact_id = c.id AND t.status = 'open'
  );
