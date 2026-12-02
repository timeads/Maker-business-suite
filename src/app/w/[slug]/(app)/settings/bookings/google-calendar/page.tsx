import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionHeading } from "@/components/settings/section-heading";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { CalendarSyncForm } from "../../../bookings/calendar-sync-form";
import { bookingsAccess } from "../../../bookings/gate";

export const metadata: Metadata = { title: "Google Calendar" };

type Run = {
  ran_at: string | null;
  ok_at: string | null;
  problem: string;
  counts: Record<string, number>;
  due_at: string;
};

/**
 * Settings → Bookings → Google Calendar: how to connect the business's own
 * calendar, and how keeping it in step is going. The connection itself is
 * made on the Connections page; the worker does the rest.
 */
export default async function GoogleCalendarSettings({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await bookingsAccess(slug, `/w/${slug}/settings/bookings/google-calendar`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const canEdit = canManage(role) && entitlements.canWrite;

  const supabase = await createClient();
  const [{ data: connection }, { data: run }] = await Promise.all([
    // Name the columns: members can't read the whole row.
    supabase
      .from("connections")
      .select("status, display_name, metadata")
      .eq("tenant_id", tenant.id)
      .eq("provider", "google_calendar")
      .maybeSingle(),
    supabase
      .from("booking_calendar_runs")
      .select("ran_at, ok_at, problem, counts, due_at")
      .eq("tenant_id", tenant.id)
      .maybeSingle(),
  ]);
  const connected = connection?.status === "active";
  const meta = (connection?.metadata ?? {}) as Record<string, unknown>;
  const robot = typeof meta.client_email === "string" ? meta.client_email : null;
  const last = run as Run | null;
  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: tenant.timezone,
    }).format(new Date(iso));

  return (
    <>
      <SectionHeading
        back={{ href: `/w/${tenant.slug}/bookings`, label: "Bookings" }}
        title="Google Calendar"
        description="Every workshop date on your own Google Calendar, with places taken kept up to date. Cancelled dates come off by themselves."
      />

      <Card>
        <CardHeader>
          <CardTitle>Your calendar</CardTitle>
          <CardDescription>
            We write one event per date, about every fifteen minutes. Only the events we made are
            ever changed; everything else on the calendar is left alone.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {connected ? (
            <>
              <p className="flex flex-wrap items-center gap-2">
                <Badge tone="good">Connected</Badge>
                {connection?.display_name ? `To ${connection.display_name}.` : "Connected."}
              </p>
              {robot && (
                <p className="text-muted-foreground">
                  Your calendar is shared with <span className="font-medium">{robot}</span>, your
                  service account. Keep it shared with &ldquo;Make changes to events&rdquo;.
                </p>
              )}
              {last?.ran_at ? (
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
                      {(last.counts.created ?? 0) +
                        (last.counts.updated ?? 0) +
                        (last.counts.removed ?? 0) >
                      0
                        ? ` (${last.counts.created ?? 0} added, ${last.counts.updated ?? 0} changed, ${last.counts.removed ?? 0} taken off)`
                        : ""}
                      .
                    </span>
                  </p>
                )
              ) : (
                <p className="text-muted-foreground">
                  Your dates will appear within a few minutes.
                </p>
              )}
              {last?.problem && last.ok_at && (
                <p className="text-muted-foreground">
                  Last brought up to date in full {when(last.ok_at)}.
                </p>
              )}
              {canEdit && <CalendarSyncForm slug={tenant.slug} />}
            </>
          ) : (
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone="waiting">Not connected</Badge>
              <span>Follow the steps below, then your dates appear on your calendar.</span>
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Connecting it</CardTitle>
          <CardDescription>
            Google lets an app write to your calendar through a service account: a robot Google user
            of your own. If you had one for an earlier booking app, you can use it again.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
            <li>
              In Google Cloud, open IAM &amp; Admin → Service Accounts. Make a service account, or
              pick the one you already have. Make sure the Google Calendar API is switched on for
              its project (APIs &amp; Services → Library).
            </li>
            <li>
              Copy the service account&apos;s email address. In Google Calendar, open your
              calendar&apos;s Settings and sharing, add that address under &ldquo;Share with
              specific people&rdquo; and choose &ldquo;Make changes to events&rdquo;.
            </li>
            <li>
              Back on the service account, open Keys → Add key → Create new key → JSON. A file
              downloads.
            </li>
            <li>
              Under{" "}
              <Link href={`/w/${tenant.slug}/connections`} className="underline">
                Connections
              </Link>
              , connect Google Calendar: paste everything in that file, and the calendar id (in the
              calendar&apos;s Settings and sharing, under Integrate calendar). Then you can delete
              the file.
            </li>
          </ol>
        </CardContent>
      </Card>
    </>
  );
}
