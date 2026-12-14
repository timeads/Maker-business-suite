import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatMoney } from "@/lib/dashboard/format";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { ServiceForm } from "../forms";
import { bookingsAccess } from "../gate";
import { ShareWorkshopsForm } from "../shared-seats";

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
  seat_group_id: string | null;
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
      .select("service_id, starts_at, private, bookings_closed, seat_group_id")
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
  const byGroup = new Map<string, string[]>();
  for (const d of (dates ?? []) as DateRow[]) {
    byService.set(d.service_id, [...(byService.get(d.service_id) ?? []), d]);
    if (d.seat_group_id) {
      byGroup.set(d.seat_group_id, [...(byGroup.get(d.seat_group_id) ?? []), d.service_id]);
    }
  }
  const names = new Map(all.map((s) => [s.id, s.name]));
  /** Who a workshop's dates share a room with, and how many of its dates do. */
  const sharing = (serviceId: string) => {
    const ahead = byService.get(serviceId) ?? [];
    const tied = ahead.filter((d) => d.seat_group_id);
    const partners = new Set(
      tied.flatMap((d) => byGroup.get(d.seat_group_id!)!.filter((id) => id !== serviceId)),
    );
    return { tied: tied.length, of: ahead.length, with: [...partners].map((id) => names.get(id)) };
  };
  const workshops = list.filter((s) => s.kind === "workshop" && s.active);
  // The pair that last shared, and their places, as the form's starting choice.
  const lastShared = [...((dates ?? []) as DateRow[])].reverse().find((d) => d.seat_group_id);
  let start: { first: string; second: string; limit: number } | null = null;
  if (lastShared) {
    const pair = byGroup.get(lastShared.seat_group_id!) ?? [];
    const { data: group } = await supabase
      .from("session_seat_groups")
      .select("capacity")
      .eq("tenant_id", tenant.id)
      .eq("id", lastShared.seat_group_id!)
      .maybeSingle();
    if (pair.length >= 2 && pair[0] !== pair[1]) {
      start = { first: pair[0], second: pair[1], limit: (group?.capacity as number) ?? 12 };
    }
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
                      {isWorkshop &&
                        ahead.length > 0 &&
                        (() => {
                          const tie = sharing(service.id);
                          if (tie.tied === 0) return null;
                          return (
                            <p className="text-sm">
                              Shares places with {tie.with.join(" and ")} on{" "}
                              {tie.tied === tie.of
                                ? "every date"
                                : `${tie.tied} of ${tie.of} dates`}
                              .
                            </p>
                          );
                        })()}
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

      {canEdit && workshops.length >= 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Classes that share a room</CardTitle>
            <CardDescription>
              Two workshops running at the same time can share one number of places, so together
              they never go over it. This ties every coming date where they start together. Dates
              already sharing stay as they are. To share or untie one date, open it from the
              calendar.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ShareWorkshopsForm slug={tenant.slug} workshops={workshops} start={start} />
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
