-- Rules Hermes writes from each of Imran's corrections, used on every chat it reads.
alter table public.assistant_settings add column if not exists learned_rules text;
