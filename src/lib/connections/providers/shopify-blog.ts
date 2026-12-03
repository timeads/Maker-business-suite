import type { Fetch, TokenSet } from "../types";
import { ShopSendError, shopGraphql } from "./shopify-fulfil";
import type { BlogPost, ShopPost } from "../../helpdesk/help-centre/blog";

/**
 * Help articles as posts on the shop's own blog (permission `write_content`).
 * Posts are made, changed and hidden; never deleted, and nothing else on the
 * blog is touched. Each call is tried once; the queue decides what is sent.
 */

const BLOG = `query Blog($q: String!) { blogs(first: 10, query: $q) { nodes { id handle } } }`;
const POSTS = `query Posts($id: ID!, $after: String) {
  blog(id: $id) {
    articles(first: 100, after: $after) {
      nodes { id handle title }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;
const BLOGS = `query Blogs($after: String) {
  blogs(first: 50, after: $after) {
    nodes { id handle title }
    pageInfo { hasNextPage endCursor }
  }
}`;
const POST_COPIES = `query PostCopies($id: ID!, $after: String) {
  blog(id: $id) {
    articles(first: 50, after: $after) {
      nodes { id handle title body summary tags isPublished updatedAt }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

/** A post as read for the comparison, in the shape `file_help_blog_shop_posts` takes. */
export type ShopPostCopy = {
  id: string;
  blog_handle: string;
  blog_title: string;
  handle: string;
  title: string;
  body: string;
  summary: string;
  tags: string[];
  published: boolean;
  updated_at: string | null;
};

const CREATE = `mutation Make($article: ArticleCreateInput!) {
  articleCreate(article: $article) { article { id handle } userErrors { field message } }
}`;
const UPDATE = `mutation Change($id: ID!, $article: ArticleUpdateInput!) {
  articleUpdate(id: $id, article: $article) { article { id handle } userErrors { field message } }
}`;

type Saved = { article: { id: string; handle: string } | null; userErrors: { message: string }[] };

const said = (errors: { message: string }[]) =>
  errors
    .map((e) => e.message)
    .join("; ")
    .slice(0, 300);

/** The search engines' line, the way themes read it. */
const seo = (description: string) => [
  {
    namespace: "global",
    key: "description_tag",
    type: "single_line_text_field",
    value: description.slice(0, 320),
  },
];

/** At most this many posts are read from one blog to find an article's post. */
export const MAX_POSTS_READ = 2000;

export function createShopifyBlogWriter(fetchImpl: Fetch = fetch) {
  const graphql = shopGraphql(fetchImpl);

  return {
    /** The blog's id, from its handle. */
    async blogId(shop: string, token: TokenSet, handle: string): Promise<string> {
      const data = await graphql<{ blogs: { nodes: { id: string; handle: string }[] } }>(
        shop,
        token,
        BLOG,
        { q: `handle:${handle}` },
      );
      const blog = data.blogs.nodes.find((node) => node.handle === handle);
      if (!blog) throw new ShopSendError(`Your shop has no blog at /blogs/${handle}`);
      return blog.id;
    },

    /** Every post on the blog (id, address and title only), up to MAX_POSTS_READ. */
    async posts(shop: string, token: TokenSet, blogId: string): Promise<ShopPost[]> {
      const out: ShopPost[] = [];
      let after: string | null = null;
      while (out.length < MAX_POSTS_READ) {
        const data: {
          blog: {
            articles: {
              nodes: ShopPost[];
              pageInfo: { hasNextPage: boolean; endCursor: string | null };
            };
          } | null;
        } = await graphql(shop, token, POSTS, { id: blogId, after });
        if (!data.blog) throw new ShopSendError("Your shop's blog has gone");
        out.push(...data.blog.articles.nodes);
        if (!data.blog.articles.pageInfo.hasNextPage || !data.blog.articles.pageInfo.endCursor) {
          break;
        }
        after = data.blog.articles.pageInfo.endCursor;
      }
      return out;
    },

    /** A new post at the article's address, with its author and tags. */
    async create(
      shop: string,
      token: TokenSet,
      blogId: string,
      post: BlogPost,
    ): Promise<{ id: string; handle: string }> {
      const data = await graphql<{ articleCreate: Saved }>(shop, token, CREATE, {
        article: {
          blogId,
          title: post.title,
          body: post.body,
          summary: post.summary || null,
          handle: post.handle,
          author: { name: post.author },
          tags: post.tags,
          isPublished: true,
          metafields: seo(post.description),
        },
      });
      const saved = data.articleCreate;
      if (saved.userErrors.length > 0) throw new ShopSendError(said(saved.userErrors));
      if (!saved.article) throw new ShopSendError("The shop didn't make the post");
      return saved.article;
    },

    /**
     * The post's words brought in step with the article and shown. Its
     * address, author and tags stay as the blog has them.
     */
    async update(
      shop: string,
      token: TokenSet,
      postId: string,
      post: BlogPost,
    ): Promise<{ id: string; handle: string }> {
      const data = await graphql<{ articleUpdate: Saved }>(shop, token, UPDATE, {
        id: postId,
        article: {
          title: post.title,
          body: post.body,
          summary: post.summary || null,
          isPublished: true,
          metafields: seo(post.description),
        },
      });
      const saved = data.articleUpdate;
      if (saved.userErrors.length > 0) throw new ShopSendError(said(saved.userErrors));
      if (!saved.article) throw new ShopSendError("The shop no longer has this post");
      return saved.article;
    },

    /**
     * Every post on every blog, with its words, read only (`read_content`).
     * Handed over a page at a time; stops at MAX_POSTS_READ posts in all.
     * Returns how many blogs and posts were read.
     */
    async readAll(
      shop: string,
      token: TokenSet,
      onPage: (posts: ShopPostCopy[]) => Promise<void>,
    ): Promise<{ blogs: number; posts: number; complete: boolean }> {
      const blogs: { id: string; handle: string; title: string }[] = [];
      let after: string | null = null;
      for (let page = 0; page < 10; page++) {
        const data: {
          blogs: {
            nodes: { id: string; handle: string; title: string }[];
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
          };
        } = await graphql(shop, token, BLOGS, { after });
        blogs.push(...data.blogs.nodes);
        if (!data.blogs.pageInfo.hasNextPage || !data.blogs.pageInfo.endCursor) break;
        after = data.blogs.pageInfo.endCursor;
      }
      let posts = 0;
      for (const blog of blogs) {
        let cursor: string | null = null;
        for (;;) {
          if (posts >= MAX_POSTS_READ) return { blogs: blogs.length, posts, complete: false };
          const data: {
            blog: {
              articles: {
                nodes: {
                  id: string;
                  handle: string;
                  title: string;
                  body: string | null;
                  summary: string | null;
                  tags: string[];
                  isPublished: boolean;
                  updatedAt: string | null;
                }[];
                pageInfo: { hasNextPage: boolean; endCursor: string | null };
              };
            } | null;
          } = await graphql(shop, token, POST_COPIES, { id: blog.id, after: cursor });
          if (!data.blog) break;
          const page = data.blog.articles.nodes.map((node) => ({
            id: node.id,
            blog_handle: blog.handle,
            blog_title: blog.title,
            handle: node.handle,
            title: node.title,
            body: node.body ?? "",
            summary: node.summary ?? "",
            tags: node.tags ?? [],
            published: node.isPublished,
            updated_at: node.updatedAt,
          }));
          if (page.length > 0) await onPage(page);
          posts += page.length;
          if (!data.blog.articles.pageInfo.hasNextPage || !data.blog.articles.pageInfo.endCursor) {
            break;
          }
          cursor = data.blog.articles.pageInfo.endCursor;
        }
      }
      return { blogs: blogs.length, posts, complete: true };
    },

    /** Hidden from the blog, kept in the shop. */
    async hide(shop: string, token: TokenSet, postId: string): Promise<void> {
      const data = await graphql<{ articleUpdate: Saved }>(shop, token, UPDATE, {
        id: postId,
        article: { isPublished: false },
      });
      const saved = data.articleUpdate;
      if (saved.userErrors.length > 0) throw new ShopSendError(said(saved.userErrors));
    },
  };
}

export type ShopifyBlogWriter = ReturnType<typeof createShopifyBlogWriter>;
