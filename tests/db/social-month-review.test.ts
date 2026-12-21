import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * The month review screen's one write: a draft's words, changed in place,
 * refused over a version someone else changed, on a post already going out,
 * or in another workspace. Every name here is invented.
 */

type User = { id: string; email: string };

let db: PGlite;
let owner: User;
let member: User;
let other: User;
let tenantA: string;
let tenantB: string;

function as<T>(user: User, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
}

const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

async function draft(caption: string, ai: string | null = caption) {
  const [{ id }] = await as<{ id: string }>(
    member,
    `select public.save_social_post_full($1, null, $2, '{}', '{facebook}', null,
       '{}'::jsonb, null, null, $3, $4) as id`,
    [tenantA, caption, ai, later(600)],
  );
  return id;
}
const seenOf = async (id: string) =>
  (
    await db.query<{ at: string }>(
      "select updated_at::text as at from public.social_posts where id = $1",
      [id],
    )
  ).rows[0].at;
const setCaption = (user: User, tenant: string, id: string, seen: string, words: string) =>
  as<{ at: string }>(user, "select public.set_social_post_caption($1, $2, $3, $4)::text as at", [
    tenant,
    id,
    seen,
    words,
  ]);

beforeAll(async () => {
  db = await createTestDb();
  owner = { id: await createUser(db, "owner@a.test"), email: "owner@a.test" };
  member = { id: await createUser(db, "member@a.test"), email: "member@a.test" };
  other = { id: await createUser(db, "other@b.test"), email: "other@b.test" };
  tenantA = (
    await as<{ id: string }>(owner, "select id from public.create_tenant('Studio A', 'UTC', 'USD')")
  )[0].id;
  tenantB = (
    await as<{ id: string }>(other, "select id from public.create_tenant('Studio B', 'UTC', 'USD')")
  )[0].id;
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, member.id],
  );
});

describe("changing a draft's words from the month screen", () => {
  it("saves the words and notes the edit against Claude's draft", async () => {
    const id = await draft("Claude's words");
    const [{ at }] = await setCaption(member, tenantA, id, await seenOf(id), "  My own words ");
    const { rows } = await db.query<{ caption: string; at: string; planned: string | null }>(
      "select caption, updated_at::text as at, planned_for::text as planned from public.social_posts where id = $1",
      [id],
    );
    expect(rows[0].caption).toBe("My own words");
    expect(rows[0].at).toBe(at);
    expect(rows[0].planned).not.toBeNull();
    const edits = await as<{ before: string; after: string }>(
      member,
      "select before, after from public.social_post_edits where post_id = $1",
      [id],
    );
    expect(edits).toEqual([{ before: "Claude's words", after: "My own words" }]);
  });

  it("refuses words typed over a version that changed meanwhile", async () => {
    const id = await draft("First");
    const seen = await seenOf(id);
    await db.query(
      "update public.social_posts set caption = 'Changed elsewhere', updated_at = updated_at + interval '1 second' where id = $1",
      [id],
    );
    await expect(setCaption(member, tenantA, id, seen, "Mine")).rejects.toThrow(
      /changed_meanwhile/,
    );
  });

  it("refuses a post that is already scheduled or out", async () => {
    const id = await draft("Going soon");
    await db.query(
      "update public.social_posts set status = 'scheduled', scheduled_for = planned_for, planned_for = null where id = $1",
      [id],
    );
    await expect(setCaption(owner, tenantA, id, await seenOf(id), "Late change")).rejects.toThrow(
      /locked/,
    );
  });

  it("refuses words that are too long, or none on a post with no photo", async () => {
    const id = await draft("Short");
    await expect(
      setCaption(member, tenantA, id, await seenOf(id), "x".repeat(2201)),
    ).rejects.toThrow(/caption_too_long/);
    await expect(setCaption(member, tenantA, id, await seenOf(id), "   ")).rejects.toThrow(
      /bad_caption/,
    );
  });

  it("another workspace can't see or change the post", async () => {
    const id = await draft("Ours");
    const seen = await seenOf(id);
    await expect(setCaption(other, tenantB, id, seen, "Theirs")).rejects.toThrow(/not found/);
    await expect(setCaption(other, tenantA, id, seen, "Theirs")).rejects.toThrow();
    const { rows } = await db.query<{ caption: string }>(
      "select caption from public.social_posts where id = $1",
      [id],
    );
    expect(rows[0].caption).toBe("Ours");
  });

  it("only signed-in people call it", async () => {
    const id = await draft("Plain");
    await expect(
      asService(db, (tx) =>
        tx.query("select public.set_social_post_caption($1, $2, now(), 'x')", [tenantA, id]),
      ),
    ).rejects.toThrow();
  });
});
