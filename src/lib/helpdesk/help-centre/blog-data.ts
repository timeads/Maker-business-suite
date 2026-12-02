import type { SupabaseClient } from "@supabase/supabase-js";
import { shopPermission, type ShopPermission } from "../../connections/shop-permission";
import { HELPDESK_MODULE } from "../config";
import { parseRichDoc } from "../rich";
import {
  SHOP_BLOG_KEY,
  blogPost,
  blogState,
  canWriteShopContent,
  needsSending,
  parseShopBlog,
  postAddress,
  type BlogPostRow,
  type BlogState,
  type ShopBlogConfig,
} from "./blog";
import { blogFingerprint } from "./blog-fingerprint";
import { HELP_CENTRE_KEY, parseHelpCentre } from "./config";
import { publicPictureUrl, type PublicPicture } from "./public";

/**
 * Where each help article stands with the shop's blog, read as the member:
 * the setting, the shop's permission, every article that is published or
 * ever went, and what "Send to your blog" would send. Nothing asks the shop;
 * "changed since it went" is the article's fingerprint now against the one
 * kept when it went.
 */

export type BlogItem = {
  articleId: string | null;
  title: string;
  published: boolean;
  state: BlogState;
  /** The post's address on the shop, once it has one. */
  address: string | null;
  due: boolean;
  sentAt: string | null;
};

export type BlogOverview = {
  config: ShopBlogConfig;
  permission: ShopPermission;
  shopDomain: string | null;
  items: BlogItem[];
  /** Articles "Send to your blog" would send now. */
  due: string[];
  counts: { onBlog: number; due: number; waiting: number; failed: number };
};

type Row = BlogPostRow & {
  article_id: string | null;
  title: string;
  sent_at: string | null;
};

export async function loadBlogOverview(
  supabase: SupabaseClient,
  tenantId: string,
  workspaceName: string,
  pictureBase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
): Promise<BlogOverview> {
  const [
    { data: configs },
    { data: shop },
    { data: rows },
    { data: articles },
    { data: pictures },
  ] = await Promise.all([
    supabase
      .from("configs")
      .select("key, body")
      .eq("tenant_id", tenantId)
      .eq("module", HELPDESK_MODULE)
      .in("key", [SHOP_BLOG_KEY, HELP_CENTRE_KEY]),
    // Name the columns: members can't read the whole row.
    supabase
      .from("connections")
      .select("status, scopes, external_account_id, metadata")
      .eq("tenant_id", tenantId)
      .eq("provider", "shopify")
      .maybeSingle(),
    supabase
      .from("help_blog_posts")
      .select(
        "article_id, title, want, status, error, sent_fingerprint, sent_at, shop_article_id, shop_handle, blog_handle",
      )
      .eq("tenant_id", tenantId)
      .order("requested_at", { ascending: false })
      .limit(1000),
    // Help articles; a team-only one is read further down only if it ever went.
    supabase
      .from("manual_articles")
      .select("id, title, slug, summary, body, category, public_state")
      .eq("tenant_id", tenantId)
      .neq("public_state", "internal")
      .limit(1000),
    supabase
      .from("help_article_pictures")
      .select("article_id, storage_path, alt, caption, section")
      .eq("tenant_id", tenantId)
      .order("position")
      .order("created_at")
      .limit(5000),
  ]);
  const body = (key: string) => (configs ?? []).find((c) => c.key === key)?.body;
  const config = parseShopBlog(body(SHOP_BLOG_KEY));
  const categories = new Map(
    parseHelpCentre(body(HELP_CENTRE_KEY)).categories.map((c) => [c.id, c.label]),
  );
  const shopDomain =
    shop && typeof shop.external_account_id === "string" ? shop.external_account_id : null;

  const byArticle = new Map<string, Row>();
  const gone: Row[] = [];
  for (const row of (rows ?? []) as Row[]) {
    if (row.article_id) byArticle.set(row.article_id, row);
    else if (row.shop_article_id) gone.push(row);
  }
  const listed = new Set((articles ?? []).map((a) => String(a.id)));
  const teamOnly = [...byArticle.keys()].filter((id) => !listed.has(id));
  const { data: wentBefore } =
    teamOnly.length > 0
      ? await supabase
          .from("manual_articles")
          .select("id, title, slug, summary, body, category, public_state")
          .eq("tenant_id", tenantId)
          .in("id", teamOnly.slice(0, 500))
      : { data: [] };
  const picturesOf = new Map<string, PublicPicture[]>();
  for (const p of pictures ?? []) {
    const url = publicPictureUrl(String(p.storage_path), pictureBase);
    if (!url) continue;
    const list = picturesOf.get(String(p.article_id)) ?? [];
    list.push({
      url,
      alt: String(p.alt ?? ""),
      caption: String(p.caption ?? ""),
      section: String(p.section ?? ""),
    });
    picturesOf.set(String(p.article_id), list);
  }

  const items: BlogItem[] = [];
  for (const a of [...(articles ?? []), ...(wentBefore ?? [])]) {
    const id = String(a.id);
    const row = byArticle.get(id) ?? null;
    const published = a.public_state === "published" && typeof a.slug === "string";
    if (!published && !row) continue;
    const post = blogPost(
      {
        title: String(a.title),
        slug: typeof a.slug === "string" ? a.slug : "",
        summary: String(a.summary ?? ""),
        body: parseRichDoc(a.body) ?? [],
        category: typeof a.category === "string" ? a.category : null,
        pictures: picturesOf.get(id) ?? [],
      },
      config,
      {
        workspaceName,
        categoryLabel: typeof a.category === "string" ? (categories.get(a.category) ?? null) : null,
      },
    );
    const state = blogState(row, { published, fingerprint: blogFingerprint(post) });
    items.push({
      articleId: id,
      title: String(a.title),
      published,
      state,
      address: postAddress(shopDomain, row?.blog_handle ?? null, row?.shop_handle ?? null),
      due: needsSending(state, published),
      sentAt: row?.sent_at ?? null,
    });
  }
  // Articles deleted here whose post is (or is being) hidden.
  for (const row of gone) {
    items.push({
      articleId: null,
      title: row.title || "A deleted article",
      published: false,
      state: blogState(row, { published: false, fingerprint: "" }),
      address: postAddress(shopDomain, row.blog_handle, row.shop_handle),
      due: false,
      sentAt: row.sent_at,
    });
  }
  items.sort((x, y) => Number(y.due) - Number(x.due) || x.title.localeCompare(y.title));

  const count = (kind: BlogState["kind"]) => items.filter((i) => i.state.kind === kind).length;
  return {
    config,
    permission: shopPermission(shop, canWriteShopContent),
    shopDomain,
    items,
    due: items.filter((i) => i.due && i.articleId).map((i) => i.articleId!),
    counts: {
      onBlog: count("on_blog"),
      due: items.filter((i) => i.due).length,
      waiting: count("waiting"),
      failed: count("failed"),
    },
  };
}
