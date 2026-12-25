import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBrandKit } from "../../brand/brands";
import { postAlert } from "../../messages/alerts";
import { moduleOpen } from "../../module-access";
import { withTenant } from "../../supabase/admin";
import { madeByAutopilot } from "./autopilot-mark";
import { mp4Info, reelProblem } from "./mp4";
import { planReel, type ReelLength, type ReelMedia } from "./template";
import { reelService, type ReelService } from "./service";
import { videoRecipeSchema, videoWords, type VideoRecipe } from "./sources";
import { checkProblem, renderProblem, videoProblem } from "./words";

export { reelService, type ReelService };

/**
 * The worker's reel job (docs/reels-plan.md). Each "Make a reel" is claimed
 * once and made while the worker gets on with everything else, one at a
 * time. The render service gets only short-lived links: one to read each of
 * the project's photos and clips, one to put the finished video. What comes
 * back is checked by its own bytes before it becomes an asset with ONE draft
 * post; nothing is scheduled or posted. Nothing is tried again without a
 * person: a failure is written down in our words.
 *
 * A video from a video source (docs/social-autopilot.md) takes the same road:
 * the service films the source instead of joining a project's files, and
 * answers what it measured. One that failed a check is never uploaded.
 */

export const BUCKET = "social";
/** How long the render service may take with one reel. */
const RENDER_TIMEOUT_MS = 20 * 60 * 1000;
/** How long its links to the files last. */
const LINK_SECONDS = 30 * 60;

export type ClaimedReel = {
  id: string;
  tenant_id: string;
  project_id: string | null;
  brand_id: string | null;
  length_s: ReelLength;
  requested_by: string | null;
};

export type ClaimedVideo = {
  id: string;
  tenant_id: string;
  brand_id: string | null;
  length_s: ReelLength;
  requested_by: string | null;
  source: string;
  recipe: unknown;
};

export type ReelDeps = {
  service: ReelService;
  fetch?: typeof fetch;
  open?: (tenantId: string) => Promise<boolean>;
  brandWords?: (tenantId: string, brandId: string | null) => Promise<BrandWords>;
};

type BrandWords = { name: string; site: string | null };

class ReelFailure extends Error {}

/** What the render service is busy with for this worker: one thing at a time. */
export const inFlight = new Set<string>();

type AssetRow = {
  id: string;
  storage_path: string;
  mime_type: string;
  created_at: string;
  taken_at: string | null;
  role: ReelMedia["role"];
  hidden: boolean;
  source_ref: string | null;
};

async function defaultBrandWords(
  admin: SupabaseClient,
  tenantId: string,
  brandId: string | null,
): Promise<BrandWords> {
  const { brand, kit } = await loadBrandKit(admin, tenantId, brandId);
  return { name: brand?.name ?? kit?.name ?? "", site: kit?.site || null };
}

async function load(admin: SupabaseClient, reel: ClaimedReel) {
  if (!reel.project_id) throw new ReelFailure("That project isn't here any more.");
  return withTenant(
    reel.tenant_id,
    async (scope) => {
      const [project, assets] = await Promise.all([
        scope
          .select("social_projects", "id, name, note, archived_at")
          .eq("id", reel.project_id)
          .maybeSingle(),
        scope
          .select(
            "social_assets",
            "id, storage_path, mime_type, created_at, taken_at, role, hidden, source_ref",
          )
          .eq("project_id", reel.project_id)
          .limit(500),
      ]);
      if (project.error || assets.error) throw new Error("Could not read the project");
      const row = project.data as {
        name: string;
        note: string | null;
        archived_at: string | null;
      } | null;
      if (!row || row.archived_at) throw new ReelFailure("That project isn't here any more.");
      return { project: row, assets: (assets.data ?? []) as unknown as AssetRow[] };
    },
    admin,
  );
}

/** Takes the uploaded file away again; never throws. */
async function removeUpload(admin: SupabaseClient, path: string) {
  try {
    await admin.storage.from(BUCKET).remove([path]);
  } catch {
    // Nothing to do: at worst an unused file stays in the bucket.
  }
}

async function finish(admin: SupabaseClient, id: string, ok: boolean, problem = "") {
  const { error } = await admin.rpc("finish_reel_render", {
    p_render_id: id,
    p_ok: ok,
    p_problem: problem,
  });
  if (error) console.error(`reel ${id}: couldn't write down how it went: ${error.message}`);
}

type Bucket = ReturnType<SupabaseClient["storage"]["from"]>;
type Answer = {
  ok?: boolean;
  code?: string;
  problems?: string[];
  figures?: Record<string, unknown>;
};

/** What is particular to one kind of video; everything around it is `makeVideo`. */
type Job = {
  /** What to ask the render service, given the one upload link. */
  ask: (bucket: Bucket, uploadUrl: string) => Promise<{ path: string; body: object }>;
  /** Looks at the service's answer, good or bad; throws a ReelFailure to stop. */
  answered?: (answer: Answer | null) => Promise<void>;
  refused: (code: string | null) => string;
  file: (assetId: string) => PromiseLike<{ error: { message: string } | null }>;
  title: string;
  ready: string | null;
};

async function makeVideo(
  admin: SupabaseClient,
  row: { id: string; tenant_id: string; requested_by: string | null },
  noun: "reel" | "video",
  deps: ReelDeps,
  prepare: () => Promise<Job>,
): Promise<"done" | "failed"> {
  const doFetch = deps.fetch ?? fetch;
  let uploadPath: string | null = null;
  let registered = false;
  try {
    const open = deps.open ?? ((t: string) => moduleOpen(t, "social", admin));
    if (!(await open(row.tenant_id))) {
      throw new ReelFailure("Social isn't part of this workspace's plan any more.");
    }
    const job = await prepare();
    const bucket = admin.storage.from(BUCKET);
    uploadPath = `${row.tenant_id}/${randomUUID()}.mp4`;
    const upload = await bucket.createSignedUploadUrl(uploadPath);
    if (upload.error || !upload.data) {
      throw new Error(`Could not sign the upload: ${upload.error?.message}`);
    }
    const { path, body } = await job.ask(bucket, upload.data.signedUrl);

    const res = await doFetch(`${deps.service.url}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${deps.service.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
    });
    const answer = (await res.json().catch(() => null)) as Answer | null;
    await job.answered?.(answer);
    if (!res.ok || !answer?.ok) {
      throw new ReelFailure(job.refused(answer?.code ?? (res.status === 409 ? "busy" : null)));
    }

    // The video as it really is, by its own bytes.
    const stored = await bucket.download(uploadPath);
    if (stored.error || !stored.data) {
      throw new ReelFailure(`The finished ${noun} couldn't be saved.`);
    }
    const bytes = new Uint8Array(await stored.data.arrayBuffer());
    const problem = reelProblem(mp4Info(bytes), bytes.byteLength);
    if (problem) throw new ReelFailure(problem);

    const asset = await admin.rpc("register_social_asset", {
      p_tenant_id: row.tenant_id,
      p_storage_path: uploadPath,
      p_mime_type: "video/mp4",
      p_bytes: bytes.byteLength,
      p_created_by: row.requested_by,
      p_folder_id: null,
      p_title: job.title,
    });
    if (asset.error || !asset.data)
      throw new Error(`Could not keep the ${noun}: ${asset.error?.message}`);
    registered = true;
    const filed = await job.file(asset.data as string);
    if (filed.error) throw new Error(`Could not file the draft: ${filed.error.message}`);

    await finish(admin, row.id, true);
    if (job.ready) await postAlert(admin, row.tenant_id, "social", job.ready);
    return "done";
  } catch (err) {
    const words =
      err instanceof ReelFailure ? err.message : `The ${noun} couldn't be made this time.`;
    // Never the links, which carry their own keys.
    console.error(
      `${noun} ${row.id}: ${err instanceof ReelFailure ? words : err instanceof Error ? err.message : "failed"}`,
    );
    // A file nobody keeps is taken away; one already in Assets stays there.
    if (uploadPath && !registered) await removeUpload(admin, uploadPath);
    await finish(admin, row.id, false, words);
    return "failed";
  }
}

export async function runReel(
  admin: SupabaseClient,
  reel: ClaimedReel,
  deps: ReelDeps,
): Promise<"done" | "failed"> {
  return makeVideo(admin, reel, "reel", deps, async () => {
    const { project, assets } = await load(admin, reel);
    const brand = await (deps.brandWords ?? ((t, b) => defaultBrandWords(admin, t, b)))(
      reel.tenant_id,
      reel.brand_id,
    );
    const media: (ReelMedia & { path: string })[] = assets.map((a) => ({
      id: a.id,
      path: a.storage_path,
      mimeType: a.mime_type,
      createdAt: a.created_at,
      takenAt: a.taken_at,
      role: a.role,
      hidden: a.hidden,
      sourceRef: a.source_ref,
    }));
    const plan = planReel({
      project: { name: project.name, note: project.note },
      brand,
      media,
      length: reel.length_s,
    });
    if (plan.shots.length < 2) {
      throw new ReelFailure("A reel needs at least two photos or clips in this project.");
    }
    return {
      title: "Reel",
      ready: `Your reel for ${project.name} is ready to look at. It's a draft in Social, waiting for you.`,
      refused: renderProblem,
      ask: async (bucket, uploadUrl) => {
        // Short-lived links: one to read each shot, one to put the reel.
        const shots = [];
        for (const shot of plan.shots) {
          const path = media.find((m) => m.id === shot.assetId)!.path;
          if (!path.startsWith(`${reel.tenant_id}/`)) {
            throw new Error("A file outside the workspace");
          }
          const { data, error } = await bucket.createSignedUrl(path, LINK_SECONDS);
          if (error || !data) throw new Error(`Could not sign a link: ${error?.message}`);
          shots.push({ url: data.signedUrl, kind: shot.kind, seconds: shot.seconds });
        }
        return {
          path: "/render",
          body: {
            length: plan.length,
            shots,
            overlays: plan.overlays,
            upload: { url: uploadUrl },
          },
        };
      },
      file: (assetId) =>
        admin.rpc("file_social_reel_draft", {
          p_render_id: reel.id,
          p_asset_id: assetId,
          p_caption: plan.caption,
        }),
    };
  });
}

/** One video from a video source: filmed, measured, and filed as a draft only when nothing was wrong. */
export async function runVideo(
  admin: SupabaseClient,
  video: ClaimedVideo,
  deps: ReelDeps,
): Promise<"done" | "failed"> {
  return makeVideo(admin, video, "video", deps, async () => {
    const parsed = videoRecipeSchema.safeParse(video.recipe);
    const words = parsed.success ? videoWords(video.source, parsed.data) : null;
    if (!parsed.success || !words) {
      throw new ReelFailure("That kind of video isn't offered any more.");
    }
    const recipe: VideoRecipe = parsed.data;
    // The autopilot's own videos still need their words and checks.
    const quiet = await madeByAutopilot(admin, video.tenant_id, "id", video.id);
    return {
      title: words.title,
      ready: quiet
        ? null
        : `Your ${words.source} video is ready to look at. It's a draft in Social, waiting for you.`,
      refused: videoProblem,
      ask: async (_bucket, uploadUrl) => ({
        path: "/film",
        body: {
          source: video.source,
          ...recipe,
          length: video.length_s,
          upload: { url: uploadUrl },
        },
      }),
      answered: async (answer) => {
        // An answer with no list of problems was never checked.
        if (!Array.isArray(answer?.problems)) {
          if (answer?.ok) throw new ReelFailure(checkProblem([]));
          return;
        }
        const problems = answer.problems.map(String);
        const noted = await admin.rpc("note_video_checks", {
          p_render_id: video.id,
          p_checks: { problems, figures: answer.figures ?? {} },
        });
        if (noted.error) throw new Error(`Could not note the checks: ${noted.error.message}`);
        if (problems.length > 0) throw new ReelFailure(checkProblem(problems));
      },
      file: (assetId) =>
        admin.rpc("file_social_video_draft", {
          p_render_id: video.id,
          p_asset_id: assetId,
          p_title: words.title,
          p_caption: words.caption,
        }),
    };
  });
}

/** Claims the next reel or video, if none is being made, and makes it on its own. */
export async function drainReelRenders(
  admin: SupabaseClient,
  deps: Omit<ReelDeps, "service"> & { service?: ReelService | null } = {},
): Promise<number> {
  const service = deps.service === undefined ? reelService() : deps.service;
  if (!service || inFlight.size > 0) return 0;
  const start = (id: string, made: Promise<unknown>) => {
    inFlight.add(id);
    void made.finally(() => inFlight.delete(id));
  };
  const reels = await admin.rpc("claim_reel_renders", { p_limit: 1 });
  if (reels.error) throw new Error(`Could not claim reels: ${reels.error.message}`);
  const claimed = (reels.data ?? []) as ClaimedReel[];
  for (const reel of claimed) start(reel.id, runReel(admin, reel, { ...deps, service }));
  if (claimed.length > 0) return claimed.length;

  const videos = await admin.rpc("claim_video_renders", { p_limit: 1 });
  if (videos.error) throw new Error(`Could not claim videos: ${videos.error.message}`);
  const next = (videos.data ?? []) as ClaimedVideo[];
  for (const video of next) start(video.id, runVideo(admin, video, { ...deps, service }));
  return next.length;
}
