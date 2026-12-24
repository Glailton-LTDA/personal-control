// @vitest-environment node
import { beforeAll, afterAll, expect, it } from 'vitest';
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
  'migrations/20261222193820_medication_dose_status_cycle.sql',
 ]) await pg.exec(read(path));
 try { await pg.exec(read('tests/medication_dose_status_cycle.sql')); } catch (error) {
  error.message += '\n' + (error.where || 'SQL contract context unavailable');
  throw error;
 }
 await pg.exec(read('migrations/20261222193820_medication_dose_status_cycle.sql')); // repeatable definitions and ACLs
 await pg.query('insert into auth.users(id) values($1),($2)',[owner,other]);
},60000);
afterAll(async () => {await pg?.close();});
it('passes the shared SQL contract for early doses, all three states, replay, owner isolation, audit and reminders', async () => {
 const rows=(await pg.query("select count(*)::int as n from public.health_doses where user_id not in ($1,$2)",[owner,other])).rows;
 expect(rows[0].n).toBe(0); // the contract rolled all synthetic journal entries back
});
