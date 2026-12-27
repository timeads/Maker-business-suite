import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import {
  loadCategories,
  loadClassTypes,
  loadMenu,
  loadPages,
  loadPieces,
  loadSiteFacts,
} from "@/lib/website/data";
import { websiteAccess } from "../../gate";
import { PublishBar } from "../../publish-bar";
import { pagePath } from "../section-spots";
import { PageEditor } from "./page-editor";

export const metadata: Metadata = { title: "Page" };

/**
 * Website → Pages → one page: its settings and its sections, with the site's
 * live preview beside them (docs/website-v2.md, "App"). `?section=<id>` opens
 * that section's card (the preview's "select" lands here when it names a
 * section on another page).
 */
export default async function WebsitePageEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const { slug, id } = await params;
  const { section } = await searchParams;
  const access = await websiteAccess(slug, `/w/${slug}/website/pages/${id}`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const [facts, pages, pieces, menu, categories, classTypes] = await Promise.all([
    loadSiteFacts(supabase, tenant.id),
    loadPages(supabase, tenant.id),
    loadPieces(supabase, tenant.id),
    loadMenu(supabase, tenant.id),
    loadCategories(supabase, tenant.id),
    loadClassTypes(supabase, tenant.id),
  ]);
  const page = pages.find((one) => one.id === id);
  if (!page) notFound();
  const base = `/w/${tenant.slug}`;

  return (
    <>
      <PageHeader
        back={{ href: `${base}/website/pages`, label: "Pages" }}
        title={page.title.trim() || (page.slug === "" ? "Home" : "Untitled page")}
        description={
          page.slug === ""
            ? "Your home page. Open a section to change it; it saves by itself."
            : `The page at ${pagePath(page.slug)}. Open a section to change it; it saves by itself.`
        }
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} pagePath={pagePath(page.slug)} />
      <PageEditor
        key={page.id}
        slug={tenant.slug}
        pageId={page.id}
        initialPages={pages}
        pieces={pieces}
        categories={categories}
        classTypes={classTypes}
        previewUrl={facts.preview_url}
        settingsHref={`${base}/settings/website`}
        canSetUp={canManage(role)}
        openSection={typeof section === "string" ? section : null}
        ownMenu={menu.ownMenu}
        canWrite={entitlements.canWrite}
      />
    </>
  );
}
