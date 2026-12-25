import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { TenantScope } from "../../supabase/admin";
import { SAME_WORDS_DAYS, repeatFindings, type CheckedPost, type RepeatFinding } from "./repeat";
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

/** Reads a table's rows of one workspace: the member's own, or `withTenant`'s. */
export type TenantRows = TenantScope["select"];

/**
 * The technical and the repeat check, for each of these posts that is a video
 * from an app. `waiting` also counts what waits in Review as on its way out.
 */
export async function loadRepeats(
  select: TenantRows,
  timezone: string,
  postIds: string[],
  now: Date = new Date(),
  waiting = false,
): Promise<Map<string, { technical: boolean; repeat: RepeatFinding[] }>> {
  const out = new Map<string, { technical: boolean; repeat: RepeatFinding[] }>();
  if (postIds.length === 0) return out;
  const since = new Date(now.getTime() - SAME_WORDS_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: renderRows, error } = await select(
    "reel_renders",
    "post_id, brand_id, source, recipe, checks",
  )
    .not("source", "is", null)
    .not("post_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`Could not read the videos: ${error.message}`);
  const renders = new Map(
    ((renderRows ?? []) as unknown as RenderRow[]).map((r) => [r.post_id, r]),
  );
  const wanted = postIds.filter((id) => renders.has(id));
  if (wanted.length === 0) return out;

  const [mine, going, queued] = await Promise.all([
    select("social_posts", POST_COLUMNS).in("id", wanted),
    select("social_posts", POST_COLUMNS)
      .in("status", ["scheduled", "publishing", "published"])
      .gte("scheduled_for", since)
      .order("scheduled_for", { ascending: false })
      .limit(500),
    waiting
      ? select("social_posts", POST_COLUMNS)
          .eq("review", "waiting")
          .gte("planned_for", since)
          .limit(500)
      : { data: [], error: null },
  ]);
  const failed = mine.error ?? going.error ?? queued.error;
  if (failed) throw new Error(`Could not read the posts: ${failed.message}`);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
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
  const others = [going.data, queued.data].flatMap((rows) =>
    ((rows ?? []) as unknown as PostRow[]).map(asChecked),
  );
  for (const row of (mine.data ?? []) as unknown as PostRow[]) {
    const render = renders.get(row.id)!;
    const post = asChecked(row);
    out.set(row.id, {
      technical: Array.isArray(render.checks?.problems) && render.checks.problems.length === 0,
      repeat: repeatFindings(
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

/** The checks for each of these posts that is a video from an app. */
export async function loadVideoChecks(
  supabase: Pick<SupabaseClient, "from" | "rpc">,
  tenant: { id: string; timezone: string },
  postIds: string[],
  now: Date = new Date(),
): Promise<Map<string, VideoChecks>> {
  if (postIds.length === 0) return new Map();
  const [repeats, reviews] = await Promise.all([
    loadRepeats(
      (table, columns) => supabase.from(table).select(columns).eq("tenant_id", tenant.id),
      tenant.timezone,
      postIds,
      now,
    ),
    supabase.rpc("social_video_reviews_for", { p_tenant_id: tenant.id, p_post_ids: postIds }),
  ]);
  const reviewRows = new Map(((reviews.data ?? []) as ReviewRow[]).map((r) => [r.post_id, r]));
  return new Map(
    [...repeats].map(([id, { technical, repeat }]) => [
      id,
      { technical, repeat: repeat.map((f) => f.text), review: reviewState(reviewRows.get(id)) },
    ]),
  );
}
