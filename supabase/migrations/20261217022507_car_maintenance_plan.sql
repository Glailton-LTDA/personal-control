begin;
-- One shared contract for web/Android; existing car history is not rewritten.
alter table public.cars
 add column manufacturer text check(length(manufacturer)<=80),
 add column model text check(length(model)<=120),
 add column model_year integer check(model_year between 1900 and 2200),
 add column engine text check(length(engine)<=80),
 add column manual_url text check(manual_url is null or (manual_url ~ '^https://' and length(manual_url)<=2000));
alter table public.car_services
 add column entry_kind text not null default 'service' check(entry_kind in ('service','revision')),
 add column workshop text check(length(workshop)<=200),
 add column request_payload jsonb check(request_payload is null or pg_column_size(request_payload)<=65536),
 add column service_items jsonb not null default '[]'::jsonb check(jsonb_typeof(service_items)='array' and jsonb_array_length(service_items)<=30),
 add constraint car_services_id_car_unique unique(id,car_id);
create index car_services_history_idx on public.car_services(car_id,service_date desc,id desc);
create index car_services_km_idx on public.car_services(car_id,km_at_service desc);
create index car_services_items_idx on public.car_services using gin(service_items jsonb_path_ops);
create index car_maintenance_history_idx on public.car_maintenance(car_id,lower(btrim(description)),service_date desc) where status='DONE';
create table public.car_plan_items(
 id uuid primary key default gen_random_uuid(), car_id uuid not null references public.cars(id) on delete cascade,
 description text not null check(length(btrim(description)) between 1 and 160),
 interval_km integer check(interval_km between 1 and 1000000),
 interval_months integer check(interval_months between 1 and 120),
 reference_date date check(reference_date between date '1900-01-01' and date '2200-01-01'),
 reference_km integer check(reference_km between 0 and 5000000),
 source_page integer check(source_page between 1 and 10000),
 enabled boolean not null default true, reminders_enabled boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(interval_km is not null or interval_months is not null)
);
create unique index car_plan_items_name_unique on public.car_plan_items(car_id,lower(btrim(description)));
create index car_plan_items_car_idx on public.car_plan_items(car_id,id);
create table public.car_documents(
 id uuid primary key default gen_random_uuid(), car_id uuid not null references public.cars(id) on delete cascade,
 service_id uuid, kind text not null check(kind in ('manual','receipt')),
 file_name text not null check(length(file_name) between 1 and 200),
 content_type text not null check(content_type in ('application/pdf','image/jpeg','image/png','image/webp')),
 size_bytes integer not null check(size_bytes between 1 and 10485760),
 storage_path text not null unique, ready boolean not null default false,
 created_at timestamptz not null default now(),
 foreign key(service_id,car_id) references public.car_services(id,car_id) on delete cascade,
 check((kind='manual' and service_id is null and content_type='application/pdf') or (kind='receipt' and service_id is not null)),
 check(storage_path=car_id::text||'/'||id::text||case content_type when 'application/pdf' then '.pdf' when 'image/jpeg' then '.jpg' when 'image/png' then '.png' else '.webp' end)
);
create index car_documents_parent_idx on public.car_documents(car_id,kind,created_at desc,id desc);
create index car_documents_pending_idx on public.car_documents(created_at,id) where not ready;
create index car_documents_service_idx on public.car_documents(service_id) where service_id is not null;
-- Parent identity is immutable, including for collaborators with WRITE access.
create function pc_security.car_child_guard() returns trigger language plpgsql security invoker set search_path='' as $fn$
declare item jsonb; plan_car uuid;
begin
 if (select auth.uid()) is null and current_user not in ('postgres','supabase_admin','service_role') then raise exception 'auth_required' using errcode='42501'; end if;
 if tg_op='UPDATE' and (new.car_id,new.id) is distinct from (old.car_id,old.id) then raise exception 'parent_immutable' using errcode='42501'; end if;
 if tg_table_name='car_plan_items' and tg_op='INSERT' then
  if current_user not in ('postgres','supabase_admin','service_role') and not pc_security.resource_access('car',new.car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.car_id::text,0));
  if not exists(select 1 from public.car_plan_items p where p.id=new.id and p.car_id=new.car_id) and (select count(*) from public.car_plan_items p where p.car_id=new.car_id)>=100 then raise exception 'car_plan_limit' using errcode='22023'; end if;
 end if;
 if tg_table_name='car_documents' then
 if tg_op='UPDATE' and (new.id,new.storage_path,new.service_id,new.kind,new.content_type,new.size_bytes) is distinct from (old.id,old.storage_path,old.service_id,old.kind,old.content_type,old.size_bytes) then raise exception 'document_immutable' using errcode='42501'; end if;
 end if;
 if tg_table_name='car_services' then
  for item in select value from jsonb_array_elements(new.service_items) loop
   if jsonb_typeof(item)<>'object' or coalesce(length(btrim(item->>'description')),0) not between 1 and 160 or length(coalesce(item->>'notes',''))>4000 then raise exception 'invalid_service_item' using errcode='22023'; end if;
   if item->>'plan_id' is not null then
    select p.car_id into plan_car from public.car_plan_items p where p.id=(item->>'plan_id')::uuid;
    if plan_car is distinct from new.car_id then raise exception 'plan_not_authorized' using errcode='42501'; end if;
   end if;
  end loop;
 end if;
 return new;
end $fn$;
revoke all on function pc_security.car_child_guard() from public,anon,authenticated;
create trigger car_plan_guard before insert or update on public.car_plan_items for each row execute function pc_security.car_child_guard();
create trigger car_document_guard before insert or update on public.car_documents for each row execute function pc_security.car_child_guard();
create trigger car_service_guard before insert or update on public.car_services for each row execute function pc_security.car_child_guard();
alter table public.car_plan_items enable row level security;
alter table public.car_documents enable row level security;
create policy car_plan_read on public.car_plan_items for select to authenticated using(pc_security.resource_access('car',car_id,'read'));
create policy car_plan_insert on public.car_plan_items for insert to authenticated with check(pc_security.resource_access('car',car_id,'write'));
create policy car_plan_update on public.car_plan_items for update to authenticated using(pc_security.resource_access('car',car_id,'write')) with check(pc_security.resource_access('car',car_id,'write'));
create policy car_document_read on public.car_documents for select to authenticated using(pc_security.resource_access('car',car_id,'read'));
create policy car_document_insert on public.car_documents for insert to authenticated with check(pc_security.resource_access('car',car_id,'write'));
create policy car_document_update on public.car_documents for update to authenticated using(pc_security.resource_access('car',car_id,'write')) with check(pc_security.resource_access('car',car_id,'write'));
create policy car_document_delete on public.car_documents for delete to authenticated using(pc_security.resource_access('car',car_id,'write'));
revoke all on public.car_plan_items,public.car_documents from anon;
grant select,insert,update on public.car_plan_items to authenticated;
grant select,insert,update,delete on public.car_documents to authenticated;
grant all on public.car_plan_items,public.car_documents to service_role;

-- Last service means the actual event date. Editing a note never restarts a cycle.
create view public.car_plan_status with(security_invoker=true) as
select p.id,p.car_id,c.user_id,c.name as car_name,coalesce(c.is_hidden,false) as is_hidden,p.description,p.interval_km,p.interval_months,
 p.reference_date,p.reference_km,p.source_page,p.enabled,p.reminders_enabled,p.created_at,p.updated_at,
 greatest(coalesce(c.current_km,0),coalesce(odometer.km_at_service,0)) as current_km,
 last_event.service_date as last_service_date,last_event.km as last_service_km,
 case when p.interval_km is not null and last_event.km is not null then last_event.km+p.interval_km end as next_km,
 case when p.interval_months is not null and last_event.service_date is not null then (last_event.service_date+make_interval(months=>p.interval_months))::date end as next_date,
 (last_event.km+p.interval_km)-greatest(coalesce(c.current_km,0),coalesce(odometer.km_at_service,0)) as km_remaining
from public.car_plan_items p join public.cars c on c.id=p.car_id
left join lateral(select s.km_at_service from public.car_services s where s.car_id=p.car_id order by s.km_at_service desc limit 1) odometer on true
left join lateral(
 select e.service_date,e.km from(
  select s.service_date,s.km_at_service as km from public.car_services s where s.car_id=p.car_id and s.service_items @> jsonb_build_array(jsonb_build_object('plan_id',p.id::text))
  union all
  select m.service_date,m.km_milestone as km from public.car_maintenance m where m.car_id=p.car_id and lower(btrim(m.description))=lower(btrim(p.description)) and m.status='DONE' and m.service_date is not null
  union all select p.reference_date,p.reference_km where p.reference_date is not null or p.reference_km is not null
 ) e order by e.service_date desc nulls last,e.km desc nulls last limit 1
) last_event on true;
revoke all on public.car_plan_status from anon;
grant select on public.car_plan_status to authenticated,service_role;

create function public.car_record_service(p_car_id uuid,p_request_id uuid,p_payload jsonb) returns uuid
language plpgsql security invoker set search_path='' as $fn$
declare item jsonb; items jsonb:='[]'; plan_id uuid; item_description text; existing public.car_services%rowtype; total_amount numeric; km integer; event_date date;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or pg_column_size(p_payload)>65536 or jsonb_typeof(p_payload->'items') is distinct from 'array' or jsonb_array_length(p_payload->'items') not between 1 and 30 then raise exception 'invalid_service' using errcode='22023'; end if;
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

create function public.car_maintenance_overview(p_car_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $fn$
declare plans jsonb; total numeric; current_distance integer;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'read') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(p) order by p.enabled desc,p.description,p.id),'[]') into plans from
  (select id,description,interval_km,interval_months,reference_date,reference_km,source_page,enabled,reminders_enabled,last_service_date,last_service_km,next_km,next_date,current_km from public.car_plan_status where car_id=p_car_id order by enabled desc,description,id limit 101) p;
 select coalesce(sum(amount),0) into total from (
  select m.amount from public.car_maintenance m where m.car_id=p_car_id
  union all select s.amount from public.car_services s where s.car_id=p_car_id
 ) amounts;
 select greatest(coalesce(c.current_km,0),coalesce((select s.km_at_service from public.car_services s where s.car_id=p_car_id order by s.km_at_service desc limit 1),0)) into current_distance from public.cars c where c.id=p_car_id;
 return jsonb_build_object('plans',plans,'total',total,'current_km',current_distance,'manuals',coalesce((select jsonb_agg(to_jsonb(d)) from (select id,car_id,file_name,storage_path,created_at from public.car_documents where car_id=p_car_id and kind='manual' and ready order by created_at desc,id desc limit 5) d),'[]'::jsonb));
end $fn$;
revoke all on function public.car_maintenance_overview(uuid) from public,anon;
grant execute on function public.car_maintenance_overview(uuid) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('car-documents','car-documents',false,10485760,array['application/pdf','image/jpeg','image/png','image/webp']);
create policy car_file_read on storage.objects for select to authenticated using(bucket_id='car-documents' and exists(select 1 from public.car_documents d where d.storage_path=name and pc_security.resource_access('car',d.car_id,'read')));
create policy car_file_insert on storage.objects for insert to authenticated with check(bucket_id='car-documents' and exists(select 1 from public.car_documents d where d.storage_path=name and not d.ready and pc_security.resource_access('car',d.car_id,'write')));
create policy car_file_delete on storage.objects for delete to authenticated using(bucket_id='car-documents' and exists(select 1 from public.car_documents d where d.storage_path=name and pc_security.resource_access('car',d.car_id,'write')));


-- Restrictive guards keep this bucket private even if a legacy/general Storage
-- policy is permissive. READ collaborators cannot upload, overwrite or delete.
create policy car_file_read_guard on storage.objects as restrictive for select to public using(bucket_id<>'car-documents' or exists(select 1 from public.car_documents d where d.storage_path=name and pc_security.resource_access('car',d.car_id,'read')));
create policy car_file_insert_guard on storage.objects as restrictive for insert to public with check(bucket_id<>'car-documents' or exists(select 1 from public.car_documents d where d.storage_path=name and not d.ready and pc_security.resource_access('car',d.car_id,'write')));
create policy car_file_delete_guard on storage.objects as restrictive for delete to public using(bucket_id<>'car-documents' or exists(select 1 from public.car_documents d where d.storage_path=name and pc_security.resource_access('car',d.car_id,'write')));
create policy car_file_update_guard on storage.objects as restrictive for update to public using(bucket_id<>'car-documents') with check(bucket_id<>'car-documents');

-- Vehicle reminders use the application's existing global push enrollment.
alter table public.notification_settings add column push_cars_enabled boolean not null default true;
create or replace function public.push_delivery_allowed(p_subscription_id uuid,p_user_id uuid,p_endpoint text,p_category text)
returns boolean language sql stable security invoker set search_path='' as $fn$
 select exists(select 1 from public.push_subscriptions s left join public.notification_settings n on n.user_id=s.user_id
 where s.id=p_subscription_id and s.user_id=p_user_id and s.endpoint=p_endpoint and s.enabled and case p_category
 when 'medications' then coalesce(n.push_medications_enabled,true)
 when 'appointments' then coalesce(n.push_appointments_enabled,true)
 when 'exams' then coalesce(n.push_exams_enabled,true)
 when 'finance_transactions' then coalesce(n.push_finance_transactions_enabled,true)
 when 'finance_invoices' then coalesce(n.push_finance_invoices_enabled,true)
 when 'cars' then coalesce(n.push_cars_enabled,true) else false end);
$fn$;
revoke all on function public.push_delivery_allowed(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.push_delivery_allowed(uuid,uuid,text,text) to service_role;
create table public.car_reminder_deliveries(
 plan_id uuid not null references public.car_plan_items(id) on delete cascade,
 cycle_key text not null, claimed_until timestamptz, delivered_at timestamptz,
 primary key(plan_id,cycle_key)
);
alter table public.car_reminder_deliveries enable row level security;
revoke all on public.car_reminder_deliveries from public,anon,authenticated;
grant select,insert,update,delete on public.car_reminder_deliveries to service_role;
grant select on public.cars,public.car_services,public.car_maintenance,public.notification_settings,public.push_subscriptions to service_role;
create function public.car_claim_reminders(p_today date,p_limit integer default 50)
returns table(plan_id uuid,cycle_key text,user_id uuid,car_id uuid,car_name text,description text,next_date date,next_km integer)
language plpgsql security invoker set search_path='' as $fn$
begin
 if p_today is null or p_today not between current_date-1 and current_date+1 then raise exception 'invalid_reminder_date' using errcode='22023'; end if;
 insert into public.car_reminder_deliveries(plan_id,cycle_key)
 select p.id,concat(coalesce(p.next_date::text,'-'),':',coalesce(p.next_km::text,'-'))
 from public.car_plan_status p join public.cars c on c.id=p.car_id
 left join public.notification_settings n on n.user_id=c.user_id
 where p.enabled and p.reminders_enabled and not coalesce(c.is_hidden,false) and coalesce(n.push_cars_enabled,true)
 and (p.next_date<=p_today+14 or p.km_remaining<=500)
 and exists(select 1 from public.push_subscriptions s where s.user_id=p.user_id and s.enabled)
 and not exists(select 1 from public.car_reminder_deliveries prior where prior.plan_id=p.id and prior.cycle_key=concat(coalesce(p.next_date::text,'-'),':',coalesce(p.next_km::text,'-')))
 order by p.id limit least(greatest(coalesce(p_limit,50),1),50)
 on conflict do nothing;
 return query with candidates as (
 select d.plan_id,d.cycle_key from public.car_reminder_deliveries d
 join public.car_plan_status p on p.id=d.plan_id join public.cars c on c.id=p.car_id
 left join public.notification_settings n on n.user_id=c.user_id
 where d.delivered_at is null and (d.claimed_until is null or d.claimed_until<now())
 and d.cycle_key=concat(coalesce(p.next_date::text,'-'),':',coalesce(p.next_km::text,'-'))
 and p.enabled and p.reminders_enabled and not coalesce(c.is_hidden,false) and coalesce(n.push_cars_enabled,true)
 and (p.next_date<=p_today+14 or p.km_remaining<=500)
 order by d.plan_id limit least(greatest(coalesce(p_limit,50),1),50)
 for update of d skip locked
 ), claimed as (
 update public.car_reminder_deliveries d set claimed_until=now()+interval '5 minutes'
 from candidates x where d.plan_id=x.plan_id and d.cycle_key=x.cycle_key returning d.plan_id,d.cycle_key
 ) select d.plan_id,d.cycle_key,p.user_id,p.car_id,p.car_name,p.description,p.next_date,p.next_km from claimed d join public.car_plan_status p on p.id=d.plan_id;
end $fn$;
revoke all on function public.car_claim_reminders(date,integer) from public,anon,authenticated;
grant execute on function public.car_claim_reminders(date,integer) to service_role;


-- Physical files are deleted through the Storage API, never by deleting its SQL
-- metadata. Reserving document metadata before upload prevents janitor races.
create function public.car_document_cleanup_candidates(p_limit integer default 50)
returns table(storage_path text,document_id uuid) language sql stable security invoker set search_path='' as $fn$
 select candidates.path,candidates.document_id from (
 select o.name as path,d.id as document_id from storage.objects o left join public.car_documents d on d.storage_path=o.name
 where o.bucket_id='car-documents' and (d.id is null or (not d.ready and d.created_at<now()-interval '1 day'))
 union all
 select d.storage_path,d.id from public.car_documents d where not d.ready and d.created_at<now()-interval '1 day'
 and not exists(select 1 from storage.objects o where o.bucket_id='car-documents' and o.name=d.storage_path)
 ) candidates order by candidates.path limit least(greatest(coalesce(p_limit,50),1),50);
$fn$;
revoke all on function public.car_document_cleanup_candidates(integer) from public,anon,authenticated;
grant execute on function public.car_document_cleanup_candidates(integer) to service_role;
grant usage on schema storage to service_role;
grant select on storage.objects to service_role;

commit;
