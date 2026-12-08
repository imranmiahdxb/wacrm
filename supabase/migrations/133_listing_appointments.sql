-- "Listing appointment" column first in Leasing and Sales: owners who want to list,
-- before a tenant/buyer turns them into a deal.
update public.pipeline_stages s set position = s.position + 1
  from public.pipelines p
  where s.pipeline_id = p.id and p.name in ('Leasing', 'Sales')
    and not exists (select 1 from public.pipeline_stages x where x.pipeline_id = p.id and x.name = 'Listing appointment');
insert into public.pipeline_stages (pipeline_id, name, position, color)
  select p.id, 'Listing appointment', 0, '#ec4899' from public.pipelines p
  where p.name in ('Leasing', 'Sales')
    and not exists (select 1 from public.pipeline_stages x where x.pipeline_id = p.id and x.name = 'Listing appointment');
