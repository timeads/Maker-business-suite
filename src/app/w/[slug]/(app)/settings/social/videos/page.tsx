import type { Metadata } from "next";
import Link from "next/link";
import { SectionHeading } from "@/components/settings/section-heading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { loadBrands } from "@/lib/brand/brands";
import { AUTOPILOT_KEY, autopilotFor, parseAutopilot } from "@/lib/social/reel/autopilot";
import { tiktokAudited } from "@/lib/social/tiktok-options";
import {
  VIDEO_SOURCES,
  VIDEO_SOURCES_KEY,
  sourcesOn,
  videoBrands,
} from "@/lib/social/reel/sources";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../../../social/gate";
import { AutopilotForm, VideoSourcesForm } from "../../../social/reel-forms";

export const metadata: Metadata = { title: "Videos from apps" };

/**
 * Settings → Social & emails → Videos from apps: which apps this workspace
 * can make videos from (owners and admins change it), and whether Claude makes
 * them by itself for a brand (an owner only). Everyone can see how it is set.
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
  const [{ data: configs }, brands, { data: accounts }] = await Promise.all([
    supabase
      .from("configs")
      .select("key, body")
      .eq("tenant_id", tenant.id)
      .eq("module", SOCIAL_MODULE)
      .in("key", [VIDEO_SOURCES_KEY, AUTOPILOT_KEY]),
    loadBrands(supabase, tenant.id),
    supabase
      .from("social_accounts")
      .select("brand_id")
      .eq("tenant_id", tenant.id)
      .eq("active", true)
      .in("network", ["instagram", "facebook", "tiktok"]),
  ]);
  const saved = (key: string) => configs?.find((c) => c.key === key)?.body;
  const on = sourcesOn(saved(VIDEO_SOURCES_KEY));
  const autopilot = parseAutopilot(saved(AUTOPILOT_KEY));
  const live = brands.filter((b) => !b.archived_at);
  const connected = new Set((accounts ?? []).map((a) => a.brand_id as string));
  const theirs = videoBrands(saved(VIDEO_SOURCES_KEY), brands);
  const going = theirs.filter((b) => autopilotFor(autopilot, b.id).on);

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
              brands={live.map(({ id, name }) => ({
                id,
                name,
                on: theirs.some((b) => b.id === id),
              }))}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {on.length > 0 ? `Switched on: ${on.map((s) => s.name).join(", ")}.` : "None yet."}
              {on.length > 0 && theirs.length < live.length
                ? ` For ${theirs.map((b) => b.name).join(", ")}.`
                : ""}{" "}
              An owner or admin can change this.
            </p>
          )}
        </CardContent>
      </Card>
      {on.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Videos Claude makes for you</CardTitle>
            <CardDescription>
              Claude picks the app, the sound and the scene, films it, writes the words and has it
              checked. If a check finds something, it tries again up to twice. Then it waits for
              you.
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-border flex flex-col divide-y">
            {role === "owner" && entitlements.canWrite ? (
              theirs.map((brand) => (
                <div key={brand.id} className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0">
                  {!connected.has(brand.id) && (
                    <p className="bg-note rounded-sm px-3 py-2 text-sm">
                      {brand.name} has no Instagram, Facebook or TikTok account in use yet, so
                      nothing will be made for it until you{" "}
                      <Link
                        href={`/w/${tenant.slug}/settings/social/accounts`}
                        className="text-link"
                      >
                        connect one
                      </Link>
                      .
                    </p>
                  )}
                  <AutopilotForm
                    slug={tenant.slug}
                    brand={{ id: brand.id, name: brand.name }}
                    sources={on.map(({ id, name, presets }) => ({ id, name, presets }))}
                    value={autopilotFor(autopilot, brand.id)}
                    tiktokOpen={tiktokAudited()}
                  />
                </div>
              ))
            ) : (
              <p className="text-muted-foreground text-sm">
                {going.length > 0
                  ? `Switched on for ${going.map((b) => b.name).join(", ")}.`
                  : "Switched off."}{" "}
                Only an owner can change this.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
