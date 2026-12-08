-- Leasing: 5% of the rent, but a flat AED 5,000 when the rent is under 100k.
-- Any deal can carry a typed override for the odd split.
alter table public.pipelines add column if not exists commission_min numeric;
alter table public.deals add column if not exists commission_override numeric;
update public.pipelines set commission_min = 5000 where commission_pct = 5 and commission_min is null;
