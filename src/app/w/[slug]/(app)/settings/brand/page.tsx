import { SectionHeading } from "@/components/settings/section-heading";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadBrandKit, loadBrands, pickBrand } from "@/lib/brand/brands";
import { brandKitSchema } from "@/lib/brand/kit";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import { publicAssetUrl } from "@/lib/social/worker";
import { BrandKit, type LogoChoice } from "./brand-form";
import { BrandList } from "./brand-list";
import { EmailLooks } from "./email-looks";
import { MAX_LOOKS, lookPreview, looksKeyFor, parseLooks } from "@/lib/brand/email-looks";
import { BRAND_MODULE } from "@/lib/brand/kit";
import { renderDocHtml } from "@/lib/design";
import { brandLogoAssets } from "@/lib/social/photo-match";

export const metadata: Metadata = { title: "Brand kit" };

export default async function BrandKitPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ welcome?: string; brand?: string }>;
}) {
  const { slug } = await params;
  const { welcome, brand: wanted } = await searchParams;
  const user = await requireUser(`/w/${slug}/settings/brand`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const supabase = await createClient();
  const [brands, entitlements, { data: accountRows }, { data: logoRows }] = await Promise.all([
    loadBrands(supabase, ctx.tenant.id),
    getEntitlements(ctx.tenant.id),
    supabase
      .from("social_accounts")
      .select("brand_id")
      .eq("tenant_id", ctx.tenant.id)
      .eq("active", true),
    // Pictures tagged with any word holding "logo" (logo, logo-light, logo-second, ...).
    supabase
      .from("social_assets")
      .select("storage_path, title, tags, design")
      .eq("tenant_id", ctx.tenant.id)
      .eq("hidden", false)
      .like("mime_type", "image/%")
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  const logoChoices: LogoChoice[] = (
    (logoRows ?? []) as { storage_path: string; title: string | null; tags: string[] | null }[]
  )
    .filter((row) => (row.tags ?? []).some((tag) => tag.toLowerCase().includes("logo")))
    .map((row) => {
      const tags = (row.tags ?? []).filter((tag) => tag.toLowerCase().includes("logo"));
      const title = row.title?.trim() || "Untitled picture";
      return {
        path: row.storage_path,
        title: `${title} (${tags.join(", ")})`.slice(0, 120),
        url: publicAssetUrl(row.storage_path),
      };
    });
  const brand = pickBrand(brands, wanted);
  const { kit } = await loadBrandKit(supabase, ctx.tenant.id, brand?.id);
  // The brand's looks from its examples, each drawn with its example's own words for its preview.
  const { data: looksRow } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("module", BRAND_MODULE)
    .eq("key", looksKeyFor(brand?.kit_key))
    .maybeSingle();
  const pictures = (
    (logoRows ?? []) as {
      storage_path: string;
      title: string | null;
      tags: string[] | null;
      design: unknown;
    }[]
  ).map((row) => ({
    designed: row.design !== null && row.design !== undefined,
    id: row.storage_path,
    title: row.title ?? "",
    tags: row.tags ?? [],
    mimeType: "image/png",
    url: publicAssetUrl(row.storage_path),
  }));
  const found = kit ? brandLogoAssets(pictures, kit, (p) => p.id) : null;
  const logos = {
    onLight: found?.onLight?.url ?? null,
    onDark: found?.onDark?.url ?? null,
  };
  // The workspace's own latest photos stand in for the photo and products in a look's preview.
  const samplePhotos = pictures
    // Real photos only: banners and slides made in the designer carry words of their own.
    .filter((p) => !p.designed && !p.tags.some((t) => /logo/i.test(t)) && !/logo/i.test(p.title))
    .slice(0, 4)
    .map((p) => ({ url: p.url, alt: "" }));
  const products = samplePhotos.map((p) => ({
    title: "Your product",
    price: "",
    url: p.url,
    image: p.url,
  }));
  const looks = kit
    ? parseLooks(looksRow?.body).map((look) => ({
        id: look.id,
        name: look.name,
        about: look.about,
        html: renderDocHtml(lookPreview(kit, look, { logos, photo: samplePhotos[0], products })),
      }))
    : [];
  const accounts: Record<string, number> = {};
  for (const row of (accountRows ?? []) as { brand_id: string }[]) {
    accounts[row.brand_id] = (accounts[row.brand_id] ?? 0) + 1;
  }
  const many = brands.length > 1;
  const starter = brandKitSchema.parse({
    version: 1,
    name: brand?.name ?? ctx.tenant.name,
    colors: [
      { name: "ink", hex: "#1f2a2e" },
      { name: "paper", hex: "#f7f3ea" },
      { name: "accent", hex: "#c8742a" },
    ],
  });

  return (
    <div className="flex flex-col gap-5">
      <SectionHeading
        title={
          welcome && !kit
            ? `Welcome! Let's set up ${ctx.tenant.name}'s brand`
            : many && brand
              ? `Brand kit: ${brand.name}`
              : "Brand kit"
        }
        description={
          <>
            Your colors and the way you sound, kept in one place. Claude reads this before it drafts
            a post, a caption or an email for you, and your designs are drawn from it.
            {!kit && " It takes about two minutes, and you can change it any time."}
          </>
        }
      />
      <BrandKit
        key={brand?.id ?? "main"}
        slug={slug}
        brandId={brand?.id ?? null}
        kit={kit}
        starter={starter}
        canEdit={canManage(ctx.role)}
        welcome={Boolean(welcome)}
        logoChoices={logoChoices}
      />
      {kit && (
        <EmailLooks
          key={`looks-${brand?.id ?? "main"}`}
          slug={slug}
          brandId={brand?.id ?? null}
          looks={looks}
          canEdit={canManage(ctx.role)}
          max={MAX_LOOKS}
        />
      )}
      <BrandList
        slug={slug}
        brands={brands}
        current={brand?.id ?? null}
        canEdit={canManage(ctx.role)}
        limit={Math.max(1, entitlements.limit("brands"))}
        accounts={accounts}
      />
    </div>
  );
}
