import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { helpdeskAccess } from "@/app/w/[slug]/helpdesk/gate";
import { loadBlogOverview } from "@/lib/helpdesk/help-centre/blog-data";
import { loadManualConfig } from "@/lib/helpdesk/manual/data";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { BlogBadge } from "../../blog-badge";
import { SendToBlogButton } from "../../blog-forms";
import { ManualTabs } from "../../tabs";

export const metadata: Metadata = { title: "Your shop's blog" };

/**
 * Every help article that is published, or ever went to the shop's blog, and
 * where it stands there: up to date, changed since, on its way, didn't go,
 * hidden. Owners and admins send from here, all at once or one by one.
 */
export default async function BlogPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await helpdeskAccess(slug, `/w/${slug}/helpdesk/manual/kb/blog`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const [config, blog] = await Promise.all([
    loadManualConfig(supabase, tenant.id),
    loadBlogOverview(supabase, tenant.id, tenant.name),
  ]);
  const manager = canManage(role) && entitlements.canWrite;
  const ready = blog.permission.state === "allowed" && blog.config.blog !== "";
  const base = `/w/${tenant.slug}/helpdesk/manual/kb`;

  return (
    <>
      <PageHeader
        title="Your shop's blog"
        description="Published help articles as posts on your shop's own blog. Your words here are the ones that count: sending replaces a post's title and words with the article's."
      />
      <ManualTabs slug={tenant.slug} topicsLabel={config.topics_label} />
      <p className="text-sm">
        <Link href={`${base}/blog/compare`} className="text-ochre-text underline">
          See your blog beside your help centre
        </Link>{" "}
        <span className="text-muted-foreground">
          — what’s on every blog of your shop now, and how it matches each article.
        </span>
      </p>

      <Card>
        <CardHeader>
          <CardTitle>
            {blog.config.blog ? `/blogs/${blog.config.blog}` : "No blog chosen yet"}
          </CardTitle>
          <CardDescription>
            {!ready ? (
              <>
                {blog.permission.state !== "allowed"
                  ? "Your shop hasn't given permission to write blog posts yet. "
                  : "Choose which blog the articles go to. "}
                <Link
                  href={`/w/${tenant.slug}/settings/helpdesk/help-centre#blog`}
                  className="underline"
                >
                  Settings → Help desk → Help centre
                </Link>
              </>
            ) : blog.counts.due > 0 ? (
              `${blog.counts.due} ${blog.counts.due === 1 ? "article needs" : "articles need"} sending.`
            ) : blog.items.length === 0 ? (
              "Nothing to send yet: only published help articles go to your blog. To see what's on your blog now, open “See your blog beside your help centre” above."
            ) : (
              "Everything on your blog matches your help centre."
            )}
          </CardDescription>
        </CardHeader>
        {manager && ready && blog.counts.due > 0 && (
          <CardContent>
            <SendToBlogButton
              slug={tenant.slug}
              which="due"
              label={`Send ${blog.counts.due} to your blog`}
            />
          </CardContent>
        )}
      </Card>

      {blog.items.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No help articles are published yet. Publish one from the{" "}
          <Link href={base} className="underline">
            knowledge base
          </Link>{" "}
          and it can go to your blog.
        </p>
      ) : (
        <ul className="bg-card border-border divide-border divide-y rounded-lg border">
          {blog.items.map((item, index) => (
            <li
              key={item.articleId ?? `gone-${index}`}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {item.articleId ? (
                  <Link
                    href={`${base}/${item.articleId}`}
                    className="font-semibold hover:underline"
                  >
                    {item.title}
                  </Link>
                ) : (
                  <p className="font-semibold">
                    {item.title}{" "}
                    <span className="text-muted-foreground font-normal">(deleted)</span>
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.state.kind === "not_sent" ? (
                    <span className="text-muted-foreground text-xs">Not on your blog yet</span>
                  ) : (
                    <BlogBadge state={item.state} />
                  )}
                  {item.address && (
                    <a
                      href={item.address}
                      target="_blank"
                      rel="noreferrer"
                      className="text-ochre-text text-xs break-all underline"
                    >
                      See it on your shop
                    </a>
                  )}
                </div>
                {item.state.kind === "failed" && (
                  <p className="text-brick font-read text-xs">{item.state.error}</p>
                )}
              </div>
              {manager && ready && item.articleId && item.due && (
                <SendToBlogButton
                  slug={tenant.slug}
                  which={item.articleId}
                  label={item.published ? "Send this one" : "Hide it on your blog"}
                  variant="outline"
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
