"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { reelService } from "@/lib/social/reel/service";
import { VIDEO_SOURCES, offers } from "@/lib/social/reel/sources";
import { REELS_OFF, reelRefusal } from "@/lib/social/reel/words";
import { getAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenants";

/**
 * "Make a reel" (docs/reels-plan.md): a person's press asks for a reel from
 * a project's photos and clips. The plan's monthly allowance is in code, so
 * the ask goes through a service-role function that names the person and is
 * handed the allowance; it checks the person again. The worker makes the
 * reel and files it as a draft post. Nothing here schedules or posts.
 */

export type ReelState = { error?: string; message?: string };

const UUID = /^[0-9a-f-]{36}$/i;
const NO_ACCESS = "Social isn't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";

/** Who is asking, once the plan and the render service say yes. */
async function asker(slug: string) {
  const user = await requireUser(`/w/${slug}/social`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  if (!reelService()) return { error: REELS_OFF } as const;
  return { user, tenant: ctx.tenant, limit: entitlements.limit("reels") };
}

export async function makeReel(
  slug: string,
  projectId: string,
  _prev: ReelState,
  formData: FormData,
): Promise<ReelState> {
  const ctx = await asker(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!UUID.test(projectId)) return { error: "That project isn't here any more." };
  const brand = String(formData.get("brand_id") ?? "");
  const length = Number(formData.get("length"));

  const { error } = await getAdminClient().rpc("request_reel_render", {
    p_tenant_id: ctx.tenant.id,
    p_user_id: ctx.user.id,
    p_project_id: projectId,
    p_brand_id: UUID.test(brand) ? brand : null,
    p_length: length === 30 ? 30 : 15,
    p_monthly_limit: ctx.limit,
  });
  if (error) return { error: reelRefusal(error.message) };
  revalidatePath(`/w/${slug}/social/projects/${projectId}`);
  return {
    message:
      "Your reel is on its way. It takes a few minutes; it'll be a draft here and in Social when it's ready.",
  };
}

/**
 * "Make a video" from an app the workspace switched on
 * (docs/social-autopilot.md). The same road as a reel and the same monthly
 * allowance; the seed is what makes each one different.
 */
export async function makeVideo(
  slug: string,
  _prev: ReelState,
  formData: FormData,
): Promise<ReelState> {
  const ctx = await asker(slug);
  if ("error" in ctx) return { error: ctx.error };
  const said = (name: string) => String(formData.get(name) ?? "");
  const source = VIDEO_SOURCES.find((s) => s.id === said("source"));
  const length = Number(said("length"));
  if (!source || !offers(source, said("preset"), said("scene"), length)) {
    return { error: reelRefusal("bad_recipe") };
  }
  const { error } = await getAdminClient().rpc("request_video_render", {
    p_tenant_id: ctx.tenant.id,
    p_user_id: ctx.user.id,
    p_brand_id: UUID.test(said("brand_id")) ? said("brand_id") : null,
    p_source: source.id,
    p_preset: said("preset"),
    p_scene: said("scene"),
    p_length: length,
    p_seed: randomInt(1, 2147483647),
    p_monthly_limit: ctx.limit,
  });
  if (error) return { error: reelRefusal(error.message) };
  revalidatePath(`/w/${slug}/social/videos`);
  return {
    message:
      "Your video is on its way. It takes several minutes; it'll be a draft here and in Social when it's ready.",
  };
}
