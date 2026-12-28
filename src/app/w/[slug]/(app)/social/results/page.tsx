import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { TIKTOK_STATS_SCOPE, tiktokStatsOffered } from "@/lib/tiktok/client";
import { featuresOf } from "@/lib/connections/meta-access";
import type { TenantSelect } from "@/lib/social/business-facts";
import {
  AGAIN_AFTER_DAYS,
  KIND_WORDS,
  againCandidates,
  PLACE_WORDS,
  againstUsual,
  groupResults,
  interactions,
  loadPostResults,
  median,
  openingLine,
  timesWords,
  usualByPlace,
  weekdayOf,
  type GroupSummary,
  type PostResult,
} from "@/lib/social/results";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { AllowMetaAccess } from "../../settings/helpdesk/channels/form";
import { PostAgainForm } from "../format-forms";
import { socialAccess } from "../gate";

export const metadata: Metadata = { title: "Results" };

const RANGES = { "30": 30, "90": 90, "365": 365 } as const;
type RangeKey = keyof typeof RANGES;

const num = (n: number | null) => (n === null ? "–" : n.toLocaleString("en-US"));

/**
 * Social → Results: how published Facebook, Instagram and TikTok posts
 * did, read from each by the worker. Each post is set against the business's own
 * usual on that place, and the posts are grouped by kind, topic and weekday
 * to show what is working. Nothing here is a model's guess.
 */
export default async function ResultsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ days?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const access = await socialAccess(slug, `/w/${slug}/social/results`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const range: RangeKey = query.days && query.days in RANGES ? (query.days as RangeKey) : "90";
  const now = new Date();
  const since = new Date(now.getTime() - RANGES[range] * 86_400_000);
  const select = ((table: string, columns: string) =>
    supabase.from(table).select(columns).eq("tenant_id", tenant.id)) as unknown as TenantSelect;

  const yearAgo = new Date(now.getTime() - 365 * 86_400_000);
  const [results, { data: connections }, yearResults, { data: againRows }] = await Promise.all([
    loadPostResults(select, since),
    supabase
      .from("connections")
      .select("provider, scopes")
      .eq("tenant_id", tenant.id)
      .in("provider", ["meta", "tiktok"]),
    // Posts worth posting again look back a year, whatever range is shown.
    range === "365" ? Promise.resolve(null) : loadPostResults(select, yearAgo).catch(() => []),
    supabase
      .from("social_posts")
      .select("id, again_of")
      .eq("tenant_id", tenant.id)
      .not("again_of", "is", null)
      .in("status", ["draft", "scheduled"])
      .limit(200),
  ]);
  const again = againCandidates(
    (yearResults ?? results).filter((r) => interactions(r) !== null),
    now,
  );
  const againDrafts = new Map(
    ((againRows ?? []) as { id: string; again_of: string }[]).map((row) => [row.again_of, row.id]),
  );
  const scopesOf = (provider: string): string[] | null => {
    const found = connections?.find((c) => c.provider === provider)?.scopes as unknown;
    return Array.isArray(found) ? found.map(String) : null;
  };
  const scopes = scopesOf("meta");
  const tiktok = scopesOf("tiktok");
  const hasInsights = scopes !== null && featuresOf(scopes).includes("insights");
  const base = `/w/${tenant.slug}/social`;

  const read = results.filter((r) => interactions(r) !== null || r.reach !== null);
  const usual = usualByPlace(read);
  const posts = new Set(read.map((r) => r.postId)).size;
  const reachValues = read.flatMap((r) => (r.reach === null ? [] : [r.reach]));
  const totalInteractions = read.reduce((sum, r) => sum + (interactions(r) ?? 0), 0);
  const usualPerPost = median(
    read.flatMap((r) => (interactions(r) === null ? [] : [interactions(r)!])),
  );
  const sorted = [...results].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  const byKind = groupResults(read, (r) => KIND_WORDS[r.kind]);
  const byTopic = groupResults(read, (r) => r.topic);
  const byDay = groupResults(read, (r) => weekdayOf(r.publishedAt, tenant.timezone));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Results"
        description="How your Facebook, Instagram and TikTok posts are doing, checked often in the first days and then less as they age. Each post is set against your own usual on that place."
      />

      <nav aria-label="How far back" className="flex flex-wrap gap-2 text-sm">
        {(Object.keys(RANGES) as RangeKey[]).map((key) => (
          <Link
            key={key}
            href={`${base}/results?days=${key}`}
            aria-current={key === range ? "page" : undefined}
            className={
              key === range
                ? "bg-teal rounded-full px-3 py-1 text-white"
                : "border-border text-link rounded-full border px-3 py-1"
            }
          >
            {key === "365" ? "Last year" : `Last ${key} days`}
          </Link>
        ))}
      </nav>

      {scopes !== null && !hasInsights && (
        <Card>
          <CardHeader>
            <CardTitle as="h3">See reach, views, saves and shares too</CardTitle>
            <CardDescription>
              Likes and comments come with posting. For how many people saw each post, and how many
              saved or shared it, Facebook needs to ask you for permission to read your insights.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {canManage(role) ? (
              <AllowMetaAccess
                slug={tenant.slug}
                access="insights"
                returnTo="social_results"
                variant="outline"
                label="Allow post insights on Facebook"
              />
            ) : (
              <p className="text-muted-foreground text-sm">
                An owner or admin can allow it from here.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {tiktok !== null && tiktokStatsOffered() && !tiktok.includes(TIKTOK_STATS_SCOPE) && (
        <Card>
          <CardHeader>
            <CardTitle as="h3">See TikTok&rsquo;s numbers too</CardTitle>
            <CardDescription>
              TikTok needs to ask you once more, so we can read how your public videos do.{" "}
              <Link href={`/w/${tenant.slug}/settings/social/accounts`} className="text-link">
                Connect your TikTok account again
              </Link>{" "}
              and leave everything ticked.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {results.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle as="h3">No results yet</CardTitle>
            <CardDescription>
              {scopes === null
                ? "Connect Facebook & Instagram and publish a post: its numbers show up here within a few hours."
                : "Once a post goes out on Facebook or Instagram, its numbers show up here within a few hours."}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <StatGrid cols={4}>
            <Stat label="Posts with results" value={num(posts)} />
            <Stat
              label="Likes, comments, shares and saves"
              value={num(totalInteractions)}
              note={
                usualPerPost === null
                  ? undefined
                  : `Usually ${num(Math.round(usualPerPost))} a post`
              }
            />
            <Stat
              label="People reached"
              value={reachValues.length ? num(reachValues.reduce((a, b) => a + b, 0)) : "–"}
              note={
                reachValues.length
                  ? `Usually ${num(Math.round(median(reachValues) ?? 0))} a post`
                  : hasInsights
                    ? "Waiting for Meta's first numbers"
                    : "Needs the insights permission"
              }
            />
            <Stat
              label="Best kind of post"
              value={byKind[0]?.label ?? "–"}
              note={byKind[0] ? timesWords(byKind[0].usualTimes) : "Needs two posts of a kind"}
            />
          </StatGrid>

          {again.length > 0 && (
            <Section
              title="Worth posting again"
              description={`Posts from more than ${AGAIN_AFTER_DAYS} days ago that did at least half as well again as your usual. Posting one again makes a draft with the same pictures and fresh words from Claude.`}
            >
              <Card>
                <CardContent className="divide-border flex flex-col divide-y pt-2">
                  {again.map((c) => (
                    <div
                      key={c.postId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <Link href={`${base}/${c.postId}`} className="text-link font-read text-sm">
                          {openingLine(c.caption) || "A post with no words"}
                        </Link>
                        <span className="text-muted-foreground text-xs">
                          {KIND_WORDS[c.kind]} ·{" "}
                          {new Intl.DateTimeFormat("en-US", {
                            timeZone: tenant.timezone,
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          }).format(new Date(c.publishedAt))}{" "}
                          · <Badge tone="good">{timesWords(c.times)}</Badge>
                        </span>
                      </div>
                      {againDrafts.has(c.postId) ? (
                        <Link
                          href={`${base}/${againDrafts.get(c.postId)}`}
                          className="text-link text-sm"
                        >
                          Open the draft
                        </Link>
                      ) : entitlements.canWrite ? (
                        <PostAgainForm slug={tenant.slug} postId={c.postId} size="sm" />
                      ) : null}
                    </div>
                  ))}
                </CardContent>
              </Card>
            </Section>
          )}

          {(byKind.length > 0 || byTopic.length > 0 || byDay.length > 0) && (
            <Section
              title="What's working"
              description="Each group's posts against your usual. A group needs at least two posts with results."
            >
              <div className="grid gap-4 lg:grid-cols-3">
                <GroupCard title="Kind of post" groups={byKind} />
                <GroupCard title="Topic" groups={byTopic} />
                <GroupCard title="Day it went out" groups={byDay} />
              </div>
            </Section>
          )}

          <Section
            title="Every post"
            description="Newest first. A dash is a number we weren't given."
          >
            <Card>
              <CardContent className="pt-4">
                <TableScroll>
                  <Table>
                    <thead>
                      <tr>
                        <Th sticky>Post</Th>
                        <Th>Where</Th>
                        <Th numeric>Reached</Th>
                        <Th numeric>Views</Th>
                        <Th numeric>Likes</Th>
                        <Th numeric>Comments</Th>
                        <Th numeric>Shares</Th>
                        <Th numeric>Saves</Th>
                        <Th numeric>Clicks</Th>
                        <Th>Against usual</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {sorted.map((r) => (
                        <ResultRow
                          key={`${r.postId}:${r.target}`}
                          r={r}
                          href={`${base}/${r.postId}`}
                          times={againstUsual(r, usual)}
                          timeZone={tenant.timezone}
                        />
                      ))}
                    </tbody>
                  </Table>
                </TableScroll>
              </CardContent>
            </Card>
          </Section>
        </>
      )}
    </div>
  );
}

function GroupCard({ title, groups }: { title: string; groups: GroupSummary[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h3">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {groups.length === 0 ? (
          <p className="text-muted-foreground text-sm">Not enough posts yet.</p>
        ) : (
          <Table>
            <tbody>
              {groups.map((g) => (
                <tr key={g.label}>
                  <Td>{g.label}</Td>
                  <Td numeric className="text-muted-foreground">
                    {g.posts} posts
                  </Td>
                  <Td numeric>
                    <TimesBadge times={g.usualTimes} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function TimesBadge({ times }: { times: number | null }) {
  if (times === null) return <span className="text-muted-foreground">–</span>;
  const tone = times >= 1.25 ? "good" : times <= 0.75 ? "waiting" : "closed";
  return <Badge tone={tone}>{timesWords(times)}</Badge>;
}

function ResultRow({
  r,
  href,
  times,
  timeZone,
}: {
  r: PostResult;
  href: string;
  times: number | null;
  timeZone: string;
}) {
  const day = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  }).format(new Date(r.publishedAt));
  return (
    <tr>
      <Td sticky className="max-w-72 min-w-52">
        <Link href={href} className="text-link font-read line-clamp-2">
          {openingLine(r.caption) || KIND_WORDS[r.kind]}
        </Link>
        <span className="text-meta text-muted-foreground block">
          {day} · {KIND_WORDS[r.kind]}
          {r.topic ? ` · ${r.topic}` : ""}
        </span>
        {r.error && (
          <span className="text-meta text-ochre-text block" title={r.error}>
            Last check: {r.error}
          </span>
        )}
      </Td>
      <Td>{PLACE_WORDS[r.place]}</Td>
      <Td numeric>{num(r.reach)}</Td>
      <Td numeric>{num(r.views)}</Td>
      <Td numeric>{num(r.likes)}</Td>
      <Td numeric>{num(r.comments)}</Td>
      <Td numeric>{num(r.shares)}</Td>
      <Td numeric>{num(r.saves)}</Td>
      <Td numeric>{num(r.clicks)}</Td>
      <Td>
        <TimesBadge times={times} />
      </Td>
    </tr>
  );
}
