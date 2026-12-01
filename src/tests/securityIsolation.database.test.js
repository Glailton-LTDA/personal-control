// @vitest-environment node
import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const A = '10000000-0000-4000-8000-000000000001';
const B = '10000000-0000-4000-8000-000000000002';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
let pg;
const user = (id=A) => pg.exec(`set role authenticated; set request.jwt.claim.sub='${id}';`);
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
    create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
    grant usage on schema public,auth,storage to anon,authenticated;
    create table storage.objects(id text primary key,bucket_id text,name text,owner uuid);
    alter table storage.objects enable row level security;
    grant select,insert,update,delete on storage.objects to authenticated;
    create policy legacy_music_all on storage.objects for all to authenticated using(bucket_id='music_sheets') with check(bucket_id='music_sheets');
    create policy legacy_mf_all on storage.objects for all to authenticated using(bucket_id='mf-attachments') with check(bucket_id='mf-attachments');
    create policy other_bucket on storage.objects for all to authenticated using(bucket_id='other') with check(bucket_id='other');
    create table public.music_songs(id text,user_id uuid,artist text);
    alter table public.music_songs enable row level security;
    create policy own on public.music_songs to authenticated using(user_id=auth.uid());
    grant select on public.music_songs to authenticated;
    create view public.music_artist_counts with(security_invoker=true) as select user_id,artist,count(*) song_count from public.music_songs group by user_id,artist;
    grant select on public.music_artist_counts to authenticated;`);
  const baseline=read('../../supabase/migrations/20200101000000_baseline_schema.sql');
  await pg.exec(baseline.match(/create table public.user_keys \([\s\S]*?\n\);/)[0]);
  await pg.exec(baseline.match(/create table public.finance_config \([\s\S]*?\n\);/)[0]);
  await pg.exec(`alter table public.finance_config enable row level security;
    grant select,insert,update,delete on public.finance_config to authenticated;
    create policy legacy_config on public.finance_config for select to authenticated using(true);
    create policy config_own on public.finance_config for all to authenticated using(user_id=auth.uid());
    insert into public.finance_config(key,value,user_id) values('test','private-a','${A}'),('test','private-b','${B}');
    alter table public.user_keys enable row level security;
    grant all on public.user_keys to anon,authenticated;
    create policy "Users can manage their own keys" on public.user_keys for all using(user_id=auth.uid());
    create policy "Users can view any public key" on public.user_keys for select using(true);
    insert into auth.users values('${A}','a@example.test'),('${B}','b@example.test');
    insert into public.user_keys(user_id,public_key,encrypted_private_key) values('${A}','public-a','private-a'),('${B}','public-b','private-b');
    insert into public.music_songs values('a','${A}','Alpha'),('b','${B}','Beta'),('c','${A}','123');
    insert into storage.objects values('a','music_sheets','legacy.pdf','${A}'),('b','music_sheets','${B}/b.pdf','${B}'),('mf-a','mf-attachments','a.pdf','${A}'),('mf-b','mf-attachments','b.pdf','${B}'),('other','other','x','${B}');`);
  await pg.exec(read('../../supabase/migrations/20261201184145_security_data_isolation.sql'));
},60000);
afterAll(async () => pg?.close());
beforeEach(async () => pg.exec('begin;'));
afterEach(async () => pg.exec('rollback; reset role;'));
it('exposes only the owner key row, including with an explicit other-owner filter', async () => {
  await user();
  expect((await pg.query('select user_id,encrypted_private_key from public.user_keys')).rows).toEqual([{user_id:A,encrypted_private_key:'private-a'}]);
  expect((await pg.query('select public_key from public.user_keys where user_id=$1',[B])).rows).toEqual([]);
});
it('rejects anonymous key access',async()=>{
  await pg.exec('set role anon;');
  await expect(pg.query('select public_key from public.user_keys')).rejects.toThrow(/permission denied/);
});
it('preserves the authenticated sharing lookup without returning private material',async()=>{
  await user();
  expect((await pg.query("select user_id,public_key from public.get_public_key_by_email('b@example.test')")).rows).toEqual([{user_id:B,public_key:'public-b'}]);
});
it('requires an identity inside the privileged key lookup',async()=>{
  await user('');
  await expect(pg.query("select user_id from public.get_public_key_by_email('b@example.test')")).rejects.toThrow(/AUTH_REQUIRED/);
});
it('prevents moving key ownership to another account',async()=>{
  await user();
  await expect(pg.query('update public.user_keys set user_id=$1 where user_id=$2',[B,A])).rejects.toThrow(/row-level security/);
});
it('keeps music files private despite broad legacy grants and permits legacy owner paths',async()=>{
  await user();
  expect((await pg.query("select id from storage.objects where bucket_id='music_sheets'")).rows).toEqual([{id:'a'}]);
  expect((await pg.query("delete from storage.objects where id='b' returning id")).rows).toEqual([]);
  expect((await pg.query("delete from storage.objects where id='a' returning id")).rows).toEqual([{id:'a'}]);
});
it('permits new own files and blocks upload to another owner prefix',async()=>{
  await user();
  await pg.query("insert into storage.objects values('new','music_sheets',$1,$2)",[`${A}/new.pdf`,A]);
  await expect(pg.query("insert into storage.objects values('bad','music_sheets',$1,$2)",[`${B}/bad.pdf`,A])).rejects.toThrow(/row-level security/);
});
it('blocks a forged object owner',async()=>{
  await user();
  await expect(pg.query("insert into storage.objects values('bad','music_sheets',$1,$2)",[`${A}/bad.pdf`,B])).rejects.toThrow(/row-level security/);
});
it('guards financial files without altering other buckets',async()=>{
  await user();
  expect((await pg.query("select id from storage.objects where bucket_id='mf-attachments'")).rows).toEqual([{id:'mf-a'}]);
  expect((await pg.query("select id from storage.objects where bucket_id='other'")).rows).toEqual([{id:'other'}]);
});
it('artist RPC returns own letters and denies a caller-supplied other owner',async()=>{
  await user();
  expect((await pg.query('select artist from public.get_artists_by_letter($1,$2)',[A,'A'])).rows).toEqual([{artist:'Alpha'}]);
  expect((await pg.query('select artist from public.get_artists_by_letter($1,$2)',[A,'#'])).rows).toEqual([{artist:'123'}]);
  expect((await pg.query('select artist from public.get_artists_by_letter($1,$2)',[B,'B'])).rows).toEqual([]);
});

it('legacy finance configuration is owner-only despite its permissive select policy',async()=>{
  await user();
  expect((await pg.query('select value from public.finance_config')).rows).toEqual([{value:'private-a'}]);
});
