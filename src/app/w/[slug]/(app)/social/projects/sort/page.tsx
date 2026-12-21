import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import {
  GAPS,
  gapOf,
  groupByTime,
  nearbyProject,
  projectSpans,
  spanWords,
} from "@/lib/social/photo-groups";
import { publicAssetUrl } from "@/lib/social/worker";
import { createClient } from "@/lib/supabase/server";
import { socialAccess } from "../../gate";
import { SortPhotos, type SortGroup } from "./sort-photos";

export const metadata: Metadata = { title: "Sort your photos" };

const SHOWN = 30;

type AssetRow = {
  id: string;
  project_id: string | null;
  storage_path: string;
  mime_type: string;
  taken_at: string | null;
  created_at: string;
  source_ref: string | null;
};

/**
 * Social → Projects → Sort your photos: loose photos and videos grouped by
 * when they were taken. A person names each group (or has Claude suggest
 * names) and files it as a new project or into one already there.
 */
export default async function SortPhotosPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ gap?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const access = await socialAccess(slug, `/w/${slug}/social/projects/sort`);
  if (!access.ok) return access.upsell;
  const { tenant, entitlements } = access;
  const gap = gapOf(query.gap);
  const gapHours = GAPS[gap].hours;
  const supabase = await createClient();

  // Supabase hands back 1,000 rows at most: the loose ones and the filed ones are asked apart.
  const media = (filed: boolean) => {
    const q = supabase
      .from("social_assets")
      .select("id, project_id, storage_path, mime_type, taken_at, created_at, source_ref")
      .eq("tenant_id", tenant.id)
      .eq("hidden", false)
      .is("design", null)
      .or("mime_type.like.image/*,mime_type.like.video/*");
    return (filed ? q.not("project_id", "is", null) : q.is("project_id", null))
      .order("created_at", { ascending: false })
      .limit(1000);
  };
  const [{ data: looseRows }, { data: filedRows }, { data: projects }] = await Promise.all([
    media(false),
    media(true),
    supabase
      .from("social_projects")
      .select("id, name, archived_at")
      .eq("tenant_id", tenant.id)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  const notReel = (row: AssetRow) => !(row.source_ref ?? "").startsWith("reel:");
  const loose = ((looseRows ?? []) as AssetRow[]).filter(notReel);
  const filed = ((filedRows ?? []) as AssetRow[]).filter(notReel);
  const at = (row: AssetRow) => row.taken_at ?? row.created_at;
  const byId = new Map(loose.map((row) => [row.id, row]));
  const open = (projects ?? []).filter((p) => !p.archived_at) as { id: string; name: string }[];
  const spans = projectSpans(
    open,
    filed.map((row) => ({ project_id: row.project_id as string, at: at(row) })),
  );

  const all = groupByTime(
    loose.map((row) => ({ id: row.id, at: at(row) })),
    gapHours,
  );
  const groups: SortGroup[] = all.slice(0, SHOWN).map((group, index) => {
    const near = nearbyProject(group, spans, gapHours);
    return {
      key: `${group.from}-${group.ids[0]}-${index}`,
      when: spanWords(group.from, group.to, tenant.timezone),
      near: near ? { id: near.id, name: near.name } : null,
      photos: group.ids.map((id) => {
        const row = byId.get(id)!;
        return {
          id,
          url: publicAssetUrl(row.storage_path),
          video: row.mime_type.startsWith("video/"),
        };
      }),
    };
  });

  return (
    <>
      <PageHeader
        title="Sort your photos"
        description="Photos taken around the same time are grouped together. Name a group and make it a project, or add it to one you already have."
      />
      <p className="text-meta text-muted-foreground mb-4">
        <Link href={`/w/${slug}/social/projects`} className="text-link">
          ← Back to projects
        </Link>
      </p>
      <SortPhotos
        slug={slug}
        groups={groups}
        looseCount={loose.length}
        groupCount={all.length}
        gap={gap}
        gaps={Object.entries(GAPS).map(([key, value]) => ({ key, words: value.words }))}
        projects={open.map((p) => ({ id: p.id, name: p.name }))}
        canWrite={entitlements.canWrite}
      />
    </>
  );
}
