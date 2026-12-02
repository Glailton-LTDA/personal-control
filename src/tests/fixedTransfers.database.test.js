// @vitest-environment node
import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const migration = (suffix) => {
  const root = new URL('../../supabase/migrations/', import.meta.url);
  const files = readdirSync(root).filter((name) => name.endsWith('_' + suffix));
  if (files.length !== 1) throw new Error('Expected one security migration: ' + suffix);
  return readFileSync(new URL(files[0], root), 'utf8');
};
const A = '10000000-0000-4000-8000-000000000001';
const B = '10000000-0000-4000-8000-000000000002';
const accA = '20000000-0000-4000-8000-000000000001';
const accB = '20000000-0000-4000-8000-000000000002';
const destination = '20000000-0000-4000-8000-000000000003';
let pg;
const asUser = async (user = A) => { await pg.exec(`set role authenticated; set request.jwt.claim.sub='${user}';`); };
const admin = async () => pg.exec('reset role;');

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,public to anon,authenticated;
    insert into auth.users values('${A}','a@example.test'),('${B}','b@example.test');`);
  await pg.exec(read('./fixtures/mf-security-schema.sql'));
  await pg.exec(`do $$ declare t record; begin for t in select tablename from pg_tables where schemaname='public' loop
      execute format('alter table public.%I enable row level security',t.tablename);
      if exists(select 1 from information_schema.columns where table_schema='public' and table_name=t.tablename and column_name='user_id') then
        execute format('create policy own on public.%I for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid())',t.tablename);
      end if;
    end loop; end $$;
    grant select,insert,update,delete on all tables in schema public to authenticated;`);
  const source = read('../../supabase/migrations/20261026000000_mf_tx_links_investment.sql');
  await pg.exec(source.slice(source.indexOf('CREATE OR REPLACE FUNCTION public.mf_save_tx_linked')));
  const updated = read('../../supabase/migrations/20261003000000_create_minhas_financas_module.sql');
  await pg.exec(updated.slice(updated.indexOf('CREATE OR REPLACE FUNCTION public.mf_set_updated_at'),updated.indexOf('-- -------------------------------------------------------------',updated.indexOf('CREATE OR REPLACE FUNCTION public.mf_set_updated_at'))));
  await pg.exec(migration('mf_security_ownership.sql'));
  await pg.exec(migration('mf_safe_snapshots_and_ai_limits.sql'));
  await pg.exec(migration('mf_goal_contributions_transaction.sql'));
  await pg.exec(migration('mf_atomic_finance_writes.sql'));
  await pg.exec(migration('mf_review_consistency.sql'));
  await pg.exec(migration('multiple_goal_accounts.sql'));
  await pg.exec(migration('mf_fixed_transfer_recurrence.sql'));
  await pg.exec(migration('mf_fixed_transfer_recurrence.sql')); // repeatable function/index/trigger installation
}, 60000);
afterAll(async () => { await pg?.close(); });
beforeEach(async () => {
  await pg.exec('begin;');
  await pg.query("insert into public.mf_accounts(id,user_id,name) values($1,$2,'A'),($3,$4,'B'),($5,$2,'Destination')", [accA,A,accB,B,destination]);
});
afterEach(async () => { await pg.exec('rollback; reset role;'); });


const createHead = async (over = {}) => {
  const row = {
    user_id: A, account_id: accA, transfer_account_id: destination,
    type: 'TRANSFERENCIA', description: 'Synthetic monthly transfer', amount: '123.45',
    status: 'PAGO', is_fixed: true, recurrence: 'MONTHLY', auto_settle: false,
    ...over,
  };
  const columns = Object.keys(row);
  const result = await pg.query(`insert into mf_transactions(${columns.join(',')},payment_date)
    values(${columns.map((_, i) => '$'+(i+1)).join(',')},(date_trunc('month',current_date)-interval '1 month'+interval '4 days')::date) returning id`,Object.values(row));
  return result.rows[0].id;
};
const extend = async (head = null) => (await pg.query('select mf_extend_fixed_transfers($1) as count',[head])).rows[0].count;
const children = async (head) => (await pg.query(`select id,user_id,account_id,transfer_account_id,type,description,amount,
  payment_date::text,due_date::text,invoice_close::text,status,effective_date,auto_settle,recurrence,is_fixed,parent_transaction_id
  from mf_transactions where parent_transaction_id=$1 order by payment_date`,[head])).rows;

describe('fixed transfer recurrence in isolated PostgreSQL', () => {
  it('recovers a November-like orphan as pending next-month transfers with both accounts', async () => {
    const head = await createHead();
    await asUser();
    expect(await extend()).toBeGreaterThanOrEqual(11);
    const rows = await children(head);
    const expected = (await pg.query("select (date_trunc('month',current_date)+interval '4 days')::date::text as day")).rows[0].day;
    expect(rows[0]).toMatchObject({user_id:A,account_id:accA,transfer_account_id:destination,
      type:'TRANSFERENCIA',payment_date:expected,status:'PENDENTE',effective_date:null,auto_settle:false,
      recurrence:'MONTHLY',is_fixed:true,parent_transaction_id:head,amount:'123.45'});
    expect((await pg.query('select status from mf_transactions where id=$1',[head])).rows[0].status).toBe('PAGO');
  });
  it('generates the series immediately on false -> true without a browser call', async () => {
    const head = await createHead({is_fixed:false});
    await asUser();
    await pg.query('update mf_transactions set is_fixed=true where id=$1',[head]);
    expect((await children(head)).length).toBeGreaterThanOrEqual(11);
    expect(await extend(head)).toBe(0);
  });
  it('retries and simultaneous requests do not duplicate the same monthly occurrences', async () => {
    const head = await createHead();
    await asUser();
    const [first,second] = await Promise.all([extend(head),extend(head)]);
    expect(first).toBeGreaterThan(0); expect(second).toBe(0);
    const rows = await children(head);
    expect(new Set(rows.map(row => row.payment_date)).size).toBe(rows.length);
  });
  it('never exposes or extends another user series even with a supplied UUID', async () => {
    const head = await createHead();
    await asUser(B);
    expect(await extend(head)).toBe(0);
    expect(await extend()).toBe(0);
    await admin();
    expect(await children(head)).toEqual([]);
  });
  it('anonymous role cannot invoke the RPC', async () => {
    await pg.exec('set role anon;');
    await expect(extend()).rejects.toThrow(/permission denied/);
  });
  it('authenticated role without a subject cannot invoke the operation', async () => {
    await pg.exec("set role authenticated; set request.jwt.claim.sub='';");
    await expect(extend()).rejects.toThrow(/mf_auth_required/);
  });
  it('does not extend stopped or cancelled heads', async () => {
    const stopped = await createHead({is_fixed:false});
    const cancelled = await createHead({status:'CANCELADO'});
    await asUser(); expect(await extend()).toBe(0);
    expect(await children(stopped)).toEqual([]); expect(await children(cancelled)).toEqual([]);
  });
  it('does not touch ordinary income or expense series', async () => {
    const head = await createHead({type:'DESPESA',transfer_account_id:null});
    await asUser(); expect(await extend()).toBe(0); expect(await children(head)).toEqual([]);
  });
  it('leaves invalid destination references for explicit correction', async () => {
    const same = await createHead({transfer_account_id:accA});
    await asUser(); expect(await extend()).toBe(0);
    expect(await children(same)).toEqual([]);
  });
  it('preserves auto settlement, updated content and due dates from the latest member', async () => {
    const head = await createHead();
    await pg.query(`insert into mf_transactions(user_id,account_id,transfer_account_id,type,description,amount,
      payment_date,due_date,parent_transaction_id,is_fixed,auto_settle,recurrence) values($1,$2,$3,'TRANSFERENCIA','Updated synthetic transfer',456.78,
      date_trunc('month',current_date)::date+4,date_trunc('month',current_date)::date+6,$4,true,true,'MONTHLY')`,[A,accA,destination,head]);
    await asUser(); await extend();
    const rows = await children(head);
    expect(rows[1]).toMatchObject({description:'Updated synthetic transfer',amount:'456.78',auto_settle:true,
      transfer_account_id:destination,status:'PENDENTE'});
    expect(Number(rows[1].due_date.slice(-2))-Number(rows[1].payment_date.slice(-2))).toBe(2);
  });
  it('does not regenerate cancelled future occurrences or completed horizons', async () => {
    const head = await createHead();
    await pg.query(`insert into mf_transactions(user_id,account_id,transfer_account_id,type,description,amount,
      payment_date,parent_transaction_id,is_fixed,status,recurrence) values($1,$2,$3,'TRANSFERENCIA','Future cancelled',1,
      (current_date+interval '9 months')::date,$4,true,'CANCELADO','MONTHLY')`,[A,accA,destination,head]);
    await asUser(); expect(await extend()).toBe(0); expect(await children(head)).toHaveLength(1);
  });
  it('does not double-create when an existing client submitted children before activating the head', async () => {
    const head = await createHead({is_fixed:false});
    await pg.query(`insert into mf_transactions(user_id,account_id,transfer_account_id,type,description,amount,
      payment_date,parent_transaction_id,is_fixed,recurrence) values($1,$2,$3,'TRANSFERENCIA','Existing child',1,
      (current_date+interval '10 months')::date,$4,true,'MONTHLY')`,[A,accA,destination,head]);
    await asUser(); await pg.query('update mf_transactions set is_fixed=true where id=$1',[head]);
    expect(await children(head)).toHaveLength(1);
  });
  it('caps recovery of old series to this month onward, without fabricated paid history', async () => {
    const head = await createHead();
    await pg.query("update mf_transactions set payment_date=(current_date-interval '10 years')::date where id=$1",[head]);
    await asUser(); await extend(); const rows=await children(head);
    expect(rows.length).toBeLessThanOrEqual(13);
    expect(rows.every(row => row.status==='PENDENTE')).toBe(true);
    const month=(await pg.query("select to_char(current_date,'YYYY-MM') as month")).rows[0].month;
    expect(rows[0].payment_date.slice(0,7)).toBe(month);
  });
  it('runs under invoker permissions with an empty search_path', async () => {
    const row=(await pg.query("select prosecdef,proconfig from pg_proc where oid='mf_extend_fixed_transfers(uuid)'::regprocedure")).rows[0];
    expect(row.prosecdef).toBe(false); expect(row.proconfig).toEqual(['search_path=""']);
  });
});

describe('invoice reference preservation for recurring transfers', () => {
  it.each([true,false])('advances an invoice reference, preserving month-end=%s', async (monthEnd) => {
    const head=await createHead();
    await pg.query(`update mf_transactions set invoice_close=case when $2 then
      (date_trunc('month',current_date)-interval '1 day')::date
      else (date_trunc('month',current_date)-interval '1 month'+interval '14 days')::date end where id=$1`,[head,monthEnd]);
    await asUser(); await extend(head);
    const rows=await children(head);
    const expected=(await pg.query(`select (case when $1 then
      date_trunc('month',current_date)+interval '1 month - 1 day'
      else date_trunc('month',current_date)+interval '14 days' end)::date::text as day`,[monthEnd])).rows[0].day;
    expect(rows[0].invoice_close).toBe(expected);
    expect(rows[0].status).toBe('PENDENTE');
  });
  it('clamps day 31 without drifting after a shorter month', async () => {
    const head=await createHead();
    await pg.query("update mf_transactions set payment_date='2024-01-31' where id=$1",[head]);
    await asUser(); await extend(head);
    const rows=await children(head);
    for(const row of rows) {
      const day=(await pg.query("select (date_trunc('month',$1::date)+interval '1 month - 1 day')::date::text as day",[row.payment_date])).rows[0].day;
      expect(row.payment_date).toBe(day);
    }
    expect(rows.some(row => row.payment_date.slice(5,7)==='02')).toBe(true);
  });
});
