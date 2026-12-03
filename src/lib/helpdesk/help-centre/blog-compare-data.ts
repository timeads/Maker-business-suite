import type { SupabaseClient } from "@supabase/supabase-js";
import { HELPDESK_MODULE } from "../config";
import { parseRichDoc } from "../rich";
import { SHOP_BLOG_KEY, parseShopBlog } from "./blog";
import { compareWithBlog, type BlogComparison, type ShopPostCopyRow } from "./blog-compare";

/**
 * The comparison page's data, read as the member: every help article (any
 * state but team-only), the copy of the shop's blogs the last read filed, and
 * the last read itself. Nothing asks the shop.
 */

export type BlogRead = {
  status: "pending" | "reading" | "done" | "failed";
  error: string | null;
  blogs: number | null;
  posts: number | null;
  requestedAt: string;
  finishedAt: string | null;
};

export type BlogComparisonPage = {
  mainBlog: string;
  shopDomain: string | null;
  canRead: boolean;
  lastRead: BlogRead | null;
  /** When the copy compared was read, if there is one. */
  copiedAt: string | null;
  comparison: BlogComparison;
  /** Post counts by blog, for the heading. */
  blogs: { handle: string; title: string; posts: number }[];
};

export const canReadShopContent = (scopes: unknown): boolean =>
  Array.isArray(scopes) && (scopes.includes("read_content") || scopes.includes("write_content"));

export async function loadBlogComparison(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<BlogComparisonPage> {
  const [
    { data: configs },
    { data: shop },
    { data: reads },
    { data: sent },
    { data: articles },
    { data: pictures },
    { data: posts },
  ] = await Promise.all([
    supabase
      .from("configs")
      .select("key, body")
      .eq("tenant_id", tenantId)
      .eq("module", HELPDESK_MODULE)
      .eq("key", SHOP_BLOG_KEY),
    // Name the columns: members can't read the whole row.
    supabase
      .from("connections")
      .select("status, scopes, external_account_id")
      .eq("tenant_id", tenantId)
      .eq("provider", "shopify")
      .maybeSingle(),
    supabase
      .from("help_blog_reads")
      .select("status, error, blogs, posts, requested_at, finished_at")
      .eq("tenant_id", tenantId)
      .order("requested_at", { ascending: false })
      .limit(1),
    supabase
      .from("help_blog_posts")
      .select("article_id, shop_article_id")
      .eq("tenant_id", tenantId)
      .not("article_id", "is", null)
      .limit(1000),
    supabase
      .from("manual_articles")
      .select("id, title, slug, body, public_state")
      .eq("tenant_id", tenantId)
      .neq("public_state", "internal")
      .order("title")
      .limit(1000),
    supabase
      .from("help_article_pictures")
      .select("article_id")
      .eq("tenant_id", tenantId)
      .limit(5000),
    supabase
      .from("help_blog_shop_posts")
      .select(
        "shop_article_id, blog_handle, blog_title, handle, title, body_html, published, shop_updated_at, read_at",
      )
      .eq("tenant_id", tenantId)
      .order("blog_handle")
      .order("title")
      .limit(2000),
  ]);

  const mainBlog = parseShopBlog(configs?.[0]?.body).blog;
  const sentTo = new Map((sent ?? []).map((r) => [String(r.article_id), r.shop_article_id]));
  const pictureCount = new Map<string, number>();
  for (const p of pictures ?? []) {
    const id = String(p.article_id);
    pictureCount.set(id, (pictureCount.get(id) ?? 0) + 1);
  }
  const shopDomain =
    shop && typeof shop.external_account_id === "string" ? shop.external_account_id : null;
  const copies = (posts ?? []) as (ShopPostCopyRow & { read_at: string })[];

  const comparison = compareWithBlog(
    (articles ?? []).map((a) => ({
      id: String(a.id),
      title: String(a.title),
      slug: typeof a.slug === "string" ? a.slug : null,
      body: parseRichDoc(a.body) ?? [],
      published: a.public_state === "published",
      pictures: pictureCount.get(String(a.id)) ?? 0,
      sentPostId: (sentTo.get(String(a.id)) as string | null | undefined) ?? null,
    })),
    copies,
    { mainBlog, shopDomains: shopDomain ? [shopDomain] : [] },
  );

  const blogs = new Map<string, { handle: string; title: string; posts: number }>();
  for (const p of copies) {
    const entry = blogs.get(p.blog_handle) ?? {
      handle: p.blog_handle,
      title: p.blog_title || p.blog_handle,
      posts: 0,
    };
    entry.posts += 1;
    blogs.set(p.blog_handle, entry);
  }
  const last = reads?.[0];
  return {
    mainBlog,
    shopDomain,
    canRead: shop?.status === "active" && canReadShopContent(shop?.scopes),
    lastRead: last
      ? {
          status: last.status,
          error: last.error,
          blogs: last.blogs,
          posts: last.posts,
          requestedAt: last.requested_at,
          finishedAt: last.finished_at,
        }
      : null,
    copiedAt: copies.reduce<string | null>(
      (latest, p) => (latest && latest > p.read_at ? latest : p.read_at),
      null,
    ),
    comparison,
    blogs: [...blogs.values()].sort((a, b) => b.posts - a.posts),
  };
}
