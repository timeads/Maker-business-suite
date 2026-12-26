import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadCategories, loadMenu, loadPages, loadPieces, loadSiteFacts } from "@/lib/website/data";
import { websiteAccess } from "../gate";
import { PublishBar } from "../publish-bar";
import { MenuScreen } from "./menu-editor";

export const metadata: Metadata = { title: "Menu" };

/**
 * Website → Menu (docs/website-menu.md): the header made automatically from
 * the pages and sections, or the menu the business arranges itself, with
 * submenus, beside the live preview of the home page. A menu's links point at
 * pages, so a site still on the one-page answer (no pages yet) is sent to
 * Website → Pages first, whose visit sets them up.
 */
export default async function WebsiteMenuPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website/menu`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const [facts, pages, menu, categories, pieces] = await Promise.all([
    loadSiteFacts(supabase, tenant.id),
    loadPages(supabase, tenant.id),
    loadMenu(supabase, tenant.id),
    loadCategories(supabase, tenant.id),
    loadPieces(supabase, tenant.id),
  ]);

  if (pages.length === 0) {
    return (
      <>
        <PageHeader
          title="Menu"
          description="The links along the top of every page of your site."
        />
        <Card>
          <CardHeader>
            <CardTitle as="h2">Your menu needs pages first</CardTitle>
            <CardDescription>
              The menu links to your pages and their sections, so it starts once your site has
              pages.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              href={`/w/${tenant.slug}/website/pages`}
              className="text-link text-body underline"
            >
              Go to Website → Pages to set them up
            </Link>
          </CardContent>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Menu" description="The links along the top of every page of your site." />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      <MenuScreen
        slug={tenant.slug}
        ownMenu={menu.ownMenu}
        items={menu.items}
        pages={pages}
        categories={categories}
        pieces={pieces}
        canWrite={entitlements.canWrite}
        previewUrl={facts.preview_url}
        settingsHref={`/w/${tenant.slug}/settings/website`}
        canSetUp={canManage(role)}
      />
    </>
  );
}
