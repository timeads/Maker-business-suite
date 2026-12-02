import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Help articles on the shop's blog, in the database:
 *   - only owners and admins send, only for a shop that may write blog posts;
 *   - a published article goes to show, one not published any more to hide,
 *     and one never sent and not published is left alone;
 *   - claimed once, finished once; a claim never finished is failed, and a
 *     person's press sends it again;
 *   - deleting an article hides its post;
 *   - nobody but the worker claims or finishes, and no workspace sees another's.
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A, whose shop may write blog posts
let amy: User; // member of A
let bob: User; // owner of B, whose shop may not
let tenantA: string;
let tenantB: string;

const q = <T>(who: User, sql: string, params: unknown[] = []) =>
  asUser(db, who, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const fails = async (run: Promise<unknown>, pattern: RegExp) =>
  expect(run.then(() => "ok").catch((err: Error) => err.message)).resolves.toMatch(pattern);

const body = (text: string) => JSON.stringify([{ t: "p", runs: [{ text }] }]);
const article = async (who: User, tenant: string, title: string) =>
  (
    await q<{ id: string }>(
      who,
      "select public.save_manual_article($1, null, $2, $3, '{}', false) as id",
      [tenant, title, body(`${title} body`)],
    )
  )[0].id;
const setState = (who: User, tenant: string, id: string, state: string) =>
  q(who, "select public.set_help_article_state($1, $2, $3)", [tenant, id, state]);
const publish = async (who: User, tenant: string, title: string) => {
  const id = await article(who, tenant, title);
  await setState(who, tenant, id, "draft");
  await setState(who, tenant, id, "published");
  return id;
};
const send = async (who: User, tenant: string, ids: string[]) =>
  (
    await q<{ n: number }>(who, "select public.send_help_articles_to_blog($1, $2::uuid[]) as n", [
      tenant,
      ids,
    ])
  )[0].n;
type Claimed = {
  id: string;
  tenant_id: string;
  article_id: string | null;
  want: string;
  shop_article_id: string | null;
  can_write: boolean;
};
const claim = () => service<Claimed>("select * from public.claim_help_blog_posts(10)");
const finish = (id: string, outcome: string, extra: Record<string, string | null> = {}) =>
  service("select public.finish_help_blog_post($1, $2, $3, $4, $5, $6, $7, $8)", [
    id,
    outcome,
    extra.error ?? null,
    extra.shop_article_id ?? null,
    extra.shop_handle ?? null,
    extra.blog_handle ?? null,
    extra.fingerprint ?? null,
    extra.title ?? null,
  ]);
const rowOf = async (articleId: string) =>
  (
    await service<{
      status: string;
      want: string;
      shop_article_id: string | null;
      sent_fingerprint: string | null;
    }>(
      "select status, want, shop_article_id, sent_fingerprint from public.help_blog_posts where article_id = $1",
      [articleId],
    )
  )[0];
const connect = (tenant: string, owner: User, scopes: string[]) =>
  service(
    "select public.save_connection($1, 'shopify', $2, 'Shop', $3::text[], $4::jsonb, $5, '{}'::jsonb)",
    [
      tenant,
      `${tenant.slice(0, 8)}.myshopify.com`,
      scopes,
      JSON.stringify({ access_token: "fake-shop-token" }),
      owner.id,
    ],
  );

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  amy = { id: await createUser(db, "amy@a.test"), email: "amy@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  const tenantFor = async (owner: User, name: string) =>
    (
      await q<{ id: string }>(owner, "select id from public.create_tenant($1, 'UTC', 'USD')", [
        name,
      ])
    )[0].id;
  tenantA = await tenantFor(alice, "Blog A");
  tenantB = await tenantFor(bob, "Blog B");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, amy.id],
  );
  await connect(tenantA, alice, ["read_orders", "write_content"]);
  await connect(tenantB, bob, ["read_orders", "read_content"]);
});

describe("sending help articles to the shop's blog", () => {
  it("is for owners and admins, and only for a shop that may write blog posts", async () => {
    const id = await publish(alice, tenantA, "Frames");
    await fails(send(amy, tenantA, [id]), /owner|admin|manager|permission|not allowed/i);
    const other = await publish(bob, tenantB, "Yarn");
    await fails(send(bob, tenantB, [other]), /permission to write blog posts/);
    // Another workspace's article is simply not found.
    expect(await send(alice, tenantA, [other])).toBe(0);
    expect(await send(alice, tenantA, [id])).toBe(1);
    expect(await rowOf(id)).toMatchObject({ status: "pending", want: "show" });
  });

  it("claims each once, keeps what the shop said, and leaves one never sent alone", async () => {
    const draft = await article(alice, tenantA, "Never public");
    expect(await send(alice, tenantA, [draft])).toBe(0);

    const claimed = await claim();
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({ tenant_id: tenantA, want: "show", can_write: true });
    expect(await claim()).toHaveLength(0);
    // Pressed again while on its way: left to finish.
    expect(await send(alice, tenantA, [claimed[0].article_id!])).toBe(0);

    await finish(claimed[0].id, "done", {
      shop_article_id: "gid://shopify/Article/1",
      shop_handle: "frames",
      blog_handle: "help",
      fingerprint: "f".repeat(64),
      title: "Frames",
    });
    expect(await rowOf(claimed[0].article_id!)).toMatchObject({
      status: "done",
      shop_article_id: "gid://shopify/Article/1",
      sent_fingerprint: "f".repeat(64),
    });
    // A second finish changes nothing.
    await finish(claimed[0].id, "failed", { error: "late" });
    expect((await rowOf(claimed[0].article_id!)).status).toBe("done");
  });

  it("hides the post of an article unpublished here, and of one deleted", async () => {
    const id = await publish(alice, tenantA, "Cloth");
    await send(alice, tenantA, [id]);
    const [first] = await claim();
    await finish(first.id, "done", {
      shop_article_id: "gid://shopify/Article/2",
      blog_handle: "help",
    });

    await setState(alice, tenantA, id, "draft");
    expect(await send(alice, tenantA, [id])).toBe(1);
    expect(await rowOf(id)).toMatchObject({ status: "pending", want: "hide" });
    const [again] = await claim();
    await finish(again.id, "done");

    await q(alice, "select public.delete_manual_article($1, $2)", [tenantA, id]);
    const gone = await service<{ article_id: string | null; want: string; status: string }>(
      "select article_id, want, status from public.help_blog_posts where shop_article_id = 'gid://shopify/Article/2'",
    );
    expect(gone).toEqual([{ article_id: null, want: "hide", status: "pending" }]);
    const [hide] = await claim();
    expect(hide).toMatchObject({
      article_id: null,
      want: "hide",
      shop_article_id: "gid://shopify/Article/2",
    });
    await finish(hide.id, "done");
  });

  it("fails a claim nobody finished, and a person's press sends it again", async () => {
    const id = await publish(alice, tenantA, "Glue");
    await send(alice, tenantA, [id]);
    const [stuck] = await claim();
    // As the database's owner: nothing else may write the table.
    await db.query(
      "update public.help_blog_posts set claimed_at = now() - interval '20 minutes' where id = $1",
      [stuck.id],
    );
    expect(await claim()).toHaveLength(0);
    expect(await rowOf(id)).toMatchObject({ status: "failed" });
    expect(await send(alice, tenantA, [id])).toBe(1);
    const [retry] = await claim();
    expect(retry.id).toBe(stuck.id);
    await finish(retry.id, "done");
  });

  it("is read only by the workspace's own people, and written only through the functions", async () => {
    expect((await q(bob, "select * from public.help_blog_posts")).length).toBe(0);
    expect((await q(alice, "select * from public.help_blog_posts")).length).toBeGreaterThan(0);
    expect((await q(amy, "select * from public.help_blog_posts")).length).toBeGreaterThan(0);
    await fails(
      q(alice, "insert into public.help_blog_posts (tenant_id, want) values ($1, 'show')", [
        tenantA,
      ]),
      /permission denied/,
    );
    await fails(q(alice, "select * from public.claim_help_blog_posts(10)"), /permission denied/);
    await fails(
      q(alice, "select public.finish_help_blog_post($1, 'done')", [
        "00000000-0000-0000-0000-000000000000",
      ]),
      /permission denied/,
    );
    await fails(
      asAnon(db, (tx) => tx.query("select public.send_help_articles_to_blog($1, '{}')", [tenantA])),
      /permission denied/,
    );
  });
});
