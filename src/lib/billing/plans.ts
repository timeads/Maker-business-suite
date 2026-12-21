import type { ModuleKey } from "../modules";

export type PlanKey = "starter" | "growth" | "studio";

export type Plan = {
  key: PlanKey;
  name: string;
  /** USD per month. Placeholder pricing to test with beta users. */
  priceMonthly: number;
  /** Stripe price lookup key; `pnpm stripe:setup` creates the matching price. */
  lookupKey: string;
  tagline: string;
  seats: number;
  /** Modules always on. */
  includedModules: readonly ModuleKey[];
  /** Extra modules the workspace picks for itself. */
  moduleChoices: number;
  /** Monthly AI allowance in tokens. Placeholder until real usage is measured. */
  aiCredits: number;
  /** How many brands a workspace can keep (each with its own look and accounts). */
  brands: number;
  /** How many accounts of one network (Facebook Pages, Instagram accounts) a workspace can post and answer from. */
  socialAccountsPerNetwork: number;
  /** Reels made from a project's photos and clips each month (docs/reels-plan.md). */
  reelsPerMonth: number;
  mcp: boolean;
  prioritySupport: boolean;
};

const ALL_MODULES = [
  "messages",
  "dashboard",
  "helpdesk",
  "bookings",
  "social",
  "stock",
  "shipping",
  "website",
] as const;

/**
 * Tools on every plan, whatever else it includes. This is the one switch:
 * take a tool out of this list and it becomes a Starter choice and a
 * Growth/Studio tool like the others. The resolver (lib/entitlements.ts)
 * needs no change either way.
 */
export const OPEN_ON_EVERY_PLAN: readonly ModuleKey[] = ["website"];

/** A plan's own tools plus the ones every plan has, once each. */
function withEveryPlanTools(modules: readonly ModuleKey[]): readonly ModuleKey[] {
  return [...modules, ...OPEN_ON_EVERY_PLAN.filter((key) => !modules.includes(key))];
}

export const PLANS: Record<PlanKey, Plan> = {
  starter: {
    key: "starter",
    name: "Starter",
    priceMonthly: 49,
    lookupKey: "starter_monthly",
    tagline: "The money view plus one tool of your choice",
    seats: 2,
    includedModules: withEveryPlanTools(["messages", "dashboard"]),
    moduleChoices: 1,
    aiCredits: 250_000,
    brands: 5,
    socialAccountsPerNetwork: 5,
    reelsPerMonth: 10,
    mcp: false,
    prioritySupport: false,
  },
  growth: {
    key: "growth",
    name: "Growth",
    priceMonthly: 99,
    lookupKey: "growth_monthly",
    tagline: "Every tool, for a small team",
    seats: 5,
    includedModules: withEveryPlanTools(ALL_MODULES),
    moduleChoices: 0,
    aiCredits: 1_000_000,
    brands: 10,
    socialAccountsPerNetwork: 10,
    reelsPerMonth: 30,
    mcp: false,
    prioritySupport: false,
  },
  studio: {
    key: "studio",
    name: "Studio",
    priceMonthly: 199,
    lookupKey: "studio_monthly",
    tagline: "Every tool, your own Claude connected, and priority help",
    seats: 10,
    includedModules: withEveryPlanTools(ALL_MODULES),
    moduleChoices: 0,
    aiCredits: 3_000_000,
    brands: 25,
    socialAccountsPerNetwork: 25,
    reelsPerMonth: 100,
    mcp: true,
    prioritySupport: true,
  },
};

export const PLAN_ORDER: readonly PlanKey[] = ["starter", "growth", "studio"];

export const TRIAL_DAYS = 14;
/** How long a workspace stays read-only after its subscription ends, before its data is deleted. */
export const RETENTION_DAYS = 30;
/** Seats available before a workspace has picked a plan. */
export const SEATS_WITHOUT_PLAN = PLANS.starter.seats;

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === "string" && value in PLANS;
}

export function planFromLookupKey(lookupKey: string | null | undefined): PlanKey | null {
  return PLAN_ORDER.find((key) => PLANS[key].lookupKey === lookupKey) ?? null;
}

/**
 * The rule for a workspace's own pick of tools, on plans that include a
 * choice (Starter): up to `moduleChoices` of the tools the plan doesn't
 * already have. Settings → Billing and the admin area both ask here. Null
 * when the pick is fine, else the words to show.
 */
export function moduleChoiceProblem(plan: Plan | null, picked: readonly string[]): string | null {
  if (!plan || plan.moduleChoices < 1) return "This plan doesn't include a choice of tools.";
  const allowed = choosableModules(plan);
  if (
    picked.length > plan.moduleChoices ||
    new Set(picked).size !== picked.length ||
    picked.some((key) => !allowed.includes(key as ModuleKey))
  ) {
    return `Pick ${plan.moduleChoices === 1 ? "one tool" : `up to ${plan.moduleChoices} tools`}.`;
  }
  return null;
}

/** The tools a plan with a choice lets a workspace pick from. */
export function choosableModules(plan: Plan): ModuleKey[] {
  return ALL_MODULES.filter((key) => !plan.includedModules.includes(key));
}
