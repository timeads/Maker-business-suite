import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { loadBrands } from "@/lib/brand/brands";
import { reelService } from "@/lib/social/reel/service";
import {
  VIDEO_SOURCES_KEY,
  sourcesOn,
  videoRecipeSchema,
  videoWords,
} from "@/lib/social/reel/sources";
import {
  AUTOPILOT_KEY,
  autopilotFor,
  isPaused,
  parseAutopilot,
  type AutopilotRun,
} from "@/lib/social/reel/autopilot";
import type { TenantSelect } from "@/lib/social/business-facts";
import { loadVideoResults, whatWorks } from "@/lib/social/reel/learn";
import { loadVideoChecks } from "@/lib/social/reel/checks";
import { REELS_OFF } from "@/lib/social/reel/words";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../gate";
import { AutopilotCard } from "../autopilot-card";
import { LearnedCard } from "../learned-card";
import { MakeVideoForm } from "../reel-forms";
import { REEL_STATUS } from "../shared";
import { checksInShort } from "../video-checks";

export const metadata: Metadata = { title: "Videos" };

type VideoRow = {
  id: string;
  status: keyof typeof REEL_STATUS;
  problem: string;
  post_id: string | null;
  length_s: number;
  source: string;
  recipe: unknown;
  created_at: string;
};

/**
 * Social → Videos: a video from one of the apps this workspace switched on
 * (docs/social-autopilot.md), and how the latest ones went. Every one is a
 * draft; nothing is posted from here.
 */
export default async function SocialVideosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await socialAccess(slug, `/w/${slug}/social/videos`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const base = `/w/${tenant.slug}`;
  const supabase = await createClient();
  const [{ data: configs }, { data: rows }, { data: used }, brands, { data: runRows }] =
    await Promise.all([
      supabase
        .from("configs")
        .select("key, body, updated_at")
        .eq("tenant_id", tenant.id)
        .eq("module", SOCIAL_MODULE)
        .in("key", [VIDEO_SOURCES_KEY, AUTOPILOT_KEY]),
      supabase
        .from("reel_renders")
        .select("id, status, problem, post_id, length_s, source, recipe, created_at")
        .eq("tenant_id", tenant.id)
        .not("source", "is", null)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase.rpc("reels_this_month", { p_tenant_id: tenant.id }),
      loadBrands(supabase, tenant.id),
      supabase
        .from("social_autopilot_runs")
        .select("id, brand_id, slot_at, status, tries, post_id, reasons, problem, finished_at")
        .eq("tenant_id", tenant.id)
        .order("slot_at", { ascending: false })
        .limit(40),
    ]);
  const saved = (key: string) => configs?.find((c) => c.key === key);
  const sources = sourcesOn(saved(VIDEO_SOURCES_KEY)?.body);
  const runs = (runRows ?? []) as AutopilotRun[];
  const autopilot = parseAutopilot(saved(AUTOPILOT_KEY)?.body);
  const going = brands.filter((b) => !b.archived_at && autopilotFor(autopilot, b.id).on);
  const paused = going.filter((b) =>
    isPaused(runs, b.id, (saved(AUTOPILOT_KEY)?.updated_at as string | undefined) ?? null),
  );
  const videos = (rows ?? []) as VideoRow[];
  const checks = await loadVideoChecks(
    supabase,
    tenant,
    videos.flatMap((v) => (v.post_id ? [v.post_id] : [])),
  );
  const limit = entitlements.limit("reels");
  const left = Math.max(0, limit - Number(used ?? 0));
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
  });
  const select = ((table: string, columns: string) =>
    supabase.from(table).select(columns).eq("tenant_id", tenant.id)) as unknown as TenantSelect;
  const learned = (
    await Promise.all(
      brands
        .filter((b) => !b.archived_at)
        .map(async (b) => {
          const setting = autopilotFor(autopilot, b.id);
          const videos = await loadVideoResults(
            select,
            { id: b.id, isDefault: Boolean(b.is_default) },
            new Date(),
          ).catch(() => null);
          // Not shown at all, rather than as if nothing had results.
          if (!videos) return null;
          return {
            id: b.id,
            name: b.name,
            on: setting.on,
            learn: setting.learn,
            works: whatWorks(videos, tenant.timezone),
          };
        }),
    )
  )
    .filter((b) => b !== null && (b.on || b.works.videos > 0))
    .map((b) => b!);
  const ready = sources.length > 0 && reelService() !== null;

  return (
    <>
      <PageHeader
        title="Videos"
        description="Short videos filmed from your own apps, with their sound, ready to look over and post."
      />
      {entitlements.canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>Make a video</CardTitle>
            <CardDescription>
              {sources.length === 0
                ? "No apps are switched on for videos yet."
                : ready
                  ? `${left} of ${limit} reels and videos left this month.`
                  : REELS_OFF}
            </CardDescription>
          </CardHeader>
          {ready && (
            <CardContent>
              <MakeVideoForm
                slug={tenant.slug}
                sources={sources}
                brands={brands
                  .filter((b) => !b.archived_at)
                  .map((b) => ({ id: b.id, name: b.name, main: b.is_default }))}
                left={left}
              />
            </CardContent>
          )}
          {sources.length === 0 && (
            <CardContent className="text-sm">
              {canManage(role) ? (
                <Link href={`${base}/settings/social/videos`} className="text-link">
                  Choose your apps
                </Link>
              ) : (
                "An owner or admin can switch one on."
              )}
            </CardContent>
          )}
        </Card>
      )}
      {sources.length > 0 && (going.length > 0 || runs.length > 0 || role === "owner") && (
        <AutopilotCard
          base={base}
          timezone={tenant.timezone}
          owner={role === "owner"}
          brands={brands}
          going={going}
          paused={paused}
          runs={runs}
        />
      )}
      {learned.length > 0 && <LearnedCard brands={learned} />}
      <Card>
        <CardHeader>
          <CardTitle>Made so far</CardTitle>
        </CardHeader>
        <CardContent>
          {videos.length === 0 ? (
            <p className="text-muted-foreground text-sm">No videos yet.</p>
          ) : (
            <ul className="divide-border flex flex-col divide-y">
              {videos.map((video) => {
                const recipe = videoRecipeSchema.safeParse(video.recipe);
                const checked = video.post_id ? checks.get(video.post_id) : undefined;
                const short = checked ? checksInShort(checked) : null;
                const words = recipe.success ? videoWords(video.source, recipe.data) : null;
                return (
                  <li key={video.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                    <Badge tone={REEL_STATUS[video.status].tone}>
                      {REEL_STATUS[video.status].words}
                    </Badge>
                    <span>{words?.title ?? "Video"}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {video.length_s} seconds · {day.format(new Date(video.created_at))}
                    </span>
                    {video.status === "failed" && video.problem && (
                      <span className="min-w-0 basis-full">{video.problem}</span>
                    )}
                    {short && <Badge tone={short.tone}>{short.words}</Badge>}
                    {video.post_id && (
                      <Link href={`${base}/social/${video.post_id}`} className="text-link">
                        Open the draft
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
