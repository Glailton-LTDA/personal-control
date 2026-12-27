// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from "vitest";
const A = "10000000-0000-4000-8000-000000000001",
  B = "10000000-0000-4000-8000-000000000002";
const MED = "20000000-0000-4000-8000-000000000001";
let pg;
const actor = (id = A) =>
  pg.exec(
    `reset role;set role authenticated;set request.jwt.claim.sub='${id}';`,
  );
const read = (name) =>
  readFileSync(
    new URL(`../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );
const state = async () =>
  (await pg.query("select public.notification_read_state() s")).rows[0].s;
const inbox = async (page = 0) =>
  (await pg.query("select public.health_notification_inbox($1) s", [page]))
    .rows[0].s;
const mark = async (sources = null, items = []) =>
  (
    await pg.query("select public.notification_mark_read($1,$2::jsonb) s", [
      sources,
      JSON.stringify(items),
    ])
  ).rows[0].s;
async function denied(work) {
  await pg.exec("savepoint denial;");
  try {
    await expect(work()).rejects.toThrow();
  } finally {
    await pg.exec("rollback to savepoint denial;");
  }
}
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
 create table auth.users(id uuid primary key);insert into auth.users values('${A}'),('${B}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema public,auth to anon,authenticated,service_role;
 create table public.health_medications(id uuid primary key,user_id uuid,name text,dose text);
 create table public.health_appointments(id uuid primary key,user_id uuid,name text);
 create table public.health_exams(id uuid primary key,user_id uuid,name text);
 create table public.mf_transactions(id uuid,user_id uuid,updated_at timestamptz,status text,type text);
 create table public.car_plan_items(id uuid,car_id uuid,updated_at timestamptz);
 create table public.health_reminders(id uuid primary key default gen_random_uuid(),user_id uuid,medication_id uuid,appointment_id uuid,exam_id uuid,scheduled_at timestamptz,remind_at timestamptz,delivered_at timestamptz,dismissed_at timestamptz,suppressed_at timestamptz);
 alter table health_reminders enable row level security;alter table health_medications enable row level security;alter table health_appointments enable row level security;alter table health_exams enable row level security;
 create policy own on health_reminders to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
 create policy own on health_medications to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
 create policy own on health_appointments to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
 create policy own on health_exams to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
 grant select,insert,update on health_reminders,health_medications,health_appointments,health_exams to authenticated;`);
  await pg.exec(read("20261225215116_car_general_service_catalog.sql"));
  await pg.exec(read("20261225215117_global_notification_read_state.sql"));
}, 60000);
afterAll(async () => pg?.close());
beforeEach(async () => {
  await pg.exec("reset role;begin;");
  await actor();
});
afterEach(async () => pg.exec("rollback;reset role;"));
async function reminders(count = 1) {
  await pg.query(
    "insert into health_medications values($1,$2,'Synthetic medicine','1 tablet')",
    [MED, A],
  );
  await pg.query(
    "insert into health_reminders(user_id,medication_id,scheduled_at,remind_at,inbox_created_at) select $1,$2,now()+n*interval '1 hour',now()+n*interval '1 hour',now()-interval '2 days' from generate_series(1,$3) n",
    [A, MED, count],
  );
}
it("seeds 37 general operations with three translations and physical source pages, without mileage schedules", async () => {
  const rows = (
    await pg.query(
      "select description,labels,source_page,source_file,category from car_service_catalog",
    )
  ).rows;
  expect(rows).toHaveLength(37);
  expect(
    rows.every((r) => Object.keys(r.labels).sort().join(",") === "en,es,pt"),
  ).toBe(true);
  expect(new Set(rows.map((r) => r.source_page))).toEqual(
    new Set([217, 218, 219]),
  );
  expect(
    rows.find((r) => r.description === "Troca do óleo do motor"),
  ).toBeTruthy();
  expect(
    rows.filter((r) => r.description.includes("filtro de ar do motor")),
  ).toHaveLength(2);
  expect(
    (
      await pg.query(
        "select column_name from information_schema.columns where table_name='car_service_catalog' and column_name like 'interval_%'",
      )
    ).rows,
  ).toEqual([]);
});
it("lets each authenticated owner create private services but neither edit global entries nor read another owner catalogue", async () => {
  await pg.query(
    "insert into car_service_catalog(user_id,description,category) values($1,'Synthetic custom service','custom')",
    [A],
  );
  expect(
    (await pg.query("select id from car_service_catalog")).rows,
  ).toHaveLength(38);
  await denied(() =>
    pg.query(
      "insert into car_service_catalog(user_id,description) values($1,'Foreign')",
      [B],
    ),
  );
  await denied(() =>
    pg.query(
      "insert into car_service_catalog(user_id,description) values(null,'Global forgery')",
    ),
  );
  await denied(() =>
    pg.query(
      "update car_service_catalog set description='Changed' where user_id is null",
    ),
  );
  await denied(() =>
    pg.query("delete from car_service_catalog where user_id is null"),
  );
  await denied(() =>
    pg.query(
      "insert into car_service_catalog(user_id,description) values($1,' synthetic CUSTOM service ')",
      [A],
    ),
  );
  await actor(B);
  expect(
    (await pg.query("select id from car_service_catalog")).rows,
  ).toHaveLength(37);
});
it("denies anonymous reads/writes and all notification RPCs before accessing owner data", async () => {
  await pg.exec("reset role;set role anon;set request.jwt.claim.sub='';");
  for (const sql of [
    "select id from car_service_catalog",
    "select source from notification_read_receipts",
    "select source from notification_read_watermarks",
    "select public.notification_read_state()",
    "select public.notification_mark_read(array['health'])",
    "select public.health_notification_inbox(0)",
  ])
    await denied(() => pg.query(sql));
});
it("marks all 55 health notifications across pages with one watermark and leaves push delivery/dismissal intact", async () => {
  await reminders(55);
  expect((await inbox()).total).toBe(55);
  expect((await inbox()).rows).toHaveLength(20);
  expect((await inbox()).hasNext).toBe(true);
  expect((await inbox(2)).rows).toHaveLength(15);
  await mark(["health"]);
  expect((await inbox()).total).toBe(0);
  expect((await inbox()).rows).toEqual([]);
  expect(
    (
      await pg.query(
        "select count(*)::int n from health_reminders where dismissed_at is null and delivered_at is null and suppressed_at is null",
      )
    ).rows[0].n,
  ).toBe(55);
  expect(
    (await pg.query("select count(*)::int n from notification_read_watermarks"))
      .rows[0].n,
  ).toBe(1);
  expect(
    (await pg.query("select count(*)::int n from notification_read_receipts"))
      .rows[0].n,
  ).toBe(0);
});
it("persists individual reading without marking a medicine taken, snoozing it or dismissing its reminder", async () => {
  await reminders(2);
  const item = (await inbox()).rows[0];
  const payload = [
    { source: "health", key: `health:${item.id}`, event_at: item.event_at },
  ];
  await mark(null, payload);
  await mark(null, payload);
  expect((await inbox()).total).toBe(1);
  expect((await state()).receipts).toHaveLength(1);
  expect(
    (
      await pg.query(
        "select id,remind_at,scheduled_at,dismissed_at,delivered_at from health_reminders where id=$1",
        [item.id],
      )
    ).rows[0],
  ).toMatchObject({ id: item.id, dismissed_at: null, delivered_at: null });
  await actor(B);
  expect(await state()).toEqual({ watermarks: {}, receipts: [] });
  expect((await inbox()).total).toBe(0);
  await denied(() =>
    pg.query(
      "insert into notification_read_receipts(user_id,source,notification_key,event_at) values($1,'health','foreign',now())",
      [A],
    ),
  );
});
it("does not hide newly created notices after mark-all and reopens a future dose notice when it becomes due", async () => {
  await reminders();
  const future = (await inbox()).rows[0];
  await mark(null, [
    { source: "health", key: `health:${future.id}`, event_at: future.event_at },
  ]);
  expect((await inbox()).total).toBe(0);
  await pg.query(
    "update health_reminders set remind_at=now()-interval '30 minutes' where id=$1",
    [future.id],
  );
  expect((await inbox()).total).toBe(1);
  await mark(["health"]);
  await pg.query(
    "insert into health_reminders(user_id,medication_id,scheduled_at,remind_at,inbox_created_at) values($1,$2,now()+interval '2 days',now()+interval '2 days',clock_timestamp())",
    [A, MED],
  );
  expect((await inbox()).total).toBe(1);
});
it("handles bulk scope, duplicate sources and cleanup without hiding future occurrences", async () => {
  await mark(null, [
    {
      source: "cars",
      key: "cars:one",
      event_at: new Date("2026-01-01").toISOString(),
    },
  ]);
  await mark(["cars", "cars"]);
  const s = await state();
  expect(Object.keys(s.watermarks)).toEqual(["cars"]);
  expect(s.receipts).toEqual([]);
  expect(s.watermarks.health).toBeUndefined();
  await actor(B);
  expect((await state()).watermarks).toEqual({});
});
it("rejects malformed batch requests atomically and does not accept future read timestamps", async () => {
  const valid = {
    source: "health",
    key: "health:one",
    event_at: "2026-01-01T00:00:00Z",
  };
  for (const [sources, items] of [
    [[], []],
    [["bad source"], []],
    [["health"], [valid]],
    [null, []],
    [null, [valid, { ...valid, key: "" }]],
    [null, [{ ...valid, event_at: "2200-01-01" }]],
    [Array(33).fill("health"), []],
    [null, Array(101).fill(valid)],
  ])
    await denied(() => mark(sources, items));
  expect(await state()).toEqual({ watermarks: {}, receipts: [] });
  await denied(() => inbox(-1));
  await denied(() => inbox(10001));
});

it("bounds metadata growth and retains read idempotency at the receipt limit", async () => {
  await pg.exec(
    "reset role;alter table notification_read_receipts disable trigger notification_receipt_limit;",
  );
  await pg.query(
    "insert into notification_read_receipts(user_id,source,notification_key,event_at) select $1,'health','synthetic-'||n,now()-interval '1 day' from generate_series(1,2000) n",
    [A],
  );
  await pg.exec(
    "alter table notification_read_receipts enable trigger notification_receipt_limit;",
  );
  await actor();
  await denied(() =>
    mark(null, [{ source: "health", key: "extra", event_at: "2026-01-01" }]),
  );
  await mark(null, [
    { source: "health", key: "synthetic-1", event_at: "2026-01-01" },
  ]);
  await mark(["health"]);
  expect((await state()).receipts).toEqual([]);
});
it("limits source watermarks and rejects over-cap catalogue creation", async () => {
  await pg.exec(
    "reset role;alter table car_service_catalog disable trigger car_catalog_limit;",
  );
  await pg.query(
    "insert into car_service_catalog(user_id,description) select $1,'Synthetic custom '||n from generate_series(1,400)n",
    [A],
  );
  await pg.exec(
    "alter table car_service_catalog enable trigger car_catalog_limit;",
  );
  await actor();
  await denied(() =>
    pg.query(
      "insert into car_service_catalog(user_id,description) values($1,'Over limit')",
      [A],
    ),
  );
  for (let i = 0; i < 64; i++) await mark(["source" + i]);
  await denied(() => mark(["source65"]));
  await mark(["source0"]);
  expect(Object.keys((await state()).watermarks)).toHaveLength(64);
});
