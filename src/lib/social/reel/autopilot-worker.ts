import type { SupabaseClient } from "@supabase/supabase-js";
import { AI_EXHAUSTED } from "../../ai/usage";
import { BRAND_COLUMNS, pickBrand, type Brand } from "../../brand/brands";
import { BRAND_MODULE, brandBrief, parseBrandKit } from "../../brand/kit";
import { postAlert } from "../../messages/alerts";
import { readEntitlements } from "../../module-access";
import { withTenant } from "../../supabase/admin";
import type { TenantSelect } from "../business-facts";
import { openingGuide } from "../hooks";
import { LEARN_DAYS, loadPostResults, resultsLearning } from "../results";
import { PLAN_KEY, SOCIAL_MODULE, parsePlan } from "../plan";
import { editLessons, parseStyleNotes, styleNotesKey } from "../style-notes";
import {
  AUTOPILOT_KEY,
  autopilotFor,
  nextMove,
  parseAutopilot,
  pickRecipe,
  type Made,
  type Steer,
} from "./autopilot";
import { loadRepeats, reviewState } from "./checks";
import { leanings, loadVideoResults, pickOpening } from "./learn";
import { Busy, takeStills } from "./review-worker";
import { reelService, type ReelService } from "./service";
import { VIDEO_SOURCES, videoRecipeSchema } from "./sources";
import { writeVideoWords, type VideoWordsInput } from "./video-writer";
import { inFlight } from "./worker";
import { reelRefusal } from "./words";

/**
 * The autopilot's half of the worker (docs/social-autopilot.md, step 4), on
 * "Ask me first". The database says what is due and hands out one step at a
 * time: choose what to film, write the words once it's filmed, and decide
 * when its checks are settled. What passes waits in Review for a person.
 *
 * Nothing here schedules, approves or posts: its only writes are the five
 * functions below, and `finish_social_autopilot_run` checks the pass again.
 */

export type ClaimedStep = {
  id: string;
  tenant_id: string;
  brand_id: string;
  slot_at: string;
  step: "pick" | "retry" | "words" | "judge";
  tries: number;
  render_id: string | null;
  post_id: string | null;
  sources: string[];
  length_s: number;
  /** How many the brand has had, for a change of opening line. */
  turn: number;
};

type Rendered = {
  problem: string;
  source: string;
  recipe: unknown;
  length_s: number;
};
type Context = {
  open: boolean;
  allowance: number;
  monthlyLimit: number;
  timezone: string;
  about: VideoWordsInput["about"];
  brandName: string;
  site: string | null;
  missed: string[];
  made: Made[];
  /** What did well, and what an owner pinned or banned. */
  steer: Steer;
  render: Rendered | null;
  post: { caption: string; captions: Record<string, string>; storage_path: string | null } | null;
};

export type AutopilotDeps = {
  service: ReelService;
  fetch?: typeof fetch;
  write?: typeof writeVideoWords;
  now?: () => Date;
  random?: () => number;
  context?: (step: ClaimedStep) => Promise<Context>;
  /** The three checks on the run's post, as they stand. */
  checks?: (step: ClaimedStep, context: Context) => Promise<Parameters<typeof nextMove>[0]>;
};

/** The end of a run, with words for the team. */
class Stop extends Error {
  constructor(
    readonly status: "stuck" | "skipped" | "handed",
    words: string,
  ) {
    super(words);
  }
}

const rows = <T>(data: unknown) => (Array.isArray(data) ? data : []) as T[];
const DAY = 24 * 60 * 60 * 1000;

async function loadContext(admin: SupabaseClient, step: ClaimedStep, now: Date): Promise<Context> {
  const monthStart = new Date(now);
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { data: tenant, error: tenantError } = await admin
    .from("tenants")
    .select("name, timezone")
    .eq("id", step.tenant_id)
    .maybeSingle();
  if (tenantError || !tenant) throw new Error("Could not read the workspace");
  return withTenant(
    step.tenant_id,
    async (scope) => {
      const [entitlements, ...reads] = await Promise.all([
        readEntitlements(scope),
        scope
          .select("usage_events", "quantity")
          .eq("type", "ai_tokens")
          .gte("occurred_at", monthStart.toISOString())
          .limit(5000),
        scope.select("brands", BRAND_COLUMNS),
        scope.select("configs", "module, key, body").in("module", [SOCIAL_MODULE, BRAND_MODULE]),
        scope
          .select("reel_renders", "id, status, problem, source, recipe, length_s, created_at")
          .eq("brand_id", step.brand_id)
          .not("source", "is", null)
          .gte("created_at", new Date(now.getTime() - 90 * DAY).toISOString())
          .order("created_at", { ascending: false })
          .limit(500),
        scope
          .select("social_posts", "caption, status, review, created_at")
          .eq("brand_id", step.brand_id)
          .or("status.in.(scheduled,publishing,published),review.eq.waiting")
          .order("created_at", { ascending: false })
          .limit(8),
        scope
          .select("social_post_edits", "before, after")
          .eq("brand_id", step.brand_id)
          .order("edited_at", { ascending: false })
          .limit(10),
        scope
          .select("social_video_reviews", "missed")
          .not("missed", "is", null)
          .order("created_at", { ascending: false })
          .limit(10),
        // Before there is a post, an id no post has.
        scope
          .select("social_posts", "caption, captions, asset_ids")
          .eq("id", step.post_id ?? step.id),
        scope.select("social_autopilot_runs", "opening").eq("id", step.id),
      ]);
      const failed = reads.find((r) => r.error);
      if (failed) throw new Error(`Could not read the workspace: ${failed.error!.message}`);
      const [usage, brands, configs, renders, recent, edits, missed, posts, runs] = reads;

      const post = rows<{
        caption: string;
        captions: Record<string, string> | null;
        asset_ids: string[] | null;
      }>(posts.data)[0];
      let path: string | null = null;
      if (post?.asset_ids?.[0]) {
        const { data } = await scope
          .select("social_assets", "storage_path")
          .eq("id", post.asset_ids[0]);
        path = rows<{ storage_path: string }>(data)[0]?.storage_path ?? null;
      }
      const config = (module: string, key: string) =>
        rows<{ module: string; key: string; body: unknown }>(configs.data).find(
          (c) => c.module === module && c.key === key,
        )?.body;
      const brand = pickBrand(rows<Brand>(brands.data), step.brand_id);
      const kit = parseBrandKit(config(BRAND_MODULE, brand?.kit_key ?? "kit"));
      const plan = parsePlan(config(SOCIAL_MODULE, PLAN_KEY));
      const all = rows<Rendered & { id: string; status: string; created_at: string }>(renders.data);
      const used = rows<{ quantity: number | string }>(usage.data).reduce(
        (sum, row) => sum + Number(row.quantity),
        0,
      );
      const name = brand && !brand.is_default && brand.name ? brand.name : (tenant.name as string);
      const setting = autopilotFor(
        parseAutopilot(config(SOCIAL_MODULE, AUTOPILOT_KEY)),
        step.brand_id,
      );
      const whose = { id: step.brand_id, isDefault: Boolean(brand?.is_default) };
      const select = scope.select as unknown as TenantSelect;
      // Learning is a help, never a need: without it everything takes turns.
      const without = (err: unknown) => {
        console.error(`autopilot ${step.id}: ${err instanceof Error ? err.message : "no results"}`);
        return null;
      };
      const filming = step.step !== "words";
      const [videos, results] = await Promise.all([
        filming && setting.learn ? loadVideoResults(select, whose, now).catch(without) : null,
        plan.learn_from_results
          ? loadPostResults(select, new Date(now.getTime() - LEARN_DAYS * DAY), whose).catch(
              without,
            )
          : null,
      ]);
      // The kind its film was started with, so what was asked for is what gets learned from.
      const asked = rows<{ opening: string }>(runs.data)[0]?.opening;
      return {
        open: entitlements.canWrite && entitlements.can("module.social"),
        allowance: entitlements.limit("ai_credits") - used,
        monthlyLimit: entitlements.limit("reels"),
        timezone: tenant.timezone as string,
        brandName: name,
        site: kit?.site || null,
        about: {
          business: name,
          brand: brandBrief(kit),
          houseStyle: plan.style_notes,
          learned: parseStyleNotes(config(SOCIAL_MODULE, styleNotesKey(brand))).notes,
          lessons: editLessons(rows<{ before: string; after: string }>(edits.data)),
          recent: rows<{ caption: string }>(recent.data)
            .map((p) => p.caption.slice(0, 600))
            .filter(Boolean)
            .slice(0, 5),
          opening: plan.hooks ? openingGuide({ turn: step.turn, kind: asked }) : "",
          howPostsDid: results ? resultsLearning(results, now) : "",
        },
        missed: rows<{ missed: string }>(missed.data).map((m) => m.missed),
        steer: {
          learned: videos ? leanings(videos) : null,
          often: setting.often,
          never: setting.never,
        },
        // One that failed was still a try: something else gets its turn.
        made: all.flatMap((r) => {
          const recipe = videoRecipeSchema.safeParse(r.recipe);
          return recipe.success
            ? [
                {
                  source: r.source,
                  preset: recipe.data.preset,
                  scene: recipe.data.scene,
                  at: r.created_at,
                },
              ]
            : [];
        }),
        render: all.find((r) => r.id === step.render_id) ?? null,
        post: post
          ? { caption: post.caption, captions: post.captions ?? {}, storage_path: path }
          : null,
      };
    },
    admin,
  );
}

const loadChecks = (admin: SupabaseClient, step: ClaimedStep, context: Context, now: Date) =>
  withTenant(
    step.tenant_id,
    async (scope) => {
      const [repeats, looks] = await Promise.all([
        loadRepeats(scope.select, context.timezone, [step.post_id!], now, true),
        scope
          .select("social_video_reviews", "id, post_id, status, findings, problem, missed")
          .eq("post_id", step.post_id!)
          .order("created_at", { ascending: false })
          .limit(1),
      ]);
      if (looks.error) throw new Error(`Could not read its check: ${looks.error.message}`);
      const mine = repeats.get(step.post_id!);
      if (!mine) throw new Stop("handed", "A person took it over.");
      const [look] = rows<Omit<NonNullable<Parameters<typeof reviewState>[0]>, "current">>(
        looks.data,
      );
      // Whether the look is still about these words is the database's to say, when it finishes.
      return { ...mine, review: reviewState(look && { ...look, current: true }) };
    },
    admin,
  );

/** The database's refusals that end a run, in words. */
function refusal(message: string): Error {
  if (message.includes("taken_over")) return new Stop("handed", "A person took it over.");
  if (/monthly_limit|source_off/.test(message)) return new Stop("skipped", reelRefusal(message));
  return new Error(message);
}

/** What the team is told when a video passed its checks. */
export function readyWords(
  brand: string,
  day: string,
  after: { went: string | null; problem: string } | null,
): string {
  if (after?.went === "scheduled") {
    return `A video for ${brand} passed its checks and is scheduled to post by itself on ${day}. To stop it, open it on Social → Calendar and press "Stop it".`;
  }
  const why = after?.problem ? ` ${after.problem}` : "";
  return `A video for ${brand} is ready for your OK, for ${day}. It passed its checks and is waiting in Social → Review.${why}`;
}

export async function runStep(
  admin: SupabaseClient,
  step: ClaimedStep,
  deps: AutopilotDeps,
): Promise<string> {
  const now = deps.now?.() ?? new Date();
  const call = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, { p_run_id: step.id, ...args });
    if (error) throw refusal(error.message);
    return data as unknown;
  };

  /** The end of it, told to the team when it's worth telling. */
  const end = async (
    status: "ready" | "stuck" | "skipped" | "handed",
    words: string,
    tell: string,
  ) => {
    const say = await call("finish_social_autopilot_run", { p_status: status, p_problem: words });
    if (say === true && tell) await postAlert(admin, step.tenant_id, "social", tell);
    return status;
  };

  try {
    const context = await (deps.context ?? ((s) => loadContext(admin, s, now)))(step);
    const day = new Intl.DateTimeFormat("en-US", {
      timeZone: context.timezone,
      weekday: "long",
      month: "long",
      day: "numeric",
    }).format(new Date(step.slot_at));
    if (!context.open) {
      throw new Stop("skipped", "Social isn't part of this workspace's plan any more.");
    }

    const film = async (reason: string) => {
      if (context.allowance <= 0) throw new Stop("skipped", AI_EXHAUSTED);
      const recipe = pickRecipe(
        VIDEO_SOURCES.filter((s) => step.sources.includes(s.id)),
        context.made,
        step.length_s,
        now,
        deps.random,
        context.steer,
      );
      if (!recipe) throw new Stop("skipped", "None of its apps and sounds are switched on.");
      await call("start_social_autopilot_video", {
        p_source: recipe.source,
        p_preset: recipe.preset,
        p_scene: recipe.scene,
        p_length: recipe.length,
        p_seed: recipe.seed,
        p_opening: context.about.opening
          ? pickOpening(step.turn, context.steer.learned ?? null, deps.random)
          : "",
        p_monthly_limit: context.monthlyLimit,
        p_reason: reason,
      });
      return "filming";
    };

    const write = async (before: VideoWordsInput["before"]) => {
      if (context.allowance <= 0) throw new Stop("skipped", AI_EXHAUSTED);
      const app = VIDEO_SOURCES.find((s) => s.id === context.render?.source);
      const recipe = videoRecipeSchema.safeParse(context.render?.recipe);
      if (!context.post?.storage_path) throw new Stop("handed", "A person took it over.");
      if (!app || !recipe.success) throw new Stop("stuck", "Its app isn't offered any more.");
      const stills = await takeStills(
        admin,
        { tenant_id: step.tenant_id, storage_path: context.post.storage_path },
        deps,
      );
      const { words, tokens } = await (deps.write ?? writeVideoWords)({
        about: context.about,
        site: context.site,
        app,
        made: {
          sound: app.presets.find((p) => p.id === recipe.data.preset)?.name ?? recipe.data.preset,
          scene: app.scenes.find((s) => s.id === recipe.data.scene)?.name ?? recipe.data.scene,
          seconds: context.render!.length_s,
        },
        stills,
        before,
        missed: context.missed,
      });
      // Metered whether or not words came back: the tokens were spent.
      const metered = await admin.rpc("record_usage", {
        p_tenant_id: step.tenant_id,
        p_type: "ai_tokens",
        p_quantity: tokens,
      });
      if (metered.error) console.error(`Could not record AI usage: ${metered.error.message}`);
      if (!words) throw new Stop("stuck", "Claude couldn't write its words.");
      await call("file_social_autopilot_words", {
        p_caption: words.caption,
        p_captions: { tiktok: words.tiktok },
        p_reason: before?.reason ?? "",
      });
      return "checking";
    };

    switch (step.step) {
      case "pick":
        return await film("");
      case "retry": {
        const reason = context.render?.problem || "The video couldn't be made.";
        if (step.tries >= 3) throw new Stop("stuck", reason);
        return await film(reason);
      }
      case "words":
        return await write(null);
      case "judge": {
        if (!step.post_id || !context.post) throw new Stop("handed", "A person took it over.");
        const checks = await (deps.checks ?? ((s, c) => loadChecks(admin, s, c, now)))(
          step,
          context,
        );
        const move = nextMove(checks, step.tries);
        const said = [context.post.caption, context.post.captions.tiktok].filter(Boolean);
        if (move.do === "ready") {
          const say = await call("finish_social_autopilot_run", {
            p_status: "ready",
            p_problem: "",
          });
          // On Automatic the database decides whether it was scheduled.
          // Only the words depend on it: a read that fails says "waiting in Review".
          const after = await Promise.resolve()
            .then(() =>
              admin
                .from("social_autopilot_runs")
                .select("went, problem")
                .eq("tenant_id", step.tenant_id)
                .eq("id", step.id)
                .maybeSingle<{ went: string | null; problem: string }>(),
            )
            .then(
              ({ data }) => data,
              () => null,
            );
          if (say === true) {
            await postAlert(
              admin,
              step.tenant_id,
              "social",
              readyWords(context.brandName, day, after),
            );
          }
          return "ready";
        }
        if (move.do === "video") return await film(move.reason);
        if (move.do === "words") {
          return await write({ words: said.join("\n\n"), reason: move.reason });
        }
        if (move.do === "look") {
          if (context.allowance <= 0) throw new Stop("skipped", AI_EXHAUSTED);
          await call("file_social_autopilot_words", {
            p_caption: context.post.caption,
            p_captions: context.post.captions,
            p_reason: move.reason,
          });
          return "checking";
        }
        throw new Stop("stuck", move.reason);
      }
    }
  } catch (err) {
    try {
      if (err instanceof Busy) {
        await call("release_social_autopilot_step", {});
        return "busy";
      }
      if (!(err instanceof Stop)) {
        // Never the links, which carry their own keys.
        console.error(`autopilot ${step.id}: ${err instanceof Error ? err.message : "failed"}`);
      }
      const status = err instanceof Stop ? err.status : "stuck";
      const words = (err instanceof Stop ? err.message : "Something went wrong on our side.").slice(
        0,
        400,
      );
      return await end(
        status,
        words,
        status === "skipped"
          ? `Claude didn't make a video this time: ${words}`
          : `A video Claude was making needs a person: ${words} It's under Social → Videos.`,
      );
    } catch (closing) {
      // Closed meanwhile (switched off), or it can't be written: the next claim tidies up.
      console.error(`autopilot ${step.id}: ${closing instanceof Error ? closing.message : ""}`);
      return "closed";
    }
  }
}

/** Takes the next step that is due, when nothing else is being made or looked at. */
export async function drainAutopilot(
  admin: SupabaseClient,
  deps: Omit<AutopilotDeps, "service"> & { service?: ReelService | null } = {},
): Promise<number> {
  const service = deps.service === undefined ? reelService() : deps.service;
  // Without a video maker or a key nothing could be finished, so nothing is started.
  if (!service || !(deps.write || process.env.ANTHROPIC_API_KEY) || inFlight.size > 0) return 0;
  const { data, error } = await admin.rpc("claim_social_autopilot_steps", { p_limit: 1 });
  if (error) throw new Error(`Could not claim the autopilot's steps: ${error.message}`);
  const claimed = (data ?? []) as ClaimedStep[];
  for (const step of claimed) {
    inFlight.add(step.id);
    void runStep(admin, step, { ...deps, service })
      .then((how) => {
        console.log(`autopilot ${step.id} (${step.step}): ${how}`);
        // The service is busy: don't ask again on the next turn at once.
        return how === "busy" ? new Promise((r) => setTimeout(r, 15_000)) : undefined;
      })
      .finally(() => inFlight.delete(step.id));
  }
  return claimed.length;
}
