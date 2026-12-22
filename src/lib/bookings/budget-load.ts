import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BUDGET_KEY,
  fixedForMonths,
  materialsPerStudent,
  parseBudgetSettings,
  sessionCosts,
  sqftRate,
  type BudgetSession,
  type BudgetSettings,
  type SessionCost,
} from "./budget";
import { BOOKINGS_MODULE } from "./config";
import { zonedTimeToUtc } from "./slots";
import { loadClassRuns } from "./studio-data";

export type BudgetFixedRow = {
  id: string;
  name: string;
  monthly_cents: number;
  from_month: string;
  to_month: string | null;
  active: boolean;
};
export type BudgetRateRow = {
  id: string;
  name: string;
  centi_cents_per_sqft: number;
  active: boolean;
};

export type BudgetCosts = {
  settings: BudgetSettings;
  fixedRows: BudgetFixedRow[];
  rateRows: BudgetRateRow[];
  /** Workshop names by id. */
  serviceNames: Map<string, string>;
  /** Each class in the period with its teaching and materials. */
  rows: SessionCost[];
  /** Fixed costs for the months of the period that have begun. */
  fixedCents: number;
};

type Costs = NonNullable<BudgetSession["costs"]> & { session_id: string };

/**
 * What the classes of a period cost, read as the person (owners and admins
 * read the budget): the one loader behind Bookings → Budget and Money's
 * "Time and money against revenue". `from` and `until` are the workspace's
 * own days (YYYY-MM-DD, `until` the day after); `begun` the months, "YYYY-MM",
 * whose fixed costs count.
 */
export async function loadBudgetCosts(
  supabase: SupabaseClient,
  tenant: { id: string; timezone: string },
  period: { from: string; until: string; begun: string[] },
  now: Date,
): Promise<BudgetCosts> {
  const startAt =
    zonedTimeToUtc(period.from, 0, tenant.timezone) ?? new Date(`${period.from}T00:00:00Z`);
  const endAt =
    zonedTimeToUtc(period.until, 0, tenant.timezone) ?? new Date(`${period.until}T00:00:00Z`);
  const [config, fixed, rates, services, costs, supplies, links, runs] = await Promise.all([
    supabase
      .from("configs")
      .select("body")
      .eq("tenant_id", tenant.id)
      .eq("module", BOOKINGS_MODULE)
      .eq("key", BUDGET_KEY)
      .maybeSingle(),
    supabase
      .from("budget_fixed_costs")
      .select("id, name, monthly_cents, from_month, to_month, active")
      .eq("tenant_id", tenant.id)
      .order("name"),
    supabase
      .from("budget_material_rates")
      .select("id, name, centi_cents_per_sqft, active")
      .eq("tenant_id", tenant.id)
      .order("name"),
    supabase
      .from("services")
      .select("id, name, frame_width_in, frame_height_in")
      .eq("tenant_id", tenant.id),
    supabase
      .from("session_costs")
      .select("session_id, teacher, teaching_cents, frame_width_in, frame_height_in")
      .eq("tenant_id", tenant.id),
    supabase
      .from("class_supplies")
      .select("id, active, per_student, unit_cost_cents")
      .eq("tenant_id", tenant.id),
    supabase
      .from("class_supply_services")
      .select("supply_id, service_id")
      .eq("tenant_id", tenant.id),
    loadClassRuns(supabase, tenant.id, startAt, endAt),
  ]);
  const settings = parseBudgetSettings(config.data?.body);
  const serviceRows = (services.data ?? []) as {
    id: string;
    name: string;
    frame_width_in: string | number;
    frame_height_in: string | number;
  }[];
  const serviceById = new Map(serviceRows.map((s) => [s.id, s]));
  const costRows = new Map(
    ((costs.data ?? []) as Record<string, unknown>[]).map((c) => [
      String(c.session_id),
      {
        teacher: (c.teacher as string | null) ?? null,
        teaching_cents: c.teaching_cents === null ? null : Number(c.teaching_cents),
        frame_width_in: c.frame_width_in === null ? null : Number(c.frame_width_in),
        frame_height_in: c.frame_height_in === null ? null : Number(c.frame_height_in),
      } satisfies Omit<Costs, "session_id">,
    ]),
  );
  const sessions: BudgetSession[] = runs.map((run) => ({
    id: run.id,
    service_id: run.service_id,
    starts_at: run.starts_at,
    ends_at: run.ends_at,
    cancelled: run.cancelled,
    seats: run.seats,
    frame_width_in: Number(serviceById.get(run.service_id)?.frame_width_in ?? 0),
    frame_height_in: Number(serviceById.get(run.service_id)?.frame_height_in ?? 0),
    costs: costRows.get(run.id) ?? null,
  }));
  const fixedRows = (fixed.data ?? []) as BudgetFixedRow[];
  const rateRows = (rates.data ?? []) as BudgetRateRow[];
  const perStudent = materialsPerStudent(
    ((supplies.data ?? []) as Record<string, unknown>[]).map((s) => ({
      id: String(s.id),
      active: Boolean(s.active),
      per_student: Number(s.per_student),
      unit_cost_cents: Number(s.unit_cost_cents),
    })),
    (links.data ?? []) as { supply_id: string; service_id: string }[],
  );
  const rows = sessionCosts(sessions, {
    settings,
    perStudent,
    sqftCentiCents: sqftRate(rateRows),
    now,
  });
  return {
    settings,
    fixedRows,
    rateRows,
    serviceNames: new Map(serviceRows.map((s) => [s.id, s.name])),
    rows,
    fixedCents: fixedForMonths(fixedRows, period.begun),
  };
}

/** What a period's classes cost in all: teaching and materials of classes held, plus fixed costs. */
export function budgetCostCents(costs: BudgetCosts): number {
  const held = costs.rows.filter((row) => !row.upcoming);
  return (
    held.reduce((n, row) => n + row.teaching_cents + row.materials_cents, 0) + costs.fixedCents
  );
}

export type BudgetIncome = { id: string; label: string; amount_cents: number; received_on: string };

/**
 * What the classes of a period brought in, as Bookings → Budget counts it:
 * bookings made on our own pages (by the day they were made), workshops sold
 * through the shop, and other income typed in. Read as the person.
 */
export async function loadBudgetRevenue(
  supabase: SupabaseClient,
  tenant: { id: string; timezone: string },
  period: { from: string; until: string },
) {
  const startAt =
    zonedTimeToUtc(period.from, 0, tenant.timezone) ?? new Date(`${period.from}T00:00:00Z`);
  const endAt =
    zonedTimeToUtc(period.until, 0, tenant.timezone) ?? new Date(`${period.until}T00:00:00Z`);
  const [income, paid, shop] = await Promise.all([
    supabase
      .from("budget_other_income")
      .select("id, label, amount_cents, received_on")
      .eq("tenant_id", tenant.id)
      .gte("received_on", period.from)
      .lt("received_on", period.until)
      .order("received_on"),
    // Bookings from a shop order are counted from the shop below.
    supabase
      .from("bookings")
      .select("amount_cents")
      .eq("tenant_id", tenant.id)
      .eq("status", "confirmed")
      .is("shop_order_id", null)
      .gte("confirmed_at", startAt.toISOString())
      .lt("confirmed_at", endAt.toISOString())
      .limit(10000),
    // Workshops sold through the shop: the workshop items in its orders.
    supabase.rpc("booking_shop_revenue", {
      p_tenant_id: tenant.id,
      p_from: startAt.toISOString(),
      p_until: endAt.toISOString(),
    }),
  ]);
  const incomeRows = (income.data ?? []) as BudgetIncome[];
  const shopCents = Number(
    (shop.data as { revenue_cents?: number | string } | null)?.revenue_cents ?? 0,
  );
  const bookingCents =
    shopCents +
    ((paid.data ?? []) as { amount_cents: number }[]).reduce(
      (sum, b) => sum + (b.amount_cents ?? 0),
      0,
    );
  const otherCents = incomeRows.reduce((sum, i) => sum + i.amount_cents, 0);
  return { incomeRows, bookingCents, otherCents };
}
