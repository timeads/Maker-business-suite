import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHOP_BLOG,
  blogBodyHtml,
  blogPost,
  blogState,
  canWriteShopContent,
  findPost,
  needsSending,
  parseShopBlog,
  postAddress,
  tidyBlogHandle,
  type BlogPostRow,
} from "./blog";
import { blogFingerprint } from "./blog-fingerprint";
import type { RichDoc } from "../rich";

const doc: RichDoc = [
  { t: "p", runs: [{ text: "Before any heading <b>raw</b> & more" }] },
  { t: "p", runs: [{ text: "What to do", b: true }] },
  {
    t: "ul",
    items: [
      [{ text: "Safe link", href: "https://example.com/a?b=1&c=2" }],
      [{ text: "Plain link", href: "http://example.com" }],
    ],
  },
  { t: "p", runs: [{ text: "Write to us", href: "mailto:hi@example.com" }] },
];

const picture = {
  url: "https://files.example.com/p.jpg",
  alt: 'A "frame"',
  caption: "Front <side>",
  section: "What to do",
};

describe("a help article as a blog post", () => {
  it("draws headings as h2, escapes every word and keeps only https links", () => {
    const html = blogBodyHtml(doc, [picture]);
    expect(html).toContain("<p>Before any heading &lt;b&gt;raw&lt;/b&gt; &amp; more</p>");
    expect(html).toContain("<h2>What to do</h2>");
    expect(html).toContain('<a href="https://example.com/a?b=1&amp;c=2">Safe link</a>');
    expect(html).not.toContain("http://example.com");
    expect(html).not.toContain("mailto:");
    expect(html).toContain("<li>Plain link</li>");
    expect(html).toContain("<p>Write to us</p>");
  });

  it("puts a picture under its heading, with its words escaped", () => {
    const html = blogBodyHtml(doc, [picture]);
    const figure =
      '<figure><img src="https://files.example.com/p.jpg" alt="A &quot;frame&quot;" loading="lazy"><figcaption>Front &lt;side&gt;</figcaption></figure>';
    expect(html).toContain(figure);
    expect(html.indexOf(figure)).toBeGreaterThan(html.indexOf("<h2>What to do</h2>"));
  });

  it("makes the post from the article and the setting", () => {
    const post = blogPost(
      {
        title: "  Frames ",
        slug: "frames",
        summary: "How to <pick> one",
        body: doc,
        category: "gear",
        pictures: [],
      },
      { ...DEFAULT_SHOP_BLOG, blog: "help", tags: ["Help", "help", "Guides"] },
      { workspaceName: "Studio", categoryLabel: "Gear" },
    );
    expect(post.title).toBe("Frames");
    expect(post.handle).toBe("frames");
    expect(post.summary).toBe("<p>How to &lt;pick&gt; one</p>");
    expect(post.author).toBe("Studio");
    // Tags once each, whatever their case, then the category's label.
    expect(post.tags).toEqual(["help", "Guides", "Gear"]);
    expect(post.description).toBe("How to <pick> one");
  });

  it("leaves the category tag off when asked, and uses the author typed", () => {
    const post = blogPost(
      { title: "T", slug: "t", summary: "", body: doc, category: "gear", pictures: [] },
      { ...DEFAULT_SHOP_BLOG, author: "The team", category_tag: false },
      { workspaceName: "Studio", categoryLabel: "Gear" },
    );
    expect(post.tags).toEqual([]);
    expect(post.author).toBe("The team");
    expect(post.summary).toBe("");
  });

  it("gives the same fingerprint for the same post, and a new one when the words change", () => {
    const article = { title: "T", slug: "t", summary: "", body: doc, category: null, pictures: [] };
    const a = blogFingerprint(
      blogPost(article, DEFAULT_SHOP_BLOG, { workspaceName: "S", categoryLabel: null }),
    );
    const b = blogFingerprint(
      blogPost(article, DEFAULT_SHOP_BLOG, { workspaceName: "Other", categoryLabel: null }),
    );
    const c = blogFingerprint(
      blogPost({ ...article, title: "T2" }, DEFAULT_SHOP_BLOG, {
        workspaceName: "S",
        categoryLabel: null,
      }),
    );
    // The author isn't kept in step, so it doesn't count.
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the blog setting", () => {
  it("is off until a blog is chosen, and reads a pasted address", () => {
    expect(parseShopBlog(null).blog).toBe("");
    expect(parseShopBlog({ version: 1, blog: "Not a handle!" }).blog).toBe("");
    expect(tidyBlogHandle("https://shop.example.com/blogs/knowledge-base/some-post")).toBe(
      "knowledge-base",
    );
    expect(tidyBlogHandle("/blogs/news/")).toBe("news");
    expect(tidyBlogHandle("  News ")).toBe("news");
    expect(tidyBlogHandle("two words")).toBe("");
  });

  it("needs the shop's own write_content permission", () => {
    expect(canWriteShopContent(["read_content"])).toBe(false);
    expect(canWriteShopContent(["write_content"])).toBe(true);
    expect(canWriteShopContent(null)).toBe(false);
  });
});

describe("finding an article's post on the blog", () => {
  const posts = [
    { id: "p1", handle: "frames-old", title: "Frames" },
    { id: "p2", handle: "yarn", title: "Yarn guide" },
    { id: "p3", handle: "dup-1", title: "Cloth" },
    { id: "p4", handle: "dup-2", title: "  cloth " },
  ];

  it("prefers the post it went to before, then the same address, then one with the same title", () => {
    expect(findPost(posts, { knownId: "p2", handle: "frames-old", title: "Frames" })).toEqual({
      found: posts[1],
    });
    expect(findPost(posts, { knownId: "gone", handle: "yarn", title: "Other" })).toEqual({
      found: posts[1],
    });
    expect(findPost(posts, { knownId: null, handle: "frames", title: "FRAMES" })).toEqual({
      found: posts[0],
    });
  });

  it("never guesses between two with the same title, and finds none when nothing matches", () => {
    expect(findPost(posts, { knownId: null, handle: "cloth", title: "Cloth" })).toEqual({
      twoNamed: [posts[2], posts[3]],
    });
    expect(findPost(posts, { knownId: null, handle: "new", title: "New" })).toEqual({ none: true });
  });
});

describe("where an article stands with the blog", () => {
  const row = (over: Partial<BlogPostRow>): BlogPostRow => ({
    status: "done",
    want: "show",
    error: null,
    sent_fingerprint: "f1",
    shop_article_id: "gid://shopify/Article/1",
    shop_handle: "frames",
    blog_handle: "news",
    ...over,
  });

  it("works it out from the row, whether it's published, and its words now", () => {
    expect(blogState(null, { published: true, fingerprint: "f1" })).toEqual({ kind: "not_sent" });
    expect(blogState(row({}), { published: true, fingerprint: "f1" })).toEqual({ kind: "on_blog" });
    expect(blogState(row({}), { published: true, fingerprint: "f2" })).toEqual({ kind: "changed" });
    expect(blogState(row({}), { published: false, fingerprint: "f1" })).toEqual({
      kind: "to_hide",
    });
    expect(blogState(row({ want: "hide" }), { published: false, fingerprint: "" })).toEqual({
      kind: "hidden",
    });
    expect(blogState(row({ want: "hide" }), { published: true, fingerprint: "f1" })).toEqual({
      kind: "changed",
    });
    expect(blogState(row({ status: "pending" }), { published: true, fingerprint: "f1" })).toEqual({
      kind: "waiting",
    });
    expect(
      blogState(row({ status: "not_allowed" }), { published: true, fingerprint: "f1" }),
    ).toMatchObject({
      kind: "failed",
      error: "Your shop hasn't given permission to write blog posts",
    });
  });

  it("sends what is new, changed, unpublished but still showing, or didn't go", () => {
    const due = (r: BlogPostRow | null, published: boolean, fingerprint = "f1") =>
      needsSending(blogState(r, { published, fingerprint }), published);
    expect(due(null, true)).toBe(true);
    expect(due(null, false)).toBe(false);
    expect(due(row({}), true)).toBe(false);
    expect(due(row({}), true, "f2")).toBe(true);
    expect(due(row({}), false)).toBe(true);
    expect(due(row({ want: "hide" }), false)).toBe(false);
    expect(due(row({ status: "failed", error: "x" }), true)).toBe(true);
    expect(due(row({ status: "failed", error: "x" }), false)).toBe(true);
    expect(due(row({ status: "failed", error: "x", shop_article_id: null }), false)).toBe(false);
    expect(due(row({ status: "sending" }), true)).toBe(false);
  });

  it("gives the post's address on the shop only when it has one", () => {
    expect(postAddress("s.myshopify.com", "news", "frames")).toBe(
      "https://s.myshopify.com/blogs/news/frames",
    );
    expect(postAddress("s.myshopify.com", null, "frames")).toBeNull();
  });
});
