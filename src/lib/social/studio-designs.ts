import type { SupabaseClient } from "@supabase/supabase-js";

/** A person's own designs in the studio: the private bucket their files are in. */
export const DESIGNS_BUCKET = "studio-designs";
/** The bucket's own limit as well (20270423000100_social_studio_designs.sql). */
export const DESIGN_MOST_BYTES = 12 * 1024 * 1024;

/** A design's file, or with `.t` its small picture, as the studio names them (`designs/store.js`). */
const NAME = /^[A-Za-z0-9_-]{1,64}(\.t)?$/;

/** Where one is kept: under the workspace and the person, never a name anyone typed. */
export function designPath(tenantId: string, userId: string, name: string): string | null {
  return NAME.test(name) ? `${tenantId}/${userId}/${name}` : null;
}

/** What a file really is, by its first bytes, whatever it was sent as. Anything else isn't kept. */
export function designType(bytes: Uint8Array): string | null {
  const at = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (at(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (at(0, 4) === "RIFF" && at(8, 12) === "WEBP") return "image/webp";
  // The studio cleans an SVG and writes it out again, so it always starts with its own tag.
  if (/^<(\w{1,20}:)?svg[\s>]/.test(at(0, 40))) return "image/svg+xml";
  return null;
}

/**
 * How one is handed back. An SVG opened at this address as a page could run as
 * the app, so it is never anything a browser would open: a plain download that
 * only the studio's page, which knows what it asked for, makes a picture of.
 */
export const DESIGN_HEADERS: Record<string, string> = {
  "content-type": "application/octet-stream",
  "content-disposition": "attachment",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
};

/** Takes out of storage the files whose design is gone. The worker calls it. */
export async function removeQueuedDesigns(admin: SupabaseClient): Promise<number> {
  const { data, error } = await admin.rpc("claim_studio_design_removals", { p_limit: 100 });
  if (error) throw new Error(`Could not claim designs to remove: ${error.message}`);
  const paths = ((data ?? []) as unknown[]).map(String).filter(Boolean);
  if (paths.length === 0) return 0;
  const { error: removeError } = await admin.storage.from(DESIGNS_BUCKET).remove(paths);
  if (removeError) throw new Error(`Could not remove designs: ${removeError.message}`);
  const { error: doneError } = await admin.rpc("finish_studio_design_removals", { p_paths: paths });
  if (doneError) throw new Error(`Could not clear removed designs: ${doneError.message}`);
  return paths.length;
}
