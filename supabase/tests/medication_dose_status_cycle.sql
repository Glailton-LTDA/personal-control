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
update public.health_medications set reminders_enabled=false where id=(select med from cycle_context);
set local role authenticated;
do $$ declare c record; version bigint; begin
 select med,slot into c from cycle_context;
 version:=(public.health_dose_record(c.med,c.slot,'taken',now(),'1 tablet','',0,gen_random_uuid())->>'row_version')::bigint;
 perform public.health_dose_undo(c.med,c.slot,version,gen_random_uuid());
 if exists(select 1 from public.health_reminders where medication_id=c.med and scheduled_at=c.slot and dismissed_at is null) then raise exception 'disabled reminder rearmed'; end if;
end $$;
reset role;
update public.health_medications set reminders_enabled=true where id=(select med from cycle_context);
update public.health_reminders set remind_at=now()-interval '1 minute',dismissed_at=null
 where medication_id=(select med from cycle_context) and scheduled_at=(select slot from cycle_context);
set local role authenticated;
do $$ declare c record; version bigint; begin
 select med,slot into c from cycle_context;
 version:=(public.health_dose_record(c.med,c.slot,'taken',now(),'1 tablet','',0,gen_random_uuid())->>'row_version')::bigint;
 perform public.health_dose_undo(c.med,c.slot,version,gen_random_uuid());
 if exists(select 1 from public.health_reminders where medication_id=c.med and scheduled_at=c.slot and dismissed_at is null) then raise exception 'elapsed reminder rearmed'; end if;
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
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 begin
  perform public.health_dose_record(gen_random_uuid(),now(),'skipped',null,'','',0,gen_random_uuid());
  raise exception 'unauthenticated record accepted';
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
