import { cache } from "react";
import { PLANS, SEATS_WITHOUT_PLAN, type Plan, type PlanKey } from "@/lib/billing/plans";
import type { SubscriptionStatus, SubscriptionSummary } from "@/lib/billing/types";
import type { ModuleKey } from "@/lib/modules";
import { seesCosts, toolAllowed, type PersonTools, type TeamRole } from "@/lib/team/tools";

/**
 * The one place feature gates are decided (CLAUDE.md rule 7). Everything
 * that depends on a workspace's plan or billing state asks here.
 */

/**
 * `michaels` is the Michaels Marketplace connector: an optional connection,
 * open to any workspace whose plan has Stock (it works on Stock's items and
 * lives under Stock). It has its own key so its place can move without
 * touching the pages that ask.
 *
 * `texts` is booking text reminders through the business's own Twilio
 * account: an optional connection, open to any workspace whose plan has
 * Bookings. Its own key, so it can become a paid extra without touching the
 * pages and the worker that ask.
 *
 * `eventbrite` is selling workshops on the business's own Eventbrite account
 * as well: an optional connection, open to any workspace whose plan has
 * Bookings, with its own key for the same reason.
 */
export type Feature = `module.${ModuleKey}` | "mcp" | "michaels" | "texts" | "eventbrite";
/**
 * `brands` is how many brands a workspace keeps (archived ones count: they
 * still hold their posts); `social_accounts` is how many accounts of ONE
 * network (Facebook Pages, or Instagram accounts) can be in use at once.
 * Both are generous on every plan, so nothing is blocked today; a workspace
 * always keeps at least its one brand.
 */
export type Limit = "seats" | "ai_credits" | "brands" | "social_accounts" | "reels";

/**
 * - none: no plan picked yet
 * - trialing / active: full use of the plan
 * - past_due: a payment failed; still usable while the owner fixes their card
 * - read_only: the subscription ended; data is kept until `purgeAfter`
 */
export type Access = "none" | "trialing" | "active" | "past_due" | "read_only";

export type Entitlements = {
  access: Access;
  plan: Plan | null;
  /** False once the subscription has ended: nothing in the workspace can change. */
  canWrite: boolean;
  trialEndsAt: string | null;
  renewsAt: string | null;
  cancelsAtPeriodEnd: boolean;
  purgeAfter: string | null;
  /** The optional tools this workspace picked, on plans that include a choice. */
  chosenModules: ModuleKey[];
  /**
   * Set while the workspace is on a plan we gave it ourselves, outside
   * Stripe. `endsAt` is null when it has no end date.
   */
  internal: { endsAt: string | null } | null;
  /**
   * Tools we turned on for this workspace on top of its plan (`tool_grants`),
   * running now. They count only while the workspace has a plan, and never
   * make a read-only workspace writable.
   */
  extras: { tool: ExtraKey; endsAt: string | null }[];
  /**
   * Tools we switched off for this workspace (`tools_off`), whatever its plan
   * or an extra says: off for everyone in it, with the features that come
   * with them.
   */
  toolsOff: ModuleKey[];
  /**
   * Whether this person can use a feature: the plan includes it AND, once
   * the workspace chooses tools per person, it is one of their tools
   * (docs/roles.md). Without a person (the worker, public pages) it is the
   * plan's answer alone.
   */
  can(feature: Feature): boolean;
  /** The plan's answer alone, whoever is asking: for "not on your plan" against "not one of your tools". */
  onPlan(feature: Feature): boolean;
  /**
   * What the business pays and what it earns in margin (item costs, label
   * costs, margins): owners and admins, and every member while the workspace
   * hasn't switched tools per person on.
   */
  seesCosts: boolean;
  /** The workspace chooses which tools each person can open. */
  toolsPerPerson: boolean;
  limit(name: Limit): number;
};

/** What an extra (`tool_grants.tool`) can turn on: a tool, or a feature with its own key. */
export type ExtraKey = ModuleKey | "mcp" | "michaels" | "texts" | "eventbrite";
export const EXTRA_KEYS: readonly ExtraKey[] = [
  "messages",
  "dashboard",
  "helpdesk",
  "bookings",
  "social",
  "stock",
  "shipping",
  "website",
  "mcp",
  "michaels",
  "texts",
  "eventbrite",
];
export function isExtraKey(value: unknown): value is ExtraKey {
  return typeof value === "string" && (EXTRA_KEYS as readonly string[]).includes(value);
}

/** The extra a feature is, for features with their own key. */
export function featureKey(feature: Feature): ExtraKey {
  return feature.startsWith("module.")
    ? (feature.slice("module.".length) as ModuleKey)
    : (feature as ExtraKey);
}

/** The tool a feature belongs to, for tools per person. */
export function featureTool(feature: Feature): ModuleKey | null {
  if (feature === "mcp") return null;
  if (feature === "michaels") return "stock";
  if (feature === "texts" || feature === "eventbrite") return "bookings";
  return feature.slice("module.".length) as ModuleKey;
}

const ACCESS_BY_STATUS: Record<SubscriptionStatus, Access> = {
  trialing: "trialing",
  active: "active",
  past_due: "past_due",
  unpaid: "past_due",
  incomplete: "none",
  paused: "read_only",
  canceled: "read_only",
  incomplete_expired: "read_only",
};

/** A plan given to a workspace without Stripe (`plan_grants`). */
export type PlanGrant = {
  plan: PlanKey;
  ends_at: string | null;
  selected_modules: string[];
};

function grantRunning(grant: PlanGrant | null | undefined, now: Date): grant is PlanGrant {
  if (!grant || !(grant.plan in PLANS)) return false;
  return grant.ends_at === null || new Date(grant.ends_at).getTime() > now.getTime();
}

/** The tools that can be switched off for one workspace: every tool but Messages. */
export const SWITCHABLE_TOOLS: readonly ModuleKey[] = [
  "dashboard",
  "helpdesk",
  "bookings",
  "social",
  "stock",
  "shipping",
  "website",
];
export function isSwitchableTool(value: unknown): value is ModuleKey {
  return typeof value === "string" && (SWITCHABLE_TOOLS as readonly string[]).includes(value);
}

/** Known switchable tools only, once each, in a steady order. */
export function cleanToolsOff(tools: readonly string[] | null | undefined): ModuleKey[] {
  const wanted = new Set(tools ?? []);
  return SWITCHABLE_TOOLS.filter((tool) => wanted.has(tool));
}

/** A tool given to a workspace on top of its plan (`tool_grants`). */
export type ToolGrant = { tool: string; ends_at: string | null };

/** The extras still running, known keys only, one each. */
export function runningExtras(
  extras: readonly ToolGrant[] | null | undefined,
  now: Date,
): { tool: ExtraKey; endsAt: string | null }[] {
  const seen = new Map<ExtraKey, string | null>();
  for (const extra of extras ?? []) {
    if (!isExtraKey(extra.tool) || seen.has(extra.tool)) continue;
    if (extra.ends_at !== null && new Date(extra.ends_at).getTime() <= now.getTime()) continue;
    seen.set(extra.tool, extra.ends_at);
  }
  return [...seen].map(([tool, endsAt]) => ({ tool, endsAt }));
}

/**
 * Stripe's subscription decides, unless the workspace has a running internal
 * grant: then it behaves as the granted plan, writable, whatever Stripe says.
 * When the grant ends the subscription's answer applies again.
 *
 * A running extra (`tool_grants`) opens its tool as if the plan included it,
 * while there is a plan at all: with none (never picked, or ended and so
 * read-only) it opens nothing, so it never makes a workspace writable. A
 * tool's extra also opens the features that follow that tool (Stock:
 * `michaels`; Bookings: `texts`, `eventbrite`). It then goes through the
 * same tools-per-person step as any tool the plan has.
 *
 * A tool switched off (`tools_off`) is off whatever the plan or an extra
 * says, and so are the features that come with it.
 */
export function resolveEntitlements(
  subscription: SubscriptionSummary | null,
  grant: PlanGrant | null = null,
  now: Date = new Date(),
  person: PersonTools | null = null,
  toolGrants: readonly ToolGrant[] | null = null,
  toolsOff: readonly string[] | null = null,
): Entitlements {
  const off = cleanToolsOff(toolsOff);
  const granted = grantRunning(grant, now) ? grant : null;
  const stripeAccess: Access = subscription ? ACCESS_BY_STATUS[subscription.status] : "none";
  const access: Access = granted ? "active" : stripeAccess;
  // Dates and cancellation come from Stripe, so they only count when Stripe decides.
  const usable =
    !granted && (access === "trialing" || access === "active" || access === "past_due");
  const plan = granted
    ? PLANS[granted.plan]
    : subscription && usable
      ? PLANS[subscription.plan as PlanKey]
      : null;
  const picked = granted ? granted.selected_modules : (subscription?.selected_modules ?? []);
  const chosen = new Set(plan ? picked.slice(0, plan.moduleChoices) : []);
  const extras = plan ? runningExtras(toolGrants, now) : [];
  const extra = new Set<ExtraKey>(extras.map((e) => e.tool));
  const onPlan = (feature: Feature): boolean => {
    if (!plan) return false;
    const owner = featureTool(feature);
    if (owner && off.includes(owner)) return false;
    if (extra.has(featureKey(feature))) return true;
    if (feature === "mcp") return plan.mcp;
    const tool = featureTool(feature);
    return (
      tool !== null && (plan.includedModules.includes(tool) || chosen.has(tool) || extra.has(tool))
    );
  };

  return {
    access,
    plan,
    canWrite: access !== "read_only",
    trialEndsAt: access === "trialing" ? (subscription?.trial_end ?? null) : null,
    renewsAt: usable ? (subscription?.current_period_end ?? null) : null,
    cancelsAtPeriodEnd: Boolean(usable && subscription?.cancel_at_period_end),
    purgeAfter: access === "read_only" ? (subscription?.purge_after ?? null) : null,
    chosenModules: [...chosen] as ModuleKey[],
    internal: granted ? { endsAt: granted.ends_at } : null,
    extras,
    toolsOff: off,
    can(feature) {
      if (!onPlan(feature)) return false;
      const tool = featureTool(feature);
      return !person || !tool || toolAllowed(person, tool);
    },
    onPlan,
    seesCosts: !person || seesCosts(person),
    toolsPerPerson: Boolean(person?.on),
    limit(name) {
      if (name === "seats") return plan?.seats ?? SEATS_WITHOUT_PLAN;
      if (name === "brands") return plan?.brands ?? 1;
      if (name === "social_accounts") return plan?.socialAccountsPerNetwork ?? 1;
      if (name === "reels") return plan?.reelsPerMonth ?? 0;
      return plan?.aiCredits ?? 0;
    },
  };
}

export const SUMMARY_COLUMNS =
  "tenant_id, plan, status, trial_end, current_period_end, cancel_at_period_end, ended_at, purge_after, selected_modules";
export const GRANT_COLUMNS = "plan, ends_at, selected_modules";
export const TOOL_GRANT_COLUMNS = "tool, ends_at";
export const TOOLS_OFF_COLUMNS = "tool";

type ToolAccessRow = { role: TeamRole; tools_on: boolean; tools: string[] | null };

/** The signed-in person's tools, from `my_tool_access`'s row. */
export function personFromRow(row: ToolAccessRow | null | undefined): PersonTools | null {
  if (!row) return null;
  return { role: row.role, on: Boolean(row.tools_on), tools: row.tools ?? null };
}

/**
 * Entitlements for a workspace the signed-in user belongs to, for that
 * person: the plan, and (once the workspace chooses tools per person) their
 * own tools.
 */
export const getEntitlements = cache(async (tenantId: string): Promise<Entitlements> => {
  const { createClient } = await import("@/lib/supabase/server");
  const supabase = await createClient();
  const [{ data, error }, grant, access, extras, off] = await Promise.all([
    supabase.from("subscriptions").select(SUMMARY_COLUMNS).eq("tenant_id", tenantId).maybeSingle(),
    supabase.rpc("workspace_plan_grant", { p_tenant_id: tenantId }),
    supabase.rpc("my_tool_access", { p_tenant_id: tenantId }),
    supabase.rpc("workspace_tool_grants", { p_tenant_id: tenantId }),
    supabase.rpc("workspace_tools_off", { p_tenant_id: tenantId }),
  ]);
  if (error) throw new Error(`Could not load the workspace's plan: ${error.message}`);
  // If the grant can't be read, Stripe's answer stands: that is the safe side.
  const grantRow = grant.error ? null : ((grant.data as PlanGrant[] | null)?.[0] ?? null);
  // A database from before tools per person has no `my_tool_access`: then
  // everyone has what the plan has, as before. (The database itself holds
  // the line once the switch is on, whatever this says.)
  const person = access.error
    ? null
    : personFromRow((access.data as ToolAccessRow[] | null)?.[0] ?? null);
  // Extras that can't be read (a database from before them) count as none.
  const extraRows = extras.error ? null : ((extras.data as ToolGrant[] | null) ?? null);
  return resolveEntitlements(
    data as SubscriptionSummary | null,
    grantRow,
    new Date(),
    person,
    extraRows,
    toolsOffFrom(off.error, off.data),
  );
});

/**
 * The tools switched off, from `workspace_tools_off` or the table. A database
 * from before the switches has neither: then none are off, as before.
 */
export function toolsOffFrom(error: unknown, data: unknown): string[] {
  if (error || !Array.isArray(data)) return [];
  return data.map((row) => String((row as { tool?: unknown }).tool ?? ""));
}
