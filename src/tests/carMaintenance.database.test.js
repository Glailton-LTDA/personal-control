// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from "vitest";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const A = "10000000-0000-4000-8000-000000000001",
  B = "10000000-0000-4000-8000-000000000002",
  C = "10000000-0000-4000-8000-000000000003";
const CAR = "20000000-0000-4000-8000-000000000001",
  OTHER = "20000000-0000-4000-8000-000000000002",
  PLAN = "30000000-0000-4000-8000-000000000001",
  PLAN2 = "30000000-0000-4000-8000-000000000002",
  SERVICE = "40000000-0000-4000-8000-000000000001";
let pg;
const actor = async (id = A) =>
  pg.exec(
    `reset role;set role authenticated;set request.jwt.claim.sub='${id}';set request.jwt.claim.email='${id === A ? "a" : id === B ? "b" : "c"}@example.test';`,
  );
const admin = () => pg.exec("reset role;");
const payload = (overrides = {}) => ({
  kind: "revision",
  description: "Synthetic visit",
  date: "2026-12-15",
  km: 48600,
  amount: "650.00",
  workshop: "Synthetic workshop",
  notes: "General synthetic note",
  items: [{ plan_id: PLAN, description: "Oil", notes: "Synthetic item note" }],
  ...overrides,
});
const save = (p = payload(), id = SERVICE, car = CAR) =>
  pg.query("select public.car_record_service($1,$2,$3::jsonb) id", [
    car,
    id,
    JSON.stringify(p),
  ]);
async function denied(work) {
  await pg.exec("savepoint denial;");
  try {
    const r = await work();
    expect(r?.rows || []).toEqual([]);
  } catch (e) {
    expect(e.message).toMatch(
      /auth|permission|row-level|immutable|invalid|conflict|violates|foreign|check|unique|limit|duplicate/i,
    );
  } finally {
    await pg.exec("rollback to savepoint denial;");
  }
}
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(
    `create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('email',current_setting('request.jwt.claim.email',true))$$;create function auth.email() returns text language sql stable as $$select current_setting('request.jwt.claim.email',true)$$;create function public.uuid_generate_v4() returns uuid language sql as $$select gen_random_uuid()$$;grant usage on schema auth to anon,authenticated;insert into auth.users values('${A}','a@example.test'),('${B}','b@example.test'),('${C}','c@example.test');`,
  );
  await pg.exec(
    read(
      "../../supabase/migrations/20200101000000_baseline_schema.sql",
    ).replace(
      'create extension if not exists "uuid-ossp" with schema extensions;',
      "",
    ),
  );
  await pg.exec(
    read("../../supabase/migrations/20260816_create_car_services.sql"),
  );
  await pg.exec(
    "grant select,insert,update,delete on public.car_services to authenticated;",
  );
  await pg.exec(
    `create schema storage;create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;create table storage.objects(id text primary key,bucket_id text,name text,owner uuid);create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;create policy legacy_all on storage.objects to authenticated using(true) with check(true);`,
  );
  await pg.exec(
    read(
      "../../supabase/migrations/20261212175106_security_data_isolation.sql",
    ),
  );
  await pg.exec(
    read(
      "../../supabase/migrations/20261212175137_shared_resource_isolation.sql",
    ),
  );
  await pg.exec(
    `create table public.push_subscriptions(id uuid primary key,user_id uuid,endpoint text,enabled boolean not null default true);alter table public.notification_settings add column push_medications_enabled boolean default true,add column push_appointments_enabled boolean default true,add column push_exams_enabled boolean default true,add column push_finance_transactions_enabled boolean default true,add column push_finance_invoices_enabled boolean default true;`,
  );
  await pg.exec(
    read("../../supabase/migrations/20261217022507_car_maintenance_plan.sql"),
  );
  await pg.exec(
    read(
      "../../supabase/migrations/20261219005126_car_revision_grouped_history.sql",
    ),
  );
  await pg.exec(
    read(
      "../../supabase/migrations/20261219114529_car_revision_services_workflow.sql",
    ),
  );
  await pg.exec(
    read(
      "../../supabase/migrations/20261220034437_car_manual_import_and_revision_editing.sql",
    ),
  );
  await pg.exec(
    read(
      "../../supabase/migrations/20261225194633_car_manual_long_intervals.sql",
    ),
  );
  await pg.exec(read("../../supabase/migrations/20261227011107_car_revision_item_payload_limits.sql"));
}, 60000);
afterAll(async () => pg?.close());
beforeEach(async () => {
  await admin();
  await pg.exec("begin;");
  await pg.query(
    "insert into public.cars(id,user_id,name,current_km) values($1,$2,'Synthetic car',48000),($3,$4,'Other synthetic car',1)",
    [CAR, A, OTHER, B],
  );
  await pg.query(
    "insert into public.car_plan_items(id,car_id,description,interval_km,interval_months,reference_date,reference_km) values($1,$2,'Oil',10000,12,'2026-01-10',40000),($3,$2,'Air',20000,null,'2026-01-10',40000)",
    [PLAN, CAR, PLAN2],
  );
  await actor();
});
afterEach(async () => pg.exec("rollback;reset role;"));
it("records multiple items once, keeps general/item notes and recomputes each selected cycle", async () => {
  const p = payload({
    items: [
      { plan_id: PLAN, description: "Oil", notes: "Oil note" },
      { description: "Tire repair", notes: "One-off" },
    ],
  });
  await save(p);
  await save(p);
  expect(
    (
      await pg.query(
        "select id,amount,service_items,notes from public.car_services",
      )
    ).rows,
  ).toEqual([
    expect.objectContaining({
      amount: "650.00",
      notes: p.notes,
      service_items: expect.arrayContaining([
        expect.objectContaining({ notes: "Oil note" }),
      ]),
    }),
  ]);
  const plans = (
    await pg.query(
      "select id,next_km,next_date::text,last_service_date::text from public.car_plan_status order by description",
    )
  ).rows;
  expect(plans.find((r) => r.id === PLAN)).toMatchObject({
    next_km: 58600,
    next_date: "2027-12-15",
    last_service_date: "2026-12-15",
  });
  expect(plans.find((r) => r.id === PLAN2)).toMatchObject({ next_km: 60000 });
  expect(
    (await pg.query("select public.car_maintenance_overview($1) data", [CAR]))
      .rows[0].data.total,
  ).toBe(650);
});

it("supports 180/360-month maintenance intervals without rewriting existing plans or weakening ownership", async () => {
  expect(
    (
      await pg.query(
        "select interval_months from public.car_plan_items where id=$1",
        [PLAN],
      )
    ).rows[0].interval_months,
  ).toBe(12);
  await pg.query(
    "update public.car_plan_items set interval_months=180,interval_km=240000 where id=$1",
    [PLAN],
  );
  expect(
    (
      await pg.query(
        "select interval_months,next_date::text,next_km from public.car_plan_status where id=$1",
        [PLAN],
      )
    ).rows,
  ).toEqual([
    { interval_months: 180, next_date: "2041-01-10", next_km: 280000 },
  ]);
  await pg.query(
    "update public.car_plan_items set interval_months=360 where id=$1",
    [PLAN],
  );
  for (const months of [0, -1, 361])
    await denied(() =>
      pg.query(
        "update public.car_plan_items set interval_months=$1 where id=$2",
        [months, PLAN],
      ),
    );
  await actor(B);
  await denied(() =>
    pg.query(
      "update public.car_plan_items set interval_months=180 where id=$1 returning id",
      [PLAN],
    ),
  );
  expect(
    (await pg.query("select id from public.car_plan_items where id=$1", [PLAN]))
      .rows,
  ).toEqual([]);
  await actor(A);
  expect(
    (
      await pg.query(
        "select interval_months from public.car_plan_items where id=$1",
        [PLAN],
      )
    ).rows[0].interval_months,
  ).toBe(360);
});
it("rolls back the complete transaction when an item points to another car", async () => {
  await admin();
  await pg.query(
    "insert into public.car_plan_items(id,car_id,description,interval_km) values('30000000-0000-4000-8000-000000000003',$1,'Foreign',10)",
    [OTHER],
  );
  await actor();
  await denied(() =>
    save(
      payload({
        items: [
          { description: "New plan", include_plan: true, interval_km: 100 },
          {
            description: "Foreign",
            plan_id: "30000000-0000-4000-8000-000000000003",
          },
        ],
      }),
    ),
  );
  expect(
    (await pg.query("select id from public.car_services")).rows,
  ).toHaveLength(0);
  expect(
    (await pg.query("select id from public.car_plan_items")).rows,
  ).toHaveLength(2);
});
it("rejects anonymous and unrelated users; READ cannot write and revocation closes shared access", async () => {
  await actor(B);
  await denied(() => save());
  expect(
    (await pg.query("select id from public.car_plan_status")).rows,
  ).toEqual([]);
  await actor();
  await admin();
  await pg.query(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','READ','ACCEPTED'),($1,$2,'c@example.test','WRITE','ACCEPTED')",
    [CAR, A],
  );
  await actor(B);
  expect(
    (await pg.query("select id from public.car_plan_status")).rows,
  ).toHaveLength(2);
  await denied(() => save());
  await actor(C);
  await save();
  expect(
    (await pg.query("select current_km from public.car_plan_status limit 1"))
      .rows[0].current_km,
  ).toBe(48600);
  await admin();
  await pg.query("delete from public.car_shares where car_id=$1", [CAR]);
  await actor(C);
  expect((await pg.query("select id from public.car_services")).rows).toEqual(
    [],
  );
  await pg.exec("reset role;set role anon;set request.jwt.claim.sub='';");
  await denied(() => save());
});
it("uses the actual service date, ignores backdated events for the latest cycle and clamps month ends", async () => {
  await pg.query(
    "insert into public.car_maintenance(car_id,description,km_milestone,service_date,status,updated_at) values($1,'oil',45000,'2026-05-31','DONE','2026-12-31')",
    [CAR],
  );
  expect(
    (
      await pg.query(
        "select next_date::text from public.car_plan_status where id=$1",
        [PLAN],
      )
    ).rows[0].next_date,
  ).toBe("2027-05-31");
  await save();
  await save(
    payload({ date: "2026-02-01", km: 42000 }),
    "40000000-0000-4000-8000-000000000002",
  );
  expect(
    (
      await pg.query(
        "select next_date::text from public.car_plan_status where id=$1",
        [PLAN],
      )
    ).rows[0].next_date,
  ).toBe("2027-12-15");
  await pg.query(
    "update public.car_plan_items set interval_months=2,reference_date=$1,reference_km=0 where id=$2",
    ["2028-12-31", PLAN2],
  );
  expect(
    (
      await pg.query(
        "select next_date::text from public.car_plan_status where id=$1",
        [PLAN2],
      )
    ).rows[0].next_date,
  ).toBe("2029-02-28");
});
it("supports optional recurring one-offs, and editing uses optimistic concurrency without changing attachments", async () => {
  await save(
    payload({
      items: [
        {
          description: "Battery",
          include_plan: true,
          interval_months: 24,
          notes: "Warranty",
        },
      ],
    }),
  );
  const row = (
    await pg.query(
      "select updated_at::text,service_items from public.car_services where id=$1",
      [SERVICE],
    )
  ).rows[0];
  expect(
    (
      await pg.query(
        "select next_date::text from public.car_plan_status where description='Battery'",
      )
    ).rows[0].next_date,
  ).toBe("2028-12-15");
  const edited = payload({
    edit: true,
    expected_updated_at: row.updated_at,
    notes: "Changed general note",
    items: row.service_items,
  });
  await save(edited);
  await save(edited);
  expect(
    (await pg.query("select count(*)::int n from public.car_services")).rows[0]
      .n,
  ).toBe(1);
  await denied(() => save({ ...edited, notes: "Stale edit" }));
  await denied(() =>
    save(
      payload({ amount: "650.001" }),
      "40000000-0000-4000-8000-000000000003",
    ),
  );
});
it("keeps PDF files private and ties service documents to the same car", async () => {
  await save();
  const doc = "50000000-0000-4000-8000-000000000001",
    path = `${CAR}/${doc}.pdf`;
  await pg.query(
    "insert into public.car_documents(id,car_id,service_id,kind,file_name,content_type,size_bytes,storage_path) values($1,$2,$3,'receipt','synthetic.pdf','application/pdf',100,$4)",
    [doc, CAR, SERVICE, path],
  );
  await pg.query(
    "insert into storage.objects(id,bucket_id,name) values('file','car-documents',$1)",
    [path],
  );
  await actor(B);
  expect((await pg.query("select id from public.car_documents")).rows).toEqual(
    [],
  );
  expect((await pg.query("select id from storage.objects")).rows).toEqual([]);
  await actor();
  expect((await pg.query("select id from storage.objects")).rows).toHaveLength(
    1,
  );
  await denied(() =>
    pg.query(
      "update public.car_documents set car_id=$1 where id=$2 returning id",
      [OTHER, doc],
    ),
  );
  await denied(() =>
    pg.query(
      "insert into public.car_documents(car_id,service_id,kind,file_name,content_type,size_bytes,storage_path) values($1,$2,'receipt','bad.pdf','application/pdf',10,'invalid') returning id",
      [OTHER, SERVICE],
    ),
  );
  await admin();
  expect(
    (
      await pg.query(
        "select public from storage.buckets where id='car-documents'",
      )
    ).rows[0].public,
  ).toBe(false);
});
it("claims reminder cycles only for service role and global consent, without replaying completed cycles", async () => {
  await pg.query(
    "update public.car_plan_items set reference_date=current_date-400 where id=$1",
    [PLAN],
  );
  await admin();
  await pg.query(
    "insert into public.push_subscriptions(id,user_id,endpoint) values('60000000-0000-4000-8000-000000000001',$1,'https://example.test/synthetic')",
    [A],
  );
  await actor();
  await denied(() =>
    pg.query("select plan_id from public.car_claim_reminders(current_date,50)"),
  );
  await pg.exec("reset role;set role service_role;");
  const claimed = (
    await pg.query(
      "select plan_id,cycle_key from public.car_claim_reminders(current_date,50)",
    )
  ).rows;
  expect(claimed).toHaveLength(1);
  expect(
    (
      await pg.query(
        "select plan_id from public.car_claim_reminders(current_date,50)",
      )
    ).rows,
  ).toEqual([]);
  await pg.query(
    "update public.car_reminder_deliveries set delivered_at=now()",
  );
  expect(
    (
      await pg.query(
        "select plan_id from public.car_claim_reminders(current_date,50)",
      )
    ).rows,
  ).toEqual([]);
  await admin();
  await pg.query(
    "update public.car_plan_items set interval_months=1 where id=$1",
    [PLAN],
  );
  await pg.query(
    "update public.notification_settings set push_cars_enabled=false where user_id=$1",
    [A],
  );
  // Insert an explicit opt-out because not all fixtures have an account settings row.
  await pg.query(
    "insert into public.notification_settings(user_id,push_cars_enabled) values($1,false) on conflict(user_id) do update set push_cars_enabled=false",
    [A],
  );
  await pg.exec("set role service_role;");
  expect(
    (
      await pg.query(
        "select plan_id from public.car_claim_reminders(current_date,50)",
      )
    ).rows,
  ).toEqual([]);
});
it("restrictive file guards block broad legacy policies, including deletes by READ collaborators", async () => {
  const id = "50000000-0000-4000-8000-000000000005",
    path = `${CAR}/${id}.pdf`;
  await pg.query(
    "insert into public.car_documents(id,car_id,kind,file_name,content_type,size_bytes,storage_path) values($1,$2,'manual','manual.pdf','application/pdf',20,$3)",
    [id, CAR, path],
  );
  await pg.query(
    "insert into storage.objects(id,bucket_id,name) values('file','car-documents',$1)",
    [path],
  );
  await pg.query(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','READ','ACCEPTED')",
    [CAR, A],
  );
  await actor(B);
  expect((await pg.query("select id from storage.objects")).rows).toHaveLength(
    1,
  );
  await denied(() =>
    pg.query("delete from storage.objects where id='file' returning id"),
  );
  await denied(() =>
    pg.query(
      "insert into storage.objects(id,bucket_id,name) values('forged','car-documents',$1) returning id",
      [path],
    ),
  );
  await actor();
  await denied(() =>
    pg.query(
      "update storage.objects set name='forged' where id='file' returning id",
    ),
  );
  await pg.query("delete from public.car_shares where car_id=$1", [CAR]);
  await actor(B);
  expect((await pg.query("select id from storage.objects")).rows).toEqual([]);
});
it("exposes orphan cleanup only to service role and retains ready documents", async () => {
  await denied(() =>
    pg.query(
      "select storage_path from public.car_document_cleanup_candidates(50)",
    ),
  );
  await admin();
  await pg.query(
    "insert into storage.objects(id,bucket_id,name) values('orphan','car-documents','synthetic/orphan.pdf')",
  );
  await pg.exec("set role service_role;");
  expect(
    (
      await pg.query(
        "select storage_path from public.car_document_cleanup_candidates(50)",
      )
    ).rows,
  ).toEqual([{ storage_path: "synthetic/orphan.pdf" }]);
});
it("enforces the plan limit atomically, including optional plans created from a service", async () => {
  await pg.query(
    "insert into public.car_plan_items(car_id,description,interval_km) select $1,'Synthetic '||n,100 from generate_series(1,98) n",
    [CAR],
  );
  await denied(() =>
    save(
      payload({
        items: [
          { description: "Excess", include_plan: true, interval_km: 100 },
        ],
      }),
    ),
  );
  expect(
    (await pg.query("select count(*)::int n from public.car_plan_items"))
      .rows[0].n,
  ).toBe(100);
  expect((await pg.query("select id from public.car_services")).rows).toEqual(
    [],
  );
});
it("links a recurring one-off to the existing maintenance and permits notes on deactivated plans", async () => {
  await save(
    payload({
      kind: "service",
      items: [{ description: "oil", include_plan: true, interval_km: 8000 }],
    }),
  );
  expect(
    (await pg.query("select count(*)::int n from public.car_plan_items"))
      .rows[0].n,
  ).toBe(2);
  const row = (
    await pg.query(
      "select updated_at::text,service_items from public.car_services where id=$1",
      [SERVICE],
    )
  ).rows[0];
  expect(row.service_items[0].plan_id).toBe(PLAN);
  await pg.query("update public.car_plan_items set enabled=false where id=$1", [
    PLAN,
  ]);
  await save(
    payload({
      kind: "service",
      edit: true,
      expected_updated_at: row.updated_at,
      notes: "Later comment",
      items: row.service_items,
    }),
  );
  expect(
    (
      await pg.query("select enabled from public.car_plan_items where id=$1", [
        PLAN,
      ])
    ).rows[0].enabled,
  ).toBe(false);
});

const history = async ({
  car = CAR,
  page = 0,
  search = "",
  kind = "all",
  km = null,
} = {}) =>
  (
    await pg.query(
      "select group_key,source,service_id,km,kind,service_date::text,first_date::text,total_amount,item_count,done_count,pending_count,skipped_count,preview,has_notes from public.car_revision_history($1,$2,$3,$4,$5)",
      [car, page, search, kind, km],
    )
  ).rows;
const legacyRows = (count, km = 60000, date = "2026-12-15") =>
  pg.query(
    `insert into public.car_maintenance(car_id,description,km_milestone,service_date,status,amount,notes)
 select $1,'Synthetic service '||n,$2,$3::date,case when n=1 then 'DONE' else 'PENDING' end,0.10,case when n=1 then 'Preserved comment' end from generate_series(1,$4::integer) n`,
    [CAR, km, date, count],
  );
it("groups the complete old revision before pagination and preserves every item, note and status", async () => {
  await legacyRows(45);
  const before = await pg.query(
    "select id,description,notes,status,amount from public.car_maintenance order by id",
  );
  const rows = await history();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    group_key: "legacy:60000",
    source: "legacy",
    km: 60000,
    item_count: 45,
    done_count: 1,
    pending_count: 44,
    total_amount: "4.50",
    has_notes: true,
  });
  expect(rows[0].preview).toHaveLength(3);
  expect(await history({ page: 1 })).toEqual([]);
  expect(
    (
      await pg.query(
        "select id,description,notes,status,amount from public.car_maintenance order by id",
      )
    ).rows,
  ).toEqual(before.rows);
});
it("searches all historical items and returns the whole matching group, escaping wildcard semantics naturally", async () => {
  await legacyRows(45);
  expect((await history({ search: "  service 45  " }))[0]).toMatchObject({
    item_count: 45,
    pending_count: 44,
  });
  expect(await history({ search: "60000" })).toHaveLength(1);
  expect(await history({ search: "%" })).toEqual([]);
  expect(await history({ search: "_" })).toEqual([]);
  expect(await history({ search: "';drop table public.cars;--" })).toEqual([]);
  expect(await history({ km: 50000 })).toEqual([]);
  expect(await history({ km: 60000 })).toHaveLength(1);
});
it("uses an explicit legacy total once, excludes its pseudo-item and preserves mixed effective service dates", async () => {
  await legacyRows(2);
  await pg.query(
    "insert into public.car_maintenance(car_id,description,km_milestone,service_date,status,amount) values($1,'Custo Total da Revisão',60000,'2026-12-16','DONE',850.10),($1,'Skipped',60000,'2026-12-14','SKIPPED',0)",
    [CAR],
  );
  const row = (await history())[0];
  expect(row).toMatchObject({
    item_count: 3,
    done_count: 1,
    pending_count: 1,
    skipped_count: 1,
    total_amount: "850.10",
    first_date: "2026-12-14",
    service_date: "2026-12-16",
  });
  expect(row.preview).not.toContain("Custo Total da Revisão");
  await pg.query(
    "insert into public.car_maintenance(car_id,description,km_milestone,amount) values($1,'Custo Total da Revisão',70000,9.99)",
    [CAR],
  );
  expect((await history({ km: 70000 }))[0]).toMatchObject({
    item_count: 0,
    total_amount: "9.99",
    preview: [],
  });
});
it("keeps recorded visits independent at the same mileage and searches modern item names and workshop", async () => {
  await legacyRows(2, 48600);
  await save(
    payload({
      items: [
        { description: "New oil", notes: "Oil note" },
        { description: "Air filter" },
      ],
      amount: "650.10",
    }),
  );
  await save(
    payload({ kind: "service", description: "Battery", amount: "99.99" }),
    "40000000-0000-4000-8000-000000000002",
  );
  expect(await history()).toHaveLength(3);
  expect(await history({ kind: "service" })).toHaveLength(1);
  expect(await history({ kind: "revision" })).toHaveLength(2);
  expect((await history({ search: "new OIL" }))[0]).toMatchObject({
    service_id: SERVICE,
    item_count: 2,
    done_count: 2,
    total_amount: "650.10",
    preview: ["New oil", "Air filter"],
    has_notes: true,
  });
  expect(await history({ search: "Synthetic workshop" })).toHaveLength(2);
  expect(await history({ search: "48600" })).toHaveLength(3);
});
it("includes pre-upgrade one-off services without a service_items array entry", async () => {
  await pg.query(
    "insert into public.car_services(car_id,description,km_at_service,service_date,amount,notes) values($1,'Old wash',20000,'2026-01-01',12.34,'Wash note')",
    [CAR],
  );
  expect((await history())[0]).toMatchObject({
    kind: "service",
    item_count: 1,
    done_count: 1,
    preview: ["Old wash"],
    total_amount: "12.34",
    has_notes: true,
  });
});
it("paginates groups deterministically and orders by effective date then mileage with undated history last", async () => {
  await pg.query(
    `insert into public.car_maintenance(car_id,description,km_milestone,service_date,status)
    select $1,'Oil',n*1000,'2026-12-15','DONE' from generate_series(1,25) n`,
    [CAR],
  );
  await legacyRows(1, 99000, null);
  const first = await history(),
    second = await history({ page: 1 });
  expect(first).toHaveLength(21); // 20 cards + sentinel
  expect(first[0].km).toBe(25000);
  expect(second).toHaveLength(6);
  expect(second.at(-1)).toMatchObject({ km: 99000, service_date: null });
  expect(
    new Set([...first.slice(0, 20), ...second].map((r) => r.group_key)).size,
  ).toBe(26);
  await save(payload({ date: "2026-12-16", km: 10 }));
  expect((await history())[0].service_id).toBe(SERVICE);
});
it("protects grouped history from anonymous, foreign, pending and revoked shares while allowing accepted READ", async () => {
  await legacyRows(3);
  await actor(B);
  await denied(() => history());
  await actor(A);
  await pg.query(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','READ','PENDING')",
    [CAR, A],
  );
  await actor(B);
  await denied(() => history());
  await pg.query(
    "update public.car_shares set status='ACCEPTED' where car_id=$1",
    [CAR],
  );
  await actor(B);
  expect((await history())[0].item_count).toBe(3);
  await denied(() => history({ car: OTHER })); // B owns OTHER, so its empty history is allowed
  await admin();
  await pg.query("delete from public.car_shares where car_id=$1", [CAR]);
  await actor(B);
  await denied(() => history());
  await pg.exec("reset role;set role anon;set request.jwt.claim.sub='';");
  await denied(() => history());
});
it("rejects invalid history filters and exposes only an invoker function to authenticated clients", async () => {
  for (const filters of [
    { page: -1 },
    { page: 100001 },
    { page: null },
    { search: "x".repeat(101) },
    { kind: "other" },
    { kind: null },
    { km: -1 },
    { km: 5000001 },
  ])
    await denied(() => history(filters));
  await admin();
  const metadata = (
    await pg.query(
      "select p.prosecdef,has_function_privilege('anon',p.oid,'EXECUTE') anon_access from pg_proc p where p.proname='car_revision_history'",
    )
  ).rows[0];
  expect(metadata).toEqual({ prosecdef: false, anon_access: false });
  const plan = (
    await pg.query(
      "explain select id,description from public.car_maintenance where car_id=$1 and km_milestone=$2 order by description,id limit 21",
      [CAR, 60000],
    )
  ).rows
    .map((x) => x["QUERY PLAN"])
    .join("\n");
  expect(plan).toMatch(/Index|Bitmap/);
});

const candidates = async (source, id = null, km = null, page = 0, car = CAR) =>
  (
    await pg.query(
      "select description from public.car_revision_service_candidates($1,$2,$3,$4,$5)",
      [car, source, id, km, page],
    )
  ).rows;
const addLegacy = async (items, km = 60000, date = "2026-12-15", car = CAR) =>
  pg.query(
    "select public.car_legacy_revision_add_services($1,$2,$3,$4::jsonb) ids",
    [car, km, date, JSON.stringify(items)],
  );
const freshItems = [
  {
    id: "60000000-0000-4000-8000-000000000001",
    description: "Brake fluid",
    notes: "",
  },
  {
    id: "60000000-0000-4000-8000-000000000002",
    description: "Cabin filter",
    notes: "Current note",
  },
];
it("creates one empty revision and appends performed services to that same parent without changing its total or date", async () => {
  await save(payload({ items: [], amount: "850.10" }));
  expect((await history())[0]).toMatchObject({
    service_id: SERVICE,
    item_count: 0,
    done_count: 0,
    preview: [],
    total_amount: "850.10",
  });
  expect(
    (
      await pg.query(
        "select next_km,last_service_date::text from public.car_plan_status where id=$1",
        [PLAN],
      )
    ).rows[0],
  ).toEqual({ next_km: 50000, last_service_date: "2026-01-10" });
  const stamp = (
    await pg.query(
      "select updated_at::text from public.car_services where id=$1",
      [SERVICE],
    )
  ).rows[0].updated_at;
  const p = payload({
    amount: "850.10",
    items: [
      { description: "Oil", notes: "Current oil", match_plan: true },
      { description: "Unplanned wash", notes: "" },
    ],
    edit: true,
    expected_updated_at: stamp,
  });
  await save(p);
  await save(p);
  const row = (
    await pg.query(
      "select id,amount::text,service_date::text,service_items from public.car_services where car_id=$1",
      [CAR],
    )
  ).rows;
  expect(row).toHaveLength(1);
  expect(row[0]).toMatchObject({
    id: SERVICE,
    amount: "850.10",
    service_date: "2026-12-15",
  });
  expect(row[0].service_items).toEqual([
    { plan_id: PLAN, description: "Oil", notes: "Current oil" },
    { plan_id: null, description: "Unplanned wash", notes: "" },
  ]);
  expect(
    (
      await pg.query(
        "select next_km,last_service_date::text from public.car_plan_status where id=$1",
        [PLAN],
      )
    ).rows[0],
  ).toEqual({ next_km: 58600, last_service_date: "2026-12-15" });
  expect((await history())[0].item_count).toBe(2);
  await denied(() =>
    save(
      payload({ kind: "service", items: [] }),
      "40000000-0000-4000-8000-000000000007",
    ),
  );
});
it("matches only active existing plans when asked and never creates or links a one-off implicitly", async () => {
  await save(payload({ items: [{ description: "Oil", notes: "" }] }));
  expect(
    (
      await pg.query(
        "select service_items from public.car_services where id=$1",
        [SERVICE],
      )
    ).rows[0].service_items[0].plan_id,
  ).toBeNull();
  await pg.query("update public.car_plan_items set enabled=false where id=$1", [
    PLAN,
  ]);
  await save(
    payload({
      items: [
        { description: "Oil", match_plan: true },
        { description: "Not a plan", match_plan: true },
      ],
    }),
    "40000000-0000-4000-8000-000000000004",
  );
  expect(
    (
      await pg.query(
        "select service_items from public.car_services where id=$1",
        ["40000000-0000-4000-8000-000000000004"],
      )
    ).rows[0].service_items.every((x) => x.plan_id === null),
  ).toBe(true);
  expect(
    (
      await pg.query("select id from public.car_plan_items where car_id=$1", [
        CAR,
      ])
    ).rows,
  ).toHaveLength(2);
});
it("offers only names of performed services for copying, without old values, dates or comments", async () => {
  await legacyRows(3, 40000, "2026-01-01");
  await pg.query(
    "insert into public.car_maintenance(car_id,description,km_milestone,status,completed,amount,notes) values($1,'Ignored',40000,'SKIPPED',false,100,'Private old note'),($1,'Custo Total da Revisão',40000,'DONE',true,900,'Total note'),($1,'Fallback',40000,null,true,22,'Old fallback note')",
    [CAR],
  );
  await pg.query(
    "insert into public.car_maintenance(car_id,description,km_milestone,status,completed) values($1,' fallback ',40000,'DONE',true),($1,' custo total da revisão ',40000,'DONE',true)",
    [CAR],
  );
  expect(await candidates("legacy", null, 40000)).toEqual([
    { description: "Fallback" },
    { description: "Synthetic service 1" },
  ]);
  await save(
    payload({
      items: [
        { description: "Oil", notes: "Old note" },
        { description: "Brake", notes: "Old brake" },
      ],
      date: "2026-01-01",
      amount: "999.99",
    }),
  );
  expect(await candidates("service", SERVICE)).toEqual([
    { description: "Brake" },
    { description: "Oil" },
  ]);
  expect(await candidates("service", SERVICE, null, 1)).toEqual([]);
});
it("paginates performed legacy names without downloading the history or including pending services", async () => {
  await legacyRows(45, 40000);
  await pg.query(
    "update public.car_maintenance set status='DONE',completed=true where car_id=$1",
    [CAR],
  );
  const first = await candidates("legacy", null, 40000),
    second = await candidates("legacy", null, 40000, 1),
    third = await candidates("legacy", null, 40000, 2);
  expect(first).toHaveLength(21);
  expect(second).toHaveLength(21);
  expect(third).toHaveLength(5);
  expect(
    new Set(
      [...first.slice(0, 20), ...second.slice(0, 20), ...third].map(
        (r) => r.description,
      ),
    ).size,
  ).toBe(45);
});
it("adds a selected batch inside the existing old revision atomically and retries without duplicates", async () => {
  await legacyRows(2);
  const before = (
    await pg.query(
      "select id,description,notes,status,service_date::text,amount::text from public.car_maintenance where car_id=$1 order by id",
      [CAR],
    )
  ).rows;
  await addLegacy(freshItems);
  await addLegacy(freshItems);
  expect(
    (
      await pg.query("select id from public.car_maintenance where car_id=$1", [
        CAR,
      ])
    ).rows,
  ).toHaveLength(4);
  const rows = (
    await pg.query(
      "select id,description,notes,status,completed,amount::text,service_date::text from public.car_maintenance where id=any($1::uuid[]) order by id",
      [freshItems.map((x) => x.id)],
    )
  ).rows;
  expect(rows[0]).toMatchObject({
    description: "Brake fluid",
    notes: null,
    status: "DONE",
    completed: true,
    amount: "0.00",
    service_date: "2026-12-15",
  });
  expect(rows[1]).toMatchObject({
    description: "Cabin filter",
    notes: "Current note",
  });
  expect(
    (
      await pg.query(
        "select id,description,notes,status,service_date::text,amount::text from public.car_maintenance where car_id=$1 and not(id=any($2::uuid[])) order by id",
        [CAR, freshItems.map((x) => x.id)],
      )
    ).rows,
  ).toEqual(before);
  expect((await history())[0]).toMatchObject({
    km: 60000,
    item_count: 4,
    done_count: 3,
    pending_count: 1,
  });
  await pg.query("update public.cars set current_km=50000 where id=$1", [CAR]);
  await addLegacy(freshItems);
  expect(
    (await pg.query("select current_km from public.cars where id=$1", [CAR]))
      .rows[0].current_km,
  ).toBe(50000);
});
it("rejects duplicates, conflicting retries, nonexistent legacy revisions and invalid batches without partial writes", async () => {
  await legacyRows(2);
  await denied(() =>
    addLegacy([
      freshItems[0],
      { ...freshItems[1], description: "  SYNTHETIC SERVICE 1  " },
    ]),
  );
  expect(
    (
      await pg.query("select id from public.car_maintenance where car_id=$1", [
        CAR,
      ])
    ).rows,
  ).toHaveLength(2);
  await addLegacy([freshItems[0]]);
  await denied(() => addLegacy([{ ...freshItems[0], notes: "Changed retry" }]));
  await denied(() => addLegacy(freshItems, 99000));
  for (const batch of [
    [],
    [{}],
    [{ ...freshItems[1], description: "Custo Total da Revisão" }],
    [{ ...freshItems[1], notes: "x".repeat(4001) }],
    [
      freshItems[1],
      { ...freshItems[0], description: freshItems[1].description },
    ],
    Array.from({ length: 31 }, () => freshItems[1]),
  ])
    await denied(() => addLegacy(batch));
  await denied(() => addLegacy(freshItems, 60000, "2201-01-01"));
  expect(
    (
      await pg.query("select id from public.car_maintenance where car_id=$1", [
        CAR,
      ])
    ).rows,
  ).toHaveLength(3);
});
it("authorizes candidate reads separately from writes and keeps both functions invoker-only with no anon access", async () => {
  await legacyRows(2);
  await save();
  await actor(B);
  await denied(() => candidates("legacy", null, 60000));
  await denied(() => addLegacy(freshItems));
  await actor(A);
  await pg.query(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','READ','ACCEPTED')",
    [CAR, A],
  );
  await actor(B);
  expect(await candidates("service", SERVICE)).toEqual([
    { description: "Oil" },
  ]);
  await denied(() => addLegacy(freshItems));
  await actor(A);
  await pg.query(
    "update public.car_shares set permission='WRITE' where car_id=$1",
    [CAR],
  );
  await actor(B);
  await addLegacy(freshItems);
  await actor(A);
  await pg.query("delete from public.car_shares where car_id=$1", [CAR]);
  await actor(B);
  await denied(() => candidates("service", SERVICE));
  await pg.exec("reset role;set role anon;set request.jwt.claim.sub='';");
  await denied(() => candidates("legacy", null, 60000));
  await denied(() => addLegacy(freshItems));
  await admin();
  expect(
    (
      await pg.query(
        "select proname,prosecdef,has_function_privilege('anon',oid,'EXECUTE') anon_execute from pg_proc where proname in ('car_revision_service_candidates','car_legacy_revision_add_services') order by proname",
      )
    ).rows,
  ).toEqual([
    {
      proname: "car_legacy_revision_add_services",
      prosecdef: false,
      anon_execute: false,
    },
    {
      proname: "car_revision_service_candidates",
      prosecdef: false,
      anon_execute: false,
    },
  ]);
});
it("does not expose revisions belonging to another car through the source selector and validates paging", async () => {
  await save();
  for (const args of [
    ["wrong", null, null, 0],
    ["legacy", null, null, 0],
    ["legacy", null, -1, 0],
    ["service", SERVICE, null, -1],
    ["service", SERVICE, null, 100001],
    ["service", null, null, 0],
  ])
    await denied(() => candidates(...args));
  await actor(B);
  await denied(() => candidates("service", SERVICE, null, 0, OTHER));
});

const DOC = "50000000-0000-4000-8000-000000000001";
async function manualDoc(id = DOC, car = CAR) {
  await pg.query(
    "insert into public.car_documents(id,car_id,kind,file_name,storage_path,content_type,size_bytes,ready) values($1::uuid,$2::uuid,'manual','synthetic.pdf',($2::uuid)::text||'/'||($1::uuid)::text||'.pdf','application/pdf',12,true)",
    [id, car],
  );
}
async function financial(km = 60000) {
  return (
    await pg.query("select public.car_legacy_revision_financials($1,$2) data", [
      CAR,
      km,
    ])
  ).rows[0].data;
}
async function setTotal(value, version, km = 60000) {
  return pg.query("select public.car_legacy_revision_set_total($1,$2,$3,$4)", [
    CAR,
    km,
    value,
    version,
  ]);
}
async function claim(
  request = "60000000-0000-4000-8000-000000000001",
  mode = "normal",
  doc = DOC,
  car = CAR,
  language = "pt",
) {
  return (
    await pg.query(
      "select public.car_manual_import_claim($1,$2,$3,$4,$5) data",
      [car, doc, mode, language, request],
    )
  ).rows[0].data;
}
it("keeps financial totals out of every legacy services page and preserves their notes separately", async () => {
  await legacyRows(25);
  await pg.query(
    "insert into public.car_maintenance(car_id,km_milestone,description,amount,notes) values($1,60000,' custo total da revisão ',900.10,'Historical financial note')",
    [CAR],
  );
  const rows = (
    await pg.query(
      "select id,description from public.car_legacy_revision_items($1,60000,0)",
      [CAR],
    )
  ).rows;
  expect(rows).toHaveLength(21);
  expect(
    rows.every((r) => !r.description.toLowerCase().includes("total")),
  ).toBe(true);
  const snapshot = await financial();
  expect(snapshot.amount).toBe("900.10");
  expect(snapshot.notes).toEqual(["Historical financial note"]);
  const overview = (
    await pg.query("select public.car_maintenance_overview($1) data", [CAR])
  ).rows[0].data;
  expect(overview.total).toBe(900.1);
});
it("edits a separate legacy total once, preserves item amounts and detects concurrent edits", async () => {
  await legacyRows(2);
  const snapshot = await financial();
  await setTotal("1234.56", snapshot.version);
  expect((await financial()).amount).toBe("1234.56");
  await denied(() => setTotal("1.00", snapshot.version));
  expect(
    (
      await pg.query(
        "select amount from public.car_maintenance where car_id=$1 and description<>'Custo Total da Revisão'",
        [CAR],
      )
    ).rows,
  ).toHaveLength(2);
  const current = await financial();
  for (const amount of ["-1", "1000000000", "1.001"])
    await denied(() => setTotal(amount, current.version));
});
it("deletes the last old service while retaining its revision identity, date and full financial total", async () => {
  await pg.query(
    "insert into public.car_maintenance(id,car_id,km_milestone,description,amount,service_date,status,completed) values($1,$2,60000,'Oil',234.56,'2026-12-15','DONE',true)",
    [SERVICE, CAR],
  );
  const stamp = (
    await pg.query(
      "select updated_at from public.car_maintenance where id=$1",
      [SERVICE],
    )
  ).rows[0].updated_at;
  await denied(() =>
    pg.query(
      "select public.car_legacy_revision_remove_service($1,60000,$2,$3)",
      [CAR, SERVICE, "2000-01-01"],
    ),
  );
  await pg.query(
    "select public.car_legacy_revision_remove_service($1,60000,$2,$3)",
    [CAR, SERVICE, stamp],
  );
  expect((await financial()).amount).toBe("234.56");
  expect(
    (
      await pg.query(
        "select id from public.car_legacy_revision_items($1,60000,0)",
        [CAR],
      )
    ).rows,
  ).toEqual([]);
  const history = (
    await pg.query(
      "select item_count,total_amount,service_date::text from public.car_revision_history($1,0,'','all',null)",
      [CAR],
    )
  ).rows;
  expect(history).toEqual([
    { item_count: 0, total_amount: "234.56", service_date: "2026-12-15" },
  ]);
  const total = (
    await pg.query(
      "select id,updated_at from public.car_maintenance where car_id=$1",
      [CAR],
    )
  ).rows[0];
  await denied(() =>
    pg.query(
      "select public.car_legacy_revision_remove_service($1,60000,$2,$3)",
      [CAR, total.id, total.updated_at],
    ),
  );
});
it("authorizes legacy financial reads, edits and service deletion for accepted shares and rejects foreign users", async () => {
  await legacyRows(1);
  const snapshot = await financial();
  const row = (
    await pg.query(
      "select id,updated_at from public.car_maintenance where car_id=$1",
      [CAR],
    )
  ).rows[0];
  await actor(B);
  await denied(() => financial());
  await denied(() => setTotal("5", snapshot.version));
  await actor(A);
  await pg.query(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','READ','ACCEPTED')",
    [CAR, A],
  );
  await actor(B);
  expect((await financial()).version).toBe(snapshot.version);
  await denied(() => setTotal("5", snapshot.version));
  await denied(() =>
    pg.query(
      "select public.car_legacy_revision_remove_service($1,60000,$2,$3)",
      [CAR, row.id, row.updated_at],
    ),
  );
  await actor(A);
  await pg.query(
    "update public.car_shares set permission='WRITE' where car_id=$1",
    [CAR],
  );
  await actor(B);
  await setTotal("5", snapshot.version);
  expect((await financial()).amount).toBe("5.00");
});
it("claims extraction atomically, blocks duplicate in-flight work and reuses completed results before charging budget", async () => {
  await manualDoc();
  const first = await claim();
  expect(first).toMatchObject({
    state: "new",
    storage_path: `${CAR}/${DOC}.pdf`,
    size_bytes: 12,
  });
  const another = await claim("60000000-0000-4000-8000-000000000002");
  expect(another.state).toBe("processing");
  expect(another.id).toBe(first.id);
  await admin();
  await pg.query(
    "update public.car_manual_imports set state='completed',result=$2 where id=$1",
    [
      first.id,
      JSON.stringify({
        vehicle_match: true,
        vehicle_note: "Synthetic",
        items: [],
      }),
    ],
  );
  await actor();
  const cached = await claim("60000000-0000-4000-8000-000000000003");
  expect(cached.state).toBe("completed");
  expect(cached.result.items).toEqual([]);
  expect(
    (await pg.query("select id from public.car_manual_imports")).rows,
  ).toHaveLength(1);
  await denied(() =>
    pg.query("update public.car_manual_imports set result='{}' where id=$1", [
      first.id,
    ]),
  );
  await denied(() => claim(first.id, "severe"));
});
it("bounds extraction budgets by user, validates document ownership and refuses READ/revoked access", async () => {
  await manualDoc();
  await actor(B);
  await denied(() => claim());
  await actor(A);
  await pg.query(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','READ','ACCEPTED')",
    [CAR, A],
  );
  await actor(B);
  await denied(() => claim());
  await actor(A);
  for (let i = 1; i <= 3; i++) {
    const job = await claim(`60000000-0000-4000-8000-00000000000${i}`);
    await admin();
    await pg.query(
      "update public.car_manual_imports set state='failed' where id=$1",
      [job.id],
    );
    await actor();
  }
  await denied(() => claim("60000000-0000-4000-8000-000000000004"));
  await denied(() => claim("60000000-0000-4000-8000-000000000005", "wrong"));
  await denied(() =>
    claim("60000000-0000-4000-8000-000000000006", "normal", DOC, OTHER),
  );
});
it("persists exact manual provenance and refuses receipt or cross-car document references", async () => {
  await manualDoc();
  await pg.query(
    "update public.car_plan_items set source_document_id=$2,source_page=8,usage_mode='severe' where id=$1",
    [PLAN, DOC],
  );
  const plan = (
    await pg.query(
      "select source_document_id,usage_mode from public.car_plan_status where id=$1",
      [PLAN],
    )
  ).rows[0];
  expect(plan).toEqual({ source_document_id: DOC, usage_mode: "severe" });
  await denied(() =>
    pg.query(
      "update public.car_plan_items set source_document_id=$2 where id=$1",
      [PLAN2, "50000000-0000-4000-8000-000000000099"],
    ),
  );
  await denied(() =>
    pg.query(
      "update public.car_plan_items set usage_mode='racing' where id=$1",
      [PLAN],
    ),
  );
  const overview = (
    await pg.query("select public.car_maintenance_overview($1) data", [CAR])
  ).rows[0].data;
  expect(overview.plans.find((p) => p.id === PLAN)).toMatchObject({
    source_document_id: DOC,
    source_page: 8,
    usage_mode: "severe",
  });
});

it("enforces the rolling monthly extraction cap and isolates the budget of accepted writers", async () => {
  await manualDoc();
  await admin();
  await pg.query(
    "insert into public.car_manual_imports(id,user_id,car_id,document_id,mode,context,state,created_at) select ('70000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1,$2,$3,'normal','{}','failed',now()-interval '2 days' from generate_series(1,20) n",
    [A, CAR, DOC],
  );
  await actor();
  await denied(() => claim("60000000-0000-4000-8000-000000000021"));
  await admin();
  await pg.query(
    "update public.car_manual_imports set created_at=now()-interval '31 days' where id='70000000-0000-4000-8000-000000000001'",
  );
  await actor();
  expect((await claim("60000000-0000-4000-8000-000000000021")).state).toBe(
    "new",
  );
  await pg.query(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','WRITE','ACCEPTED')",
    [CAR, A],
  );
  await actor(B);
  const writer = await claim("60000000-0000-4000-8000-000000000099");
  expect(writer.state).toBe("new");
  expect(
    (await pg.query("select id from public.car_manual_imports")).rows,
  ).toHaveLength(1);
  await actor(A);
  await pg.query("delete from public.car_shares where car_id=$1", [CAR]);
  await actor(B);
  await denied(() => claim(writer.id));
  expect(
    (await pg.query("select id from public.car_manual_imports")).rows,
  ).toEqual([]);
});
it("keeps all public mutation and import RPCs invoker-only and unreachable by anon, with a narrowly authorized private quota helper", async () => {
  const rows = (
    await pg.query(
      "select p.proname,p.prosecdef,has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('car_legacy_revision_items','car_legacy_revision_financials','car_legacy_revision_set_total','car_legacy_revision_remove_service','car_manual_import_claim')",
    )
  ).rows;
  expect(rows).toHaveLength(5);
  expect(
    rows.every((r) => r.prosecdef === false && r.anon_execute === false),
  ).toBe(true);
  const helper = (
    await pg.query(
      "select p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='pc_security' and p.proname='car_manual_import_claim'",
    )
  ).rows[0];
  expect(helper).toMatchObject({ prosecdef: true, anon_execute: false });
  expect(helper.proconfig).toContain('search_path=""');
  await manualDoc();
  await denied(() =>
    pg.query(
      "insert into public.car_manual_imports(id,user_id,car_id,document_id,mode,context,state) values('60000000-0000-4000-8000-000000000098',$1,$2,$3,'normal','{}','completed')",
      [A, CAR, DOC],
    ),
  );
  await pg.exec("reset role;set role anon;set request.jwt.claim.sub='';");
  await denied(() => claim());
  await denied(() => financial());
});

it("deletes pre-upgrade services with null timestamps while preserving their historical total", async () => {
  await pg.query(
    "insert into public.car_maintenance(id,car_id,km_milestone,description,amount,updated_at) values($1,$2,60000,'Old oil',25.10,null)",
    [SERVICE, CAR],
  );
  await pg.query(
    "select public.car_legacy_revision_remove_service($1,60000,$2,null)",
    [CAR, SERVICE],
  );
  expect((await financial()).amount).toBe("25.10");
  expect(
    (
      await pg.query(
        "select id from public.car_legacy_revision_items($1,60000,0)",
        [CAR],
      )
    ).rows,
  ).toEqual([]);
});

it("saves a complete catalogue with 37 services, preserving idempotency and owner isolation", async () => {
  const p = payload({
    items: Array.from({ length: 37 }, (_, i) => ({
      description: `Catalogue ${i}`,
      notes: "",
    })),
  });
  await save(p);
  await save(p);
  expect(
    (
      await pg.query(
        "select jsonb_array_length(service_items) n from car_services where id=$1",
        [SERVICE],
      )
    ).rows[0].n,
  ).toBe(37);
  await actor(B);
  await denied(() => save(p));
});
it("retains the payload size guard when item count is no longer restricted", async () => {
  await denied(() =>
    save(
      payload({
        items: Array.from({ length: 37 }, (_, i) => ({
          description: `Catalogue ${i}`,
          notes: "x".repeat(4000),
        })),
      }),
    ),
  );
  expect(
    (await pg.query("select count(*)::integer n from car_services")).rows[0].n,
  ).toBe(0);
});
it("adds 37 services to a legacy revision with the existing transaction and retry ids", async () => {
  await pg.query(
    "insert into car_maintenance(car_id,km_milestone,description,amount) values($1,50000,'Existing',0)",
    [CAR],
  );
  const items = Array.from({ length: 37 }, (_, i) => ({
    id: `60000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    description: `Catalogue ${i}`,
    notes: "",
  }));
  await pg.query(
    "select car_legacy_revision_add_services($1,50000,$2,$3::jsonb)",
    [CAR, "2026-12-20", JSON.stringify(items)],
  );
  await pg.query(
    "select car_legacy_revision_add_services($1,50000,$2,$3::jsonb)",
    [CAR, "2026-12-20", JSON.stringify(items)],
  );
  expect(
    (
      await pg.query(
        "select count(*)::integer n from car_maintenance where car_id=$1 and km_milestone=50000",
        [CAR],
      )
    ).rows[0].n,
  ).toBe(38);
});
