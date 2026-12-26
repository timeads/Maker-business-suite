import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadCategories, loadPages, loadPieces, loadSiteFacts } from "@/lib/website/data";
import { websiteAccess } from "./gate";
import { ImportSite } from "./import-site";
import { PiecesEditor } from "./pieces-editor";
import { showsCategories } from "./pages/category-links";
import { PublishBar } from "./publish-bar";
import { siteHost } from "./site-host";

export const metadata: Metadata = { title: "Pieces" };

/**
 * Website → Pieces: the work on the site, in its order. Edits save to the
 * draft by themselves; nothing reaches the live site until Publish.
 */
export default async function WebsitePiecesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website`);
  if (!access.ok) return access.upsell;
  const { tenant, role } = access;
  const supabase = await createClient();
  const [facts, pieces, categories, pages] = await Promise.all([
    loadSiteFacts(supabase, tenant.id),
    loadPieces(supabase, tenant.id),
    loadCategories(supabase, tenant.id),
    loadPages(supabase, tenant.id),
  ]);
  // Category addresses are shown on the page that lists them, else on /work.
  const filterPage = pages.find((page) => showsCategories(page))?.slug ?? "work";
  // "Import from my site": once, while the draft is empty and the live address is known.
  const offerImport = facts.imported_at === null && Boolean(facts.live_url) && pieces.length === 0;

  return (
    <>
      <PageHeader
        title="Pieces"
        description="The work on your site, in the order it shows. Open a piece to change it; drag it or use the arrows to move it."
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      {offerImport && <ImportSite slug={tenant.slug} siteAddress={facts.live_url} />}
      {/* An import replaces the empty list, so the editor starts again from what came in. */}
      <PiecesEditor
        key={facts.imported_at ?? "draft"}
        slug={tenant.slug}
        initial={pieces}
        categories={categories}
        host={siteHost(facts.live_url)}
        filterPage={filterPage}
      />
    </>
  );
}
