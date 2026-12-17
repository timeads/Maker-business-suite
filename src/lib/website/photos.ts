// Photos for the website (server only). The browser resizes a photo (`resize.ts`), asks for a
// one-time upload link here, sends the file straight to the PUBLIC `website` bucket at
// `<tenant>/<uuid>.jpg|png`, then asks us to finish: we read back what really arrived (its type
// and size from storage, its kind and pixel size from its own first bytes, `imageSize`), refuse
// and remove anything else, and only then register it (`website_register_photo`, service role,
// through `withTenant`). Nothing the browser says about the file is used. Photos are never
// overwritten or deleted once registered, so every version that names one still has it.

import { randomUUID } from "node:crypto";
import { imageSize, type ImageSize } from "@/lib/social/image-size";
import { getAdminClient, withTenant } from "@/lib/supabase/admin";
import { WEBSITE_BUCKET, WEBSITE_PHOTO_PATH, websitePhotoUrl } from "./photo-url";

export const WEBSITE_PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png" } as const;
export type WebsitePhotoType = keyof typeof WEBSITE_PHOTO_TYPES;
export const WEBSITE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const WEBSITE_PHOTO_MAX_EDGE = 2400;

export type WebsitePhoto = { id: string; url: string; width: number; height: number };
export type PhotoTicket = { path: string; token: string };

const isPhotoType = (type: string): type is WebsitePhotoType =>
  Object.prototype.hasOwnProperty.call(WEBSITE_PHOTO_TYPES, type);

/** Why a photo can't be started, in plain words, or null when it may be. */
export function uploadRequestError(file: { type: unknown; size: unknown }): string | null {
  if (typeof file?.type !== "string" || !isPhotoType(file.type)) {
    return "Photos need to be JPEG or PNG.";
  }
  const size = Number(file.size);
  if (!Number.isFinite(size) || size <= 0) return "That photo is empty. Try another one.";
  if (size > WEBSITE_PHOTO_MAX_BYTES) return "Photos can be up to 5 MB each.";
  return null;
}

/** Whether a path is one of this workspace's website photos. */
export function isTenantPhotoPath(tenantId: string, path: unknown): path is string {
  return (
    typeof path === "string" &&
    WEBSITE_PHOTO_PATH.test(path) &&
    path.startsWith(`${tenantId.toLowerCase()}/`)
  );
}

/**
 * Judges what arrived from what storage and the bytes say: the stored type must be JPEG or PNG
 * and match the path's ending, the bytes must say the same type, the file must be at most 5 MB
 * and the long edge at most 2400px.
 */
export function judgeArrived(arrived: {
  path: string;
  storedType: string;
  bytes: number;
  measured: ImageSize | null;
}):
  | { ok: true; type: WebsitePhotoType; width: number; height: number; bytes: number }
  | { error: string } {
  const { path, storedType, bytes, measured } = arrived;
  if (!isPhotoType(storedType) || !path.endsWith(`.${WEBSITE_PHOTO_TYPES[storedType]}`)) {
    return { error: "Photos need to be JPEG or PNG." };
  }
  if (!(bytes > 0)) return { error: "That photo didn't arrive. Please try again." };
  if (bytes > WEBSITE_PHOTO_MAX_BYTES) return { error: "Photos can be up to 5 MB each." };
  if (!measured || measured.type !== storedType) {
    return { error: "We couldn't read that photo. Try a JPEG or PNG." };
  }
  if (Math.max(measured.width, measured.height) > WEBSITE_PHOTO_MAX_EDGE) {
    return { error: "That photo is too large. Photos can be up to 2400 pixels on the long side." };
  }
  return {
    ok: true,
    type: storedType,
    width: measured.width,
    height: measured.height,
    bytes,
  };
}

/** A one-time link for the browser to send one photo straight to storage. */
export async function startWebsitePhotoUpload(
  tenantId: string,
  file: { type: string; size: number },
): Promise<PhotoTicket | { error: string }> {
  const refused = uploadRequestError(file);
  if (refused) return { error: refused };
  const ext = WEBSITE_PHOTO_TYPES[file.type as WebsitePhotoType];
  const path = `${tenantId.toLowerCase()}/${randomUUID()}.${ext}`;
  const { data, error } = await getAdminClient()
    .storage.from(WEBSITE_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) {
    console.error(`Website upload link failed: ${error?.message ?? "no data"}`);
    return { error: "We couldn't start the upload. Please try again." };
  }
  return { path, token: data.token };
}

/**
 * Checks the photo the browser says it uploaded and registers it. A file that fails is removed
 * from storage. Registering the same path twice gives the same photo.
 */
export async function finishWebsitePhotoUpload(
  tenantId: string,
  userId: string,
  path: string,
  source: "upload" | "import" = "upload",
): Promise<WebsitePhoto | { error: string }> {
  if (!isTenantPhotoPath(tenantId, path)) {
    return { error: "That photo didn't arrive. Please try again." };
  }
  const admin = getAdminClient();
  const bucket = admin.storage.from(WEBSITE_BUCKET);
  const { data: info } = await bucket.info(path);
  if (!info) return { error: "That photo didn't arrive. Please try again." };
  const storedType = String(info.contentType ?? "").toLowerCase();
  const bytes = Number(info.size ?? 0);
  // Only read the bytes back when the stored size is one we'd keep.
  let measured: ImageSize | null = null;
  if (isPhotoType(storedType) && bytes > 0 && bytes <= WEBSITE_PHOTO_MAX_BYTES) {
    const { data: blob } = await bucket.download(path);
    measured = blob ? imageSize(new Uint8Array(await blob.arrayBuffer())) : null;
  }
  const judged = judgeArrived({ path, storedType, bytes, measured });
  if ("error" in judged) {
    await bucket.remove([path]);
    return judged;
  }
  const { data, error } = await withTenant(tenantId, async () =>
    admin.rpc("website_register_photo", {
      p_tenant_id: tenantId,
      p_path: path,
      p_content_type: judged.type,
      p_width: judged.width,
      p_height: judged.height,
      p_bytes: judged.bytes,
      p_source: source,
      p_created_by: userId,
    }),
  );
  if (error || typeof data !== "string") {
    console.error(`Website photo not registered: ${error?.message ?? "no id"}`);
    return { error: "That photo didn't save. Please try again." };
  }
  return { id: data, url: websitePhotoUrl(path), width: judged.width, height: judged.height };
}
