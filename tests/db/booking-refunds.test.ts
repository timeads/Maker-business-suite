import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Refund when cancelling (20270414000100_booking_refunds.sql): the server
 * asks Stripe and writes down only what Stripe answered, through three
 * service-role functions. Members read the facts (never the payment intent
 * itself) and have no way to write them; a refund seen on a business's
 * Stripe account finds its booking only through that workspace's connection.
 */

type User = { id: string; email: string };
type Refund = {
  refunded_cents: number | null;
  refunded_at: string | null;
  stripe_refund_id: string | null;
  refund_tries: number;
  refund_problem: string | null;
};

let db: PGlite;
let alice: User;
let bob: User;
let tenantA: string;
let tenantB: string;
let paidWorkshop: string;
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

/** A booking paid on the booking page: held, then confirmed with a payment intent. */
async function paidBooking(tenant: string, owner: User, intent: string | null): Promise<string> {
  n += 1;
  const session = (
    await as<{ id: string }>(owner, "select public.add_session($1, $2, null) as id", [
      paidWorkshop,
      soon(72 + n),
    ])
  )[0].id;
  const held = await service<{ id: string }>(
    "select id from public.hold_booking($1, $2, null, null, 'Pat', $3, 1, '{}', $4)",
    [tenant, session, `pat${n}@example.com`, `refund-token-${n}`],
  );
  await service("select public.confirm_booking($1, $2, $3)", [tenant, held[0].id, intent]);
  return held[0].id;
}

const refund = async (id: string) =>
  (
    await service<Refund>(
      "select refunded_cents, refunded_at, stripe_refund_id, refund_tries, refund_problem from public.bookings where id = $1",
      [id],
    )
  )[0];

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@refunds.test"), email: "alice@refunds.test" };
  bob = { id: await createUser(db, "bob@refunds.test"), email: "bob@refunds.test" };
  tenantA = await tenantFor(alice, "Refund Studio A");
  tenantB = await tenantFor(bob, "Refund Studio B");
  paidWorkshop = (
    await as<{ id: string }>(
      alice,
      "select public.save_service($1, null, 'workshop', 'Paid workshop', '', 120, 2500, 6, true) as id",
      [tenantA],
    )
  )[0].id;
  await db.query(
    `insert into public.connections (tenant_id, provider, external_account_id)
     values ($1, 'stripe', 'acct_a'), ($2, 'stripe', 'acct_b')`,
    [tenantA, tenantB],
  );
});

describe("booking refunds", () => {
  it("tells members whether a booking was paid online, without the payment intent", async () => {
    const online = await paidBooking(tenantA, alice, "pi_seen");
    const rows = await as<{ paid_online: boolean; refunded_cents: number | null }>(
      alice,
      "select paid_online, refunded_cents from public.bookings where id = $1",
      [online],
    );
    expect(rows).toEqual([{ paid_online: true, refunded_cents: null }]);
    await expect(
      as(alice, "select stripe_payment_intent_id from public.bookings where id = $1", [online]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(alice, "select refund_tries from public.bookings where id = $1", [online]),
    ).rejects.toThrow(/permission denied/);
  });

  it("keeps the refund facts inside the workspace", async () => {
    const id = await paidBooking(tenantA, alice, "pi_private");
    await service("select public.record_booking_refund($1, $2, 're_private', 2500)", [tenantA, id]);
    const seen = await as<{ refunded_cents: number }>(
      bob,
      "select refunded_cents from public.bookings where id = $1",
      [id],
    );
    expect(seen).toEqual([]);
  });

  it("writes a refund down once, and never for another workspace's booking", async () => {
    const id = await paidBooking(tenantA, alice, "pi_once");
    const record = (tenant: string, refundId: string) =>
      service<{ ok: boolean }>("select public.record_booking_refund($1, $2, $3, 2500) as ok", [
        tenant,
        id,
        refundId,
      ]);
    expect((await record(tenantB, "re_wrong"))[0].ok).toBe(false);
    expect((await refund(id)).refunded_cents).toBeNull();
    expect((await record(tenantA, "re_1"))[0].ok).toBe(true);
    expect((await record(tenantA, "re_2"))[0].ok).toBe(false);
    expect(await refund(id)).toMatchObject({
      refunded_cents: 2500,
      stripe_refund_id: "re_1",
      refund_problem: null,
    });
    await expect(
      service("select public.record_booking_refund($1, $2, 're_3', 0)", [tenantA, id]),
    ).rejects.toThrow(/amount/);
  });

  it("never marks a booking with no card payment refunded", async () => {
    const id = await paidBooking(tenantA, alice, null);
    const ok = await service<{ ok: boolean }>(
      "select public.record_booking_refund($1, $2, 're_x', 2500) as ok",
      [tenantA, id],
    );
    expect(ok[0].ok).toBe(false);
  });

  it("counts each refusal, keeps the reason, and clears it once a refund goes through", async () => {
    const id = await paidBooking(tenantA, alice, "pi_refused");
    await service(
      "select public.note_booking_refund_problem($1, $2, 'it was already refunded in Stripe')",
      [tenantA, id],
    );
    await service("select public.note_booking_refund_problem($1, $2, '  ')", [tenantA, id]);
    expect(await refund(id)).toMatchObject({
      refunded_cents: null,
      refund_tries: 2,
      refund_problem: "Stripe said no.",
    });
    await service("select public.record_booking_refund($1, $2, 're_ok', 2500)", [tenantA, id]);
    expect(await refund(id)).toMatchObject({ refunded_cents: 2500, refund_problem: null });
    // After a refund, a late refusal changes nothing.
    await service("select public.note_booking_refund_problem($1, $2, 'late')", [tenantA, id]);
    expect(await refund(id)).toMatchObject({ refund_tries: 2, refund_problem: null });
  });

  it("matches a Stripe dashboard refund by the connected account and payment intent", async () => {
    const id = await paidBooking(tenantA, alice, "pi_dash");
    const seen = (account: string, cents: number, refundId = "re_dash") =>
      service<{ r: string }>("select public.record_stripe_refund($1, 'pi_dash', $2, $3) as r", [
        account,
        refundId,
        cents,
      ]);
    // Another workspace's account can't reach it.
    expect((await seen("acct_b", 2500))[0].r).toBe("not_ours");
    expect((await seen("acct_a", 0))[0].r).toBe("not_ours");
    expect((await refund(id)).refunded_cents).toBeNull();

    expect((await seen("acct_a", 1000))[0].r).toBe("recorded");
    expect(await refund(id)).toMatchObject({ refunded_cents: 1000, stripe_refund_id: "re_dash" });
    // The rest refunded later: the whole amount is kept, the first refund's id stays.
    expect((await seen("acct_a", 2500, "re_later"))[0].r).toBe("already");
    expect(await refund(id)).toMatchObject({ refunded_cents: 2500, stripe_refund_id: "re_dash" });
    // A replay of an older event never lowers it.
    expect((await seen("acct_a", 1000))[0].r).toBe("already");
    expect((await refund(id)).refunded_cents).toBe(2500);
  });

  it("ignores a refund on an account the workspace disconnected", async () => {
    const id = await paidBooking(tenantA, alice, "pi_gone");
    await db.query(
      "update public.connections set status = 'disconnected' where tenant_id = $1 and provider = 'stripe'",
      [tenantA],
    );
    const r = await service<{ r: string }>(
      "select public.record_stripe_refund('acct_a', 'pi_gone', 're_gone', 2500) as r",
    );
    expect(r[0].r).toBe("not_ours");
    expect((await refund(id)).refunded_cents).toBeNull();
    await db.query(
      "update public.connections set status = 'active' where tenant_id = $1 and provider = 'stripe'",
      [tenantA],
    );
  });

  it("gives clients no way to write a refund", async () => {
    const id = await paidBooking(tenantA, alice, "pi_client");
    for (const sql of [
      "select public.record_booking_refund($1, $2, 're_fake', 2500)",
      "select public.note_booking_refund_problem($1, $2, 'x')",
    ]) {
      await expect(as(alice, sql, [tenantA, id])).rejects.toThrow(/permission denied/);
      await expect(asAnon(db, (tx) => tx.query(sql, [tenantA, id]))).rejects.toThrow(
        /permission denied/,
      );
    }
    await expect(
      as(alice, "select public.record_stripe_refund('acct_a', 'pi_client', 're_fake', 2500)"),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(alice, "update public.bookings set refunded_cents = 2500 where id = $1", [id]),
    ).rejects.toThrow(/permission denied/);
    expect((await refund(id)).refunded_cents).toBeNull();
  });

  it("sets search_path on every new function", async () => {
    const rows = await db.query<{ name: string; config: string[] | null; definer: boolean }>(
      `select p.proname as name, p.proconfig as config, p.prosecdef as definer
       from pg_proc p join pg_namespace s on s.oid = p.pronamespace
       where s.nspname = 'public'
         and p.proname in ('record_booking_refund', 'note_booking_refund_problem', 'record_stripe_refund')`,
    );
    expect(rows.rows).toHaveLength(3);
    for (const row of rows.rows) {
      expect(row.definer).toBe(true);
      expect(row.config).toContain('search_path=""');
    }
  });
});
