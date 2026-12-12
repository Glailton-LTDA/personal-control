-- Disposable PostgreSQL only, after the period lifecycle migration.
begin;
insert into auth.users(id) values('66666666-6666-4666-8666-666666666661'),('66666666-6666-4666-8666-666666666662');
set local role authenticated;
set local request.jwt.claim.sub='66666666-6666-4666-8666-666666666661';
do $test$
declare med uuid; item jsonb; slot record;
begin
 med:=(public.health_treatment_save(jsonb_build_object('name','Period SQL fixture','dose','1 tablet',
   'mode','interval','timezone','UTC','anchor_date',(current_date-92)::text,
   'anchor_time','06:00','interval_minutes',1440,'duration_kind','finite','duration_days',90,
   'reminders_enabled',false),gen_random_uuid())->>'id')::uuid;
 for slot in select scheduled_at from health_private.schedule_slots(auth.uid(),med,
   (current_date-93)::timestamptz,now()) order by scheduled_at limit 83 loop
   perform public.health_dose_record(med,slot.scheduled_at,'taken',slot.scheduled_at,'1 tablet','',0,gen_random_uuid());
 end loop;
 item:=public.health_treatment_list('finished','Period SQL fixture',20,0)->'rows'->0;
 if item->>'id'<>med::text or item->>'period_ended'<>'true' or (item->>'taken_total')::int<>83 or (item->>'total_predicted')::int<>90 then
   raise exception 'Expired period must preserve 83 of 90 dose records';
 end if;
 if jsonb_array_length(public.health_treatment_list('active','Period SQL fixture',20,0)->'rows')<>0 then
   raise exception 'Expired period still active';
 end if;
 if (select status from public.health_medications where id=med)<>'active' then
   raise exception 'Read classification mutated stored lifecycle';
 end if;
 item:=public.health_treatment_detail(med);
 if item->'medication'->>'period_ended'<>'true' then raise exception 'Detail lifecycle differs'; end if;
 perform set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666662',true);
 if health_private.treatment_period_ended(med) then raise exception 'Cross-owner period leaked'; end if;
 if jsonb_array_length(public.health_treatment_list('all','Period SQL fixture',20,0)->'rows')<>0 then raise exception 'Cross-owner list leaked'; end if;
end $test$;
rollback;
