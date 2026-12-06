import { describe, expect, it } from "vitest";
import {
  compareWithBlog,
  htmlText,
  likeness,
  postFacts,
  sameness,
  type CompareArticle,
  type ShopPostCopyRow,
} from "./blog-compare";
import { textToRich } from "../rich";

const post = (over: Partial<ShopPostCopyRow>): ShopPostCopyRow => ({
  shop_article_id: "gid://shopify/Article/1",
  blog_handle: "help",
  blog_title: "Help",
  handle: "frames",
  title: "Frames",
  body_html: "<p>Pick a frame that fits.</p>",
  published: true,
  shop_updated_at: null,
  ...over,
});
const article = (over: Partial<CompareArticle>): CompareArticle => ({
  id: "a1",
  title: "Frames",
  slug: "frames",
  body: textToRich("Pick a frame that fits."),
  published: false,
  pictures: 0,
  sentPostId: null,
  ...over,
});

describe("a post's words and what it carries", () => {
  it("reads the words without markup, with entities turned back", () => {
    expect(
      htmlText("<h2>Glue &amp; backing</h2><p>Don&#39;t&nbsp;rush</p><script>x()</script>"),
    ).toBe("Glue & backing Don't rush");
  });

  it("counts pictures, tables and videos, and names hosts that aren't the shop's", () => {
    const facts = postFacts(
      '<img src="https://cdn.shopify.com/a.jpg"><img src="https://desk.example.com/kb/img/1"><img src="/x.png"><table></table><iframe src="https://video.example.com"></iframe>',
      ["shop.example.com"],
    );
    expect(facts).toEqual({
      pictures: 3,
      tables: 1,
      videos: 1,
      picturesElsewhere: ["desk.example.com"],
    });
  });

  it("scores shared words, repeats counted", () => {
    expect(likeness("a b c", "a b c")).toBe(1);
    expect(likeness("a b c d", "a b x y")).toBe(0.5);
    expect(likeness("", "a")).toBe(0);
    expect(sameness(0.99)).toBe("same");
    expect(sameness(0.9)).toBe("close");
    expect(sameness(0.5)).toBe("different");
  });
});

describe("the help center beside the shop's blogs", () => {
  it("pairs by the post it went to, then its address on the chosen blog, then one title", () => {
    const posts = [
      post({ shop_article_id: "p1", handle: "old-frames", title: "Frames" }),
      post({ shop_article_id: "p2", handle: "yarn", blog_handle: "tech-support" }),
      post({ shop_article_id: "p3", handle: "yarn", blog_handle: "help", title: "Yarn" }),
      post({ shop_article_id: "p4", handle: "glue-old", title: "Glue" }),
      post({ shop_article_id: "p5", handle: "lonely", title: "Only on the blog" }),
    ];
    const result = compareWithBlog(
      [
        article({ id: "sent", title: "Something", slug: "x", sentPostId: "p1" }),
        article({ id: "yarn", title: "Yarn", slug: "yarn" }),
        article({ id: "glue", title: "  GLUE ", slug: "glue" }),
        article({ id: "none", title: "Nothing like it", slug: "nothing" }),
      ],
      posts,
      { mainBlog: "help" },
    );
    expect(result.articles.map((r) => [r.article.id, r.post?.shop_article_id, r.pairedBy])).toEqual(
      [
        ["sent", "p1", "sent"],
        ["yarn", "p3", "address"],
        ["glue", "p4", "title"],
        ["none", undefined, null],
      ],
    );
    expect(result.onlyOnBlog.map((p) => p.shop_article_id)).toEqual(["p2", "p5"]);
    expect(result.counts).toMatchObject({ paired: 3, notOnBlog: 1, onlyOnBlog: 2 });
  });

  it("never guesses between two posts with the same title, or two addresses on other blogs", () => {
    const result = compareWithBlog(
      [article({ id: "a", title: "Cloth", slug: "cloth" })],
      [
        post({ shop_article_id: "p1", handle: "cloth", blog_handle: "old-1", title: "Cloth" }),
        post({ shop_article_id: "p2", handle: "cloth", blog_handle: "old-2", title: "Cloth" }),
      ],
      { mainBlog: "help" },
    );
    expect(result.articles[0].post).toBeNull();
    expect(result.counts.onlyOnBlog).toBe(2);
  });

  it("says how alike the words are, and when the blog's post carries more", () => {
    const result = compareWithBlog(
      [
        article({ id: "same" }),
        article({ id: "richer", title: "Glue", slug: "glue", body: textToRich("Use glue.") }),
      ],
      [
        post({}),
        post({
          shop_article_id: "p2",
          handle: "glue",
          title: "Glue",
          body_html: '<p>Use glue.</p><img src="https://cdn.shopify.com/g.jpg"><table></table>',
        }),
      ],
      { mainBlog: "help" },
    );
    expect(result.articles[0]).toMatchObject({ sameness: "same", blogHasMore: false });
    expect(result.articles[1]).toMatchObject({ sameness: "same", blogHasMore: true });
    expect(result.articles[1].facts).toMatchObject({ pictures: 1, tables: 1 });
    expect(result.counts).toMatchObject({ same: 2, blogHasMore: 1 });
  });
});
