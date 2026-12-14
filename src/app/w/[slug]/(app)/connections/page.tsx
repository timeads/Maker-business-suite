import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormMessage } from "@/components/ui/form-message";
import { requireUser } from "@/lib/auth";
import { localDay } from "@/lib/bookings/slots";
import { PROVIDER_ORDER, getAdapter, isProviderKey } from "@/lib/connections/registry";
import type { ConnectionStatus, ProviderKey } from "@/lib/connections/types";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import { cn } from "@/lib/utils";
import { ConnectForm, ConnectionActions } from "./connection-forms";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = { title: "Connections" };

type ConnectionRow = {
  provider: string;
  external_account_id: string;
  display_name: string | null;
  status: ConnectionStatus;
  last_synced_at: string | null;
  last_error: string | null;
  /** Nothing secret lives here: a currency, a handle, whether a key is a test key. */
  metadata: Record<string, unknown> | null;
};

const ERRORS: Record<string, (name: string) => string> = {
  expired: () => "That connection attempt timed out. Start it again from here.",
  not_allowed: () => "Only owners and admins can manage connections.",
  read_only: () => "This workspace is read-only because its plan has ended.",
  declined: (name) => `${name} wasn't connected because the request was declined.`,
  rejected: (name) => `We couldn't confirm ${name}'s response. Try connecting again.`,
  in_use: (name) =>
    `That ${name} account is already connected to another workspace. Disconnect it there first.`,
  failed: (name) => `Something went wrong connecting ${name}. Try again in a moment.`,
};

function StatusBadge({ status }: { status: ConnectionStatus | "none" }) {
  const label =
    status === "active"
      ? "Connected"
      : status === "needs_reconnect"
        ? "Needs reconnecting"
        : "Not connected";
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-medium",
        status === "active" && "bg-primary/10 text-ochre-text",
        status === "needs_reconnect" && "bg-destructive/10 text-destructive",
        (status === "none" || status === "disconnected") && "bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

export default async function ConnectionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    connected?: string;
    error?: string;
    provider?: string;
    warning?: string;
  }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const user = await requireUser(`/w/${slug}/connections`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const { tenant, role } = ctx;
  const manager = canManage(role);
  const entitlements = await getEntitlements(tenant.id);

  const supabase = await createClient();
  const { data } = await supabase
    .from("connections")
    .select(
      "provider, external_account_id, display_name, status, last_synced_at, last_error, metadata",
    )
    .eq("tenant_id", tenant.id);
  const rows = new Map(((data as ConnectionRow[] | null) ?? []).map((row) => [row.provider, row]));

  const timeFormat = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: tenant.timezone,
  });
  const nameOf = (key: string | undefined) =>
    isProviderKey(key) ? getAdapter(key).name : "That account";

  const serverReady = Boolean(process.env.SUPABASE_SECRET_KEY);
  const today = localDay(new Date(), tenant.timezone);

  return (
    <>
      <PageHeader
        title="Connections"
        description="Link the tools you already use. You sign in with them directly — we never see your password, and you can disconnect at any time. Where a tool asks for an API key instead, we lock it away and never show it again."
      />

      {query.connected && isProviderKey(query.connected) && (
        <FormMessage kind="success">
          {query.warning
            ? `${nameOf(query.connected)} is connected, but we couldn't switch on live updates. Use Sync now, or reconnect to try again.`
            : getAdapter(query.connected).nothingToSync
              ? `${nameOf(query.connected)} is connected.`
              : `${nameOf(query.connected)} is connected. The first sync is underway.`}
        </FormMessage>
      )}
      {query.error && ERRORS[query.error] && (
        <FormMessage>{ERRORS[query.error](nameOf(query.provider))}</FormMessage>
      )}

      <div className="flex flex-col gap-4">
        {PROVIDER_ORDER.map((key: ProviderKey) => {
          const adapter = getAdapter(key);
          const row = rows.get(key);
          const status = row?.status ?? "none";
          const live = status === "active" || status === "needs_reconnect";
          const available = adapter.configured() && serverReady;
          // Not set up in this deployment and never connected here: leave it off the page.
          if (adapter.optional && !adapter.configured() && !live) return null;
          // Connected with a pasted key: no account id worth showing, nothing to sync.
          const withKey = Boolean(adapter.connectWithKey);
          const testKey = withKey && row?.metadata?.mode === "test";
          // Nothing is pulled from it, so there is no sync to show or start.
          const quiet = withKey || adapter.nothingToSync === true;
          const note = row ? (adapter.statusNote?.(row.metadata ?? {}, today) ?? null) : null;

          return (
            <Card key={key}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{adapter.name}</CardTitle>
                  <StatusBadge status={status} />
                </div>
                <CardDescription>{adapter.blurb}</CardDescription>
                {adapter.accountLink?.href.startsWith("https://") && (
                  <a
                    href={adapter.accountLink.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link w-fit text-sm underline"
                  >
                    {adapter.accountLink.label}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {live && row && (
                  <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                    <dt className="text-muted-foreground">Account</dt>
                    <dd>
                      {row.display_name ?? row.external_account_id}
                      {row.display_name && !quiet && (
                        <span className="text-muted-foreground"> ({row.external_account_id})</span>
                      )}
                    </dd>
                    {!quiet && (
                      <>
                        <dt className="text-muted-foreground">Last synced</dt>
                        <dd>
                          {row.last_synced_at
                            ? `${timeFormat.format(new Date(row.last_synced_at))}`
                            : "Not yet"}
                        </dd>
                      </>
                    )}
                  </dl>
                )}
                {live && row?.metadata?.watch_only === true && (
                  <p className="bg-teal-soft text-teal-soft-ink w-fit rounded-md px-3 py-2 text-sm font-medium">
                    Watch only: nothing in your store can be changed from here. Connect again and
                    choose the other option when you want orders marked sent or stock added.
                  </p>
                )}
                {live && note && (
                  <p
                    className={cn(
                      "w-fit rounded-md px-3 py-2 text-sm font-medium",
                      note.tone === "good" && "bg-mint-soft text-mint-ink",
                      note.tone === "waiting" && "bg-ochre-soft text-ochre-text",
                      note.tone === "bad" && "bg-brick-soft text-brick",
                    )}
                  >
                    {note.text}
                  </p>
                )}
                {live && testKey && (
                  <p className="bg-ochre-soft text-ochre-text w-fit rounded-md px-3 py-2 text-sm font-medium">
                    Test mode: labels are not real. Connect again for real ones when you&apos;re
                    ready to send parcels.
                  </p>
                )}

                {status === "needs_reconnect" && (
                  <FormMessage>
                    {withKey
                      ? `${adapter.name} stopped accepting the saved key. Paste a current one to carry on.`
                      : adapter.nothingToSync
                        ? `${adapter.name} stopped accepting our access. Reconnect to carry on.`
                        : `${adapter.name} stopped accepting our access, so its data isn't updating. Reconnect to pick up where it left off.`}
                  </FormMessage>
                )}
                {status === "active" && row?.last_error && (
                  <p className="text-muted-foreground text-sm">
                    The last sync didn&apos;t finish. We&apos;ll keep trying.
                  </p>
                )}

                {!available ? (
                  <p className="text-muted-foreground text-sm">
                    {adapter.name} isn&apos;t available in this environment yet.
                  </p>
                ) : !manager ? (
                  <p className="text-muted-foreground text-sm">
                    Only owners and admins can manage connections.
                  </p>
                ) : (
                  <>
                    {/* A connection of several logins can always take another. */}
                    {(status !== "active" || adapter.multiLogin) && entitlements.canWrite && (
                      <ConnectForm
                        slug={tenant.slug}
                        provider={key}
                        providerName={adapter.name}
                        fields={adapter.connectFields.filter((field) => !field.hidden)}
                        label={
                          status === "active" && adapter.multiLogin
                            ? `Add another ${adapter.name} account`
                            : live
                              ? `Reconnect ${adapter.name}`
                              : `Connect ${adapter.name}`
                        }
                        withKey={withKey}
                      />
                    )}
                    {live && (
                      <ConnectionActions
                        slug={tenant.slug}
                        provider={key}
                        providerName={adapter.name}
                        canSync={status === "active" && !quiet}
                        disconnectNote={
                          adapter.disconnectNote
                            ? adapter.disconnectNote
                            : withKey
                              ? "We'll forget the key. Labels you already bought stay as they are."
                              : adapter.nothingToSync
                                ? "We'll forget the permission and ask the provider to cancel it. What you've already sent stays as it is."
                                : undefined
                        }
                      />
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
