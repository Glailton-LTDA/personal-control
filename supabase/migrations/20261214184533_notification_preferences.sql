begin;

create schema if not exists pc_security;
create function pc_security.notification_offsets_valid(p_values integer[])
returns boolean language sql immutable security invoker set search_path='' as $function$
 select coalesce(array_ndims(p_values)=1 and cardinality(p_values) between 1 and 4
   and array_position(p_values,null) is null and 0<=all(p_values) and 10080>=all(p_values)
   and (select count(distinct value)=cardinality(p_values) from unnest(p_values) value), false);
$function$;
revoke all on function pc_security.notification_offsets_valid(integer[]) from public,anon;
grant usage on schema pc_security to authenticated,service_role;
grant execute on function pc_security.notification_offsets_valid(integer[]) to authenticated,service_role;

-- Existing owner policies and guards remain authoritative. Defaults retain all
-- current subscriptions and delivery windows; existing medical schedules stay intact.
alter table public.notification_settings
 add column push_medications_enabled boolean not null default true,
 add column push_appointments_enabled boolean not null default true,
 add column push_exams_enabled boolean not null default true,
 add column push_finance_transactions_enabled boolean not null default true,
 add column push_finance_invoices_enabled boolean not null default true,
 add column default_medication_reminder_minutes integer not null default 0 check(default_medication_reminder_minutes between 0 and 1440),
 add column default_appointment_reminders integer[] not null default '{1440,120}' check(pc_security.notification_offsets_valid(default_appointment_reminders)),
 add column default_exam_reminders integer[] not null default '{1440,120}' check(pc_security.notification_offsets_valid(default_exam_reminders)),
 add column finance_reminder_days integer not null default 3 check(finance_reminder_days between 0 and 30);

-- Preserve suppressed reminders in the central list without calling them sent
-- and without re-claiming them every minute while their category is disabled.
alter table public.health_reminders add column suppressed_at timestamptz;
create or replace function health_private.reset_delivery() returns trigger
language plpgsql security invoker set search_path='' as $function$
begin
 if new.remind_at is distinct from old.remind_at then
  new.delivered_at:=null; new.claimed_until:=null; new.suppressed_at:=null;
 end if;
 return new;
end;
$function$;
revoke all on function health_private.reset_delivery() from public,anon,authenticated;

-- One bounded lookup replaces the previous subscription-consent lookup.
-- Invoker privileges; only the cron's service role may call it. No browser RPC.
create function public.push_delivery_allowed(p_subscription_id uuid,p_user_id uuid,p_endpoint text,p_category text)
returns boolean language sql stable security invoker set search_path='' as $function$
 select exists(
  select 1 from public.push_subscriptions s
  left join public.notification_settings n on n.user_id=s.user_id
  where s.id=p_subscription_id and s.user_id=p_user_id and s.endpoint=p_endpoint and s.enabled
    and case p_category
     when 'medications' then coalesce(n.push_medications_enabled,true)
     when 'appointments' then coalesce(n.push_appointments_enabled,true)
     when 'exams' then coalesce(n.push_exams_enabled,true)
     when 'finance_transactions' then coalesce(n.push_finance_transactions_enabled,true)
     when 'finance_invoices' then coalesce(n.push_finance_invoices_enabled,true)
     else false end
 );
$function$;
revoke all on function public.push_delivery_allowed(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.push_delivery_allowed(uuid,uuid,text,text) to service_role;

commit;
