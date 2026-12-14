// @vitest-environment node
import {beforeAll,afterAll,beforeEach,afterEach,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002',S='20000000-0000-4000-8000-000000000001';
let pg;
beforeAll(async()=>{
 pg=new PGlite();
 await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema health_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema public,auth to authenticated,service_role,anon;
 create table public.notification_settings(user_id uuid primary key,show_medication_details boolean default false,recipient_email text);
 create table public.push_subscriptions(id uuid primary key,user_id uuid,endpoint text,enabled boolean);
 create table public.health_reminders(id uuid primary key,user_id uuid,remind_at timestamptz,delivered_at timestamptz,claimed_until timestamptz);
 create function health_private.reset_delivery() returns trigger language plpgsql as $$begin return new;end;$$;
 create trigger snoozed before update of remind_at on health_reminders for each row execute function health_private.reset_delivery();
 alter table notification_settings enable row level security;alter table push_subscriptions enable row level security;
 create policy own on notification_settings to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
 create policy own on push_subscriptions to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
 grant select,insert,update,delete on notification_settings,push_subscriptions to authenticated,service_role;
 insert into notification_settings(user_id,recipient_email) values('${A}','synthetic@example.test');
 insert into push_subscriptions values('${S}','${A}','https://fcm.googleapis.com/device',true);`);
 await pg.exec(readFileSync(new URL('../../supabase/migrations/20261214184533_notification_preferences.sql',import.meta.url),'utf8'));
},60000);
afterAll(async()=>pg?.close());beforeEach(async()=>pg.exec('begin;'));afterEach(async()=>pg.exec('rollback;reset role;'));
const asUser=(id=A)=>pg.exec(`set role authenticated;set request.jwt.claim.sub='${id}';`);
const allowed=(category='medications',owner=A,sub=S,endpoint='https://fcm.googleapis.com/device')=>pg.query('select public.push_delivery_allowed($1,$2,$3,$4) as allowed',[sub,owner,endpoint,category]).then(r=>r.rows[0].allowed);
it('retains existing account fields and enables existing notification types by default',async()=>{
 await asUser();const {rows:[row]}=await pg.query('select push_medications_enabled,push_appointments_enabled,push_exams_enabled,push_finance_transactions_enabled,push_finance_invoices_enabled,finance_reminder_days,default_medication_reminder_minutes,default_appointment_reminders,default_exam_reminders,recipient_email from notification_settings');
 expect(row).toEqual({push_medications_enabled:true,push_appointments_enabled:true,push_exams_enabled:true,push_finance_transactions_enabled:true,push_finance_invoices_enabled:true,finance_reminder_days:3,default_medication_reminder_minutes:0,default_appointment_reminders:[1440,120],default_exam_reminders:[1440,120],recipient_email:'synthetic@example.test'});
});
it('retains owner isolation for preference reads, updates and inserts',async()=>{
 await asUser(B);expect((await pg.query('select user_id from notification_settings')).rows).toEqual([]);
 expect((await pg.query('update notification_settings set push_exams_enabled=false where user_id=$1 returning user_id',[A])).rows).toEqual([]);
 await expect(pg.query('insert into notification_settings(user_id) values($1)',[A])).rejects.toThrow(/row-level security/);
});
it('anonymous clients cannot read preferences or call the delivery RPC',async()=>{
 await pg.exec('set role anon;savepoint denied;');await expect(pg.query('select user_id from notification_settings')).rejects.toThrow(/permission denied/);
 await pg.exec('rollback to savepoint denied;');
 await expect(allowed()).rejects.toThrow(/permission denied/);
});
it('authenticated owners cannot use the service-only delivery RPC',async()=>{await asUser();await expect(allowed()).rejects.toThrow(/permission denied/);});
it.each([['finance_reminder_days',-1],['finance_reminder_days',31],['default_medication_reminder_minutes',1441],['default_exam_reminders',[]],['default_exam_reminders',[1,1]],['default_appointment_reminders',[null]],['default_appointment_reminders',[10081]],['default_appointment_reminders',[-1]],['default_appointment_reminders',[1,2,3,4,5]]])('rejects invalid %s values %j',async(field,value)=>{
 await asUser();await expect(pg.query(`update notification_settings set ${field}=$1 where user_id=$2`,[value,A])).rejects.toThrow(/check constraint/);
});
it('allows valid bounds and preserves independent values during a partial upsert',async()=>{
 await asUser();await pg.query('update notification_settings set finance_reminder_days=30,default_medication_reminder_minutes=1440,default_exam_reminders=$1 where user_id=$2',[[0,10080],A]);
 await pg.query('insert into notification_settings(user_id,push_exams_enabled) values($1,false) on conflict(user_id) do update set push_exams_enabled=excluded.push_exams_enabled',[A]);
 expect((await pg.query('select finance_reminder_days,default_medication_reminder_minutes,default_exam_reminders,show_medication_details from notification_settings')).rows[0]).toEqual({finance_reminder_days:30,default_medication_reminder_minutes:1440,default_exam_reminders:[0,10080],show_medication_details:false});
});
it.each(['medications','appointments','exams','finance_transactions','finance_invoices'])('rechecks category %s with device consent and owner together',async category=>{
 await pg.exec('set role service_role;');expect(await allowed(category)).toBe(true);
 await pg.query(`update notification_settings set push_${category}_enabled=false where user_id=$1`,[A]);expect(await allowed(category)).toBe(false);
 expect(await allowed(category,B)).toBe(false);
});
it('denies unknown categories, mismatched subscriptions and revoked devices; allows legacy missing settings',async()=>{
 await pg.exec('set role service_role;');expect(await allowed('other')).toBe(false);expect(await allowed('medications',A,S,'https://other.test')).toBe(false);expect(await allowed('medications',B)).toBe(false);
 await pg.query('update push_subscriptions set enabled=false where id=$1',[S]);expect(await allowed()).toBe(false);
 await pg.query('update push_subscriptions set enabled=true where id=$1',[S]);await pg.query('delete from notification_settings where user_id=$1',[A]);expect(await allowed()).toBe(true);
});
it('resets suppression only when the reminder is actually rescheduled',async()=>{
 await pg.query("insert into health_reminders values($1,$2,'2026-12-14T10:00:00Z','2026-12-14T10:01:00Z',null,'2026-12-14T10:01:00Z')",[S,A]);
 await pg.query('update health_reminders set remind_at=remind_at where id=$1',[S]);expect((await pg.query('select suppressed_at from health_reminders')).rows[0].suppressed_at).toBeTruthy();
 await pg.query("update health_reminders set remind_at='2026-12-14T11:00:00Z',claimed_until='2026-12-14T11:02:00Z' where id=$1",[S]);expect((await pg.query('select delivered_at,suppressed_at,claimed_until from health_reminders')).rows[0]).toEqual({delivered_at:null,suppressed_at:null,claimed_until:null});
});
