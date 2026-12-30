import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionHeading } from "@/components/settings/section-heading";
import { localClock, zoneLabel } from "@/lib/bookings/slots";
import { MICHAELS_API_KEYS_URL, keyWords } from "@/lib/michaels/key-words";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadMichaels } from "../../../stock/michaels/data";
import { MichaelsSettingsForm } from "../../../stock/michaels/forms";
import { michaelsAccess } from "../../../stock/michaels/gate";
import { WatchingBanner } from "../../../stock/michaels/watching";

export const metadata: Metadata = { title: "Michaels settings" };

export default async function MichaelsSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await michaelsAccess(slug, `/w/${slug}/settings/stock/michaels`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const michaels = await loadMichaels(await createClient(), tenant);
  const { settings } = michaels;
  const zoneName = zoneLabel(tenant.timezone, new Date()) || tenant.timezone;
  const local = (iso: string | null) => {
    if (!iso) return "";
    const c = localClock(new Date(iso), tenant.timezone);
    const hh = String(Math.floor(c.minute / 60)).padStart(2, "0");
    const mm = String(c.minute % 60).padStart(2, "0");
    return `${c.day}T${hh}:${mm}`;
  };
  const liveFromLocal = local(settings.live_from);
  const ordersFromLocal = local(settings.orders_from);
  const keyInfo = michaels.connected
    ? keyWords(michaels.key, michaels.status === "needs_reconnect")
    : null;

  return (
    <>
      <SectionHeading
        back={{ href: `/w/${tenant.slug}/stock/michaels`, label: "Michaels" }}
        title="Michaels Marketplace"
        description="Whether we look at Michaels, what each look works out, and whether stock and prices are sent."
      />
      <WatchingBanner settings={settings} timeZone={tenant.timezone} />
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Your API key</CardTitle>
            {keyInfo && <Badge tone={keyInfo.tone}>{keyInfo.label}</Badge>}
          </div>
          <CardDescription>
            {keyInfo
              ? keyInfo.note
              : "Make a key on Michaels' site, then paste it in under Connections."}{" "}
            To swap it: make a new key on Michaels&apos; site, then paste it in under Connections
            with the day you made it.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={MICHAELS_API_KEYS_URL} target="_blank" rel="noopener noreferrer">
              Open your Michaels API keys
            </a>
          </Button>
          {canManage(role) && (
            <Button asChild variant="outline">
              <Link href={`/w/${tenant.slug}/connections`}>Paste the new key in Connections</Link>
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Settings</CardTitle>
          <CardDescription>
            {michaels.connected
              ? "Changes take effect at the next look."
              : "Connect your Michaels seller account under Connections first. You can set these up in the meantime."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canManage(role) && entitlements.canWrite ? (
            <MichaelsSettingsForm
              slug={tenant.slug}
              settings={settings}
              liveFromLocal={liveFromLocal}
              ordersFromLocal={ordersFromLocal}
              zoneName={zoneName}
            />
          ) : (
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Looking at Michaels</dt>
              <dd>{settings.enabled ? "On, about once an hour" : "Off"}</dd>
              <dt className="text-muted-foreground">How it runs</dt>
              <dd>
                {settings.mode === "live" && settings.live_from
                  ? `Sends stock and prices from ${liveFromLocal.replace("T", " at ")} ${zoneName}`
                  : "Watch only: nothing is sent"}
              </dd>
              <dt className="text-muted-foreground">Michaels orders</dt>
              <dd>
                {settings.orders_from &&
                (settings.jobs.bring_in || settings.jobs.confirm || settings.jobs.tracking)
                  ? `From ${ordersFromLocal.replace("T", " at ")} ${zoneName}: ${[
                      settings.jobs.bring_in && "brought into your shop",
                      settings.jobs.confirm && "confirmed on Michaels",
                      settings.jobs.tracking && "tracking sent back",
                    ]
                      .filter(Boolean)
                      .join(", ")}`
                  : "Watched only"}
              </dd>
              <dt className="text-muted-foreground">Units held back</dt>
              <dd>{settings.units_held_back}</dd>
              <dt className="text-muted-foreground">Each look works out</dt>
              <dd>
                {[
                  settings.jobs.stock && "stock",
                  settings.jobs.prices && "prices",
                  settings.jobs.orders && "orders",
                ]
                  .filter(Boolean)
                  .join(", ") || "only the matching"}
              </dd>
              <dt className="text-muted-foreground" />
              <dd className="text-muted-foreground">An owner or admin can change these.</dd>
            </dl>
          )}
        </CardContent>
      </Card>
    </>
  );
}
