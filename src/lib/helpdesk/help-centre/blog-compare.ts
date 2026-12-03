import { richToText, type RichDoc } from "../rich";

/**
 * The help centre beside the shop's blogs, worked out on read from the copy
 * the last "Read your blog" filed (`help_blog_shop_posts`). Pure.
 *
 * Each article is paired with at most one post, strongest first: the post it
 * went to, then one at its address (the chosen blog first, then any other),
 * then the ONE post anywhere with the same title. A post is paired once.
 * Posts nobody pairs are listed as "only on your blog".
 */

export type ShopPostCopyRow = {
  shop_article_id: string;
  blog_handle: string;
  blog_title: string;
  handle: string;
  title: string;
  body_html: string;
  published: boolean;
  shop_updated_at: string | null;
};

export type CompareArticle = {
  id: string;
  title: string;
  slug: string | null;
  body: RichDoc;
  published: boolean;
  pictures: number;
  /** The post it went to, if it ever did. */
  sentPostId: string | null;
};

export type PostFacts = {
  pictures: number;
  tables: number;
  videos: number;
  /** Hosts of pictures not served by the shop itself. */
  picturesElsewhere: string[];
};

export type Sameness = "same" | "close" | "different";

export type ArticleComparison = {
  article: CompareArticle;
  post: ShopPostCopyRow | null;
  pairedBy: "sent" | "address" | "title" | null;
  sameness: Sameness | null;
  /** 0..1: how many of the words the two share. */
  likeness: number | null;
  facts: PostFacts | null;
  /** The blog's post has pictures, tables or videos this article lacks. */
  blogHasMore: boolean;
};

export type BlogComparison = {
  articles: ArticleComparison[];
  onlyOnBlog: (ShopPostCopyRow & { facts: PostFacts })[];
  counts: {
    paired: number;
    same: number;
    close: number;
    different: number;
    notOnBlog: number;
    onlyOnBlog: number;
    blogHasMore: number;
    picturesElsewhere: number;
  };
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
};

/** A post's words, without its markup. */
export function htmlText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === "#") {
        const code =
          name[1] === "x" || name[1] === "X"
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1));
        return Number.isFinite(code) && code > 0 && code < 0x110000
          ? String.fromCodePoint(code)
          : " ";
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

const SHOP_HOSTS = /(^|\.)(shopify\.com|shopifycdn\.com|myshopify\.com)$/i;

export function postFacts(html: string, shopDomains: string[] = []): PostFacts {
  const own = new Set(shopDomains.map((d) => d.toLowerCase()));
  const elsewhere = new Set<string>();
  let pictures = 0;
  for (const match of html.matchAll(/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)) {
    pictures += 1;
    const src = match[1].trim();
    if (src.startsWith("//") || /^https?:/i.test(src)) {
      try {
        const url = new URL(src.startsWith("//") ? `https:${src}` : src);
        const host = url.hostname.toLowerCase();
        // A shop's own domain serves its files under /cdn/shop/.
        const shops = SHOP_HOSTS.test(host) || url.pathname.startsWith("/cdn/shop/");
        if (!shops && !own.has(host) && !own.has(host.replace(/^www\./, ""))) {
          elsewhere.add(host);
        }
      } catch {
        // An address that can't be read is left out of the hosts.
      }
    }
  }
  return {
    pictures,
    tables: (html.match(/<table\b/gi) ?? []).length,
    videos: (html.match(/<(iframe|video)\b/gi) ?? []).length,
    picturesElsewhere: [...elsewhere].sort(),
  };
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Shared words over all words, counting repeats: 1 is the same words, 0 nothing in common. */
export function likeness(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (wa.length === 0 && wb.length === 0) return 1;
  if (wa.length === 0 || wb.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const w of wa) counts.set(w, (counts.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of wb) {
    const left = counts.get(w) ?? 0;
    if (left > 0) {
      shared += 1;
      counts.set(w, left - 1);
    }
  }
  return (2 * shared) / (wa.length + wb.length);
}

export const sameness = (score: number): Sameness =>
  score >= 0.97 ? "same" : score >= 0.85 ? "close" : "different";

const sameTitle = (a: string) => a.replace(/\s+/g, " ").trim().toLowerCase();

export function compareWithBlog(
  articles: CompareArticle[],
  posts: ShopPostCopyRow[],
  options: { mainBlog: string; shopDomains?: string[] },
): BlogComparison {
  const taken = new Set<string>();
  const paired = new Map<string, { post: ShopPostCopyRow; by: ArticleComparison["pairedBy"] }>();
  const byId = new Map(posts.map((p) => [p.shop_article_id, p]));
  const free = (p: ShopPostCopyRow | undefined) =>
    p && !taken.has(p.shop_article_id) ? p : undefined;
  const pair = (
    article: CompareArticle,
    post: ShopPostCopyRow,
    by: "sent" | "address" | "title",
  ) => {
    taken.add(post.shop_article_id);
    paired.set(article.id, { post, by });
  };

  for (const article of articles) {
    const post = article.sentPostId ? free(byId.get(article.sentPostId)) : undefined;
    if (post) pair(article, post, "sent");
  }
  for (const article of articles) {
    if (paired.has(article.id) || !article.slug) continue;
    const atAddress = posts.filter((p) => p.handle === article.slug && free(p));
    const post = atAddress.find((p) => p.blog_handle === options.mainBlog) ?? atAddress[0];
    if (post && (atAddress.length === 1 || post.blog_handle === options.mainBlog)) {
      pair(article, post, "address");
    }
  }
  for (const article of articles) {
    if (paired.has(article.id)) continue;
    const named = posts.filter((p) => free(p) && sameTitle(p.title) === sameTitle(article.title));
    if (named.length === 1) pair(article, named[0], "title");
  }

  const rows: ArticleComparison[] = articles.map((article) => {
    const match = paired.get(article.id);
    if (!match) {
      return {
        article,
        post: null,
        pairedBy: null,
        sameness: null,
        likeness: null,
        facts: null,
        blogHasMore: false,
      };
    }
    const facts = postFacts(match.post.body_html, options.shopDomains);
    const score = likeness(
      `${article.title} ${richToText(article.body)}`,
      `${match.post.title} ${htmlText(match.post.body_html)}`,
    );
    return {
      article,
      post: match.post,
      pairedBy: match.by,
      sameness: sameness(score),
      likeness: score,
      facts,
      blogHasMore: facts.pictures > article.pictures || facts.tables > 0 || facts.videos > 0,
    };
  });
  const onlyOnBlog = posts
    .filter((p) => !taken.has(p.shop_article_id))
    .map((p) => ({ ...p, facts: postFacts(p.body_html, options.shopDomains) }));

  const pairedRows = rows.filter((r) => r.post);
  return {
    articles: rows,
    onlyOnBlog,
    counts: {
      paired: pairedRows.length,
      same: pairedRows.filter((r) => r.sameness === "same").length,
      close: pairedRows.filter((r) => r.sameness === "close").length,
      different: pairedRows.filter((r) => r.sameness === "different").length,
      notOnBlog: rows.length - pairedRows.length,
      onlyOnBlog: onlyOnBlog.length,
      blogHasMore: pairedRows.filter((r) => r.blogHasMore).length,
      picturesElsewhere: [
        ...pairedRows.map((r) => r.facts!),
        ...onlyOnBlog.map((p) => p.facts),
      ].filter((f) => f.picturesElsewhere.length > 0).length,
    },
  };
}
