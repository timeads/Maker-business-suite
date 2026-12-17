import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Another shop's payouts read from the books: deposits whose memo carries
 * the workspace's word are filed by the sync (service role) through
 * `file_book_payout_deposits`, once each, never on top of the same money
 * brought in from a payouts export, and never back after a person took one
 * away. An export brought in later takes a deposit's place.
 */

type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;

async function tenantFor(owner: User, name: string): Promise<string> {
  return asUser(db, owner, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "select id from public.create_tenant($1, 'America/New_York', 'USD')",
      [name],
    );
    return rows[0].id;
  });
}

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);

async function setting(tenant: string, deposits: unknown) {
  await db.query(
    `insert into public.configs (tenant_id, module, key, body) values ($1, 'dashboard', 'revenue', $2::jsonb)
     on conflict (tenant_id, module, key) do update set body = excluded.body`,
    [
      tenant,
      JSON.stringify({
        version: 1,
        lines: [
          { id: "shop", name: "Products" },
          { id: "rugs", name: "Custom rugs" },
        ],
        default_line: "shop",
        payout_deposits: deposits,
      }),
    ],
  );
}

const service = <T>(sql: string, params: unknown[]) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

const word = (tenant: string) =>
  service<{ w: string | null }>("select public.payout_deposit_word($1) as w", [tenant]).then(
    (r) => r[0].w,
  );

const file = (tenant: string, rows: unknown[]) =>
  service<{ r: Record<string, number> }>(
    "select public.file_book_payout_deposits($1, $2::jsonb) as r",
    [tenant, JSON.stringify(rows)],
  ).then((r) => r[0].r);

const payouts = (user: User) =>
  as<{ key: string; day: string; source: string; line: string; total: string; fees: string }>(
    user,
    `select payout_key as key, payout_day::text as day, source, line_id as line,
            total_cents::text as total, fees_cents::text as fees
       from public.money_payouts order by payout_day, payout_key`,
  );

const deposit = (id: string, day: string, total: number, fees = 0) => ({
  external_id: id,
  day,
  charges_cents: total - fees,
  fees_cents: fees,
  total_cents: total,
});

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  carol = { id: await createUser(db, "carol@a.test"), email: "carol@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, carol.id],
  );
});

describe("payouts read from the books", () => {
  it("does nothing until the word, the name and a real line are set", async () => {
    await setting(tenantA, null);
    expect(await word(tenantA)).toBeNull();
    expect(await file(tenantA, [deposit("1", "2026-09-02", 97050)])).toEqual({ off: true });
    await setting(tenantA, { word: "Second", source: "Second shop", line: "gone" });
    expect(await word(tenantA)).toBeNull();
    await setting(tenantA, { word: " Second ", source: "Second   shop", line: "rugs" });
    expect(await word(tenantA)).toBe("Second");
  });

  it("files a deposit once and follows the books after", async () => {
    // Already here from an export, two days apart: the same money.
    await as(alice, "select public.import_money_payouts($1, 'Second shop', 'rugs', $2::jsonb)", [
      tenantA,
      JSON.stringify([
        {
          day: "2026-08-01",
          charges_cents: 10000,
          refunds_cents: 0,
          fees_cents: -300,
          total_cents: 9700,
          reference: "R1",
        },
      ]),
    ]);
    expect(
      await file(tenantA, [
        deposit("1", "2026-09-02", 97050, -2950),
        deposit("2", "2026-08-03", 9700),
        { external_id: "bad id!", day: "2026-09-03", charges_cents: 1, total_cents: 1 },
      ]),
    ).toEqual({ added: 1, kept: 0, matched: 1, skipped: 1 });
    expect(await file(tenantA, [deposit("1", "2026-09-04", 97050, -2950)])).toEqual({
      added: 0,
      kept: 1,
      matched: 0,
      skipped: 0,
    });
    const rows = await payouts(carol);
    expect(rows.map((r) => [r.key, r.day, r.source, r.line, r.total, r.fees])).toEqual([
      ["2026-08-01|9700|R1", "2026-08-01", "Second shop", "rugs", "9700", "-300"],
      ["books:1", "2026-09-04", "Second shop", "rugs", "97050", "-2950"],
    ]);
  });

  it("lets an export take a deposit's place", async () => {
    await as(alice, "select public.import_money_payouts($1, 'Second shop', 'rugs', $2::jsonb)", [
      tenantA,
      JSON.stringify([
        {
          day: "2026-09-03",
          charges_cents: 100000,
          refunds_cents: 0,
          fees_cents: -2950,
          total_cents: 97050,
          reference: "R2",
        },
      ]),
    ]);
    expect((await payouts(alice)).map((r) => r.key)).toEqual([
      "2026-08-01|9700|R1",
      "2026-09-03|97050|R2",
    ]);
    // The next sync doesn't bring the deposit back.
    expect(await file(tenantA, [deposit("1", "2026-09-04", 97050, -2950)])).toMatchObject({
      added: 0,
      skipped: 1,
    });
  });

  it("never brings back a deposit a person took away", async () => {
    await file(tenantA, [deposit("3", "2026-10-01", 5000)]);
    const [{ id }] = await as<{ id: string }>(
      alice,
      "select id from public.money_payouts where payout_key = 'books:3'",
    );
    await as(alice, "select public.remove_money_payouts($1, array[$2]::uuid[])", [tenantA, id]);
    expect(await file(tenantA, [deposit("3", "2026-10-01", 5000)])).toMatchObject({
      added: 0,
      skipped: 1,
    });
    expect(await as(carol, "select payout_key from public.money_payout_skips")).toEqual([
      { payout_key: "books:1" },
      { payout_key: "books:3" },
    ]);
  });

  it("is the sync's alone, and keeps each workspace to itself", async () => {
    await expect(
      as(alice, "select public.file_book_payout_deposits($1, '[]'::jsonb)", [tenantA]),
    ).rejects.toThrow(/permission denied/);
    await expect(as(alice, "select public.payout_deposit_word($1)", [tenantA])).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      as(alice, "insert into public.money_payout_skips (tenant_id, payout_key) values ($1, 'x')", [
        tenantA,
      ]),
    ).rejects.toThrow(/permission denied/);
    await setting(tenantB, { word: "Other", source: "Other", line: "rugs" });
    await file(tenantB, [deposit("9", "2026-10-01", 4000)]);
    expect((await payouts(bob)).map((r) => r.key)).toEqual(["books:9"]);
    expect((await payouts(alice)).some((r) => r.key === "books:9")).toBe(false);
    expect(await as(bob, "select * from public.money_payout_skips")).toEqual([]);
    await expect(
      asAnon(db, (tx) => tx.query("select * from public.money_payout_skips")),
    ).rejects.toThrow(/permission denied/i);
  });
});
