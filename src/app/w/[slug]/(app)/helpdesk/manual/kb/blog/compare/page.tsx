import type { Metadata } from "next";
import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { helpdeskAccess } from "@/app/w/[slug]/helpdesk/gate";
import { loadBlogComparison } from "@/lib/helpdesk/help-centre/blog-compare-data";
import type { ArticleComparison, PostFacts } from "@/lib/helpdesk/help-centre/blog-compare";
import { loadManualConfig } from "@/lib/helpdesk/manual/data";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { ReadBlogButton } from "../../../blog-forms";
import { ManualTabs } from "../../../tabs";

export const metadata: Metadata = { title: "Your blog beside your help centre" };

/**
 * Every help article beside the post on the shop's blogs it matches (the one
 * it went to, its address, or its one title), how alike their words are, and
 * what the post carries that the article doesn't. Reading the blog is a
 * manager's press; nothing here changes the shop.
 */

const SAMENESS: Record<NonNullable<ArticleComparison["sameness"]>, [BadgeTone, string]> = {
  same: ["good", "Same words"],
  close: ["waiting", "A few changes"],
  different: ["bad", "Different words"],
};

const PAIRED_BY = { sent: "sent from here", address: "same address", title: "same title" };

function carries(facts: PostFacts): string | null {
  const bits = [
    facts.pictures ? `${facts.pictures} ${facts.pictures === 1 ? "picture" : "pictures"}` : "",
    facts.tables ? `${facts.tables} ${facts.tables === 1 ? "table" : "tables"}` : "",
    facts.videos ? `${facts.videos} ${facts.videos === 1 ? "video" : "videos"}` : "",
  ].filter(Boolean);
  return bits.length ? bits.join(", ") : null;
}

export default async function BlogComparePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await helpdeskAccess(slug, `/w/${slug}/helpdesk/manual/kb/blog/compare`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const [config, page] = await Promise.all([
    loadManualConfig(supabase, tenant.id),
    loadBlogComparison(supabase, tenant.id),
  ]);
  const manager = canManage(role) && entitlements.canWrite;
  const base = `/w/${tenant.slug}/helpdesk/manual/kb`;
  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: tenant.timezone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  const postUrl = (blog: string, handle: string) =>
    page.shopDomain ? `https://${page.shopDomain}/blogs/${blog}/${handle}` : null;
  const { counts } = page.comparison;
  const reading = page.lastRead?.status === "pending" || page.lastRead?.status === "reading";

  return (
    <>
      <PageHeader
        title="Your blog beside your help centre"
        description="What's on your shop's blogs now, matched to your help articles. Reading your blog changes nothing on your shop."
      />
      <ManualTabs slug={tenant.slug} topicsLabel={config.topics_label} />

      <Card>
        <CardHeader>
          <CardTitle>
            {page.copiedAt ? `Read ${when(page.copiedAt)}` : "Your blog hasn't been read yet"}
          </CardTitle>
          <CardDescription>
            {reading
              ? "Reading your blog now. Refresh in a minute or two."
              : page.lastRead?.status === "failed"
                ? `The last read didn't finish: ${page.lastRead.error ?? "something went wrong"}.`
                : page.blogs.length > 0
                  ? page.blogs.map((b) => `${b.title} (${b.posts})`).join(" · ")
                  : !page.canRead
                    ? "Your shop hasn't given permission to read blog posts yet."
                    : "Read your blog to see what's there and how it matches."}
          </CardDescription>
        </CardHeader>
        {manager && page.canRead && !reading && (
          <CardContent>
            <ReadBlogButton
              slug={tenant.slug}
              label={page.copiedAt ? "Read your blog again" : "Read your blog"}
            />
          </CardContent>
        )}
      </Card>

      {page.copiedAt && (
        <section aria-labelledby="summary" className="flex flex-col gap-3">
          <h2 id="summary" className="text-lg font-semibold">
            How they match
          </h2>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Same words", counts.same],
              ["A few changes", counts.close],
              ["Different words", counts.different],
              ["Not on your blog", counts.notOnBlog],
              ["Only on your blog", counts.onlyOnBlog],
              ["Blog has pictures or tables we don't", counts.blogHasMore],
              ["Pictures served from elsewhere", counts.picturesElsewhere],
            ].map(([label, value]) => (
              <div key={label} className="bg-card border-border rounded-lg border px-4 py-3">
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {counts.blogHasMore > 0 && (
            <p className="bg-ochre-soft text-ochre-text rounded-lg px-4 py-3 text-sm">
              Sending an article replaces its post’s words with the article’s. Where the blog’s post
              has pictures or tables the article doesn’t, sending would take them off your blog, so
              look at those first.
            </p>
          )}
        </section>
      )}

      {page.copiedAt && (
        <section aria-labelledby="articles" className="flex flex-col gap-3">
          <h2 id="articles" className="text-lg font-semibold">
            Your help articles
          </h2>
          <ul className="bg-card border-border divide-border divide-y rounded-lg border">
            {page.comparison.articles.map((row) => {
              const url = row.post ? postUrl(row.post.blog_handle, row.post.handle) : null;
              const extra = row.facts ? carries(row.facts) : null;
              return (
                <li key={row.article.id} className="flex flex-col gap-1.5 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`${base}/${row.article.id}`}
                      className="font-semibold hover:underline"
                    >
                      {row.article.title}
                    </Link>
                    {row.sameness ? (
                      <Badge tone={SAMENESS[row.sameness][0]}>
                        {SAMENESS[row.sameness][1]}
                        {row.likeness !== null && row.sameness !== "same"
                          ? ` · ${Math.round(row.likeness * 100)}% alike`
                          : ""}
                      </Badge>
                    ) : (
                      <Badge tone="closed">Not on your blog</Badge>
                    )}
                    {row.blogHasMore && <Badge tone="waiting">Blog has more</Badge>}
                  </div>
                  {row.post && (
                    <p className="text-muted-foreground text-xs">
                      On /blogs/{row.post.blog_handle}
                      {row.post.title !== row.article.title ? ` as “${row.post.title}”` : ""} (
                      {PAIRED_BY[row.pairedBy!]})
                      {!row.post.published ? " · hidden on the shop" : ""}
                      {extra ? ` · the post has ${extra}` : ""}
                      {row.article.pictures
                        ? ` · the article has ${row.article.pictures} ${row.article.pictures === 1 ? "picture" : "pictures"}`
                        : ""}
                      {url && (
                        <>
                          {" · "}
                          <a href={url} target="_blank" rel="noreferrer" className="underline">
                            See the post
                          </a>
                        </>
                      )}
                    </p>
                  )}
                  {row.facts && row.facts.picturesElsewhere.length > 0 && (
                    <p className="text-brick text-xs">
                      Its pictures come from {row.facts.picturesElsewhere.join(", ")}, not your
                      shop. They stop showing if that site goes away.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {page.copiedAt && page.comparison.onlyOnBlog.length > 0 && (
        <section aria-labelledby="only" className="flex flex-col gap-3">
          <h2 id="only" className="text-lg font-semibold">
            Only on your blog
          </h2>
          <p className="text-muted-foreground text-sm">
            Posts no help article matches. Nothing here touches them.
          </p>
          <ul className="bg-card border-border divide-border divide-y rounded-lg border">
            {page.comparison.onlyOnBlog.map((post) => {
              const url = postUrl(post.blog_handle, post.handle);
              const extra = carries(post.facts);
              return (
                <li key={post.shop_article_id} className="flex flex-col gap-1 px-4 py-3">
                  <p className="font-semibold">{post.title || post.handle}</p>
                  <p className="text-muted-foreground text-xs">
                    /blogs/{post.blog_handle}
                    {!post.published ? " · hidden on the shop" : ""}
                    {extra ? ` · ${extra}` : ""}
                    {url && (
                      <>
                        {" · "}
                        <a href={url} target="_blank" rel="noreferrer" className="underline">
                          See the post
                        </a>
                      </>
                    )}
                  </p>
                  {post.facts.picturesElsewhere.length > 0 && (
                    <p className="text-brick text-xs">
                      Its pictures come from {post.facts.picturesElsewhere.join(", ")}, not your
                      shop.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
