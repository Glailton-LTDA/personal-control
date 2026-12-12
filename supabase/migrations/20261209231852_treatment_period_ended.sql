-- Derived lifecycle: never finish the stored treatment or cancel historical doses.
begin;
set local lock_timeout='5s';
create or replace function health_private.treatment_period_ended(p_medication_id uuid,p_at timestamptz default now())
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((
  select s.duration_kind='finite' and s.end_exclusive_at<=p_at
  from public.health_medication_schedules s
  where s.user_id=(select auth.uid()) and s.medication_id=p_medication_id
  order by s.effective_from desc,s.revision desc limit 1
 ),false)
$$;
revoke all on function health_private.treatment_period_ended(uuid,timestamptz) from public,anon;
grant execute on function health_private.treatment_period_ended(uuid,timestamptz) to authenticated;

create or replace function public.health_treatment_list(
 p_group text default 'active', p_prefix text default '',
 p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare uid uuid:=(select auth.uid()); v_limit integer:=least(greatest(coalesce(p_limit,20),1),20);
 v_offset integer:=greatest(coalesce(p_offset,0),0); v_prefix text:=lower(trim(coalesce(p_prefix,'')));
 v_rows jsonb:='[]'::jsonb; m record; r record; v_start timestamptz; v_end timestamptz;
 v_next timestamptz; v_planned integer; v_taken integer; v_skipped integer; v_overdue integer;
 v_total integer; v_taken_total integer; v_has_more boolean; v_slots jsonb; v_last timestamptz;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='P0001'; end if;
 select exists(
  select 1 from (
   select id from public.health_medications
   where user_id=uid
     and (case when p_group='finished' then (status='finished' or health_private.treatment_period_ended(id))
               when p_group='active' then (status in ('active','paused') and not health_private.treatment_period_ended(id))
               else true end)
     and (v_prefix='' or name_search>=v_prefix)
     and (v_prefix='' or name_search<v_prefix||chr(1114111))
   order by starts_on desc,id desc
   limit 1 offset v_offset+v_limit) x
 ) into v_has_more;
 for m in
  select id,name,status,dose,presentation_code,dose_quantity,dose_unit_code,
         starts_on,ends_on,timezone,reminders_enabled,reminder_offset_minutes,
         professional_name,indication,finished_at,finish_reason,row_version,schedule_pending
  from public.health_medications
  where user_id=uid
   and (case when p_group='finished' then (status='finished' or health_private.treatment_period_ended(id))
             when p_group='active' then (status in ('active','paused') and not health_private.treatment_period_ended(id))
             else true end)
   and (v_prefix='' or name_search>=v_prefix)
   and (v_prefix='' or name_search<v_prefix||chr(1114111))
  order by starts_on desc,id desc
  limit v_limit offset v_offset
 loop
  select id,user_id,medication_id,revision,mode,timezone,anchor_at,interval_minutes,local_start_date,local_times,duration_kind,duration_days,end_exclusive_at,effective_from,effective_until,dose_text_snapshot,quantity_snapshot,unit_snapshot,created_at,created_by_request_id into r from public.health_medication_schedules
   where user_id=uid and medication_id=m.id
   order by effective_from desc,revision desc limit 1;
  v_planned:=0; v_taken:=0; v_skipped:=0; v_overdue:=0; v_next:=null; v_total:=null; v_slots:='[]'::jsonb;
  if found then
   v_start:=((now() at time zone r.timezone)::date::timestamp) at time zone r.timezone;
   v_end:=(((now() at time zone r.timezone)::date+1)::timestamp) at time zone r.timezone;
   select count(*),
    count(*) filter (where d.status='taken'),
    count(*) filter (where d.status='skipped'),
    count(*) filter (where d.id is null and s.scheduled_at<=now()),
    coalesce(jsonb_agg(jsonb_build_object(
      'scheduled_at',s.scheduled_at,
      'status',coalesce(d.status,case when s.scheduled_at<=now() then 'missed' else 'scheduled' end),
      'record_version',coalesce(d.row_version,0), 'taken_at',d.taken_at,
      'planned_amount',revision.dose_text_snapshot) order by s.scheduled_at),'[]'::jsonb)
   into v_planned,v_taken,v_skipped,v_overdue,v_slots
   from health_private.schedule_slots(uid,m.id,v_start,v_end) s
   join public.health_medication_schedules revision on revision.user_id=uid and revision.id=s.schedule_id
   left join public.health_doses d on d.user_id=uid and d.medication_id=m.id
    and d.scheduled_at=s.scheduled_at;
   select s.scheduled_at into v_next
   from health_private.schedule_slots(uid,m.id,now(),now()+interval '8 days') s
   order by s.scheduled_at limit 1;
   select sum(health_private.revision_total(rv.id)) into v_total
    from public.health_medication_schedules rv
    where rv.user_id=uid and rv.medication_id=m.id;
  end if;
  select count(*) into v_taken_total from public.health_doses
   where user_id=uid and medication_id=m.id and status='taken';
  select taken_at into v_last from public.health_doses
   where user_id=uid and medication_id=m.id and status='taken'
   order by taken_at desc limit 1;
  v_rows:=v_rows||jsonb_build_object(
   'id',m.id,'name',m.name,'status',m.status,'period_ended',health_private.treatment_period_ended(m.id),'dose',m.dose,
   'presentation_code',m.presentation_code,'dose_quantity',m.dose_quantity,
   'dose_unit_code',m.dose_unit_code,'starts_on',m.starts_on,'ends_on',m.ends_on,
   'timezone',m.timezone,'reminders_enabled',m.reminders_enabled,
   'reminder_offset_minutes',m.reminder_offset_minutes,
   'professional_name',m.professional_name,'indication',m.indication,
   'finished_at',m.finished_at,'finish_reason',m.finish_reason,
   'row_version',m.row_version,'schedule_pending',m.schedule_pending,
   'schedule',case when r.id is null then null else jsonb_build_object(
     'mode',r.mode,'timezone',r.timezone,'interval_minutes',r.interval_minutes,
     'local_times',r.local_times,'local_start_date',r.local_start_date,
     'anchor_at',r.anchor_at,'duration_kind',r.duration_kind,
     'duration_days',r.duration_days,'end_exclusive_at',r.end_exclusive_at,
     'effective_from',r.effective_from) end,
   'today',jsonb_build_object('planned',v_planned,'taken',v_taken,
     'skipped',v_skipped,'overdue',v_overdue,'slots',v_slots),
   'last_taken_at',v_last,'next_at',v_next,'total_predicted',v_total,'taken_total',v_taken_total);
 end loop;
 return jsonb_build_object('rows',v_rows,'has_more',v_has_more);
end $body$;

create or replace function public.health_treatment_dashboard(p_timezone text default 'UTC')
returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare uid uuid:=(select auth.uid()); v_start timestamptz; v_end timestamptz;
 v_result jsonb;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='P0001'; end if;
 if not exists(select 1 from pg_timezone_names where name=p_timezone) then
  raise exception 'INVALID_TIMEZONE' using errcode='P0001';
 end if;
 v_start:=((now() at time zone p_timezone)::date::timestamp) at time zone p_timezone;
 v_end:=(((now() at time zone p_timezone)::date+1)::timestamp) at time zone p_timezone;
 with medications as materialized (
  select id,name,dose,status from public.health_medications
  where user_id=uid and status in ('active','paused') and not health_private.treatment_period_ended(id,v_start)
 ), slots as materialized (
  select m.id medication_id,m.name,m.dose,s.scheduled_at,d.id dose_id,d.status,d.row_version
  from medications m
  cross join lateral health_private.schedule_slots(uid,m.id,v_start,v_end) s
  left join public.health_doses d on d.user_id=uid and d.medication_id=m.id
   and d.scheduled_at=s.scheduled_at
 ), next_slot as (
  select m.id medication_id,m.name,m.dose,s.scheduled_at
  from medications m
  cross join lateral health_private.schedule_slots(uid,m.id,now(),now()+interval '8 days') s
  where m.status='active' order by s.scheduled_at,m.id limit 1
 )
 select jsonb_build_object('timezone',p_timezone,'server_now',now(),
  'active_count',(select count(*) from medications where status='active' and not health_private.treatment_period_ended(id)),
  'continuous_count',(select count(distinct s.medication_id) from public.health_medication_schedules s
    join medications m on m.id=s.medication_id where s.user_id=uid and m.status='active'
     and s.effective_until is null and s.duration_kind='continuous'),
  'today',jsonb_build_object('planned',count(*),
   'taken',count(*) filter(where status='taken'),
   'skipped',count(*) filter(where status='skipped'),
   'overdue',count(*) filter(where dose_id is null and scheduled_at<=now())),
  'next',(select jsonb_build_object('medication_id',medication_id,'name',name,
    'dose',dose,'scheduled_at',scheduled_at) from next_slot),
  'doses',coalesce(jsonb_agg(jsonb_build_object('medication_id',medication_id,
    'name',name,'dose',dose,'scheduled_at',scheduled_at,
    'status',coalesce(status,case when scheduled_at<=now() then 'missed' else 'scheduled' end),
    'record_version',coalesce(row_version,0)) order by scheduled_at,medication_id),'[]'::jsonb))
 into v_result from slots;
 return v_result;
end $body$;

create or replace function public.health_treatment_detail(p_medication_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $body$
declare uid uuid:=(select auth.uid()); m public.health_medications%rowtype; r record;
 v_tz text; v_today_start timestamptz; v_today_end timestamptz; v_week_start timestamptz;
 v_week_end timestamptz; v_recent timestamptz; v_total integer; v_taken_total integer;
 v_skipped_total integer; v_due integer; v_taken_due integer; v_overdue integer;
 v_today jsonb; v_next jsonb; v_week jsonb; v_last timestamptz; v_first timestamptz;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='P0001'; end if;
 select id,user_id,name,dose,status,starts_on,ends_on,times,timezone,reminders_enabled,notes,condition_id,appointment_id,created_at,name_search,presentation_code,dose_quantity,dose_unit_code,professional_name,indication,pharmacy,batch,finished_at,finish_reason,paused_at,row_version,reminder_offset_minutes,schedule_pending into m from public.health_medications where id=p_medication_id and user_id=uid;
 if not found then raise exception 'NOT_FOUND_OR_FORBIDDEN' using errcode='P0001'; end if;
 select id,user_id,medication_id,revision,mode,timezone,anchor_at,interval_minutes,local_start_date,local_times,duration_kind,duration_days,end_exclusive_at,effective_from,effective_until,dose_text_snapshot,quantity_snapshot,unit_snapshot,created_at,created_by_request_id into r from public.health_medication_schedules
  where user_id=uid and medication_id=p_medication_id
  order by effective_from desc,revision desc limit 1;
 select count(*) filter (where status='taken'),count(*) filter (where status='taken'),count(*) filter (where status='skipped')
 into v_taken_total,v_taken_due,v_skipped_total
 from public.health_doses where user_id=uid and medication_id=p_medication_id;
 if not found or r.id is null then
  return jsonb_build_object('medication',jsonb_build_object(
   'id',m.id,'name',m.name,'status',m.status,'period_ended',health_private.treatment_period_ended(m.id),'dose',m.dose,
   'presentation_code',m.presentation_code,'dose_quantity',m.dose_quantity,
   'dose_unit_code',m.dose_unit_code,'starts_on',m.starts_on,'ends_on',m.ends_on,
   'timezone',m.timezone,'reminders_enabled',m.reminders_enabled,
   'reminder_offset_minutes',m.reminder_offset_minutes,'notes',m.notes,
   'professional_name',m.professional_name,'indication',m.indication,
   'pharmacy',m.pharmacy,'batch',m.batch,'finished_at',m.finished_at,
   'finish_reason',m.finish_reason,'row_version',m.row_version,
   'schedule_pending',m.schedule_pending,'condition_id',m.condition_id,
   'appointment_id',m.appointment_id),
   'schedule',null,'pending',true,'stats',null,'today',null,'next','[]'::jsonb,'week',null);
 end if;
 v_tz:=r.timezone;
 v_today_start:=((now() at time zone v_tz)::date::timestamp) at time zone v_tz;
 v_today_end:=(((now() at time zone v_tz)::date+1)::timestamp) at time zone v_tz;
 v_week_start:=(((date_trunc('week',now() at time zone v_tz))::date)::timestamp) at time zone v_tz;
 v_week_end:=((((date_trunc('week',now() at time zone v_tz))::date+7)::timestamp) at time zone v_tz);
 v_recent:=greatest(r.effective_from,now()-interval '42 days');
 select coalesce(sum(health_private.revision_total(s.id)),0) into v_total
  from public.health_medication_schedules s
  where s.user_id=uid and s.medication_id=p_medication_id;
 if r.duration_kind='continuous' then v_total:=null; end if;
 select count(*),count(*) filter (where d.status='taken'),
  count(*) filter (where d.id is null and s.scheduled_at<=now())
 into v_due,v_taken_due,v_overdue
 from health_private.schedule_slots(uid,p_medication_id,v_recent,now()) s
 left join public.health_doses d on d.user_id=uid and d.medication_id=p_medication_id
  and d.scheduled_at=s.scheduled_at;
 v_today:=coalesce((
  select jsonb_agg(jsonb_build_object('scheduled_at',s.scheduled_at,
   'status',case when d.id is null then
     case when s.scheduled_at<=now() then 'missed' else 'scheduled' end
     else d.status end,'record_version',coalesce(d.row_version,0),
   'taken_at',d.taken_at,'reason',d.reason,'amount',d.amount,'planned_amount',revision.dose_text_snapshot)
   order by s.scheduled_at)
  from health_private.schedule_slots(uid,p_medication_id,v_today_start,v_today_end) s
  join public.health_medication_schedules revision on revision.user_id=uid and revision.id=s.schedule_id
  left join public.health_doses d on d.user_id=uid and d.medication_id=p_medication_id
   and d.scheduled_at=s.scheduled_at),'[]'::jsonb);
 v_next:=coalesce((
  select jsonb_agg(jsonb_build_object('scheduled_at',s.scheduled_at)
   order by s.scheduled_at)
  from (select s.scheduled_at from health_private.schedule_slots(uid,p_medication_id,now(),now()+interval '8 days') s
        order by s.scheduled_at limit 12) s),'[]'::jsonb);
 select jsonb_build_object('planned',count(*),
   'taken',count(*) filter (where d.status='taken'),
   'skipped',count(*) filter (where d.status='skipped'),
   'overdue',count(*) filter (where d.id is null and s.scheduled_at<=now()))
 into v_week
 from health_private.schedule_slots(uid,p_medication_id,v_week_start,v_week_end) s
 left join public.health_doses d on d.user_id=uid and d.medication_id=p_medication_id
  and d.scheduled_at=s.scheduled_at;
 v_last:=health_private.last_slot(r.id);
 v_first:=r.effective_from;
 return jsonb_build_object(
  'medication',jsonb_build_object(
   'id',m.id,'name',m.name,'status',m.status,'period_ended',health_private.treatment_period_ended(m.id),'dose',m.dose,
   'presentation_code',m.presentation_code,'dose_quantity',m.dose_quantity,
   'dose_unit_code',m.dose_unit_code,'starts_on',m.starts_on,'ends_on',m.ends_on,
   'timezone',m.timezone,'reminders_enabled',m.reminders_enabled,
   'reminder_offset_minutes',m.reminder_offset_minutes,'notes',m.notes,
   'professional_name',m.professional_name,'indication',m.indication,
   'pharmacy',m.pharmacy,'batch',m.batch,'finished_at',m.finished_at,
   'finish_reason',m.finish_reason,'row_version',m.row_version,
   'schedule_pending',m.schedule_pending,'condition_id',m.condition_id,
   'appointment_id',m.appointment_id),
  'schedule',jsonb_build_object('id',r.id,'revision',r.revision,'mode',r.mode,
   'timezone',r.timezone,'anchor_at',r.anchor_at,'interval_minutes',r.interval_minutes,
   'local_start_date',r.local_start_date,'local_times',r.local_times,
   'duration_kind',r.duration_kind,'duration_days',r.duration_days,
   'end_exclusive_at',r.end_exclusive_at,'effective_from',r.effective_from,
   'first_slot',v_first,'last_slot',v_last),
  'pending',false,
  'stats',jsonb_build_object('total_predicted',v_total,'taken_total',v_taken_total,
   'skipped_total',v_skipped_total,'due_recent',v_due,'taken_due',v_taken_due,
   'overdue',v_overdue,'window_start',v_recent),
  'today',v_today,'next',v_next,'week',v_week);
end $body$;

create or replace function public.my_day_summary(p_timezone text default 'UTC',p_modules text[] default array['health','minhasfinancas','trips'])
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 uid uuid:=(select auth.uid()); today date; first_at timestamptz; last_at timestamptz;
 result jsonb:='{}'::jsonb; payload jsonb; overflow boolean; meds_more boolean:=false;
begin
 if uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
 if p_timezone is null or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_timezone) then
  raise exception 'INVALID_TIMEZONE' using errcode='22023';
 end if;
 today:=(now() at time zone p_timezone)::date;
 first_at:=today::timestamp at time zone p_timezone;
 last_at:=(today+8)::timestamp at time zone p_timezone;
 if 'health'=any(p_modules) then
 select exists(select 1 from public.health_medications where user_id=uid and status in ('active','paused') and not health_private.treatment_period_ended(id,first_at) order by starts_on desc,id desc offset 20 limit 1) into meds_more;
 end if;
 if 'health'=any(p_modules) then
  with preview as materialized (
 select m.id::text||':'||s.scheduled_at::text as id,m.id medication_id,m.name title,s.scheduled_at,m.timezone,
 revision.dose_text_snapshot dose,coalesce(d.status,case when s.scheduled_at<=now() then 'missed' else 'scheduled' end) status,
 coalesce(d.row_version,0) record_version,d.taken_at
 from (select id,name,timezone from public.health_medications where user_id=uid and status in ('active','paused') and not health_private.treatment_period_ended(id,first_at)
  order by starts_on desc,id desc limit 20) m
 cross join lateral (select scheduled_at,schedule_id from health_private.schedule_slots(uid,m.id,first_at,(today+1)::timestamp at time zone p_timezone)
  order by scheduled_at limit 21) s
 join public.health_medication_schedules revision on revision.user_id=uid and revision.id=s.schedule_id
 left join public.health_doses d on d.user_id=uid and d.medication_id=m.id and d.scheduled_at=s.scheduled_at
 order by s.scheduled_at,m.id limit 21
)
  select coalesce((select jsonb_agg(to_jsonb(r)) from (select id,medication_id,title,scheduled_at,timezone,dose,status,record_version,taken_at from preview order by scheduled_at,medication_id limit 20) r),'[]'::jsonb),
   exists(select 1 from preview offset 20) into payload,overflow;
  result:=result||jsonb_build_object('doses',jsonb_build_object('rows',payload,'has_more',overflow));
 end if;
 if meds_more then result:=jsonb_set(result,'{doses,has_more}','true'::jsonb); end if;
 if 'health'=any(p_modules) then
  with preview as materialized (select id,name title,starts_at scheduled_at,professional,address,status from public.health_appointments where user_id=uid and status='scheduled' and starts_at>=first_at and starts_at<last_at order by starts_at,id limit 21)
  select coalesce((select jsonb_agg(to_jsonb(r)) from (select id,title,scheduled_at,professional,address,status from preview order by scheduled_at,id limit 20) r),'[]'::jsonb),
   exists(select 1 from preview offset 20) into payload,overflow;
  result:=result||jsonb_build_object('appointments',jsonb_build_object('rows',payload,'has_more',overflow));
 end if;
 if 'health'=any(p_modules) then
  with preview as materialized (select id,name title,performed_at scheduled_at,laboratory from public.health_exams where user_id=uid and status='scheduled' and performed_at>=first_at and performed_at<last_at order by performed_at,id limit 21)
  select coalesce((select jsonb_agg(to_jsonb(r)) from (select id,title,scheduled_at,laboratory from preview order by scheduled_at,id limit 20) r),'[]'::jsonb),
   exists(select 1 from preview offset 20) into payload,overflow;
  result:=result||jsonb_build_object('exams',jsonb_build_object('rows',payload,'has_more',overflow));
 end if;
 if 'minhasfinancas'=any(p_modules) then
  with preview as materialized (select t.id,t.description title,coalesce(t.due_date,t.payment_date)::text as day,t.amount,a.currency,t.account_id
 from public.mf_transactions t join public.mf_accounts a on a.id=t.account_id and a.user_id=uid
 where t.user_id=uid and t.status='PENDENTE' and t.type='DESPESA' and t.invoice_close is null
 and a.account_type<>'CARTAO' and coalesce(t.due_date,t.payment_date)>=today-7 and coalesce(t.due_date,t.payment_date)<=today+7
 order by coalesce(t.due_date,t.payment_date),t.id limit 21)
  select coalesce((select jsonb_agg(to_jsonb(r)) from (select id,title,day,amount,currency,account_id from preview order by day,id limit 20) r),'[]'::jsonb),
   exists(select 1 from preview offset 20) into payload,overflow;
  result:=result||jsonb_build_object('payments',jsonb_build_object('rows',payload,'has_more',overflow));
 end if;
 if 'minhasfinancas'=any(p_modules) then
  with preview as materialized (select i.id,a.name title,i.due_date::text as day,greatest(i.total-i.paid_total,0) amount,a.currency,i.card_id account_id
 from public.mf_invoices i join public.mf_accounts a on a.id=i.card_id and a.user_id=uid
 where i.user_id=uid and i.status in ('OPEN','OVERDUE','SCHEDULED') and i.total>i.paid_total
 and i.due_date>=today-7 and i.due_date<=today+7 order by i.due_date,i.id limit 21)
  select coalesce((select jsonb_agg(to_jsonb(r)) from (select id,title,day,amount,currency,account_id from preview order by day,id limit 20) r),'[]'::jsonb),
   exists(select 1 from preview offset 20) into payload,overflow;
  result:=result||jsonb_build_object('invoices',jsonb_build_object('rows',payload,'has_more',overflow));
 end if;
 if 'trips'=any(p_modules) then
  with preview as materialized (select i.id,i.activity title,i.day,i.time,i.location,i.trip_id,t.title trip_title
 from public.trip_itinerary i join public.trips t on t.id=i.trip_id and t.user_id=uid
 where i.user_id=uid and i.completed is not true and i.day>=today::text and i.day<=(today+7)::text
 order by i.day,i.time nulls last,i.id limit 21)
  select coalesce((select jsonb_agg(to_jsonb(r)) from (select id,title,day,time,location,trip_id,trip_title from preview order by day,time,id limit 20) r),'[]'::jsonb),
   exists(select 1 from preview offset 20) into payload,overflow;
  result:=result||jsonb_build_object('itinerary',jsonb_build_object('rows',payload,'has_more',overflow));
 end if;
 if 'trips'=any(p_modules) then
  with preview as materialized (select id,title,start_date::text as day from public.trips where user_id=uid and start_date>=today and start_date<=today+7 order by start_date,id limit 21)
  select coalesce((select jsonb_agg(to_jsonb(r)) from (select id,title,day from preview order by day,id limit 20) r),'[]'::jsonb),
   exists(select 1 from preview offset 20) into payload,overflow;
  result:=result||jsonb_build_object('trips',jsonb_build_object('rows',payload,'has_more',overflow));
 end if;
 return jsonb_build_object('day',today,'generated_at',now(),'sections',result);
end $$;

commit;
