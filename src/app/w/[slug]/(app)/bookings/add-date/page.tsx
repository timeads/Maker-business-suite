import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { AddDateAnywhere } from "../forms";
import { bookingsAccess } from "../gate";

export const metadata: Metadata = { title: "Add a date" };

/**
 * Bookings → Add a date: a class put on the calendar without first finding
 * its workshop's page. `?private=1` starts with "Private" ticked, for a
 * private class nobody can book online.
 */
export default async function AddDatePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ private?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const access = await bookingsAccess(slug, `/w/${slug}/bookings/add-date`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  if (!(canManage(role) && entitlements.canWrite)) notFound();
  const base = `/w/${tenant.slug}/bookings`;
  const supabase = await createClient();
  const { data } = await supabase
    .from("services")
    .select("id, name, capacity, active")
    .eq("tenant_id", tenant.id)
    .eq("kind", "workshop")
    .order("active", { ascending: false })
    .order("name");
  const workshops = (data ?? []) as {
    id: string;
    name: string;
    capacity: number;
    active: boolean;
  }[];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: `${base}/calendar`, label: "Calendar" }}
        title="Add a date"
        description="Put a class on the calendar. Tick Private for a private class: it stays off your booking page and product page, and you add the people yourself."
      />
      <Card>
        <CardHeader>
          <CardTitle as="h3">The class</CardTitle>
          <CardDescription>
            {workshops.length === 0 ? (
              <>
                You don&apos;t have a workshop yet.{" "}
                <Link href={`${base}/services`} className="text-link">
                  Add one under Workshops &amp; dates
                </Link>{" "}
                first.
              </>
            ) : (
              "Once it's added, open the date from the calendar to add the people coming."
            )}
          </CardDescription>
        </CardHeader>
        {workshops.length > 0 && (
          <CardContent>
            <AddDateAnywhere
              slug={tenant.slug}
              timezone={tenant.timezone}
              workshops={workshops}
              startPrivate={query.private === "1"}
            />
          </CardContent>
        )}
      </Card>
    </div>
  );
}
