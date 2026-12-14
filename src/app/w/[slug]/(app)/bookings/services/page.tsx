import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatMoney } from "@/lib/dashboard/format";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { ServiceForm } from "../forms";
import { bookingsAccess } from "../gate";

export const metadata: Metadata = { title: "Workshops & dates" };

type ServiceRow = {
  id: string;
  kind: "workshop" | "appointment";
  name: string;
  price_cents: number;
  active: boolean;
  shop_product_id: string | null;
};

type DateRow = {
  service_id: string;
  starts_at: string;
  private: boolean;
  bookings_closed: boolean;
};

const dayWords = (instant: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(instant));

/**
 * Every workshop and appointment in one list, each with how its dates stand
 * and a way straight to adding more. A workshop sold in the shop says so:
 * its date picker reads the same dates, so a new one shows there by itself.
 */
export default async function ServicesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await bookingsAccess(slug, `/w/${slug}/bookings/services`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const canEdit = canManage(role) && entitlements.canWrite;
  const base = `/w/${tenant.slug}/bookings`;

  const supabase = await createClient();
  const [{ data: services }, { data: dates }] = await Promise.all([
    supabase
      .from("services")
      .select("id, kind, name, price_cents, active, shop_product_id")
      .eq("tenant_id", tenant.id)
      .order("name"),
    supabase
      .from("sessions")
      .select("service_id, starts_at, private, bookings_closed")
      .eq("tenant_id", tenant.id)
      .is("cancelled_at", null)
      .gt("starts_at", new Date().toISOString())
      .order("starts_at")
      .limit(2000),
  ]);
  const all = (services ?? []) as ServiceRow[];
  // Ones people can book first; hidden ones after, out of the way.
  const list = [...all.filter((s) => s.active), ...all.filter((s) => !s.active)];
  const byService = new Map<string, DateRow[]>();
  for (const d of (dates ?? []) as DateRow[]) {
    byService.set(d.service_id, [...(byService.get(d.service_id) ?? []), d]);
  }

  return (
    <>
      <PageHeader
        title="Workshops & dates"
        description="Add dates to your workshops, or set the hours for appointments."
      />

      {list.length === 0 ? (
        <Card>
          <CardContent className="text-sm">
            Nothing to book yet. Add your first workshop or appointment below.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent>
            <ul className="divide-border flex flex-col divide-y">
              {list.map((service) => {
                const ahead = byService.get(service.id) ?? [];
                const open = ahead.filter((d) => !d.private && !d.bookings_closed);
                const isWorkshop = service.kind === "workshop";
                return (
                  <li
                    key={service.id}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:gap-6"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`${base}/services/${service.id}`}
                          className="text-title-sm font-semibold hover:underline"
                        >
                          {service.name}
                        </Link>
                        {!service.active && <Badge>Hidden</Badge>}
                      </div>
                      <p className="text-muted-foreground text-sm">
                        {isWorkshop ? "Workshop" : "Appointment"} ·{" "}
                        {service.price_cents === 0
                          ? "Free"
                          : formatMoney(service.price_cents / 100, tenant.currency)}
                      </p>
                      {isWorkshop && (
                        <p className="text-sm">
                          {ahead.length === 0 ? (
                            <span className="text-ochre-text font-medium">No dates coming up</span>
                          ) : (
                            <>
                              {ahead.length === 1 ? "1 date" : `${ahead.length} dates`} coming up ·
                              next {dayWords(ahead[0].starts_at, tenant.timezone)}
                              {ahead.length > 1 &&
                                ` · last ${dayWords(ahead[ahead.length - 1].starts_at, tenant.timezone)}`}
                            </>
                          )}
                        </p>
                      )}
                      {isWorkshop && service.active && (
                        <p className="text-muted-foreground text-sm">
                          {service.shop_product_id
                            ? open.length === ahead.length
                              ? "Sold in your shop: new dates show in its date picker by themselves."
                              : `Sold in your shop: new dates show in its date picker by themselves. ${
                                  ahead.length - open.length === 1
                                    ? "1 private or closed date doesn't."
                                    : `${ahead.length - open.length} private or closed dates don't.`
                                }`
                            : "Booked on your booking page."}
                        </p>
                      )}
                      {!service.active && (
                        <p className="text-muted-foreground text-sm">
                          Hidden, so it isn&apos;t offered anywhere.
                        </p>
                      )}
                    </div>
                    <Button asChild variant="outline" size="sm" className="w-fit shrink-0">
                      <Link
                        href={`${base}/services/${service.id}${isWorkshop && canEdit ? "#add-dates" : ""}`}
                      >
                        {isWorkshop
                          ? canEdit
                            ? "Add dates"
                            : "See dates"
                          : canEdit
                            ? "Set hours"
                            : "See hours"}
                      </Link>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle>Add a workshop or appointment</CardTitle>
          </CardHeader>
          <CardContent>
            <details className="group" open={list.length === 0}>
              <summary className="text-link cursor-pointer text-sm font-medium">
                Something new to book
              </summary>
              <div className="pt-4">
                <ServiceForm slug={tenant.slug} currency={tenant.currency} />
              </div>
            </details>
          </CardContent>
        </Card>
      ) : (
        list.length === 0 && (
          <p className="text-muted-foreground text-sm">
            An owner or admin can add the first workshop or appointment.
          </p>
        )
      )}
    </>
  );
}
