import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { BRAND_MODULE, parseBrandKit } from "@/lib/brand/kit";
import { loadBrands } from "@/lib/brand/brands";
import { getSiteUrl } from "@/lib/site-url";
import { brandLogoAssets } from "@/lib/social/photo-match";
import { LINKS_KEY, SOCIAL_MODULE, parseLinkPage } from "@/lib/social/plan";
import { publicAssetUrl } from "@/lib/social/worker";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { LinkEditor } from "../link-editor";
import { socialAccess } from "../gate";

export const metadata: Metadata = { title: "Link in bio" };

type AssetRow = {
  id: string;
  storage_path: string;
  title: string | null;
  tags: string[] | null;
  mime_type: string;
};

export default async function SocialLinksPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await socialAccess(slug, `/w/${slug}/social/links`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const [{ data }, site, brands, { data: kitRows }, { data: assetRows }, { data: clickRows }] =
    await Promise.all([
      supabase
        .from("configs")
        .select("body")
        .eq("tenant_id", tenant.id)
        .eq("module", SOCIAL_MODULE)
        .eq("key", LINKS_KEY)
        .maybeSingle(),
      getSiteUrl(),
      loadBrands(supabase, tenant.id),
      supabase
        .from("configs")
        .select("key, body")
        .eq("tenant_id", tenant.id)
        .eq("module", BRAND_MODULE),
      supabase
        .from("social_assets")
        .select("id, storage_path, title, tags, mime_type")
        .eq("tenant_id", tenant.id)
        .eq("hidden", false)
        .like("mime_type", "image/%")
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("social_link_clicks")
        .select("link_id, clicks")
        .eq("tenant_id", tenant.id)
        .limit(20000),
    ]);
  const page = parseLinkPage(data?.body);
  const address = `${site}/links/${tenant.slug}`;
  const assets = ((assetRows ?? []) as AssetRow[]).map((asset) => ({
    ...asset,
    title: asset.title ?? "",
    tags: asset.tags ?? [],
    mimeType: asset.mime_type,
  }));
  const kits = new Map(
    ((kitRows ?? []) as { key: string; body: unknown }[]).map((row) => [
      row.key,
      parseBrandKit(row.body),
    ]),
  );
  const clicks: Record<string, number> = {};
  for (const row of (clickRows ?? []) as { link_id: string; clicks: number }[]) {
    clicks[row.link_id] = (clicks[row.link_id] ?? 0) + Number(row.clicks);
  }
  // Card pictures: recent photos, plus any a card already shows.
  const chosen = new Set(page.links.flatMap((link) => link.image_asset_id ?? []));
  const photos = assets
    .filter(
      (asset, index) =>
        chosen.has(asset.id) ||
        (index < 48 && !asset.tags.some((tag) => tag.toLowerCase().startsWith("logo"))),
    )
    .map((asset) => ({ id: asset.id, url: publicAssetUrl(asset.storage_path) }));

  return (
    <>
      <PageHeader
        title="Link in bio"
        description="One page with all your links, for the single link a profile lets you have."
      />
      <LinkEditor
        slug={tenant.slug}
        initial={page}
        address={address}
        brands={brands
          .filter((brand) => !brand.archived_at || brand.id === page.brand_id)
          .map((brand) => {
            const kit = kits.get(brand.kit_key ?? "kit") ?? null;
            const logo = brandLogoAssets(assets, kit, (asset) => asset.storage_path).onLight;
            return {
              id: brand.id,
              name: brand.name,
              main: brand.is_default,
              logoUrl: logo ? publicAssetUrl(logo.storage_path) : null,
              colors: kit ? [...new Set(kit.colors.map((color) => color.hex))] : [],
            };
          })}
        photos={photos}
        clicks={clicks}
        canEdit={canManage(role) && entitlements.canWrite}
      />
    </>
  );
}
