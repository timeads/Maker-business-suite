import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { SectionHeading } from "@/components/settings/section-heading";
import { BOOKING_LIST_NOTICE, SENDING_PROBLEMS } from "@/lib/email-list/audience";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../../../social/gate";
import { AutoAddSwitch, CopyButton, DomainButton, SendingForm } from "./forms";

export const metadata: Metadata = { title: "Sending email" };

type Row = {
  sender_name: string;
  sender_email: string;
  reply_to: string;
  mailing_address: string;
  auto_add_bookers: boolean;
  track_opens: boolean;
  track_clicks: boolean;
  domain: string;
  dkim_host: string;
  dkim_value: string;
  return_path_host: string;
  return_path_value: string;
  dkim_verified: boolean;
  return_path_verified: boolean;
  domain_checked_at: string | null;
};

const EMPTY: Row = {
  sender_name: "",
  sender_email: "",
  reply_to: "",
  mailing_address: "",
  auto_add_bookers: false,
  track_opens: false,
  track_clicks: false,
  domain: "",
  dkim_host: "",
  dkim_value: "",
  return_path_host: "",
  return_path_value: "",
  dkim_verified: false,
  return_path_verified: false,
  domain_checked_at: null,
};

/**
 * Settings → Social & emails → Sending email: who "Your list" emails come
 * from, where replies go, the postal address the law asks for, the sending
 * domain's DNS records, tracking, and "Add people who book to my list".
 * Owners and admins change it; teammates with Social see how it's set.
 */
export default async function SendingSettings({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await socialAccess(slug, `/w/${slug}/settings/social/sending`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const manager = canManage(role);
  const canEdit = manager && entitlements.canWrite;
  const supabase = await createClient();

  const [{ data }, { data: problem }, earlier] = await Promise.all([
    supabase
      .from("email_list_settings")
      .select(
        "sender_name, sender_email, reply_to, mailing_address, auto_add_bookers, track_opens, track_clicks, domain, dkim_host, dkim_value, return_path_host, return_path_value, dkim_verified, return_path_verified, domain_checked_at",
      )
      .eq("tenant_id", tenant.id)
      .maybeSingle(),
    supabase.rpc("email_sending_problem", { p_tenant_id: tenant.id }),
    canEdit
      ? supabase
          .rpc("email_list_backfill_count", { p_tenant_id: tenant.id })
          .then(({ data: count }) => (typeof count === "number" ? count : 0))
      : Promise.resolve(0),
  ]);
  const s: Row = { ...EMPTY, ...((data as Partial<Row> | null) ?? {}) };
  const senderDomain = s.sender_email.split("@")[1] ?? "";
  const hasRecords = Boolean(s.domain && s.domain === senderDomain && s.dkim_host);
  const verified = hasRecords && s.dkim_verified && s.return_path_verified;
  const problemWords = typeof problem === "string" ? SENDING_PROBLEMS[problem] : undefined;
  const checkedAt = s.domain_checked_at
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: tenant.timezone,
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(s.domain_checked_at))
    : null;
  const records = [
    {
      type: "TXT",
      what: "DKIM",
      host: s.dkim_host,
      value: s.dkim_value,
      ok: s.dkim_verified,
    },
    {
      type: "CNAME",
      what: "Return-Path",
      host: s.return_path_host,
      value: s.return_path_value,
      ok: s.return_path_verified,
    },
  ];

  return (
    <>
      <SectionHeading
        back={{ href: `/w/${tenant.slug}/social/emails/list`, label: "Your list" }}
        title="Sending email"
        description="Who the emails to your list come from, where replies go, and setting up your domain so they land in inboxes."
      />

      <Card>
        <CardHeader>
          <CardTitle>Ready to send?</CardTitle>
          <CardDescription>
            {problemWords ? (
              <>One thing left before your first email to your list: {problemWords}</>
            ) : (
              "Everything's in place. Emails to your list can go from your own address."
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Badge tone={problemWords ? "waiting" : "good"}>
            {problemWords ? "Not ready yet" : "Ready"}
          </Badge>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Who it&apos;s from</CardTitle>
          <CardDescription>
            Emails go from your own address, so they look like they come from you, because they do.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canEdit ? (
            <SendingForm
              slug={tenant.slug}
              settings={{
                sender_name: s.sender_name,
                sender_email: s.sender_email,
                reply_to: s.reply_to,
                mailing_address: s.mailing_address,
                track_opens: s.track_opens,
                track_clicks: s.track_clicks,
              }}
            />
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted-foreground">From</dt>
              <dd className="font-read">
                {s.sender_email
                  ? `${s.sender_name ? `${s.sender_name} ` : ""}<${s.sender_email}>`
                  : "Not set yet"}
              </dd>
              <dt className="text-muted-foreground">Replies go to</dt>
              <dd className="font-read">{s.reply_to || s.sender_email || "Not set yet"}</dd>
              <dt className="text-muted-foreground">Postal address</dt>
              <dd className="font-read whitespace-pre-line">
                {s.mailing_address || "Not set yet"}
              </dd>
              <dt className="text-muted-foreground">Tracking</dt>
              <dd>
                {[s.track_opens && "opens", s.track_clicks && "clicks"]
                  .filter(Boolean)
                  .join(" and ") || "Off"}
              </dd>
              <dd className="text-muted-foreground col-span-2 text-xs">
                An owner or admin can change these.
              </dd>
            </dl>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your sending domain</CardTitle>
          <CardDescription>
            Two DNS records show inbox providers that we&apos;re allowed to send for{" "}
            {senderDomain ? <strong>{senderDomain}</strong> : "your domain"}. They don&apos;t touch
            your domain&apos;s MX records or email forwarding, so the email you get now keeps
            arriving just as it does.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!s.sender_email ? (
            <p className="text-muted-foreground text-sm">
              Save the address your emails come from first.
            </p>
          ) : !hasRecords ? (
            canEdit ? (
              <>
                <p className="text-sm">
                  We&apos;ll get two records ready for <strong>{senderDomain}</strong>. You add them
                  where your domain&apos;s DNS is kept (your domain company, or Cloudflare).
                </p>
                <DomainButton slug={tenant.slug} kind="set-up" />
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                Not set up yet. An owner or admin can set it up.
              </p>
            )
          ) : (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={verified ? "good" : "waiting"}>
                  {verified ? "Verified" : "Waiting for the records"}
                </Badge>
                {checkedAt && (
                  <span className="text-muted-foreground text-xs">Last checked {checkedAt}</span>
                )}
              </p>
              <TableScroll>
                <Table>
                  <thead>
                    <tr>
                      <Th>Type</Th>
                      <Th>Name / Host</Th>
                      <Th>Value</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((record) => (
                      <tr key={record.type}>
                        <Td>
                          <span className="font-semibold">{record.type}</span>
                          <span className="text-muted-foreground block text-xs">{record.what}</span>
                        </Td>
                        <Td>
                          <div className="flex items-start gap-1">
                            <code className="text-xs break-all">{record.host}</code>
                            <CopyButton value={record.host} label={`${record.what} name`} />
                          </div>
                        </Td>
                        <Td className="max-w-md">
                          <div className="flex items-start gap-1">
                            <code className="line-clamp-3 text-xs break-all">{record.value}</code>
                            <CopyButton value={record.value} label={`${record.what} value`} />
                          </div>
                        </Td>
                        <Td>
                          <Badge tone={record.ok ? "good" : "waiting"}>
                            {record.ok ? "Found" : "Not found yet"}
                          </Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </TableScroll>
              <p className="text-muted-foreground text-xs">
                Some DNS screens add your domain to the name by themselves. If yours does, paste
                only the part before .{s.domain}. Changes can take a few minutes, sometimes a few
                hours, to show.
              </p>
              {canEdit && <DomainButton slug={tenant.slug} kind="check" />}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Add people who book to my list</CardTitle>
          <CardDescription>
            When it&apos;s on, our booking pages say &ldquo;{BOOKING_LIST_NOTICE}&rdquo; under the
            booking form, and people who book online or through Eventbrite join your list. Anyone
            who unsubscribed, bounced or marked you as spam is never added back.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canEdit ? (
            <AutoAddSwitch slug={tenant.slug} on={s.auto_add_bookers} earlier={earlier} />
          ) : (
            <p className="text-muted-foreground text-sm">
              {s.auto_add_bookers ? "It's on." : "It's off."} An owner or admin can change this.
            </p>
          )}
        </CardContent>
      </Card>

      <p className="text-muted-foreground text-sm">
        Who&apos;s on your list, and adding people, is on{" "}
        <Link href={`/w/${tenant.slug}/social/emails/list`} className="text-link hover:underline">
          Your list
        </Link>
        .
      </p>
    </>
  );
}
