import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import cases from "../fixtures/website-category-cases.json";
import { categoryProblem } from "../../src/lib/website/categories";
import { createTestDb } from "./harness";

/**
 * A work category (§4.7) has ONE rule, written twice: in the database
 * (`private.website_category_ok`,
 * supabase/migrations/20270413000100_website_classes_work.sql) and in
 * TypeScript (`categoryProblem`, src/lib/website/categories.ts). Each answers
 * null when the category may be saved, else the refusal's words, the same
 * words on both sides. Both run every case in
 * tests/fixtures/website-category-cases.json and must give the case's answer.
 * Whether the address is free and the count (at most 20) are the save's to
 * say (tests/db/website-classes-work.test.ts).
 */

type Case = {
  slug: string;
  name: string;
  description: string | null;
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
    await db.query<{ p: string | null }>("select private.website_category_ok($1, $2, $3) as p", [
      c.slug,
      c.name,
      c.description,
    ])
  ).rows[0].p;

describe("the category cases", () => {
  it("are many, each with its own note, both ways", () => {
    expect(all.length).toBeGreaterThanOrEqual(30);
    for (const c of all) expect(typeof c.note, JSON.stringify(c)).toBe("string");
    expect(new Set(all.map((c) => c.note)).size).toBe(all.length);
    expect(all.some((c) => c.ok)).toBe(true);
    expect(all.some((c) => !c.ok)).toBe(true);
  });

  it.each(all.map((c) => [c.note, c] as const))("database: %s", async (_note, c) => {
    const problem = await sqlProblem(c);
    if (c.ok) expect(problem, c.note).toBeNull();
    else expect(problem, c.note).toEqual(expect.any(String));
  });

  it.each(all.map((c) => [c.note, c] as const))("typescript: %s", (_note, c) => {
    const problem = categoryProblem(c.slug, c.name, c.description);
    if (c.ok) expect(problem, c.note).toBeNull();
    else expect(problem, c.note).toEqual(expect.any(String));
  });

  it.each(all.filter((c) => !c.ok).map((c) => [c.note, c] as const))(
    "the same words on both sides: %s",
    async (_note, c) => {
      expect(await sqlProblem(c), c.note).toBe(categoryProblem(c.slug, c.name, c.description));
    },
  );

  it("takes a null address or name as missing on both sides", async () => {
    const sql = async (slug: string | null, name: string | null) =>
      (
        await db.query<{ p: string | null }>(
          "select private.website_category_ok($1, $2, null) as p",
          [slug, name],
        )
      ).rows[0].p;
    expect(await sql(null, "Vases")).toBe(categoryProblem(null as never, "Vases", null));
    expect(await sql("vases", null)).toBe(categoryProblem("vases", null as never, null));
  });
});
