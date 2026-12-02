import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * A workspace's own Google Calendar, in the database:
 *   - which event we made for which date, and how runs went, read only by
 *     the workspace's own team, and written only by the worker's functions;
 *   - runs handed out only to workspaces with a connected calendar, once;
 *   - a date's places as every page counts them, and events for dates that
 *     were cancelled or removed handed back to be taken off;
 *   - "Sync now" for managers only.
 */
type User = { id: string; email: string };
type Row = {
  session_id: string;
  taken: number;
  capacity: number;
  seats_left: number;
  cancelled: boolean;
  event_id: string | null;
  gone: boolean;
};

let db: PGlite;
let alice: User; // owner of A
let mel: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;

const soon = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const hex = (id: string) => id.replace(/-/g, "");

async function tenantFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}

async function workshopDate(owner: User, tenant: string, hours: number) {
  const s = await as<{ id: string }>(
    owner,
    "select public.save_service($1, null, 'workshop', 'Rug basics', '', 120, 0, 8, true) as id",
    [tenant],
  );
  const d = await as<{ id: string }>(owner, "select public.add_session($1, $2, null) as id", [
    s[0].id,
    soon(hours),
  ]);
  return d[0].id;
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

const window = (tenant: string) =>
  service<Row>(
    "select * from public.calendar_sessions($1, now() - interval '1 day', now() + interval '183 days')",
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

describe("Google Calendar runs", () => {
  it("are handed out only to workspaces with a connected calendar, once until finished", async () => {
    await workshopDate(alice, tenantA, 48);
    expect(await service("select * from public.claim_calendar_syncs(10)")).toEqual([]);
    await connect(tenantA, alice);
    const first = await service<{ tenant_id: string; timezone: string }>(
      "select * from public.claim_calendar_syncs(10)",
    );
    expect(first.map((r) => r.tenant_id)).toEqual([tenantA]);
    expect(first[0].timezone).toBe("America/New_York");
    expect(await service("select * from public.claim_calendar_syncs(10)")).toEqual([]);
  });

  it("gives each date its places, and hands back events for cancelled and removed dates", async () => {
    const kept = await workshopDate(alice, tenantA, 72);
    const cancelled = await workshopDate(alice, tenantA, 96);
    const removed = await workshopDate(alice, tenantA, 120);
    await service(
      "select public.finish_calendar_sync($1, $2::jsonb, '{}'::uuid[], '', '{\"created\":3}'::jsonb)",
      [
        tenantA,
        JSON.stringify(
          [kept, cancelled, removed].map((id) => ({
            session_id: id,
            event_id: hex(id),
            fingerprint: "a".repeat(64),
          })),
        ),
      ],
    );
    await as(alice, "select public.cancel_session($1)", [cancelled]);
    await as(alice, "select public.delete_session($1)", [removed]);

    const rows = await window(tenantA);
    const byId = new Map(rows.map((r) => [r.session_id, r]));
    expect(byId.get(kept)).toMatchObject({
      taken: 0,
      capacity: 8,
      seats_left: 8,
      event_id: hex(kept),
      gone: false,
    });
    expect(byId.get(cancelled)).toMatchObject({ cancelled: true, event_id: hex(cancelled) });
    expect(byId.get(removed)).toMatchObject({ gone: true, event_id: hex(removed) });

    await service(
      "select public.finish_calendar_sync($1, '[]'::jsonb, $2::uuid[], 'Google said no', '{}'::jsonb)",
      [tenantA, [cancelled, removed]],
    );
    const left = await service<{ session_id: string }>(
      "select session_id from public.booking_calendar_events where tenant_id = $1",
      [tenantA],
    );
    expect(left.map((r) => r.session_id)).toEqual([kept]);
    const run = await as<{ problem: string; ok_at: string | null; due_at: string }>(
      alice,
      "select problem, ok_at, due_at from public.booking_calendar_runs",
    );
    expect(run[0].problem).toBe("Google said no");
    expect(run[0].ok_at).not.toBeNull();
    expect(Date.parse(run[0].due_at)).toBeGreaterThan(Date.now() + 10 * 60_000);
  });

  it("lets a manager, and only a manager, ask for a run now", async () => {
    expect(
      await as<{ ok: boolean }>(alice, "select public.request_calendar_sync($1) as ok", [tenantA]),
    ).toEqual([{ ok: true }]);
    const due = await service<{ due: boolean }>(
      "select due_at <= now() as due from public.booking_calendar_runs where tenant_id = $1",
      [tenantA],
    );
    expect(due[0].due).toBe(true);
    await expect(as(mel, "select public.request_calendar_sync($1)", [tenantA])).rejects.toThrow();
    await expect(as(bob, "select public.request_calendar_sync($1)", [tenantA])).rejects.toThrow();
    // Not connected: nothing to ask for.
    expect(
      await as<{ ok: boolean }>(bob, "select public.request_calendar_sync($1) as ok", [tenantB]),
    ).toEqual([{ ok: false }]);
  });
});

describe("who can see and change it", () => {
  it("shows a workspace's calendar records to its own team only", async () => {
    expect((await as(mel, "select session_id from public.booking_calendar_events")).length).toBe(1);
    expect(await as(bob, "select session_id from public.booking_calendar_events")).toEqual([]);
    expect(await as(bob, "select tenant_id from public.booking_calendar_runs")).toEqual([]);
    await expect(
      asAnon(db, (tx) => tx.query("select * from public.booking_calendar_events")),
    ).rejects.toThrow();
  });

  it("lets nobody signed in write the records or call the worker's functions", async () => {
    await expect(as(alice, "delete from public.booking_calendar_events")).rejects.toThrow();
    await expect(
      as(alice, "update public.booking_calendar_runs set problem = 'x'"),
    ).rejects.toThrow();
    await expect(as(alice, "select * from public.claim_calendar_syncs(5)")).rejects.toThrow();
    await expect(
      as(bob, "select * from public.calendar_sessions($1, now(), now() + interval '1 day')", [
        tenantA,
      ]),
    ).rejects.toThrow();
    await expect(
      as(
        bob,
        "select public.finish_calendar_sync($1, '[]'::jsonb, '{}'::uuid[], '', '{}'::jsonb)",
        [tenantA],
      ),
    ).rejects.toThrow();
  });
});
