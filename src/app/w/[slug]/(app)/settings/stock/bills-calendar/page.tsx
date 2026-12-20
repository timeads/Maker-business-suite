import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionHeading } from "@/components/settings/section-heading";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { BillsCalendarForm, BillsCalendarSyncForm } from "../../../stock/balances/calendar-forms";
import { ManagersOnly } from "../../../stock/balances/parts";
import { stockAccess } from "../../../stock/gate";

export const metadata: Metadata = { title: "Bills on your calendar" };

type Run = {
  calendar_id: string | null;
  ran_at: string | null;
  ok_at: string | null;
  problem: string;
  counts: Record<string, number>;
};

/**
 * Settings → Stock → Bills on your calendar: open supplier bills kept on a
 * Google Calendar of the business's own, through the Google Calendar
 * connection (the same service account Bookings uses). Owners and admins
 * only, like the balances.
 */
export default async function BillsCalendarSettings({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await stockAccess(slug, `/w/${slug}/settings/stock/bills-calendar`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const back = { href: `/w/${tenant.slug}/stock/balances`, label: "Balances" };
  if (!canManage(role)) {
    return (
      <>
        <SectionHeading back={back} title="Bills on your calendar" />
        <ManagersOnly />
      </>
    );
  }
  const canEdit = entitlements.canWrite;

  const supabase = await createClient();
  const [{ data: connection }, { data: run }] = await Promise.all([
    // Name the columns: members can't read the whole row.
    supabase
      .from("connections")
      .select("status, metadata")
      .eq("tenant_id", tenant.id)
      .eq("provider", "google_calendar")
      .maybeSingle(),
    supabase
      .from("stock_bill_calendars")
      .select("calendar_id, ran_at, ok_at, problem, counts")
      .eq("tenant_id", tenant.id)
      .maybeSingle(),
  ]);
  const connected = connection?.status === "active";
  const meta = (connection?.metadata ?? {}) as Record<string, unknown>;
  const robot = typeof meta.client_email === "string" ? meta.client_email : null;
  const last = run as Run | null;
  const calendarId = last?.calendar_id ?? "";
  const counts = last?.counts ?? {};
  const changed =
    (counts.created ?? 0) + (counts.updated ?? 0) + (counts.paid ?? 0) + (counts.removed ?? 0);
  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: tenant.timezone,
    }).format(new Date(iso));

  return (
    <>
      <SectionHeading
        back={back}
        title="Bills on your calendar"
        description="Every open supplier bill on a Google Calendar of your own, kept up to date as invoices and payments come in."
      />

      <Card>
        <CardHeader>
          <CardTitle>Your bills calendar</CardTitle>
          <CardDescription>
            One all-day event per supplier for each day a payment is due, like &ldquo;Yarn Co. due -
            $1,922.87&rdquo;. A bill due on a weekend goes on the Friday before. When a bill is
            paid, its event comes off if the day hasn&apos;t come yet, or is marked &ldquo;✓ Paid
            &rdquo; if it has, so you keep the history. We check about once an hour, and only ever
            change the events we made.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          {!connected ? (
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone="waiting">Google Calendar not connected</Badge>
              <span>
                Connect it under{" "}
                <Link href={`/w/${tenant.slug}/connections`} className="text-link underline">
                  Connections
                </Link>{" "}
                first (the same connection Bookings uses).
              </span>
            </p>
          ) : !calendarId ? (
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone="closed">Off</Badge>
              <span>Name the calendar below to start.</span>
            </p>
          ) : last?.ran_at ? (
            last.problem ? (
              <p className="flex flex-wrap items-center gap-2">
                <Badge tone="bad">Needs a look</Badge>
                <span>{last.problem}</span>
              </p>
            ) : (
              <p className="flex flex-wrap items-center gap-2">
                <Badge tone="good">Up to date</Badge>
                <span>
                  Last brought up to date {when(last.ok_at ?? last.ran_at)}
                  {changed > 0
                    ? ` (${counts.created ?? 0} added, ${counts.updated ?? 0} changed, ${counts.paid ?? 0} marked paid, ${counts.removed ?? 0} taken off)`
                    : ""}
                  .
                </span>
              </p>
            )
          ) : (
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone="open">Starting</Badge>
              <span>Your bills will appear within a minute or two.</span>
            </p>
          )}
          {connected && robot && (
            <p className="text-muted-foreground">
              Share the calendar with <span className="font-medium">{robot}</span>, your service
              account, and choose &ldquo;Make changes to events&rdquo; (in Google Calendar, the
              calendar&apos;s Settings and sharing, under Share with specific people).
            </p>
          )}
          {connected && canEdit && (
            <>
              <BillsCalendarForm slug={tenant.slug} calendarId={calendarId} />
              {calendarId && <BillsCalendarSyncForm slug={tenant.slug} />}
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
