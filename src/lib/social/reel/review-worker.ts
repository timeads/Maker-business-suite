import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBrandKit } from "../../brand/brands";
import { AI_EXHAUSTED } from "../../ai/usage";
import { postAlert } from "../../messages/alerts";
import { readEntitlements } from "../../module-access";
import { withTenant } from "../../supabase/admin";
import { NETWORK_LABELS, PLACE_RULES, isPlace } from "../networks";
import { madeByAutopilot } from "./autopilot-mark";
import { reviewVideo, type ReviewInput, type Still } from "./reviewer";
import { reelService, type ReelService } from "./service";
import { VIDEO_SOURCES, videoRecipeSchema } from "./sources";
import { BUCKET, inFlight } from "./worker";

/**
 * The worker's half of the reviewer (docs/social-autopilot.md, step 2): one
 * look at a time. The render service takes stills from the very file that
 * would be posted, Claude looks at them with the post's words, and what came
 * of it is written down. It never changes, schedules or posts anything, and
 * whatever breaks is "couldn't be checked", never a pass.
 */

const LOOK_TIMEOUT_MS = 5 * 60 * 1000;
const LINK_SECONDS = 15 * 60;
const COULD_NOT = "The check didn't work this time.";

export type ClaimedReview = {
  id: string;
  tenant_id: string;
  post_id: string;
  brand_id: string | null;
  caption: string;
  captions: Record<string, string> | null;
  storage_path: string;
  source: string;
  recipe: unknown;
  length_s: number;
  checks: { figures?: Record<string, unknown> } | null;
};

type Context = {
  open: boolean;
  allowance: number;
  brand: ReviewInput["brand"];
  missed: string[];
  /** Account names, for words given to one account only. */
  accounts: Record<string, string>;
};

export type ReviewDeps = {
  service: ReelService;
  fetch?: typeof fetch;
  review?: typeof reviewVideo;
  context?: (look: ClaimedReview) => Promise<Context>;
};

export class ReviewFailure extends Error {}
export class Busy extends Error {}

async function loadContext(admin: SupabaseClient, look: ClaimedReview): Promise<Context> {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { brand, kit } = await loadBrandKit(admin, look.tenant_id, look.brand_id);
  return withTenant(
    look.tenant_id,
    async (scope) => {
      const [entitlements, usage, missed, accounts] = await Promise.all([
        readEntitlements(scope),
        scope
          .select("usage_events", "quantity")
          .eq("type", "ai_tokens")
          .gte("occurred_at", monthStart.toISOString())
          .limit(5000),
        scope
          .select("social_video_reviews", "missed")
          .not("missed", "is", null)
          .order("created_at", { ascending: false })
          .limit(10),
        scope.select("social_accounts", "id, network"),
      ]);
      if (usage.error) throw new Error("Could not read the AI allowance");
      const used = ((usage.data ?? []) as unknown as { quantity: number }[]).reduce(
        (sum, row) => sum + Number(row.quantity),
        0,
      );
      return {
        open: entitlements.canWrite && entitlements.can("module.social"),
        allowance: entitlements.limit("ai_credits") - used,
        brand: { name: brand?.name ?? kit?.name ?? "", site: kit?.site || null },
        missed: ((missed.data ?? []) as unknown as { missed: string }[]).map((r) => r.missed),
        accounts: Object.fromEntries(
          ((accounts.data ?? []) as unknown as { id: string; network: string }[]).map((a) => [
            a.id,
            NETWORK_LABELS[a.network] ?? a.network,
          ]),
        ),
      };
    },
    admin,
  );
}

/** Stills from the very file a post carries. `Busy` when the service is on something else. */
export async function takeStills(
  admin: SupabaseClient,
  look: Pick<ClaimedReview, "tenant_id" | "storage_path">,
  deps: Pick<ReviewDeps, "service" | "fetch">,
): Promise<Still[]> {
  if (!look.storage_path.startsWith(`${look.tenant_id}/`)) {
    throw new Error("A file outside the workspace");
  }
  const { data, error } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(look.storage_path, LINK_SECONDS);
  if (error || !data) throw new Error(`Could not sign a link: ${error?.message}`);
  const res = await (deps.fetch ?? fetch)(`${deps.service.url}/look`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${deps.service.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ url: data.signedUrl }),
    signal: AbortSignal.timeout(LOOK_TIMEOUT_MS),
  });
  if (res.status === 409) throw new Busy();
  const answer = (await res.json().catch(() => null)) as { ok?: boolean; stills?: Still[] } | null;
  if (!res.ok || !answer?.ok || !Array.isArray(answer.stills) || answer.stills.length === 0) {
    throw new ReviewFailure("The video couldn't be opened to check it.");
  }
  return answer.stills;
}

export async function runReview(
  admin: SupabaseClient,
  look: ClaimedReview,
  deps: ReviewDeps,
): Promise<"passed" | "failed" | "broken" | "queued"> {
  const finish = async (status: string, findings: unknown[] = [], problem = "") => {
    const { error } = await admin.rpc("finish_social_video_review", {
      p_review_id: look.id,
      p_status: status,
      p_findings: findings,
      p_problem: problem,
    });
    if (error) throw new Error(`couldn't write down how it went: ${error.message}`);
  };
  try {
    const source = VIDEO_SOURCES.find((s) => s.id === look.source);
    const recipe = videoRecipeSchema.safeParse(look.recipe);
    if (!source || !recipe.success) {
      throw new ReviewFailure("That app isn't offered any more, so its video can't be checked.");
    }
    const context = await (deps.context ?? ((l) => loadContext(admin, l)))(look);
    if (!context.open) {
      throw new ReviewFailure("Social isn't part of this workspace's plan any more.");
    }
    if (context.allowance <= 0) throw new ReviewFailure(AI_EXHAUSTED);

    const stills = await takeStills(admin, look, deps);
    const figure = (name: string) => {
      const value = look.checks?.figures?.[name];
      return typeof value === "number" ? value : undefined;
    };
    const { verdict, tokens } = await (deps.review ?? reviewVideo)({
      app: source,
      made: {
        sound: source.presets.find((p) => p.id === recipe.data.preset)?.name ?? recipe.data.preset,
        scene: source.scenes.find((s) => s.id === recipe.data.scene)?.name ?? recipe.data.scene,
        seconds: look.length_s,
      },
      brand: context.brand,
      words: [
        { place: null, text: look.caption },
        ...Object.entries(look.captions ?? {})
          .filter(([, text]) => typeof text === "string" && text.trim())
          .map(([key, text]) => ({
            place: isPlace(key) ? PLACE_RULES[key].label : (context.accounts[key] ?? "one account"),
            text,
          })),
      ],
      sound: { loudness: figure("loudness"), peak: figure("peak") },
      stills,
      missed: context.missed,
    });
    // Metered whatever came of it: the tokens were spent.
    const metered = await admin.rpc("record_usage", {
      p_tenant_id: look.tenant_id,
      p_type: "ai_tokens",
      p_quantity: tokens,
    });
    if (metered.error) console.error(`Could not record AI usage: ${metered.error.message}`);

    if (verdict.status === "broken") throw new ReviewFailure(COULD_NOT);
    await finish(verdict.status, verdict.findings);
    if (
      verdict.status === "failed" &&
      !(await madeByAutopilot(admin, look.tenant_id, "post_id", look.post_id))
    ) {
      await postAlert(
        admin,
        look.tenant_id,
        "social",
        `The check on your ${source.name} video found something to look at. It's on the draft in Social.`,
      );
    }
    return verdict.status;
  } catch (err) {
    const busy = err instanceof Busy;
    // Never the links, which carry their own keys.
    if (!busy) console.error(`video review ${look.id}: ${err instanceof Error ? err.message : ""}`);
    const words = err instanceof ReviewFailure ? err.message : COULD_NOT;
    // If even this can't be written, the claim writes it down as unfinished later.
    await finish(busy ? "queued" : "broken", [], busy ? "" : words).catch((e: Error) =>
      console.error(`video review ${look.id}: ${e.message}`),
    );
    return busy ? "queued" : "broken";
  }
}

/** Claims the next look, when the render service is free, and takes it on its own. */
export async function drainVideoReviews(
  admin: SupabaseClient,
  deps: Omit<ReviewDeps, "service"> & { service?: ReelService | null } = {},
): Promise<number> {
  const service = deps.service === undefined ? reelService() : deps.service;
  // Without a key there is nobody to ask; a claimed look would only fail.
  if (!service || !(deps.review || process.env.ANTHROPIC_API_KEY) || inFlight.size > 0) return 0;
  const { data, error } = await admin.rpc("claim_social_video_reviews", { p_limit: 1 });
  if (error) throw new Error(`Could not claim video reviews: ${error.message}`);
  const claimed = (data ?? []) as ClaimedReview[];
  for (const look of claimed) {
    inFlight.add(look.id);
    void runReview(admin, look, { ...deps, service })
      // Put back means the service is busy: don't ask again on the next turn at once.
      .then((how) => (how === "queued" ? new Promise((r) => setTimeout(r, 15_000)) : undefined))
      .finally(() => inFlight.delete(look.id));
  }
  return claimed.length;
}
