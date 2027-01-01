import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FullWindow } from "@/components/shell/full-window";
import { PanelButton } from "@/components/shell/menu-panel";
import { requireUser } from "@/lib/auth";
import { loadBrandKit, loadBrands } from "@/lib/brand/brands";
import { getEntitlements } from "@/lib/entitlements";
import { brandLogoAssets } from "@/lib/social/photo-match";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { VIDEO_SOURCES_KEY, sourcesOn, videoBrand } from "@/lib/social/reel/sources";
import { studioColors } from "@/lib/social/studio-brand";
import { STUDIO_NAME, hasStudio } from "@/lib/social/studio-files";
import { publicAssetUrl } from "@/lib/social/worker";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import { StudioFrame } from "./studio-frame";

export const metadata: Metadata = { title: "Studio" };

/**
 * Social → Studio: the workspace's video apps, live, in the whole window. A
 * recording made here goes to Assets on a person's press, through the same
 * checked upload as any other file; nothing is posted from here.
 */
export default async function StudioPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}/social/studio`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) notFound();
  const supabase = await createClient();
  const [{ data }, brands, { data: pictures }] = await Promise.all([
    supabase
      .from("configs")
      .select("body")
      .eq("tenant_id", ctx.tenant.id)
      .eq("module", SOCIAL_MODULE)
      .eq("key", VIDEO_SOURCES_KEY)
      .maybeSingle(),
    loadBrands(supabase, ctx.tenant.id),
    supabase
      .from("social_assets")
      .select("id, title, tags, mime_type, storage_path")
      .eq("tenant_id", ctx.tenant.id)
      .eq("hidden", false)
      .in("mime_type", ["image/png", "image/jpeg"])
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  if (!hasStudio(sourcesOn(data?.body))) notFound();
  const { brand, kit } = await loadBrandKit(
    supabase,
    ctx.tenant.id,
    videoBrand(data?.body, brands)?.id,
  );
  // Films are mostly dark, so the logo for dark grounds is the one to start from.
  const logo = brandLogoAssets(
    (pictures ?? []).map((row) => ({
      id: String(row.id),
      title: String(row.title ?? ""),
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      mimeType: String(row.mime_type),
      path: String(row.storage_path),
    })),
    kit,
    (asset) => asset.path,
  ).onDark;
  // A second brand never carries the main brand's tagged logo: only one its own kit names.
  const own = brand === null || brand.is_default || kit?.logo_on_light || kit?.logo_on_dark;
  const base = `/w/${ctx.tenant.slug}`;

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col pb-[57px] md:pb-0">
      <FullWindow />
      <header className="flex shrink-0 items-center gap-3 px-4 py-2">
        <PanelButton />
        <h1 className="text-title min-w-0 flex-1 truncate">Studio</h1>
        <Link href={`${base}/social/library`} className="text-link text-sm">
          Open Assets
        </Link>
      </header>
      <StudioFrame
        slug={ctx.tenant.slug}
        who={`${ctx.tenant.id}_${user.id}`}
        name={STUDIO_NAME}
        canSend={entitlements.canWrite}
        brand={{
          name: brand?.name ?? kit?.name ?? ctx.tenant.name,
          colors: kit ? studioColors(kit.colors.map((color) => color.hex)) : null,
          logoUrl: own && logo ? publicAssetUrl(logo.path) : null,
        }}
      />
    </main>
  );
}
