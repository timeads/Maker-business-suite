import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Sending a campaign from Your list, in the database:
 *   - starting is safe to call twice, and writes one send per address;
 *   - each send is handed out once, whoever asks; a send never finished is
 *     "unsure" after 15 minutes and never handed out again; a whole batch the
 *     mail service refused goes back, three tries at most;
 *   - people who stopped before their turn are skipped (class news: only a
 *     bounce or complaint skips);
 *   - Postmark's events find our send by its message id, each event once,
 *     and never put anyone back on the list;
 *   - the unsubscribe link takes the address off for good.
 * Who reads and writes, and the list's own rules, are in email-list.test.ts.
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let serviceA: string;
let n = 0;

const soon = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const owner = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;

async function person(email: string): Promise<User> {
  return { id: await createUser(db, email), email };
}

let domainIds = 0;

async function tenantFor(user: User, name: string, domain: string): Promise<string> {
  const [{ id }] = await as<{ id: string }>(
    user,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  await as(
    user,
    "select public.save_email_list_settings($1, '', $2, '', '1 Main St', false, false)",
    [id, `hello@${domain}`],
  );
  domainIds += 1;
  await service(
    "select public.note_email_domain($1, $2, $3, 'pm._domainkey', 'k=rsa', 'pm-bounces', 'pm.mtasv.net', true, true)",
    [id, domain, domainIds],
  );
  return id;
}

async function onList(tenant: string, email: string, status = "subscribed", tags: string[] = []) {
  const [{ id }] = await owner<{ id: string }>(
    `insert into public.subscribers (tenant_id, email, name, status, source, tags)
     values ($1, $2, $3, $4, 'manual', $5) returning id`,
    [tenant, email, email.split("@")[0], status, tags],
  );
  return id;
}

async function session(hours: number): Promise<string> {
  const [{ id }] = await as<{ id: string }>(
    alice,
    "select public.add_session($1, $2, null) as id",
    [serviceA, soon(hours)],
  );
  return id;
}

async function booking(sessionId: string, email: string) {
  n += 1;
  await owner(
    `insert into public.bookings
       (tenant_id, session_id, customer_name, customer_email, status, currency, manage_token_hash,
        source, confirmed_at)
     values ($1, $2, $3, $4, 'confirmed', 'USD', $5, 'manual', now())`,
    [tenantA, sessionId, `Person ${n}`, email, `hash-${n}-${Math.random()}`],
  );
}

const statusOf = async (tenant: string, email: string) =>
  (
    await owner<{ status: string }>(
      "select status from public.subscribers where tenant_id = $1 and email = $2",
      [tenant, email],
    )
  )[0]?.status;

/** A campaign scheduled for now, by its workspace's owner. */
async function due(audience: object, user = alice, tenant = tenantA): Promise<string> {
  const [{ id }] = await as<{ id: string }>(
    user,
    "select public.save_email_campaign($1, null, null, 'News', '', $2::jsonb, '<p>Hi</p>') as id",
    [tenant, JSON.stringify(audience)],
  );
  await as(user, "select public.schedule_email_campaign($1, $2, null)", [tenant, id]);
  return id;
}

const start = (id: string) =>
  service<{ s: string }>("select public.start_email_campaign($1) as s", [id]).then((r) => r[0].s);
type Claimed = { id: string; email: string; name: string; subscriber_id: string | null };
const claim = (id: string, limit = 100) =>
  service<Claimed>("select * from public.claim_email_campaign_sends($1, $2)", [id, limit]);
type Result = { id: string; outcome: string; message_id?: string; detail?: string };
const finish = (results: Result[]) =>
  service<{ n: number }>("select public.finish_email_campaign_sends($1::jsonb) as n", [
    JSON.stringify(results),
  ]).then((r) => r[0].n);

type Campaign = {
  status: string;
  recipient_count: number | null;
  from_name: string;
  from_email: string;
  reply_to: string;
  problem: string;
};
const campaign = async (id: string) =>
  (
    await owner<Campaign>(
      "select status, recipient_count, from_name, from_email, reply_to, problem from public.email_campaigns where id = $1",
      [id],
    )
  )[0];
const sends = (id: string) =>
  owner<{ id: string; email: string; status: string; tries: number; message_id: string | null }>(
    "select id, email, status, tries, message_id from public.email_campaign_sends where campaign_id = $1 order by email",
    [id],
  );

beforeAll(async () => {
  db = await createTestDb();
  alice = await person("alice@a.test");
  bob = await person("bob@b.test");
  tenantA = await tenantFor(alice, "A Studio", "a-studio.com");
  tenantB = await tenantFor(bob, "B Studio", "b-studio.com");
  const [{ id }] = await as<{ id: string }>(
    alice,
    "select public.save_service($1, null, 'workshop', 'Rug tufting', '', 120, 0, 20, true) as id",
    [tenantA],
  );
  serviceA = id;
}, 60_000);

describe("starting and handing out", () => {
  let id: string;

  beforeAll(async () => {
    for (let i = 1; i <= 7; i += 1)
      await onList(tenantA, `p${i}@example.com`, "subscribed", ["seven"]);
    await onList(tenantA, "out@example.com", "unsubscribed", ["seven"]);
    await onList(tenantA, "waiting@example.com", "pending", ["seven"]);
    await onList(tenantB, "p1@example.com", "subscribed", ["seven"]);
    id = await due({ kind: "tag", tag: "seven" });
  });

  it("isn't started before its time, and is safe to start twice", async () => {
    const [{ id: later }] = await as<{ id: string }>(
      alice,
      "select public.save_email_campaign($1, null, null, 'Later', '', '{\"kind\":\"all\"}', '<p>x</p>') as id",
      [tenantA],
    );
    await as(alice, "select public.schedule_email_campaign($1, $2, $3)", [tenantA, later, soon(5)]);
    expect(await start(later)).toBe("scheduled");
    expect(
      await service("select 1 from public.email_campaign_sends where campaign_id = $1", [later]),
    ).toEqual([]);

    expect(await start(id)).toBe("sending");
    expect(await start(id)).toBe("sending");
    expect(await campaign(id)).toMatchObject({
      status: "sending",
      recipient_count: 7,
      from_name: "A Studio",
      from_email: "hello@a-studio.com",
      reply_to: "hello@a-studio.com",
    });
    const rows = await sends(id);
    expect(rows.map((r) => r.email)).toEqual([1, 2, 3, 4, 5, 6, 7].map((i) => `p${i}@example.com`));
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["queued"]));
    expect(await start("00000000-0000-0000-0000-000000000000")).toBe("gone");
  });

  it("two workers never get the same send, and the campaign ends as sent", async () => {
    // p7 leaves before their turn; their send is skipped, not sent.
    await owner(
      "update public.subscribers set status = 'unsubscribed' where tenant_id = $1 and email = 'p7@example.com'",
      [tenantA],
    );
    const seen: string[] = [];
    let mid = 0;
    for (let round = 0; round < 5; round += 1) {
      for (const worker of [1, 2]) {
        const batch = await claim(id, 2);
        expect(batch.length, `worker ${worker}`).toBeLessThanOrEqual(2);
        seen.push(...batch.map((b) => b.id));
        await finish(
          batch.map((b) => ({ id: b.id, outcome: "sent", message_id: `msg-a-${(mid += 1)}` })),
        );
        // Finishing again changes nothing: only a send still marked sending changes.
        expect(
          await finish(batch.map((b) => ({ id: b.id, outcome: "failed", detail: "late" }))),
        ).toBe(0);
      }
    }
    expect(seen.length).toBe(6);
    expect(new Set(seen).size).toBe(6);
    const rows = await sends(id);
    expect(rows.filter((r) => r.status === "sent").length).toBe(6);
    expect(rows.find((r) => r.email === "p7@example.com")!.status).toBe("skipped");
    expect(rows.every((r) => r.tries <= 1)).toBe(true);
    expect((await campaign(id)).status).toBe("sent");
    expect(await claim(id)).toEqual([]);
    const [{ f }] = await service<{ f: Record<string, number> }>(
      "select public.email_campaign_figures($1, $2) as f",
      [tenantA, id],
    );
    expect(f).toMatchObject({ total: 7, sent: 6, skipped: 1, waiting: 0, failed: 0 });
  });

  it("only the campaign's own workspace's people are written", async () => {
    const [{ t }] = await owner<{ t: string[] }>(
      "select array_agg(distinct tenant_id::text) as t from public.email_campaign_sends where campaign_id = $1",
      [id],
    );
    expect(t).toEqual([tenantA]);
  });
});

describe("sends we lose track of", () => {
  let id: string;

  beforeAll(async () => {
    for (const p of ["u1", "u2", "u3", "u4"])
      await onList(tenantA, `${p}@example.com`, "subscribed", ["four"]);
    id = await due({ kind: "tag", tag: "four" });
    await start(id);
  });

  it("a send never finished is unsure after 15 minutes and never handed out again", async () => {
    const [lost] = await claim(id, 1);
    expect(await claim(id, 0)).toHaveLength(1); // a limit below one still hands out one
    await owner(
      "update public.email_campaign_sends set claimed_at = now() - interval '16 minutes' where id = $1",
      [lost.id],
    );
    const next = await claim(id, 10);
    expect(next.map((c) => c.id)).not.toContain(lost.id);
    const row = (await sends(id)).find((r) => r.id === lost.id)!;
    expect(row.status).toBe("unsure");
    expect(await finish([{ id: lost.id, outcome: "sent", message_id: "too-late" }])).toBe(0);
    expect((await sends(id)).find((r) => r.id === lost.id)!.status).toBe("unsure");
  });

  it("a refused batch goes back without costing a try, and the campaign waits", async () => {
    const waiting = (await sends(id)).filter((r) => r.status === "sending");
    expect(waiting.length).toBe(3);
    const [back, ...rest] = waiting;
    await finish(rest.map((r) => ({ id: r.id, outcome: "sent", message_id: `msg-u-${r.email}` })));
    expect(await finish([{ id: back.id, outcome: "queued" }])).toBe(1);
    expect((await sends(id)).find((r) => r.id === back.id)).toMatchObject({
      status: "queued",
      tries: 0,
    });
    // Set aside for five minutes: the worker doesn't see it meanwhile.
    const listed = await service<{ id: string }>("select id from public.due_email_campaigns(50)");
    expect(listed.map((r) => r.id)).not.toContain(id);
    // However often Postmark refuses, nobody's send is used up.
    for (let i = 0; i < 5; i++) {
      const [again] = await claim(id, 10);
      expect(again.id).toBe(back.id);
      await finish([{ id: again.id, outcome: "queued" }]);
    }
    expect((await sends(id)).find((r) => r.id === back.id)).toMatchObject({
      status: "queued",
      tries: 0,
    });
    const [last] = await claim(id, 10);
    await finish([{ id: last.id, outcome: "sent", message_id: "msg-u-last" }]);
    expect(await claim(id, 10)).toEqual([]);
    expect((await campaign(id)).status).toBe("sent");
    const [{ f }] = await service<{ f: Record<string, number> }>(
      "select public.email_campaign_figures($1, $2) as f",
      [tenantA, id],
    );
    expect(f).toMatchObject({ total: 4, sent: 3, unsure: 1, failed: 0, waiting: 0 });
  });

  it("a batch refused for good fails after three tries and says why", async () => {
    const other = await due({ kind: "all" });
    await start(other);
    let rows = await claim(other, 1);
    expect(rows).toHaveLength(1);
    const target = rows[0].id;
    for (let i = 1; i <= 3; i++) {
      await finish([{ id: target, outcome: "refused", detail: "The mail service refused (401)." }]);
      const row = (await sends(other)).find((r) => r.id === target)!;
      expect(row.status).toBe(i < 3 ? "queued" : "failed");
      const c = await campaign(other);
      expect(c.problem).toContain("refused");
      const listed = await service<{ id: string }>("select id from public.due_email_campaigns(50)");
      expect(listed.map((r) => r.id)).not.toContain(other);
      if (i < 3) {
        rows = await claim(other, 1);
        expect(rows[0].id).toBe(target);
      }
    }
    await db.query("update public.email_campaigns set status = 'canceled' where id = $1", [other]);
  });

  it("a campaign set aside by the worker isn't due until its time comes", async () => {
    const other = await due({ kind: "all" });
    await service("select public.hold_email_campaign($1, 3600)", [other]);
    const listed = await service<{ id: string }>("select id from public.due_email_campaigns(50)");
    expect(listed.map((r) => r.id)).not.toContain(other);
    await db.query(
      "update public.email_campaigns set next_attempt_at = now() - interval '1 second' where id = $1",
      [other],
    );
    const again = await service<{ id: string }>("select id from public.due_email_campaigns(50)");
    expect(again.map((r) => r.id)).toContain(other);
    await db.query("update public.email_campaigns set status = 'canceled' where id = $1", [other]);
  });

  it("an outcome it doesn't know changes nothing", async () => {
    expect(await finish([{ id: "00000000-0000-0000-0000-000000000000", outcome: "sent" }])).toBe(0);
    await expect(service("select public.finish_email_campaign_sends('{}'::jsonb)")).rejects.toThrow(
      /bad_results/,
    );
  });
});

describe("when sending isn't set up any more", () => {
  it("a due campaign goes back to draft with the problem, and sends nothing", async () => {
    const [{ id: tenantC }] = await as<{ id: string }>(
      alice,
      "select id from public.create_tenant('C Studio', 'America/New_York', 'USD')",
    );
    await as(
      alice,
      "select public.save_email_list_settings($1, '', 'a@c-studio.com', '', '1 Main St', false, false)",
      [tenantC],
    );
    await service(
      "select public.note_email_domain($1, 'c-studio.com', 9001, '', '', '', '', true, true)",
      [tenantC],
    );
    await onList(tenantC, "c1@example.com");
    const id = await due({ kind: "all" }, alice, tenantC);
    await service(
      "select public.note_email_domain($1, 'c-studio.com', 9001, '', '', '', '', true, false)",
      [tenantC],
    );
    expect(await start(id)).toBe("draft");
    expect(await campaign(id)).toMatchObject({ status: "draft", problem: "domain_unverified" });
    expect(await sends(id)).toEqual([]);
  });
});

describe("class news", () => {
  let id: string;

  beforeAll(async () => {
    const date = await session(48);
    await onList(tenantA, "cn-sub@example.com");
    await onList(tenantA, "cn-unsub@example.com", "unsubscribed");
    await onList(tenantA, "cn-bounced@example.com", "bounced");
    await onList(tenantA, "cn-later-unsub@example.com");
    await onList(tenantA, "cn-later-bounce@example.com");
    for (const e of [
      "cn-sub",
      "cn-unsub",
      "cn-bounced",
      "cn-stranger",
      "cn-later-unsub",
      "cn-later-bounce",
    ]) {
      await booking(date, `${e}@example.com`);
    }
    id = await due({ kind: "session", session_id: date });
    await start(id);
  });

  it("goes to the date's bookings, unsubscribed or not; a bounce or complaint skips", async () => {
    expect((await sends(id)).map((r) => r.email)).toEqual([
      "cn-later-bounce@example.com",
      "cn-later-unsub@example.com",
      "cn-stranger@example.com",
      "cn-sub@example.com",
      "cn-unsub@example.com",
    ]);
    await owner(
      "update public.subscribers set status = 'unsubscribed' where tenant_id = $1 and email = 'cn-later-unsub@example.com'",
      [tenantA],
    );
    await owner(
      "update public.subscribers set status = 'complained' where tenant_id = $1 and email = 'cn-later-bounce@example.com'",
      [tenantA],
    );
    const got = await claim(id, 100);
    expect(got.map((c) => c.email).sort()).toEqual([
      "cn-later-unsub@example.com",
      "cn-stranger@example.com",
      "cn-sub@example.com",
      "cn-unsub@example.com",
    ]);
    expect(got.find((c) => c.email === "cn-stranger@example.com")!.subscriber_id).toBeNull();
    expect((await sends(id)).find((r) => r.email === "cn-later-bounce@example.com")!.status).toBe(
      "skipped",
    );
    await finish(got.map((c) => ({ id: c.id, outcome: "sent", message_id: `msg-cn-${c.email}` })));
  });

  it("the unsubscribe link writes down someone not on the list, so a booking never adds them", async () => {
    const stranger = (await sends(id)).find((r) => r.email === "cn-stranger@example.com")!;
    const info = () =>
      service<{ i: { workspace: string; unsubscribed: boolean } }>(
        "select public.list_unsubscribe_info($1) as i",
        [stranger.id],
      ).then((r) => r[0].i);
    expect(await info()).toEqual({ workspace: "A Studio", unsubscribed: false });
    const unsubscribe = () =>
      service<{ ok: boolean }>("select public.list_unsubscribe_send($1) as ok", [stranger.id]).then(
        (r) => r[0].ok,
      );
    expect(await unsubscribe()).toBe(true);
    expect(await unsubscribe()).toBe(true);
    expect(await statusOf(tenantA, "cn-stranger@example.com")).toBe("unsubscribed");
    expect(await info()).toEqual({ workspace: "A Studio", unsubscribed: true });
    expect(
      await service<{ ok: boolean }>(
        "select public.list_unsubscribe_send(gen_random_uuid()) as ok",
      ),
    ).toEqual([{ ok: false }]);

    await as(alice, "select public.set_email_list_auto_add($1, true, false)", [tenantA]);
    const date = await session(120);
    await owner(
      `insert into public.bookings
         (tenant_id, session_id, customer_name, customer_email, status, currency, manage_token_hash,
          source, confirmed_at)
       values ($1, $2, 'Stranger', 'cn-stranger@example.com', 'confirmed', 'USD', 'hash-stranger', 'online', now())`,
      [tenantA, date],
    );
    expect(await statusOf(tenantA, "cn-stranger@example.com")).toBe("unsubscribed");
    await as(alice, "select public.set_email_list_auto_add($1, false, false)", [tenantA]);
  });

  it("the unsubscribe link leaves a bounce or complaint as it is", async () => {
    const later = (await sends(id)).find((r) => r.email === "cn-later-bounce@example.com")!;
    await service("select public.list_unsubscribe_send($1)", [later.id]);
    expect(await statusOf(tenantA, "cn-later-bounce@example.com")).toBe("complained");
  });
});

describe("Postmark's events", () => {
  let id: string;
  const msg = (email: string) => `pm-${email}`;
  let k = 0;

  const event = async (payload: object, eventId = `ev-${(k += 1)}`) => {
    const [{ queued }] = await service<{ queued: boolean }>(
      "select public.enqueue_postmark_list_event($1, $2::jsonb) as queued",
      [eventId, JSON.stringify(payload)],
    );
    await service("select public.apply_postmark_list_events(100)");
    const [row] = await owner<{ outcome: string; applied_at: string | null; attempts: number }>(
      "select outcome, applied_at, attempts from private.postmark_list_events where id = $1",
      [eventId],
    );
    return { queued, ...row };
  };
  const sendOf = async (email: string) =>
    (
      await owner<Record<string, string | null>>(
        "select * from public.email_campaign_sends where campaign_id = $1 and email = $2",
        [id, email],
      )
    )[0];

  const people = [
    "pm-deliver",
    "pm-hard",
    "pm-soft",
    "pm-spam",
    "pm-unsub",
    "pm-suppress-bounce",
    "pm-unsuppress",
    "pm-order",
    "pm-order2",
    "pm-null",
  ];

  beforeAll(async () => {
    for (const p of people) await onList(tenantA, `${p}@example.com`, "subscribed", ["pm"]);
    // B has the same addresses on its own list.
    for (const p of people) await onList(tenantB, `${p}@example.com`, "subscribed");
    id = await due({ kind: "tag", tag: "pm" });
    await start(id);
    const got = await claim(id, 100);
    await finish(got.map((c) => ({ id: c.id, outcome: "sent", message_id: msg(c.email) })));
  });

  it("delivery, opens and clicks only stamp the send", async () => {
    const e = "pm-deliver@example.com";
    for (const [type, outcome] of [
      ["Delivery", "delivered"],
      ["Open", "opened"],
      ["Click", "clicked"],
    ]) {
      expect(await event({ RecordType: type, MessageID: msg(e) })).toMatchObject({
        queued: true,
        outcome,
      });
    }
    const s = await sendOf(e);
    expect(s.delivered_at).not.toBeNull();
    expect(s.opened_at).not.toBeNull();
    expect(s.clicked_at).not.toBeNull();
    expect(await statusOf(tenantA, e)).toBe("subscribed");
  });

  it("a hard bounce takes the address off; a soft one only stamps the send", async () => {
    expect(
      await event({
        RecordType: "Bounce",
        Type: "HardBounce",
        MessageID: msg("pm-hard@example.com"),
      }),
    ).toMatchObject({ outcome: "bounced" });
    expect(await statusOf(tenantA, "pm-hard@example.com")).toBe("bounced");
    expect(
      await event({
        RecordType: "Bounce",
        Type: "SoftBounce",
        MessageID: msg("pm-soft@example.com"),
      }),
    ).toMatchObject({ outcome: "soft bounce" });
    expect(await statusOf(tenantA, "pm-soft@example.com")).toBe("subscribed");
    expect((await sendOf("pm-soft@example.com")).bounced_at).not.toBeNull();
    // A bounce that doesn't say what kind is not taken as a hard one.
    expect(
      await event({ RecordType: "Bounce", MessageID: msg("pm-null@example.com") }),
    ).toMatchObject({ outcome: "soft bounce" });
    expect(await statusOf(tenantA, "pm-null@example.com")).toBe("subscribed");
  });

  it("a complaint and Postmark's suppressions take the address off", async () => {
    await event({ RecordType: "SpamComplaint", MessageID: msg("pm-spam@example.com") });
    expect(await statusOf(tenantA, "pm-spam@example.com")).toBe("complained");
    expect((await sendOf("pm-spam@example.com")).complained_at).not.toBeNull();

    await event({
      RecordType: "SubscriptionChange",
      SuppressSending: true,
      SuppressionReason: "ManualSuppression",
      MessageID: msg("pm-unsub@example.com"),
    });
    expect(await statusOf(tenantA, "pm-unsub@example.com")).toBe("unsubscribed");
    expect((await sendOf("pm-unsub@example.com")).unsubscribed_at).not.toBeNull();

    await event({
      RecordType: "SubscriptionChange",
      SuppressSending: true,
      SuppressionReason: "HardBounce",
      MessageID: msg("pm-suppress-bounce@example.com"),
    });
    expect(await statusOf(tenantA, "pm-suppress-bounce@example.com")).toBe("bounced");
  });

  it("Postmark lifting a suppression never puts anyone back", async () => {
    const e = "pm-unsuppress@example.com";
    await event({ RecordType: "SubscriptionChange", SuppressSending: true, MessageID: msg(e) });
    expect(await statusOf(tenantA, e)).toBe("unsubscribed");
    expect(
      await event({ RecordType: "SubscriptionChange", SuppressSending: false, MessageID: msg(e) }),
    ).toMatchObject({ outcome: "ignored" });
    expect(await statusOf(tenantA, e)).toBe("unsubscribed");
  });

  it("a complaint outranks a bounce, which outranks an unsubscribe", async () => {
    const e = "pm-order@example.com";
    const sub = { RecordType: "SubscriptionChange", SuppressSending: true, MessageID: msg(e) };
    const hard = { RecordType: "Bounce", Type: "HardBounce", MessageID: msg(e) };
    const spam = { RecordType: "SpamComplaint", MessageID: msg(e) };
    await event(sub);
    expect(await statusOf(tenantA, e)).toBe("unsubscribed");
    await event(hard);
    expect(await statusOf(tenantA, e)).toBe("bounced");
    await event(sub);
    expect(await statusOf(tenantA, e)).toBe("bounced");
    await event(spam);
    expect(await statusOf(tenantA, e)).toBe("complained");
    await event(hard);
    await event(sub);
    expect(await statusOf(tenantA, e)).toBe("complained");

    const e2 = "pm-order2@example.com";
    await event({ RecordType: "SpamComplaint", MessageID: msg(e2) });
    await event({ RecordType: "Bounce", Type: "HardBounce", MessageID: msg(e2) });
    expect(await statusOf(tenantA, e2)).toBe("complained");
  });

  it("the workspace comes from our send, never from the payload", async () => {
    for (const p of people) {
      expect(await statusOf(tenantB, `${p}@example.com`), p).toBe("subscribed");
    }
    await event({
      RecordType: "SpamComplaint",
      MessageID: msg("pm-deliver@example.com"),
      Metadata: { tenant_id: tenantB },
    });
    expect(await statusOf(tenantA, "pm-deliver@example.com")).toBe("complained");
    expect(await statusOf(tenantB, "pm-deliver@example.com")).toBe("subscribed");
  });

  it("an event for a message that isn't ours changes nothing", async () => {
    expect(
      await event({
        RecordType: "SpamComplaint",
        MessageID: "someone-elses",
        Email: "pm-soft@example.com",
      }),
    ).toMatchObject({ outcome: "not ours" });
    expect(await event({ RecordType: "SpamComplaint" })).toMatchObject({ outcome: "not ours" });
    expect(await statusOf(tenantA, "pm-soft@example.com")).toBe("subscribed");
  });

  it("the same event twice is applied once", async () => {
    const e = "pm-soft@example.com";
    const first = await event(
      { RecordType: "Bounce", Type: "SoftBounce", MessageID: msg(e) },
      "same-event",
    );
    expect(first).toMatchObject({ queued: true, outcome: "soft bounce", attempts: 1 });
    const again = await event(
      { RecordType: "Bounce", Type: "HardBounce", MessageID: msg(e) },
      "same-event",
    );
    expect(again).toMatchObject({ queued: false, outcome: "soft bounce", attempts: 1 });
    expect(await statusOf(tenantA, e)).toBe("subscribed");
    expect(
      await owner("select 1 from private.postmark_list_events where id = 'same-event'"),
    ).toHaveLength(1);
  });

  it("refuses an event with no id or no payload", async () => {
    await expect(
      service("select public.enqueue_postmark_list_event('', '{}'::jsonb)"),
    ).rejects.toThrow(/bad_event/);
    await expect(
      service("select public.enqueue_postmark_list_event('x', '[]'::jsonb)"),
    ).rejects.toThrow(/bad_event/);
  });
});

describe("removing someone after a campaign started", () => {
  it("they are skipped, not sent to", async () => {
    await onList(tenantA, "rm-1@example.com", "subscribed", ["rm"]);
    await onList(tenantA, "rm-2@example.com", "subscribed", ["rm"]);
    const id = await due({ kind: "tag", tag: "rm" });
    await start(id);
    const [{ sid }] = await owner<{ sid: string }>(
      "select id as sid from public.subscribers where tenant_id = $1 and email = 'rm-2@example.com'",
      [tenantA],
    );
    await as(alice, "select public.remove_list_subscriber($1, $2)", [tenantA, sid]);
    const got = await claim(id, 100);
    expect(got.map((c) => c.email)).toEqual(["rm-1@example.com"]);
    expect((await sends(id)).find((r) => r.email === "rm-2@example.com")!.status).toBe("skipped");
  });
});
