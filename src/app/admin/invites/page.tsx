import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { loadCustomerInvites } from "@/lib/admin/data";
import { extraName, formatDay, inviteState } from "@/lib/admin/facts";
import { requirePlatformAdmin } from "@/lib/admin/platform";
import { PLANS, PLAN_ORDER, choosableModules, isPlanKey } from "@/lib/billing/plans";
import { CustomerInviteForm, RevokeInviteButton } from "../admin-forms";

export const metadata: Metadata = { title: "Invites" };

/**
 * Invite a new customer with their plan decided up front, and see every
 * invite sent. The plan is given to the first workspace they create, when
 * they sign in with the invited email.
 */
export default async function AdminInvitesPage() {
  await requirePlatformAdmin("/admin/invites");
  const invites = await loadCustomerInvites();
  const plans = PLAN_ORDER.map((key) => ({
    key,
    name: PLANS[key].name,
    choices: PLANS[key].moduleChoices,
    options: choosableModules(PLANS[key]).map((m) => ({ key: m, name: extraName(m) })),
  }));

  return (
    <>
      <PageHeader
        title="Invites"
        description="Invite a new customer with an internal plan already decided. They get an email with a sign-up link; the plan is given to the first workspace they create, as long as they sign in with this email."
      />

      <Card>
        <CardHeader>
          <CardTitle>Invite a customer</CardTitle>
          <CardDescription>
            An internal plan costs them nothing and needs no card, like &ldquo;Give internal
            plan&rdquo; on a workspace page. Someone who already has a workspace doesn&apos;t need
            an invite: give the plan on their workspace&apos;s page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CustomerInviteForm plans={plans} />
        </CardContent>
      </Card>

      {invites.length === 0 ? (
        <Card className="text-muted-foreground p-5 text-sm">No invites yet.</Card>
      ) : (
        <Card>
          <CardContent>
            <TableScroll>
              <Table>
                <thead>
                  <tr>
                    <Th className="pr-8">Email</Th>
                    <Th className="pr-8">Plan</Th>
                    <Th className="pr-8">Sent</Th>
                    <Th className="pr-8">Status</Th>
                    <Th>Why</Th>
                  </tr>
                </thead>
                <tbody>
                  {invites.map((invite) => {
                    const state = inviteState(invite);
                    const planName = isPlanKey(invite.plan) ? PLANS[invite.plan].name : invite.plan;
                    return (
                      <tr key={invite.id}>
                        <Td className="max-w-80 py-3 pr-8">
                          <span className="break-all">{invite.email}</span>
                        </Td>
                        <Td className="py-3 pr-8">
                          {planName}
                          {invite.selected_modules.length > 0 &&
                            ` · ${invite.selected_modules.map(extraName).join(", ")}`}
                          <span className="text-muted-foreground block text-xs">
                            {invite.ends_at ? `Until ${formatDay(invite.ends_at)}` : "No end date"}
                          </span>
                        </Td>
                        <Td className="py-3 pr-8 whitespace-nowrap">
                          {formatDay(invite.created_at)}
                          {invite.invited_by_email && (
                            <span className="text-muted-foreground block text-xs">
                              by {invite.invited_by_email}
                            </span>
                          )}
                        </Td>
                        <Td className="py-3 pr-8">
                          <div className="flex flex-col gap-2">
                            <Badge tone={state.tone}>{state.label}</Badge>
                            {invite.claimed_tenant_id && (
                              <Link
                                href={`/admin/${invite.claimed_tenant_id}`}
                                className="text-link text-sm underline underline-offset-2"
                              >
                                {invite.claimed_tenant_name ?? "Their workspace"}
                              </Link>
                            )}
                            {state.open && (
                              <RevokeInviteButton inviteId={invite.id} email={invite.email} />
                            )}
                          </div>
                        </Td>
                        <Td className="text-muted-foreground py-3">{invite.note}</Td>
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
