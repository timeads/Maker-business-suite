import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { daysFromNow, zoneLabel } from "@/lib/bookings/slots";
import { loadBrands } from "@/lib/brand/brands";
import {
  monthTimes,
  planProjects,
  reviewDayFor,
  todayIn,
  upcomingMonth,
  usedPhotos,
  type MonthProject,
  type ProjectPhoto,
} from "@/lib/social/month";
import { describeMonthRun, type MonthRunRow } from "@/lib/social/month-run";
import { PLACE_RULES, type Place } from "@/lib/social/networks";
import { monthReview } from "@/lib/social/plan";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { RunNowForm } from "../month-forms";
import { PlanEditor } from "../plan-editor";
import { socialAccess } from "../gate";
import { composerChoices } from "../shared";

export const metadata: Metadata = { title: "Content plan" };

type PostRow = {
  id: string;
  status: string;
  review: string | null;
  scheduled_for: string | null;
  planned_for: string | null;
  brand_id: string | null;
  topic: string | null;
  asset_id: string | null;
  asset_ids: string[] | null;
};

const postWords = (post: PostRow) =>
  post.status === "published"
    ? "Posted"
    : post.status === "scheduled"
      ? "Scheduled"
      : post.status === "failed"
        ? "Didn't go out"
        : post.review === "waiting"
          ? "Waiting for review"
          : post.review === "sent_back"
            ? "Sent back"
            : "Draft";

export default async function SocialPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ brand?: string }>;
}) {
  const { slug } = await params;
  const { brand: brandParam } = await searchParams;
  const access = await socialAccess(slug, `/w/${slug}/social/plan`);
  if (!access.ok) return access.upsell;
  const { tenant, entitlements, role } = access;
  const base = `/w/${tenant.slug}/social`;
  const supabase = await createClient();
  const [{ plan }, brands] = await Promise.all([
    composerChoices(supabase, tenant.id, []),
    loadBrands(supabase, tenant.id),
  ]);
  const liveBrands = brands.filter((brand) => !brand.archived_at);
  const brand =
    liveBrands.find((b) => b.id === brandParam) ??
    liveBrands.find((b) => b.is_default) ??
    liveBrands[0] ??
    null;
  const manager = canManage(role) && entitlements.canWrite;
  const now = new Date(daysFromNow(0));
  const today = todayIn(now, tenant.timezone);
  const ref = brand ?? { id: "", is_default: true };
  const reviewDay = reviewDayFor(plan, ref);
  const day = reviewDay ?? {
    brand_id: null,
    week: 1,
    weekday: 1,
    lead_days: 10,
    auto: false,
  };
  const window = upcomingMonth(today, day);
  const windowFrom = new Date(`${window.start}T00:00:00Z`);
  windowFrom.setUTCDate(windowFrom.getUTCDate() - 1);
  const windowTo = new Date(`${window.end}T00:00:00Z`);
  windowTo.setUTCDate(windowTo.getUTCDate() + 2);

  const [
    { data: monthRows },
    { data: usedRows },
    { data: projectRows },
    { data: photoRows },
    { data: lately },
    { data: runRows },
  ] = await Promise.all([
    supabase
      .from("social_posts")
      .select(
        "id, status, review, scheduled_for, planned_for, brand_id, topic, asset_id, asset_ids",
      )
      .eq("tenant_id", tenant.id)
      .or(
        `and(scheduled_for.gte.${windowFrom.toISOString()},scheduled_for.lt.${windowTo.toISOString()}),and(planned_for.gte.${windowFrom.toISOString()},planned_for.lt.${windowTo.toISOString()})`,
      )
      .limit(500),
    supabase
      .from("social_posts")
      .select("asset_id, asset_ids")
      .eq("tenant_id", tenant.id)
      .order("created_at", { ascending: false })
      .limit(5000),
    supabase
      .from("social_projects")
      .select("id, name, note, topic")
      .eq("tenant_id", tenant.id)
      .is("archived_at", null)
      .limit(500),
    supabase
      .from("social_assets")
      .select("id, project_id, created_at, taken_at, role, mime_type, tags, hidden")
      .eq("tenant_id", tenant.id)
      .not("project_id", "is", null)
      .like("mime_type", "image/%")
      .eq("hidden", false)
      .order("created_at", { ascending: false })
      .limit(3000),
    supabase
      .from("social_posts")
      .select("status, topic, channels")
      .eq("tenant_id", tenant.id)
      .gte("scheduled_for", daysFromNow(-30))
      .lt("scheduled_for", daysFromNow(0))
      .limit(1000),
    supabase
      .from("social_month_runs")
      .select(
        "id, brand_id, window_start, window_end, status, source, created_at, finished_at, counts, error",
      )
      .eq("tenant_id", tenant.id)
      .order("created_at", { ascending: false })
      .limit(12),
  ]);

  // The month, day by day: every posting time of this brand and what sits on it.
  const forBrand = (id: string | null) => id === ref.id || (id === null && ref.is_default);
  const posts = ((monthRows ?? []) as PostRow[]).filter(
    (post) => post.status !== "failed" && forBrand(post.brand_id),
  );
  const times = monthTimes(plan, window, ref, tenant.timezone);
  const localDayOf = (at: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date(at));
  const claimed = new Set<string>();
  const rows = times.map((time) => {
    const at = new Date(time.at).getTime();
    const exact = posts.find(
      (post) =>
        !claimed.has(post.id) &&
        new Date(post.scheduled_for ?? post.planned_for ?? 0).getTime() === at,
    );
    const sameDay =
      exact ??
      posts.find(
        (post) =>
          !claimed.has(post.id) &&
          localDayOf(post.scheduled_for ?? post.planned_for ?? "") === time.day,
      );
    if (sameDay) claimed.add(sameDay.id);
    return { time, post: sameDay ?? null };
  });
  const topicName = (id: string | null) => plan.topics.find((topic) => topic.id === id)?.name;
  const label = (time: (typeof times)[number]) =>
    time.fill === "claude"
      ? "Claude topics, in turn"
      : time.fill === "projects"
        ? "Any project photos"
        : (topicName(time.topic) ?? "Anything");

  // Project times still open that no project has enough new photos for.
  const photos: ProjectPhoto[] = (
    (photoRows ?? []) as {
      id: string;
      project_id: string | null;
      created_at: string;
      taken_at: string | null;
      role: ProjectPhoto["role"];
      mime_type: string;
      tags: string[] | null;
      hidden: boolean;
    }[]
  ).map((photo) => ({
    id: photo.id,
    projectId: photo.project_id,
    createdAt: photo.created_at,
    takenAt: photo.taken_at,
    role: photo.role,
    mimeType: photo.mime_type,
    tags: photo.tags ?? [],
    hidden: photo.hidden,
  }));
  const projects = ((projectRows ?? []) as (MonthProject & { note: string | null })[]).map(
    (project) => ({ ...project, note: project.note ?? "" }),
  );
  const openProjectTimes = rows.filter(
    (row) => !row.post && row.time.kind === "project" && new Date(row.time.at) > now,
  );
  const picks = planProjects(
    plan,
    projects,
    photos,
    usedPhotos((usedRows ?? []) as PostRow[]),
    openProjectTimes.map((row) => row.time),
  );
  const short = new Map<string, number>();
  openProjectTimes.forEach((row, index) => {
    if (picks[index]) return;
    const name =
      row.time.fill === "projects" || !row.time.topic
        ? "Any project"
        : (topicName(row.time.topic) ?? "Any project");
    short.set(name, (short.get(name) ?? 0) + 1);
  });

  const projectCounts: Record<string, number> = {};
  for (const project of projects) {
    if (project.topic) projectCounts[project.topic] = (projectCounts[project.topic] ?? 0) + 1;
  }

  const runs = ((runRows ?? []) as MonthRunRow[]).filter(
    (run) => !brand || run.brand_id === ref.id,
  );
  const lastAuto = runs.find((run) => run.source === "schedule");
  const review = monthReview(plan, (lately ?? []) as never);
  const canDraft = Boolean(process.env.ANTHROPIC_API_KEY && process.env.SUPABASE_SECRET_KEY);
  const monthName = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long" }).format(
    new Date(`${window.start}T00:00:00Z`),
  );
  const dayWords = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(
      new Date(`${value}T00:00:00Z`),
    );
  const stamp = (at: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: tenant.timezone,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(at));
  const withPost = rows.filter((row) => row.post).length;

  return (
    <>
      <PageHeader
        title="Content plan"
        description="What you post about, which days, and when the month is ready for you."
      />

      {liveBrands.length > 1 && (
        <nav aria-label="Brand" className="flex flex-wrap gap-1.5">
          {liveBrands.map((choice) => (
            <Link
              key={choice.id}
              href={`${base}/plan?brand=${choice.id}`}
              aria-current={choice.id === brand?.id ? "page" : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${
                choice.id === brand?.id
                  ? "bg-teal text-on-teal border-transparent"
                  : "border-border hover:bg-hover"
              }`}
            >
              {choice.name}
            </Link>
          ))}
        </nav>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <PlanEditor
          key={brand?.id ?? "main"}
          slug={tenant.slug}
          initial={plan}
          brand={{
            id: ref.id,
            name: brand?.name ?? tenant.name,
            main: ref.is_default,
          }}
          brands={liveBrands.map((choice) => ({
            id: choice.id,
            name: choice.name,
            main: choice.is_default,
          }))}
          projectCounts={projectCounts}
          today={today}
          zone={zoneLabel(tenant.timezone, now)}
          canEdit={manager}
        />

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle as="h3">{monthName}, day by day</CardTitle>
                <CardDescription>
                  {rows.length} posting {rows.length === 1 ? "day" : "days"}, {withPost} with a
                  post.
                </CardDescription>
              </div>
              {manager && canDraft && reviewDay && brand && (
                <RunNowForm
                  slug={tenant.slug}
                  brands={[{ id: brand.id, name: brand.name }]}
                  label="Draft the month now"
                  filled
                />
              )}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-muted-foreground text-meta">
                {reviewDay?.auto
                  ? `The month is drafted by itself ${day.lead_days === 0 ? "on your review day" : `${day.lead_days} ${day.lead_days === 1 ? "day" : "days"} before your review day`}.`
                  : "The month isn't drafted by itself; press “Draft the month now” when you're ready."}
                {lastAuto &&
                  ` Last automatic run: ${stamp(lastAuto.created_at)}.${
                    lastAuto.status === "done" || lastAuto.status === "failed"
                      ? ` ${lastAuto.status === "failed" && lastAuto.error ? lastAuto.error : describeMonthRun(lastAuto.counts)}`
                      : " Still drafting."
                  }`}
                {!reviewDay && " Set your review day to plan this month."}
              </p>
              {short.size > 0 && (
                <p className="bg-ochre-soft text-ochre-text rounded-lg px-3 py-2 text-sm">
                  Not enough new photos for:{" "}
                  {[...short]
                    .map(([name, count]) => `${name} (${count} ${count === 1 ? "day" : "days"})`)
                    .join(", ")}
                  . Add photos to a project with that topic.
                </p>
              )}
              {rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  No posting days yet. Pick the days posts go out on the left.
                </p>
              ) : (
                <ul className="border-border divide-border flex flex-col divide-y rounded-lg border text-sm">
                  {rows.map(({ time, post }) => (
                    <li key={time.at} className="flex items-center gap-3 px-3 py-2">
                      <span className="w-24 shrink-0 font-semibold">
                        {dayWords(time.day, { weekday: "short", month: "short", day: "numeric" })}
                      </span>
                      <span className="text-muted-foreground text-meta min-w-0 flex-1 truncate">
                        {label(time)}
                        {time.fill === "claude" && time.topic && ` · ${topicName(time.topic)}`}
                      </span>
                      {post ? (
                        <Link href={`${base}/${post.id}`} className="text-link font-medium">
                          {postWords(post)}
                        </Link>
                      ) : new Date(time.at) <= now ? (
                        <span className="text-muted-foreground">Passed</span>
                      ) : (
                        <span>Open</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {runs.length > 0 && (
            <Card>
              <CardContent className="pt-4 sm:pt-5">
                <details>
                  <summary className="cursor-pointer text-sm font-semibold">
                    Earlier monthly runs{" "}
                    <span className="text-muted-foreground font-normal">
                      {runs.length}
                      {runs.some((run) => run.status === "running" || run.status === "queued") &&
                        ", one drafting now"}
                    </span>
                  </summary>
                  <ul className="divide-border mt-3 flex flex-col divide-y text-sm">
                    {runs.map((run) => (
                      <li key={run.id} className="flex flex-col gap-1 py-2">
                        <span className="flex flex-wrap items-center gap-2">
                          <Badge
                            tone={
                              run.status === "done"
                                ? "good"
                                : run.status === "failed"
                                  ? "bad"
                                  : "waiting"
                            }
                          >
                            {run.status === "done"
                              ? "Drafted"
                              : run.status === "failed"
                                ? "Didn't finish"
                                : run.status === "running"
                                  ? "Drafting"
                                  : "Waiting to start"}
                          </Badge>
                          {dayWords(run.window_start, { month: "long", day: "numeric" })} to{" "}
                          {dayWords(run.window_end, { month: "long", day: "numeric" })}
                          <span className="text-muted-foreground text-meta">
                            {run.source === "manual" ? "asked for" : "by itself"} ·{" "}
                            {stamp(run.created_at)}
                          </span>
                        </span>
                        {(run.status === "done" || run.status === "failed") && (
                          <span className="text-muted-foreground text-meta">
                            {run.status === "failed" && run.error
                              ? run.error
                              : describeMonthRun(run.counts)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle as="h3">The last 30 days</CardTitle>
              <CardDescription>
                {review.posted} posted
                {review.failed > 0 && `, ${review.failed} didn't go out`}
                {review.channels.length > 0 &&
                  ` · ${review.channels
                    .map(
                      ([channel, n]) =>
                        `${n} on ${channel === "instagram_story" ? "Instagram Stories" : (PLACE_RULES[channel as Place]?.label ?? channel)}`,
                    )
                    .join(", ")}`}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-2.5 text-sm">
                {review.topics.map((topic) => {
                  const share = topic.planned ? Math.min(1, topic.posted / topic.planned) : 0;
                  return (
                    <li
                      key={topic.id}
                      className="grid grid-cols-[9rem_1fr_4.5rem] items-center gap-3"
                    >
                      <span className="truncate">{topic.name}</span>
                      <span aria-hidden className="bg-sunken h-2 overflow-hidden rounded-full">
                        <span
                          className="bg-chart-1 block h-full rounded-full"
                          style={{ width: `${share * 100}%` }}
                        />
                      </span>
                      <span className="text-right tabular-nums">
                        {topic.posted}
                        {topic.planned > 0 && (
                          <span className="text-muted-foreground"> of {topic.planned}</span>
                        )}
                      </span>
                    </li>
                  );
                })}
                {review.other > 0 && (
                  <li className="text-muted-foreground">Plus {review.other} with no topic.</li>
                )}
                {review.topics.length === 0 && (
                  <li className="text-muted-foreground">
                    Add topics to see how your month splits between them.
                  </li>
                )}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
