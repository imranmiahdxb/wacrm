-- ============================================================
-- 123 — Phone app: tasks change live on the phone, and a viewing he
-- moves by hand keeps his time until the chat says something newer.
-- ============================================================

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS hand_set_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'tasks') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE tasks;
  END IF;
END $$;
