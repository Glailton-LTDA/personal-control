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
      /auth|permission|row-level|immutable|invalid|conflict|violates|foreign|check|unique|limit/i,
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
