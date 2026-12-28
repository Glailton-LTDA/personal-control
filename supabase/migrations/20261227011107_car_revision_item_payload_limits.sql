begin;
-- Remove the item-count ceiling. New large arrays retain the existing 64 KiB
-- API size budget; the <=30 branch preserves every previously valid stored
-- array, including legacy direct writes with longer observations.
alter table public.car_services drop constraint car_services_service_items_check;
alter table public.car_services add constraint car_services_service_items_check
 check(jsonb_typeof(service_items)='array' and
  (jsonb_array_length(service_items)<=30 or pg_column_size(service_items)<=65536));
create or replace function public.car_record_service(p_car_id uuid,p_request_id uuid,p_payload jsonb) returns uuid
language plpgsql security invoker set search_path='' as $fn$
declare item jsonb; items jsonb:='[]'; plan_id uuid; item_description text; existing public.car_services%rowtype; total_amount numeric; km integer; event_date date;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_payload is not null and pg_column_size(p_payload)>65536 then raise exception 'revision_payload_limit' using errcode='22023'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload->'items') is distinct from 'array' or (jsonb_array_length(p_payload->'items')=0 and p_payload->>'kind' is distinct from 'revision') then raise exception 'invalid_service' using errcode='22023'; end if;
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

create or replace function public.car_legacy_revision_add_services(p_car_id uuid,p_km integer,p_date date,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare item jsonb; existing public.car_maintenance%rowtype; result jsonb:='[]'; item_id uuid; name text; note text; names text[]:=array[]::text[]; inserted boolean:=false;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_items is not null and pg_column_size(p_items)>65536 then raise exception 'revision_payload_limit' using errcode='22023'; end if;
 if p_km is null or p_km not between 0 and 5000000 or p_date is null or p_date not between date '1900-01-01' and date '2200-01-01'
  or p_items is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<1 then raise exception 'invalid_service' using errcode='22023'; end if;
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
