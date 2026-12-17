"use server";

import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { getTenantContext } from "@/lib/tenants";
import {
  finishWebsitePhotoUpload,
  startWebsitePhotoUpload,
  type PhotoTicket,
  type WebsitePhoto,
} from "@/lib/website/photos";

const NO_ACCESS = "Website isn't part of this workspace right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const NOT_SET_UP = "Photo uploads aren't switched on for this environment yet.";

/** A member who may open Website and change things, in a workspace that can. */
async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/website`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.website")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  if (!process.env.SUPABASE_SECRET_KEY) return { error: NOT_SET_UP } as const;
  return { user, tenant: ctx.tenant } as const;
}

/**
 * A one-time link for the browser to send one photo (already resized, `resize.ts`) straight
 * to storage. Nothing is a photo of the site until `finishPhotoUpload` has checked it.
 */
export async function startPhotoUpload(
  slug: string,
  file: { type: string; size: number },
): Promise<PhotoTicket | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  return startWebsitePhotoUpload(ctx.tenant.id, {
    type: String(file?.type ?? ""),
    size: Number(file?.size ?? 0),
  });
}

/**
 * Checks the photo that arrived at `path` and keeps it. `source` is "import" for a photo
 * copied from the live site by "Import from my site".
 */
export async function finishPhotoUpload(
  slug: string,
  path: string,
  source: "upload" | "import" = "upload",
): Promise<WebsitePhoto | { error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  return finishWebsitePhotoUpload(
    ctx.tenant.id,
    ctx.user.id,
    String(path ?? ""),
    source === "import" ? "import" : "upload",
  );
}
