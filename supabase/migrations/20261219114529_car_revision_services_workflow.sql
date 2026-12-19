begin;
-- Reuse car_services as the revision parent. No legacy rows are converted or rewritten.
create or replace function public.car_record_service(p_car_id uuid,p_request_id uuid,p_payload jsonb) returns uuid
language plpgsql security invoker set search_path='' as $fn$
declare item jsonb; items jsonb:='[]'; plan_id uuid; item_description text; existing public.car_services%rowtype; total_amount numeric; km integer; event_date date;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or pg_column_size(p_payload)>65536 or jsonb_typeof(p_payload->'items') is distinct from 'array' or jsonb_array_length(p_payload->'items') not between 0 and 30 or (jsonb_array_length(p_payload->'items')=0 and p_payload->>'kind' is distinct from 'revision') then raise exception 'invalid_service' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_car_id::text,0));
 select s.id,s.car_id,s.service_date,s.description,s.km_at_service,s.amount,s.notes,s.created_at,s.updated_at,s.entry_kind,s.workshop,s.request_payload,s.service_items into existing from public.car_services s where s.id=p_request_id;
 if existing.id is not null then
  if existing.car_id<>p_car_id then raise exception 'request_conflict' using errcode='22023'; end if;
  if existing.request_payload=p_payload then return existing.id; end if;
  if p_payload->>'edit' is distinct from 'true' or (p_payload->>'expected_updated_at')::timestamptz is distinct from existing.updated_at then raise exception 'request_conflict' using errcode='22023'; end if;
 end if;
 total_amount:=(p_payload->>'amount')::numeric; km:=(p_payload->>'km')::integer; event_date:=(p_payload->>'date')::date;
 if total_amount is null or total_amount<0 or total_amount>999999999.99 or total_amount<>round(total_amount,2) or km is null or km not between 0 and 5000000 or event_date is null or event_date not between date '1900-01-01' and date '2200-01-01'
  or coalesce(length(btrim(p_payload->>'description')),0) not between 1 and 200 or length(coalesce(p_payload->>'notes',''))>4000 or length(coalesce(p_payload->>'workshop',''))>200 or coalesce(p_payload->>'kind','') not in ('revision','service') then raise exception 'invalid_service' using errcode='22023'; end if;
 for item in select value from jsonb_array_elements(p_payload->'items') loop
  item_description:=btrim(item->>'description');
  if item_description is null or length(item_description) not between 1 and 160 or length(coalesce(item->>'notes',''))>4000 or exists(select 1 from jsonb_array_elements(items) prior where lower(prior->>'description')=lower(item_description)) then raise exception 'invalid_service_item' using errcode='22023'; end if;
  plan_id:=nullif(item->>'plan_id','')::uuid;
  if plan_id is null and coalesce((item->>'match_plan')::boolean,false) then
   select p.id into plan_id from public.car_plan_items p where p.car_id=p_car_id and p.enabled and lower(btrim(p.description))=lower(item_description);
  end if;
  if plan_id is not null and not exists(select 1 from public.car_plan_items p where p.id=plan_id and p.car_id=p_car_id) then raise exception 'plan_not_authorized' using errcode='42501'; end if;
  if coalesce((item->>'include_plan')::boolean,false) and plan_id is null then
   select p.id into plan_id from public.car_plan_items p where p.car_id=p_car_id and lower(btrim(p.description))=lower(item_description);
   if plan_id is null then
    insert into public.car_plan_items(car_id,description,interval_km,interval_months)
     values(p_car_id,item_description,nullif(item->>'interval_km','')::integer,nullif(item->>'interval_months','')::integer) returning id into plan_id;
   else
    update public.car_plan_items set enabled=true,interval_km=coalesce(nullif(item->>'interval_km','')::integer,interval_km),interval_months=coalesce(nullif(item->>'interval_months','')::integer,interval_months) where id=plan_id and car_id=p_car_id;
   end if;
  end if;
  items:=items||jsonb_build_array(jsonb_build_object('plan_id',plan_id,'description',item_description,'notes',coalesce(item->>'notes','')));
 end loop;
 if existing.id is not null then
  update public.car_services set service_date=event_date,description=btrim(p_payload->>'description'),km_at_service=km,amount=total_amount,notes=nullif(p_payload->>'notes',''),entry_kind=p_payload->>'kind',workshop=nullif(p_payload->>'workshop',''),service_items=items,request_payload=p_payload,updated_at=clock_timestamp() where id=p_request_id and car_id=p_car_id;
 else
 insert into public.car_services(id,car_id,service_date,description,km_at_service,amount,notes,entry_kind,workshop,service_items,request_payload)
 values(p_request_id,p_car_id,event_date,btrim(p_payload->>'description'),km,total_amount,nullif(p_payload->>'notes',''),p_payload->>'kind',nullif(p_payload->>'workshop',''),items,p_payload);
 end if;
 -- Owner clients can keep the legacy odometer up to date. Shared writers retain
 -- root ownership restrictions; the status view also considers recorded events.
 update public.cars set current_km=greatest(coalesce(current_km,0),km) where id=p_car_id and user_id=(select auth.uid());
 return p_request_id;
end $fn$;
revoke all on function public.car_record_service(uuid,uuid,jsonb) from public,anon;
grant execute on function public.car_record_service(uuid,uuid,jsonb) to authenticated;

create or replace function public.car_revision_history(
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
   case when s.entry_kind='revision' then jsonb_array_length(s.service_items) else greatest(jsonb_array_length(s.service_items),1) end,
   case when s.entry_kind='revision' then jsonb_array_length(s.service_items) else greatest(jsonb_array_length(s.service_items),1) end,0,0,
   case when jsonb_array_length(s.service_items)=0 then case when s.entry_kind='revision' then array[]::text[] else array[s.description] end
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

-- Copy is a read-only selection of names of performed services, never old financial data.
create function public.car_revision_service_candidates(p_car_id uuid,p_source text,p_service_id uuid default null,p_km integer default null,p_page integer default 0)
returns table(description text) language plpgsql stable security invoker set search_path='' as $fn$
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'read') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_source is null or p_source not in ('legacy','service') or p_page is null or p_page not between 0 and 100000
  or (p_source='legacy' and (p_km is null or p_km not between 0 and 5000000)) then raise exception 'invalid_history_filter' using errcode='22023'; end if;
 if p_source='service' then
  if not exists(select 1 from public.car_services s where s.id=p_service_id and s.car_id=p_car_id and s.entry_kind='revision') then raise exception 'revision_not_authorized' using errcode='42501'; end if;
  return query select names.name from (
   select distinct on (lower(btrim(part->>'description'))) btrim(part->>'description') as name
   from public.car_services s cross join lateral jsonb_array_elements(s.service_items) part
   where s.id=p_service_id and s.car_id=p_car_id and nullif(btrim(part->>'description'),'') is not null
   order by lower(btrim(part->>'description')),btrim(part->>'description')
  ) names order by names.name limit 21 offset p_page*20;
 else
  return query select names.name from (
   select distinct on (lower(btrim(m.description))) btrim(m.description) as name
   from public.car_maintenance m
   where m.car_id=p_car_id and m.km_milestone=p_km and lower(btrim(m.description))<>lower('Custo Total da Revisão')
    and coalesce(m.status,case when m.completed then 'DONE' else 'PENDING' end)='DONE'
   order by lower(btrim(m.description)),btrim(m.description)
  ) names order by names.name limit 21 offset p_page*20;
 end if;
end $fn$;
revoke all on function public.car_revision_service_candidates(uuid,text,uuid,integer,integer) from public,anon;
grant execute on function public.car_revision_service_candidates(uuid,text,uuid,integer,integer) to authenticated;

-- A single transaction appends selected services to the existing legacy revision.
-- UUIDs supplied by the client make retries idempotent. No upsert overwrites an older entry.
create function public.car_legacy_revision_add_services(p_car_id uuid,p_km integer,p_date date,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare item jsonb; existing public.car_maintenance%rowtype; result jsonb:='[]'; item_id uuid; name text; note text; names text[]:=array[]::text[]; inserted boolean:=false;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_km is null or p_km not between 0 and 5000000 or p_date is null or p_date not between date '1900-01-01' and date '2200-01-01'
  or p_items is null or pg_column_size(p_items)>65536 or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then raise exception 'invalid_service' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_car_id::text,0));
 if not exists(select 1 from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km) then raise exception 'revision_not_authorized' using errcode='42501'; end if;
 for item in select value from jsonb_array_elements(p_items) loop
  item_id:=(item->>'id')::uuid; name:=btrim(item->>'description'); note:=btrim(coalesce(item->>'notes',''));
  if item_id is null or coalesce(length(name),0) not between 1 and 160 or length(note)>4000 or lower(name)=any(names) or lower(name)=lower('Custo Total da Revisão') then raise exception 'invalid_service_item' using errcode='22023'; end if;
  names:=array_append(names,lower(name));
  select m.id,m.car_id,m.km_milestone,m.description,m.amount,m.service_date,m.is_required,m.completed,m.created_at,m.status,m.updated_at,m.notes into existing from public.car_maintenance m where m.id=item_id;
  if existing.id is not null then
   if (existing.car_id,existing.km_milestone,existing.description,existing.service_date,coalesce(existing.notes,''),existing.status) is distinct from (p_car_id,p_km,name,p_date,note,'DONE'::text) then raise exception 'request_conflict' using errcode='22023'; end if;
  else
   if exists(select 1 from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km and lower(btrim(m.description))=lower(name)) then raise exception 'duplicate_service' using errcode='22023'; end if;
   insert into public.car_maintenance(id,car_id,km_milestone,description,service_date,notes,status,completed,amount)
    values(item_id,p_car_id,p_km,name,p_date,nullif(note,''),'DONE',true,0);
   inserted:=true;
  end if;
  result:=result||jsonb_build_array(item_id);
 end loop;
 if inserted then
 update public.cars set current_km=greatest(coalesce(current_km,0),p_km) where id=p_car_id and user_id=(select auth.uid());
 end if;
 return result;
end $fn$;
revoke all on function public.car_legacy_revision_add_services(uuid,integer,date,jsonb) from public,anon;
grant execute on function public.car_legacy_revision_add_services(uuid,integer,date,jsonb) to authenticated;
commit;
