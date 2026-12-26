import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Your list (Social → Emails), in the database:
 *   - each workspace reads only its own list, settings, campaigns and sends;
 *     a member without Social reads none of it, and only owners and admins
 *     change anything;
 *   - "Add people who book to my list" is off until turned on; then a
 *     confirmed online or Eventbrite booking adds the person, and turning it
 *     on with the backfill adds earlier bookings;
 *   - nothing automatic ever puts back someone who unsubscribed, bounced or
 *     complained; only their own click on a confirmation link does;
 *   - website sign-ups wait for that click, and the confirmation email goes
 *     at most once every ten minutes;
 *   - audiences, drafts, schedules and cancels follow their rules.
 * Sending and Postmark's events are in email-list-sending.test.ts.
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let dan: User; // admin of A
let carol: User; // member of A with Social
let dave: User; // member of A without Social
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let serviceA: string;
let n = 0;

const DENIED = { code: "42501" };
const TABLES = ["subscribers", "email_list_settings", "email_campaigns", "email_campaign_sends"];
const soon = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
/** As the database's owner, for setting up rows and reading behind RLS. */
const owner = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;

async function tenantFor(user: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    user,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}

async function person(email: string): Promise<User> {
  return { id: await createUser(db, email), email };
}

async function join(tenant: string, user: User, role: "admin" | "member") {
  await owner(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, $3::public.membership_role)",
    [tenant, user.id, role],
  );
}

async function workshop(user: User, tenant: string): Promise<string> {
  n += 1;
  const rows = await as<{ id: string }>(
    user,
    "select public.save_service($1, null, 'workshop', $2, '', 120, 0, 20, true) as id",
    [tenant, `Workshop ${n}`],
  );
  return rows[0].id;
}

async function date(user: User, serviceId: string, hours: number): Promise<string> {
  const rows = await as<{ id: string }>(user, "select public.add_session($1, $2, null) as id", [
    serviceId,
    soon(hours),
  ]);
  return rows[0].id;
}

type BookingOpts = {
  status?: "confirmed" | "pending_payment" | "cancelled";
  source?: "online" | "manual" | "eventbrite";
  optIn?: boolean;
  historyOnly?: boolean;
  shopOrder?: string | null;
  name?: string;
};

/** A booking written straight into the table, the way the booking pages' server would. */
async function booking(
  tenant: string,
  sessionId: string,
  email: string,
  opts: BookingOpts = {},
): Promise<string> {
  n += 1;
  const status = opts.status ?? "confirmed";
  const rows = await owner<{ id: string }>(
    `insert into public.bookings
       (tenant_id, session_id, customer_name, customer_email, status, currency, manage_token_hash,
        source, email_opt_in, history_only, shop_order_id, confirmed_at)
     values ($1, $2, $3, $4, $5::public.booking_status, 'USD', $6, $7, $8, $9, $10,
             case when $5 = 'confirmed' then now() end)
     returning id`,
    [
      tenant,
      sessionId,
      opts.name ?? `Person ${n}`,
      email,
      status,
      `hash-${n}-${Math.random()}`,
      opts.source ?? "online",
      opts.optIn ?? true,
      opts.historyOnly ?? false,
      opts.shopOrder ?? null,
    ],
  );
  return rows[0].id;
}

const confirm = (id: string) =>
  owner("update public.bookings set status = 'confirmed', confirmed_at = now() where id = $1", [
    id,
  ]);

type Sub = {
  id: string;
  email: string;
  name: string;
  status: string;
  source: string;
  tags: string[];
};
const subOf = async (tenant: string, email: string): Promise<Sub | undefined> =>
  (
    await owner<Sub>(
      "select id, email, name, status, source, tags from public.subscribers where tenant_id = $1 and email = $2",
      [tenant, email],
    )
  )[0];
const statusOf = async (tenant: string, email: string) => (await subOf(tenant, email))?.status;

/** Puts someone straight onto a list with a status. */
async function onList(tenant: string, email: string, status: string, tags: string[] = []) {
  const rows = await owner<{ id: string }>(
    `insert into public.subscribers (tenant_id, email, status, source, tags)
     values ($1, $2, $3, 'manual', $4) returning id`,
    [tenant, email, status, tags],
  );
  return rows[0].id;
}

const autoAdd = (on: boolean, backfill = false, tenant = tenantA, user = alice) =>
  as<{ added: number }>(user, "select public.set_email_list_auto_add($1, $2, $3) as added", [
    tenant,
    on,
    backfill,
  ]).then((r) => r[0].added);

const addByHand = (email: string, tags: string[] = [], user = alice, tenant = tenantA) =>
  as<{ id: string }>(user, "select public.add_list_subscriber($1, $2, '', $3, true) as id", [
    tenant,
    email,
    tags,
  ]).then((r) => r[0].id);

const saveSettings = (tenant: string, user: User, sender: string, address: string, replyTo = "") =>
  as(user, "select public.save_email_list_settings($1, 'The Studio', $2, $3, $4, false, false)", [
    tenant,
    sender,
    replyTo,
    address,
  ]);

// Postmark gives each domain its own id.
const domainIds = new Map<string, number>();
const noteDomain = (tenant: string, domain: string, dkim = true, returnPath = true) => {
  if (!domainIds.has(domain)) domainIds.set(domain, 100 + domainIds.size);
  return service(
    "select public.note_email_domain($1, $2, $3, 'pm._domainkey', 'k=rsa', 'pm-bounces', 'pm.mtasv.net', $4, $5)",
    [tenant, domain, domainIds.get(domain), dkim, returnPath],
  );
};

const problem = (tenant: string, user: User = alice) =>
  as<{ p: string | null }>(user, "select public.email_sending_problem($1) as p", [tenant]).then(
    (r) => r[0].p,
  );

const audienceCount = (audience: object, user: User = alice, tenant = tenantA) =>
  as<{ n: number }>(user, "select public.email_audience_count($1, $2::jsonb) as n", [
    tenant,
    JSON.stringify(audience),
  ]).then((r) => r[0].n);

const saveCampaign = (
  audience: object,
  id: string | null = null,
  user: User = alice,
  tenant = tenantA,
  subject = "News from the studio",
) =>
  as<{ id: string }>(
    user,
    "select public.save_email_campaign($1, $2, null, $3, 'A peek', $4::jsonb, '<p>Hello</p>') as id",
    [tenant, id, subject, JSON.stringify(audience)],
  ).then((r) => r[0].id);

const schedule = (id: string, at: string | null, user: User = alice, tenant = tenantA) =>
  as(user, "select public.schedule_email_campaign($1, $2, $3)", [tenant, id, at]);
const cancel = (id: string, user: User = alice, tenant = tenantA) =>
  as(user, "select public.cancel_email_campaign($1, $2)", [tenant, id]);
const campaignStatus = async (id: string) =>
  (
    await owner<{ status: string }>("select status from public.email_campaigns where id = $1", [id])
  )[0].status;

beforeAll(async () => {
  db = await createTestDb();
  alice = await person("alice@a.test");
  dan = await person("dan@a.test");
  carol = await person("carol@a.test");
  dave = await person("dave@a.test");
  bob = await person("bob@b.test");
  tenantA = await tenantFor(alice, "A Studio");
  tenantB = await tenantFor(bob, "B Studio");
  await join(tenantA, dan, "admin");
  await join(tenantA, carol, "member");
  await join(tenantA, dave, "member");
  await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [
    tenantA,
    ["bookings", "social"],
  ]);
  await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
    tenantA,
    carol.id,
    ["bookings", "social"],
  ]);
  await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
    tenantA,
    dave.id,
    ["bookings"],
  ]);
  serviceA = await workshop(alice, tenantA);
}, 60_000);

describe("who reads and writes the list", () => {
  let campaignA: string;
  let campaignB: string;

  beforeAll(async () => {
    await addByHand("reader@example.com");
    await addByHand("reader@example.com", [], bob, tenantB);
    await saveSettings(tenantA, alice, "hello@a-studio.com", "1 Main St");
    await saveSettings(tenantB, bob, "hi@b-studio.com", "2 Main St");
    campaignA = await saveCampaign({ kind: "all" });
    campaignB = await saveCampaign({ kind: "all" }, null, bob, tenantB);
    await owner(
      `insert into public.email_campaign_sends (tenant_id, campaign_id, email)
       values ($1, $2, 'reader@example.com'), ($3, $4, 'reader@example.com')`,
      [tenantA, campaignA, tenantB, campaignB],
    );
  });

  it("each workspace reads only its own rows, in every table", async () => {
    for (const table of TABLES) {
      const own = await as<{ tenant_id: string }>(alice, `select tenant_id from public.${table}`);
      expect(own.length, table).toBeGreaterThan(0);
      expect(new Set(own.map((r) => r.tenant_id)), table).toEqual(new Set([tenantA]));
      const theirs = await as<{ tenant_id: string }>(bob, `select tenant_id from public.${table}`);
      expect(new Set(theirs.map((r) => r.tenant_id)), table).toEqual(new Set([tenantB]));
      expect(
        await as(bob, `select 1 from public.${table} where tenant_id = $1`, [tenantA]),
        table,
      ).toEqual([]);
    }
  });

  it("someone signed out reads nothing", async () => {
    for (const table of TABLES) {
      await expect(
        asAnon(db, (tx) => tx.query(`select * from public.${table}`)),
        table,
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("nobody signed in writes the tables directly, not even the owner", async () => {
    const writes = [
      "insert into public.subscribers (tenant_id, email, status, source) values ($1, 'x@example.com', 'subscribed', 'manual')",
      "update public.subscribers set status = 'subscribed' where tenant_id = $1",
      "delete from public.subscribers where tenant_id = $1",
      "insert into public.email_list_settings (tenant_id) values ($1)",
      "update public.email_list_settings set dkim_verified = true where tenant_id = $1",
      "delete from public.email_list_settings where tenant_id = $1",
      "insert into public.email_campaigns (tenant_id, subject, audience) values ($1, 'x', '{}')",
      "update public.email_campaigns set status = 'sent' where tenant_id = $1",
      "delete from public.email_campaigns where tenant_id = $1",
      "update public.email_campaign_sends set status = 'queued' where tenant_id = $1",
      "delete from public.email_campaign_sends where tenant_id = $1",
    ];
    for (const sql of writes) {
      await expect(as(alice, sql, [tenantA]), sql).rejects.toThrow(/permission denied/);
    }
  });

  it("a member with Social reads the list; a member without it reads nothing", async () => {
    for (const table of TABLES) {
      expect(
        (await as(carol, `select 1 from public.${table} where tenant_id = $1`, [tenantA])).length,
        table,
      ).toBeGreaterThan(0);
      expect(
        await as(dave, `select 1 from public.${table} where tenant_id = $1`, [tenantA]),
        table,
      ).toEqual([]);
    }
  });

  it("a member without Social can't call anything, even the reading functions", async () => {
    const id = (await subOf(tenantA, "reader@example.com"))!.id;
    const calls: [string, unknown[]][] = [
      ["select public.email_sending_problem($1)", [tenantA]],
      ['select public.email_audience_count($1, \'{"kind":"all"}\')', [tenantA]],
      ["select public.email_campaign_figures($1, $2)", [tenantA, campaignA]],
      ...managerCalls(id, campaignA),
    ];
    for (const [sql, params] of calls) {
      await expect(as(dave, sql, params), sql).rejects.toMatchObject(DENIED);
    }
  });

  it("a member with Social reads figures and counts, but changes nothing", async () => {
    expect(await audienceCount({ kind: "all" }, carol)).toBe(1);
    expect(await problem(tenantA, carol)).toBe("domain_unverified");
    const [{ f }] = await as<{ f: { total: number } }>(
      carol,
      "select public.email_campaign_figures($1, $2) as f",
      [tenantA, campaignA],
    );
    expect(f.total).toBe(1);
    const id = (await subOf(tenantA, "reader@example.com"))!.id;
    for (const [sql, params] of managerCalls(id, campaignA)) {
      await expect(as(carol, sql, params), sql).rejects.toMatchObject(DENIED);
    }
  });

  it("an admin changes the list like an owner", async () => {
    await addByHand("from-dan@example.com", [], dan);
    expect(await statusOf(tenantA, "from-dan@example.com")).toBe("subscribed");
  });

  it("nobody reaches another workspace through the functions", async () => {
    const id = (await subOf(tenantA, "reader@example.com"))!.id;
    await expect(audienceCount({ kind: "all" }, bob)).rejects.toMatchObject(DENIED);
    await expect(problem(tenantA, bob)).rejects.toMatchObject(DENIED);
    await expect(
      as(bob, "select public.email_campaign_figures($1, $2)", [tenantA, campaignA]),
    ).rejects.toMatchObject(DENIED);
    for (const [sql, params] of managerCalls(id, campaignA)) {
      await expect(as(bob, sql, params), sql).rejects.toMatchObject(DENIED);
    }
    // Naming A's rows with B's workspace finds nothing of A's.
    await expect(
      as(bob, "select public.unsubscribe_list_subscriber($1, $2)", [tenantB, id]),
    ).rejects.toThrow(/Not found/);
    await expect(
      as(bob, "select public.remove_list_subscriber($1, $2)", [tenantB, id]),
    ).rejects.toThrow(/Not found/);
    await expect(
      as(bob, "select public.cancel_email_campaign($1, $2)", [tenantB, campaignA]),
    ).rejects.toThrow(/already_started/);
    await expect(saveCampaign({ kind: "all" }, campaignA, bob, tenantB)).rejects.toThrow(
      /not_a_draft/,
    );
    expect(
      (
        await as<{ n: number }>(
          bob,
          "select public.tag_list_subscribers($1, $2::uuid[], '{x}', '{}') as n",
          [tenantB, [id]],
        )
      )[0].n,
    ).toBe(0);
    expect((await subOf(tenantA, "reader@example.com"))!.status).toBe("subscribed");
    expect(await campaignStatus(campaignA)).toBe("draft");
  });

  it("the server-only functions refuse a signed-in person", async () => {
    const calls = [
      "select public.note_email_domain($1, 'a-studio.com', 1, '', '', '', '', true, true)",
      "select public.list_website_signup($1, 'x@example.com', '', '')",
      "select public.list_confirm_subscriber($1, gen_random_uuid())",
      "select * from public.due_email_campaigns(5) where $1::uuid is not null",
      "select public.start_email_campaign($1)",
      "select * from public.claim_email_campaign_sends($1, 10)",
      "select public.finish_email_campaign_sends('[]'::jsonb) where $1::uuid is not null",
      "select public.list_unsubscribe_info($1)",
      "select public.list_unsubscribe_send($1)",
      "select public.enqueue_postmark_list_event('e1', '{}'::jsonb) where $1::uuid is not null",
      "select public.apply_postmark_list_events(10) where $1::uuid is not null",
    ];
    for (const sql of calls) {
      await expect(as(alice, sql, [tenantA]), sql).rejects.toThrow(/permission denied/);
      await expect(
        asAnon(db, (tx) => tx.query(sql, [tenantA])),
        sql,
      ).rejects.toThrow(/permission denied/);
    }
    expect(await owner("select 1 from private.postmark_list_events where id = 'e1'")).toEqual([]);
  });

  it("the worker reads a campaign's figures and the sending problem", async () => {
    const [{ f }] = await service<{ f: { total: number } }>(
      "select public.email_campaign_figures($1, $2) as f",
      [tenantA, campaignA],
    );
    expect(f.total).toBe(1);
    const [{ p }] = await service<{ p: string }>("select public.email_sending_problem($1) as p", [
      tenantA,
    ]);
    expect(p).toBe("domain_unverified");
  });
});

/** Every owner-and-admin function, as [sql, params]. */
function managerCalls(subscriberId: string, campaignId: string): [string, unknown[]][] {
  return [
    [
      "select public.save_email_list_settings($1, 'x', 'x@a-studio.com', '', '1 Main St', false, false)",
      [tenantA],
    ],
    ["select public.email_list_backfill_count($1)", [tenantA]],
    ["select public.set_email_list_auto_add($1, true, true)", [tenantA]],
    ["select public.add_list_subscriber($1, 'new@example.com', '', '{}', true)", [tenantA]],
    [
      "select public.import_list_subscribers($1, '[{\"email\":\"new@example.com\"}]'::jsonb, '{}', true, 'Sign-up sheet', false)",
      [tenantA],
    ],
    ["select public.tag_list_subscribers($1, $2::uuid[], '{x}', '{}')", [tenantA, [subscriberId]]],
    ["select public.unsubscribe_list_subscriber($1, $2)", [tenantA, subscriberId]],
    ["select public.remove_list_subscriber($1, $2)", [tenantA, subscriberId]],
    [
      "select public.save_email_campaign($1, null, null, 'Hi', '', '{\"kind\":\"all\"}', '<p>x</p>')",
      [tenantA],
    ],
    [
      "select public.save_email_campaign($1, $2, null, 'Hi', '', '{\"kind\":\"all\"}', '<p>x</p>')",
      [tenantA, campaignId],
    ],
    ["select public.schedule_email_campaign($1, $2, null)", [tenantA, campaignId]],
    ["select public.cancel_email_campaign($1, $2)", [tenantA, campaignId]],
  ];
}

describe("people who book", () => {
  let tenantC: string;
  let sessionC: string;
  let carl: User;

  beforeAll(async () => {
    carl = await person("carl@c.test");
    tenantC = await tenantFor(carl, "C Studio");
    sessionC = await date(carl, await workshop(carl, tenantC), 48);
  });

  it("are not added while the switch is off, which it is to begin with", async () => {
    await booking(tenantC, sessionC, "early@example.com");
    expect(await statusOf(tenantC, "early@example.com")).toBeUndefined();
    const [{ on }] = await owner<{ on: boolean }>(
      "select coalesce((select auto_add_bookers from public.email_list_settings where tenant_id = $1), false) as on",
      [tenantC],
    );
    expect(on).toBe(false);
  });

  it("the backfill count is everyone it would add, and turning on with it adds them", async () => {
    await booking(tenantC, sessionC, "early2@example.com", { source: "eventbrite" });
    await booking(tenantC, sessionC, "early2@example.com"); // the same person twice
    await booking(tenantC, sessionC, "shop@example.com", { shopOrder: "1001" });
    await booking(tenantC, sessionC, "history@example.com", { historyOnly: true });
    await booking(tenantC, sessionC, "noemail@example.com", { optIn: false });
    await booking(tenantC, sessionC, "byhand@example.com", { source: "manual" });
    await booking(tenantC, sessionC, "notpaid@example.com", { status: "pending_payment" });
    await booking(tenantC, sessionC, "cancelled@example.com", { status: "cancelled" });
    await onList(tenantC, "stopped@example.com", "unsubscribed");
    await booking(tenantC, sessionC, "stopped@example.com");
    await onList(tenantC, "bounced@example.com", "bounced");
    await booking(tenantC, sessionC, "bounced@example.com");
    await onList(tenantC, "waiting@example.com", "pending");
    await booking(tenantC, sessionC, "waiting@example.com");
    await onList(tenantC, "already@example.com", "subscribed");
    await booking(tenantC, sessionC, "already@example.com");

    const [{ n: count }] = await as<{ n: number }>(
      carl,
      "select public.email_list_backfill_count($1) as n",
      [tenantC],
    );
    // early, early2 and the pending sign-up who booked.
    expect(count).toBe(3);
    expect(await autoAdd(true, true, tenantC, carl)).toBe(3);

    expect(await subOf(tenantC, "early@example.com")).toMatchObject({
      status: "subscribed",
      source: "booking",
    });
    expect(await subOf(tenantC, "early2@example.com")).toMatchObject({
      status: "subscribed",
      source: "eventbrite",
    });
    expect(await statusOf(tenantC, "waiting@example.com")).toBe("subscribed");
    for (const email of [
      "shop@example.com",
      "history@example.com",
      "noemail@example.com",
      "byhand@example.com",
      "notpaid@example.com",
      "cancelled@example.com",
    ]) {
      expect(await statusOf(tenantC, email), email).toBeUndefined();
    }
    expect(await statusOf(tenantC, "stopped@example.com")).toBe("unsubscribed");
    expect(await statusOf(tenantC, "bounced@example.com")).toBe("bounced");
    expect(
      (
        await as<{ n: number }>(carl, "select public.email_list_backfill_count($1) as n", [tenantC])
      )[0].n,
    ).toBe(0);
    expect(await autoAdd(true, true, tenantC, carl)).toBe(0);
  });

  it("once on, a booking that becomes confirmed adds the person", async () => {
    await booking(tenantC, sessionC, "new@example.com");
    expect(await subOf(tenantC, "new@example.com")).toMatchObject({
      status: "subscribed",
      source: "booking",
    });
    const paying = await booking(tenantC, sessionC, "payer@example.com", {
      status: "pending_payment",
    });
    expect(await statusOf(tenantC, "payer@example.com")).toBeUndefined();
    await confirm(paying);
    expect(await statusOf(tenantC, "payer@example.com")).toBe("subscribed");

    const shop = await booking(tenantC, sessionC, "shop2@example.com", {
      status: "pending_payment",
      shopOrder: "1002",
    });
    await confirm(shop);
    await booking(tenantC, sessionC, "hist2@example.com", { historyOnly: true });
    await booking(tenantC, sessionC, "noemail2@example.com", { optIn: false });
    for (const email of ["shop2@example.com", "hist2@example.com", "noemail2@example.com"]) {
      expect(await statusOf(tenantC, email), email).toBeUndefined();
    }
  });

  it("a booking never brings back someone who stopped, and lifts a pending sign-up", async () => {
    for (const status of ["unsubscribed", "bounced", "complained"]) {
      const email = `again-${status}@example.com`;
      await onList(tenantC, email, status);
      await booking(tenantC, sessionC, email);
      expect(await statusOf(tenantC, email), email).toBe(status);
    }
    await onList(tenantC, "signup@example.com", "pending");
    await booking(tenantC, sessionC, "signup@example.com", { source: "eventbrite" });
    expect(await statusOf(tenantC, "signup@example.com")).toBe("subscribed");
  });

  it("turning it off stops adding", async () => {
    expect(await autoAdd(false, true, tenantC, carl)).toBe(0);
    await booking(tenantC, sessionC, "after-off@example.com");
    expect(await statusOf(tenantC, "after-off@example.com")).toBeUndefined();
    await autoAdd(true, false, tenantC, carl);
  });

  it("a teammate without Social still confirms a booking; they just aren't added", async () => {
    // Workspace A: auto-add on. Dave has Bookings but not Social.
    await autoAdd(true);
    const sessionA = await date(alice, serviceA, 72);
    const asPerson = (user: User, id: string) =>
      db.transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: user.id, role: "authenticated" }),
        ]);
        await tx.query(
          "update public.bookings set status = 'confirmed', confirmed_at = now() where id = $1",
          [id],
        );
      });
    const byDave = await booking(tenantA, sessionA, "dave-confirmed@example.com", {
      status: "pending_payment",
    });
    await asPerson(dave, byDave);
    const [{ status }] = await owner<{ status: string }>(
      "select status from public.bookings where id = $1",
      [byDave],
    );
    expect(status).toBe("confirmed");
    expect(await statusOf(tenantA, "dave-confirmed@example.com")).toBeUndefined();

    const byCarol = await booking(tenantA, sessionA, "carol-confirmed@example.com", {
      status: "pending_payment",
    });
    await asPerson(carol, byCarol);
    expect(await statusOf(tenantA, "carol-confirmed@example.com")).toBe("subscribed");
    await autoAdd(false);
  });

  it("one workspace's switch never adds to another's list", async () => {
    const sessionB = await date(bob, await workshop(bob, tenantB), 48);
    await booking(tenantB, sessionB, "b-booker@example.com");
    expect(await statusOf(tenantB, "b-booker@example.com")).toBeUndefined();
    expect(await statusOf(tenantC, "b-booker@example.com")).toBeUndefined();
  });
});

describe("adding, importing, tagging and removing", () => {
  it("adding by hand needs the tick and a real address, and cleans the tags", async () => {
    await expect(
      as(alice, "select public.add_list_subscriber($1, 'x@example.com', '', '{}', false)", [
        tenantA,
      ]),
    ).rejects.toThrow(/needs_consent/);
    await expect(addByHand("not an address")).rejects.toThrow(/bad_email/);
    await addByHand("  Tags@Example.com ", [" Pottery   Class ", "pottery class", "", "VIP", "  "]);
    expect(await subOf(tenantA, "tags@example.com")).toMatchObject({
      status: "subscribed",
      source: "manual",
      tags: ["pottery class", "vip"],
    });
    await addByHand("tags@example.com", ["Kids", "vip"]);
    expect((await subOf(tenantA, "tags@example.com"))!.tags).toEqual([
      "kids",
      "pottery class",
      "vip",
    ]);
    const [{ t }] = await owner<{ t: string[] }>("select private.clean_tags($1) as t", [
      ["x".repeat(60)],
    ]);
    expect(t).toEqual(["x".repeat(40)]);
  });

  it("adding by hand lifts a pending sign-up and refuses someone who stopped", async () => {
    await onList(tenantA, "pending-hand@example.com", "pending");
    await addByHand("pending-hand@example.com");
    expect(await statusOf(tenantA, "pending-hand@example.com")).toBe("subscribed");
    for (const status of ["unsubscribed", "bounced", "complained"]) {
      const email = `hand-${status}@example.com`;
      await onList(tenantA, email, status);
      await expect(addByHand(email), email).rejects.toThrow(/they_stopped/);
      expect(await statusOf(tenantA, email)).toBe(status);
    }
  });

  it("tags several people at once, adding and taking off", async () => {
    const one = await addByHand("tag1@example.com", ["old", "keep"]);
    const two = await addByHand("tag2@example.com", ["old"]);
    const [{ n: changed }] = await as<{ n: number }>(
      alice,
      "select public.tag_list_subscribers($1, $2::uuid[], $3, $4) as n",
      [tenantA, [one, two], [" New  Tag "], ["OLD"]],
    );
    expect(changed).toBe(2);
    expect((await subOf(tenantA, "tag1@example.com"))!.tags).toEqual(["keep", "new tag"]);
    expect((await subOf(tenantA, "tag2@example.com"))!.tags).toEqual(["new tag"]);
  });

  it("an import's dry run writes nothing and gives the same answer as the real one", async () => {
    await onList(tenantA, "imp-existing@example.com", "subscribed", ["a"]);
    await onList(tenantA, "imp-stopped@example.com", "unsubscribed");
    await onList(tenantA, "imp-complained@example.com", "complained");
    await onList(tenantA, "imp-pending@example.com", "pending");
    const rows = [
      {
        email: "imp-new@example.com",
        name: "New Person",
        tags: ["Spring"],
        notes: " Met at the fair ",
      },
      { email: "IMP-NEW@example.com" },
      { email: "imp-existing@example.com", name: "Renamed", tags: ["b"], notes: "x" },
      { email: "imp-stopped@example.com" },
      { email: "imp-complained@example.com" },
      { email: "imp-pending@example.com" },
      { email: "nope" },
      { name: "no email" },
      { email: "  " },
    ];
    const run = (dry: boolean, consentText = "Sign-up sheet at classes, 2025") =>
      as<{ r: unknown }>(
        alice,
        "select public.import_list_subscribers($1, $2::jsonb, $3, true, $4, $5) as r",
        [tenantA, JSON.stringify(rows), ["Imported"], consentText, dry],
      ).then((r) => r[0].r);
    const snapshot = () =>
      owner(
        "select email, name, status, source, tags, notes, consent_text, updated_at from public.subscribers where tenant_id = $1 order by email",
        [tenantA],
      );
    const before = await snapshot();
    const answer = {
      added: 1,
      unchanged: 2,
      stopped: [
        { row: 4, email: "imp-stopped@example.com", status: "unsubscribed" },
        { row: 5, email: "imp-complained@example.com", status: "complained" },
      ],
      bad: [
        { row: 7, reason: "not_an_email" },
        { row: 8, reason: "empty" },
        { row: 9, reason: "empty" },
      ],
      twice: 1,
    };
    expect(await run(true)).toEqual(answer);
    expect(await snapshot()).toEqual(before);

    expect(await run(false)).toEqual(answer);
    expect(
      (
        await owner(
          "select name, status, source, tags, notes, consent_text from public.subscribers where tenant_id = $1 and email = 'imp-new@example.com'",
          [tenantA],
        )
      )[0],
    ).toMatchObject({
      name: "New Person",
      status: "subscribed",
      source: "import",
      tags: ["imported", "spring"],
      notes: "Met at the fair",
      consent_text: expect.stringMatching(/^Sign-up sheet at classes, 2025 /),
    });
    // Everyone already there is exactly as they were.
    const after = await snapshot();
    expect(after.filter((r) => (r as { email: string }).email !== "imp-new@example.com")).toEqual(
      before,
    );

    // The same file again changes nothing.
    expect(await run(false)).toMatchObject({ added: 0, unchanged: 3, twice: 1 });
    expect(await snapshot()).toEqual(after);

    await expect(
      as(alice, "select public.import_list_subscribers($1, '[]'::jsonb, '{}', false, 'x', true)", [
        tenantA,
      ]),
    ).rejects.toThrow(/needs_consent/);
    await expect(run(true, "   ")).rejects.toThrow(/needs_consent_text/);
  });

  it("unsubscribing for someone keeps them; removing them then is refused", async () => {
    const id = await addByHand("leaver@example.com");
    await as(alice, "select public.unsubscribe_list_subscriber($1, $2)", [tenantA, id]);
    await as(alice, "select public.unsubscribe_list_subscriber($1, $2)", [tenantA, id]);
    expect(await statusOf(tenantA, "leaver@example.com")).toBe("unsubscribed");
    await expect(
      as(alice, "select public.remove_list_subscriber($1, $2)", [tenantA, id]),
    ).rejects.toThrow(/they_stopped/);
    for (const status of ["bounced", "complained"]) {
      const other = await onList(tenantA, `rm-${status}@example.com`, status);
      await expect(
        as(alice, "select public.remove_list_subscriber($1, $2)", [tenantA, other]),
      ).rejects.toThrow(/they_stopped/);
    }
    const stays = await addByHand("goes@example.com");
    await as(alice, "select public.remove_list_subscriber($1, $2)", [tenantA, stays]);
    expect(await statusOf(tenantA, "goes@example.com")).toBeUndefined();
  });
});

describe("website sign-ups", () => {
  type Signup = { status: string; subscriber_id: string; send: boolean };
  const signup = (email: string, tenant = tenantA) =>
    service<{ r: Signup }>(
      "select public.list_website_signup($1, $2, 'Web Person', 'Yes, send me news') as r",
      [tenant, email],
    ).then((r) => r[0].r);
  const confirmClick = (tenant: string, id: string) =>
    service<{ r: string }>("select public.list_confirm_subscriber($1, $2) as r", [tenant, id]).then(
      (r) => r[0].r,
    );

  it("waits for the click, and sends the confirmation at most once in ten minutes", async () => {
    const first = await signup("Web@Example.com");
    expect(first).toMatchObject({ status: "check_email", send: true });
    expect(await subOf(tenantA, "web@example.com")).toMatchObject({
      status: "pending",
      source: "website",
    });
    expect(await signup("web@example.com")).toMatchObject({ status: "check_email", send: false });
    await owner(
      "update public.subscribers set confirm_sent_at = now() - interval '11 minutes' where id = $1",
      [first.subscriber_id],
    );
    expect(await signup("web@example.com")).toMatchObject({ status: "check_email", send: true });
    expect(await statusOf(tenantA, "web@example.com")).toBe("pending");

    expect(await confirmClick(tenantA, first.subscriber_id)).toBe("confirmed");
    expect(await statusOf(tenantA, "web@example.com")).toBe("subscribed");
    expect(await confirmClick(tenantA, first.subscriber_id)).toBe("already");
    expect(await signup("web@example.com")).toMatchObject({ status: "subscribed", send: false });
    await expect(signup("not-an-email")).rejects.toThrow(/bad_email/);
  });

  it("never changes someone who stopped; only their click brings them back", async () => {
    for (const status of ["unsubscribed", "bounced", "complained"]) {
      const email = `web-${status}@example.com`;
      const id = await onList(tenantA, email, status);
      const r = await signup(email);
      expect(r).toMatchObject({ status: "check_email", subscriber_id: id });
      expect(await statusOf(tenantA, email), email).toBe(status);
      expect(await confirmClick(tenantA, id)).toBe("confirmed");
      expect(await subOf(tenantA, email)).toMatchObject({
        status: "subscribed",
        source: "website",
      });
    }
  });

  it("a confirmation link only works in its own workspace", async () => {
    const { subscriber_id } = await signup("cross@example.com");
    expect(await confirmClick(tenantB, subscriber_id)).toBe("gone");
    expect(await statusOf(tenantA, "cross@example.com")).toBe("pending");
  });
});

describe("sending set-up", () => {
  let tenantD: string;
  let dora: User;

  beforeAll(async () => {
    dora = await person("dora@d.test");
    tenantD = await tenantFor(dora, "D Studio");
  });

  it("names each thing missing, in turn", async () => {
    expect(await problem(tenantD, dora)).toBe("no_sender");
    await saveSettings(tenantD, dora, "hello@d-studio.com", "");
    expect(await problem(tenantD, dora)).toBe("domain_unverified");
    await noteDomain(tenantD, "d-studio.com", true, false);
    expect(await problem(tenantD, dora)).toBe("domain_unverified");
    await noteDomain(tenantD, "d-studio.com", false, true);
    expect(await problem(tenantD, dora)).toBe("domain_unverified");
    await noteDomain(tenantD, "other.com", true, true);
    expect(await problem(tenantD, dora)).toBe("domain_unverified");
    await noteDomain(tenantD, "d-studio.com", true, true);
    expect(await problem(tenantD, dora)).toBe("no_address");
    await saveSettings(tenantD, dora, "hello@d-studio.com", "  ");
    expect(await problem(tenantD, dora)).toBe("no_address");
    await saveSettings(tenantD, dora, "hello@d-studio.com", "3 Main St, Philadelphia");
    expect(await problem(tenantD, dora)).toBeNull();
  });

  it("a new sender domain forgets what Postmark said about the old one", async () => {
    await saveSettings(tenantD, dora, "hello@new-domain.com", "3 Main St");
    const [s] = await owner<{ domain: string; dkim_verified: boolean }>(
      "select domain, dkim_verified from public.email_list_settings where tenant_id = $1",
      [tenantD],
    );
    expect(s).toEqual({ domain: "", dkim_verified: false });
    expect(await problem(tenantD, dora)).toBe("domain_unverified");
  });

  it("refuses a bad sender or reply-to address", async () => {
    await expect(saveSettings(tenantD, dora, "nope", "x")).rejects.toThrow(/bad_sender/);
    await expect(saveSettings(tenantD, dora, "a@d-studio.com", "x", "nope")).rejects.toThrow(
      /bad_reply_to/,
    );
  });
});

describe("audiences and campaigns", () => {
  let tenantE: string;
  let erin: User;
  let sessionE: string;
  let otherSession: string;

  beforeAll(async () => {
    erin = await person("erin@e.test");
    tenantE = await tenantFor(erin, "E Studio");
    const svc = await workshop(erin, tenantE);
    sessionE = await date(erin, svc, 48);
    otherSession = await date(erin, svc, 96);
    const add = (email: string, status: string, tags: string[] = []) =>
      onList(tenantE, email, status, tags);
    await add("sub-booked@example.com", "subscribed", ["kids"]);
    await add("sub-only@example.com", "subscribed", ["kids", "vip"]);
    await add("sub-cancelled@example.com", "subscribed");
    await add("unsub-booked@example.com", "unsubscribed", ["kids"]);
    await add("bounced-booked@example.com", "bounced");
    await add("complained-booked@example.com", "complained");
    await add("pending@example.com", "pending", ["kids"]);
    await booking(tenantE, sessionE, "sub-booked@example.com", { source: "manual" });
    await booking(tenantE, sessionE, "unsub-booked@example.com", { source: "manual" });
    await booking(tenantE, sessionE, "bounced-booked@example.com", { source: "manual" });
    await booking(tenantE, sessionE, "complained-booked@example.com", { source: "manual" });
    await booking(tenantE, sessionE, "stranger@example.com", { source: "manual" });
    await booking(tenantE, sessionE, "stranger@example.com", { source: "manual" }); // twice
    await booking(tenantE, sessionE, "sub-cancelled@example.com", {
      source: "manual",
      status: "cancelled",
    });
    await booking(tenantE, otherSession, "other-date@example.com", { source: "manual" });
  });

  const count = (audience: object) => audienceCount(audience, erin, tenantE);

  it("counts each kind of audience", async () => {
    expect(await count({ kind: "all" })).toBe(3);
    expect(await count({ kind: "booked" })).toBe(1);
    expect(await count({ kind: "tag", tag: " KIDS " })).toBe(2);
    expect(await count({ kind: "tag", tag: "vip" })).toBe(1);
    expect(await count({ kind: "tag", tag: "nobody" })).toBe(0);
    // That date's confirmed bookings, on the list or not, unsubscribed or not;
    // never a bounce or complaint, never a cancelled booking, each once.
    expect(await count({ kind: "session", session_id: sessionE })).toBe(3);
  });

  it("refuses an audience it can't understand, or another workspace's date", async () => {
    const sessionA = await date(alice, serviceA, 24);
    for (const audience of [
      {},
      { kind: "everyone" },
      { kind: "tag" },
      { kind: "tag", tag: "   " },
      { kind: "session" },
      { kind: "session", session_id: "not-a-uuid" },
      { kind: "session", session_id: sessionA },
    ]) {
      await expect(count(audience), JSON.stringify(audience)).rejects.toThrow(/bad_audience/);
    }
    await expect(
      as(erin, "select public.email_audience_count($1, '[]'::jsonb)", [tenantE]),
    ).rejects.toThrow(/bad_audience/);
  });

  it("saves a draft, cleaning the audience, and edits only drafts", async () => {
    const id = await saveCampaign({ kind: "tag", tag: " Kids ", extra: 1 }, null, erin, tenantE);
    const [c] = await owner<{ audience: object; status: string; created_by: string }>(
      "select audience, status, created_by from public.email_campaigns where id = $1",
      [id],
    );
    expect(c).toEqual({
      audience: { kind: "tag", tag: "kids" },
      status: "draft",
      created_by: erin.id,
    });
    await saveCampaign({ kind: "all" }, id, erin, tenantE, "New subject");
    await expect(saveCampaign({ kind: "all" }, null, erin, tenantE, "   ")).rejects.toThrow(
      /needs_subject/,
    );
    await expect(
      as(
        erin,
        "select public.save_email_campaign($1, null, null, 'Hi', '', '{\"kind\":\"all\"}', '')",
        [tenantE],
      ),
    ).rejects.toThrow(/bad_html/);
    await cancel(id, erin, tenantE);
    await expect(saveCampaign({ kind: "all" }, id, erin, tenantE)).rejects.toThrow(/not_a_draft/);
  });

  it("can't be scheduled until sending is set up, each problem by name", async () => {
    const id = await saveCampaign({ kind: "all" }, null, erin, tenantE);
    await expect(schedule(id, null, erin, tenantE)).rejects.toThrow(/no_sender/);
    await saveSettings(tenantE, erin, "news@e-studio.com", "");
    await expect(schedule(id, null, erin, tenantE)).rejects.toThrow(/domain_unverified/);
    await noteDomain(tenantE, "e-studio.com", true, false);
    await expect(schedule(id, null, erin, tenantE)).rejects.toThrow(/domain_unverified/);
    await noteDomain(tenantE, "e-studio.com");
    await expect(schedule(id, null, erin, tenantE)).rejects.toThrow(/no_address/);
    expect(await campaignStatus(id)).toBe("draft");
    await saveSettings(tenantE, erin, "news@e-studio.com", "5 Main St");

    const past = new Date(Date.now() - 10 * 60_000).toISOString();
    await expect(schedule(id, past, erin, tenantE)).rejects.toThrow(/in_the_past/);
    const farOff = new Date(Date.now() + 400 * 86400_000).toISOString();
    await expect(schedule(id, farOff, erin, tenantE)).rejects.toThrow(/too_far/);
    await schedule(id, soon(24), erin, tenantE);
    expect(await campaignStatus(id)).toBe("scheduled");
    await expect(schedule(id, soon(24), erin, tenantE)).rejects.toThrow(/not_a_draft/);
    await expect(saveCampaign({ kind: "all" }, id, erin, tenantE)).rejects.toThrow(/not_a_draft/);
    await cancel(id, erin, tenantE);
    expect(await campaignStatus(id)).toBe("canceled");
    await expect(cancel(id, erin, tenantE)).rejects.toThrow(/already_started/);
    await expect(schedule(id, null, erin, tenantE)).rejects.toThrow(/not_a_draft/);
  });

  it("cancels only a draft or a campaign that hasn't started", async () => {
    const draft = await saveCampaign({ kind: "all" }, null, erin, tenantE);
    await cancel(draft, erin, tenantE);
    expect(await campaignStatus(draft)).toBe("canceled");
    for (const status of ["sending", "sent"]) {
      const id = await saveCampaign({ kind: "all" }, null, erin, tenantE);
      await owner("update public.email_campaigns set status = $2 where id = $1", [id, status]);
      await expect(cancel(id, erin, tenantE), status).rejects.toThrow(/already_started/);
      expect(await campaignStatus(id)).toBe(status);
    }
  });

  it('"send now" is due at once', async () => {
    const id = await saveCampaign({ kind: "all" }, null, erin, tenantE);
    await schedule(id, null, erin, tenantE);
    const due = await service<{ id: string }>("select id from public.due_email_campaigns(50)");
    expect(due.map((d) => d.id)).toContain(id);
  });
});

describe("what the review asked for", () => {
  it("a sending domain belongs to the workspace that set it up, which can come back to it", async () => {
    await noteDomain(tenantA, "claimed-a.com");
    // Workspace B can't take it, by name or by Postmark's id.
    await expect(noteDomain(tenantB, "claimed-a.com")).rejects.toThrow(/domain_taken/);
    const [{ who }] = await service<{ who: string | null }>(
      "select public.email_domain_claimant('claimed-a.com', -1) as who",
    );
    expect(who).toBe(tenantA);
    // A moves to another sender, then back: still theirs.
    await saveSettings(tenantA, alice, "hi@elsewhere.com", "1 Main St");
    await noteDomain(tenantA, "claimed-a.com");
    const [{ domain }] = await owner<{ domain: string }>(
      "select domain from public.email_list_settings where tenant_id = $1",
      [tenantA],
    );
    expect(domain).toBe("claimed-a.com");
    await expect(
      as(alice, "select public.email_domain_claimant('claimed-a.com', -1)"),
    ).rejects.toThrow(/permission denied/);
  });

  it("the same press of Send finds its campaign instead of making a second", async () => {
    const key = "6a1d2b3c-4a5e-4f60-8b7a-1c2d3e4f5a6b";
    const save = () =>
      as<{ id: string }>(
        alice,
        "select public.save_email_campaign($1, null, null, 'News', '', '{\"kind\":\"all\"}'::jsonb, '<p>Hi</p>', $2) as id",
        [tenantA, key],
      ).then((r) => r[0].id);
    const first = await save();
    expect(await save()).toBe(first);
    const [{ n: count }] = await owner<{ n: number }>(
      "select count(*)::int as n from public.email_campaigns where tenant_id = $1 and request_key = $2",
      [tenantA, key],
    );
    expect(count).toBe(1);
    // Another workspace using the same key gets its own.
    const [{ id: other }] = await as<{ id: string }>(
      bob,
      "select public.save_email_campaign($1, null, null, 'News', '', '{\"kind\":\"all\"}'::jsonb, '<p>Hi</p>', $2) as id",
      [tenantB, key],
    );
    expect(other).not.toBe(first);
  });

  it("a sign-up never mails an address that bounced or complained", async () => {
    for (const status of ["bounced", "complained"]) {
      const email = `stopped-${status}@example.com`;
      await owner(
        "insert into public.subscribers (tenant_id, email, status, source) values ($1, $2, $3, 'manual')",
        [tenantA, email, status],
      );
      const [{ r }] = await service<{ r: { status: string; send: boolean } }>(
        "select public.list_website_signup($1, $2, '', 'web') as r",
        [tenantA, email],
      );
      expect(r).toMatchObject({ status: "check_email", send: false });
      expect((await subOf(tenantA, email))!.status).toBe(status);
    }
  });

  it("lists every tag in use with its count, to people with Social only", async () => {
    await as(alice, "select public.add_list_subscriber($1, 'tag1@example.com', '', $2, true)", [
      tenantA,
      ["Wheel", "glaze"],
    ]);
    const rows = await as<{ tag: string; people: number }>(
      carol,
      "select * from public.email_list_tags($1)",
      [tenantA],
    );
    expect(rows.map((r) => r.tag)).toEqual(expect.arrayContaining(["wheel", "glaze"]));
    await expect(
      as(dave, "select * from public.email_list_tags($1)", [tenantA]),
    ).rejects.toMatchObject(DENIED);
    await expect(
      as(bob, "select * from public.email_list_tags($1)", [tenantA]),
    ).rejects.toMatchObject(DENIED);
  });
});
