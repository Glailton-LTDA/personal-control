begin;
-- Read-only history projection. Existing web/Android rows are not migrated or rewritten.
create index car_maintenance_revision_idx on public.car_maintenance(car_id,km_milestone desc,description,id);
create function public.car_revision_history(
 p_car_id uuid, p_page integer default 0, p_search text default '',
 p_kind text default 'all', p_km integer default null
) returns table(
 group_key text, source text, service_id uuid, km integer, kind text,
 description text, service_date date, first_date date, workshop text,
 total_amount text, item_count integer, done_count integer,
 pending_count integer, skipped_count integer, preview text[], has_notes boolean
) language plpgsql stable security invoker set search_path='' as $fn$
declare term text := lower(btrim(coalesce(p_search,'')));
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'read') then
  raise exception 'car_not_authorized' using errcode='42501';
 end if;
 if p_page is null or p_page not between 0 and 100000 or length(term)>100
  or p_kind is null or p_kind not in ('all','revision','service')
  or (p_km is not null and p_km not between 0 and 5000000) then
  raise exception 'invalid_history_filter' using errcode='22023';
 end if;
 return query
 with legacy as (
  select m.km_milestone,
   max(m.service_date) as latest_date, min(m.service_date) as earliest_date,
   (case when bool_or(m.description='Custo Total da Revisão')
    then sum(m.amount) filter(where m.description='Custo Total da Revisão')
    else sum(m.amount) end)::text as amount,
   count(*) filter(where m.description<>'Custo Total da Revisão')::integer as items,
   count(*) filter(where m.description<>'Custo Total da Revisão' and coalesce(m.status,case when m.completed then 'DONE' else 'PENDING' end)='DONE')::integer as done,
   count(*) filter(where m.description<>'Custo Total da Revisão' and coalesce(m.status,case when m.completed then 'DONE' else 'PENDING' end) not in ('DONE','SKIPPED'))::integer as pending,
   count(*) filter(where m.description<>'Custo Total da Revisão' and m.status='SKIPPED')::integer as skipped,
   (array_agg(m.description order by lower(m.description),m.id) filter(where m.description<>'Custo Total da Revisão'))[1:3] as names,
   bool_or(nullif(btrim(m.notes),'') is not null) as notes
  from public.car_maintenance m
  where m.car_id=p_car_id and p_kind in ('all','revision') and (p_km is null or m.km_milestone=p_km)
  group by m.km_milestone
  having term='' or bool_or(strpos(lower(m.description),term)>0 or strpos(m.km_milestone::text,term)>0)
 ), combined as (
  select 'legacy:'||l.km_milestone as key,'legacy'::text as origin,null::uuid as id,
   l.km_milestone as distance,'revision'::text as entry_kind,null::text as title,
   l.latest_date as latest,l.earliest_date as earliest,null::text as shop,
   coalesce(l.amount,'0') as amount,l.items,l.done,l.pending,l.skipped,
   coalesce(l.names,array[]::text[]) as names,l.notes
  from legacy l
  union all
  select 'service:'||s.id,'service',s.id,s.km_at_service,s.entry_kind,s.description,
   s.service_date,s.service_date,s.workshop,s.amount::text,
   greatest(jsonb_array_length(s.service_items),1),greatest(jsonb_array_length(s.service_items),1),0,0,
   case when jsonb_array_length(s.service_items)=0 then array[s.description]
    else array(select part.value->>'description' from jsonb_array_elements(s.service_items) with ordinality part(value,n) order by part.n limit 3) end,
   nullif(btrim(s.notes),'') is not null or exists(select 1 from jsonb_array_elements(s.service_items) part where nullif(btrim(part->>'notes'),'') is not null)
  from public.car_services s
  where s.car_id=p_car_id and (p_kind='all' or s.entry_kind=p_kind) and (p_km is null or s.km_at_service=p_km)
   and (term='' or strpos(lower(s.description),term)>0 or strpos(lower(coalesce(s.workshop,'')),term)>0
    or strpos(s.km_at_service::text,term)>0
    or exists(select 1 from jsonb_array_elements(s.service_items) part where strpos(lower(part->>'description'),term)>0))
 )
 select h.key,h.origin,h.id,h.distance,h.entry_kind,h.title,h.latest,h.earliest,h.shop,
  coalesce(h.amount,'0'),h.items,h.done,h.pending,h.skipped,h.names,h.notes
 from combined h
 order by h.latest desc nulls last,h.distance desc,h.key
 limit 21 offset p_page*20;
end $fn$;
revoke all on function public.car_revision_history(uuid,integer,text,text,integer) from public,anon;
grant execute on function public.car_revision_history(uuid,integer,text,text,integer) to authenticated;
commit;
