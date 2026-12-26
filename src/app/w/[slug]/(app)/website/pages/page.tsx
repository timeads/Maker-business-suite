import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadMenu, loadPages, loadSiteFacts } from "@/lib/website/data";
import { websiteAccess } from "../gate";
import { PublishBar } from "../publish-bar";
import { siteHost } from "../site-host";
import { GivePageCards } from "./give-page";
import { giveFacts, hasPage } from "./give-page-words";
import { PagesList } from "./pages-list";
import { SetUpPages } from "./set-up-pages";

export const metadata: Metadata = { title: "Pages" };

/**
 * Website → Pages: every page of the site in header order, home first. The
 * first time it opens on a workspace with no pages, the home page is made
 * from the site's words (`website_ensure_pages`, docs/website-v2.md, §4.4)
 * by `SetUpPages` in the browser, since it writes; never while this draws.
 * A read-only workspace just sees no pages.
 */
export default async function WebsitePagesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website/pages`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const [facts, pages, menu] = await Promise.all([
    loadSiteFacts(supabase, tenant.id),
    loadPages(supabase, tenant.id),
    loadMenu(supabase, tenant.id),
  ]);
  const settingUp = pages.length === 0 && entitlements.canWrite;

  return (
    <>
      <PageHeader
        title="Pages"
        description={
          menu.ownMenu
            ? "Every page of your site. Home is always first."
            : "Every page of your site, in the order they show in the header. Home is always first."
        }
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      {settingUp ? (
        <SetUpPages slug={tenant.slug} />
      ) : (
        <>
          {entitlements.canWrite && (
            <GivePageCards
              slug={tenant.slug}
              hasClassesPage={hasPage(pages, "classes")}
              hasWorkPage={hasPage(pages, "work")}
              facts={giveFacts(pages, menu.ownMenu)}
            />
          )}
          <PagesList
            slug={tenant.slug}
            host={siteHost(facts.live_url)}
            initial={pages}
            ownMenu={menu.ownMenu}
          />
        </>
      )}
    </>
  );
}
