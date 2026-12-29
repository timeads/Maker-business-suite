import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FullWindow } from "@/components/shell/full-window";
import { PanelButton } from "@/components/shell/menu-panel";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { VIDEO_SOURCES_KEY, sourcesOn } from "@/lib/social/reel/sources";
import { STUDIO_NAME, hasStudio } from "@/lib/social/studio-files";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import { StudioFrame } from "./studio-frame";

export const metadata: Metadata = { title: "Studio" };

/**
 * Social → Studio: the workspace's video apps, live, in the whole window. A
 * recording made here goes to Assets on a person's press, through the same
 * checked upload as any other file; nothing is posted from here.
 */
export default async function StudioPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}/social/studio`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) notFound();
  const supabase = await createClient();
  const { data } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("module", SOCIAL_MODULE)
    .eq("key", VIDEO_SOURCES_KEY)
    .maybeSingle();
  if (!hasStudio(sourcesOn(data?.body))) notFound();
  const base = `/w/${ctx.tenant.slug}`;

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col pb-[57px] md:pb-0">
      <FullWindow />
      <header className="flex shrink-0 items-center gap-3 px-4 py-2">
        <PanelButton />
        <h1 className="text-title min-w-0 flex-1 truncate">Studio</h1>
        <Link href={`${base}/social/library`} className="text-link text-sm">
          Open Assets
        </Link>
      </header>
      <StudioFrame slug={ctx.tenant.slug} name={STUDIO_NAME} canSend={entitlements.canWrite} />
    </main>
  );
}
