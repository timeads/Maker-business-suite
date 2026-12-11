import type { SupabaseClient } from "@supabase/supabase-js";
import type { LinkViewItem } from "@/components/social/link-page-view";
import { BRAND_MODULE, parseBrandKit } from "../brand/kit";
import { moduleOpen } from "../module-access";
import { getAdminClient, withTenant, type TenantScope } from "../supabase/admin";
import { brandLogoAssets } from "./photo-match";
import { LINKS_KEY, SOCIAL_MODULE, parseLinkPage, type LinkPage } from "./plan";
import { publicAssetUrl } from "./worker";

export type PublicLinkPage = {
  tenantId: string;
  name: string;
  page: LinkPage;
  /** The links that are switched on, in order, with their cards' pictures. */
  items: LinkViewItem[];
  logoUrl: string | null;
  /** The first photo of each recent post, newest first. */
  photos: string[];
};

type Scope = TenantScope;

type AssetRow = {
  id: string;
  storage_path: string;
  title: string | null;
  tags: string[] | null;
  mime_type: string;
};

/**
 * The brand's logo for the page: the one its kit names, else the picture
 * tagged as the logo, exactly as emails and slips find it. Our own storage only.
 */
async function brandLogo(scope: Scope, kitKey: string): Promise<string | null> {
  const { data: config } = await scope
    .select("configs", "body")
    .eq("module", BRAND_MODULE)
    .eq("key", kitKey)
    .maybeSingle();
  const kit = parseBrandKit((config as { body?: unknown } | null)?.body);
  const { data } = await scope
    .select("social_assets", "id, storage_path, title, tags, mime_type")
    .like("mime_type", "image/%")
    .order("created_at", { ascending: false })
    .limit(500);
  const assets = ((data ?? []) as unknown as AssetRow[]).map((asset) => ({
    ...asset,
    title: asset.title ?? "",
    tags: asset.tags ?? [],
    mimeType: asset.mime_type,
  }));
  const logo = brandLogoAssets(assets, kit, (asset) => asset.storage_path).onLight;
  return logo ? publicAssetUrl(logo.storage_path) : null;
}

/** Card pictures by asset id, from the workspace's own photos. */
async function pictures(scope: Scope, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data } = await scope
    .select("social_assets", "id, storage_path, mime_type")
    .in("id", ids)
    .like("mime_type", "image/%");
  return new Map(
    ((data ?? []) as unknown as AssetRow[]).map((asset) => [
      asset.id,
      publicAssetUrl(asset.storage_path),
    ]),
  );
}

/** The links as the page draws them: switched on, with their cards' pictures. */
export function viewItems(
  page: LinkPage,
  pictureOf: (id: string) => string | null,
): LinkViewItem[] {
  return page.links
    .filter((link) => link.on)
    .map((link) => ({
      id: link.id,
      kind: link.kind,
      label: link.label,
      description: link.kind === "card" ? link.description : "",
      imageUrl: link.kind === "card" && link.image_asset_id ? pictureOf(link.image_asset_id) : null,
    }));
}

async function tenantFor(slug: string, admin: SupabaseClient) {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const { data: tenant } = await admin
    .from("tenants")
    .select("id, name")
    .eq("slug", slug)
    .maybeSingle();
  if (!tenant || !(await moduleOpen(tenant.id as string, "social", admin))) return null;
  return tenant as { id: string; name: string };
}

async function publishedPage(scope: Scope): Promise<LinkPage | null> {
  const { data: config } = await scope
    .select("configs", "body")
    .eq("module", SOCIAL_MODULE)
    .eq("key", LINKS_KEY)
    .maybeSingle();
  const page = parseLinkPage((config as { body?: unknown } | null)?.body);
  return page.published ? page : null;
}

/**
 * A workspace's public link page, or null when there's no such workspace,
 * Social isn't on its plan, or the page isn't published. The page has no
 * database access of its own: it reads through here, naming the workspace.
 */
export async function getPublicLinkPage(
  slug: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<PublicLinkPage | null> {
  const tenant = await tenantFor(slug, admin);
  if (!tenant) return null;
  return withTenant(
    tenant.id,
    async (scope) => {
      const page = await publishedPage(scope);
      if (!page) return null;
      // A page for one of several brands is headed by that brand and shows its posts.
      const { data: brandRows } = await scope.select("brands", "id, name, is_default, kit_key");
      const brands = (brandRows ?? []) as unknown as {
        id: string;
        name: string;
        is_default: boolean;
        kit_key: string | null;
      }[];
      const brand =
        (page.brand_id && brands.find((b) => b.id === page.brand_id)) ||
        brands.find((b) => b.is_default) ||
        null;
      const named = page.brand_id ? brand : null;
      let photos: string[] = [];
      if (page.show_posts) {
        const recent = scope
          .select("social_posts", "asset_id")
          .eq("status", "published")
          .not("asset_id", "is", null);
        const { data: posts } = await (named ? recent.eq("brand_id", named.id) : recent)
          .order("published_at", { ascending: false })
          .limit(9);
        const ids = ((posts ?? []) as unknown as { asset_id: string }[]).map((p) => p.asset_id);
        const found = await pictures(scope, ids);
        photos = ids.flatMap((id) => (found.has(id) ? [found.get(id)!] : []));
      }
      const cards = await pictures(
        scope,
        page.links.flatMap((link) =>
          link.on && link.kind === "card" && link.image_asset_id ? [link.image_asset_id] : [],
        ),
      );
      return {
        tenantId: tenant.id,
        name: page.heading || (named && !named.is_default ? named.name : tenant.name),
        page,
        items: viewItems(page, (id) => cards.get(id) ?? null),
        logoUrl: page.show_logo ? await brandLogo(scope, brand?.kit_key ?? "kit") : null,
        photos,
      };
    },
    admin,
  );
}

/**
 * Where a tap on a link of a published page goes, after counting it. Null
 * when the page, or the link, isn't there or is switched off: the address is
 * always the one the workspace saved (https only), never one from the visitor.
 */
export async function followPublicLink(
  slug: string,
  linkId: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<string | null> {
  if (!/^[a-z0-9-]{1,40}$/.test(linkId)) return null;
  const tenant = await tenantFor(slug, admin);
  if (!tenant) return null;
  const page = await withTenant(tenant.id, publishedPage, admin);
  const link = page?.links.find((l) => l.id === linkId && l.on);
  if (!link || !/^https:\/\/[^\s<>"']+$/.test(link.url)) return null;
  const { error } = await admin.rpc("record_link_click", {
    p_tenant_id: tenant.id,
    p_link_id: link.id,
  });
  // A count that didn't land never stops the visitor.
  if (error) console.error(`A link tap wasn't counted: ${error.message}`);
  return link.url;
}
