import type { Metadata } from "next";
import { SectionHeading } from "@/components/settings/section-heading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { VIDEO_SOURCES, VIDEO_SOURCES_KEY, sourcesOn } from "@/lib/social/reel/sources";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../../../social/gate";
import { VideoSourcesForm } from "../../../social/reel-forms";

export const metadata: Metadata = { title: "Videos from apps" };

/**
 * Settings → Social & emails → Videos from apps: which apps this workspace
 * can make videos from. Owners and admins change it; everyone can see it.
 */
export default async function VideoSourcesSettings({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await socialAccess(slug, `/w/${slug}/settings/social/videos`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const { data } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", tenant.id)
    .eq("module", SOCIAL_MODULE)
    .eq("key", VIDEO_SOURCES_KEY)
    .maybeSingle();
  const on = sourcesOn(data?.body);

  return (
    <>
      <SectionHeading
        back={{ href: `/w/${tenant.slug}/social/videos`, label: "Social" }}
        title="Videos from apps"
        description="Apps that make their own pictures and sound, filmed into short videos for you to post."
      />
      <Card>
        <CardHeader>
          <CardTitle>Your apps</CardTitle>
          <CardDescription>
            Switch one on and Videos appears in Social&apos;s menu. Each video arrives as a draft;
            nothing is posted by itself.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canManage(role) && entitlements.canWrite ? (
            <VideoSourcesForm
              slug={tenant.slug}
              sources={VIDEO_SOURCES.map(({ id, name, about }) => ({ id, name, about }))}
              on={on.map((s) => s.id)}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {on.length > 0 ? `Switched on: ${on.map((s) => s.name).join(", ")}.` : "None yet."} An
              owner or admin can change this.
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
