import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { Stat, StatGrid } from "@/components/ui/stat";
import { whenWords } from "@/lib/email-list/schedule-time";
import { replyAddress } from "@/lib/email-list/test-send";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../../../gate";
import { loadSending, loadSessionNames } from "../load";
import { audienceWords, people, readFigures, statusBadge } from "../shared";
import { CancelCampaign } from "./cancel-button";
import { campaignProblemWords } from "@/lib/email-list/audience";

export const metadata: Metadata = { title: "Campaign" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Campaign = {
  id: string;
  subject: string;
  preview_text: string;
  audience: unknown;
  html: string;
  status: string;
  scheduled_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  canceled_at: string | null;
  from_name: string;
  from_email: string;
  reply_to: string;
  problem: string;
  recipient_count: number | null;
};

export default async function CampaignPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const access = await socialAccess(slug, `/w/${slug}/social/emails/campaigns/${id}`);
  if (!access.ok) return access.upsell;
  if (!UUID.test(id)) notFound();
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const { data } = await supabase
    .from("email_campaigns")
    .select(
      "id, subject, preview_text, audience, html, status, scheduled_at, started_at, finished_at, canceled_at, from_name, from_email, reply_to, problem, recipient_count",
    )
    .eq("tenant_id", tenant.id)
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();
  const campaign = data as Campaign;
  const started = campaign.status === "sending" || campaign.status === "sent";
  const [sending, { data: figuresRaw }, dates] = await Promise.all([
    loadSending(supabase, tenant.id),
    started
      ? supabase.rpc("email_campaign_figures", { p_tenant_id: tenant.id, p_campaign_id: id })
      : Promise.resolve({ data: null }),
    loadSessionNames(supabase, tenant.id, [campaign.audience], tenant.timezone),
  ]);
  const figures = readFigures(figuresRaw);
  const badge = statusBadge(campaign.status, campaign.scheduled_at, tenant.timezone);
  const settings = sending.settings;

  // Who it's from: fixed on the campaign once sending starts; until then, the settings now.
  const fromName = started
    ? campaign.from_name
    : settings?.sender_name.trim() || (settings?.sender_email ? tenant.name : "");
  const fromEmail = started ? campaign.from_email : (settings?.sender_email ?? "");
  const replyTo = started
    ? campaign.reply_to || campaign.from_email
    : settings
      ? replyAddress(settings)
      : "";
  const from = fromEmail ? (fromName ? `${fromName} <${fromEmail}>` : fromEmail) : "Not set yet";

  const tracking = Boolean(settings?.track_opens || settings?.track_clicks);
  const cancellable =
    canManage(role) &&
    entitlements.canWrite &&
    (campaign.status === "draft" || campaign.status === "scheduled");

  const whenLine =
    campaign.status === "scheduled" && campaign.scheduled_at
      ? `Goes out ${whenWords(campaign.scheduled_at, tenant.timezone)}`
      : campaign.status === "sent" && (campaign.finished_at ?? campaign.started_at)
        ? `Sent ${whenWords((campaign.finished_at ?? campaign.started_at)!, tenant.timezone)}`
        : campaign.status === "sending" && campaign.started_at
          ? `Started ${whenWords(campaign.started_at, tenant.timezone)}`
          : campaign.status === "canceled" && campaign.canceled_at
            ? `Canceled ${whenWords(campaign.canceled_at, tenant.timezone)}`
            : null;

  return (
    <>
      <PageHeader
        title={campaign.subject}
        eyebrow="Campaign"
        back={{ href: `/w/${tenant.slug}/social/emails/campaigns`, label: "Campaigns" }}
      >
        {cancellable && (
          <CancelCampaign
            slug={tenant.slug}
            id={campaign.id}
            scheduled={campaign.status === "scheduled"}
          />
        )}
      </PageHeader>

      <Card>
        <CardContent className="flex flex-col gap-3 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={badge.tone}>{badge.words}</Badge>
            {whenLine && <span className="text-muted-foreground text-sm">{whenLine}</span>}
          </div>
          {campaign.problem && (
            <p className="text-brick text-sm">{campaignProblemWords(campaign.problem)}</p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Who it goes to</dt>
            <dd>
              {audienceWords(campaign.audience, dates)}
              {campaign.recipient_count !== null && ` · ${people(campaign.recipient_count)}`}
            </dd>
            <dt className="text-muted-foreground">From</dt>
            <dd className="break-words">{from}</dd>
            <dt className="text-muted-foreground">Replies go to</dt>
            <dd className="break-words">{replyTo || "Not set yet"}</dd>
            {campaign.preview_text && (
              <>
                <dt className="text-muted-foreground">Preview text</dt>
                <dd className="break-words">{campaign.preview_text}</dd>
              </>
            )}
          </dl>
        </CardContent>
      </Card>

      {started && (
        <Section title="How it went" description="These fill in as inboxes answer.">
          <StatGrid cols={tracking ? 6 : 4}>
            <Stat label="Sent" value={figures.sent.toLocaleString("en-US")} />
            <Stat
              label="Delivered"
              value={figures.delivered.toLocaleString("en-US")}
              tone={figures.delivered > 0 ? "good" : null}
            />
            <Stat
              label="Bounced"
              value={figures.bounced.toLocaleString("en-US")}
              tone={figures.bounced > 0 ? "warn" : null}
              note="Addresses that didn't work. They won't be sent to again."
            />
            <Stat
              label="Unsubscribed"
              value={figures.unsubscribed.toLocaleString("en-US")}
              note={
                figures.complained > 0
                  ? `${figures.complained.toLocaleString("en-US")} marked it as spam`
                  : undefined
              }
            />
            {settings?.track_opens && (
              <Stat label="Opened" value={figures.opened.toLocaleString("en-US")} />
            )}
            {settings?.track_clicks && (
              <Stat label="Clicked" value={figures.clicked.toLocaleString("en-US")} />
            )}
          </StatGrid>
          {(figures.waiting > 0 || figures.failed > 0 || figures.unsure > 0) && (
            <p className="text-muted-foreground text-sm">
              {[
                figures.waiting > 0 && `${people(figures.waiting)} still to go`,
                figures.failed > 0 && `${people(figures.failed)} couldn't be sent to`,
                figures.unsure > 0 &&
                  `${people(figures.unsure)} we're not sure about (the mail service didn't answer)`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </Section>
      )}

      <Card>
        <CardHeader>
          <CardTitle as="h2">The email</CardTitle>
          <CardDescription>
            A copy taken when it was scheduled, so later changes to the design don&apos;t change it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {campaign.html ? (
            <iframe
              title={`${campaign.subject} preview`}
              srcDoc={campaign.html}
              sandbox=""
              loading="lazy"
              className="border-border h-[640px] w-full max-w-[680px] rounded border bg-white"
            />
          ) : (
            <p className="text-muted-foreground text-sm">No copy of the email yet.</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
