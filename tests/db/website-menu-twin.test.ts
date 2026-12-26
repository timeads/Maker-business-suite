import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import answerCases from "../fixtures/website-menu-answer-cases.json";
import cases from "../fixtures/website-menu-cases.json";
import {
  menuItemProblem,
  publicMenu,
  type MenuItem,
  type MenuRow,
} from "../../src/lib/website/menu";
import { asUser, createTestDb, createUser } from "./harness";

/**
 * A menu item has ONE rule, written twice: in the database
 * (`private.website_menu_item_ok`,
 * supabase/migrations/20270412000100_website_menu.sql) and in TypeScript
 * (`menuItemProblem`, src/lib/website/menu.ts). Each answers null when the
 * item may be saved, else the refusal's words, the same words on both
 * sides. Both run every case in tests/fixtures/website-menu-cases.json and
 * must give the case's answer.
 *
 * The answer's `menu` is ONE rule too: `private.website_menu_json` (read
 * through `private.website_snapshot`, for a workspace with pages) and
 * `publicMenu`. Every case in tests/fixtures/website-menu-answer-cases.json
 * is stored rows (ids are the case's own names, made into uuids here) and
 * the switch; both must give the case's `expected` menu, or null for none.
 */

type Case = {
  parentIsTop: boolean;
  label: string;
  link: string | null;
  ok: boolean;
  note: string;
};

const all = cases as Case[];
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

const sqlProblem = async (c: Case) =>
  (
    await db.query<{ p: string | null }>("select private.website_menu_item_ok($1, $2, $3) as p", [
      c.parentIsTop,
      c.label,
      c.link,
    ])
  ).rows[0].p;

describe("the menu item cases", () => {
  it("are many, each with a note, and cover both levels both ways", () => {
    expect(all.length).toBeGreaterThanOrEqual(50);
    for (const c of all) expect(typeof c.note, JSON.stringify(c)).toBe("string");
    for (const top of [true, false]) {
      for (const ok of [true, false]) {
        expect(all.some((c) => c.parentIsTop === top && c.ok === ok)).toBe(true);
      }
    }
    expect(new Set(all.map((c) => c.note)).size).toBe(all.length);
  });

  it.each(all.map((c) => [c.note, c] as const))("database: %s", async (_note, c) => {
    const problem = await sqlProblem(c);
    if (c.ok) expect(problem, c.note).toBeNull();
    else expect(problem, c.note).toEqual(expect.any(String));
  });

  it.each(all.map((c) => [c.note, c] as const))("typescript: %s", (_note, c) => {
    const problem = menuItemProblem(c.parentIsTop, c.label, c.link);
    if (c.ok) expect(problem, c.note).toBeNull();
    else expect(problem, c.note).toEqual(expect.any(String));
  });

  it.each(all.filter((c) => !c.ok).map((c) => [c.note, c] as const))(
    "the same words on both sides: %s",
    async (_note, c) => {
      expect(await sqlProblem(c), c.note).toBe(menuItemProblem(c.parentIsTop, c.label, c.link));
    },
  );
});

type StoredRow = Omit<MenuRow, "id" | "parent_id"> & { id: string; parent_id: string | null };
type AnswerCase = {
  note: string;
  own_menu: boolean;
  rows: StoredRow[];
  expected: MenuItem[] | null;
};

const answers = answerCases as AnswerCase[];

describe("the answer's menu", () => {
  let tenant: string;

  beforeAll(async () => {
    const email = "menu-twin@twin.test";
    const owner = { id: await createUser(db, email), email };
    tenant = await asUser(db, owner, async (tx) => {
      const id = (
        await tx.query<{ id: string }>("select id from public.create_tenant('Twin', 'UTC', 'USD')")
      ).rows[0].id;
      await tx.query("select public.website_ensure_pages($1)", [id]);
      return id;
    });
  });

  /** The case's names as fresh uuids, the same on both sides. */
  const named = (c: AnswerCase) => {
    const ids = new Map(c.rows.map((row) => [row.id, crypto.randomUUID()]));
    const to = (name: string) => ids.get(name) ?? name;
    const rows: MenuRow[] = c.rows.map((row) => ({
      ...row,
      id: to(row.id),
      parent_id: row.parent_id === null ? null : to(row.parent_id),
    }));
    const expected =
      c.expected?.map((top) => ({
        ...top,
        id: to(top.id),
        children: top.children.map((child) => ({ ...child, id: to(child.id) })),
      })) ?? null;
    return { rows, expected };
  };

  const depth = (rows: MenuRow[], row: MenuRow): number => {
    const parent = rows.find((one) => one.id === row.parent_id);
    return parent ? 1 + depth(rows, parent) : 0;
  };

  it("are many, each with a note of its own", () => {
    expect(answers.length).toBeGreaterThanOrEqual(15);
    expect(new Set(answers.map((c) => c.note)).size).toBe(answers.length);
  });

  it.each(answers.map((c) => [c.note, c] as const))("database: %s", async (_note, c) => {
    const { rows, expected } = named(c);
    await db.query("delete from public.website_menu_items where tenant_id = $1", [tenant]);
    // Parents first, for the foreign key.
    for (const row of [...rows].sort((a, b) => depth(rows, a) - depth(rows, b))) {
      await db.query(
        `insert into public.website_menu_items (id, tenant_id, parent_id, position, label, link, hidden)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, tenant, row.parent_id, row.position, row.label, row.link, row.hidden],
      );
    }
    await db.query(
      `insert into public.website_text (tenant_id, own_menu) values ($1, $2)
       on conflict (tenant_id) do update set own_menu = excluded.own_menu`,
      [tenant, c.own_menu],
    );
    const snap = (
      await db.query<{ s: { menu?: MenuItem[]; schema?: number } }>(
        "select private.website_snapshot($1) as s",
        [tenant],
      )
    ).rows[0].s;
    expect(snap.schema).toBe(2);
    expect(snap.menu ?? null, c.note).toEqual(expected);
    if (expected === null) expect(snap).not.toHaveProperty("menu");
  });

  it.each(answers.map((c) => [c.note, c] as const))("typescript: %s", (_note, c) => {
    const { rows, expected } = named(c);
    expect(c.own_menu ? publicMenu(rows) : null, c.note).toEqual(expected);
  });
});
