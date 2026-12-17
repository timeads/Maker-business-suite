// The public address of a photo in the `website` storage bucket. Pure: the base comes from
// NEXT_PUBLIC_SUPABASE_URL unless one is handed over (tests, or a caller that already has it).

export const WEBSITE_BUCKET = "website";

/** `<tenant>/<uuid>.jpg|png`, the only shape a website photo's path takes. */
export const WEBSITE_PHOTO_PATH =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;

export function websitePhotoUrl(
  path: string,
  base: string = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
): string {
  const root = base.replace(/\/+$/, "");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${root}/storage/v1/object/public/${WEBSITE_BUCKET}/${encoded}`;
}
