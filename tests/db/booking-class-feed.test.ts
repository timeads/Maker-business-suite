import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };
type Row = {
  session_id: string;
  service_slug: string;
  service_name: string;
  description: string;
  location: string;
  starts_at: string;
  ends_at: string;
  price_cents: number;
  capacity: number;
  seats_left: number;
  bookings_closed: boolean;
  eventbrite_event_id: string | null;
};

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

async function workshop(
  owner: User,
  tenant: string,
  { capacity = 4, price = 0, product = null as string | null } = {},
) {
  n += 1;
  const rows = await as<{ id: string }>(
    owner,
    "select public.save_service($1, null, 'workshop', $2, 'Bring an apron.', 120, $3, $4, true) as id",
    [tenant, `Workshop ${n}`, price, capacity],
  );
  if (product) {
    await as(owner, "select public.set_service_shop_product($1, $2, null)", [rows[0].id, product]);
  }
  return rows[0].id;
}

async function date(owner: User, serviceId: string, hours: number): Promise<string> {
  const rows = await as<{ id: string }>(owner, "select public.add_session($1, $2, null) as id", [
    serviceId,
    soon(hours),
  ]);
  return rows[0].id;
}

/** Books from the public page as the server would: free is confirmed, paid is held. */
async function hold(tenant: string, session: string, seats: number) {
  n += 1;
  return service<{ id: string; status: string }>(
    "select id, status from public.hold_booking($1, $2, null, null, 'Pat', $3, $4, '{}', $5)",
    [tenant, session, `pat${n}@example.com`, seats, `feed-token-${n}`],
  );
}

const feed = (tenant: string) =>
  service<{ r: Row[] }>("select public.public_class_feed($1) as r", [tenant]).then(
    (rows) => rows[0].r,
  );
const ids = (rows: Row[]) => rows.map((r) => r.session_id);
const one = async (tenant: string, session: string) =>
  (await feed(tenant)).find((r) => r.session_id === session);

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Clay");
  tenantB = await tenantFor(bob, "Bob Pottery");
});

describe("the class list for a business's own website", () => {
  it("lists every coming public date of workshops booked here, full and closed ones too", async () => {
    const clay = await workshop(alice, tenantA, { capacity: 2, price: 16500 });
    await as(alice, "select public.set_service_location($1, 'The studio')", [clay]);
    const open = await date(alice, clay, 72);
    const full = await date(alice, clay, 96);
    const closed = await date(alice, clay, 120);
    const hidden = await date(alice, clay, 144);
    const cancelled = await date(alice, clay, 168);
    const farOff = await date(alice, clay, 24 * 420);
    await as(alice, "select public.update_session($1, 2, true, false, '')", [closed]);
    await as(alice, "select public.update_session($1, 2, false, true, '')", [hidden]);
    await as(alice, "select public.cancel_session($1)", [cancelled]);
    await hold(tenantA, full, 2);

    const rows = (await feed(tenantA)).filter((r) => r.service_slug.startsWith("workshop-"));
    expect(ids(rows)).toEqual([open, full, closed]);
    expect(ids(rows)).not.toContain(hidden);
    expect(ids(rows)).not.toContain(cancelled);
    expect(ids(rows)).not.toContain(farOff);
    expect(rows[0]).toMatchObject({
      description: "Bring an apron.",
      location: "The studio",
      price_cents: 16500,
      capacity: 2,
      seats_left: 2,
      bookings_closed: false,
      eventbrite_event_id: null,
    });
    expect(rows[1]).toMatchObject({ seats_left: 0, bookings_closed: false });
    expect(rows[2]).toMatchObject({ seats_left: 2, bookings_closed: true });
  });

  it("leaves out workshops sold through the shop, switched off, and dates already past", async () => {
    const shopSold = await workshop(alice, tenantA, { product: "7001" });
    const inShop = await date(alice, shopSold, 72);
    const off = await workshop(alice, tenantA);
    const offDate = await date(alice, off, 72);
    await as(
      alice,
      "select public.save_service($1, $2, 'workshop', 'Switched off', '', 120, 0, 4, false)",
      [tenantA, off],
    );
    const pastWorkshop = await workshop(alice, tenantA);
    const past = await date(alice, pastWorkshop, 72);
    await db.query(
      "update public.sessions set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = $1",
      [past],
    );
    const rows = await feed(tenantA);
    expect(ids(rows)).not.toContain(inShop);
    expect(ids(rows)).not.toContain(offDate);
    expect(ids(rows)).not.toContain(past);
  });

  it("counts places as booking does: active holds take them, lapsed ones give them back", async () => {
    const paid = await workshop(alice, tenantA, { capacity: 5, price: 4000 });
    const session = await date(alice, paid, 72);
    const [held] = await hold(tenantA, session, 2);
    expect(held.status).toBe("pending_payment");
    expect(await one(tenantA, session)).toMatchObject({ capacity: 5, seats_left: 3 });
    await db.query(
      "update public.bookings set hold_expires_at = now() - interval '1 minute' where id = $1",
      [held.id],
    );
    expect(await one(tenantA, session)).toMatchObject({ seats_left: 5 });
  });

  it("counts a shared room's limit across the dates that share it", async () => {
    const morning = await workshop(alice, tenantA, { capacity: 6 });
    const evening = await workshop(alice, tenantA, { capacity: 6 });
    const a = await date(alice, morning, 200);
    const b = await date(alice, evening, 200);
    await as(alice, "select public.share_session_seats($1, 8)", [[a, b]]);
    await hold(tenantA, a, 5);
    // Six of its own left, but only three in the room.
    expect(await one(tenantA, b)).toMatchObject({ capacity: 6, seats_left: 3 });
    expect(await one(tenantA, a)).toMatchObject({ capacity: 6, seats_left: 1 });
    await hold(tenantA, b, 3);
    expect(await one(tenantA, a)).toMatchObject({ seats_left: 0 });
    // A room smaller than a date's own limit is the most that date can hold.
    const small = await workshop(alice, tenantA, { capacity: 10 });
    const c = await date(alice, small, 220);
    const d = await date(alice, small, 221);
    await as(alice, "select public.share_session_seats($1, 4)", [[c, d]]);
    expect(await one(tenantA, c)).toMatchObject({ capacity: 4, seats_left: 4 });
  });

  it("names the Eventbrite event a date is listed on", async () => {
    const listed = await workshop(alice, tenantA);
    const session = await date(alice, listed, 300);
    await db.query(
      "insert into public.eventbrite_listings (tenant_id, session_id, event_id) values ($1, $2, '123456')",
      [tenantA, session],
    );
    expect(await one(tenantA, session)).toMatchObject({ eventbrite_event_id: "123456" });
  });

  it("never shows another workspace's dates", async () => {
    const pots = await workshop(bob, tenantB);
    const bobs = await date(bob, pots, 72);
    expect(ids(await feed(tenantA))).not.toContain(bobs);
    expect(ids(await feed(tenantB))).toEqual([bobs]);
  });

  it("is for the server only", async () => {
    await expect(as(alice, "select public.public_class_feed($1)", [tenantA])).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      asAnon(db, (tx) => tx.query("select public.public_class_feed($1)", [tenantA])),
    ).rejects.toThrow(/permission denied/i);
  });
});
