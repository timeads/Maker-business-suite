import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadClassExtras } from "@/lib/website/data";
import { ClassExtras } from "../class-extras";
import { websiteAccess } from "../gate";
import { PublishBar } from "../publish-bar";

export const metadata: Metadata = { title: "Class extras" };

/**
 * Website → Class extras: a photo and a few words more for each active
 * workshop or appointment in Bookings, shown on the site beside its dates.
 */
export default async function WebsiteClassesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/website/classes`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const hasBookings = entitlements.can("module.bookings");
  const supabase = await createClient();
  const extras = hasBookings ? await loadClassExtras(supabase, tenant.id) : [];

  return (
    <>
      <PageHeader
        title="Class extras"
        description="A photo and a little more about each of your classes, for your site. Dates, prices and places come from Bookings by themselves."
      />
      <PublishBar slug={tenant.slug} canManage={canManage(role)} />
      {!hasBookings ? (
        <p className="bg-card border-border text-muted-foreground font-read rounded-xl border px-4 py-8 text-center text-sm">
          {entitlements.onPlan("module.bookings")
            ? "Bookings isn't one of the tools you can open here, so there are no classes to show. Ask an owner or admin to add it to your tools."
            : "Your workspace doesn't use Bookings, so there are no classes to add extras to."}
        </p>
      ) : extras.length === 0 ? (
        <p className="bg-card border-border text-muted-foreground font-read rounded-xl border px-4 py-8 text-center text-sm">
          You don&apos;t have any classes on offer yet.{" "}
          <Link
            href={`/w/${tenant.slug}/bookings/services`}
            className="text-link font-semibold hover:underline"
          >
            Add one in Bookings
          </Link>{" "}
          and it shows up here.
        </p>
      ) : (
        <ClassExtras slug={tenant.slug} initial={extras} />
      )}
    </>
  );
}
