import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadPages, loadSiteExtras, loadSiteText } from "@/lib/website/data";
import { AboutForm } from "../about-form";
import { websiteAccess } from "../gate";
import { PublishBar } from "../publish-bar";

export const metadata: Metadata = { title: "Site-wide" };

/**
 * Website → Site-wide: the words every page shares (name, contact, small
 * print, search words, footer, the words on class pages), saved to the draft
 * as they're typed. Once the site has pages, the introduction, story and
 * about photo live in the home page's sections instead.
 */
export default async function WebsiteSiteWidePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website/about`);
  if (!access.ok) return access.upsell;
  const { tenant, role } = access;
  const supabase = await createClient();
  const [text, extras, pages] = await Promise.all([
    loadSiteText(supabase, tenant.id),
    loadSiteExtras(supabase, tenant.id),
    loadPages(supabase, tenant.id),
  ]);
  const home = pages.find((page) => page.slug === "") ?? null;

  return (
    <>
      <PageHeader
        title="Site-wide"
        description="The words every page of your site shares: your name, how to reach you, the small print. Plain words: no formatting needed."
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      <AboutForm
        slug={tenant.slug}
        initial={text}
        extras={extras}
        homeHref={home ? `/w/${tenant.slug}/website/pages/${home.id}` : null}
        hasPages={pages.length > 0}
      />
    </>
  );
}
