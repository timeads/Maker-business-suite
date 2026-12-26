import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * "Stop taking online bookings … before a class starts" (bookings /
 * online_cutoff): the database reads the setting itself, so the booking
 * pages, a website's forms, the waitlist and the website's class list all
 * follow it, while the business's own adds, shop orders and Eventbrite don't.
 */

type User = { id: string; email: string };
type FeedRow = { session_id: string; bookings_closed: boolean | null };

let db: PGlite;
let alice: User;
let bob: User;
let tenantA: string;
let tenantB: string;
let n = 0;

const soon = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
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

async function workshop(owner: User, tenant: string, capacity = 4): Promise<string> {
  n += 1;
  const rows = await as<{ id: string }>(
    owner,
    "select public.save_service($1, null, 'workshop', $2, '', 120, 0, $3, true) as id",
    [tenant, `Cutoff workshop ${n}`, capacity],
  );
  return rows[0].id;
}

async function date(owner: User, serviceId: string, hours: number): Promise<string> {
  const rows = await as<{ id: string }>(owner, "select public.add_session($1, $2, null) as id", [
    serviceId,
    soon(hours),
  ]);
  return rows[0].id;
}

async function setCutoff(owner: User, tenant: string, minutes: number) {
  await as(owner, "select public.save_config($1, 'bookings', 'online_cutoff', $2::jsonb)", [
    tenant,
    JSON.stringify({ version: 1, minutes }),
  ]);
}

/** Books as the public booking form does (free, so confirmed at once). */
async function hold(tenant: string, session: string, token?: string) {
  n += 1;
  return service<{ id: string; status: string }>(
    "select id, status from public.hold_booking($1, $2, null, null, 'Pat', $3, 1, '{}', $4)",
    [tenant, session, `pat${n}@example.com`, token ?? `cutoff-token-${n}`],
  );
}

async function waitlist(tenant: string, session: string) {
  n += 1;
  return service("select public.join_waitlist($1, $2, 'Wren', $3, 1)", [
    tenant,
    session,
    `wren${n}@example.com`,
  ]);
}

const feedRow = async (tenant: string, session: string) =>
  (await service<{ r: FeedRow[] }>("select public.public_class_feed($1) as r", [tenant]))[0].r.find(
    (r) => r.session_id === session,
  );

const listed = async (tenant: string, serviceId: string) =>
  (
    await service<{ session_id: string }>(
      "select session_id from public.session_availability($1, $2)",
      [tenant, serviceId],
    )
  ).map((r) => r.session_id);

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Clay");
  tenantB = await tenantFor(bob, "Bob Pottery");
});

describe("stopping online bookings before a class starts", () => {
  it("with no cut-off set (or 0) books right up to the start, as before", async () => {
    const w = await workshop(alice, tenantA);
    const inAnHour = await date(alice, w, 1);
    expect(await listed(tenantA, w)).toContain(inAnHour);
    expect(await feedRow(tenantA, inAnHour)).toMatchObject({ bookings_closed: false });
    expect((await hold(tenantA, inAnHour))[0].status).toBe("confirmed");
    await waitlist(tenantA, inAnHour);

    await setCutoff(alice, tenantA, 0);
    expect((await hold(tenantA, inAnHour))[0].status).toBe("confirmed");
    expect(await feedRow(tenantA, inAnHour)).toMatchObject({ bookings_closed: false });
  });

  it("closes dates inside the cut-off and leaves later ones open", async () => {
    await setCutoff(alice, tenantA, 180);
    const w = await workshop(alice, tenantA);
    const inside = await date(alice, w, 2);
    const outside = await date(alice, w, 4);

    // The website's list keeps the date, marked closed, in the same shape.
    const closedRow = await feedRow(tenantA, inside);
    expect(closedRow).toMatchObject({ bookings_closed: true });
    expect(typeof closedRow?.bookings_closed).toBe("boolean");
    expect(await feedRow(tenantA, outside)).toMatchObject({ bookings_closed: false });

    // Our booking page lists only the date people can still book.
    expect(await listed(tenantA, w)).toEqual([outside]);

    await expect(hold(tenantA, inside)).rejects.toThrow(/online_closed/);
    await expect(waitlist(tenantA, inside)).rejects.toThrow(/online_closed/);
    expect((await hold(tenantA, outside))[0].status).toBe("confirmed");
    await waitlist(tenantA, outside);

    const { rows } = await db.query<{ c: number }>(
      "select count(*)::int as c from public.bookings where session_id = $1",
      [inside],
    );
    expect(rows[0].c).toBe(0);
  });

  it("keeps a date closed by hand closed, with its own words", async () => {
    await setCutoff(alice, tenantA, 60);
    const w = await workshop(alice, tenantA);
    const closed = await date(alice, w, 48);
    await as(alice, "select public.update_session($1, 4, true, false, '')", [closed]);
    await expect(hold(tenantA, closed)).rejects.toThrow(/no longer available/);
    expect(await feedRow(tenantA, closed)).toMatchObject({ bookings_closed: true });
  });

  it("stops a customer moving their booking into a date inside the cut-off", async () => {
    await setCutoff(alice, tenantA, 120);
    const w = await workshop(alice, tenantA);
    const later = await date(alice, w, 72);
    const soonDate = await date(alice, w, 1);
    const other = await date(alice, w, 96);
    n += 1;
    const token = `cutoff-move-token-${n}`;
    await hold(tenantA, later, token);
    await expect(
      service("select * from public.move_booking_by_token($1, $2)", [token, soonDate]),
    ).rejects.toThrow(/online_closed/);
    await service("select * from public.move_booking_by_token($1, $2)", [token, other]);
  });

  it("still lets the business add people by hand inside the cut-off", async () => {
    await setCutoff(alice, tenantA, 600);
    const w = await workshop(alice, tenantA);
    const inside = await date(alice, w, 1);
    n += 1;
    const [{ id }] = await as<{ id: string }>(
      alice,
      "select public.add_manual_booking($1, 'Kim', 'kim@example.com', 1, '', $2) as id",
      [inside, `cutoff-manual-token-${n}-${"x".repeat(20)}`],
    );
    expect(id).toBeTruthy();
  });

  it("leaves shop orders and Eventbrite to close their own sales", async () => {
    await setCutoff(alice, tenantA, 600);
    const w = await workshop(alice, tenantA);
    const inside = await date(alice, w, 1);
    const [shop] = await service<{ r: { result: string } }>(
      "select public.book_from_shop($1, $2, 'cut-1', '#1', 'Sam', 'sam@example.com', 1, 5000, 'cutoff-shop-1') as r",
      [tenantA, inside],
    );
    expect(shop.r).toBeTruthy();
    await db.query(
      "insert into public.eventbrite_listings (tenant_id, session_id, event_id) values ($1, $2, '7771')",
      [tenantA, inside],
    );
    const [eb] = await service<{ r: { result: string } }>(
      "select public.book_from_eventbrite($1, '7771', '90001', 'Jo', 'jo@example.com', '', 1, 'cutoff-eb-1') as r",
      [tenantA],
    );
    expect(eb.r.result).not.toMatch(/error|closed/i);
    const { rows } = await db.query<{ source: string }>(
      "select source from public.bookings where session_id = $1 and status = 'confirmed' order by source",
      [inside],
    );
    expect(rows.map((r) => r.source)).toEqual(["eventbrite", "online"]);
  });

  it("is each workspace's own setting", async () => {
    await setCutoff(alice, tenantA, 600);
    const w = await workshop(bob, tenantB);
    const inAnHour = await date(bob, w, 1);
    expect(await feedRow(tenantB, inAnHour)).toMatchObject({ bookings_closed: false });
    expect((await hold(tenantB, inAnHour))[0].status).toBe("confirmed");
    // Another workspace can't set it for Alice's.
    await expect(
      as(bob, "select public.save_config($1, 'bookings', 'online_cutoff', $2::jsonb)", [
        tenantA,
        JSON.stringify({ version: 1, minutes: 0 }),
      ]),
    ).rejects.toThrow();
  });

  it("reads an odd stored value as no more than a week", async () => {
    await db.query(
      "update public.configs set body = '{\"version\":1,\"minutes\":999999}'::jsonb where tenant_id = $1 and module = 'bookings' and key = 'online_cutoff'",
      [tenantA],
    );
    const w = await workshop(alice, tenantA);
    const eightDays = await date(alice, w, 24 * 8);
    const sixDays = await date(alice, w, 24 * 6);
    expect(await feedRow(tenantA, eightDays)).toMatchObject({ bookings_closed: false });
    expect(await feedRow(tenantA, sixDays)).toMatchObject({ bookings_closed: true });
    await db.query(
      "update public.configs set body = '{\"version\":1,\"minutes\":\"soon\"}'::jsonb where tenant_id = $1 and module = 'bookings' and key = 'online_cutoff'",
      [tenantA],
    );
    expect(await feedRow(tenantA, sixDays)).toMatchObject({ bookings_closed: false });
  });
});
