"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { reelService } from "@/lib/social/reel/service";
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

export async function makeReel(
  slug: string,
  projectId: string,
  _prev: ReelState,
  formData: FormData,
): Promise<ReelState> {
  const user = await requireUser(`/w/${slug}/social`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS };
  if (!entitlements.canWrite) return { error: READ_ONLY };
  if (!reelService()) return { error: REELS_OFF };
  if (!UUID.test(projectId)) return { error: "That project isn't here any more." };
  const brand = String(formData.get("brand_id") ?? "");
  const length = Number(formData.get("length"));

  const { error } = await getAdminClient().rpc("request_reel_render", {
    p_tenant_id: ctx.tenant.id,
    p_user_id: user.id,
    p_project_id: projectId,
    p_brand_id: UUID.test(brand) ? brand : null,
    p_length: length === 30 ? 30 : 15,
    p_monthly_limit: entitlements.limit("reels"),
  });
  if (error) return { error: reelRefusal(error.message) };
  revalidatePath(`/w/${slug}/social/projects/${projectId}`);
  return {
    message:
      "Your reel is on its way. It takes a few minutes; it'll be a draft here and in Social when it's ready.",
  };
}
