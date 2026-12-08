-- 130 — How he works: learnt weekly from his messages, plus his own rules (which win).
ALTER TABLE assistant_settings
  ADD COLUMN IF NOT EXISTS playbook       text,
  ADD COLUMN IF NOT EXISTS playbook_notes text,
  ADD COLUMN IF NOT EXISTS playbook_at    timestamptz;
