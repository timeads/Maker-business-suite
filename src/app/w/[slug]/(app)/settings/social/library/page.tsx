import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionHeading } from "@/components/settings/section-heading";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../../../social/gate";
import { LibraryImporter } from "./importer";

export const metadata: Metadata = { title: "Bring your library across" };

type Counts = { filed?: number; folders_made?: number; projects_made?: number };

/**
 * Settings → Social & emails → Bring your library across: photos and videos from another app,
 * from a list of files (docs/social-import.md). Owners and admins only.
 */
export default async function LibraryImportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await socialAccess(slug, `/w/${slug}/settings/social/library`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  if (!canManage(role)) notFound();

  const supabase = await createClient();
  const { data: past } = await supabase
    .from("social_library_imports")
    .select("counts, created_at")
    .eq("tenant_id", tenant.id)
    .order("created_at", { ascending: false })
    .limit(500);
  // One row per batch: shown as a total per day.
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tenant.timezone, dateStyle: "medium" });
  const byDay = new Map<string, { files: number; folders: number; projects: number }>();
  for (const row of past ?? []) {
    const counts = (row.counts ?? {}) as Counts;
    const key = day.format(new Date(row.created_at as string));
    const entry = byDay.get(key) ?? { files: 0, folders: 0, projects: 0 };
    entry.files += counts.filed ?? 0;
    entry.folders += counts.folders_made ?? 0;
    entry.projects += counts.projects_made ?? 0;
    byDay.set(key, entry);
  }

  return (
    <>
      <SectionHeading
        back={{ href: `/w/${tenant.slug}/social/library`, label: "Social" }}
        title="Bring your library across"
        description="Photos and videos from the app you used before, with their tags, folders and projects."
      />
      <Card>
        <CardHeader>
          <CardTitle>Bring in your files</CardTitle>
          <CardDescription>
            Pick your list of files (a CSV; the guide below says how to make one). You&apos;ll see
            what it would bring before anything is saved. Your browser fetches each file from its
            address and adds it the way any upload is added, a few at a time. You can pause, close
            this page and come back: whatever is already here is skipped.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {entitlements.canWrite ? (
            <LibraryImporter slug={tenant.slug} timeZone={tenant.timezone} />
          ) : (
            <p className="text-muted-foreground text-sm">
              This workspace is read-only because its plan has ended. Pick a plan to bring files in.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What the list needs</CardTitle>
          <CardDescription>
            One row per file, with the column names on the first line. Capitals and spaces in the
            names don&apos;t matter, and columns we don&apos;t know are ignored. The full guide,
            with a query that makes the list from the Content Hub&apos;s database, is
            docs/social-import.md.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="font-read flex flex-col gap-1 text-sm">
            <li>
              <span className="font-mono text-xs">source_id</span> (needed): the file&apos;s id in
              the old app. It&apos;s how a second run knows what&apos;s already here.
            </li>
            <li>
              <span className="font-mono text-xs">url</span> (needed): the file&apos;s https
              address.
            </li>
            <li>
              <span className="font-mono text-xs">file_name</span>,{" "}
              <span className="font-mono text-xs">kind</span> (image or video),{" "}
              <span className="font-mono text-xs">size_bytes</span>,{" "}
              <span className="font-mono text-xs">tags</span> (split by | or ,),{" "}
              <span className="font-mono text-xs">folder</span>,{" "}
              <span className="font-mono text-xs">created_at</span>,{" "}
              <span className="font-mono text-xs">taken_at</span>.
            </li>
            <li>
              For projects: <span className="font-mono text-xs">project</span>,{" "}
              <span className="font-mono text-xs">project_source_id</span>,{" "}
              <span className="font-mono text-xs">project_kind</span>,{" "}
              <span className="font-mono text-xs">project_status</span>,{" "}
              <span className="font-mono text-xs">project_note</span>,{" "}
              <span className="font-mono text-xs">project_role</span> (process, finished or artwork)
              and <span className="font-mono text-xs">project_position</span>.
            </li>
            <li className="text-muted-foreground">
              Photos are JPEG or PNG up to 8 MB, videos MP4 or MOV up to 50 MB. When a photo says
              when it was taken, that wins; otherwise the list&apos;s taken time, then when it was
              added to the old app.
            </li>
          </ul>
        </CardContent>
      </Card>

      {byDay.size > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>What&apos;s been brought in</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-border flex flex-col divide-y text-sm">
              {[...byDay].map(([when, entry]) => (
                <li key={when} className="flex flex-wrap gap-x-4 gap-y-1 py-2">
                  <span className="w-36 font-semibold">{when}</span>
                  <span className="font-read min-w-0 flex-1">
                    {entry.files.toLocaleString("en-US")} files
                    {entry.folders > 0 && `, ${entry.folders} new folders`}
                    {entry.projects > 0 && `, ${entry.projects} new projects`}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
