begin;
-- Financial compatibility: legacy totals remain stored for old clients but are never service candidates.
create function public.car_legacy_revision_items(p_car_id uuid,p_km integer,p_page integer default 0)
returns table(id uuid,description text,km_milestone integer,amount numeric,service_date date,status text,completed boolean,notes text,updated_at timestamptz)
language plpgsql stable security invoker set search_path='' as $fn$
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'read') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_km is null or p_km not between 0 and 5000000 or p_page is null or p_page not between 0 and 100000 then raise exception 'invalid_history_filter' using errcode='22023'; end if;
 return query select m.id,m.description,m.km_milestone,m.amount,m.service_date,m.status,m.completed,m.notes,m.updated_at
 from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km and lower(btrim(m.description))<>lower('Custo Total da Revisão')
 order by lower(m.description),m.id limit 21 offset p_page*20;
end $fn$;
revoke all on function public.car_legacy_revision_items(uuid,integer,integer) from public,anon;
grant execute on function public.car_legacy_revision_items(uuid,integer,integer) to authenticated;

create function public.car_legacy_revision_financials(p_car_id uuid,p_km integer) returns jsonb
language plpgsql stable security invoker set search_path='' as $fn$
declare result jsonb;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'read') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_km is null or p_km not between 0 and 5000000 then raise exception 'invalid_history_filter' using errcode='22023'; end if;
 select jsonb_build_object('amount',(case when bool_or(lower(btrim(m.description))=lower('Custo Total da Revisão'))
 then coalesce(sum(m.amount) filter(where lower(btrim(m.description))=lower('Custo Total da Revisão')),0) else coalesce(sum(m.amount),0) end)::text,
 'version',md5(jsonb_agg(jsonb_build_array(m.id,m.amount,m.updated_at) order by m.id)::text),
 'notes',coalesce(jsonb_agg(m.notes order by m.id) filter(where lower(btrim(m.description))=lower('Custo Total da Revisão') and nullif(btrim(m.notes),'') is not null),'[]'::jsonb))
 into result from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km;
 if result->>'version' is null then raise exception 'revision_not_authorized' using errcode='42501'; end if;
 return result;
end $fn$;
revoke all on function public.car_legacy_revision_financials(uuid,integer) from public,anon;
grant execute on function public.car_legacy_revision_financials(uuid,integer) to authenticated;

create function public.car_legacy_revision_set_total(p_car_id uuid,p_km integer,p_amount numeric,p_expected_version text) returns void
language plpgsql security invoker set search_path='' as $fn$
declare snapshot jsonb; first_id uuid; event_date date;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_amount is null or p_amount<0 or p_amount>999999999.99 or p_amount<>round(p_amount,2) then raise exception 'invalid_service' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_car_id::text,0));
 perform m.id from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km order by m.id for update;
 snapshot:=public.car_legacy_revision_financials(p_car_id,p_km);
 if p_expected_version is distinct from snapshot->>'version' then raise exception 'request_conflict' using errcode='22023'; end if;
 select m.id into first_id from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km and lower(btrim(m.description))=lower('Custo Total da Revisão') order by m.id limit 1;
 if first_id is null then
  select max(m.service_date) into event_date from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km;
  insert into public.car_maintenance(car_id,km_milestone,description,amount,service_date,status,completed) values(p_car_id,p_km,'Custo Total da Revisão',p_amount,event_date,'DONE',true);
 else
  update public.car_maintenance set amount=case when id=first_id then p_amount else 0 end,updated_at=clock_timestamp()
  where car_id=p_car_id and km_milestone=p_km and lower(btrim(description))=lower('Custo Total da Revisão');
 end if;
end $fn$;
revoke all on function public.car_legacy_revision_set_total(uuid,integer,numeric,text) from public,anon;
grant execute on function public.car_legacy_revision_set_total(uuid,integer,numeric,text) to authenticated;

create function public.car_legacy_revision_remove_service(p_car_id uuid,p_km integer,p_item_id uuid,p_expected_updated_at timestamptz) returns void
language plpgsql security invoker set search_path='' as $fn$
declare item public.car_maintenance%rowtype; snapshot jsonb; event_date date;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_car_id::text,0));
 perform m.id from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km order by m.id for update;
 select m.id,m.car_id,m.km_milestone,m.description,m.amount,m.service_date,m.is_required,m.completed,m.created_at,m.status,m.updated_at,m.notes into item
 from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km and m.id=p_item_id for update;
 if item.id is null or p_expected_updated_at is distinct from item.updated_at then raise exception 'request_conflict' using errcode='22023'; end if;
 if lower(btrim(item.description))=lower('Custo Total da Revisão') then raise exception 'invalid_service_item' using errcode='22023'; end if;
 snapshot:=public.car_legacy_revision_financials(p_car_id,p_km);
 if not exists(select 1 from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km and lower(btrim(m.description))=lower('Custo Total da Revisão')) then
  select max(m.service_date) into event_date from public.car_maintenance m where m.car_id=p_car_id and m.km_milestone=p_km;
  insert into public.car_maintenance(car_id,km_milestone,description,amount,service_date,status,completed) values(p_car_id,p_km,'Custo Total da Revisão',(snapshot->>'amount')::numeric,event_date,'DONE',true);
 end if;
 delete from public.car_maintenance where id=p_item_id and car_id=p_car_id and km_milestone=p_km;
end $fn$;
revoke all on function public.car_legacy_revision_remove_service(uuid,integer,uuid,timestamptz) from public,anon;
grant execute on function public.car_legacy_revision_remove_service(uuid,integer,uuid,timestamptz) to authenticated;

-- Immutable manual provenance is shared by web and Android.
alter table public.car_documents add constraint car_documents_id_car_unique unique(id,car_id);
alter table public.car_plan_items
 add column source_document_id uuid,
 add column usage_mode text check(usage_mode in ('normal','severe')),
 add constraint car_plan_source_fk foreign key(source_document_id,car_id) references public.car_documents(id,car_id) on delete set null(source_document_id);
create index car_plan_source_idx on public.car_plan_items(source_document_id,car_id) where source_document_id is not null;
create function pc_security.car_plan_source_guard() returns trigger language plpgsql security invoker set search_path='' as $fn$
begin
 if new.source_document_id is not null and not exists(select 1 from public.car_documents d where d.id=new.source_document_id and d.car_id=new.car_id and d.kind='manual' and d.ready) then raise exception 'manual_not_authorized' using errcode='42501'; end if;
 return new;
end $fn$;
revoke all on function pc_security.car_plan_source_guard() from public,anon,authenticated;
create trigger car_plan_source_guard before insert or update on public.car_plan_items for each row execute function pc_security.car_plan_source_guard();

-- Cache also supplies an atomic, per-user extraction budget. Browser clients cannot write results.
create table public.car_manual_imports(
 id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
 car_id uuid not null references public.cars(id) on delete cascade,
 document_id uuid not null, mode text not null check(mode in ('normal','severe')),
 context jsonb not null check(pg_column_size(context)<=4096),
 state text not null check(state in ('processing','completed','failed')),
 result jsonb check(result is null or (jsonb_typeof(result)='object' and pg_column_size(result)<=65536)),
 created_at timestamptz not null default now(), finished_at timestamptz,
 foreign key(document_id,car_id) references public.car_documents(id,car_id) on delete cascade
);
create index car_manual_import_budget_idx on public.car_manual_imports(user_id,created_at desc);
create index car_manual_import_cache_idx on public.car_manual_imports(user_id,document_id,mode,created_at desc);
create index car_manual_import_document_idx on public.car_manual_imports(document_id,car_id);
create index car_manual_import_car_idx on public.car_manual_imports(car_id);
alter table public.car_manual_imports enable row level security;
revoke all on public.car_manual_imports from public,anon,authenticated;
grant select on public.car_manual_imports to authenticated;
grant all on public.car_manual_imports to service_role;
create policy car_manual_import_read on public.car_manual_imports for select to authenticated using(user_id=(select auth.uid()) and pc_security.resource_access('car',car_id,'write'));

create function pc_security.car_manual_import_claim(p_car_id uuid,p_document_id uuid,p_mode text,p_language text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare caller uuid:=(select auth.uid()); manual_context jsonb; doc public.car_documents%rowtype; job public.car_manual_imports%rowtype;
begin
 if caller is null or not pc_security.resource_access('car',p_car_id,'write') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 if p_request_id is null or p_mode is null or p_mode not in ('normal','severe') or p_language is null or p_language not in ('pt','en','es') then raise exception 'invalid_manual_import' using errcode='22023'; end if;
 select d.id,d.car_id,d.service_id,d.kind,d.file_name,d.content_type,d.size_bytes,d.storage_path,d.ready,d.created_at into doc
 from public.car_documents d where d.id=p_document_id and d.car_id=p_car_id and d.kind='manual' and d.ready and d.size_bytes<=10485760;
 if doc.id is null then raise exception 'manual_not_authorized' using errcode='42501'; end if;
 select jsonb_build_object('manufacturer',c.manufacturer,'model',c.model,'year',c.model_year,'engine',c.engine,'language',p_language) into manual_context from public.cars c where c.id=p_car_id;
 perform pg_advisory_xact_lock(hashtextextended(caller::text,912));
 select i.id,i.user_id,i.car_id,i.document_id,i.mode,i.context,i.state,i.result,i.created_at,i.finished_at into job from public.car_manual_imports i where i.id=p_request_id;
 if job.id is not null then
  if (job.user_id,job.car_id,job.document_id,job.mode,job.context) is distinct from (caller,p_car_id,p_document_id,p_mode,manual_context) then raise exception 'request_conflict' using errcode='22023'; end if;
 else
  select i.id,i.user_id,i.car_id,i.document_id,i.mode,i.context,i.state,i.result,i.created_at,i.finished_at into job from public.car_manual_imports i
   where i.user_id=caller and i.document_id=p_document_id and i.mode=p_mode and i.context=manual_context and (i.state='completed' or (i.state='processing' and i.created_at>now()-interval '3 minutes')) order by (i.state='completed') desc,i.created_at desc limit 1;
  if job.id is null then
   if (select count(*) from public.car_manual_imports i where i.user_id=caller and i.created_at>=now()-interval '1 day')>=3 or (select count(*) from public.car_manual_imports i where i.user_id=caller and i.created_at>=now()-interval '30 days')>=20 then raise exception 'manual_import_limit' using errcode='54000'; end if;
   insert into public.car_manual_imports(id,user_id,car_id,document_id,mode,context,state) values(p_request_id,caller,p_car_id,p_document_id,p_mode,manual_context,'processing') returning id,user_id,car_id,document_id,mode,public.car_manual_imports.context,state,result,created_at,finished_at into job;
   return jsonb_build_object('id',job.id,'state','new','context',manual_context,'storage_path',doc.storage_path,'size_bytes',doc.size_bytes);
  end if;
 end if;
 return jsonb_build_object('id',job.id,'state',job.state,'result',job.result);
end $fn$;
revoke all on function pc_security.car_manual_import_claim(uuid,uuid,text,text,uuid) from public,anon;
grant execute on function pc_security.car_manual_import_claim(uuid,uuid,text,text,uuid) to authenticated;
create function public.car_manual_import_claim(p_car_id uuid,p_document_id uuid,p_mode text,p_language text,p_request_id uuid) returns jsonb
language sql security invoker set search_path='' as $fn$
 select pc_security.car_manual_import_claim(p_car_id,p_document_id,p_mode,p_language,p_request_id);
$fn$;
revoke all on function public.car_manual_import_claim(uuid,uuid,text,text,uuid) from public,anon;
grant execute on function public.car_manual_import_claim(uuid,uuid,text,text,uuid) to authenticated;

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
   (case when bool_or(lower(btrim(m.description))=lower('Custo Total da Revisão'))
    then sum(m.amount) filter(where lower(btrim(m.description))=lower('Custo Total da Revisão'))
    else sum(m.amount) end)::text as amount,
   count(*) filter(where lower(btrim(m.description))<>lower('Custo Total da Revisão'))::integer as items,
   count(*) filter(where lower(btrim(m.description))<>lower('Custo Total da Revisão') and coalesce(m.status,case when m.completed then 'DONE' else 'PENDING' end)='DONE')::integer as done,
   count(*) filter(where lower(btrim(m.description))<>lower('Custo Total da Revisão') and coalesce(m.status,case when m.completed then 'DONE' else 'PENDING' end) not in ('DONE','SKIPPED'))::integer as pending,
   count(*) filter(where lower(btrim(m.description))<>lower('Custo Total da Revisão') and m.status='SKIPPED')::integer as skipped,
   (array_agg(m.description order by lower(m.description),m.id) filter(where lower(btrim(m.description))<>lower('Custo Total da Revisão')))[1:3] as names,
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


create or replace view public.car_plan_status with(security_invoker=true) as
select p.id,p.car_id,c.user_id,c.name as car_name,coalesce(c.is_hidden,false) as is_hidden,p.description,p.interval_km,p.interval_months,
 p.reference_date,p.reference_km,p.source_page,p.enabled,p.reminders_enabled,p.created_at,p.updated_at,
 greatest(coalesce(c.current_km,0),coalesce(odometer.km_at_service,0)) as current_km,
 last_event.service_date as last_service_date,last_event.km as last_service_km,
 case when p.interval_km is not null and last_event.km is not null then last_event.km+p.interval_km end as next_km,
 case when p.interval_months is not null and last_event.service_date is not null then (last_event.service_date+make_interval(months=>p.interval_months))::date end as next_date,
 (last_event.km+p.interval_km)-greatest(coalesce(c.current_km,0),coalesce(odometer.km_at_service,0)) as km_remaining,p.source_document_id,p.usage_mode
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


create or replace function public.car_maintenance_overview(p_car_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $fn$
declare plans jsonb; total numeric; current_distance integer;
begin
 if (select auth.uid()) is null or not pc_security.resource_access('car',p_car_id,'read') then raise exception 'car_not_authorized' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(p) order by p.enabled desc,p.description,p.id),'[]') into plans from
  (select id,description,interval_km,interval_months,reference_date,reference_km,source_page,source_document_id,usage_mode,enabled,reminders_enabled,last_service_date,last_service_km,next_km,next_date,current_km from public.car_plan_status where car_id=p_car_id order by enabled desc,description,id limit 101) p;
 select coalesce(sum(amount),0) into total from (
  select case when bool_or(lower(btrim(m.description))=lower('Custo Total da Revisão')) then sum(m.amount) filter(where lower(btrim(m.description))=lower('Custo Total da Revisão')) else sum(m.amount) end as amount from public.car_maintenance m where m.car_id=p_car_id group by m.km_milestone
  union all select s.amount from public.car_services s where s.car_id=p_car_id
 ) amounts;
 select greatest(coalesce(c.current_km,0),coalesce((select s.km_at_service from public.car_services s where s.car_id=p_car_id order by s.km_at_service desc limit 1),0)) into current_distance from public.cars c where c.id=p_car_id;
 return jsonb_build_object('plans',plans,'total',total,'current_km',current_distance,'manuals',coalesce((select jsonb_agg(to_jsonb(d)) from (select id,car_id,file_name,storage_path,created_at from public.car_documents where car_id=p_car_id and kind='manual' and ready order by created_at desc,id desc limit 5) d),'[]'::jsonb));
end $fn$;
revoke all on function public.car_maintenance_overview(uuid) from public,anon;
grant execute on function public.car_maintenance_overview(uuid) to authenticated;


commit;
