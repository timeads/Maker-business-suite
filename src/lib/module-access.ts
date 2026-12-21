import type { SupabaseClient } from "@supabase/supabase-js";
import {
  GRANT_COLUMNS,
  SUMMARY_COLUMNS,
  TOOL_GRANT_COLUMNS,
  TOOLS_OFF_COLUMNS,
  resolveEntitlements,
  toolsOffFrom,
  type Entitlements,
  type Feature,
  type PlanGrant,
  type ToolGrant,
} from "./entitlements";
import type { ModuleKey } from "./modules";
import { getAdminClient, withTenant, type TenantScope } from "./supabase/admin";

/**
 * A workspace's entitlements as code with no signed-in member sees them (the
 * worker, public pages): its subscription, its running plan grant and its
 * tool extras and the tools switched off, through the one resolver (CLAUDE.md rule 7). A grant or
 * extras that can't be read count as none: Stripe's answer is the safe side.
 */
export async function readEntitlements(
  scope: TenantScope,
  now: Date = new Date(),
): Promise<Entitlements> {
  const [{ data }, grant, extras, off] = await Promise.all([
    scope.select("subscriptions", SUMMARY_COLUMNS).maybeSingle(),
    scope.select("plan_grants", GRANT_COLUMNS).maybeSingle(),
    scope.select("tool_grants", TOOL_GRANT_COLUMNS),
    scope.select("tools_off", TOOLS_OFF_COLUMNS),
  ]);
  return resolveEntitlements(
    data as never,
    grant.error ? null : (grant.data as PlanGrant | null),
    now,
    null,
    extras.error ? null : ((extras.data as unknown as ToolGrant[] | null) ?? null),
    toolsOffFrom(off.error, off.data),
  );
}

/**
 * Whether a workspace's plan lets a tool run right now, for code with no
 * signed-in member to ask on behalf of (public booking pages, the worker).
 * Same answer `getEntitlements().can("module.x")` gives a member, because it
 * goes through the same resolver (CLAUDE.md rule 7).
 */
export async function moduleOpen(
  tenantId: string,
  module: ModuleKey,
  admin: SupabaseClient = getAdminClient(),
): Promise<boolean> {
  return featureOpen(tenantId, `module.${module}`, admin);
}

/** The same question for any feature key (`michaels`, say), not only a tool. */
export async function featureOpen(
  tenantId: string,
  feature: Feature,
  admin: SupabaseClient = getAdminClient(),
): Promise<boolean> {
  return withTenant(
    tenantId,
    async (scope) => {
      const entitlements = await readEntitlements(scope);
      return entitlements.canWrite && entitlements.can(feature);
    },
    admin,
  );
}
