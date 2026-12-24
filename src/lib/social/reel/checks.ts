import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { SAME_WORDS_DAYS, repeatProblems, type CheckedPost } from "./repeat";
import { findingSchema, type Finding } from "./reviewer";
import { videoRecipeSchema, videoWords } from "./sources";

/**
 * The three checks on a video made from an app, as the Videos page and the
 * post show them. Read as the member, under RLS.
 */
export type ReviewState = {
  id: string | null;
  /** "changed": the video or its words changed since they were looked at. */
  state: "none" | "waiting" | "passed" | "failed" | "broken" | "changed";
  findings: Finding[];
  problem: string;
  missed: string | null;
};
export type VideoChecks = {
  technical: boolean;
  review: ReviewState;
  repeat: string[];
};

type ReviewRow = {
  id: string;
  post_id: string;
  status: "queued" | "working" | "passed" | "failed" | "broken";
  findings: unknown;
  problem: string;
  missed: string | null;
  current: boolean;
};

export function reviewState(row: ReviewRow | undefined): ReviewState {
  if (!row) return { id: null, state: "none", findings: [], problem: "", missed: null };
  const settled = row.status === "passed" || row.status === "failed";
  const findings = z.array(findingSchema).safeParse(row.findings);
  return {
    id: row.id,
    state:
      row.status === "queued" || row.status === "working"
        ? "waiting"
        : settled && !row.current
          ? "changed"
          : row.status,
    findings: findings.success ? findings.data : [],
    problem: row.problem,
    missed: row.missed,
  };
}

const POST_COLUMNS = "id, caption, captions, channels, brand_id, scheduled_for, planned_for";
type PostRow = {
  id: string;
  caption: string;
  captions: Record<string, string> | null;
  channels: string[] | null;
  brand_id: string | null;
  scheduled_for: string | null;
  planned_for: string | null;
};
type RenderRow = {
  post_id: string;
  brand_id: string | null;
  source: string;
  recipe: unknown;
  checks: { problems?: unknown[] } | null;
};

/** The checks for each of these posts that is a video from an app. */
export async function loadVideoChecks(
  supabase: Pick<SupabaseClient, "from" | "rpc">,
  tenant: { id: string; timezone: string },
  postIds: string[],
  now: Date = new Date(),
): Promise<Map<string, VideoChecks>> {
  const out = new Map<string, VideoChecks>();
  if (postIds.length === 0) return out;
  const since = new Date(now.getTime() - SAME_WORDS_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: renderRows } = await supabase
    .from("reel_renders")
    .select("post_id, brand_id, source, recipe, checks")
    .eq("tenant_id", tenant.id)
    .not("source", "is", null)
    .not("post_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(500);
  const renders = new Map(((renderRows ?? []) as RenderRow[]).map((r) => [r.post_id, r]));
  const wanted = postIds.filter((id) => renders.has(id));
  if (wanted.length === 0) return out;

  const [mine, out60, reviews] = await Promise.all([
    supabase.from("social_posts").select(POST_COLUMNS).eq("tenant_id", tenant.id).in("id", wanted),
    supabase
      .from("social_posts")
      .select(POST_COLUMNS)
      .eq("tenant_id", tenant.id)
      .in("status", ["scheduled", "publishing", "published"])
      .gte("scheduled_for", since)
      .order("scheduled_for", { ascending: false })
      .limit(500),
    supabase.rpc("social_video_reviews_for", { p_tenant_id: tenant.id, p_post_ids: wanted }),
  ]);
  const reviewRows = new Map(((reviews.data ?? []) as ReviewRow[]).map((r) => [r.post_id, r]));
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
  });
  const asChecked = (row: PostRow): CheckedPost => {
    const render = renders.get(row.id);
    const recipe = videoRecipeSchema.safeParse(render?.recipe);
    return {
      id: row.id,
      caption: row.caption,
      captions: row.captions ?? {},
      channels: row.channels ?? [],
      brandId: row.brand_id,
      when: row.scheduled_for ?? row.planned_for,
      source: render?.source ?? null,
      recipe: recipe.success ? recipe.data : null,
    };
  };
  const others = ((out60.data ?? []) as PostRow[]).map(asChecked);
  for (const row of (mine.data ?? []) as PostRow[]) {
    const render = renders.get(row.id)!;
    const post = asChecked(row);
    out.set(row.id, {
      technical: Array.isArray(render.checks?.problems) && render.checks.problems.length === 0,
      review: reviewState(reviewRows.get(row.id)),
      repeat: repeatProblems(
        {
          ...post,
          madeForBrand: render.brand_id,
          startingCaption: post.recipe
            ? (videoWords(render.source, post.recipe)?.caption ?? null)
            : null,
        },
        others,
        { now, day: (iso) => day.format(new Date(iso)) },
      ),
    });
  }
  return out;
}
