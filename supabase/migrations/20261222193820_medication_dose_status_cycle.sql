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
 v_id uuid; v_version bigint; v_taken timestamptz:=p_taken_at;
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
 v_sid:=health_private.slot_schedule(uid,p_medication_id,p_scheduled_at);
 if v_sid is null then
  raise exception 'OCCURRENCE_NOT_SCHEDULED' using errcode='P0001';
 end if;
 insert into public.health_medication_occurrences(user_id,medication_id,schedule_id,scheduled_at)
 values(uid,p_medication_id,v_sid,p_scheduled_at)
 on conflict (user_id,medication_id,scheduled_at) do nothing;
 select id into v_occ from public.health_medication_occurrences
  where user_id=uid and medication_id=p_medication_id and scheduled_at=p_scheduled_at;
 perform set_config('health.request_id',coalesce(p_request_id::text,''),true);
 select id,row_version into v_dose.id,v_dose.row_version from public.health_doses
  where user_id=uid and medication_id=p_medication_id and scheduled_at=p_scheduled_at
  for update;
 if found then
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

revoke all on function public.health_dose_record(uuid,timestamptz,text,timestamptz,text,text,bigint,uuid), public.health_dose_undo(uuid,timestamptz,bigint,uuid) from public,anon,authenticated;
grant execute on function public.health_dose_record(uuid,timestamptz,text,timestamptz,text,text,bigint,uuid), public.health_dose_undo(uuid,timestamptz,bigint,uuid) to authenticated;

commit;
