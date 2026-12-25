import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadPages, loadSiteFacts } from "@/lib/website/data";
import { websiteAccess } from "../gate";
import { ensurePages } from "../page-actions";
import { PublishBar } from "../publish-bar";
import { PagesList } from "./pages-list";

export const metadata: Metadata = { title: "Pages" };

/** "yourname.com" from the live address, for showing page addresses. */
function siteHost(liveUrl: string | null): string {
  if (!liveUrl) return "yourname.com";
  try {
    return new URL(liveUrl).host || "yourname.com";
  } catch {
    return "yourname.com";
  }
}

/**
 * Website → Pages: every page of the site in header order, home first. The
 * first time it opens on a workspace with no pages, the home page is made
 * from the site's words (`website_ensure_pages`, docs/website-v2.md, §4.4).
 */
export default async function WebsitePagesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website/pages`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const [facts, loaded] = await Promise.all([
    loadSiteFacts(supabase, tenant.id),
    loadPages(supabase, tenant.id),
  ]);
  let pages = loaded;
  if (pages.length === 0 && entitlements.canWrite) {
    // Makes home from the site's words once (a second call just finds it). It
    // revalidates nothing, so it is safe to call while the page draws.
    const made = await ensurePages(tenant.slug);
    if ("error" in made) console.error("Website pages could not be made.");
    else pages = await loadPages(supabase, tenant.id);
  }

  return (
    <>
      <PageHeader
        title="Pages"
        description="Every page of your site, in the order they show in the header. Home is always first."
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      <PagesList slug={tenant.slug} host={siteHost(facts.live_url)} initial={pages} />
    </>
  );
}
