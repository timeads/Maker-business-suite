import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asUser, createTestDb, createUser } from "./harness";

/**
 * Bringing the budget across from the earlier booking app
 * (`import_booking_budget`): fixed costs, material rates, other income,
 * workshop sizes and each date's own costs. Owners and admins only, a look
 * undone, once under a request key, the same file twice changes nothing.
 */

type User = { id: string; email: string };
type Counts = {
  new: number;
  changed: number;
  same: number;
  refused: { line: number; reason: string }[];
  repeated: boolean;
};

let db: PGlite;
let alice: User;
let member: User;
let bob: User;
let tenantA: string;
let tenantB: string;

const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);

async function tenantFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}

async function run(
  who: User,
  tenant: string,
  kind: string,
  rows: Record<string, unknown>[],
  key: string | null = null,
): Promise<Counts> {
  const [{ r }] = await as<{ r: Counts }>(
    who,
    "select public.import_booking_budget($1, $2, $3, $4::jsonb, 'budget.csv', $5) as r",
    [tenant, kind, key, JSON.stringify(rows), key !== null],
  );
  return r;
}
let keys = 0;
const key = () => `00000000-0000-4000-8000-${String(++keys).padStart(12, "0")}`;

const DATE_1 = "11111111-1111-4111-8111-111111111111";
const at = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();

const fixed = [
  {
    line: 2,
    ref: "f-rent-1",
    name: "Rent",
    monthly_cents: 180000,
    from_month: "2000-01-01",
    to_month: "2026-01-01",
  },
  {
    line: 3,
    ref: "f-rent-2",
    name: "Rent",
    monthly_cents: 195000,
    from_month: "2026-02-01",
    to_month: null,
  },
  {
    line: 4,
    ref: "f-net",
    name: "Internet",
    monthly_cents: 8000,
    from_month: "2000-01-01",
    to_month: null,
    active: false,
  },
];

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  member = { id: await createUser(db, "mel@a.test"), email: "mel@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, member.id],
  );
  // A workshop and a date brought in earlier, as the bookings import does.
  await as(alice, "select public.import_booking_workshops($1, $2, $3::jsonb, 'w.csv', true)", [
    tenantA,
    key(),
    JSON.stringify([
      { line: 2, ref: "w-mini", name: "Mini tufting", duration_minutes: 180, capacity: 8 },
    ]),
  ]);
  await as(alice, "select public.import_booking_dates($1, $2, $3::jsonb, 'd.csv', true)", [
    tenantA,
    key(),
    JSON.stringify([
      { line: 2, ref: DATE_1, keep_id: DATE_1, workshop_ref: "w-mini", starts_at: at(48) },
    ]),
  ]);
});

describe("who can bring the budget in", () => {
  it("only owners and admins of the workspace", async () => {
    await expect(run(member, tenantA, "fixed_costs", fixed)).rejects.toThrow(/owners and admins/i);
    await expect(run(bob, tenantA, "fixed_costs", fixed)).rejects.toThrow(/owners and admins/i);
    await expect(
      asAnon(db, (tx) =>
        tx.query(
          "select public.import_booking_budget($1, 'fixed_costs', null, '[]'::jsonb, '', false)",
          [tenantA],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it("refuses a kind of file it doesn't know", async () => {
    await expect(run(alice, tenantA, "recipes", [])).rejects.toThrow(/unknown kind/i);
  });
});

describe("fixed costs", () => {
  it("a look changes nothing; bringing in is once; the same file again changes nothing", async () => {
    expect(await run(alice, tenantA, "fixed_costs", fixed)).toMatchObject({
      new: 3,
      repeated: false,
    });
    expect(
      await as(alice, "select id from public.budget_fixed_costs where tenant_id = $1", [tenantA]),
    ).toHaveLength(0);

    const k = key();
    expect(await run(alice, tenantA, "fixed_costs", fixed, k)).toMatchObject({
      new: 3,
      repeated: false,
    });
    expect(await run(alice, tenantA, "fixed_costs", fixed, k)).toMatchObject({
      new: 3,
      repeated: true,
    });
    expect(await run(alice, tenantA, "fixed_costs", fixed, key())).toMatchObject({
      new: 0,
      changed: 0,
      same: 3,
    });

    const rows = await as<{
      name: string;
      monthly_cents: number;
      to_month: string | null;
      active: boolean;
    }>(
      alice,
      "select name, monthly_cents, to_month::text, active from public.budget_fixed_costs where tenant_id = $1 order by monthly_cents",
      [tenantA],
    );
    expect(rows).toEqual([
      { name: "Internet", monthly_cents: 8000, to_month: null, active: false },
      { name: "Rent", monthly_cents: 180000, to_month: "2026-01-01", active: true },
      { name: "Rent", monthly_cents: 195000, to_month: null, active: true },
    ]);
  });

  it("a changed amount updates the row it came from", async () => {
    const changed = fixed.map((row) =>
      row.ref === "f-net" ? { ...row, monthly_cents: 9000 } : row,
    );
    expect(await run(alice, tenantA, "fixed_costs", changed, key())).toMatchObject({
      changed: 1,
      same: 2,
    });
  });

  it("finds a cost typed in by hand by its name and first month", async () => {
    await as(
      bob,
      "select public.save_budget_fixed_cost($1, null, 'rent', 100, '2026-02-01', null, true)",
      [tenantB],
    );
    expect(await run(bob, tenantB, "fixed_costs", [fixed[1]], key())).toMatchObject({
      new: 0,
      changed: 1,
    });
    const rows = await as<{ monthly_cents: number }>(
      bob,
      "select monthly_cents from public.budget_fixed_costs where tenant_id = $1",
      [tenantB],
    );
    expect(rows).toEqual([{ monthly_cents: 195000 }]);
  });
});

describe("material rates and other income", () => {
  it("come in and are matched again", async () => {
    const rates = [{ line: 2, ref: "m-yarn", name: "Yarn", centi_cents_per_sqft: 12500 }];
    expect(await run(alice, tenantA, "material_rates", rates, key())).toMatchObject({ new: 1 });
    expect(await run(alice, tenantA, "material_rates", rates, key())).toMatchObject({ same: 1 });
    const income = [
      {
        line: 2,
        ref: "i-1",
        label: "Private class",
        amount_cents: 45000,
        received_on: "2026-05-02",
      },
    ];
    expect(await run(alice, tenantA, "other_income", income, key())).toMatchObject({ new: 1 });
    expect(await run(alice, tenantA, "other_income", income, key())).toMatchObject({ same: 1 });
  });
});

describe("workshop sizes and each date's costs", () => {
  it("land on what is already here, and refuse what isn't, by line", async () => {
    const sizes = [
      { line: 2, workshop_ref: "w-mini", frame_width_in: 24, frame_height_in: 18 },
      { line: 3, workshop: "Nothing like it", frame_width_in: 10, frame_height_in: 10 },
    ];
    const r = await run(alice, tenantA, "workshop_sizes", sizes, key());
    expect(r).toMatchObject({ changed: 1 });
    expect(r.refused.map((x) => x.line)).toEqual([3]);
    const [w] = await as<{ w: string; h: string }>(
      alice,
      "select frame_width_in::text as w, frame_height_in::text as h from public.services where tenant_id = $1",
      [tenantA],
    );
    expect([Number(w.w), Number(w.h)]).toEqual([24, 18]);

    const costs = [
      { line: 2, session_ref: DATE_1, teacher: "contractor", teaching_cents: 15000 },
      { line: 3, session_ref: "no-such-date", teacher: "me" },
    ];
    const c = await run(alice, tenantA, "date_costs", costs, key());
    expect(c).toMatchObject({ new: 1 });
    expect(c.refused.map((x) => x.line)).toEqual([3]);
    // A cost the file leaves out stays as it is.
    expect(
      await run(
        alice,
        tenantA,
        "date_costs",
        [{ line: 2, session_ref: DATE_1, frame_width_in: 12, frame_height_in: 12 }],
        key(),
      ),
    ).toMatchObject({ changed: 1 });
    const [row] = await as<{ teacher: string; teaching_cents: number; frame_width_in: string }>(
      alice,
      "select teacher, teaching_cents, frame_width_in::text from public.session_costs where session_id = $1",
      [DATE_1],
    );
    expect(row).toMatchObject({ teacher: "contractor", teaching_cents: 15000 });
    expect(Number(row.frame_width_in)).toBe(12);
  });
});

describe("between workspaces", () => {
  it("keeps one workspace's budget from another", async () => {
    expect(
      await as(bob, "select id from public.budget_fixed_costs where tenant_id = $1", [tenantA]),
    ).toHaveLength(0);
    expect(
      await as(bob, "select id from public.budget_material_rates where tenant_id = $1", [tenantA]),
    ).toHaveLength(0);
    expect(
      await as(bob, "select session_id from public.session_costs where tenant_id = $1", [tenantA]),
    ).toHaveLength(0);
    // Bob's file can't reach Alice's date by its id.
    const r = await run(
      bob,
      tenantB,
      "date_costs",
      [{ line: 2, session_ref: DATE_1, teacher: "me" }],
      key(),
    );
    expect(r.refused.map((x) => x.line)).toEqual([2]);
    // Members don't see the budget.
    expect(
      await as(member, "select id from public.budget_fixed_costs where tenant_id = $1", [tenantA]),
    ).toHaveLength(0);
  });
});

describe("classroom vendors and supplies", () => {
  const supplies = (): Record<string, unknown>[] => [
    {
      line: 2,
      ref: "s-backing",
      name: "Backing cloth",
      vendor: "Cloth Co",
      per_student: 0.5,
      unit_cost_cents: 1200,
      on_hand: 30,
      workshop_refs: ["w-mini", "w-gone"],
    },
    { line: 3, name: "Glue", per_student: 1, on_hand: 4 },
  ];

  it("vendors come in by name and are matched again", async () => {
    const vendors = [{ line: 2, name: "Yarn House", email: "orders@example.com", website: "" }];
    await expect(
      as(
        member,
        "select public.import_booking_supplies($1, 'vendors', null, '[]'::jsonb, '', false)",
        [tenantA],
      ),
    ).rejects.toThrow(/owners and admins/i);
    const run2 = (rows: Record<string, unknown>[], k: string | null) =>
      as<{ r: Counts }>(
        alice,
        "select public.import_booking_supplies($1, 'vendors', $2, $3::jsonb, 'v.csv', $4) as r",
        [tenantA, k, JSON.stringify(rows), k !== null],
      ).then((rows) => rows[0].r);
    expect(await run2(vendors, key())).toMatchObject({ new: 1 });
    expect(await run2(vendors, key())).toMatchObject({ same: 1 });
  });

  it("a supply starts from the file's count, links its workshops, and keeps its count later", async () => {
    const runS = (rows: Record<string, unknown>[], k: string | null) =>
      as<{ r: Counts & { vendors_added: number; workshops_not_found: number } }>(
        alice,
        "select public.import_booking_supplies($1, 'supplies', $2, $3::jsonb, 's.csv', $4) as r",
        [tenantA, k, JSON.stringify(rows), k !== null],
      ).then((rows) => rows[0].r);
    const look = await runS(supplies(), null);
    expect(look).toMatchObject({ new: 2, vendors_added: 1, workshops_not_found: 1 });
    expect(
      await as(alice, "select id from public.class_supplies where tenant_id = $1", [tenantA]),
    ).toHaveLength(0);

    expect(await runS(supplies(), key())).toMatchObject({ new: 2, vendors_added: 1 });
    const [s] = await as<{ id: string; unit_cost_cents: number; links: number; qty: string }>(
      alice,
      `select s.id, s.unit_cost_cents,
              (select count(*)::int from public.class_supply_services l where l.supply_id = s.id) as links,
              (select sum(e.qty)::text from public.class_supply_entries e where e.supply_id = s.id) as qty
       from public.class_supplies s where s.tenant_id = $1 and s.import_ref = 's-backing'`,
      [tenantA],
    );
    expect(s).toMatchObject({ unit_cost_cents: 1200, links: 1 });
    expect(Number(s.qty)).toBe(30);

    // Again, with a different count: matched, count untouched.
    const again = supplies().map((row) => ({ ...row, on_hand: 99 }));
    expect(await runS(again, key())).toMatchObject({
      new: 0,
      changed: 0,
      same: 2,
      vendors_added: 0,
    });
    const [after] = await as<{ qty: string }>(
      alice,
      "select sum(qty)::text as qty from public.class_supply_entries where supply_id = $1",
      [s.id],
    );
    expect(Number(after.qty)).toBe(30);

    // Bob's workspace can't see them.
    expect(
      await as(bob, "select id from public.class_supplies where tenant_id = $1", [tenantA]),
    ).toHaveLength(0);
  });
});

describe("money in from workshops sold through the shop", () => {
  const revenue = (who: User, tenant: string) =>
    as<{ r: { revenue_cents: number; seats: number; orders: number } }>(
      who,
      "select public.booking_shop_revenue($1, now() - interval '30 days', now() + interval '1 day') as r",
      [tenant],
    ).then((rows) => rows[0].r);

  it("adds up the workshop items in the shop's orders, as the earlier app did", async () => {
    await db.query(
      "update public.services set shop_product_id = '111' where tenant_id = $1 and name = 'Mini tufting'",
      [tenantA],
    );
    const order = async (
      ext: string,
      extra: string,
      lines: [string | null, string, number, number][],
    ) => {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.orders (tenant_id, provider, external_id, processed_at, cancelled_at, is_test)
         values ($1, 'shopify', $2, ${extra}) returning id`,
        [tenantA, ext],
      );
      for (const [i, [product, title, qty, price]] of lines.entries()) {
        await db.query(
          `insert into public.order_lines (tenant_id, order_id, external_id, product_external_id, title, quantity, unit_price)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [tenantA, rows[0].id, `${ext}-${i}`, product, title, qty, price],
        );
      }
    };
    await order("o1", "now() - interval '2 days', null, false", [
      ["111", "Mini tufting", 2, 95.5],
      ["999", "Yarn", 3, 10],
    ]);
    await order("o2", "now() - interval '3 days', null, false", [
      [null, "Mini Tufting (old listing)", 1, 80],
      [null, "Mini tufting private party", 1, 500],
    ]);
    await order("o3", "now() - interval '3 days', now(), false", [["111", "Mini tufting", 1, 95]]);
    await order("o4", "now() - interval '3 days', null, true", [["111", "Mini tufting", 1, 95]]);
    await order("o5", "now() - interval '90 days', null, false", [["111", "Mini tufting", 1, 95]]);

    expect(await revenue(alice, tenantA)).toEqual({ revenue_cents: 27100, seats: 3, orders: 2 });
  });

  it("owners and admins of that workspace only", async () => {
    await expect(revenue(member, tenantA)).rejects.toThrow(/owners and admins/i);
    await expect(revenue(bob, tenantA)).rejects.toThrow(/owners and admins/i);
    expect(await revenue(bob, tenantB)).toEqual({ revenue_cents: 0, seats: 0, orders: 0 });
  });
});
