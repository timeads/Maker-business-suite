import { z } from "zod";
import { richToHtml, type RichDoc } from "../rich";
import { describe, placePictures, publicDoc, type PublicPicture } from "./public";

/**
 * Help articles on the shop's own blog. Pure: no database, no shop.
 *
 * Which blog, the author's name and the tags a new post gets are a setting
 * (`configs`, module "helpdesk", key "shop_blog"), parsed with this schema on
 * every read. Never a blog, tag or business word in code.
 *
 * A post is written from the article the way the help centre draws it: its
 * sections (a bold one-line paragraph is a heading, `h2` here), its own
 * pictures under the heading they were given, https links only, every
 * character of text escaped and every tag one of ours.
 */

export const SHOP_BLOG_KEY = "shop_blog";

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^<>\n\r]*$/);

/** A blog's handle: the part after /blogs/ in its address. */
export const BLOG_HANDLE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const shopBlogConfigSchema = z.object({
  version: z.literal(1),
  /** The blog's handle on the shop. Empty: not chosen yet, nothing can be sent. */
  blog: z
    .union([z.literal(""), z.string().trim().toLowerCase().max(255).regex(BLOG_HANDLE)])
    .default(""),
  /** The author a new post carries. Empty: the workspace's name. */
  author: line(60).default(""),
  /** Tags every new post gets. A post already on the blog keeps its own tags. */
  tags: z.array(line(40).min(1)).max(10).default([]),
  /** Also tag a new post with its help-centre category's label. */
  category_tag: z.boolean().default(true),
});
export type ShopBlogConfig = z.infer<typeof shopBlogConfigSchema>;

export const DEFAULT_SHOP_BLOG: ShopBlogConfig = shopBlogConfigSchema.parse({ version: 1 });

export function parseShopBlog(body: unknown): ShopBlogConfig {
  const parsed = shopBlogConfigSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_SHOP_BLOG;
}

/** "/blogs/knowledge-base/" or "https://shop.com/blogs/news" -> the handle, or "" when it isn't one. */
export function tidyBlogHandle(typed: string): string {
  const raw = typed.trim().toLowerCase();
  const fromAddress = raw.match(/\/blogs\/([^/?#\s]+)/)?.[1] ?? raw.replace(/^\/+|\/+$/g, "");
  return BLOG_HANDLE.test(fromAddress) ? fromAddress : "";
}

/** The permission a shop must have given: the app's twin of `private.shop_can_write_content`. */
export const canWriteShopContent = (scopes: unknown): boolean =>
  Array.isArray(scopes) && scopes.includes("write_content");

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

function figureHtml(picture: PublicPicture): string {
  const caption = picture.caption.trim()
    ? `<figcaption>${escapeHtml(picture.caption.trim())}</figcaption>`
    : "";
  return `<figure><img src="${escapeHtml(picture.url)}" alt="${escapeHtml(picture.alt)}" loading="lazy">${caption}</figure>`;
}

/** The post's body: the article's sections, headings as h2, pictures where they were placed. */
export function blogBodyHtml(body: RichDoc, pictures: PublicPicture[]): string {
  return placePictures(publicDoc(body), pictures)
    .map(
      (section) =>
        (section.heading === null ? "" : `<h2>${escapeHtml(section.heading)}</h2>`) +
        richToHtml(section.blocks) +
        section.pictures.map(figureHtml).join(""),
    )
    .join("");
}

export type BlogArticle = {
  title: string;
  slug: string;
  summary: string;
  body: RichDoc;
  category: string | null;
  pictures: PublicPicture[];
};

/** What a post is made of, as sent to the shop. */
export type BlogPost = {
  title: string;
  body: string;
  /** The excerpt, as HTML; empty when the article has no summary. */
  summary: string;
  /** The search engines' line. */
  description: string;
  /** Only for a new post: the address it is made at. */
  handle: string;
  /** Only for a new post. */
  author: string;
  /** Only for a new post. */
  tags: string[];
};

export function blogPost(
  article: BlogArticle,
  config: ShopBlogConfig,
  context: { workspaceName: string; categoryLabel: string | null },
): BlogPost {
  const summary = article.summary.trim();
  const tags = [
    ...config.tags,
    ...(config.category_tag && context.categoryLabel ? [context.categoryLabel] : []),
  ];
  return {
    title: article.title.trim(),
    body: blogBodyHtml(article.body, article.pictures),
    summary: summary ? `<p>${escapeHtml(summary)}</p>` : "",
    description: describe(article, 320),
    handle: article.slug,
    author: (config.author.trim() || context.workspaceName.trim()).slice(0, 60),
    tags: [...new Map(tags.map((tag) => [tag.toLowerCase(), tag])).values()].slice(0, 20),
  };
}

/** A post on the shop; `blog` is its blog's handle where known. */
export type ShopPost = { id: string; handle: string; title: string; blog?: string };

const sameTitle = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Which post on the blog is this article's: the one it went to before, else
 * the one at its address, else the ONE with the same title (so posts an
 * earlier app made are updated, not doubled). Two with the same title is a
 * question for a person, never a guess.
 */
export function findPost(
  posts: ShopPost[],
  want: { knownId: string | null; handle: string; title: string },
): { found: ShopPost } | { none: true } | { twoNamed: ShopPost[] } {
  if (want.knownId) {
    const known = posts.find((post) => post.id === want.knownId);
    if (known) return { found: known };
  }
  const atAddress = posts.find((post) => post.handle === want.handle);
  if (atAddress) return { found: atAddress };
  const named = posts.filter((post) => sameTitle(post.title, want.title));
  if (named.length === 1) return { found: named[0] };
  if (named.length > 1) return { twoNamed: named };
  return { none: true };
}

export type BlogPostRow = {
  status: "pending" | "sending" | "done" | "not_allowed" | "failed";
  want: "show" | "hide";
  error: string | null;
  sent_fingerprint: string | null;
  shop_article_id: string | null;
  shop_handle: string | null;
  blog_handle: string | null;
};

export type BlogState =
  | { kind: "not_sent" }
  | { kind: "waiting" }
  | { kind: "on_blog" }
  | { kind: "changed" }
  | { kind: "hidden" }
  | { kind: "to_hide" }
  | { kind: "failed"; error: string; onShop: boolean };

/**
 * Where an article stands with the blog, worked out on read: its row (if it
 * ever went), whether it is published here, and its fingerprint now.
 */
export function blogState(
  row: BlogPostRow | null,
  article: { published: boolean; fingerprint: string },
): BlogState {
  if (!row) return { kind: "not_sent" };
  if (row.status === "pending" || row.status === "sending") return { kind: "waiting" };
  if (row.status !== "done") {
    return {
      kind: "failed",
      error:
        row.status === "not_allowed"
          ? "Your shop hasn't given permission to write blog posts"
          : row.error || "Something went wrong",
      onShop: row.shop_article_id !== null,
    };
  }
  if (row.want === "hide") return article.published ? { kind: "changed" } : { kind: "hidden" };
  if (!article.published) return { kind: "to_hide" };
  return row.sent_fingerprint === article.fingerprint ? { kind: "on_blog" } : { kind: "changed" };
}

/** Whether "Send to your blog" has something to do for this article. */
export const needsSending = (state: BlogState, published: boolean): boolean =>
  state.kind === "changed" ||
  state.kind === "to_hide" ||
  (state.kind === "not_sent" && published) ||
  (state.kind === "failed" && (published || state.onShop));

export const postAddress = (
  shopDomain: string | null,
  blog: string | null,
  handle: string | null,
) => (shopDomain && blog && handle ? `https://${shopDomain}/blogs/${blog}/${handle}` : null);
