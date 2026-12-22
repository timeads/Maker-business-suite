import type { SupabaseClient } from "@supabase/supabase-js";
import { bookRevenue, bookRevenueTotal, type BookRevenue, type InvoiceGroup } from "./book-revenue";
import {
  booksMonths,
  EXTRA_BESIDE_NAME,
  extraNote,
  mixNote,
  rangeRevenue,
  type MonthFigure,
  type RangeRevenue,
} from "./closed-months";
import { formatMoney, formatPercent } from "./format";
import { EXPENSES_KEY, parseExpenseSorting } from "./expenses";
import {
  againstLastMonth,
  breakEvenPace,
  sameDaysLastMonth,
  shippingMonths,
  type Pace,
  type ShippingMonth,
} from "./pace";
import { lineExpensesExplained } from "./explain";
import { BUDGET_KEY, parseBudgetSettings } from "./budget";
import { BALANCE_KEY, parseBalanceSettings } from "./balance";
import { CUTTER_KEY, parseCutterSettings } from "./recurring";
import {
  HEALTH_KEY,
  bookMonthOf,
  cashMonthOf,
  healthCheck,
  parseHealthSettings,
  type Burn,
  type HealthNote,
  type Standing,
} from "./health";
import {
  DEFAULT_REVENUE_SETTINGS,
  REVENUE_KEY,
  REVENUE_MODULE,
  factsOf,
  hasLines,
  lineFor,
  parseRevenueSettings,
  seriesByLine,
  totalsByLine,
  type LineGroup,
  type RevenueFigure,
  type RevenueSettings,
} from "./lines";
import {
  PROFIT_KEY,
  PROFIT_MODULE,
  monthEntries,
  monthParts,
  parseProfitSettings,
  profitByLine,
  typedRevenue,
  type CogsSource,
  type ExpenseGroup,
  type LineProfit,
  type ProfitSettings,
  type ProfitSum,
} from "./profit";
import {
  currentMonth,
  localDate,
  periodKeys,
  periodLabel,
  rangeMonths,
  startOfLocalDay,
  type Grouping,
  type ResolvedRange,
} from "./range";
import {
  DASHBOARD_KEY,
  DASHBOARD_MODULE,
  dashboardSchema,
  type DashboardConfig,
  type WidgetConfig,
} from "./schema";
import {
  DEFAULT_TEMPLATE,
  templateConfig,
  withLineWidgets,
  withoutMarginBesideSales,
} from "./templates";
import { loadDebtSettings, loadDebts } from "./debt/data";
import { debtHealth, type DebtHealth } from "./debt/figures";

export type Point = { key: string; label: string; longLabel: string; value: number | null };
export type RankedRow = { name: string; value: number; detail?: string };

export type WidgetData =
  | {
      type: "key_figures";
      figure: RevenueFigure;
      sales: number;
      orders: number;
      averageOrder: number | null;
      margin: number | null;
      /** Whole cents the books add beside the shop (paid invoices, other income), when counted. */
      fromBooks: number | null;
      /** This month so far only: revenue run on to the month's end against last month's costs. */
      pace: Pace | null;
      /** This month so far only: sales against the same days last month, as a share. */
      againstLastMonth: number | null;
      /** Closed months from the books: which months are the books' and which the shop's. */
      closedNote?: string | null;
      /** Orders and the average order are the shop's own, beside a revenue figure from the books. */
      ordersFromShop?: boolean;
      /**
       * The range's books months: their income and how much of it was more
       * than the shop's sales and the line-pointed invoices (`books_extra`).
       */
      booksExtra?: { extra: number; books: number } | null;
    }
  | {
      type: "sales_over_time";
      figure: RevenueFigure;
      points: Point[];
      total: number;
      grouping: Grouping;
      closedNote?: string | null;
      /** A month on the shop's figure in a range of books months, marked on the chart. */
      marker?: { key: string; label: string } | null;
      /**
       * Net margin in money beside each month's revenue: the books' net income
       * that month (null where the books have no P&L for it), with its share of
       * the books' income. Null when the chart isn't by month or the range has
       * no month from the books.
       */
      net?: { points: Point[]; shares: (number | null)[]; total: number } | null;
    }
  | {
      type: "gross_margin";
      points: Point[];
      overall: number | null;
      source: "store" | "books";
      coverage: number | null;
      /** From the books: net income ÷ revenue each month, beside gross. */
      net: Point[] | null;
    }
  | {
      type: "top_products";
      rows: RankedRow[];
      /** The range has books months: these are the shop's orders, said so beside the books' total. */
      fromShop?: boolean;
    }
  | {
      type: "sales_by_channel";
      figure: RevenueFigure;
      rows: RankedRow[];
      total: number;
      /** The range has books months: this is the shop's own total, said so. */
      fromShop?: boolean;
    }
  | { type: "cash_on_hand"; cash: number; asOf: string }
  | { type: "ar_aging"; rows: RankedRow[]; total: number; asOf: string }
  | {
      type: "revenue_by_line";
      figure: RevenueFigure;
      byClassDate: boolean;
      rows: RankedRow[];
      total: number;
      /** What the books add, in whole cents, when the setting counts them. */
      books: BooksPart | null;
      closedNote?: string | null;
    }
  | {
      type: "revenue_by_line_over_time";
      figure: RevenueFigure;
      byClassDate: boolean;
      grouping: Grouping;
      /**
       * One per line, in the order the lines are set up; then, by month over
       * books months, the books' revenue no line could take (`beside`).
       */
      series: {
        id: string;
        name: string;
        points: Point[];
        total: number;
        beside?: boolean;
        marker?: { key: string; label: string } | null;
      }[];
      /** The books' invoices are in the series; other income only by month. */
      withBooks: boolean;
      closedNote?: string | null;
    }
  | {
      type: "deferred_revenue";
      figure: RevenueFigure;
      byClassDate: boolean;
      total: number;
      /** Places (seats) paid for. */
      places: number;
      rows: RankedRow[];
    }
  | {
      type: "profit_by_line";
      figure: RevenueFigure;
      byClassDate: boolean;
      cogs: CogsSource;
      /** In whole cents, each step of the sum. */
      rows: LineProfit[];
      profit: number;
      unsorted: number;
      setAside: number;
      sharedUnsplit: number;
      monthlyCosts: number;
      /** Each line's revenue by where it came from, whole cents. */
      sources: { id: string; shop: number; books: number; typed: number }[];
      books: BooksPart | null;
      /** Some month in the range has a monthly cost typed in for that month alone. */
      changedMonths: number;
      /** Which of the books' accounts feed each line's own expenses, in words. */
      feeds: { id: string; name: string; lines: string[] }[];
      closedNote?: string | null;
    }
  | {
      type: "expenses_by_line";
      /** In whole cents. */
      rows: { id: string; name: string; direct: number; shared: number }[];
      unsorted: number;
      setAside: number;
      sharedUnsplit: number;
      feeds: { id: string; name: string; lines: string[] }[];
    }
  | {
      type: "health_check";
      /** The last complete month the figures run to, `YYYY-MM`. */
      through: string | null;
      partial: string | null;
      runway: { months: number | null; standing: Standing; burn: Burn } | null;
      growth: { value: number; standing: Standing; window: number } | null;
      margin: { gross: number; operating: number | null; standing: Standing } | null;
      concentration: { share: number; name: string; standing: Standing } | null;
      /** Lines are set up: a missing concentration means no revenue yet, not no lines. */
      hasLines: boolean;
      notes: HealthNote[];
      /**
       * The two debt tiles. Only ever set for owners and admins: the
       * database hands nobody else a debt, so for them there is nothing to
       * work these out from and the tiles are simply absent.
       */
      debt: Pick<DebtHealth, "owed" | "monthly" | "toRevenue" | "coverage"> | null;
    }
  | {
      type: "runway";
      /** In whole cents. */
      cash: number;
      asOf: string;
      accounts: { name: string; cents: number }[];
      burn: Burn | null;
      months: number | null;
      standing: Standing | null;
    }
  | {
      type: "revenue_growth";
      growth: number | null;
      standing: Standing | null;
      window: number;
      /** Whole cents a month. */
      recentAverage: number;
      priorAverage: number;
      points: Point[];
    }
  | {
      type: "cash_flow";
      points: Point[];
      /** One row per month in the range, whole cents. */
      months: {
        key: string;
        label: string;
        operating: number;
        investing: number;
        financing: number;
        net: number;
      }[];
    }
  | {
      type: "operating_profit";
      points: Point[];
      /** Whole cents over the range. */
      revenue: number;
      profit: number;
      margin: number | null;
      otherIncome: number | null;
      otherExpenses: number | null;
      partial: string | null;
    }
  | {
      type: "books_summary";
      /** Whole cents over the range's months in the books. */
      grossProfit: number;
      netIncome: number;
      totalAssets: number | null;
      assetsAsOf: string | null;
      /** Revenue and costs (cost of goods plus running costs) per month, dollars. */
      revenue: Point[];
      costs: Point[];
      partial: string | null;
    }
  | {
      type: "shipping_margin";
      months: (ShippingMonth & { label: string })[];
      points: Point[];
      collected: number;
      cost: number;
      net: number;
      share: number | null;
      uncosted: number;
    }
  /** Nothing to show yet, and what would fill it: a connection, or lines set up in Settings. */
  | { type: "empty"; needs: "shopify" | "quickbooks" | "lines" };

/** What the books add to revenue for a range, for the words beside the figures. */
export type BooksPart = {
  invoices: number;
  otherIncome: number;
  /** Other income with no line, shown beside the lines. */
  otherUnplaced: number;
  /** Paid invoices nobody has sorted into a line (nor their customer or account): counted nowhere yet. */
  waiting: number;
  otherUnknown: boolean;
};

const booksPart = (b: BookRevenue): BooksPart => ({
  invoices: [...b.invoicesByLine.values()].reduce((x, y) => x + y, 0),
  otherIncome: b.otherIncome,
  otherUnplaced: b.otherUnplaced,
  waiting: b.waiting,
  otherUnknown: b.otherUnknown,
});

export type LoadedDashboard = {
  config: DashboardConfig;
  /** saved: from the workspace's config. default: no config yet. invalid: the saved one didn't parse. */
  source: "saved" | "default" | "invalid";
};

/** The workspace's profit setting (Settings → Money → Profit by line), or nothing shared out yet. */
export async function loadProfitSettings(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<ProfitSettings> {
  const { data, error } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", tenantId)
    .eq("module", PROFIT_MODULE)
    .eq("key", PROFIT_KEY)
    .maybeSingle();
  if (error) throw new Error(`Could not load the profit settings: ${error.message}`);
  return parseProfitSettings(data?.body);
}

/** One of Money's settings, parsed; its defaults when there is none or it doesn't parse. */
async function loadMoneySetting<T>(
  supabase: SupabaseClient,
  tenantId: string,
  key: string,
  parse: (body: unknown) => T,
  what: string,
): Promise<T> {
  const { data, error } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", tenantId)
    .eq("module", DASHBOARD_MODULE)
    .eq("key", key)
    .maybeSingle();
  if (error) throw new Error(`Could not load the ${what} settings: ${error.message}`);
  return parse(data?.body);
}

/** The workspace's cash health thresholds (Settings → Money → Cash health), or the defaults. */
export const loadHealthSettings = (supabase: SupabaseClient, tenantId: string) =>
  loadMoneySetting(supabase, tenantId, HEALTH_KEY, parseHealthSettings, "cash health");

/** Settings → Money → Budget and break-even. */
export const loadBudgetSettings = (supabase: SupabaseClient, tenantId: string) =>
  loadMoneySetting(supabase, tenantId, BUDGET_KEY, parseBudgetSettings, "budget");

/** Settings → Money → Cost cutter. */
export const loadCutterSettings = (supabase: SupabaseClient, tenantId: string) =>
  loadMoneySetting(supabase, tenantId, CUTTER_KEY, parseCutterSettings, "cost cutter");

/** Money → Revenue's "time and money against revenue" snapshot. */
export const loadBalanceSettings = (supabase: SupabaseClient, tenantId: string) =>
  loadMoneySetting(supabase, tenantId, BALANCE_KEY, parseBalanceSettings, "time and money");

/** A plain day, YYYY-MM-DD, as the books write it. */
const dayKey = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

/** The workspace's revenue settings (Settings → Money), or today's behaviour when there are none. */
export async function loadRevenueSettings(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<RevenueSettings> {
  const { data, error } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", tenantId)
    .eq("module", REVENUE_MODULE)
    .eq("key", REVENUE_KEY)
    .maybeSingle();
  if (error) throw new Error(`Could not load the revenue settings: ${error.message}`);
  return parseRevenueSettings(data?.body);
}

/**
 * The workspace's saved layout, or the standard one. A workspace that hasn't
 * chosen a layout and has its business lines set up gets the line widgets in
 * the standard one too; a saved layout is never changed.
 */
export async function loadDashboardConfig(
  supabase: SupabaseClient,
  tenantId: string,
  revenue: RevenueSettings = DEFAULT_REVENUE_SETTINGS,
): Promise<LoadedDashboard> {
  const standard = () => {
    const config = templateConfig(DEFAULT_TEMPLATE);
    return hasLines(revenue) ? withLineWidgets(config) : config;
  };
  const { data, error } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", tenantId)
    .eq("module", DASHBOARD_MODULE)
    .eq("key", DASHBOARD_KEY)
    .maybeSingle();
  if (error) throw new Error(`Could not load the dashboard: ${error.message}`);
  if (!data) return { config: standard(), source: "default" };
  const parsed = dashboardSchema.safeParse(data.body);
  if (!parsed.success) return { config: standard(), source: "invalid" };
  return { config: withoutMarginBesideSales(parsed.data), source: "saved" };
}

type SalesRow = {
  period: string;
  order_count: number;
  net_sales: number;
  cost: number;
  costed_sales: number;
};
/** Sales under the workspace's revenue figure. */
type RevenueRow = { period: string; order_count: number; revenue: number };

/** Supabase hands back 1,000 rows at most; line groups are paged, up to this many pages. */
const GROUP_PAGE = 1000;
const GROUP_PAGES = 20;
/** How far ahead "paid for classes still to come" looks. */
const DEFERRED_YEARS = 5;
type Snapshot = { kind: string; period_start: string; data: Record<string, unknown> };

const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Loads what every widget on the dashboard needs for one date range. All
 * queries run as the signed-in member, so row-level security applies.
 */
export async function loadDashboardData(
  supabase: SupabaseClient,
  tenant: { id: string; timezone: string; currency?: string },
  config: DashboardConfig,
  range: ResolvedRange,
  revenue: RevenueSettings = DEFAULT_REVENUE_SETTINGS,
  now: Date = new Date(),
): Promise<Record<string, WidgetData>> {
  const figure = revenue.figure;
  const window = {
    p_tenant_id: tenant.id,
    p_from: range.from.toISOString(),
    p_to: range.to.toISOString(),
  };
  const types = new Set(config.widgets.map((w) => w.type));
  const needs = (...wanted: WidgetConfig["type"][]) => wanted.some((t) => types.has(t));

  const salesFor = async (grouping: Grouping): Promise<SalesRow[]> => {
    const { data, error } = await supabase.rpc("dashboard_sales_by_period", {
      ...window,
      p_grouping: grouping,
      p_timezone: tenant.timezone,
    });
    if (error) throw new Error(`Could not load sales: ${error.message}`);
    return ((data as Record<string, unknown>[] | null) ?? []).map((row) => ({
      period: String(row.period),
      order_count: num(row.order_count),
      net_sales: num(row.net_sales),
      cost: num(row.cost),
      costed_sales: num(row.costed_sales),
    }));
  };

  // Order totals come from their own query; net sales from the earlier one,
  // so a workspace that never changes the setting sees exactly what it did.
  const revenueFor = async (grouping: Grouping): Promise<RevenueRow[]> => {
    if (figure === "net_sales") {
      return (await salesFor(grouping)).map((row) => ({
        period: row.period,
        order_count: row.order_count,
        revenue: row.net_sales,
      }));
    }
    const { data, error } = await supabase.rpc("money_sales_by_period", {
      ...window,
      p_grouping: grouping,
      p_timezone: tenant.timezone,
      p_figure: figure,
    });
    if (error) throw new Error(`Could not load sales: ${error.message}`);
    return ((data as Record<string, unknown>[] | null) ?? []).map((row) => ({
      period: String(row.period),
      order_count: num(row.order_count),
      revenue: num(row.revenue),
    }));
  };

  /** Revenue for every set of facts a line rule reads, paged past Supabase's 1,000 rows. */
  const lineGroups = async (args: {
    from: Date;
    to: Date;
    grouping: Grouping;
    datedOnly: boolean;
  }): Promise<LineGroup[]> => {
    const rows: LineGroup[] = [];
    for (let page = 0; page < GROUP_PAGES; page++) {
      const { data, error } = await supabase
        .rpc("money_line_revenue", {
          p_tenant_id: tenant.id,
          p_from: args.from.toISOString(),
          p_to: args.to.toISOString(),
          p_grouping: args.grouping,
          p_timezone: tenant.timezone,
          p_figure: figure,
          p_by_class_date: revenue.by_class_date,
          p_dated_only: args.datedOnly,
        })
        .range(page * GROUP_PAGE, page * GROUP_PAGE + GROUP_PAGE - 1);
      if (error) throw new Error(`Could not load revenue by line: ${error.message}`);
      const batch = (data as Record<string, unknown>[] | null) ?? [];
      for (const row of batch) {
        rows.push({
          period: String(row.period),
          order_tags: (row.order_tags as string[] | null) ?? null,
          product_external_id: (row.product_external_id as string | null) ?? null,
          product_tags: (row.product_tags as string[] | null) ?? null,
          product_type: (row.product_type as string | null) ?? null,
          workshop: row.workshop === true,
          dated: row.dated === true,
          revenue_cents: Math.round(num(row.revenue_cents)),
          units: Math.round(num(row.units)),
        });
      }
      if (batch.length < GROUP_PAGE) break;
    }
    return rows;
  };

  /**
   * Paid invoices per period and income account, with what decides their
   * line (their own choice, their customer), paged past Supabase's 1,000
   * rows. A database from before invoices were sorted one by one answers
   * the earlier question, by account only.
   */
  const invoiceGroups = async (grouping: Grouping): Promise<InvoiceGroup[]> => {
    const rows: InvoiceGroup[] = [];
    let fn = "money_invoice_sorted_revenue";
    for (let page = 0; page < GROUP_PAGES; page++) {
      const ask = () =>
        supabase
          .rpc(fn, {
            p_tenant_id: tenant.id,
            p_from: fromDay,
            p_to: toDay,
            p_grouping: grouping,
          })
          .range(page * GROUP_PAGE, page * GROUP_PAGE + GROUP_PAGE - 1);
      let { data, error } = await ask();
      if (error?.code === "PGRST202" && fn !== "money_invoice_revenue") {
        fn = "money_invoice_revenue";
        ({ data, error } = await ask());
      }
      if (error) throw new Error(`Could not load invoices: ${error.message}`);
      const batch = (data as Record<string, unknown>[] | null) ?? [];
      for (const row of batch) {
        rows.push({
          period: String(row.period),
          account_ref: (row.account_ref as string | null) ?? null,
          account: (row.account as string | null) ?? null,
          cents: Math.round(num(row.cents)),
          customer_ref: (row.customer_ref as string | null) ?? null,
          customer: (row.customer as string | null) ?? null,
          sort: (row.sort as string | null) ?? null,
          line_id: (row.line_id as string | null) ?? null,
          split: row.split ?? null,
          invoice_id: (row.invoice_id as string | null) ?? null,
        });
      }
      if (batch.length < GROUP_PAGE) break;
    }
    return rows;
  };

  // Revenue under the page's figure, per grouping the widgets need.
  const revenueGroupings = new Set<Grouping>();
  if (needs("key_figures")) revenueGroupings.add("month");
  for (const widget of config.widgets) {
    if (widget.type === "sales_over_time") {
      revenueGroupings.add(widget.grouping === "auto" ? range.grouping : widget.grouping);
      // Net margin sits beside revenue by month, so a range with books months
      // draws the sales chart by month whatever grouping is asked.
      revenueGroupings.add("month");
    }
  }
  // Net sales: margin is always worked out on them, whichever figure the page
  // shows, and under the net figure they are the revenue too.
  const groupings = new Set<Grouping>(figure === "net_sales" ? revenueGroupings : []);
  if (needs("key_figures", "gross_margin")) groupings.add("month");

  const lineGroupings = new Set<Grouping>();
  const wantsProfit = hasLines(revenue) && needs("profit_by_line", "expenses_by_line");
  if (hasLines(revenue)) {
    for (const widget of config.widgets) {
      if (widget.type === "revenue_by_line" || widget.type === "profit_by_line") {
        lineGroupings.add(range.grouping);
      }
      if (widget.type === "revenue_by_line_over_time") {
        lineGroupings.add(widget.grouping === "auto" ? range.grouping : widget.grouping);
      }
    }
  }
  // Closed months from the books: every revenue figure is worked out month
  // by month (the books close by month), so the month figures are always read.
  const closedBooks =
    revenue.closed_months === "books" &&
    needs(
      "key_figures",
      "sales_over_time",
      "revenue_by_line",
      "revenue_by_line_over_time",
      "profit_by_line",
    );
  if (closedBooks) {
    revenueGroupings.add("month");
    if (figure === "net_sales") groupings.add("month");
    if (hasLines(revenue)) lineGroupings.add("month");
  }
  // The books' revenue beside the shop's, when the setting counts it.
  const books = revenue.books;
  const wantsBooks =
    (books.invoices || books.other_income) &&
    needs("key_figures", "revenue_by_line", "revenue_by_line_over_time", "profit_by_line");
  const invoiceGroupings = new Set<Grouping>(
    wantsBooks && books.invoices
      ? [...lineGroupings, ...(needs("key_figures") || closedBooks ? (["month"] as const) : [])]
      : [],
  );
  const today = startOfLocalDay(localDate(now, tenant.timezone), tenant.timezone);
  // "This month so far": the range starts on the first of this month and runs to today.
  const local = localDate(now, tenant.timezone);
  const fromLocal = localDate(range.from, tenant.timezone);
  const tomorrow = startOfLocalDay(
    (() => {
      const d = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
    })(),
    tenant.timezone,
  );
  const monthSoFar =
    fromLocal.day === 1 &&
    fromLocal.month === local.month &&
    fromLocal.year === local.year &&
    range.to.getTime() === tomorrow.getTime();
  const lastMonthDays = sameDaysLastMonth(local);
  const lastMonthWindow = {
    from: startOfLocalDay(lastMonthDays.from, tenant.timezone),
    to: startOfLocalDay(lastMonthDays.to, tenant.timezone),
  };
  /** Revenue under the page's figure between two instants, in whole cents. */
  const salesBetween = async (from: Date, to: Date): Promise<number> => {
    const args = {
      p_tenant_id: tenant.id,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
      p_grouping: "month",
      p_timezone: tenant.timezone,
    };
    const { data, error } =
      figure === "net_sales"
        ? await supabase.rpc("dashboard_sales_by_period", args)
        : await supabase.rpc("money_sales_by_period", { ...args, p_figure: figure });
    if (error) throw new Error(`Could not load last month's sales: ${error.message}`);
    return ((data as Record<string, unknown>[] | null) ?? []).reduce(
      (sum, row) => sum + Math.round(num(row.net_sales ?? row.revenue) * 100),
      0,
    );
  };
  const farAhead = new Date(today);
  farAhead.setUTCFullYear(farAhead.getUTCFullYear() + DEFERRED_YEARS);

  // Expenses and profit by line: the books' days in the workspace's timezone.
  const fromDay = dayKey(localDate(range.from, tenant.timezone));
  const toDay = dayKey(localDate(range.to, tenant.timezone));
  const profitSettings = wantsProfit ? await loadProfitSettings(supabase, tenant.id) : null;
  // Month-by-month entries and the account choices, for profit by line. The
  // explanation is allowed to fail; the entries are part of the figure.
  const [entryRows, sortingBody] = wantsProfit
    ? await Promise.all([
        supabase
          .from("money_line_entries")
          .select("kind, month, subject, amount_cents")
          .eq("tenant_id", tenant.id)
          .gte("month", `${fromDay.slice(0, 7)}-01`)
          .lt("month", toDay)
          .limit(1000)
          .then(({ data, error }) => {
            if (error) throw new Error(`Could not load the month entries: ${error.message}`);
            return ((data as Record<string, unknown>[] | null) ?? []).map((row) => ({
              kind: String(row.kind),
              month: String(row.month),
              subject: String(row.subject),
              amount_cents: num(row.amount_cents),
            }));
          }),
        supabase
          .from("configs")
          .select("body")
          .eq("tenant_id", tenant.id)
          .eq("module", DASHBOARD_MODULE)
          .eq("key", EXPENSES_KEY)
          .maybeSingle()
          .then(
            ({ data }) => (data as { body?: unknown } | null)?.body,
            () => undefined,
          ),
      ])
    : [[], undefined];
  const entries = monthEntries(entryRows);
  const feeds = wantsProfit
    ? revenue.lines.map((line) => ({
        id: line.id,
        name: line.name,
        lines: lineExpensesExplained(parseExpenseSorting(sortingBody), line.id, line.name),
      }))
    : [];

  /** Sorted expenses added up per way of sorting, paged past Supabase's 1,000 rows. */
  const expenseGroups = async (): Promise<ExpenseGroup[]> => {
    const rows: ExpenseGroup[] = [];
    for (let page = 0; page < GROUP_PAGES; page++) {
      const { data, error } = await supabase
        .rpc("money_expense_totals", {
          p_tenant_id: tenant.id,
          p_from: fromDay,
          p_to: toDay,
          p_grouping: "month",
        })
        .range(page * GROUP_PAGE, page * GROUP_PAGE + GROUP_PAGE - 1);
      if (error) throw new Error(`Could not load expenses: ${error.message}`);
      const batch = (data as Record<string, unknown>[] | null) ?? [];
      for (const row of batch) {
        rows.push({
          sort: (row.sort as ExpenseGroup["sort"]) ?? null,
          line: (row.line_id as string | null) ?? null,
          split: (row.split as Record<string, number> | null) ?? null,
          cents: Math.round(num(row.cents)),
        });
      }
      if (batch.length < GROUP_PAGE) break;
    }
    return rows;
  };

  /** The shop's item costs per line, when the workspace counts cost of goods that way. */
  const itemCosts = async (): Promise<Map<string, number>> => {
    const out = new Map<string, number>();
    for (let page = 0; page < GROUP_PAGES; page++) {
      const { data, error } = await supabase
        .rpc("money_line_item_costs", {
          p_tenant_id: tenant.id,
          p_from: range.from.toISOString(),
          p_to: range.to.toISOString(),
        })
        .range(page * GROUP_PAGE, page * GROUP_PAGE + GROUP_PAGE - 1);
      if (error) throw new Error(`Could not load item costs: ${error.message}`);
      const batch = (data as Record<string, unknown>[] | null) ?? [];
      for (const row of batch) {
        const line = lineFor(
          revenue,
          factsOf({
            order_tags: (row.order_tags as string[] | null) ?? null,
            product_tags: (row.product_tags as string[] | null) ?? null,
            product_type: (row.product_type as string | null) ?? null,
            workshop: row.workshop === true,
          }),
        );
        if (line) out.set(line, (out.get(line) ?? 0) + Math.round(num(row.cost_cents)));
      }
      if (batch.length < GROUP_PAGE) break;
    }
    return out;
  };

  // Cash health reads the books' complete months; concentration reads each
  // line's revenue over the same recent months.
  const wantsHealth = needs("health_check", "runway", "revenue_growth");
  const healthSettings = wantsHealth ? await loadHealthSettings(supabase, tenant.id) : null;
  const thisMonth = currentMonth(now, tenant.timezone);
  const monthStart = (month: string) => {
    const [year, m] = month.split("-").map(Number);
    return startOfLocalDay({ year, month: m, day: 1 }, tenant.timezone);
  };
  const recentLines =
    healthSettings && hasLines(revenue) && needs("health_check")
      ? (() => {
          const [year, m] = thisMonth.split("-").map(Number);
          const back = new Date(Date.UTC(year, m - 1 - healthSettings.compare_months, 1));
          return lineGroups({
            from: monthStart(
              `${back.getUTCFullYear()}-${String(back.getUTCMonth() + 1).padStart(2, "0")}`,
            ),
            to: monthStart(thisMonth),
            grouping: "month",
            datedOnly: false,
          });
        })()
      : Promise.resolve(null);

  // The books' monthly reports (a few years of months at most), and only the
  // latest of the reports kept by day, so a long history never crowds them out.
  const wantsMonths =
    closedBooks ||
    (wantsBooks && books.other_income) ||
    needs(
      "gross_margin",
      "key_figures",
      "sales_over_time",
      "health_check",
      "runway",
      "revenue_growth",
      "cash_flow",
      "operating_profit",
      "books_summary",
    );
  const latestOf = (kind: string) =>
    supabase
      .from("financial_snapshots")
      .select("kind, period_start, data")
      .eq("tenant_id", tenant.id)
      .eq("kind", kind)
      .order("period_start", { ascending: false })
      .limit(1)
      .maybeSingle();

  // Debts for the two debt tiles and their notes: row-level security hands
  // them to owners and admins only. Allowed to fail: cash health stands
  // without them.
  const debtsFor = needs("health_check")
    ? Promise.all([loadDebts(supabase, tenant.id), loadDebtSettings(supabase, tenant.id)]).catch(
        (err) => {
          console.warn(`Debt tiles left out: ${err instanceof Error ? err.message : err}`);
          return null;
        },
      )
    : Promise.resolve(null);

  const [
    salesEntries,
    revenueEntries,
    lineEntries,
    deferredGroups,
    products,
    channels,
    monthly,
    balance,
    aging,
    anyOrder,
    expenseRows,
    costsByLine,
    anyExpense,
    healthLines,
    invoiceEntries,
    lastMonthSales,
    shippingRows,
  ] = await Promise.all([
    Promise.all([...groupings].map(async (g) => [g, await salesFor(g)] as const)),
    figure === "net_sales"
      ? Promise.resolve([] as (readonly [Grouping, RevenueRow[]])[])
      : Promise.all([...revenueGroupings].map(async (g) => [g, await revenueFor(g)] as const)),
    Promise.all(
      [...lineGroupings].map(
        async (g) =>
          [
            g,
            await lineGroups({ from: range.from, to: range.to, grouping: g, datedOnly: false }),
          ] as const,
      ),
    ),
    needs("deferred_revenue")
      ? lineGroups({ from: today, to: farAhead, grouping: "month", datedOnly: true })
      : Promise.resolve([] as LineGroup[]),
    needs("top_products")
      ? supabase.rpc("dashboard_top_products", {
          ...window,
          p_limit: Math.max(
            ...config.widgets.map((w) => (w.type === "top_products" ? w.limit : 0)),
            3,
          ),
        })
      : null,
    needs("sales_by_channel")
      ? figure === "net_sales"
        ? supabase.rpc("dashboard_sales_by_channel", window)
        : supabase.rpc("money_sales_by_channel", { ...window, p_figure: figure })
      : null,
    wantsMonths
      ? supabase
          .from("financial_snapshots")
          .select("kind, period_start, data")
          .eq("tenant_id", tenant.id)
          .in("kind", ["profit_and_loss", "cash_flow"])
          .order("period_start", { ascending: true })
          .limit(1000)
      : null,
    needs("cash_on_hand", "runway", "health_check", "books_summary")
      ? latestOf("balance_sheet")
      : null,
    needs("ar_aging") ? latestOf("ar_aging") : null,
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id),
    wantsProfit ? expenseGroups() : Promise.resolve([] as ExpenseGroup[]),
    profitSettings?.cost_of_goods === "shop_item_costs" ? itemCosts() : Promise.resolve(null),
    wantsProfit
      ? supabase
          .from("book_expenses")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenant.id)
      : Promise.resolve({ count: 0 }),
    recentLines,
    Promise.all([...invoiceGroupings].map(async (g) => [g, await invoiceGroups(g)] as const)),
    monthSoFar && needs("key_figures")
      ? salesBetween(lastMonthWindow.from, lastMonthWindow.to)
      : null,
    needs("shipping_margin")
      ? supabase
          .rpc("money_shipping_by_month", {
            ...window,
            p_timezone: tenant.timezone,
          })
          .then(({ data, error }) => {
            if (error) throw new Error(`Could not load shipping: ${error.message}`);
            return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
              month: String(r.month),
              orders: num(r.orders),
              collected_cents: Math.round(num(r.collected_cents)),
              cost_cents: Math.round(num(r.cost_cents)),
              costed: num(r.costed),
            }));
          })
      : null,
  ]);
  for (const result of [products, channels, monthly, balance, aging]) {
    if (result?.error) throw new Error(`Could not load the dashboard: ${result.error.message}`);
  }

  const sales = new Map(salesEntries);
  const revenueRows = (grouping: Grouping): RevenueRow[] =>
    figure === "net_sales"
      ? (sales.get(grouping) ?? []).map((row) => ({
          period: row.period,
          order_count: row.order_count,
          revenue: row.net_sales,
        }))
      : (new Map(revenueEntries).get(grouping) ?? []);
  const lines = new Map(lineEntries);
  const hasOrders = (anyOrder.count ?? 0) > 0;
  const snaps = ((monthly?.data as Snapshot[] | null) ?? []).map((s) => ({
    ...s,
    data: s.data ?? {},
  }));
  const asSnapshot = (row: unknown): Snapshot | null =>
    row ? { ...(row as Snapshot), data: (row as Snapshot).data ?? {} } : null;
  const latestSheet = asSnapshot(balance?.data);
  const latestAging = asSnapshot(aging?.data);
  // The calendar months the range touches, in the workspace's timezone.
  const inRange = new Set(rangeMonths(range, tenant.timezone));
  const profitMonths = snaps.filter(
    (s) => s.kind === "profit_and_loss" && inRange.has(s.period_start.slice(0, 7)),
  );
  const bookMonths = snaps.filter((s) => s.kind === "profit_and_loss").map(bookMonthOf);
  const cashMonths = snaps.filter((s) => s.kind === "cash_flow").map(cashMonthOf);
  // Last month's running costs in the books, for break-even pace (the earlier dashboard's target).
  const lastMonthKey = `${lastMonthDays.from.year}-${String(lastMonthDays.from.month).padStart(2, "0")}`;
  const lastBooksMonth = snaps.find(
    (s) => s.kind === "profit_and_loss" && s.period_start.slice(0, 7) === lastMonthKey,
  );
  const lastBooksMonthCosts = lastBooksMonth
    ? Math.round(num(lastBooksMonth.data.expenses) * 100)
    : null;
  const cashCents = latestSheet ? Math.round(num(latestSheet.data.cash) * 100) : null;
  const health =
    healthSettings && bookMonths.length > 0
      ? healthCheck(
          {
            books: bookMonths,
            cash: cashMonths,
            current: thisMonth,
            cashOnHand: cashCents,
            lines: healthLines
              ? totalsByLine(revenue, healthLines).map((line) => ({
                  name: line.name,
                  cents: line.cents,
                }))
              : null,
            settings: healthSettings,
          },
          (cents) => formatMoney(cents / 100, tenant.currency ?? "USD"),
        )
      : null;
  const debtBits = await debtsFor;
  const debt =
    health && healthSettings && debtBits && debtBits[0].length > 0
      ? debtHealth({
          debts: debtBits[0],
          complete: health.complete,
          compareMonths: healthSettings.compare_months,
          operatingMargin: health.margins.operating,
          settings: debtBits[1],
          money: (cents) => formatMoney(cents / 100, tenant.currency ?? "USD"),
        })
      : null;
  const monthPoint = (month: string, value: number | null): Point => ({
    key: `${month}-01`,
    label: periodLabel(`${month}-01`, "month"),
    longLabel: periodLabel(`${month}-01`, "month", true),
    value,
  });

  const pointsFor = (grouping: Grouping, valueOf: (key: string) => number | null): Point[] =>
    periodKeys({ ...range, grouping }, tenant.timezone).map((key) => ({
      key,
      label: periodLabel(key, grouping),
      longLabel: periodLabel(key, grouping, true),
      value: valueOf(key),
    }));
  const series = (
    grouping: Grouping,
    valueOf: (row: SalesRow | undefined) => number | null,
  ): Point[] => {
    const byPeriod = new Map((sales.get(grouping) ?? []).map((row) => [row.period, row]));
    return pointsFor(grouping, (key) => valueOf(byPeriod.get(key)));
  };

  const storeMargin = (rows: SalesRow[]) => {
    const costed = rows.reduce((sum, r) => sum + r.costed_sales, 0);
    const cost = rows.reduce((sum, r) => sum + r.cost, 0);
    const all = rows.reduce((sum, r) => sum + r.net_sales, 0);
    return {
      overall: costed > 0 ? (costed - cost) / costed : null,
      coverage: all > 0 ? Math.min(1, costed / all) : null,
    };
  };
  const booksMargin = () => {
    const income = profitMonths.reduce((sum, s) => sum + num(s.data.income), 0);
    const gross = profitMonths.reduce((sum, s) => sum + num(s.data.gross_profit), 0);
    return income > 0 ? gross / income : null;
  };

  // Other income from the books' months the range touches; invoices per grouping.
  const otherIncomeMonths = profitMonths.map((s) => ({
    month: s.period_start.slice(0, 7),
    cents:
      typeof s.data.other_income_cents === "number" ? Math.round(s.data.other_income_cents) : null,
  }));
  const invoicesBy = new Map(invoiceEntries);

  // Closed months from the books (`closed-months.ts`): the complete months
  // the range covers whole and the books have, month by month, with the
  // shop's own split for the lines.
  const nextMonth = (month: string) => {
    const [year, m] = month.split("-").map(Number);
    const d = new Date(Date.UTC(year, m, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const allMonths = rangeMonths(range, tenant.timezone);
  const fromBooks = closedBooks
    ? booksMonths({
        closed: revenue.closed_months,
        whole: allMonths.filter(
          (m) =>
            monthStart(m).getTime() >= range.from.getTime() &&
            monthStart(nextMonth(m)).getTime() <= range.to.getTime(),
        ),
        current: thisMonth,
        income: new Map(
          snaps
            .filter(
              (s) =>
                s.kind === "profit_and_loss" &&
                (typeof s.data.income === "number" || typeof s.data.income === "string"),
            )
            .map((s) => [s.period_start.slice(0, 7), bookMonthOf(s).income]),
        ),
      })
    : new Set<string>();
  const monthOfPeriod = (period: string) => period.slice(0, 7);
  const lineIds = hasLines(revenue) ? revenue.lines.map((l) => l.id) : [];
  const closed: RangeRevenue | null =
    fromBooks.size > 0
      ? (() => {
          const shopByMonth = new Map(
            revenueRows("month").map((row) => [
              monthOfPeriod(row.period),
              Math.round(row.revenue * 100),
            ]),
          );
          const keys = allMonths.map((m) => `${m}-01`);
          const shopLines = hasLines(revenue)
            ? seriesByLine(revenue, lines.get("month") ?? [], keys)
            : [];
          const invoiceLines =
            books.invoices && wantsBooks
              ? bookRevenue(revenue, invoicesBy.get("month") ?? [], []).invoicesByPeriod
              : new Map<string, Map<string, number>>();
          const income = new Map(
            snaps
              .filter((s) => s.kind === "profit_and_loss")
              .map((s) => [s.period_start.slice(0, 7), bookMonthOf(s).income]),
          );
          return rangeRevenue(
            allMonths.map((m) => ({
              month: m,
              shop: shopByMonth.get(m) ?? 0,
              shopLines: new Map(shopLines.map((l) => [l.id, l.cents.get(`${m}-01`) ?? 0])),
              invoiceLines: new Map(
                lineIds.map((id) => [id, invoiceLines.get(id)?.get(`${m}-01`) ?? 0]),
              ),
              books: fromBooks.has(m) ? (income.get(m) ?? 0) : null,
            })),
            lineIds,
            { to: revenue.books_extra, line: revenue.books_extra_line },
          );
        })()
      : null;
  /** A month's revenue as the key figures count it (invoices beside a shop month are said apart). */
  const shownCents = (m: MonthFigure) => (m.source === "books" ? m.total : m.shop);
  const closedNote = closed
    ? [
        mixNote(
          closed.fromBooks,
          closed.fromShop,
          (m) => periodLabel(`${m}-01`, "month", true),
          thisMonth,
        ) ??
          (closed.fromShop.length === 0
            ? closed.extraTo.to === "share" || lineIds.length === 0
              ? "Every month here is from your books, shared among your lines as your shop's sales were."
              : "Every month here is from your books; each line keeps your shop's own sales."
            : null),
        // Where the books' income above the shop's went (`books_extra`).
        extraNote(
          closed,
          (id) => revenue.lines.find((l) => l.id === id)?.name ?? null,
          (cents) => formatMoney(cents / 100, tenant.currency ?? "USD"),
          lineIds.length > 0,
        ),
      ]
        .filter(Boolean)
        .join(" ") || null
    : null;
  /**
   * The range's revenue in whole cents as the key figures state it: a books
   * month's income, the shop's sales for the rest. The Sales chart's months
   * and its total come from the same table, so the two always agree.
   */
  const closedCents = closed ? closed.months.reduce((sum, m) => sum + shownCents(m), 0) : 0;
  /** In a range with books months, the months still on the shop's figure, in words. */
  const shopMonthWords = new Map(
    (closed?.fromShop ?? []).map((m) => [
      `${m}-01`,
      m === thisMonth ? "so far, from your shop" : "from your shop",
    ]),
  );
  /** Charts by month over a books range: a shop month says so in its tooltip and table row. */
  /** The books' net income beside each month of a sales chart (see the widget's `net`). */
  const netBeside = (
    points: Point[],
    grouping: Grouping,
  ): { points: Point[]; shares: (number | null)[]; total: number } | null => {
    if (grouping !== "month" || profitMonths.length === 0) return null;
    const byMonth = new Map(profitMonths.map((s) => [s.period_start.slice(0, 7), s]));
    const netPoints = points.map((p) => {
      const month = byMonth.get(p.key.slice(0, 7));
      return { ...p, value: month ? num(month.data.net_income) : null };
    });
    const shares = points.map((p) => {
      const month = byMonth.get(p.key.slice(0, 7));
      if (!month || !(num(month.data.income) > 0)) return null;
      return num(month.data.net_income) / num(month.data.income);
    });
    const total = netPoints.reduce((sum, p) => sum + (p.value ?? 0), 0);
    return { points: netPoints, shares, total };
  };
  const markShopMonths = (points: Point[]): Point[] =>
    points.map((p) => {
      const words = shopMonthWords.get(p.key);
      return words ? { ...p, longLabel: `${p.longLabel} (${words})` } : p;
    });
  /** And on the chart itself: the month in progress, else the last month on the shop's figure. */
  const shopMarker = (() => {
    const month = closed?.fromShop.includes(thisMonth) ? thisMonth : closed?.fromShop.at(-1);
    if (!month) return null;
    return {
      key: `${month}-01`,
      label: month === thisMonth ? "So far, from your shop" : "From your shop",
    };
  })();
  /** A range too short to hold a month the books have closed: the shop's own chart, said so. */
  const shortRangeNote =
    closedBooks && !closed
      ? "These are your shop's sales. Once a month has ended and your books have it, the books' figure takes over, by month."
      : null;
  /** The shop's own part of each line: its sales in the months on the shop's figure. */
  const closedShopLines = new Map<string, number>(lineIds.map((id) => [id, 0]));
  if (closed) {
    const shopMonths = new Set(closed.fromShop.map((m) => `${m}-01`));
    for (const line of hasLines(revenue)
      ? seriesByLine(revenue, lines.get("month") ?? [], [...shopMonths])
      : []) {
      closedShopLines.set(
        line.id,
        [...line.cents.values()].reduce((a, b) => a + b, 0),
      );
    }
  }

  // Beside the shop: a books month's invoices are already in its income, so
  // they're left out here once that month comes from the books.
  const booksFor = (grouping: Grouping, beside = false): BookRevenue | null =>
    wantsBooks
      ? bookRevenue(
          revenue,
          (invoicesBy.get(grouping) ?? []).filter(
            (g) => !(beside && closed && fromBooks.has(monthOfPeriod(g.period))),
          ),
          otherIncomeMonths,
        )
      : null;
  /** Other income counted in a line (it is never in a books month's income). */
  const otherOnLine = (b: BookRevenue | null, id: string) =>
    b && books.other_income && books.other_income_line === id && b.otherUnplaced === 0
      ? b.otherIncome
      : 0;

  let profit: ProfitSum | null = null;
  const profitBooks = wantsProfit ? booksFor(closed ? "month" : range.grouping, true) : null;
  const shopByLine = closed
    ? closedShopLines
    : new Map(
        totalsByLine(revenue, lines.get(range.grouping) ?? []).map((line) => [line.id, line.cents]),
      );
  /** Each line's revenue from the books: a books month's share, invoices, other income. */
  const booksByLine = (id: string) =>
    closed
      ? (closed.byLine.get(id) ?? 0) - (closedShopLines.get(id) ?? 0) + otherOnLine(profitBooks, id)
      : (profitBooks?.byLine.get(id) ?? 0);
  const parts = monthParts(fromDay, toDay);
  const typedByLine = typedRevenue(entries, parts);
  if (wantsProfit && profitSettings) {
    profit = profitByLine({
      lines: revenue.lines,
      revenue: new Map(
        revenue.lines.map((line) => [
          line.id,
          (shopByLine.get(line.id) ?? 0) + booksByLine(line.id) + (typedByLine.get(line.id) ?? 0),
        ]),
      ),
      cogs: costsByLine,
      expenses: expenseRows,
      settings: profitSettings,
      parts,
      entries,
    });
  }
  const hasExpenses = (anyExpense.count ?? 0) > 0;

  const out: Record<string, WidgetData> = {};
  for (const widget of config.widgets) {
    switch (widget.type) {
      case "key_figures": {
        if (!hasOrders) {
          out[widget.id] = { type: "empty", needs: "shopify" };
          break;
        }
        const rows = sales.get("month") ?? [];
        const counted = revenueRows("month");
        const total = counted.reduce((sum, r) => sum + r.revenue, 0);
        const orders = counted.reduce((sum, r) => sum + r.order_count, 0);
        // With closed months from the books: their income, and the shop's
        // sales for the rest (what the books add beside is said apart).
        const shown = closed ? closedCents / 100 : total;
        out[widget.id] = {
          type: "key_figures",
          figure,
          sales: shown,
          orders,
          averageOrder: orders > 0 ? total / orders : null,
          margin: profitMonths.length > 0 ? booksMargin() : storeMargin(rows).overall,
          fromBooks: (() => {
            const b = booksFor("month", true);
            return b ? bookRevenueTotal(b) : null;
          })(),
          closedNote,
          ordersFromShop: closed !== null,
          booksExtra: closed
            ? {
                extra: closed.extra,
                books: closed.months
                  .filter((m) => m.source === "books")
                  .reduce((sum, m) => sum + m.total, 0),
              }
            : null,
          pace: monthSoFar
            ? breakEvenPace({
                revenue: Math.round(total * 100),
                day: local.day,
                daysInMonth: new Date(Date.UTC(local.year, local.month, 0)).getUTCDate(),
                target: lastBooksMonthCosts,
              })
            : null,
          againstLastMonth:
            monthSoFar && lastMonthSales !== null
              ? againstLastMonth(Math.round(total * 100), lastMonthSales)
              : null,
        };
        break;
      }
      case "sales_over_time": {
        if (!hasOrders) {
          out[widget.id] = { type: "empty", needs: "shopify" };
          break;
        }
        // A range with books months is drawn by month from the key figures'
        // own month table (the books close by month, so a day or a week of
        // theirs doesn't exist); its total is that table's, to the cent.
        if (closed) {
          const byMonth = new Map(closed.months.map((m) => [`${m.month}-01`, shownCents(m)]));
          const points = markShopMonths(pointsFor("month", (key) => (byMonth.get(key) ?? 0) / 100));
          out[widget.id] = {
            type: "sales_over_time",
            figure,
            points,
            grouping: "month",
            total: closedCents / 100,
            closedNote,
            marker: shopMarker,
            net: netBeside(points, "month"),
          };
          break;
        }
        const asked = widget.grouping === "auto" ? range.grouping : widget.grouping;
        const grouping = profitMonths.length > 0 ? "month" : asked;
        const byPeriod = new Map(revenueRows(grouping).map((row) => [row.period, row.revenue]));
        const points = pointsFor(grouping, (key) => byPeriod.get(key) ?? 0);
        out[widget.id] = {
          type: "sales_over_time",
          figure,
          points,
          grouping,
          total: points.reduce((sum, p) => sum + (p.value ?? 0), 0),
          closedNote: shortRangeNote,
          net: netBeside(points, grouping),
        };
        break;
      }
      case "gross_margin": {
        const useBooks =
          widget.source === "books" || (widget.source === "auto" && profitMonths.length > 0);
        if (useBooks) {
          if (profitMonths.length === 0) {
            out[widget.id] = { type: "empty", needs: "quickbooks" };
            break;
          }
          out[widget.id] = {
            type: "gross_margin",
            source: "books",
            coverage: null,
            overall: booksMargin(),
            points: profitMonths.map((s) => ({
              key: s.period_start,
              label: periodLabel(s.period_start, "month"),
              longLabel: periodLabel(s.period_start, "month", true),
              value: num(s.data.income) > 0 ? num(s.data.gross_profit) / num(s.data.income) : null,
            })),
            net: profitMonths.map((s) => ({
              key: s.period_start,
              label: periodLabel(s.period_start, "month"),
              longLabel: periodLabel(s.period_start, "month", true),
              value: num(s.data.income) > 0 ? num(s.data.net_income) / num(s.data.income) : null,
            })),
          };
          break;
        }
        if (!hasOrders) {
          out[widget.id] = { type: "empty", needs: "shopify" };
          break;
        }
        const rows = sales.get("month") ?? [];
        out[widget.id] = {
          type: "gross_margin",
          source: "store",
          net: null,
          ...storeMargin(rows),
          points: series("month", (row) =>
            row && row.costed_sales > 0 ? (row.costed_sales - row.cost) / row.costed_sales : null,
          ),
        };
        break;
      }
      case "top_products": {
        const rows = ((products?.data as Record<string, unknown>[] | null) ?? []).slice(
          0,
          widget.limit,
        );
        out[widget.id] =
          rows.length === 0 && !hasOrders
            ? { type: "empty", needs: "shopify" }
            : {
                type: "top_products",
                fromShop: closed !== null,
                rows: rows.map((row) => ({
                  name: String(row.title),
                  value: num(row.revenue),
                  detail: `${num(row.units)} sold`,
                })),
              };
        break;
      }
      case "sales_by_channel": {
        const rows = (channels?.data as Record<string, unknown>[] | null) ?? [];
        out[widget.id] =
          rows.length === 0 && !hasOrders
            ? { type: "empty", needs: "shopify" }
            : {
                type: "sales_by_channel",
                figure,
                fromShop: closed !== null,
                total: rows.reduce((sum, row) => sum + num(row.net_sales ?? row.revenue), 0),
                rows: rows.map((row) => ({
                  name: String(row.channel),
                  value: num(row.net_sales ?? row.revenue),
                  detail: `${num(row.order_count)} ${num(row.order_count) === 1 ? "order" : "orders"}`,
                })),
              };
        break;
      }
      case "cash_on_hand": {
        const sheet = latestSheet;
        out[widget.id] = sheet
          ? { type: "cash_on_hand", cash: num(sheet.data.cash), asOf: sheet.period_start }
          : { type: "empty", needs: "quickbooks" };
        break;
      }
      case "revenue_by_line": {
        if (!hasLines(revenue)) {
          out[widget.id] = { type: "empty", needs: "lines" };
          break;
        }
        if (!hasOrders) {
          out[widget.id] = { type: "empty", needs: "shopify" };
          break;
        }
        const b = booksFor(closed ? "month" : range.grouping, true);
        const totals = closed
          ? revenue.lines.map((line) => ({
              id: line.id,
              name: line.name,
              cents: (closed.byLine.get(line.id) ?? 0) + otherOnLine(b, line.id),
              units: 0,
              isDefault: line.id === revenue.default_line,
            }))
          : totalsByLine(revenue, lines.get(range.grouping) ?? []).map((line) => ({
              ...line,
              cents: line.cents + (b?.byLine.get(line.id) ?? 0),
            }));
        // The books' extra set beside the lines has its own row (`books_extra` beside).
        const extraBeside = closed?.extraBeside ?? 0;
        const other = (b?.otherUnplaced ?? 0) + (closed?.unplaced ?? 0) - extraBeside;
        const sum = totals.reduce((acc, line) => acc + line.cents, 0) + other + extraBeside;
        out[widget.id] = {
          type: "revenue_by_line",
          figure,
          byClassDate: revenue.by_class_date,
          total: sum / 100,
          books: b ? booksPart(b) : null,
          closedNote,
          rows: [
            ...totals.map((line) => ({
              name: line.name,
              value: line.cents / 100,
              detail: [
                sum > 0 ? formatPercent(line.cents / sum) : null,
                line.isDefault ? "and anything no rule matched" : null,
              ]
                .filter(Boolean)
                .join(" "),
            })),
            ...(other !== 0
              ? [
                  {
                    name: "Other revenue",
                    value: other / 100,
                    detail: [sum > 0 ? formatPercent(other / sum) : null, "from your books"]
                      .filter(Boolean)
                      .join(" "),
                  },
                ]
              : []),
            ...(extraBeside !== 0
              ? [
                  {
                    name: EXTRA_BESIDE_NAME,
                    value: extraBeside / 100,
                    detail: [
                      sum > 0 ? formatPercent(extraBeside / sum) : null,
                      "more than your shop's sales",
                    ]
                      .filter(Boolean)
                      .join(" "),
                  },
                ]
              : []),
          ],
        };
        break;
      }
      case "revenue_by_line_over_time": {
        if (!hasLines(revenue)) {
          out[widget.id] = { type: "empty", needs: "lines" };
          break;
        }
        if (!hasOrders) {
          out[widget.id] = { type: "empty", needs: "shopify" };
          break;
        }
        // Books months in the range: by month, from the key figures' month table.
        const grouping = closed
          ? "month"
          : widget.grouping === "auto"
            ? range.grouping
            : widget.grouping;
        const keys = periodKeys({ ...range, grouping }, tenant.timezone);
        const byMonth = closed !== null;
        const b = booksFor(grouping, byMonth);
        // Other income is kept by month in the books, so it joins a chart by month only.
        const otherLine =
          b && grouping === "month" && books.other_income_line ? books.other_income_line : null;
        const closedLines = byMonth
          ? revenue.lines.map((line) => ({
              id: line.id,
              name: line.name,
              cents: new Map(
                keys.map((key) => [
                  key,
                  closed.months.find((m) => `${m.month}-01` === key)?.byLine.get(line.id) ?? 0,
                ]),
              ),
            }))
          : null;
        out[widget.id] = {
          type: "revenue_by_line_over_time",
          figure,
          byClassDate: revenue.by_class_date,
          grouping,
          withBooks: b !== null,
          closedNote: closed ? closedNote : shortRangeNote,
          series: [
            ...(closedLines ?? seriesByLine(revenue, lines.get(grouping) ?? [], keys)).map(
              (line) => {
                // Invoices are already in the closed table's lines.
                for (const [period, cents] of closedLines
                  ? []
                  : (b?.invoicesByPeriod.get(line.id) ?? [])) {
                  if (line.cents.has(period)) {
                    line.cents.set(period, (line.cents.get(period) ?? 0) + cents);
                  }
                }
                if (otherLine === line.id) {
                  for (const month of otherIncomeMonths) {
                    const key = `${month.month}-01`;
                    if (month.cents !== null && line.cents.has(key)) {
                      line.cents.set(key, (line.cents.get(key) ?? 0) + month.cents);
                    }
                  }
                }
                const points = pointsFor(grouping, (key) => (line.cents.get(key) ?? 0) / 100);
                return {
                  id: line.id,
                  name: line.name,
                  points: byMonth ? markShopMonths(points) : points,
                  total: [...line.cents.values()].reduce((a, b) => a + b, 0) / 100,
                  marker: byMonth ? shopMarker : null,
                };
              },
            ),
            // A books month with no shop sales to share it by: beside the lines,
            // so the charts still add up to the key figure.
            ...(closed && closed.unplaced - closed.extraBeside !== 0
              ? (() => {
                  const unplaced = new Map(
                    closed.months.map((m) => [`${m.month}-01`, m.unplaced - m.extraBeside]),
                  );
                  return [
                    {
                      id: "other-from-books",
                      name: "Other revenue, from your books",
                      beside: true,
                      points: markShopMonths(
                        pointsFor("month", (key) => (unplaced.get(key) ?? 0) / 100),
                      ),
                      total: (closed.unplaced - closed.extraBeside) / 100,
                      marker: shopMarker,
                    },
                  ];
                })()
              : []),
            // The books' income above the shop's, set beside the lines (`books_extra`).
            ...(closed && closed.extraBeside !== 0
              ? (() => {
                  const extra = new Map(closed.months.map((m) => [`${m.month}-01`, m.extraBeside]));
                  return [
                    {
                      id: "extra-from-books",
                      name: EXTRA_BESIDE_NAME,
                      beside: true,
                      points: markShopMonths(
                        pointsFor("month", (key) => (extra.get(key) ?? 0) / 100),
                      ),
                      total: closed.extraBeside / 100,
                      marker: shopMarker,
                    },
                  ];
                })()
              : []),
          ],
        };
        break;
      }
      case "deferred_revenue": {
        if (!hasOrders) {
          out[widget.id] = { type: "empty", needs: "shopify" };
          break;
        }
        const cents = deferredGroups.reduce((sum, g) => sum + g.revenue_cents, 0);
        out[widget.id] = {
          type: "deferred_revenue",
          figure,
          byClassDate: revenue.by_class_date,
          total: cents / 100,
          places: deferredGroups.reduce((sum, g) => sum + g.units, 0),
          rows: hasLines(revenue)
            ? totalsByLine(revenue, deferredGroups)
                .filter((line) => line.cents !== 0)
                .map((line) => ({
                  name: line.name,
                  value: line.cents / 100,
                  detail: `${line.units} ${line.units === 1 ? "place" : "places"}`,
                }))
            : [],
        };
        break;
      }
      case "profit_by_line": {
        if (!hasLines(revenue) || !profit || !profitSettings) {
          out[widget.id] = { type: "empty", needs: "lines" };
          break;
        }
        if (!hasExpenses && !hasOrders) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        out[widget.id] = {
          type: "profit_by_line",
          figure,
          byClassDate: revenue.by_class_date,
          cogs: profitSettings.cost_of_goods,
          rows: profit.rows,
          profit: profit.profit,
          unsorted: profit.unsorted,
          setAside: profit.setAside,
          sharedUnsplit: profit.sharedUnsplit,
          monthlyCosts: profitSettings.monthly_costs.length,
          sources: revenue.lines.map((line) => ({
            id: line.id,
            shop: shopByLine.get(line.id) ?? 0,
            books: booksByLine(line.id),
            typed: typedByLine.get(line.id) ?? 0,
          })),
          books: profitBooks ? booksPart(profitBooks) : null,
          closedNote,
          changedMonths: new Set([...entries.cost.values()].flatMap((months) => [...months.keys()]))
            .size,
          feeds,
        };
        break;
      }
      case "expenses_by_line": {
        if (!hasLines(revenue) || !profit) {
          out[widget.id] = { type: "empty", needs: "lines" };
          break;
        }
        if (!hasExpenses) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        out[widget.id] = {
          type: "expenses_by_line",
          rows: profit.rows.map((row) => ({
            id: row.id,
            name: row.name,
            direct: row.direct,
            shared: row.shared,
          })),
          unsorted: profit.unsorted,
          setAside: profit.setAside,
          // Only the shared expenses here: monthly costs aren't in the books.
          sharedUnsplit: profit.sharedExpensesUnsplit,
          feeds,
        };
        break;
      }
      case "health_check": {
        if (!health || !healthSettings) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        out[widget.id] = {
          type: "health_check",
          through: health.complete.at(-1)?.month ?? null,
          partial: health.partial,
          runway: health.runway && health.burn ? { ...health.runway, burn: health.burn } : null,
          growth:
            health.growth.growth !== null && health.growth.standing
              ? {
                  value: health.growth.growth,
                  standing: health.growth.standing,
                  window: healthSettings.compare_months,
                }
              : null,
          margin:
            health.margins.gross !== null && health.margins.standing
              ? {
                  gross: health.margins.gross,
                  operating: health.margins.operating,
                  standing: health.margins.standing,
                }
              : null,
          concentration: health.concentration,
          hasLines: hasLines(revenue),
          notes: [...health.notes, ...(debt?.notes ?? [])],
          debt: debt
            ? {
                owed: debt.owed,
                monthly: debt.monthly,
                toRevenue: debt.toRevenue,
                coverage: debt.coverage,
              }
            : null,
        };
        break;
      }
      case "runway": {
        if (!latestSheet || cashCents === null) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        const accounts = Array.isArray(latestSheet.data.bank_accounts)
          ? (latestSheet.data.bank_accounts as { name: unknown; cents: unknown }[])
              .filter((a) => typeof a.name === "string")
              .map((a) => ({ name: String(a.name), cents: Math.round(num(a.cents)) }))
          : [];
        out[widget.id] = {
          type: "runway",
          cash: cashCents,
          asOf: latestSheet.period_start,
          accounts,
          burn: health?.burn ?? null,
          months: health?.runway?.months ?? null,
          standing: health?.runway?.standing ?? null,
        };
        break;
      }
      case "revenue_growth": {
        if (!health || !healthSettings) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        const shown = health.complete.slice(-2 * healthSettings.compare_months);
        out[widget.id] = {
          type: "revenue_growth",
          growth: health.growth.growth,
          standing: health.growth.standing,
          window: healthSettings.compare_months,
          recentAverage: health.growth.recentAverage,
          priorAverage: health.growth.priorAverage,
          points: shown.map((m) => monthPoint(m.month, m.income / 100)),
        };
        break;
      }
      case "cash_flow": {
        const months = cashMonths.filter((m) => inRange.has(m.month));
        if (cashMonths.length === 0) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        const byMonth = new Map(months.map((m) => [m.month, m]));
        const keys = [...inRange].sort();
        out[widget.id] = {
          type: "cash_flow",
          points: keys.map((month) => {
            const m = byMonth.get(month);
            return monthPoint(month, m ? m.netChange / 100 : null);
          }),
          months: keys
            .filter((month) => byMonth.has(month))
            .map((month) => {
              const m = byMonth.get(month)!;
              return {
                key: month,
                label: periodLabel(`${month}-01`, "month", true),
                operating: m.operating,
                investing: m.investing,
                financing: m.financing,
                net: m.netChange,
              };
            }),
        };
        break;
      }
      case "operating_profit": {
        if (bookMonths.length === 0) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        const months = bookMonths.filter((m) => inRange.has(m.month));
        const byMonth = new Map(months.map((m) => [m.month, m]));
        const revenueCents = months.reduce((sum, m) => sum + m.income, 0);
        const profitCents = months.reduce((sum, m) => sum + (m.income - m.cogs - m.expenses), 0);
        const known = (pick: (m: (typeof months)[number]) => number | null) =>
          months.length > 0 && months.every((m) => pick(m) !== null)
            ? months.reduce((sum, m) => sum + (pick(m) ?? 0), 0)
            : null;
        out[widget.id] = {
          type: "operating_profit",
          points: [...inRange].sort().map((month) => {
            const m = byMonth.get(month);
            return monthPoint(month, m ? (m.income - m.cogs - m.expenses) / 100 : null);
          }),
          revenue: revenueCents,
          profit: profitCents,
          margin: revenueCents > 0 ? profitCents / revenueCents : null,
          otherIncome: known((m) => m.otherIncome),
          otherExpenses: known((m) => m.otherExpenses),
          partial: byMonth.has(thisMonth) ? thisMonth : null,
        };
        break;
      }
      case "books_summary": {
        if (bookMonths.length === 0) {
          out[widget.id] = { type: "empty", needs: "quickbooks" };
          break;
        }
        const sumOf = (key: string) =>
          profitMonths.reduce((sum, s) => sum + Math.round(num(s.data[key]) * 100), 0);
        const byMonth = new Map(profitMonths.map((s) => [s.period_start.slice(0, 7), s]));
        const keys = [...inRange].sort();
        const assets =
          latestSheet &&
          latestSheet.data.total_assets !== null &&
          latestSheet.data.total_assets !== undefined
            ? Math.round(num(latestSheet.data.total_assets) * 100)
            : null;
        out[widget.id] = {
          type: "books_summary",
          grossProfit: sumOf("gross_profit"),
          netIncome: sumOf("net_income"),
          totalAssets: assets,
          assetsAsOf: assets === null ? null : (latestSheet?.period_start ?? null),
          revenue: keys.map((m) => {
            const s = byMonth.get(m);
            return monthPoint(m, s ? num(s.data.income) : null);
          }),
          costs: keys.map((m) => {
            const s = byMonth.get(m);
            return monthPoint(m, s ? num(s.data.cogs) + num(s.data.expenses) : null);
          }),
          partial: byMonth.has(thisMonth) ? thisMonth : null,
        };
        break;
      }
      case "shipping_margin": {
        const months = shippingMonths(shippingRows ?? []);
        if (months.length === 0 && !hasOrders) {
          out[widget.id] = { type: "empty", needs: "shopify" };
          break;
        }
        const byMonth = new Map(months.map((m) => [m.month, m]));
        const collected = months.reduce((a, m) => a + m.collected, 0);
        const cost = months.reduce((a, m) => a + m.cost, 0);
        out[widget.id] = {
          type: "shipping_margin",
          months: months.map((m) => ({ ...m, label: periodLabel(`${m.month}-01`, "month", true) })),
          points: [...inRange].sort().map((m) => {
            const row = byMonth.get(m);
            return monthPoint(m, row ? row.net / 100 : null);
          }),
          collected,
          cost,
          net: collected - cost,
          share: collected > 0 ? (collected - cost) / collected : null,
          uncosted: months.reduce((a, m) => a + m.uncosted, 0),
        };
        break;
      }
      case "ar_aging": {
        const aging = latestAging;
        const buckets =
          (aging?.data.buckets as { label: string; amount: number }[] | undefined) ?? [];
        out[widget.id] = aging
          ? {
              type: "ar_aging",
              asOf: aging.period_start,
              total: num(aging.data.total),
              rows: buckets.map((b) => ({ name: agingLabel(b.label), value: num(b.amount) })),
            }
          : { type: "empty", needs: "quickbooks" };
        break;
      }
    }
  }
  return out;
}

/** "1 - 30" → "1–30 days late". */
export function agingLabel(label: string): string {
  const trimmed = label.trim();
  if (/^current$/i.test(trimmed)) return "Not due yet";
  const range = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
  if (range) return `${range[1]}–${range[2]} days late`;
  const over = trimmed.match(/^(\d+)\s+and\s+over$/i);
  if (over) return `${over[1]}+ days late`;
  return trimmed;
}
