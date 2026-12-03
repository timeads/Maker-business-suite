import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { ShopPermissionError, ShopSendError } from "../../connections/providers/shopify-fulfil";
import type { ShopifyBlogWriter } from "../../connections/providers/shopify-blog";
import type { BlogPost, ShopPost } from "./blog";
import { drainHelpBlogPosts, drainHelpBlogReads, type ClaimedPost } from "./blog-worker";

/** A pretend database: tables as rows, with the few filters the worker uses. */
function fakeAdmin(tables: Record<string, Record<string, unknown>[]>, claimed: ClaimedPost[]) {
  const finished: Record<string, unknown>[] = [];
  const admin = {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        eq(column: string, value: unknown) {
          rows = rows.filter((row) => row[column] === value);
          return chain;
        },
        neq(column: string, value: unknown) {
          rows = rows.filter((row) => row[column] !== value);
          return chain;
        },
        in(column: string, values: unknown[]) {
          rows = rows.filter((row) => values.includes(row[column]));
          return chain;
        },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ data: rows, error: null }),
      };
      return chain;
    },
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === "claim_help_blog_posts") return { data: claimed, error: null };
      if (name === "finish_help_blog_post") finished.push(args);
      return { data: null, error: null };
    },
  };
  return { admin: admin as unknown as SupabaseClient, finished };
}

function fakeWriter(posts: ShopPost[], options: { failCreate?: Error } = {}) {
  const calls: { op: string; id?: string; post?: BlogPost }[] = [];
  const writer: ShopifyBlogWriter = {
    blogId: async (_shop, _token, handle) => {
      if (handle !== "help") throw new ShopSendError(`Your shop has no blog at /blogs/${handle}`);
      return "gid://shopify/Blog/1";
    },
    posts: async () => posts,
    create: async (_shop, _token, _blog, post) => {
      if (options.failCreate) throw options.failCreate;
      calls.push({ op: "create", post });
      return { id: "gid://shopify/Article/new", handle: post.handle };
    },
    update: async (_shop, _token, id, post) => {
      calls.push({ op: "update", id, post });
      return { id, handle: posts.find((p) => p.id === id)?.handle ?? "x" };
    },
    hide: async (_shop, _token, id) => {
      calls.push({ op: "hide", id });
    },
    readAll: async () => ({ blogs: 0, posts: 0, complete: true }),
  };
  return { writer, calls };
}

const T = "00000000-0000-0000-0000-00000000000a";
const article = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  tenant_id: T,
  title: `Article ${id}`,
  slug: `article-${id}`,
  summary: "",
  body: [{ t: "p", runs: [{ text: "Words" }] }],
  category: null,
  public_state: "published",
  ...over,
});
const claim = (articleId: string | null, over: Partial<ClaimedPost> = {}): ClaimedPost => ({
  id: `row-${articleId}`,
  tenant_id: T,
  article_id: articleId,
  want: "show",
  shop_article_id: null,
  shop_handle: null,
  blog_handle: null,
  can_write: true,
  ...over,
});
const tables = (articles: Record<string, unknown>[], blog = "help") => ({
  tenants: [{ id: T, name: "Studio" }],
  configs: [{ tenant_id: T, module: "helpdesk", key: "shop_blog", body: { version: 1, blog } }],
  manual_articles: articles,
  help_article_pictures: [],
  help_blog_shop_posts: [] as Record<string, unknown>[],
});

function run(admin: SupabaseClient, writer: ShopifyBlogWriter, alerts: string[] = []) {
  return drainHelpBlogPosts(admin, {
    writer,
    shopToken: async () => ({ shop: "s.myshopify.com", token: { access_token: "fake" } }),
    open: async () => true,
    pictureBase: "https://files.example.com",
    alert: async (_tenant, text) => {
      alerts.push(text);
    },
  });
}

describe("sending help articles to the shop's blog", () => {
  it("updates the post an earlier app made (same title), and makes a new one otherwise", async () => {
    const { admin, finished } = fakeAdmin(tables([article("a1"), article("a2")]), [
      claim("a1"),
      claim("a2"),
    ]);
    const { writer, calls } = fakeWriter([
      { id: "gid://shopify/Article/9", handle: "older-address", title: "article a1" },
    ]);
    expect(await run(admin, writer)).toBe(2);
    expect(calls.map((c) => [c.op, c.id ?? c.post?.handle])).toEqual([
      ["update", "gid://shopify/Article/9"],
      ["create", "article-a2"],
    ]);
    expect(finished[0]).toMatchObject({
      p_outcome: "done",
      p_shop_article_id: "gid://shopify/Article/9",
      p_shop_handle: "older-address",
      p_blog_handle: "help",
    });
    expect(finished[0].p_fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(finished[1]).toMatchObject({
      p_outcome: "done",
      p_shop_article_id: "gid://shopify/Article/new",
    });
  });

  it("hides the post of an article no longer published, or deleted, and never makes one", async () => {
    const { admin, finished } = fakeAdmin(tables([article("a1", { public_state: "draft" })]), [
      claim("a1", { shop_article_id: "gid://shopify/Article/5", blog_handle: "help" }),
      claim(null, { id: "row-gone", shop_article_id: "gid://shopify/Article/6" }),
      claim("a1", { id: "row-never" }),
    ]);
    const { writer, calls } = fakeWriter([]);
    await run(admin, writer);
    expect(calls).toEqual([
      { op: "hide", id: "gid://shopify/Article/5" },
      { op: "hide", id: "gid://shopify/Article/6" },
    ]);
    expect(finished.map((f) => f.p_outcome)).toEqual(["done", "done", "done"]);
  });

  it("asks a person when two posts have the article's title, and tells the team once", async () => {
    const { admin, finished } = fakeAdmin(tables([article("a1"), article("a2")]), [
      claim("a1"),
      claim("a2"),
    ]);
    const { writer, calls } = fakeWriter(
      [
        { id: "p1", handle: "x-1", title: "Article a1" },
        { id: "p2", handle: "x-2", title: "Article a1" },
      ],
      { failCreate: new ShopSendError("Handle has already been taken") },
    );
    const alerts: string[] = [];
    await run(admin, writer, alerts);
    expect(calls).toEqual([]);
    expect(finished[0]).toMatchObject({ p_outcome: "failed" });
    expect(String(finished[0].p_error)).toContain("2 posts called “Article a1”");
    expect(finished[1]).toMatchObject({
      p_outcome: "failed",
      p_error: "Handle has already been taken",
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("2 help articles didn't reach your shop's blog");
  });

  it("writes nothing for a shop without permission, or without a blog chosen", async () => {
    const one = fakeAdmin(tables([article("a1")]), [claim("a1", { can_write: false })]);
    const first = fakeWriter([]);
    await run(one.admin, first.writer);
    expect(first.calls).toEqual([]);
    expect(one.finished[0]).toMatchObject({ p_outcome: "not_allowed" });

    const two = fakeAdmin(tables([article("a1")], ""), [claim("a1")]);
    const second = fakeWriter([]);
    await run(two.admin, second.writer);
    expect(second.calls).toEqual([]);
    expect(two.finished[0]).toMatchObject({ p_outcome: "failed" });
    expect(String(two.finished[0].p_error)).toContain("Choose your blog first");
  });

  it("updates a post on an older blog where it is, never making a second one", async () => {
    const t = tables([article("a1"), article("a2")]);
    t.help_blog_shop_posts = [
      {
        tenant_id: T,
        shop_article_id: "gid://shopify/Article/old",
        handle: "x",
        title: "Article a1",
        blog_handle: "tech-support",
      },
      {
        tenant_id: T,
        shop_article_id: "gid://shopify/Article/main",
        handle: "article-a2",
        title: "Article a2",
        blog_handle: "help",
      },
    ];
    const { admin, finished } = fakeAdmin(t, [claim("a1"), claim("a2")]);
    const { writer, calls } = fakeWriter([
      { id: "gid://shopify/Article/live", handle: "article-a2", title: "Article a2" },
    ]);
    await run(admin, writer);
    expect(calls.map((c) => [c.op, c.id])).toEqual([
      ["update", "gid://shopify/Article/old"],
      ["update", "gid://shopify/Article/live"],
    ]);
    expect(finished[0]).toMatchObject({ p_blog_handle: "tech-support" });
    expect(finished[1]).toMatchObject({ p_blog_handle: "help" });
  });

  it("keeps the shop's own refusal of permission apart from other failures", async () => {
    const { admin, finished } = fakeAdmin(tables([article("a1")]), [claim("a1")]);
    const { writer } = fakeWriter([], {
      failCreate: new ShopPermissionError("Your shop hasn't given permission for this"),
    });
    await run(admin, writer);
    expect(finished[0]).toMatchObject({ p_outcome: "not_allowed" });
  });
});

describe("reading the shop's blogs", () => {
  it("files every page and finishes; a read cut short takes nothing away", async () => {
    const filed: unknown[] = [];
    const finished: Record<string, unknown>[] = [];
    const admin = {
      async rpc(name: string, args: Record<string, unknown>) {
        if (name === "claim_help_blog_reads")
          return {
            data: [
              { id: "r1", tenant_id: T },
              { id: "r2", tenant_id: T },
            ],
            error: null,
          };
        if (name === "file_help_blog_shop_posts") filed.push(args.p_posts);
        if (name === "finish_help_blog_read") finished.push(args);
        return { data: null, error: null };
      },
    } as unknown as SupabaseClient;
    let call = 0;
    const page = Array.from({ length: 30 }, (_, i) => ({
      id: `gid://shopify/Article/${i}`,
      blog_handle: "help",
      blog_title: "Help",
      handle: `p${i}`,
      title: `P${i}`,
      body: "<p>x</p>",
      summary: "",
      tags: [],
      published: true,
      updated_at: null,
    }));
    const n = await drainHelpBlogReads(admin, {
      reader: {
        readAll: async (_shop, _token, onPage) => {
          call += 1;
          await onPage(page);
          return { blogs: 1, posts: 30, complete: call === 1 };
        },
      },
      shopToken: async () => ({ shop: "s.myshopify.com", token: { access_token: "fake" } }),
      open: async () => true,
    });
    expect(n).toBe(2);
    // 30 posts filed 25 at a time, for each read.
    expect(filed.map((p) => (p as unknown[]).length)).toEqual([25, 5, 25, 5]);
    expect(finished[0]).toMatchObject({ p_read_id: "r1", p_outcome: "done", p_posts: 30 });
    expect(finished[1]).toMatchObject({ p_read_id: "r2", p_outcome: "failed" });
  });
});
