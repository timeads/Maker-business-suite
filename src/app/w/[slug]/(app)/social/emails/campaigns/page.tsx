import type { Metadata } from "next";
import Link from "next/link";
import { SetupChecklist } from "@/components/email-list/setup-checklist";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { whenWords } from "@/lib/email-list/schedule-time";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../../gate";
import { loadSending, loadSessionNames } from "./load";
import { audienceWords, readFigures, statusBadge, type Figures } from "./shared";
import { campaignProblemWords } from "@/lib/email-list/audience";

export const metadata: Metadata = { title: "Campaigns" };

type CampaignRow = {
  id: string;
  subject: string;
  audience: unknown;
  status: string;
  scheduled_at: string | null;
  finished_at: string | null;
  started_at: string | null;
  created_at: string;
  recipient_count: number | null;
  problem: string;
};

export default async function CampaignsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await socialAccess(slug, `/w/${slug}/social/emails/campaigns`);
  if (!access.ok) return access.upsell;
  const { tenant, role } = access;
  const manager = canManage(role);
  const supabase = await createClient();
  const [{ data: rows }, sending] = await Promise.all([
    supabase
      .from("email_campaigns")
      .select(
        "id, subject, audience, status, scheduled_at, started_at, finished_at, created_at, recipient_count, problem",
      )
      .eq("tenant_id", tenant.id)
      .order("created_at", { ascending: false })
      .limit(100),
    loadSending(supabase, tenant.id),
  ]);
  const campaigns = (rows ?? []) as CampaignRow[];
  // Figures for the ones that have started (the newest 50).
  const started = campaigns.filter((c) => c.status === "sending" || c.status === "sent");
  const figures = new Map<string, Figures>();
  await Promise.all(
    started.slice(0, 50).map(async (c) => {
      const { data } = await supabase.rpc("email_campaign_figures", {
        p_tenant_id: tenant.id,
        p_campaign_id: c.id,
      });
      if (data) figures.set(c.id, readFigures(data));
    }),
  );
  const dates = await loadSessionNames(
    supabase,
    tenant.id,
    campaigns.map((c) => c.audience),
    tenant.timezone,
  );
  const ready = sending.problem === null;

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Emails you've sent to your list, or set to go later."
      >
        {manager && (
          <Button asChild variant={ready ? "default" : "outline"}>
            <Link href={`/w/${tenant.slug}/social/emails`}>Pick an email to send</Link>
          </Button>
        )}
      </PageHeader>

      {!ready && <SetupChecklist slug={tenant.slug} steps={sending.steps} canManage={manager} />}

      {campaigns.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Nothing sent yet</CardTitle>
            <CardDescription>
              {manager
                ? "Open Emails and press Send… on the one you'd like to go out. You'll see who it goes to before anything is sent."
                : "When an owner or admin sends an email to your list, it shows up here."}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardContent className="pt-4">
            <TableScroll>
              <Table data-testid="campaigns-table">
                <thead>
                  <tr>
                    <Th sticky>Subject</Th>
                    <Th>Who it goes to</Th>
                    <Th>Status</Th>
                    <Th numeric>Delivered</Th>
                    <Th numeric>Bounced</Th>
                    <Th numeric>Unsubscribed</Th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => {
                    const badge = statusBadge(c.status, c.scheduled_at, tenant.timezone);
                    const f = figures.get(c.id);
                    const when = c.finished_at ?? c.started_at;
                    return (
                      <tr key={c.id}>
                        <Td sticky>
                          <Link
                            href={`/w/${tenant.slug}/social/emails/campaigns/${c.id}`}
                            className="text-link font-semibold hover:underline"
                          >
                            {c.subject}
                          </Link>
                          {when && c.status === "sent" && (
                            <span className="text-muted-foreground text-meta block">
                              {whenWords(when, tenant.timezone)}
                            </span>
                          )}
                        </Td>
                        <Td>{audienceWords(c.audience, dates)}</Td>
                        <Td>
                          <span className="flex flex-col items-start gap-1">
                            <Badge tone={badge.tone}>{badge.words}</Badge>
                            {c.problem && (
                              <span className="text-brick text-meta">
                                {campaignProblemWords(c.problem)}
                              </span>
                            )}
                          </span>
                        </Td>
                        <Td numeric>{f ? f.delivered.toLocaleString("en-US") : "—"}</Td>
                        <Td numeric>{f ? f.bounced.toLocaleString("en-US") : "—"}</Td>
                        <Td numeric>{f ? f.unsubscribed.toLocaleString("en-US") : "—"}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </TableScroll>
          </CardContent>
        </Card>
      )}
    </>
  );
}
