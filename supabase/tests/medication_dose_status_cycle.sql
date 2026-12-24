-- Run against disposable fixtures only. Data and commands always roll back.
begin;
insert into auth.users(id) values
 ('68888888-8888-4888-8888-888888888881'),
 ('68888888-8888-4888-8888-888888888882');
create temporary table cycle_context(med uuid,slot timestamptz,end_at timestamptz);
grant select,insert on cycle_context to authenticated;

-- Replacement retains owner, fixed search_path and authenticated-only execution.
do $$ declare f regprocedure; begin
 foreach f in array array[
  'public.health_dose_record(uuid,timestamptz,text,timestamptz,text,text,bigint,uuid)'::regprocedure,
  'public.health_dose_undo(uuid,timestamptz,bigint,uuid)'::regprocedure
 ] loop
  if has_function_privilege('anon',f,'EXECUTE') or not has_function_privilege('authenticated',f,'EXECUTE') then
   raise exception 'dose command ACL changed';
  end if;
  if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner
    where p.oid=f and r.rolname='health_scheduler' and p.prosecdef and p.proconfig=array['search_path=""']) then
   raise exception 'dose command owner/search_path changed';
  end if;
 end loop;
end $$;
do $$ declare f regprocedure; begin
 foreach f in array array[
  'public.health_treatment_calendar(uuid,date,date)'::regprocedure,
  'public.health_treatment_history(uuid,text,timestamptz,uuid,integer)'::regprocedure
 ] loop
  if has_function_privilege('anon',f,'EXECUTE') or not has_function_privilege('authenticated',f,'EXECUTE') then
   raise exception 'dose read ACL changed'; end if;
  if not exists(select 1 from pg_proc p where p.oid=f and not p.prosecdef
    and p.provolatile='s' and p.proconfig=array['search_path=""']) then
   raise exception 'dose reads must preserve invoker RLS and fixed search_path'; end if;
 end loop;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','68888888-8888-4888-8888-888888888881',true);
do $$ declare med uuid; slot timestamptz; cutoff timestamptz; result jsonb; replay jsonb; command uuid:=gen_random_uuid(); version bigint;
begin
 med:=(public.health_treatment_save(jsonb_build_object(
  'name','Synthetic cycle','dose','1 tablet','mode','interval','timezone','UTC',
  'anchor_date',current_date::text,'anchor_time','00:00','interval_minutes',360,
  'duration_kind','finite','duration_days',7,'reminders_enabled',true,
  'reminder_offset_minutes',0),gen_random_uuid())->>'id')::uuid;
 select s.scheduled_at into slot from health_private.schedule_slots(auth.uid(),med,now()+interval '1 minute',now()+interval '1 day') s order by s.scheduled_at limit 1;
 select end_exclusive_at into cutoff from public.health_medication_schedules where medication_id=med;
 insert into cycle_context values(med,slot,cutoff);
 if slot is null or slot<=now() then raise exception 'future synthetic occurrence required'; end if;
 result:=public.health_dose_record(med,slot,'taken',now(),'1 tablet','',0,command);
 replay:=public.health_dose_record(med,slot,'taken',now(),'1 tablet','',0,command);
 if replay<>result then raise exception 'record replay not idempotent'; end if;
 if not exists(select 1 from public.health_doses where medication_id=med and scheduled_at=slot and status='taken' and taken_at<=now()) then raise exception 'early dose not recorded'; end if;
 if not exists(select 1 from public.health_reminders where medication_id=med and scheduled_at=slot and dismissed_at is not null) then raise exception 'recorded dose reminder not dismissed'; end if;
 begin
  perform public.health_dose_record(med,slot,'skipped',null,'1 tablet','',0,gen_random_uuid());
  raise exception 'stale cycle accepted';
 exception when others then if sqlerrm<>'VERSION_CONFLICT' then raise; end if; end;
 result:=public.health_dose_record(med,slot,'skipped',null,'1 tablet','',(result->>'row_version')::bigint,gen_random_uuid());
 if not exists(select 1 from public.health_doses where medication_id=med and status='skipped' and taken_at is null) then raise exception 'taken to skipped failed'; end if;
 version:=(result->>'row_version')::bigint;
 command:=gen_random_uuid();
 result:=public.health_dose_undo(med,slot,version,command);
 if public.health_dose_undo(med,slot,version,command)<>result then raise exception 'undo replay not idempotent'; end if;
 if exists(select 1 from public.health_doses where medication_id=med) then raise exception 'reset retained current record'; end if;
 if (select count(*) from public.health_dose_events where medication_id=med)<>3 then raise exception 'three-step audit not retained'; end if;
 if not exists(select 1 from public.health_reminders where medication_id=med and scheduled_at=slot and dismissed_at is null and delivered_at is null) then raise exception 'future reminder not restored'; end if;
 begin
  perform public.health_dose_record(med,slot,'taken',now()+interval '1 hour','1 tablet','',0,gen_random_uuid());
  raise exception 'future actual time accepted';
 exception when others then if sqlerrm<>'FUTURE_TAKEN_AT' then raise; end if; end;
 begin
  perform public.health_dose_record(med,slot+interval '1 minute','taken',now(),'1 tablet','',0,gen_random_uuid());
  raise exception 'off-schedule occurrence accepted';
 exception when others then if sqlerrm<>'OCCURRENCE_NOT_SCHEDULED' then raise; end if; end;
 begin
  perform public.health_dose_record(med,cutoff,'taken',now(),'1 tablet','',0,gen_random_uuid());
  raise exception 'exclusive end accepted';
 exception when others then if sqlerrm<>'OCCURRENCE_NOT_SCHEDULED' then raise; end if; end;
end $$;

-- Delivered reminders remain delivered/dismissed after a new cycle.
reset role;
update public.health_reminders set delivered_at=now(),dismissed_at=now()
 where medication_id=(select med from cycle_context) and scheduled_at=(select slot from cycle_context);
set local role authenticated;
do $$ declare c record; version bigint; begin
 select med,slot into c from cycle_context;
 version:=(public.health_dose_record(c.med,c.slot,'taken',now(),'1 tablet','',0,gen_random_uuid())->>'row_version')::bigint;
 perform public.health_dose_undo(c.med,c.slot,version,gen_random_uuid());
 if not exists(select 1 from public.health_reminders where medication_id=c.med and scheduled_at=c.slot and delivered_at is not null and dismissed_at is not null) then raise exception 'delivered reminder rearmed'; end if;
end $$;

-- Disabled reminders and already-past reminder times must not be rearmed.
reset role;
update public.health_reminders set delivered_at=null,dismissed_at=null
 where medication_id=(select med from cycle_context) and scheduled_at=(select slot from cycle_context);
-- The fixture changes only delivery settings, like the treatment RPC. Avoid
-- the legacy direct-update bridge replacing the interval agenda with daily times.
select set_config('health.schedule_api','1',true);
update public.health_medications set reminders_enabled=false where id=(select med from cycle_context);
select set_config('health.schedule_api','',true);
set local role authenticated;
do $$ declare c record; version bigint; begin
 select med,slot into c from cycle_context;
 version:=(public.health_dose_record(c.med,c.slot,'taken',now(),'1 tablet','',0,gen_random_uuid())->>'row_version')::bigint;
 perform public.health_dose_undo(c.med,c.slot,version,gen_random_uuid());
 if exists(select 1 from public.health_reminders where medication_id=c.med and scheduled_at=c.slot and dismissed_at is null) then raise exception 'disabled reminder rearmed'; end if;
end $$;
reset role;
select set_config('health.schedule_api','1',true);
update public.health_medications set reminders_enabled=true where id=(select med from cycle_context);
select set_config('health.schedule_api','',true);
update public.health_reminders set remind_at=now()-interval '1 minute',dismissed_at=null
 where medication_id=(select med from cycle_context) and scheduled_at=(select slot from cycle_context);
set local role authenticated;
do $$ declare c record; version bigint; begin
 select med,slot into c from cycle_context;
 version:=(public.health_dose_record(c.med,c.slot,'taken',now(),'1 tablet','',0,gen_random_uuid())->>'row_version')::bigint;
 perform public.health_dose_undo(c.med,c.slot,version,gen_random_uuid());
 if exists(select 1 from public.health_reminders where medication_id=c.med and scheduled_at=c.slot and dismissed_at is null) then raise exception 'elapsed reminder rearmed'; end if;
end $$;

-- Early records remain visible/correctable when the original plan stops.
-- Both paths run through the public commands with owner credentials and RLS.
do $$ declare action text; m_id uuid; slot_at timestamptz; result jsonb; calendar jsonb;
 history jsonb; filter_name text; n integer; version bigint;
begin
 foreach action in array array['pause','finish'] loop
  m_id:=(public.health_treatment_save(jsonb_build_object(
   'name','Synthetic lifecycle','dose','1 tablet','mode','interval','timezone','UTC',
   'anchor_date',current_date::text,'anchor_time','00:00','interval_minutes',360,
   'duration_kind','finite','duration_days',7,'reminders_enabled',true,
   'reminder_offset_minutes',0),gen_random_uuid())->>'id')::uuid;
  select s.scheduled_at into slot_at from health_private.schedule_slots(auth.uid(),m_id,
   now()+interval '1 minute',now()+interval '1 day') s order by s.scheduled_at limit 1;
  result:=public.health_dose_record(m_id,slot_at,'taken',now(),'1 tablet','early',0,gen_random_uuid());
  -- An ordinary projected slot and its journal must not appear twice.
  calendar:=public.health_treatment_calendar(m_id,slot_at::date,slot_at::date);
  select count(*) into n from jsonb_array_elements(calendar->'days') day,
   jsonb_array_elements(day->'slots') entry where (entry->>'scheduled_at')::timestamptz=slot_at;
  if n<>1 then raise exception 'projected journal duplicated'; end if;
  begin
   perform public.health_treatment_calendar(m_id,current_date,current_date+42);
   raise exception 'oversized calendar accepted';
  exception when others then if sqlerrm<>'WINDOW_TOO_LARGE' then raise; end if; end;
  perform public.health_treatment_state(m_id,action,null,null,'',gen_random_uuid());
  if exists(select 1 from health_private.schedule_slots(auth.uid(),m_id,slot_at,slot_at+interval '1 second')) then
   raise exception 'stopped plan retained future slot'; end if;
  calendar:=public.health_treatment_calendar(m_id,slot_at::date,slot_at::date);
  select count(*) into n from jsonb_array_elements(calendar->'days') day,
   jsonb_array_elements(day->'slots') entry
   where (entry->>'scheduled_at')::timestamptz=slot_at and entry->>'status'='taken'
    and entry->>'reason'='early' and entry->>'planned_amount'='1 tablet';
  if n<>1 then raise exception 'stopped early record missing from calendar'; end if;
  foreach filter_name in array array['all','recorded','taken'] loop
   history:=public.health_treatment_history(m_id,filter_name);
   if not exists(select 1 from jsonb_array_elements(history->'rows') entry
     where (entry->>'scheduled_at')::timestamptz=slot_at and entry->>'status'='taken') then
    raise exception 'early journal missing from history filter %',filter_name;
   end if;
  end loop;
  version:=(result->>'row_version')::bigint;
  begin
   perform public.health_dose_record(m_id,slot_at,'skipped',null,'1 tablet','',version+1,gen_random_uuid());
   raise exception 'stopped early journal accepted stale version';
  exception when others then if sqlerrm<>'VERSION_CONFLICT' then raise; end if; end;
  result:=public.health_dose_record(m_id,slot_at,'skipped',null,'1 tablet','corrected',version,gen_random_uuid());
  calendar:=public.health_treatment_calendar(m_id,slot_at::date,slot_at::date);
  if not exists(select 1 from jsonb_array_elements(calendar->'days') day,
    jsonb_array_elements(day->'slots') entry where entry->>'status'='skipped'
    and entry->>'reason'='corrected') then raise exception 'stopped correction missing'; end if;
  history:=public.health_treatment_history(m_id,'skipped');
  if not exists(select 1 from jsonb_array_elements(history->'rows') entry
    where (entry->>'scheduled_at')::timestamptz=slot_at and entry->>'status'='skipped') then
   raise exception 'stopped skipped journal missing from history'; end if;
  perform public.health_dose_undo(m_id,slot_at,(result->>'row_version')::bigint,gen_random_uuid());
  if exists(select 1 from public.health_doses where medication_id=m_id) then
   raise exception 'stopped early journal not cleared'; end if;
  if not exists(select 1 from public.health_medication_occurrences
    where medication_id=m_id and scheduled_at=slot_at and canceled_at is not null
     and cancellation_reason=case action when 'pause' then 'paused' else 'finished' end) then
   raise exception 'cleared stopped occurrence not canceled'; end if;
  if exists(select 1 from public.health_reminders where medication_id=m_id
    and scheduled_at=slot_at and dismissed_at is null) then
   raise exception 'stopped early reminder rearmed'; end if;
  calendar:=public.health_treatment_calendar(m_id,slot_at::date,slot_at::date);
  if exists(select 1 from jsonb_array_elements(calendar->'days') day,
    jsonb_array_elements(day->'slots') entry where (entry->>'scheduled_at')::timestamptz=slot_at) then
   raise exception 'cleared stopped occurrence resurrected in calendar'; end if;
  begin
   perform public.health_dose_record(m_id,slot_at,'taken',now(),'1 tablet','',0,gen_random_uuid());
   raise exception 'new record outside stopped plan accepted';
  exception when others then if sqlerrm<>'OCCURRENCE_NOT_SCHEDULED' then raise; end if; end;
 end loop;
end $$;

-- All commands still require the authenticated owner.
select set_config('request.jwt.claim.sub','68888888-8888-4888-8888-888888888882',true);
do $$ declare c record; begin
 select med,slot into c from cycle_context;
 begin
  perform public.health_dose_record(c.med,c.slot,'taken',now(),'1 tablet','',0,gen_random_uuid());
  raise exception 'cross-owner early record accepted';
 exception when others then if sqlerrm<>'NOT_FOUND_OR_FORBIDDEN' then raise; end if; end;
 begin
  perform public.health_dose_undo(c.med,c.slot,0,gen_random_uuid());
  raise exception 'cross-owner reset accepted';
 exception when others then if sqlerrm<>'NOT_FOUND_OR_FORBIDDEN' then raise; end if; end;
 begin
  perform public.health_treatment_calendar(c.med,current_date,current_date);
  raise exception 'cross-owner calendar accepted';
 exception when others then if sqlerrm<>'NOT_FOUND_OR_FORBIDDEN' then raise; end if; end;
 begin
  perform public.health_treatment_history(c.med,'all');
  raise exception 'cross-owner history accepted';
 exception when others then if sqlerrm<>'NOT_FOUND_OR_FORBIDDEN' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 begin
  perform public.health_dose_record(gen_random_uuid(),now(),'skipped',null,'','',0,gen_random_uuid());
  raise exception 'unauthenticated record accepted';
 exception when others then if sqlerrm<>'AUTH_REQUIRED' then raise; end if; end;
 begin
  perform public.health_treatment_calendar(gen_random_uuid(),current_date,current_date);
  raise exception 'unauthenticated calendar accepted';
 exception when others then if sqlerrm<>'AUTH_REQUIRED' then raise; end if; end;
 begin
  perform public.health_treatment_history(gen_random_uuid(),'all');
  raise exception 'unauthenticated history accepted';
 exception when others then if sqlerrm<>'AUTH_REQUIRED' then raise; end if; end;
end $$;
reset role;
set local role anon;
do $$ begin
 begin
  perform public.health_dose_record(gen_random_uuid(),now(),'skipped',null,'','',0,gen_random_uuid());
  raise exception 'anonymous record accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
