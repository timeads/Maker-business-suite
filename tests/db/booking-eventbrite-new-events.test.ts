import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Eventbrite events made for new dates, and moved with them (the owner's
 * choice), in the database:
 *   - a new date is queued only for a workshop switched on that already has
 *     a linked date (the event to copy), never a private date or an import;
 *   - the claim hands out the workshop's latest linked event as the source;
 *   - the copy's id is written down once, a lost claim without it is unsure,
 *     and a finished one links the date with the time it was set to;
 *   - a moved date owes its event a move, also for a link made before this;
 *   - only managers queue or retry, and only in their own workspace.
 */
type User = { id: string; email: string };
type Claimed = {
  id: string;
  session_id: string;
  event_id: string | null;
  from_event_id: string | null;
  from_ticket_class_id: string | null;
  from_event_name: string | null;
  starts_at: string;
  timezone: string;
};

let db: PGlite;
let alice: User; // owner of A
let mel: User; // member of A
let bob: User; // owner of B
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

async function workshop(owner: User, tenant: string) {
  n += 1;
  const rows = await as<{ id: string }>(
    owner,
    "select public.save_service($1, null, 'workshop', $2, '', 120, 0, 12, true) as id",
    [tenant, `Workshop ${n}`],
  );
  await as(owner, "select public.set_service_eventbrite($1, true)", [rows[0].id]);
  return rows[0].id;
}

async function date(owner: User, serviceId: string, hours: number): Promise<string> {
  const rows = await as<{ id: string }>(owner, "select public.add_session($1, $2, null) as id", [
    serviceId,
    soon(hours),
  ]);
  return rows[0].id;
}

const connect = (tenant: string, owner: User) =>
  service(
    "select public.save_connection($1, 'eventbrite', $2, 'Studio on Eventbrite', '{}'::text[], $3::jsonb, $4, '{}'::jsonb)",
    [
      tenant,
      `org-${tenant.slice(0, 8)}`,
      JSON.stringify({ access_token: "fake-eb-token" }),
      owner.id,
    ],
  );

const link = (who: User, session: string, event: string) =>
  as(who, "select public.link_session_eventbrite($1, $2, '77', 'Rug night')", [session, event]);

const queued = async (session: string) =>
  (
    await service<{ id: string; status: string; event_id: string | null; detail: string }>(
      "select id, status, event_id, detail from public.eventbrite_new_events where session_id = $1",
      [session],
    )
  )[0];
const claim = () => service<Claimed>("select * from public.claim_eventbrite_new_events(50)");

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
  await connect(tenantA, alice);
  await connect(tenantB, bob);
});

describe("events made for new dates", () => {
  it("queues a new date only once the workshop has a linked date to copy", async () => {
    const w = await workshop(alice, tenantA);
    const first = await date(alice, w, 48);
    expect(await queued(first)).toBeUndefined();
    await link(alice, first, "1001");

    const next = await date(alice, w, 24 * 8);
    expect(await queued(next)).toMatchObject({ status: "waiting", event_id: null });

    // A private date is never put on by itself.
    const hidden = await date(alice, w, 24 * 9);
    await db.query("delete from public.eventbrite_new_events where session_id = $1", [hidden]);
    await db.query("update public.sessions set private = true where id = $1", [hidden]);
    expect(
      await as<{ c: number }>(alice, "select public.queue_eventbrite_new_events($1) as c", [
        tenantA,
      ]),
    ).toEqual([{ c: 0 }]);
    expect(await queued(hidden)).toBeUndefined();

    const jobs = (await claim()).filter((j) => j.session_id === next);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      from_event_id: "1001",
      from_ticket_class_id: "77",
      from_event_name: "Rug night",
      timezone: "America/New_York",
    });

    // The copy's id is written down once, then the date is linked with its time.
    await service("select public.note_eventbrite_new_event($1, '9001', '1001')", [jobs[0].id]);
    await service("select public.note_eventbrite_new_event($1, '9999', '1001')", [jobs[0].id]);
    expect((await queued(next)).event_id).toBe("9001");
    const [{ s }] = await service<{ s: string }>(
      "select public.finish_eventbrite_new_event($1, 'done', null, '9001', '502', 'Rug night') as s",
      [jobs[0].id],
    );
    expect(s).toBe("done");
    const [linked] = await service<{
      event_id: string;
      ticket_class_id: string;
      event_starts_at: string;
      starts_at: string;
    }>(
      `select l.event_id, l.ticket_class_id, l.event_starts_at, s.starts_at
       from public.eventbrite_listings l join public.sessions s on s.id = l.session_id
       where l.session_id = $1`,
      [next],
    );
    expect(linked).toMatchObject({ event_id: "9001", ticket_class_id: "502" });
    expect(new Date(linked.event_starts_at).getTime()).toBe(new Date(linked.starts_at).getTime());
  });

  it("is unsure about a lost claim before the copy was written down, never re-copied by itself", async () => {
    const w = await workshop(alice, tenantA);
    await link(alice, await date(alice, w, 30), "2001");
    const lost = await date(alice, w, 24 * 10);
    await claim();
    await db.query(
      "update public.eventbrite_new_events set claimed_at = now() - interval '20 minutes' where session_id = $1",
      [lost],
    );
    await claim();
    expect(await queued(lost)).toMatchObject({ status: "unsure" });
    expect((await claim()).some((j) => j.session_id === lost)).toBe(false);

    // A person's "Try again" brings it back; a member can't.
    const row = await queued(lost);
    await expect(
      as(mel, "select public.retry_eventbrite_new_event($1)", [row.id]),
    ).rejects.toThrow();
    await as(alice, "select public.retry_eventbrite_new_event($1)", [row.id]);
    expect(await queued(lost)).toMatchObject({ status: "waiting" });
  });

  it("won't link an event another date already has", async () => {
    const w = await workshop(alice, tenantA);
    await link(alice, await date(alice, w, 32), "3001");
    const other = await date(alice, w, 24 * 11);
    const [job] = (await claim()).filter((j) => j.session_id === other);
    const [{ s }] = await service<{ s: string }>(
      "select public.finish_eventbrite_new_event($1, 'done', null, '3001', '77', 'Rug night') as s",
      [job.id],
    );
    expect(s).toBe("failed");
  });
});

describe("dates moved here move their event", () => {
  it("owes a move after move_session, also for a link made before this", async () => {
    const w = await workshop(alice, tenantA);
    const d = await date(alice, w, 24 * 12);
    await link(alice, d, "4001");
    const claimMoves = () =>
      service<{ id: string; session_id: string; starts_at: string }>(
        "select * from public.claim_eventbrite_moves(50)",
      );
    expect((await claimMoves()).some((m) => m.session_id === d)).toBe(false);

    await as(alice, "select public.move_session($1, $2)", [d, soon(24 * 13)]);
    const moves = (await claimMoves()).filter((m) => m.session_id === d);
    expect(moves).toHaveLength(1);
    // Claimed: not handed out again straight away.
    expect((await claimMoves()).some((m) => m.session_id === d)).toBe(false);

    const [s] = await service<{ starts_at: string; ends_at: string }>(
      "select starts_at, ends_at from public.sessions where id = $1",
      [d],
    );
    await service("select public.finish_eventbrite_move($1, true, $2, $3, null)", [
      moves[0].id,
      s.starts_at,
      s.ends_at,
    ]);
    await db.query(
      "update public.eventbrite_listings set move_claimed_at = null where session_id = $1",
      [d],
    );
    expect((await claimMoves()).some((m) => m.session_id === d)).toBe(false);
  });
});

describe("across workspaces", () => {
  it("keeps each workspace's queue to itself", async () => {
    const w = await workshop(alice, tenantA);
    await link(alice, await date(alice, w, 34), "5001");
    const d = await date(alice, w, 24 * 14);
    const row = await queued(d);
    expect(
      await as(bob, "select id from public.eventbrite_new_events where id = $1", [row.id]),
    ).toEqual([]);
    expect(
      (await as(alice, "select id from public.eventbrite_new_events where id = $1", [row.id]))
        .length,
    ).toBe(1);
    await expect(
      as(bob, "select public.queue_eventbrite_new_events($1)", [tenantA]),
    ).rejects.toThrow();
    await expect(
      as(mel, "select public.queue_eventbrite_new_events($1)", [tenantA]),
    ).rejects.toThrow();
    await expect(
      as(bob, "select public.retry_eventbrite_new_event($1)", [row.id]),
    ).rejects.toThrow();
    await expect(
      as(alice, "select * from public.claim_eventbrite_new_events(5)"),
    ).rejects.toThrow();
    expect(tenantB).not.toBe(tenantA);
  });
});
