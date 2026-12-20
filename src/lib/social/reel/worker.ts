import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBrandKit } from "../../brand/brands";
import { postAlert } from "../../messages/alerts";
import { moduleOpen } from "../../module-access";
import { withTenant } from "../../supabase/admin";
import { mp4Info, reelProblem } from "./mp4";
import { planReel, type ReelLength, type ReelMedia } from "./template";
import { reelService, type ReelService } from "./service";
import { renderProblem } from "./words";

export { reelService, type ReelService };

/**
 * The worker's reel job (docs/reels-plan.md). Each "Make a reel" is claimed
 * once and made while the worker gets on with everything else, one at a
 * time. The render service gets only short-lived links: one to read each of
 * the project's photos and clips, one to put the finished video. What comes
 * back is checked by its own bytes before it becomes an asset with ONE draft
 * post; nothing is scheduled or posted. Nothing is tried again without a
 * person: a failure is written down in our words.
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

export type ReelDeps = {
  service: ReelService;
  fetch?: typeof fetch;
  open?: (tenantId: string) => Promise<boolean>;
  brandWords?: (tenantId: string, brandId: string | null) => Promise<BrandWords>;
};

type BrandWords = { name: string; site: string | null };

class ReelFailure extends Error {}

const inFlight = new Set<string>();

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

export async function runReel(
  admin: SupabaseClient,
  reel: ClaimedReel,
  deps: ReelDeps,
): Promise<"done" | "failed"> {
  const doFetch = deps.fetch ?? fetch;
  let uploadPath: string | null = null;
  let registered = false;
  try {
    const open = deps.open ?? ((t: string) => moduleOpen(t, "social", admin));
    if (!(await open(reel.tenant_id))) {
      throw new ReelFailure("Social isn't part of this workspace's plan any more.");
    }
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

    // Short-lived links: one to read each shot, one to put the reel.
    const bucket = admin.storage.from(BUCKET);
    const shots = [];
    for (const shot of plan.shots) {
      const path = media.find((m) => m.id === shot.assetId)!.path;
      if (!path.startsWith(`${reel.tenant_id}/`)) throw new Error("A file outside the workspace");
      const { data, error } = await bucket.createSignedUrl(path, LINK_SECONDS);
      if (error || !data) throw new Error(`Could not sign a link: ${error?.message}`);
      shots.push({ url: data.signedUrl, kind: shot.kind, seconds: shot.seconds });
    }
    uploadPath = `${reel.tenant_id}/${randomUUID()}.mp4`;
    const upload = await bucket.createSignedUploadUrl(uploadPath);
    if (upload.error || !upload.data) {
      throw new Error(`Could not sign the upload: ${upload.error?.message}`);
    }

    const res = await doFetch(`${deps.service.url}/render`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${deps.service.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        length: plan.length,
        shots,
        overlays: plan.overlays,
        upload: { url: upload.data.signedUrl },
      }),
      signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
    });
    const answer = (await res.json().catch(() => null)) as { ok?: boolean; code?: string } | null;
    if (!res.ok || !answer?.ok) {
      throw new ReelFailure(renderProblem(answer?.code ?? (res.status === 409 ? "busy" : null)));
    }

    // The video as it really is, by its own bytes.
    const stored = await bucket.download(uploadPath);
    if (stored.error || !stored.data) {
      throw new ReelFailure("The finished reel couldn't be saved.");
    }
    const bytes = new Uint8Array(await stored.data.arrayBuffer());
    const problem = reelProblem(mp4Info(bytes), bytes.byteLength);
    if (problem) throw new ReelFailure(problem);

    const asset = await admin.rpc("register_social_asset", {
      p_tenant_id: reel.tenant_id,
      p_storage_path: uploadPath,
      p_mime_type: "video/mp4",
      p_bytes: bytes.byteLength,
      p_created_by: reel.requested_by,
      p_folder_id: null,
      p_title: "Reel",
    });
    if (asset.error || !asset.data)
      throw new Error(`Could not keep the reel: ${asset.error?.message}`);
    registered = true;
    const filed = await admin.rpc("file_social_reel_draft", {
      p_render_id: reel.id,
      p_asset_id: asset.data,
      p_caption: plan.caption,
    });
    if (filed.error) throw new Error(`Could not file the draft: ${filed.error.message}`);

    await finish(admin, reel.id, true);
    await postAlert(
      admin,
      reel.tenant_id,
      "social",
      `Your reel for ${project.name} is ready to look at. It's a draft in Social, waiting for you.`,
    );
    return "done";
  } catch (err) {
    const words = err instanceof ReelFailure ? err.message : "The reel couldn't be made this time.";
    // Never the links, which carry their own keys.
    console.error(
      `reel ${reel.id}: ${err instanceof ReelFailure ? words : err instanceof Error ? err.message : "failed"}`,
    );
    // A file nobody keeps is taken away; one already in Assets stays there.
    if (uploadPath && !registered) await removeUpload(admin, uploadPath);
    await finish(admin, reel.id, false, words);
    return "failed";
  }
}

/** Claims the next reel, if none is being made, and makes it on its own. */
export async function drainReelRenders(
  admin: SupabaseClient,
  deps: Omit<ReelDeps, "service"> & { service?: ReelService | null } = {},
): Promise<number> {
  const service = deps.service === undefined ? reelService() : deps.service;
  if (!service || inFlight.size > 0) return 0;
  const { data, error } = await admin.rpc("claim_reel_renders", { p_limit: 1 });
  if (error) throw new Error(`Could not claim reels: ${error.message}`);
  const claimed = (data ?? []) as ClaimedReel[];
  for (const reel of claimed) {
    inFlight.add(reel.id);
    void runReel(admin, reel, { ...deps, service }).finally(() => inFlight.delete(reel.id));
  }
  return claimed.length;
}
