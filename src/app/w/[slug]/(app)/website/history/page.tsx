import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadSiteFacts, loadVersions } from "@/lib/website/data";
import { websiteAccess } from "../gate";
import { HistoryList } from "../history-list";
import { PublishBar } from "../publish-bar";

export const metadata: Metadata = { title: "History" };

/** Website → History: every version that was published, and a way to bring one back. */
export default async function WebsiteHistoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website/history`);
  if (!access.ok) return access.upsell;
  const { tenant, role } = access;
  const supabase = await createClient();
  const [facts, versions] = await Promise.all([
    loadSiteFacts(supabase, tenant.id),
    loadVersions(supabase, tenant.id),
  ]);
  // "10 Jan 2027, 3:02 pm" in the workspace's own time.
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: tenant.timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  const when = (at: string) => {
    const d = new Date(at);
    return `${date.format(d)}, ${time
      .format(d)
      .replace(/\s?AM$/, " am")
      .replace(/\s?PM$/, " pm")}`;
  };

  return (
    <>
      <PageHeader
        title="History"
        description="Every version you've published. Restoring one copies it into your draft, so you can look it over before you publish it again."
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      {versions.length === 0 ? (
        <p className="bg-card border-border text-muted-foreground font-read rounded-xl border px-4 py-8 text-center text-sm">
          Nothing published yet. Each time you press Publish, that version is kept here.
        </p>
      ) : (
        <HistoryList
          slug={tenant.slug}
          current={facts.published_version}
          versions={versions.map((v) => ({
            version: v.version,
            when: when(v.published_at),
            by: v.by,
          }))}
        />
      )}
    </>
  );
}
