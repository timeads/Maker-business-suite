import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import cases from "../fixtures/website-section-cases.json";
import { sectionFinished, validateSection } from "../../src/lib/website/sections";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * A section's fields have ONE rule per kind, written twice: in the database
 * (`private.website_section_fields` / `private.website_section_finished`,
 * supabase/migrations/20270410000100_website_pages.sql) and in TypeScript
 * (`validateSection` / `sectionFinished`, src/lib/website/sections.ts). Both
 * run every case in tests/fixtures/website-section-cases.json and must give
 * the case's answer. "$PHOTO" in a case is a photo of the workspace; the
 * piece ids the cases name are the workspace's pieces, and a work section's
 * category_id one of its categories (the database checks them, which
 * TypeScript can't).
 */

type Case = { type: string; fields: unknown; valid: boolean; finished?: boolean; note: string };

let db: PGlite;
let tenant: string;
let photoId: string;

const withPhoto = (fields: unknown, id: string): unknown =>
  JSON.parse(JSON.stringify(fields).replaceAll('"$PHOTO"', JSON.stringify(id)));

async function sqlCheck(type: string, fields: unknown) {
  try {
    const { rows } = await db.query<{ f: unknown; done: boolean }>(
      `select private.website_section_fields($1, $2, $3::jsonb) as f,
              private.website_section_finished($2, private.website_section_fields($1, $2, $3::jsonb)) as done`,
      [tenant, type, JSON.stringify(fields)],
    );
    return { ok: true as const, fields: rows[0].f, finished: rows[0].done };
  } catch (error) {
    return { ok: false as const, code: (error as { code?: string }).code };
  }
}

beforeAll(async () => {
  db = await createTestDb();
  const owner = { id: await createUser(db, "twin@a.test"), email: "twin@a.test" };
  tenant = await asUser(db, owner, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "select id from public.create_tenant('Twin', 'UTC', 'USD')",
    );
    return rows[0].id;
  });
  photoId = await asService(db, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `select public.website_register_photo($1, $2, 'image/jpeg', 800, 600, 1000, 'upload', null) as id`,
      [tenant, `${tenant}/00000000-0000-4000-8000-000000000001.jpg`],
    );
    return rows[0].id;
  });
  const pieceIds = new Set<string>();
  for (const c of cases as Case[]) {
    const ids = JSON.stringify(c.fields).match(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    );
    for (const one of ids ?? []) pieceIds.add(one.toLowerCase());
  }
  let position = 0;
  for (const one of pieceIds) {
    position += 1;
    await db.query(
      "insert into public.website_pieces (id, tenant_id, position) values ($1, $2, $3)",
      [one, tenant, position],
    );
  }
  // A work section's category_id (§4.7) is one of the workspace's categories:
  // every id a case names there is one.
  const categoryIds = new Set<string>();
  for (const c of cases as Case[]) {
    const id = (c.fields as { category_id?: unknown } | null)?.category_id;
    if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) categoryIds.add(id.toLowerCase());
  }
  // A classes section's class_type_ids (§4.8) are the workspace's class
  // types (Bookings workshops): every id a case names there is one.
  const typeIds = new Set<string>();
  for (const c of cases as Case[]) {
    const ids = (c.fields as { class_type_ids?: unknown } | null)?.class_type_ids;
    if (!Array.isArray(ids)) continue;
    for (const one of ids) {
      if (typeof one === "string" && /^[0-9a-f-]{36}$/i.test(one)) typeIds.add(one.toLowerCase());
    }
  }
  for (const one of typeIds) {
    await db.query(
      `insert into public.services (id, tenant_id, kind, name, slug, duration_minutes)
       values ($1, $2, 'workshop', 'Class', $3, 60)`,
      [one, tenant, `t-${one}`],
    );
  }
  for (const one of categoryIds) {
    await db.query(
      "insert into public.website_piece_categories (id, tenant_id, position, slug, name) values ($1, $2, 1, $3, 'Category')",
      [one, tenant, `c-${one}`],
    );
  }
});

describe("the section cases", () => {
  const all = cases as Case[];

  it("are many and cover every kind, both ways", () => {
    expect(all.length).toBeGreaterThanOrEqual(60);
    const kinds = new Set(all.filter((c) => c.valid).map((c) => c.type));
    expect([...kinds].sort()).toEqual(
      [
        "about",
        "button",
        "classes",
        "faq",
        "gallery",
        "hero",
        "newsletter",
        "quote",
        "text",
        "text_photo",
        "work",
      ].sort(),
    );
    for (const c of all) {
      expect(typeof c.note, JSON.stringify(c)).toBe("string");
      if (c.valid) expect(typeof c.finished, c.note).toBe("boolean");
    }
  });

  it.each(all.map((c) => [c.note, c] as const))("database: %s", async (_note, c) => {
    const result = await sqlCheck(c.type, withPhoto(c.fields, photoId));
    if (c.valid) {
      expect(result, c.note).toMatchObject({ ok: true, finished: c.finished });
    } else {
      expect(result, c.note).toEqual({ ok: false, code: "22023" });
    }
  });

  it.each(all.map((c) => [c.note, c] as const))("typescript: %s", (_note, c) => {
    const fields = withPhoto(c.fields, photoId);
    const result = validateSection(c.type, fields);
    expect(result.ok, c.note).toBe(c.valid);
    if (c.valid) expect(sectionFinished(c.type, fields), c.note).toBe(c.finished);
  });

  it("finish the database's tidied fields the same way as what was typed", async () => {
    for (const c of all.filter((x) => x.valid)) {
      const result = await sqlCheck(c.type, withPhoto(c.fields, photoId));
      if (!result.ok) continue;
      const again = await sqlCheck(c.type, result.fields);
      expect(again, c.note).toMatchObject({ ok: true, finished: c.finished });
    }
  });
});
