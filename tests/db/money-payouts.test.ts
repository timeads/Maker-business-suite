import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asUser, createTestDb, createUser } from "./harness";

/**
 * Payouts from another shop the business runs, brought in from that shop's
 * payouts export and counted in one line on Money → Revenue. Owners and
 * admins add and take them away through checked functions; the whole team
 * with Money reads them; the same file twice adds nothing; no workspace sees
 * another's.
 */

type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // plain member of A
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

const add = (user: User, tenant: string, source: string, line: string, rows: unknown[]) =>
  as<{ n: number }>(user, "select public.import_money_payouts($1, $2, $3, $4::jsonb) as n", [
    tenant,
    source,
    line,
    JSON.stringify(rows),
  ]).then((r) => r[0].n);

const payouts = (user: User) =>
  as<{ tenant_id: string; source: string; line_id: string; day: string; charges: string }>(
    user,
    `select tenant_id, source, line_id, payout_day::text as day, charges_cents::text as charges
       from public.money_payouts order by payout_day`,
  );

const FILE = [
  {
    day: "2025-03-03",
    charges_cents: 0,
    refunds_cents: -25000,
    fees_cents: 0,
    total_cents: -25000,
    reference: "R1",
  },
  {
    day: "2025-04-10",
    charges_cents: 180000,
    refunds_cents: 0,
    fees_cents: -5250,
    total_cents: 174750,
    reference: "R2",
  },
];

async function lines(tenant: string) {
  await db.query(
    `insert into public.configs (tenant_id, module, key, body) values ($1, 'dashboard', 'revenue', $2::jsonb)`,
    [
      tenant,
      JSON.stringify({
        version: 1,
        lines: [
          { id: "shop", name: "Products" },
          { id: "rugs", name: "Custom rugs" },
        ],
        default_line: "shop",
      }),
    ],
  );
}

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
  await lines(tenantA);
  await lines(tenantB);
});

describe("payouts from another shop", () => {
  it("adds a file once, and the same file again adds nothing", async () => {
    expect(await add(alice, tenantA, "  Second   shop ", "rugs", FILE)).toBe(2);
    expect(await add(alice, tenantA, "Second shop", "rugs", FILE)).toBe(0);
    const rows = await payouts(carol);
    expect(rows).toEqual([
      {
        tenant_id: tenantA,
        source: "Second shop",
        line_id: "rugs",
        day: "2025-03-03",
        charges: "0",
      },
      {
        tenant_id: tenantA,
        source: "Second shop",
        line_id: "rugs",
        day: "2025-04-10",
        charges: "180000",
      },
    ]);
  });

  it("moves payouts already here to the line a newer upload names", async () => {
    expect(await add(alice, tenantA, "Second shop", "shop", FILE.slice(1))).toBe(0);
    expect((await payouts(alice)).map((p) => p.line_id)).toEqual(["rugs", "shop"]);
    await add(alice, tenantA, "Second shop", "rugs", FILE.slice(1));
  });

  it("refuses a line the workspace doesn't have, no name, or an incomplete payout", async () => {
    await expect(add(alice, tenantA, "Second shop", "wholesale", FILE)).rejects.toThrow(
      /your lines/,
    );
    await expect(add(alice, tenantA, "  ", "rugs", FILE)).rejects.toThrow(/name/);
    await expect(
      add(alice, tenantA, "Second shop", "rugs", [{ day: "2025-05-01", total_cents: 1 }]),
    ).rejects.toThrow(/isn't complete/);
    await expect(add(alice, tenantA, "Second shop", "rugs", [])).rejects.toThrow(/between/);
  });

  it("is for owners and admins to add or take away", async () => {
    await expect(add(carol, tenantA, "Second shop", "rugs", FILE)).rejects.toThrow(
      /owners and admins/,
    );
    const ids = (await as<{ id: string }>(carol, "select id from public.money_payouts")).map(
      (r) => r.id,
    );
    await expect(
      as(carol, "select public.remove_money_payouts($1, $2::uuid[])", [tenantA, ids]),
    ).rejects.toThrow(/owners and admins/);
    await expect(
      as(
        alice,
        `insert into public.money_payouts (tenant_id, source, line_id, payout_day, charges_cents, total_cents, payout_key)
         values ($1, 'x', 'rugs', '2025-01-01', 1, 1, 'k')`,
        [tenantA],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(as(alice, "delete from public.money_payouts")).rejects.toThrow(
      /permission denied/,
    );
  });

  it("keeps each workspace's payouts to itself", async () => {
    await add(bob, tenantB, "Other", "rugs", FILE.slice(0, 1));
    expect((await payouts(bob)).map((p) => p.tenant_id)).toEqual([tenantB]);
    expect((await payouts(alice)).every((p) => p.tenant_id === tenantA)).toBe(true);
    const aliceIds = (await as<{ id: string }>(alice, "select id from public.money_payouts")).map(
      (r) => r.id,
    );
    await expect(
      as(bob, "select public.remove_money_payouts($1, $2::uuid[])", [tenantA, aliceIds]),
    ).rejects.toThrow(/owners and admins/);
    await expect(
      as(bob, "select public.import_money_payouts($1, 'x', 'rugs', $2::jsonb)", [
        tenantA,
        JSON.stringify(FILE),
      ]),
    ).rejects.toThrow(/owners and admins/);
    await expect(
      asAnon(db, (tx) => tx.query("select * from public.money_payouts")),
    ).rejects.toThrow(/permission denied/i);
  });

  it("takes payouts away", async () => {
    const ids = (
      await as<{ id: string }>(alice, "select id from public.money_payouts order by payout_day")
    ).map((r) => r.id);
    const r = await as<{ n: number }>(
      alice,
      "select public.remove_money_payouts($1, $2::uuid[]) as n",
      [tenantA, ids.slice(0, 1)],
    );
    expect(r[0].n).toBe(1);
    expect((await payouts(alice)).map((p) => p.day)).toEqual(["2025-04-10"]);
  });
});
