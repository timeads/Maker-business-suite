import type { SupabaseClient } from "@supabase/supabase-js";
import { ShopPermissionError } from "../../connections/providers/shopify-fulfil";
import type { ShopifyBlogWriter } from "../../connections/providers/shopify-blog";
import type { TokenSet } from "../../connections/types";
import { HELPDESK_MODULE } from "../config";
import { parseRichDoc } from "../rich";
import { SHOP_BLOG_KEY, blogPost, findPost, parseShopBlog, type ShopPost } from "./blog";
import { blogFingerprint } from "./blog-fingerprint";
import { HELP_CENTRE_KEY, parseHelpCentre } from "./config";
import { publicPictureUrl, type PublicPicture } from "./public";

/**
 * The worker's side of "Send to your blog". Each claimed row is tried once:
 * a published article's post is found (or made) and brought in step; an
 * article no longer published, or deleted, has its post hidden. What
 * happened is written on the row, and anything that didn't go is told to the
 * team once per workspace per run.
 */

export type ClaimedPost = {
  id: string;
  tenant_id: string;
  article_id: string | null;
  want: "show" | "hide";
  shop_article_id: string | null;
  shop_handle: string | null;
  blog_handle: string | null;
  can_write: boolean;
};

export type BlogRunDeps = {
  writer: ShopifyBlogWriter;
  /** The shop's domain and its token. */
  shopToken: (tenantId: string) => Promise<{ shop: string; token: TokenSet }>;
  open: (tenantId: string) => Promise<boolean>;
  pictureBase: string;
  alert: (tenantId: string, text: string) => Promise<void>;
};

type Outcome = {
  outcome: "done" | "not_allowed" | "failed";
  error: string | null;
  shopArticleId?: string;
  shopHandle?: string;
  blogHandle?: string;
  fingerprint?: string | null;
  title?: string;
};

type Workspace = {
  name: string;
  blog: ReturnType<typeof parseShopBlog>;
  categories: Map<string, string>;
  shop?: { shop: string; token: TokenSet };
  blogId?: string;
  posts?: ShopPost[];
};

async function loadWorkspace(admin: SupabaseClient, tenantId: string): Promise<Workspace> {
  const [{ data: tenant }, { data: configs }] = await Promise.all([
    admin.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
    admin
      .from("configs")
      .select("key, body")
      .eq("tenant_id", tenantId)
      .eq("module", HELPDESK_MODULE)
      .in("key", [SHOP_BLOG_KEY, HELP_CENTRE_KEY]),
  ]);
  const body = (key: string) => (configs ?? []).find((row) => row.key === key)?.body;
  return {
    name: String(tenant?.name ?? ""),
    blog: parseShopBlog(body(SHOP_BLOG_KEY)),
    categories: new Map(
      parseHelpCentre(body(HELP_CENTRE_KEY)).categories.map((c) => [c.id, c.label]),
    ),
  };
}

async function loadArticle(
  admin: SupabaseClient,
  tenantId: string,
  articleId: string,
  base: string,
) {
  const [{ data: article }, { data: pictures }] = await Promise.all([
    admin
      .from("manual_articles")
      .select("id, title, slug, summary, body, category, public_state")
      .eq("tenant_id", tenantId)
      .eq("id", articleId)
      .maybeSingle(),
    admin
      .from("help_article_pictures")
      .select("storage_path, alt, caption, section")
      .eq("tenant_id", tenantId)
      .eq("article_id", articleId)
      .order("position")
      .order("created_at"),
  ]);
  if (!article) return null;
  const placed: PublicPicture[] = (pictures ?? []).flatMap((p) => {
    const url = publicPictureUrl(String(p.storage_path), base);
    return url
      ? [
          {
            url,
            alt: String(p.alt ?? ""),
            caption: String(p.caption ?? ""),
            section: String(p.section ?? ""),
          },
        ]
      : [];
  });
  return {
    title: String(article.title),
    slug: typeof article.slug === "string" ? article.slug : "",
    summary: String(article.summary ?? ""),
    body: parseRichDoc(article.body) ?? [],
    category: typeof article.category === "string" ? article.category : null,
    published: article.public_state === "published" && typeof article.slug === "string",
    pictures: placed,
  };
}

async function sendOne(
  admin: SupabaseClient,
  row: ClaimedPost,
  workspace: Workspace,
  deps: BlogRunDeps,
): Promise<Outcome> {
  if (!row.can_write)
    throw new ShopPermissionError("Your shop hasn't given permission to write blog posts");
  const article = row.article_id
    ? await loadArticle(admin, row.tenant_id, row.article_id, deps.pictureBase)
    : null;

  workspace.shop ??= await deps.shopToken(row.tenant_id);
  const { shop, token } = workspace.shop;

  if (!article || !article.published) {
    if (!row.shop_article_id) return { outcome: "done", error: null, fingerprint: null };
    await deps.writer.hide(shop, token, row.shop_article_id);
    return { outcome: "done", error: null, fingerprint: null };
  }

  const blog = workspace.blog.blog;
  if (!blog) {
    throw new Error("Choose your blog first, under Settings → Help desk → Help centre");
  }
  workspace.blogId ??= await deps.writer.blogId(shop, token, blog);
  workspace.posts ??= await deps.writer.posts(shop, token, workspace.blogId);

  const post = blogPost(article, workspace.blog, {
    workspaceName: workspace.name,
    categoryLabel: article.category ? (workspace.categories.get(article.category) ?? null) : null,
  });
  const match = findPost(workspace.posts, {
    knownId: row.blog_handle === blog ? row.shop_article_id : null,
    handle: article.slug,
    title: article.title,
  });
  if ("twoNamed" in match) {
    throw new Error(
      `Your blog has ${match.twoNamed.length} posts called “${article.title}”. Remove or rename the extra one in your shop, then send again`,
    );
  }
  const saved =
    "found" in match
      ? await deps.writer.update(shop, token, match.found.id, post)
      : await deps.writer.create(shop, token, workspace.blogId, post);
  if (!("found" in match))
    workspace.posts.push({ id: saved.id, handle: saved.handle, title: post.title });
  return {
    outcome: "done",
    error: null,
    shopArticleId: saved.id,
    shopHandle: saved.handle,
    blogHandle: blog,
    fingerprint: blogFingerprint(post),
    title: post.title,
  };
}

/** Claims and sends what is waiting. Returns how many rows were tried. */
export async function drainHelpBlogPosts(
  admin: SupabaseClient,
  deps: BlogRunDeps,
): Promise<number> {
  const { data, error } = await admin.rpc("claim_help_blog_posts", { p_limit: 10 });
  if (error) throw new Error(`Could not claim blog posts: ${error.message}`);
  const rows = (data ?? []) as ClaimedPost[];
  const workspaces = new Map<string, Workspace>();
  const failures = new Map<string, string[]>();

  for (const row of rows) {
    let result: Outcome;
    try {
      if (!(await deps.open(row.tenant_id))) {
        throw new Error("The help desk isn't part of this workspace's plan right now");
      }
      let workspace = workspaces.get(row.tenant_id);
      if (!workspace) {
        workspace = await loadWorkspace(admin, row.tenant_id);
        workspaces.set(row.tenant_id, workspace);
      }
      result = await sendOne(admin, row, workspace, deps);
    } catch (err) {
      const words = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      result = {
        outcome: err instanceof ShopPermissionError ? "not_allowed" : "failed",
        error: words,
      };
      const list = failures.get(row.tenant_id) ?? [];
      list.push(words);
      failures.set(row.tenant_id, list);
    }
    const { error: finishError } = await admin.rpc("finish_help_blog_post", {
      p_id: row.id,
      p_outcome: result.outcome,
      p_error: result.error,
      p_shop_article_id: result.shopArticleId ?? null,
      p_shop_handle: result.shopHandle ?? null,
      p_blog_handle: result.blogHandle ?? null,
      p_fingerprint: result.fingerprint ?? null,
      p_title: result.title ?? null,
    });
    if (finishError) console.error(`could not mark blog post ${row.id}: ${finishError.message}`);
  }

  for (const [tenantId, list] of failures) {
    const first = list[0];
    await deps.alert(
      tenantId,
      list.length === 1
        ? `A help article didn't reach your shop's blog: ${first}. See the knowledge base's Blog list.`
        : `${list.length} help articles didn't reach your shop's blog (the first: ${first}). See the knowledge base's Blog list.`,
    );
  }
  return rows.length;
}
