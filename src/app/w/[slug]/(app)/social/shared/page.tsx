import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { publicAssetUrl } from "@/lib/social/worker";
import { createClient } from "@/lib/supabase/server";
import { socialAccess } from "../gate";
import { SharedFilingForm } from "./shared-form";

export const metadata: Metadata = { title: "Where should these go?" };

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Where a share from the phone lands: what just came in, and a choice to keep
 * it in Assets or put it under a project. The files are already in Assets
 * (tagged "shared") by the time this shows, so leaving changes nothing.
 */
export default async function SharedPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ ids?: string }>;
}) {
  const { slug } = await params;
  const { ids: raw } = await searchParams;
  const access = await socialAccess(slug, `/w/${slug}/social/shared`);
  if (!access.ok) return access.upsell;
  const { tenant } = access;
  const library = `/w/${tenant.slug}/social/library?tag=shared`;
  const ids = (raw ?? "")
    .split(",")
    .filter((id) => UUID.test(id))
    .slice(0, 20);
  if (ids.length === 0) redirect(library);

  const supabase = await createClient();
  const [{ data: files }, { data: projects }] = await Promise.all([
    supabase
      .from("social_assets")
      .select("id, storage_path, mime_type, title")
      .eq("tenant_id", tenant.id)
      .in("id", ids),
    supabase
      .from("social_projects")
      .select("id, name")
      .eq("tenant_id", tenant.id)
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  const shared = files ?? [];
  if (shared.length === 0) redirect(library);
  const count = shared.length;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Where should these go?"
        description={`${count} ${count === 1 ? "file" : "files"} from your phone, already saved in Assets.`}
      />
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8">
            {shared.map((file) => (
              <li key={file.id as string}>
                {String(file.mime_type).startsWith("video/") ? (
                  <video
                    src={publicAssetUrl(file.storage_path as string)}
                    muted
                    playsInline
                    preload="metadata"
                    className="bg-sunken aspect-square w-full rounded-md object-cover"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- a user upload on another host
                  <img
                    src={publicAssetUrl(file.storage_path as string)}
                    alt={(file.title as string) || "Shared photo"}
                    className="aspect-square w-full rounded-md object-cover"
                  />
                )}
              </li>
            ))}
          </ul>
          <SharedFilingForm
            slug={tenant.slug}
            ids={shared.map((file) => file.id as string)}
            projects={(projects ?? []).map((p) => ({ id: p.id as string, name: p.name as string }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}
