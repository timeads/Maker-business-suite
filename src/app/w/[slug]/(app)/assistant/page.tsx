import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getAiUsage } from "@/lib/ai/usage";
import { previewAction } from "@/lib/assistant/action-proposals";
import { assistantSuggestions } from "@/lib/assistant/suggestions";
import { findConfig } from "@/lib/assistant/registry";
import { PageHeader } from "@/components/ui/page-header";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import { homeCards } from "@/lib/team/home";
import { nameOf, type Person } from "@/lib/messages/format";
import { previewProposal, type ProposalPreview } from "./preview";
import { Chat, ProposalCard, RestoreButton } from "./chat";

export const metadata: Metadata = { title: "Assistant" };

const SOURCES: Record<string, string> = {
  manual: "Changed by hand",
  assistant: "Assistant suggestion applied",
  restore: "Put back",
};

export default async function AssistantPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { slug } = await params;
  // A question asked from Home lands in the box, ready to send; it is never sent by itself.
  const { q } = await searchParams;
  const question = (Array.isArray(q) ? q[0] : q)?.trim().slice(0, 4000) ?? "";
  const user = await requireUser(`/w/${slug}/assistant`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const { tenant, role } = ctx;
  const entitlements = await getEntitlements(tenant.id);
  const supabase = await createClient();
  const manager = canManage(role) && entitlements.canWrite;

  const [
    usage,
    { data: pending },
    { data: versions },
    { data: pendingActions },
    { data: appliedActions },
    { data: people },
  ] = await Promise.all([
    getAiUsage(supabase, tenant.id, entitlements.limit("ai_credits")),
    supabase
      .from("config_proposals")
      .select("id, module, key, body, summary")
      .eq("tenant_id", tenant.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("config_versions")
      .select("id, module, key, version, source, note, created_at")
      .eq("tenant_id", tenant.id)
      .order("created_at", { ascending: false })
      .limit(8),
    // Read as the member: debt proposals reach owners and admins only.
    supabase
      .from("action_proposals")
      .select("id, kind, target, body, summary")
      .eq("tenant_id", tenant.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(5),
    // What was applied that isn't a setting, with the words of what changed.
    // Read as the member: a debt's history reaches owners and admins only.
    supabase
      .from("action_proposals")
      .select("id, summary, decided_by, decided_at, applied_before, applied_after")
      .eq("tenant_id", tenant.id)
      .eq("status", "applied")
      .order("decided_at", { ascending: false })
      .limit(10),
    supabase.rpc("chat_people", { p_tenant_id: tenant.id }),
  ]);
  const who = new Map(((people ?? []) as Person[]).map((p) => [p.user_id, nameOf(p)]));
  const applied = (appliedActions ?? []) as {
    id: string;
    summary: string;
    decided_by: string | null;
    decided_at: string;
    applied_before: string[] | null;
    applied_after: string[] | null;
  }[];
  const waiting = (
    await Promise.all([
      ...(pending ?? []).map((p) => previewProposal(supabase, tenant.id, p)),
      ...(pendingActions ?? []).map((p) => previewAction(supabase, tenant, p)),
    ])
  ).filter((p): p is ProposalPreview => p !== null);
  // The newest version of each setting is what's live now; only older ones can be put back.
  const live = new Set<string>();
  const history = (versions ?? []).map((v) => {
    const id = `${v.module}/${v.key}`;
    const current = !live.has(id);
    live.add(id);
    return { ...v, current, name: findConfig(v.module, v.key)?.name ?? id };
  });
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const percent = usage.limit > 0 ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 0;

  return (
    <>
      <PageHeader
        title="Assistant"
        description="Ask about your business, or ask for a change to how things are set up."
      />

      <Card>
        <CardContent className="pt-6">
          <Chat
            slug={tenant.slug}
            canApply={manager}
            ready={
              Boolean(process.env.ANTHROPIC_API_KEY && process.env.SUPABASE_SECRET_KEY) &&
              entitlements.canWrite
            }
            initialUsage={entitlements.plan ? usage.state : "exhausted"}
            initialDraft={question}
            suggestions={assistantSuggestions(homeCards(entitlements, role).tools)}
          />
        </CardContent>
      </Card>

      {waiting.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Waiting for a decision</CardTitle>
            <CardDescription>
              Suggestions that haven&apos;t been applied or dismissed.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {waiting.map((proposal) => (
              <ProposalCard
                key={proposal.id}
                slug={tenant.slug}
                proposal={proposal}
                canApply={manager}
              />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent changes</CardTitle>
          <CardDescription>
            Every change to your settings is kept, so anything can be put back.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <p className="text-muted-foreground text-sm">No changes yet.</p>
          ) : (
            <ul className="divide-border flex flex-col divide-y">
              {history.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                  <span className="font-medium">{v.name}</span>
                  <span className="text-muted-foreground flex-1">
                    {v.note ?? SOURCES[v.source as string]} · {when.format(new Date(v.created_at))}
                  </span>
                  {v.current ? (
                    <span className="text-muted-foreground">In use now</span>
                  ) : (
                    manager && <RestoreButton slug={tenant.slug} versionId={v.id as string} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {applied.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Suggestions applied</CardTitle>
            <CardDescription>
              Changes the assistant suggested that aren&apos;t settings (an expense sorted, a
              budget, a decision about a charge, a debt&apos;s details): who applied each, when, and
              what it changed. Change any of them back where it lives in Money.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-border flex flex-col divide-y">
              {applied.map((a) => (
                <li key={a.id} className="flex flex-col gap-1 py-2 text-sm">
                  <span className="font-medium">{a.summary}</span>
                  <span className="text-muted-foreground">
                    {a.decided_by ? (who.get(a.decided_by) ?? "Someone on the team") : "Someone"} ·{" "}
                    {when.format(new Date(a.decided_at))}
                  </span>
                  {a.applied_after && a.applied_after.length > 0 && (
                    <span className="text-muted-foreground text-xs">
                      {(a.applied_before ?? []).join("; ") || "–"} → {a.applied_after.join("; ")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <p className="text-muted-foreground text-xs">
        AI allowance used this month: {percent}%
        {entitlements.plan ? "" : " (pick a plan to use the assistant)"}
      </p>
    </>
  );
}
