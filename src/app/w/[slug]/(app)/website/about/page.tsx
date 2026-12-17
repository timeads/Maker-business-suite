import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadSiteText } from "@/lib/website/data";
import { AboutForm } from "../about-form";
import { websiteAccess } from "../gate";
import { PublishBar } from "../publish-bar";

export const metadata: Metadata = { title: "About and site text" };

/** Website → About and site text: the site's own words, saved to the draft as they're typed. */
export default async function WebsiteAboutPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website/about`);
  if (!access.ok) return access.upsell;
  const { tenant, role } = access;
  const supabase = await createClient();
  const text = await loadSiteText(supabase, tenant.id);

  return (
    <>
      <PageHeader
        title="About and site text"
        description="Your name, your story and the small print. Plain words: no formatting needed."
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      <AboutForm slug={tenant.slug} initial={text} />
    </>
  );
}
