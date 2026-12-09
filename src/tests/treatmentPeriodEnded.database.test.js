// @vitest-environment node
import { beforeAll, afterAll, beforeEach, afterEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const read = path => readFileSync(new URL('../../supabase/'+path,import.meta.url),'utf8');
const owner='12345678-1234-4234-8234-123456789001';
const other='12345678-1234-4234-8234-123456789002';
let pg;
beforeAll(async () => {
 pg=new PGlite();
 for(const path of [
  'tests/health_bootstrap.sql',
  'migrations/20261015000000_mf_push_subscriptions.sql',
  'migrations/20261107112044_health_guide.sql',
  'migrations/20261107121840_global_push_notifications.sql',
  'migrations/20261107161433_health_scheduler_auth_resolution.sql',
  'migrations/20261109000149_health_appointment_followups.sql',
  'migrations/20261109021510_health_recent_lists_indexes.sql',
  'migrations/20261113120000_medication_treatments.sql',
  'migrations/20261114002349_medication_treatment_review_fixes.sql',
  'migrations/20261114020244_mark_past_treatment_doses_taken.sql',
  'migrations/20261123021950_medication_dose_cards_and_push_privacy.sql',
  'migrations/20261209231852_treatment_period_ended.sql',
 ]) await pg.exec(read(path));
 await pg.exec(read('tests/treatment_period_ended.sql'));
 await pg.query('insert into auth.users(id) values($1),($2)',[owner,other]);
},60000);
afterAll(async () => {await pg?.close();});
beforeEach(async () => {await pg.exec(`begin; set role authenticated; set request.jwt.claim.sub='${owner}';`);});
afterEach(async () => {await pg.exec('rollback; reset role;');});
const save=async (over={}) => {
 const values={name:'Synthetic course',dose:'1 tablet',mode:'interval',timezone:'UTC',
  anchor_date:new Date(Date.now()-3*86400000).toISOString().slice(0,10),anchor_time:'06:00',
  interval_minutes:1440,duration_kind:'finite',duration_days:2,reminders_enabled:false,...over};
 return (await pg.query('select health_treatment_save($1::jsonb,gen_random_uuid()) as data',[JSON.stringify(values)])).rows[0].data.id;
};
const list=async (group='active',limit=20,offset=0) => (await pg.query('select health_treatment_list($1,\'Synthetic\',$2,$3) as data',[group,limit,offset])).rows[0].data;
const detail=async id => (await pg.query('select health_treatment_detail($1) as data',[id])).rows[0].data;
it('moves an expired finite course out of active and into ended without writing status or doses',async () => {
 const id=await save();expect((await list()).rows).toEqual([]);
 const rows=(await list('finished')).rows;expect(rows).toHaveLength(1);
 expect(rows[0]).toMatchObject({id,status:'active',period_ended:true,taken_total:0,total_predicted:2});
 expect((await detail(id)).medication.period_ended).toBe(true);
 expect((await pg.query('select status,finished_at from health_medications where id=$1',[id])).rows[0]).toEqual({status:'active',finished_at:null});
 expect((await pg.query('select count(*)::int as n from health_doses')).rows[0].n).toBe(0);
});
it('keeps an unexpired finite course active',async () => {
 const id=await save({duration_days:90});expect((await list()).rows[0]).toMatchObject({id,period_ended:false});
 expect((await list('finished')).rows).toEqual([]);
});
it('keeps continuous treatments active despite an old start date',async () => {
 const id=await save({duration_kind:'continuous',duration_days:null});
 expect((await list()).rows[0]).toMatchObject({id,period_ended:false});
});
it('uses the exact exclusive end instant, including timezone, rather than an end-date string',async () => {
 const id=await save({timezone:'America/Fortaleza'});
 await pg.exec('reset role;');
 // Use canonical schedule instants to evaluate the boundary, without changing treatment duration.
 const row=(await pg.query('select end_exclusive_at from health_medication_schedules where medication_id=$1',[id])).rows[0];
 expect(row.end_exclusive_at).toBeTruthy();
 await pg.exec(`set role authenticated; set request.jwt.claim.sub='${owner}';`);
 expect((await detail(id)).medication.period_ended).toBe(true);
});
it('keeps retroactive registration and undo working after the period ended',async () => {
 const id=await save();
 const slot=(await pg.query('select scheduled_at from health_private.schedule_slots($1,$2,now()-interval \'4 days\',now()) order by scheduled_at desc limit 1',[owner,id])).rows[0].scheduled_at;
 await pg.query("select health_dose_record($1,$2,'taken',$2,'1 tablet','',0,gen_random_uuid())",[id,slot]);
 expect((await list('finished')).rows[0].taken_total).toBe(1);
 const version=(await pg.query('select row_version from health_doses where medication_id=$1',[id])).rows[0].row_version;
 await pg.query('select health_dose_undo($1,$2,$3,gen_random_uuid())',[id,slot,version]);
 expect((await list('finished')).rows[0].taken_total).toBe(0);
 expect((await detail(id)).medication.period_ended).toBe(true);
});
it('does not allow recording a new occurrence beyond the prescribed period',async () => {
 const id=await save();
 await expect(pg.query("select health_dose_record($1,now(),'taken',now(),'1 tablet','',0,gen_random_uuid())",[id])).rejects.toThrow(/OCCURRENCE_NOT_SCHEDULED/);
});
it('preserves manual finish and its reason as a distinct state',async () => {
 const id=await save({duration_kind:'continuous',duration_days:null});
 await pg.query("select health_treatment_state($1,'finish',now(),null,'manual',gen_random_uuid())",[id]);
 expect((await list()).rows).toEqual([]);
 expect((await list('finished')).rows[0]).toMatchObject({id,status:'finished',finish_reason:'manual',period_ended:false});
});
it('does not include expired courses in dashboard active counts',async () => {
 await save();await save({name:'Synthetic continuous',duration_kind:'continuous',duration_days:null});
 const dashboard=(await pg.query("select health_treatment_dashboard('UTC') as data")).rows[0].data;
 expect(dashboard.active_count).toBe(1);expect(dashboard.continuous_count).toBe(1);
});
it('paginates ended courses and has_more using the same classification',async () => {
 await save();await save();await save();
 const first=await list('finished',2);expect(first.rows).toHaveLength(2);expect(first.has_more).toBe(true);
 const last=await list('finished',2,2);expect(last.rows).toHaveLength(1);expect(last.has_more).toBe(false);
 expect(first.rows.map(r=>r.id)).not.toContain(last.rows[0].id);
});
it('cannot read another owner period metadata or list their courses',async () => {
 const id=await save();await pg.exec(`set request.jwt.claim.sub='${other}';`);
 expect((await list('all')).rows).toEqual([]);
 expect((await pg.query('select health_private.treatment_period_ended($1) as ended',[id])).rows[0].ended).toBe(false);
 await expect(detail(id)).rejects.toThrow(/NOT_FOUND_OR_FORBIDDEN/);
});
it('denies anonymous list access',async () => {
 await pg.exec("reset role; set role anon; set request.jwt.claim.sub='';");
 await expect(list()).rejects.toThrow(/permission denied/);
});
it('does not hide ongoing doses in My day behind expired courses',async () => {
 await save();
 await save({name:'Synthetic continuous',duration_kind:'continuous',duration_days:null});
 const result=(await pg.query("select my_day_summary('UTC',array['health']) as data")).rows[0].data;
 expect(result.sections.doses.rows.length).toBeGreaterThan(0);
 expect(result.sections.doses.rows.every(row=>row.title==='Synthetic continuous')).toBe(true);
});

it.each([-1,0,1])('classifies the exact exclusive boundary offset in microseconds: %i',async (offset) => {
 const boundary=(await pg.query(`select to_char((now()+$1*interval '1 microsecond') at time zone 'UTC'-interval '2 days','YYYY-MM-DD') as day,
  to_char((now()+$1*interval '1 microsecond') at time zone 'UTC','HH24:MI:SS.US') as time`,[offset])).rows[0];
 const id=await save({anchor_date:boundary.day,anchor_time:boundary.time});
 expect((await detail(id)).medication.period_ended).toBe(offset<=0);
});

it('preserves 83 of 90 registered doses without completing adherence or extending the course',async () => {
 const start=new Date(Date.now()-92*86400000).toISOString().slice(0,10);
 const id=await save({anchor_date:start,duration_days:90});
 const slots=(await pg.query("select scheduled_at from health_private.schedule_slots($1,$2,$3::date::timestamptz,($3::date+90)::timestamptz) order by scheduled_at",[owner,id,start])).rows;
 expect(slots).toHaveLength(90);
 for(const slot of slots.slice(0,83)) await pg.query("select health_dose_record($1,$2,'taken',$2,'1 tablet','',0,gen_random_uuid())",[id,slot.scheduled_at]);
 const row=(await list('finished')).rows[0];expect(row).toMatchObject({id,period_ended:true,taken_total:83,total_predicted:90});
 expect((await list()).rows).toEqual([]);
 expect((await detail(id)).stats.taken_total).toBe(83);
});

it('retains earlier-today doses in dashboard and My day after the period ends',async () => {
 const local=(await pg.query(`select name as timezone,
  to_char((now()-interval '1 hour') at time zone name-interval '2 days','YYYY-MM-DD') as day,
  to_char((now()-interval '1 hour') at time zone name,'HH24:MI:SS.US') as time
  from pg_timezone_names where name like 'Etc/GMT%' and extract(hour from now() at time zone name) between 12 and 18 limit 1`)).rows[0];
 const id=await save({timezone:local.timezone,anchor_date:local.day,anchor_time:local.time,interval_minutes:60});
 const rows=(await pg.query(`select scheduled_at from health_private.schedule_slots($1,$2,
  ((now() at time zone $3)::date::timestamp) at time zone $3,
  (((now() at time zone $3)::date+1)::timestamp) at time zone $3)`,[owner,id,local.timezone])).rows;
 expect(rows.length).toBeGreaterThan(0);
 await pg.query("select health_dose_record($1,$2,'taken',$2,'1 tablet','',0,gen_random_uuid())",[id,rows[0].scheduled_at]);
 const dashboard=(await pg.query('select health_treatment_dashboard($1) as data',[local.timezone])).rows[0].data;
 expect(dashboard.active_count).toBe(0);expect(dashboard.today.planned).toBe(rows.length);expect(dashboard.today.taken).toBe(1);
 const today=(await pg.query("select my_day_summary($1,array['health']) as data",[local.timezone])).rows[0].data;
 expect(today.sections.doses.rows.some(row=>row.medication_id===id && row.status==='taken')).toBe(true);
 expect((await detail(id)).medication.period_ended).toBe(true);
});
