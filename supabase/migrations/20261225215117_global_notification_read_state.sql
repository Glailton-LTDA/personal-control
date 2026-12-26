begin;
-- Read state is independent of dismissal, push delivery and clinical/financial actions.
create table public.notification_read_watermarks (
 user_id uuid not null references auth.users(id) on delete cascade,
 source text not null check(source ~ '^[a-z][a-z0-9_-]{0,63}$'),
 read_before timestamptz not null default now(),
 primary key(user_id,source)
);
create table public.notification_read_receipts (
 user_id uuid not null references auth.users(id) on delete cascade,
 source text not null check(source ~ '^[a-z][a-z0-9_-]{0,63}$'),
 notification_key text not null check(length(notification_key) between 1 and 256),
 event_at timestamptz not null,
 primary key(user_id,source,notification_key)
);
create index notification_receipts_cleanup on public.notification_read_receipts(user_id,source,event_at);
alter table public.notification_read_watermarks enable row level security;
alter table public.notification_read_receipts enable row level security;
revoke all on public.notification_read_watermarks,public.notification_read_receipts from public,anon,authenticated;
grant select,insert,update on public.notification_read_watermarks to authenticated;
grant select,insert,update,delete on public.notification_read_receipts to authenticated;
grant all on public.notification_read_watermarks,public.notification_read_receipts to service_role;
create policy notification_watermarks_owner on public.notification_read_watermarks for all to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create policy notification_receipts_owner on public.notification_read_receipts for all to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create function public.notification_watermark_limit() returns trigger language plpgsql security invoker set search_path='' as $fn$
begin
 if new.user_id is distinct from (select auth.uid()) then raise exception 'auth_required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,32));
 if not exists(select 1 from public.notification_read_watermarks where user_id=new.user_id and source=new.source)
   and (select count(*) from public.notification_read_watermarks where user_id=new.user_id)>=64 then
  raise exception 'notification_read_limit' using errcode='22023';
 end if;
 return new;
end $fn$;
revoke all on function public.notification_watermark_limit() from public,anon,authenticated;
create trigger notification_watermark_limit before insert on public.notification_read_watermarks for each row execute function public.notification_watermark_limit();
create function public.notification_receipt_limit() returns trigger language plpgsql security invoker set search_path='' as $fn$
begin
 if new.user_id is distinct from (select auth.uid()) then raise exception 'auth_required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,32));
 if not exists(select 1 from public.notification_read_receipts where user_id=new.user_id and source=new.source and notification_key=new.notification_key)
   and (select count(*) from public.notification_read_receipts where user_id=new.user_id)>=2000 then
  raise exception 'notification_read_limit' using errcode='22023';
 end if;
 return new;
end $fn$;
revoke all on function public.notification_receipt_limit() from public,anon,authenticated;
create trigger notification_receipt_limit before insert on public.notification_read_receipts for each row execute function public.notification_receipt_limit();
create function public.notification_read_state() returns jsonb language plpgsql stable security invoker set search_path='' as $fn$
declare caller uuid:=(select auth.uid());
begin
 if caller is null then raise exception 'auth_required' using errcode='42501'; end if;
 return jsonb_build_object(
  'watermarks',coalesce((select jsonb_object_agg(source,read_before) from public.notification_read_watermarks where user_id=caller),'{}'::jsonb),
  'receipts',coalesce((select jsonb_agg(jsonb_build_object('source',r.source,'key',r.notification_key,'event_at',r.event_at)) from
   (select source,notification_key,event_at from public.notification_read_receipts where user_id=caller order by source,notification_key limit 2000) r),'[]'::jsonb));
end $fn$;
create function public.notification_mark_read(p_sources text[] default null,p_items jsonb default '[]'::jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $fn$
declare caller uuid:=(select auth.uid()); cutoff timestamptz:=statement_timestamp(); item jsonb; src text; stamp timestamptz;
begin
 if caller is null then raise exception 'auth_required' using errcode='42501'; end if;
 if p_sources is not null then
  if cardinality(p_sources) not between 1 and 32 or exists(select 1 from unnest(p_sources) x where x is null or x !~ '^[a-z][a-z0-9_-]{0,63}$') or p_items is distinct from '[]'::jsonb then raise exception 'invalid_notification_read' using errcode='22023'; end if;
 else
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 or pg_column_size(p_items)>65536 then raise exception 'invalid_notification_read' using errcode='22023'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text,32));
 if p_sources is not null then
  insert into public.notification_read_watermarks(user_id,source,read_before)
   select caller,x,cutoff from (select distinct unnest(p_sources) x) sources
   on conflict(user_id,source) do update set read_before=greatest(notification_read_watermarks.read_before,excluded.read_before);
  delete from public.notification_read_receipts where user_id=caller and source=any(p_sources) and event_at<=cutoff;
 else
  for item in select value from jsonb_array_elements(p_items) loop
   src:=item->>'source'; stamp:=(item->>'event_at')::timestamptz;
   if src is null or src !~ '^[a-z][a-z0-9_-]{0,63}$' or coalesce(length(item->>'key'),0) not between 1 and 256 or stamp is null or stamp>cutoff+interval '1 minute' or stamp<'1900-01-01'::timestamptz then raise exception 'invalid_notification_read' using errcode='22023'; end if;
   insert into public.notification_read_receipts(user_id,source,notification_key,event_at) values(caller,src,item->>'key',stamp)
    on conflict(user_id,source,notification_key) do update set event_at=greatest(notification_read_receipts.event_at,excluded.event_at);
  end loop;
 end if;
 return public.notification_read_state();
end $fn$;
-- Existing scheduled reminders start as unread; no delivered/dismissed flags change.
alter table public.health_reminders add column inbox_created_at timestamptz not null default now();
create index mf_transactions_notification_changes on public.mf_transactions(user_id,updated_at,id) where status='PENDENTE' and type in ('RECEITA','DESPESA');
create index car_plan_notification_changes on public.car_plan_items(car_id,updated_at,id);
create index health_reminders_inbox_created on public.health_reminders(user_id,inbox_created_at,id) where dismissed_at is null;
create function public.health_notification_inbox(p_page integer default 0) returns jsonb
language plpgsql stable security invoker set search_path='' as $fn$
declare caller uuid:=(select auth.uid()); result jsonb;
begin
 if caller is null then raise exception 'auth_required' using errcode='42501'; end if;
 if p_page is null or p_page not between 0 and 10000 then raise exception 'invalid_notification_page' using errcode='22023'; end if;
 with settings as (
  select coalesce((select read_before from public.notification_read_watermarks where user_id=caller and source='health'),'-infinity'::timestamptz) as cutoff
 ), eligible as materialized (
  select r.id,r.medication_id,r.appointment_id,r.exam_id,r.scheduled_at,r.remind_at,r.delivered_at,r.dismissed_at,r.suppressed_at,
   greatest(r.inbox_created_at,case when r.remind_at<=now() then r.remind_at else r.inbox_created_at end) as event_at
  from public.health_reminders r cross join settings settings_row where r.user_id=caller and r.dismissed_at is null
   and (r.inbox_created_at>settings_row.cutoff or (r.remind_at>settings_row.cutoff and r.remind_at<=now()))
 ), unread as materialized (
  select e.id,e.medication_id,e.appointment_id,e.exam_id,e.scheduled_at,e.remind_at,e.delivered_at,e.dismissed_at,e.suppressed_at,e.event_at
  from eligible e cross join settings s where e.event_at>s.cutoff
   and not exists(select 1 from public.notification_read_receipts receipt where receipt.user_id=caller and receipt.source='health' and receipt.notification_key='health:'||e.id::text and receipt.event_at>=e.event_at)
 ), page_ids as materialized (
  select u.id,u.medication_id,u.appointment_id,u.exam_id,u.scheduled_at,u.remind_at,u.delivered_at,u.dismissed_at,u.suppressed_at,u.event_at from unread u
   order by u.remind_at,u.id offset p_page*20 limit 20
 ), page as (
  select u.id,u.medication_id,u.appointment_id,u.exam_id,u.scheduled_at,u.remind_at,u.delivered_at,u.dismissed_at,u.suppressed_at,u.event_at,
   case when m.id is not null then jsonb_build_object('name',m.name,'dose',m.dose) end as medication,
   case when a.id is not null then jsonb_build_object('name',a.name) end as appointment,
   case when x.id is not null then jsonb_build_object('name',x.name) end as exam
  from page_ids u left join public.health_medications m on m.user_id=caller and m.id=u.medication_id
   left join public.health_appointments a on a.user_id=caller and a.id=u.appointment_id
   left join public.health_exams x on x.user_id=caller and x.id=u.exam_id
 ) select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.remind_at,p.id) from page p),'[]'::jsonb),'total',(select count(*) from unread),'hasNext',(select count(*) from unread)>(p_page+1)*20) into result;
 return result;
end $fn$;
revoke all on function public.notification_read_state(),public.notification_mark_read(text[],jsonb),public.health_notification_inbox(integer) from public,anon;
grant execute on function public.notification_read_state(),public.notification_mark_read(text[],jsonb),public.health_notification_inbox(integer) to authenticated;
commit;
