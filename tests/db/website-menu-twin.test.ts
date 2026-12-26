import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import cases from "../fixtures/website-menu-cases.json";
import { menuItemProblem } from "../../src/lib/website/menu";
import { createTestDb } from "./harness";

/**
 * A menu item has ONE rule, written twice: in the database
 * (`private.website_menu_item_ok`,
 * supabase/migrations/20270412000100_website_menu.sql) and in TypeScript
 * (`menuItemProblem`, src/lib/website/menu.ts). Each answers null when the
 * item may be saved, else the refusal's words. Both run every case in
 * tests/fixtures/website-menu-cases.json and must give the case's answer.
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
});
