import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Open supplier bills on the business's own Google Calendar, in the database:
 *   - only owners and admins name the calendar, ask for a run or read how it
 *     went, and only in their own workspace;
 *   - runs go only to workspaces with a calendar named and Google Calendar
 *     connected, once until finished;
 *   - what a run wrote, marked paid and took off is kept, and a run for a
 *     calendar changed meanwhile writes nothing about events;
 *   - a different calendar forgets the earlier one's events.
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let mel: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;

const CAL = "c_bills@group.calendar.google.com";
const SUP = "6f1c2d3e-4a5b-4c6d-8e7f-90a1b2c3d4e5";
const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

async function tenantFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}

const connect = (tenant: string, owner: User) =>
  service(
    "select public.save_connection($1, 'google_calendar', 'studio@group.calendar.google.com', 'Studio', '{}'::text[], $2::jsonb, $3, $4::jsonb)",
    [
      tenant,
      JSON.stringify({ access_token: '{"type":"service_account"}' }),
      owner.id,
      JSON.stringify({ client_email: "robot@example.iam.gserviceaccount.com" }),
    ],
  );

const written = (day: string, id = `b${SUP.replace(/-/g, "")}${day.replace(/-/g, "")}`) => ({
  key: `${SUP}:${day}`,
  supplier_id: SUP,
  pay_day: day,
  event_id: id,
  fingerprint: "a".repeat(64),
  title: "Mill due - $10.00",
});

const finish = (
  tenant: string,
  calendar: string,
  w: unknown[],
  settled: unknown[],
  removed: string[],
  problem = "",
) =>
  service(
    "select public.finish_bills_calendar_sync($1, $2, $3::jsonb, $4::jsonb, $5::text[], $6, '{}'::jsonb)",
    [tenant, calendar, JSON.stringify(w), JSON.stringify(settled), removed, problem],
  );

const events = (tenant: string) =>
  service<{ event_key: string; title: string; settled_at: string | null }>(
    "select event_key, title, settled_at from public.stock_bill_calendar_events where tenant_id = $1 order by event_key",
    [tenant],
  );

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  mel = { id: await createUser(db, "mel@a.test"), email: "mel@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, mel.id],
  );
});

describe("bills on the calendar", () => {
  it("is named only by owners and admins of the workspace, and checked", async () => {
    await expect(
      as(mel, "select public.set_bills_calendar($1, $2)", [tenantA, CAL]),
    ).rejects.toThrow(/owners and admins/);
    await expect(
      as(bob, "select public.set_bills_calendar($1, $2)", [tenantA, CAL]),
    ).rejects.toThrow();
    await expect(
      as(alice, "select public.set_bills_calendar($1, $2)", [tenantA, "not a calendar"]),
    ).rejects.toThrow(/calendar id/);
    await as(alice, "select public.set_bills_calendar($1, $2)", [tenantA, CAL]);
    expect(
      await as(alice, "select calendar_id from public.stock_bill_calendars where tenant_id = $1", [
        tenantA,
      ]),
    ).toEqual([{ calendar_id: CAL }]);
  });

  it("is handed to the worker only with Google Calendar connected, once until finished", async () => {
    expect(await service("select * from public.claim_bills_calendar_syncs(10)")).toEqual([]);
    await connect(tenantA, alice);
    const first = await service<{ tenant_id: string; calendar_id: string; currency: string }>(
      "select * from public.claim_bills_calendar_syncs(10)",
    );
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ tenant_id: tenantA, calendar_id: CAL, currency: "USD" });
    expect(await service("select * from public.claim_bills_calendar_syncs(10)")).toEqual([]);
  });

  it("keeps what a run wrote, marked paid and took off", async () => {
    await finish(tenantA, CAL, [written("2027-01-08"), written("2027-01-15")], [], []);
    expect((await events(tenantA)).map((e) => e.event_key)).toEqual([
      `${SUP}:2027-01-08`,
      `${SUP}:2027-01-15`,
    ]);
    await finish(
      tenantA,
      CAL,
      [],
      [{ key: `${SUP}:2027-01-08`, title: "✓ Paid · Mill due - $10.00" }],
      [`${SUP}:2027-01-15`],
    );
    const rows = await events(tenantA);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("✓ Paid · Mill due - $10.00");
    expect(rows[0].settled_at).not.toBeNull();
    const run = await service<{ claimed_at: string | null; problem: string }>(
      "select claimed_at, problem from public.stock_bill_calendars where tenant_id = $1",
      [tenantA],
    );
    expect(run[0]).toEqual({ claimed_at: null, problem: "" });
  });

  it("writes nothing about events for a calendar changed while the run went", async () => {
    await finish(tenantA, "other@group.calendar.google.com", [written("2027-02-05")], [], [], "x");
    expect(await events(tenantA)).toHaveLength(1);
  });

  it("can be read only by owners and admins of the workspace", async () => {
    expect(
      await as(mel, "select * from public.stock_bill_calendar_events where tenant_id = $1", [
        tenantA,
      ]),
    ).toEqual([]);
    expect(
      await as(mel, "select * from public.stock_bill_calendars where tenant_id = $1", [tenantA]),
    ).toEqual([]);
    expect(
      await as(bob, "select * from public.stock_bill_calendar_events where tenant_id = $1", [
        tenantA,
      ]),
    ).toEqual([]);
    expect(
      await as(bob, "select * from public.stock_bill_calendars where tenant_id = $1", [tenantA]),
    ).toEqual([]);
    expect(
      await as(
        alice,
        "select event_key from public.stock_bill_calendar_events where tenant_id = $1",
        [tenantA],
      ),
    ).toHaveLength(1);
    await expect(
      asAnon(db, (tx) => tx.query("select * from public.stock_bill_calendars")),
    ).rejects.toThrow();
  });

  it("keeps the worker's functions to the worker", async () => {
    await expect(
      as(alice, "select * from public.claim_bills_calendar_syncs(10)"),
    ).rejects.toThrow();
    await expect(
      as(alice, "select public.finish_bills_calendar_sync($1, $2, '[]', '[]', '{}', '', '{}')", [
        tenantA,
        CAL,
      ]),
    ).rejects.toThrow();
    await expect(
      as(
        alice,
        "insert into public.stock_bill_calendar_events (tenant_id, event_key, supplier_id, pay_day, event_id, fingerprint) values ($1, 'k:1', $2, '2027-01-01', 'abcdef', $3)",
        [tenantA, SUP, "a".repeat(64)],
      ),
    ).rejects.toThrow();
  });

  it("asks for a run sooner only for owners and admins with a calendar named", async () => {
    await expect(
      as(mel, "select public.request_bills_calendar_sync($1)", [tenantA]),
    ).rejects.toThrow();
    expect(
      await as<{ ok: boolean }>(alice, "select public.request_bills_calendar_sync($1) as ok", [
        tenantA,
      ]),
    ).toEqual([{ ok: true }]);
    expect(
      await as<{ ok: boolean }>(bob, "select public.request_bills_calendar_sync($1) as ok", [
        tenantB,
      ]),
    ).toEqual([{ ok: false }]);
  });

  it("forgets the earlier calendar's events when another is named, and stops when emptied", async () => {
    await as(alice, "select public.set_bills_calendar($1, $2)", [
      tenantA,
      "other@group.calendar.google.com",
    ]);
    expect(await events(tenantA)).toEqual([]);
    await as(alice, "select public.set_bills_calendar($1, '')", [tenantA]);
    expect(await service("select * from public.claim_bills_calendar_syncs(10)")).toEqual([]);
  });
});
