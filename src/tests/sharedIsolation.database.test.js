// @vitest-environment node
import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const A = "10000000-0000-4000-8000-000000000001",
  B = "10000000-0000-4000-8000-000000000002",
  C = "10000000-0000-4000-8000-000000000003";
const R = "20000000-0000-4000-8000-000000000001",
  D = "30000000-0000-4000-8000-000000000001";
let pg;
const asUser = (id = A) =>
  pg.exec(
    `set role authenticated; set request.jwt.claim.sub='${id}'; set request.jwt.claim.email='${id === A ? "a" : id === B ? "b" : "c"}@example.test';`,
  );
const admin = () => pg.exec("reset role;");
async function denied(sql, args = []) {
  await pg.exec("savepoint denial;");
  try {
    const r = await pg.query(sql, args);
    expect(r.rows).toEqual([]);
  } catch (e) {
    expect(e.message).toMatch(
      /AUTH_REQUIRED|not_authorized|immutable|row-level security|permission denied|owner_required/,
    );
  } finally {
    await pg.exec("rollback to savepoint denial;");
  }
}
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
 create table auth.users(id uuid primary key,email text);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('email',current_setting('request.jwt.claim.email',true))$$;
 create function auth.email() returns text language sql stable as $$select current_setting('request.jwt.claim.email',true)$$;
 create function public.uuid_generate_v4() returns uuid language sql as $$select gen_random_uuid()$$;
 grant usage on schema auth to anon,authenticated;
 insert into auth.users values('${A}','a@example.test'),('${B}','b@example.test'),('${C}','c@example.test');`);
  const base = read(
    "../../supabase/migrations/20200101000000_baseline_schema.sql",
  ).replace(
    'create extension if not exists "uuid-ossp" with schema extensions;',
    "",
  );
  await pg.exec(base);
  await pg.exec(
    read("../../supabase/migrations/20260816_create_car_services.sql"),
  );
  await pg.exec(
    "grant select,insert,update,delete on public.car_services to authenticated;",
  );
  await pg.exec(`create schema storage; create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$; create table storage.objects(id text primary key,bucket_id text,name text,owner uuid);
 alter table storage.objects enable row level security; grant usage on schema storage to authenticated;
 grant select,insert,update,delete on storage.objects to authenticated;
 create policy legacy_all on storage.objects to authenticated using(true) with check(true);`);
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
  await pg.exec(read("../../supabase/migrations/20261223230901_markdown_insert_returning_read_policies.sql"));
  await pg.exec(read("../../supabase/migrations/20261223230901_markdown_insert_returning_read_policies.sql")); // repeatable policy definitions
}, 60000);
afterAll(async () => pg?.close());
beforeEach(async () => pg.exec("begin;"));
afterEach(async () => pg.exec("rollback;reset role;"));
const roots = [
  ["trip", "trips", "title", "trip_shares", "trip_id"],
  ["list", "custom_lists", "name", "custom_list_shares", "list_id"],
  [
    "notebook",
    "markdown_notebooks",
    "name",
    "markdown_notebook_shares",
    "notebook_id",
  ],
  ["note", "markdown_notes", "title", "markdown_note_shares", "note_id"],
];
async function seed(table, label, shares, key) {
  await pg.query(
    `insert into public.${table}(id,user_id,${label}) values($1,$2,'Private')`,
    [R, A],
  );
  const fields =
    shares.startsWith("markdown") || shares === "custom_list_shares"
      ? ",shared_by_email"
      : "";
  for (const [mail, perm] of [
    ["b@example.test", "READ"],
    ["c@example.test", "WRITE"],
  ]) {
    await pg.query(
      `insert into public.${shares}(${key},shared_by,shared_with_email,permission${fields}) values($1,$2,$3,$4${fields ? ",'a@example.test'" : ""})`,
      [R, A, mail, perm],
    );
  }
}
for (const [kind, table, label, shares, key] of roots) {
  it(`${kind}: READ sees data but cannot write; WRITE edits without stealing ownership; revocation closes access`, async () => {
    await seed(table, label, shares, key);
    await asUser(B);
    expect(
      (await pg.query(`select ${label} from public.${table} where id=$1`, [R]))
        .rows,
    ).toHaveLength(1);
    await denied(
      `update public.${table} set ${label}='bad' where id=$1 returning id`,
      [R],
    );
    await denied(`delete from public.${table} where id=$1 returning id`, [R]);
    await asUser(C);
    expect(
      (
        await pg.query(
          `update public.${table} set ${label}='edited' where id=$1 returning id`,
          [R],
        )
      ).rows,
    ).toHaveLength(1);
    if (kind !== "note") {
      await pg.query(`update public.${table} set user_id=$1 where id=$2 returning id`, [C, R]);
      expect((await pg.query(`select user_id from public.${table} where id=$1`, [R])).rows[0].user_id).toBe(A);
      expect((await pg.query("select pc_security.resource_access($1,$2,'owner') as owns", [kind,R])).rows[0].owns).toBe(false);
    } else {
      await pg.query(
        "update public.markdown_notes set user_id=$1 where id=$2",
        [C, R],
      );
      expect(
        (
          await pg.query(
            "select user_id from public.markdown_notes where id=$1",
            [R],
          )
        ).rows[0].user_id,
      ).toBe(A);
    }
    await admin();
    await pg.query(`delete from public.${shares} where ${key}=$1`, [R]);
    await asUser(C);
    expect(
      (await pg.query(`select id from public.${table} where id=$1`, [R])).rows,
    ).toEqual([]);
  });
  it(`${kind}: only the actual owner can create invitations`, async () => {
    await seed(table, label, shares, key);
    await asUser(B);
    const fields =
      shares.startsWith("markdown") || shares === "custom_list_shares"
        ? ",shared_by_email"
        : "";
    await denied(
      `insert into public.${shares}(${key},shared_by,shared_with_email,permission${fields}) values($1,$2,'x@example.test','WRITE'${fields ? ",'b@example.test'" : ""}) returning id`,
      [R, B],
    );
  });
}
it("car invitee may accept/reject but cannot promote READ to WRITE or forge a car", async () => {
  await pg.query(
    "insert into public.cars(id,user_id,name) values($1,$2,'Private')",
    [R, A],
  );
  await pg.query(
    "insert into public.car_shares(id,car_id,shared_by,shared_with_email,permission) values($1,$2,$3,'b@example.test','READ')",
    [D, R, A],
  );
  await asUser(B);
  await pg.query("update public.car_shares set status='ACCEPTED' where id=$1", [
    D,
  ]);
  await denied(
    "update public.car_shares set permission='WRITE' where id=$1 returning id",
    [D],
  );
  await denied(
    "insert into public.car_shares(car_id,shared_by,shared_with_email,permission) values($1,$2,'x@example.test','WRITE') returning id",
    [R, B],
  );
});
it.each(["car_maintenance", "car_services"])(
  "%s: READ cannot remove or edit logs; accepted WRITE can",
  async (table) => {
    await pg.query(
      "insert into public.cars(id,user_id,name) values($1,$2,'Private')",
      [R, A],
    );
    await pg.query(
      "insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'b@example.test','READ','ACCEPTED'),($1,$2,'c@example.test','WRITE','ACCEPTED')",
      [R, A],
    );
    const extra =
      table === "car_maintenance" ? ",km_milestone" : ",service_date";
    await pg.query(
      `insert into public.${table}(id,car_id,description${extra}) values($1,$2,'Log'${table === "car_maintenance" ? ",1000" : ",current_date"})`,
      [D, R],
    );
    await asUser(B);
    expect(
      (await pg.query(`select id from public.${table}`)).rows,
    ).toHaveLength(1);
    await denied(`delete from public.${table} where id=$1 returning id`, [D]);
    await denied(
      `update public.${table} set description='bad' where id=$1 returning id`,
      [D],
    );
    await asUser(C);
    expect(
      (
        await pg.query(
          `update public.${table} set description='ok' where id=$1 returning id`,
          [D],
        )
      ).rows,
    ).toHaveLength(1);
    await asUser(A);
    await pg.query(
      "update public.car_shares set status='REJECTED' where shared_with_email='c@example.test'",
    );
    await asUser(C);
    expect((await pg.query(`select id from public.${table}`)).rows).toEqual([]);
  },
);
it("list child authors cannot bypass revoked parent access or move an item into a foreign list", async () => {
  await seed("custom_lists", "name", "custom_list_shares", "list_id");
  await pg.query(
    "insert into public.custom_lists(id,user_id,name) values($1,$2,'Foreign')",
    [D, B],
  );
  await pg.query(
    "insert into public.custom_list_items(id,list_id,user_id,content) values($1,$2,$3,$4)",
    [D, R, C, "Item"],
  );
  await asUser(C);
  await denied(
    "update public.custom_list_items set list_id=$1 where id=$2 returning id",
    [D, D],
  );
  await admin();
  await pg.query(
    "delete from public.custom_list_shares where shared_with_email='c@example.test'",
  );
  await asUser(C);
  expect(
    (await pg.query("select id from public.custom_list_items")).rows,
  ).toEqual([]);
});

it.each(["trip_expenses", "trip_itinerary", "trip_checklists"])(
  "%s: parent access controls insertion, editing and revocation",
  async (table) => {
    await seed("trips", "title", "trip_shares", "trip_id");
    await asUser(B);
    const columns =
      table === "trip_expenses"
        ? "amount,date"
        : table === "trip_itinerary"
          ? "day"
          : "title";
    const values =
      table === "trip_expenses"
        ? "1,current_date"
        : table === "trip_itinerary"
          ? "'1'"
          : "'Checklist'";
    const sql = `insert into public.${table}(id,trip_id,user_id,${columns}) values($1,$2,$3,${values}) returning id`;
    await denied(sql, [D, R, B]);
    await asUser(C);
    expect((await pg.query(sql, [D, R, C])).rows).toHaveLength(1);
    await admin();
    await pg.query(
      "delete from public.trip_shares where shared_with_email='c@example.test'",
    );
    await asUser(C);
    expect((await pg.query(`select id from public.${table}`)).rows).toEqual([]);
  },
);
it("returns a newly created notebook to its authenticated owner in the same statement", async () => {
  await asUser(A);
  const result = await pg.query(
    "insert into public.markdown_notebooks(id,user_id,name) values($1,$2,'Synthetic notebook') returning id,user_id,name",
    [R,A],
  );
  expect(result.rows).toEqual([{id:R,user_id:A,name:'Synthetic notebook'}]);
});
it("returns a newly created note in an owned notebook in the same statement", async () => {
  await pg.query("insert into public.markdown_notebooks(id,user_id,name) values($1,$2,'Synthetic notebook')", [R,A]);
  await asUser(A);
  const result = await pg.query(
    "insert into public.markdown_notes(id,user_id,notebook_id,title,content) values($1,$2,$3,'','') returning id,user_id,notebook_id,title,content",
    [D,A,R],
  );
  expect(result.rows).toEqual([{id:D,user_id:A,notebook_id:R,title:'',content:''}]);
});
it("a shared notebook writer can create and receive a note but loses access on revocation", async () => {
  await seed('markdown_notebooks','name','markdown_notebook_shares','notebook_id');
  await asUser(C);
  const result = await pg.query(
    "insert into public.markdown_notes(id,user_id,notebook_id,title) values($1,$2,$3,'Synthetic note') returning id,user_id,notebook_id",
    [D,C,R],
  );
  expect(result.rows).toEqual([{id:D,user_id:C,notebook_id:R}]);
  await admin();
  await pg.query("delete from public.markdown_notebook_shares where shared_with_email='c@example.test'");
  await asUser(C);
  expect((await pg.query('select id from public.markdown_notes where id=$1',[D])).rows).toEqual([]);
  await denied("update public.markdown_notes set title='Hidden' where id=$1 returning id",[D]);
});
it("READ-only recipients and outsiders cannot create notes in a notebook", async () => {
  await seed('markdown_notebooks','name','markdown_notebook_shares','notebook_id');
  await asUser(B);
  await denied("insert into public.markdown_notes(id,user_id,notebook_id,title) values($1,$2,$3,'Denied') returning id",[D,B,R]);
  await asUser(C);
  await denied("insert into public.markdown_notebooks(id,user_id,name) values($1,$2,'Spoofed') returning id",[D,A]);
  await denied("insert into public.markdown_notes(id,user_id,notebook_id,title) values($1,$2,$3,'Spoofed') returning id",[D,A,R]);
  await admin();
  await pg.query("delete from public.markdown_notebook_shares where shared_with_email='c@example.test'");
  await asUser(C);
  await denied("insert into public.markdown_notes(id,user_id,notebook_id,title) values($1,$2,$3,'Denied') returning id",[D,C,R]);
});
it("returns a standalone note to its authenticated author", async () => {
  await asUser(A);
  const result = await pg.query(
    "insert into public.markdown_notes(id,user_id,title) values($1,$2,'Standalone') returning id,user_id,notebook_id",
    [D,A],
  );
  expect(result.rows).toEqual([{id:D,user_id:A,notebook_id:null}]);
});
it.each(['anon','authenticated'])("%s without a session cannot create notebooks or notes", async (role) => {
  await pg.exec(`set role ${role}; set request.jwt.claim.sub=''; set request.jwt.claim.email='';`);
  await denied("insert into public.markdown_notebooks(id,user_id,name) values($1,$2,'Denied') returning id",[R,A]);
  await denied("insert into public.markdown_notes(id,user_id,title) values($1,$2,'Denied') returning id",[D,A]);
});
it("direct note grants do not let a writer move it to a foreign notebook", async () => {
  await seed("markdown_notes", "title", "markdown_note_shares", "note_id");
  await pg.query(
    "insert into public.markdown_notebooks(id,user_id,name) values($1,$2,'Foreign')",
    [D, B],
  );
  await asUser(C);
  await denied(
    "update public.markdown_notes set notebook_id=$1 where id=$2 returning id",
    [D, R],
  );
});
it("a note author loses inherited access when its notebook share is revoked", async () => {
  await seed(
    "markdown_notebooks",
    "name",
    "markdown_notebook_shares",
    "notebook_id",
  );
  await pg.query(
    "insert into public.markdown_notes(id,user_id,notebook_id,title) values($1,$2,$3,'Note')",
    [D, C, R],
  );
  await asUser(C);
  expect(
    (await pg.query("select id from public.markdown_notes")).rows,
  ).toHaveLength(1);
  await admin();
  await pg.query(
    "delete from public.markdown_notebook_shares where shared_with_email='c@example.test'",
  );
  await asUser(C);
  expect((await pg.query("select id from public.markdown_notes")).rows).toEqual(
    [],
  );
});
it("trip receipt access follows READ/WRITE and revocation, even for the object uploader", async () => {
  await seed("trips", "title", "trip_shares", "trip_id");
  await pg.query(
    "insert into storage.objects values('receipt','trip-documents',$1,$2)",
    [`receipts/${R}/test.pdf`, C],
  );
  await asUser(B);
  expect((await pg.query("select id from storage.objects")).rows).toHaveLength(
    1,
  );
  await denied(
    "insert into storage.objects values('bad','trip-documents',$1,$2) returning id",
    [`receipts/${R}/bad.pdf`, B],
  );
  await asUser(C);
  expect(
    (
      await pg.query(
        "insert into storage.objects values('ok','trip-documents',$1,$2) returning id",
        [`receipts/${R}/ok.pdf`, C],
      )
    ).rows,
  ).toHaveLength(1);
  await admin();
  await pg.query(
    "delete from public.trip_shares where shared_with_email='c@example.test'",
  );
  await asUser(C);
  expect((await pg.query("select id from storage.objects")).rows).toEqual([]);
});
it("foreign financial and song references are rejected before writing", async () => {
  await pg.query(
    "insert into public.investment_accounts(id,user_id,name) values($1,$2,'Other')",
    [R, B],
  );
  await pg.query(
    "insert into public.music_songs(id,user_id,title,type) values($1,$2,'Other','cifra')",
    [R, B],
  );
  await asUser(A);
  await denied(
    "insert into public.investment_records(user_id,account_id,record_date) values($1,$2,current_date) returning id",
    [A, R],
  );
  await denied(
    "insert into public.music_annotations(user_id,song_id,data) values($1,$2,'{}') returning id",
    [A, R],
  );
});
it("anonymous callers cannot execute private authorization helpers", async () => {
  await pg.exec("set role anon;");
  await denied("select pc_security.resource_access('trip',$1,'read')", [R]);
});

it("legitimate own references remain writable after both security migrations", async () => {
  await pg.query(
    "insert into public.investment_accounts(id,user_id,name) values($1,$2,'Own')",
    [R, A],
  );
  await pg.query(
    "insert into public.music_songs(id,user_id,title,type) values($1,$2,'Own','cifra')",
    [R, A],
  );
  await asUser(A);
  expect(
    (
      await pg.query(
        "insert into public.investment_records(user_id,account_id,record_date) values($1,$2,current_date) returning id",
        [A, R],
      )
    ).rows,
  ).toHaveLength(1);
  expect(
    (
      await pg.query(
        "insert into public.music_annotations(user_id,song_id,data) values($1,$2,'{}') returning id",
        [A, R],
      )
    ).rows,
  ).toHaveLength(1);
});

it("a revoked car invitation cannot be reaccepted by its former recipient", async () => {
  await pg.query(
    "insert into public.cars(id,user_id,name) values($1,$2,'Private')",
    [R, A],
  );
  await pg.query(
    "insert into public.car_shares(id,car_id,shared_by,shared_with_email,permission,status) values($1,$2,$3,'b@example.test','WRITE','REJECTED')",
    [D, R, A],
  );
  await asUser(B);
  await denied(
    "update public.car_shares set status='ACCEPTED' where id=$1 returning id",
    [D],
  );
});
it("share attribution uses the signed-in sender instead of editable email text", async () => {
  await pg.query(
    "insert into public.custom_lists(id,user_id,name) values($1,$2,'Own')",
    [R, A],
  );
  await asUser(A);
  const result = await pg.query(
    "insert into public.custom_list_shares(list_id,shared_by,shared_by_email,shared_with_email,permission) values($1,$2,'forged@example.test','b@example.test','READ') returning shared_by_email",
    [R, A],
  );
  expect(result.rows[0].shared_by_email).toBe("a@example.test");
});

it('historical forged invitations cannot expose a car summary',async()=>{
 await pg.query("insert into public.cars(id,user_id,name) values($1,$2,'Private')",[R,A]);
 await pg.query("insert into public.car_shares(car_id,shared_by,shared_with_email,permission,status) values($1,$2,'c@example.test','WRITE','ACCEPTED')",[R,B]);
 await asUser(C);expect((await pg.query('select id from public.cars')).rows).toEqual([]);
});
