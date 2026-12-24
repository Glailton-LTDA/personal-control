-- Three-state dose cycle: unrecorded -> taken -> skipped -> unrecorded.
-- Keep the existing owner-checked, versioned, audited commands and privileges.
-- No tables or historical records are rewritten by this migration.
begin;

create or replace function public.health_dose_record(
 p_medication_id uuid,
 p_scheduled_at timestamptz,
 p_status text,
 p_taken_at timestamptz default null,
 p_amount text default '',
 p_reason text default '',
 p_expected_version bigint default 0,
 p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare uid uuid:=health_private.request_user_id(); v_cached jsonb; v_payload jsonb;
 v_sid uuid; v_occ uuid; v_dose public.health_doses%rowtype;
 v_id uuid; v_version bigint; v_taken timestamptz:=p_taken_at; v_existing boolean;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='P0001'; end if;
 if p_status not in ('taken','skipped') then
  raise exception 'INVALID_SCHEDULE' using errcode='P0001';
 end if;
 if p_medication_id is null or p_scheduled_at is null then
  raise exception 'INVALID_SCHEDULE' using errcode='P0001';
 end if;
 v_payload:=jsonb_build_object('medication_id',p_medication_id,'scheduled_at',p_scheduled_at,
  'status',p_status,'taken_at',p_taken_at,'amount',coalesce(p_amount,''),
  'reason',coalesce(p_reason,''),'expected_version',coalesce(p_expected_version,0));
 v_cached:=health_private.command_cached(uid,p_request_id,'dose_record',v_payload);
 if v_cached is not null then return v_cached; end if;
 if p_status='taken' then
  if v_taken is null then raise exception 'INVALID_SCHEDULE' using errcode='P0001'; end if;
  if v_taken>now()+interval '5 seconds' then
   raise exception 'FUTURE_TAKEN_AT' using errcode='P0001';
  end if;
 else
  v_taken:=null;
 end if;
 if length(coalesce(p_amount,''))>255 or length(coalesce(p_reason,''))>1000 then
  raise exception 'INVALID_SCHEDULE' using errcode='P0001';
 end if;
 -- The scheduled instant may be in the future when the owner records an
 -- early dose. The actual taken instant is still checked against server now.
 perform 1 from public.health_medications
  where id=p_medication_id and user_id=uid for update;
 if not found then raise exception 'NOT_FOUND_OR_FORBIDDEN' using errcode='P0001'; end if;
 select id,occurrence_id,row_version into v_dose.id,v_dose.occurrence_id,v_dose.row_version
  from public.health_doses
  where user_id=uid and medication_id=p_medication_id and scheduled_at=p_scheduled_at
  for update;
 v_existing:=found;
 v_sid:=health_private.slot_schedule(uid,p_medication_id,p_scheduled_at);
 if v_sid is null and v_existing then
  -- A real early record remains correctable after pause, finish or revision.
  -- Only its original, same-owner occurrence can supply this provenance.
  select id,schedule_id into v_occ,v_sid from public.health_medication_occurrences
   where id=v_dose.occurrence_id and user_id=uid
    and medication_id=p_medication_id and scheduled_at=p_scheduled_at;
 elsif v_sid is not null then
  insert into public.health_medication_occurrences(user_id,medication_id,schedule_id,scheduled_at)
  values(uid,p_medication_id,v_sid,p_scheduled_at)
  on conflict (user_id,medication_id,scheduled_at) do nothing;
  select id into v_occ from public.health_medication_occurrences
   where user_id=uid and medication_id=p_medication_id and scheduled_at=p_scheduled_at;
 end if;
 if v_sid is null or v_occ is null then
  raise exception 'OCCURRENCE_NOT_SCHEDULED' using errcode='P0001';
 end if;
 perform set_config('health.request_id',coalesce(p_request_id::text,''),true);
 if v_existing then
  if v_dose.row_version<>coalesce(p_expected_version,0) then
   raise exception 'VERSION_CONFLICT' using errcode='P0001';
  end if;
  update public.health_doses
   set status=p_status,taken_at=v_taken,amount=coalesce(p_amount,''),reason=coalesce(p_reason,'')
   where id=v_dose.id and user_id=uid and row_version=coalesce(p_expected_version,0)
   returning id,row_version into v_id,v_version;
  if v_id is null then raise exception 'VERSION_CONFLICT' using errcode='P0001'; end if;
 else
  if coalesce(p_expected_version,0)<>0 then
   raise exception 'VERSION_CONFLICT' using errcode='P0001';
  end if;
  insert into public.health_doses(
   user_id,medication_id,occurrence_id,scheduled_at,taken_at,status,amount,reason)
  values(uid,p_medication_id,v_occ,p_scheduled_at,v_taken,p_status,
   coalesce(p_amount,''),coalesce(p_reason,''))
  returning id,row_version into v_id,v_version;
 end if;
 perform set_config('health.request_id','',true);
 v_cached:=jsonb_build_object('dose_id',v_id,'occurrence_id',v_occ,'status',p_status,
  'row_version',v_version,'server_now',now());
 perform health_private.command_store(uid,p_request_id,'dose_record',v_payload,v_cached);
 return v_cached;
end $body$;

create or replace function public.health_dose_undo(
 p_medication_id uuid,
 p_scheduled_at timestamptz,
 p_expected_version bigint,
 p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare uid uuid:=health_private.request_user_id(); v_cached jsonb; v_payload jsonb;
 v_dose public.health_doses%rowtype;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='P0001'; end if;
 v_payload:=jsonb_build_object('medication_id',p_medication_id,'scheduled_at',p_scheduled_at,
  'expected_version',coalesce(p_expected_version,0));
 v_cached:=health_private.command_cached(uid,p_request_id,'dose_undo',v_payload);
 if v_cached is not null then return v_cached; end if;
 perform 1 from public.health_medications
  where id=p_medication_id and user_id=uid for update;
 if not found then raise exception 'NOT_FOUND_OR_FORBIDDEN' using errcode='P0001'; end if;
 select id,occurrence_id,row_version into v_dose.id,v_dose.occurrence_id,v_dose.row_version from public.health_doses
  where user_id=uid and medication_id=p_medication_id and scheduled_at=p_scheduled_at
  for update;
 if not found then raise exception 'NOT_FOUND_OR_FORBIDDEN' using errcode='P0001'; end if;
 if v_dose.row_version<>coalesce(p_expected_version,0) then
  raise exception 'VERSION_CONFLICT' using errcode='P0001';
 end if;
 perform set_config('health.request_id',coalesce(p_request_id::text,''),true);
 delete from public.health_doses where id=v_dose.id and user_id=uid;
 if health_private.slot_schedule(uid,p_medication_id,p_scheduled_at) is null then
  -- Clearing an early record must not resurrect an occurrence outside the plan.
  update public.health_medication_occurrences o
   set canceled_at=coalesce(o.canceled_at,now()),
    cancellation_reason=coalesce(o.cancellation_reason,
     (select case m.status when 'paused' then 'paused' when 'finished' then 'finished'
       else 'schedule_changed' end from public.health_medications m
      where m.user_id=uid and m.id=p_medication_id))
   where o.id=v_dose.occurrence_id and o.user_id=uid
    and o.medication_id=p_medication_id and o.scheduled_at=p_scheduled_at;
 end if;
 -- Returning to an upcoming unrecorded dose restores an unsent, still-future
 -- reminder. Never resend delivered alerts or reminders whose time has passed.
 if p_scheduled_at>now() then
  update public.health_reminders r
   set dismissed_at=null,claimed_until=null
   where r.user_id=uid and r.medication_id=p_medication_id
    and r.scheduled_at=p_scheduled_at and r.remind_at>=now()
    and r.delivered_at is null and r.dismissed_at is not null
    and exists(select 1 from public.health_medications m
      where m.user_id=uid and m.id=p_medication_id
       and m.status='active' and m.reminders_enabled)
    and health_private.slot_schedule(uid,p_medication_id,p_scheduled_at) is not null;
 end if;
 perform set_config('health.request_id','',true);
 v_cached:=jsonb_build_object('undone',true,'occurrence_id',v_dose.occurrence_id,
  'scheduled_at',p_scheduled_at,'server_now',now());
 perform health_private.command_store(uid,p_request_id,'dose_undo',v_payload,v_cached);
 return v_cached;
end $body$;

create or replace function public.health_treatment_calendar(
 p_medication_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare uid uuid:=(select auth.uid()); v_tz text; v_start timestamptz; v_end timestamptz;
 v_days jsonb:='[]'::jsonb; v_count integer;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='P0001'; end if;
 if p_medication_id is null or p_from is null or p_to is null or p_to<p_from then
  raise exception 'INVALID_SCHEDULE' using errcode='P0001';
 end if;
 if p_to-p_from+1>42 then
  raise exception 'WINDOW_TOO_LARGE' using errcode='P0001';
 end if;
 if not exists(select 1 from public.health_medications
   where id=p_medication_id and user_id=uid) then
  raise exception 'NOT_FOUND_OR_FORBIDDEN' using errcode='P0001';
 end if;
 select s.timezone into v_tz
 from public.health_medication_schedules s
 where s.user_id=uid and s.medication_id=p_medication_id
 order by s.effective_from desc,s.revision desc limit 1;
 if v_tz is null then
  return jsonb_build_object('timezone','UTC','from',p_from,'to',p_to,'days',v_days);
 end if;
 v_start:=(p_from::timestamp) at time zone v_tz;
 v_end:=((p_to+1)::timestamp) at time zone v_tz;
 perform health_private.assert_budget(uid,p_medication_id,v_start,v_end);
 -- Bound recorded rows as well as the projected agenda before aggregation.
 select count(*) into v_count from (
  select d.id from public.health_doses d
  where d.user_id=uid and d.medication_id=p_medication_id
   and d.scheduled_at>=v_start and d.scheduled_at<v_end limit 1001
 ) bounded;
 if v_count>1000 then raise exception 'WINDOW_TOO_LARGE' using errcode='P0001'; end if;
 with slots as materialized (
  select s.schedule_id,s.scheduled_at
  from health_private.schedule_slots(uid,p_medication_id,v_start,v_end) s
 )
 select coalesce(jsonb_agg(jsonb_build_object('date',g.local_date,'slots',g.slots)
   order by g.local_date),'[]'::jsonb)
 into v_days
 from (
  select x.local_date,
   jsonb_agg(jsonb_build_object(
    'scheduled_at',x.scheduled_at,
    'status',x.status,
    'dose_id',x.dose_id,
    'record_version',coalesce(x.row_version,0),
    'taken_at',x.taken_at,
    'reason',x.reason,'amount',coalesce(x.amount,''),'planned_amount',x.planned_amount)
    order by x.scheduled_at) as slots
  from (
   select s.scheduled_at,
    (s.scheduled_at at time zone v_tz)::date as local_date,
    case when d.id is null then
      case when s.scheduled_at<=now() then 'missed' else 'scheduled' end
      else d.status end as status,
    d.id as dose_id,d.row_version,d.taken_at,d.reason,d.amount,revision.dose_text_snapshot as planned_amount
   from slots s
   join public.health_medication_schedules revision on revision.user_id=uid and revision.id=s.schedule_id
   left join public.health_doses d on d.user_id=uid and d.medication_id=p_medication_id
    and d.scheduled_at=s.scheduled_at
   union all
   select d.scheduled_at,(d.scheduled_at at time zone v_tz)::date,
    d.status,d.id,d.row_version,d.taken_at,d.reason,d.amount,revision.dose_text_snapshot
   from public.health_doses d
   join public.health_medication_occurrences o
    on o.user_id=uid and o.medication_id=p_medication_id and o.id=d.occurrence_id
     and o.scheduled_at=d.scheduled_at
   join public.health_medication_schedules revision
    on revision.user_id=uid and revision.id=o.schedule_id
   where d.user_id=uid and d.medication_id=p_medication_id
    and d.scheduled_at>=v_start and d.scheduled_at<v_end
    and not exists(select 1 from slots s where s.scheduled_at=d.scheduled_at)
  ) x
  group by x.local_date
 ) g;
 select coalesce(sum(jsonb_array_length(e->'slots')),0) into v_count
  from jsonb_array_elements(v_days) e;
 if v_count>1000 then raise exception 'WINDOW_TOO_LARGE' using errcode='P0001'; end if;
 return jsonb_build_object('timezone',v_tz,'from',p_from,'to',p_to,
  'slots',v_count,'days',v_days);
end $body$;

create or replace function public.health_treatment_history(
 p_medication_id uuid,
 p_filter text default 'all',
 p_cursor_at timestamptz default null,
 p_cursor_id uuid default null,
 p_limit integer default 20)
returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare uid uuid:=(select auth.uid()); v_tz text; v_earliest timestamptz;
 v_limit integer:=least(greatest(coalesce(p_limit,20),1),20);
 v_upper timestamptz; v_lower timestamptz; v_i integer; v_page jsonb; v_rows jsonb:='[]'::jsonb;
 v_rows_sorted jsonb:='[]'::jsonb; v_count integer:=0; v_has_more boolean:=false;
 v_next timestamptz; v_events jsonb:='[]'::jsonb;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='P0001'; end if;
 if p_filter not in ('all','taken','skipped','missed','canceled','recorded','scheduled') then
  raise exception 'INVALID_SCHEDULE' using errcode='P0001';
 end if;
 if not exists(select 1 from public.health_medications
   where id=p_medication_id and user_id=uid) then
  raise exception 'NOT_FOUND_OR_FORBIDDEN' using errcode='P0001';
 end if;
 select s.timezone into v_tz
 from public.health_medication_schedules s
 where s.user_id=uid and s.medication_id=p_medication_id
 order by s.effective_from desc,s.revision desc limit 1;
 v_tz:=coalesce(v_tz,'UTC');
 select min(s.effective_from) into v_earliest
 from public.health_medication_schedules s
 where s.user_id=uid and s.medication_id=p_medication_id;
 select least(coalesce(v_earliest,'infinity'::timestamptz),min(scheduled_at)) into v_earliest
  from public.health_doses where user_id=uid and medication_id=p_medication_id;
 v_upper:=coalesce(p_cursor_at,case
  when p_filter='scheduled' then now()+interval '8 days'
  when p_filter in ('all','recorded','taken','skipped') then
   greatest(now()+interval '1 microsecond',
    (select d.scheduled_at+interval '1 microsecond' from public.health_doses d
     where d.user_id=uid and d.medication_id=p_medication_id
     order by d.scheduled_at desc limit 1))
  else now()+interval '1 microsecond' end);
 -- At most 672 projected slots per call (2 x 14 x 24); sparse filters return a continuation cursor.
 for v_i in 1..2 loop
  v_lower:=v_upper-interval '14 days';
  with slots as materialized (
   select s.scheduled_at,s.schedule_id
   from health_private.schedule_slots(uid,p_medication_id,v_lower,v_upper) s
   where (p_filter='scheduled' and s.scheduled_at>now())
      or (p_filter<>'scheduled' and s.scheduled_at<=now())
  ), rows as (
   select s.scheduled_at,o.id as occurrence_id,o.canceled_at,o.cancellation_reason,
    d.id as dose_id,d.status as dose_status,d.row_version,d.taken_at,d.amount,d.reason,
    case when d.id is not null then d.status
         when s.scheduled_at<=now() then 'missed' else 'scheduled' end as status,revision.dose_text_snapshot as planned_amount
   from slots s
   join public.health_medication_schedules revision on revision.user_id=uid and revision.id=s.schedule_id
   left join public.health_medication_occurrences o
    on o.user_id=uid and o.medication_id=p_medication_id and o.scheduled_at=s.scheduled_at
   left join public.health_doses d
    on d.user_id=uid and d.medication_id=p_medication_id and d.scheduled_at=s.scheduled_at
   union all
   select o2.scheduled_at,o2.id,o2.canceled_at,o2.cancellation_reason,
    d2.id,d2.status,d2.row_version,d2.taken_at,d2.amount,d2.reason,
    'canceled',revision2.dose_text_snapshot
   from public.health_medication_occurrences o2
   join public.health_medication_schedules revision2 on revision2.user_id=uid and revision2.id=o2.schedule_id
   left join public.health_doses d2
    on d2.user_id=uid and d2.medication_id=p_medication_id and d2.scheduled_at=o2.scheduled_at
   where o2.user_id=uid and o2.medication_id=p_medication_id
    and o2.canceled_at is not null
    and o2.scheduled_at>=v_lower and o2.scheduled_at<v_upper
    and not exists(select 1 from slots s2 where s2.scheduled_at=o2.scheduled_at)
   union all
   select d3.scheduled_at,d3.occurrence_id,null::timestamptz,null::text,
    d3.id,d3.status,d3.row_version,d3.taken_at,d3.amount,d3.reason,d3.status,null::text
   from public.health_doses d3
   where d3.user_id=uid and d3.medication_id=p_medication_id
    and d3.scheduled_at>=v_lower and d3.scheduled_at<v_upper
    and not exists(select 1 from slots s3 where s3.scheduled_at=d3.scheduled_at)
    and not exists(select 1 from public.health_medication_occurrences o3
      where o3.user_id=uid and o3.medication_id=p_medication_id
       and o3.scheduled_at=d3.scheduled_at and o3.canceled_at is not null)
  )
  select coalesce(jsonb_agg(x.obj order by x.scheduled_at desc),'[]'::jsonb)
  into v_page
  from (
   select jsonb_build_object(
    'scheduled_at',q.scheduled_at,'occurrence_id',q.occurrence_id,
    'status',q.status,'dose_id',q.dose_id,'record_version',coalesce(q.row_version,0),
    'taken_at',q.taken_at,'amount',coalesce(q.amount,''),'planned_amount',q.planned_amount,'reason',coalesce(q.reason,''),
    'canceled_at',q.canceled_at,'cancellation_reason',q.cancellation_reason) as obj,
    q.scheduled_at
   from rows q
   where p_filter='all'
    or (p_filter='recorded' and q.status in ('taken','skipped'))
    or q.status=p_filter
   order by q.scheduled_at desc
   limit v_limit+1
  ) x;
  v_rows:=v_page||v_rows;
  exit when jsonb_array_length(v_rows)>=v_limit+1;
  exit when v_lower<=coalesce(v_earliest,v_lower);
  v_upper:=v_lower;
 end loop;
 select coalesce(jsonb_agg(e order by (e->>'scheduled_at')::timestamptz desc),'[]'::jsonb),
  count(*)
 into v_rows_sorted,v_count
 from jsonb_array_elements(v_rows) e;
 v_has_more:=v_count>v_limit or v_lower>coalesce(v_earliest,'-infinity'::timestamptz);
 if v_count>v_limit then
  select coalesce(jsonb_agg(x.e order by x.ord),'[]'::jsonb) into v_rows_sorted
   from (select e,ord from jsonb_array_elements(v_rows_sorted) with ordinality a(e,ord)
         order by ord limit v_limit) x;
  v_count:=v_limit;
 end if;
 if v_has_more then
  v_next:=case when v_count>0 then (v_rows_sorted->-1->>'scheduled_at')::timestamptz
               else v_lower end;
 end if;
 if p_cursor_at is null then
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'action',e.action,'status',e.status,'scheduled_at',e.scheduled_at,
    'taken_at',e.taken_at,'amount',coalesce(e.amount,''),'reason',coalesce(e.reason,''),
    'created_at',e.created_at) order by e.created_at desc,e.id desc),'[]'::jsonb)
  into v_events
  from (select id,action,status,scheduled_at,taken_at,amount,reason,created_at
        from public.health_dose_events
        where user_id=uid and medication_id=p_medication_id
        order by created_at desc,id desc limit 20) e;
 end if;
 return jsonb_build_object('timezone',v_tz,'filter',p_filter,
  'rows',v_rows_sorted,'has_more',v_has_more,
  'next_cursor_at',v_next,'next_cursor_id',null,'events',v_events);
end $body$;

revoke all on function public.health_dose_record(uuid,timestamptz,text,timestamptz,text,text,bigint,uuid), public.health_dose_undo(uuid,timestamptz,bigint,uuid) from public,anon,authenticated;
grant execute on function public.health_dose_record(uuid,timestamptz,text,timestamptz,text,text,bigint,uuid), public.health_dose_undo(uuid,timestamptz,bigint,uuid) to authenticated;

revoke all on function public.health_treatment_calendar(uuid,date,date), public.health_treatment_history(uuid,text,timestamptz,uuid,integer) from public,anon,authenticated;
grant execute on function public.health_treatment_calendar(uuid,date,date), public.health_treatment_history(uuid,text,timestamptz,uuid,integer) to authenticated;

commit;
