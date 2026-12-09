import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import { StitchDesignView } from "./view";

export const metadata: Metadata = { title: "Stitch design" };

/** A design Stitch drew, side by side with the email we make of it. */
export default async function StitchDesignPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const back = `/w/${slug}/social/emails`;
  const user = await requireUser(`/w/${slug}/emails/stitch/${id}`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social") || !entitlements.canWrite) redirect(back);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data } = await supabase
    .from("stitch_designs")
    .select("id, title, prompt, status, email_id")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", id)
    .maybeSingle();
  const design = data as {
    id: string;
    title: string;
    prompt: string;
    status: string;
    email_id: string | null;
  } | null;
  if (design?.status === "kept" && design.email_id)
    redirect(`/w/${slug}/emails/${design.email_id}`);
  if (!design || design.status !== "ready") {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <p>This design isn&apos;t ready, or it was taken off the list.</p>
        <Link href={back} className="text-link hover:underline">
          Back to emails
        </Link>
      </div>
    );
  }
  return (
    <StitchDesignView
      slug={slug}
      id={design.id}
      title={design.title || design.prompt.slice(0, 80)}
      back={back}
    />
  );
}
