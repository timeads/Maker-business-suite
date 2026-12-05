import type { SupabaseClient } from "@supabase/supabase-js";
import { LOGO_LIGHT_TAG, LOGO_TAG, brandLogoAssets, type KitLogos } from "../social/photo-match";

/** Tag spellings looked for; `pickLogoAsset` itself ignores capitals. */
const TAGS = [LOGO_TAG, LOGO_LIGHT_TAG].flatMap((tag) => [
  tag,
  tag.toUpperCase(),
  tag[0].toUpperCase() + tag.slice(1),
]);

export const publicUrl = (path: string) =>
  `${(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "")}/storage/v1/object/public/social/${path}`;

/** The logo for a white background (circle or square) and for the rail's own dark one. */
export type RailLogo = { onLight: string; onDark: string };

/**
 * The default brand's logo for the round white mark at the top of the rail:
 * the logos its kit names, else the pictures tagged `logo` / `logo-light`, exactly as emails and drafts pick it (`brandLogoAssets`). Read as
 * the member and allowed to fail: someone who can't see the photo library
 * (or a workspace with no logo) keeps the workspace's letters.
 */
export async function loadRailLogo(
  supabase: SupabaseClient,
  tenantId: string,
  kit: KitLogos | null,
): Promise<RailLogo | null> {
  try {
    const named = [kit?.logo_on_light, kit?.logo_on_dark].filter((p): p is string => Boolean(p));
    let query = supabase
      .from("social_assets")
      .select("storage_path, title, tags, mime_type")
      .eq("tenant_id", tenantId)
      .eq("hidden", false)
      .like("mime_type", "image/%")
      .order("created_at", { ascending: false })
      .limit(20);
    query = named.length > 0 ? query.in("storage_path", named) : query.overlaps("tags", TAGS);
    const { data, error } = await query;
    if (error || !data) return null;
    const assets = data.map((row) => ({
      id: String(row.storage_path),
      path: String(row.storage_path),
      title: String(row.title ?? ""),
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      mimeType: String(row.mime_type ?? ""),
    }));
    const found = brandLogoAssets(assets, kit, (asset) => asset.path);
    const onLight = found.onLight ? publicUrl(found.onLight.path) : null;
    const onDark = found.onDark ? publicUrl(found.onDark.path) : null;
    return onLight || onDark ? { onLight: onLight ?? onDark!, onDark: onDark ?? onLight! } : null;
  } catch {
    return null;
  }
}

/**
 * The browser tab's icon: the picture chosen in Settings → Look while it is
 * still in the workspace's photos, else the brand logo for a light
 * background. Allowed to fail, like the rail's logo: no icon is the app's own.
 */
export async function loadTabIcon(
  supabase: SupabaseClient,
  tenantId: string,
  chosen: string | null,
  logo: RailLogo | null,
): Promise<string | null> {
  if (chosen) {
    try {
      const { data } = await supabase
        .from("social_assets")
        .select("storage_path")
        .eq("tenant_id", tenantId)
        .eq("storage_path", chosen)
        .like("mime_type", "image/%")
        .maybeSingle();
      if (data) return publicUrl(chosen);
    } catch {
      // Fall back to the logo below.
    }
  }
  return logo?.onLight ?? null;
}
