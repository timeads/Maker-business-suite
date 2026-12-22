import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { requireUser } from "@/lib/auth";
import {
  TREND_WORDS,
  VERDICT_WORDS,
  balanceCheck,
  spendingTwoWays,
  type SpendExpense,
} from "@/lib/dashboard/balance";
import { budgetCostCents, loadBudgetCosts } from "@/lib/bookings/budget-load";
import {
  loadBalanceSettings,
  loadDashboardConfig,
  loadDashboardData,
  loadRevenueSettings,
  type WidgetData,
} from "@/lib/dashboard/data";
import { formatMoney, formatPercent } from "@/lib/dashboard/format";
import { hasLines } from "@/lib/dashboard/lines";
import { payoutRevenueCents, payoutsByMonth } from "@/lib/dashboard/payouts";
import { pageRange, periodRange } from "@/lib/dashboard/range";
import { dashboardSchema } from "@/lib/dashboard/schema";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import { RangePicker } from "../range-picker";
import { Widget } from "../widget";
import { BalanceForm } from "./balance-form";
import { SpendingForm } from "./spending-form";
import { BooksPayoutsForm, PayoutsForm, RemovePayouts } from "./payouts-form";

export const metadata: Metadata = { title: "Revenue" };

type Payout = {
  id: string;
  source: string;
  line_id: string;
  payout_day: string;
  charges_cents: number;
  refunds_cents: number;
  fees_cents: number;
  total_cents: number;
};

const localDay = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(date);

/**
 * Money → Revenue: what came in, by business line, and nothing else (no
 * costs, no profit). Each line is what the shop sold under its rules, plus
 * the paid invoices the books put on it, plus payouts from another shop the
 * business runs that a person brought in from that shop's export. Always
 * the shop's own months here (never the books' totals), so a payout that
 * also reached the bank isn't counted twice.
 */
export default async function RevenuePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}/dashboard/revenue`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const { tenant, role } = ctx;
  const entitlements = await getEntitlements(tenant.id);
  if (!entitlements.can("module.dashboard")) notFound();
  const base = `/w/${tenant.slug}`;
  const here = `${base}/dashboard/revenue`;
  const manager = canManage(role);

  const supabase = await createClient();
  const saved = await loadRevenueSettings(supabase, tenant.id);
  const { config } = await loadDashboardConfig(supabase, tenant.id, saved);
  const shown = pageRange((await searchParams).range, config.range, new Date(), tenant.timezone);
  const money = (cents: number) => formatMoney(cents / 100, tenant.currency);

  if (!hasLines(saved)) {
    return (
      <>
        <PageHeader title="Revenue" description="What came in, by business line." />
        <Card>
          <CardHeader>
            <CardTitle as="h3">Set up your business lines first</CardTitle>
            <CardDescription>
              Name your lines (products, classes, commissions…) and say which sales go to each, and
              this page shows what each one brought in.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link className="text-link" href={`${base}/settings/money/lines`}>
              Set up business lines
            </Link>
          </CardContent>
        </Card>
      </>
    );
  }

  // The shop's own months, the books' paid invoices as sorted on Money →
  // Invoices (always, whatever the main page's switch), no other income:
  // revenue only.
  const revenue = {
    ...saved,
    closed_months: "shop" as const,
    books: { ...saved.books, invoices: true, other_income: false },
  };
  const layout = dashboardSchema.parse({
    version: 1,
    name: "Revenue",
    range: config.range,
    widgets: [
      {
        id: "lines-over-time",
        type: "revenue_by_line_over_time",
        size: "full",
        grouping: "month",
        title: "Revenue by line, month by month",
      },
    ],
  });
  const [data, payoutsRead] = await Promise.all([
    loadDashboardData(supabase, tenant, layout, shown.range, revenue),
    supabase
      .from("money_payouts")
      .select(
        "id, source, line_id, payout_day, charges_cents, refunds_cents, fees_cents, total_cents, payout_key",
      )
      .eq("tenant_id", tenant.id)
      .order("payout_day", { ascending: false })
      .limit(2000),
  ]);
  if (payoutsRead.error) throw new Error(`Could not load payouts: ${payoutsRead.error.message}`);
  const payouts = ((payoutsRead.data ?? []) as Record<string, unknown>[]).map((p) => ({
    ...(p as unknown as Payout),
    charges_cents: Number(p.charges_cents),
    refunds_cents: Number(p.refunds_cents),
    fees_cents: Number(p.fees_cents),
    total_cents: Number(p.total_cents),
    payout_key: String(p.payout_key ?? ""),
  }));
  const fromDay = localDay(shown.range.from, tenant.timezone);
  const toDay = localDay(new Date(shown.range.to.getTime() - 1), tenant.timezone);
  const inRange = payouts.filter((p) => p.payout_day >= fromDay && p.payout_day <= toDay);
  const byMonth = payoutsByMonth(inRange);

  // Payouts join their line's months, so the chart, its table and the totals agree.
  const chart = data["lines-over-time"] as WidgetData | undefined;
  const withPayouts: WidgetData | undefined =
    chart?.type === "revenue_by_line_over_time"
      ? {
          ...chart,
          series: chart.series.map((s) => {
            if (s.beside) return s;
            let added = 0;
            const points = s.points.map((point) => {
              const cents = byMonth.get(point.key)?.get(s.id) ?? 0;
              if (cents === 0) return point;
              added += cents;
              return {
                ...point,
                value: Math.round(((point.value ?? 0) + cents / 100) * 100) / 100,
              };
            });
            return { ...s, points, total: Math.round((s.total + added / 100) * 100) / 100 };
          }),
        }
      : chart;

  const totals =
    withPayouts?.type === "revenue_by_line_over_time"
      ? withPayouts.series.map((s) => ({
          id: s.id,
          name: s.name,
          cents: Math.round(s.total * 100),
        }))
      : [];
  const sum = totals.reduce((acc, t) => acc + t.cents, 0);
  // Spending is a cost, so the check is only for people who see costs.
  const showBalance = entitlements.seesCosts && totals.length > 1;
  const balanceSaved = showBalance ? await loadBalanceSettings(supabase, tenant.id) : null;
  const rangeDays = Math.max(
    1,
    Math.round((shown.range.to.getTime() - shown.range.from.getTime()) / 86_400_000),
  );
  // Revenue in the month the hours were kept, per line: from the chart when
  // the range has that month, else one more read of just that month.
  const lineSeries =
    withPayouts?.type === "revenue_by_line_over_time"
      ? withPayouts.series.filter((s) => !s.beside)
      : [];
  const trackedMonth = balanceSaved?.month ?? null;
  let monthRevenueCents: Record<string, number> | null = null;
  if (balanceSaved && trackedMonth) {
    const key = `${trackedMonth}-01`;
    if (lineSeries.length > 0 && lineSeries[0].points.some((pt) => pt.key === key)) {
      monthRevenueCents = Object.fromEntries(
        lineSeries.map((s) => [
          s.id,
          Math.round((s.points.find((pt) => pt.key === key)?.value ?? 0) * 100),
        ]),
      );
    } else {
      const [year, n] = trackedMonth.split("-").map(Number);
      const monthRange = periodRange({ kind: "month", year, n }, tenant.timezone);
      const monthData = await loadDashboardData(supabase, tenant, layout, monthRange, revenue);
      const monthChart = monthData["lines-over-time"] as WidgetData | undefined;
      if (monthChart?.type === "revenue_by_line_over_time") {
        const monthPayouts = payoutsByMonth(
          payouts.filter((p) => p.payout_day.startsWith(trackedMonth)),
        );
        monthRevenueCents = Object.fromEntries(
          monthChart.series
            .filter((s) => !s.beside)
            .map((s) => [
              s.id,
              Math.round(s.total * 100) + (monthPayouts.get(key)?.get(s.id) ?? 0),
            ]),
        );
      }
    }
  }
  // Month by month for the trend, only whole months of the range (the month
  // in progress would read as a drop).
  const thisMonthKey = `${localDay(new Date(), tenant.timezone).slice(0, 7)}-01`;
  const trendMonths = Object.fromEntries(
    lineSeries.map((s) => [
      s.id,
      s.points.filter((pt) => pt.key < thisMonthKey).map((pt) => pt.value ?? null),
    ]),
  );
  const balance =
    balanceSaved &&
    balanceCheck(
      totals.map((t) => ({ id: t.id, name: t.name, revenueCents: t.cents })),
      balanceSaved,
      rangeDays,
      { monthRevenueCents, months: trendMonths },
    );
  // Spending for the tracked month, read from the books (and the Bookings
  // budget for the classes line), worked out two ways.
  const hasBookings = entitlements.can("module.bookings");
  const workshopLines = [
    ...new Set(revenue.rules.filter((r) => r.match === "workshop").map((r) => r.line)),
  ];
  const balanceSettings = balanceSaved && {
    ...balanceSaved,
    bookings_line:
      balanceSaved.bookings_line ??
      (hasBookings && workshopLines.length === 1 ? workshopLines[0] : null),
  };
  let spending: ReturnType<typeof spendingTwoWays> | null = null;
  if (balanceSettings && trackedMonth) {
    const [y, m] = trackedMonth.split("-").map(Number);
    const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
    const [expenseRead, budgetCents] = await Promise.all([
      supabase
        .from("book_expenses")
        .select("account, account_ref, amount_cents, sort, line_id, split")
        .eq("tenant_id", tenant.id)
        .eq("is_move", false)
        .is("removed_at", null)
        .gte("txn_date", `${trackedMonth}-01`)
        .lt("txn_date", next)
        .limit(5000),
      hasBookings && manager && balanceSettings.bookings_line
        ? loadBudgetCosts(
            supabase,
            tenant,
            { from: `${trackedMonth}-01`, until: next, begun: [trackedMonth] },
            new Date(),
          )
            .then(budgetCostCents)
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    const expenses: SpendExpense[] = ((expenseRead.data ?? []) as Record<string, unknown>[]).map(
      (e) => {
        const name = String(e.account ?? "").trim() || "No account";
        const ref = e.account_ref ? String(e.account_ref) : null;
        return {
          accountKey: ref ? `r:${ref}` : `n:${name}`,
          account: name,
          cents: Number(e.amount_cents ?? 0),
          sort: (e.sort as SpendExpense["sort"]) ?? null,
          lineId: e.line_id ? String(e.line_id) : null,
          split: (e.split as Record<string, number> | null) ?? null,
        };
      },
    );
    if (!expenseRead.error && (expenses.length > 0 || budgetCents !== null)) {
      const monthTotal = monthRevenueCents
        ? Object.values(monthRevenueCents).reduce((n, v) => n + Math.max(0, v), 0)
        : 0;
      spending = spendingTwoWays({
        lines: totals.map((t) => ({
          id: t.id,
          name: t.name,
          revenueShare:
            monthRevenueCents && monthTotal > 0
              ? Math.max(0, monthRevenueCents[t.id] ?? 0) / monthTotal
              : sum > 0
                ? Math.max(0, t.cents) / sum
                : 0,
        })),
        expenses,
        settings: balanceSettings,
        bookingsCents: budgetCents,
      });
    }
  }
  const spendingAgainst =
    monthRevenueCents && balanceSaved?.tracked
      ? `revenue in ${balanceSaved.tracked}`
      : `revenue ${shown.phrase}`;
  // The last two years of months to pick from, newest first.
  const pickMonths = Array.from({ length: 24 }, (_, i) => {
    const [y, m] = thisMonthKey.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return {
      value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
      days,
    };
  });
  const balanceFilled =
    balance !== null && (balance.hasHours || balance.hasSpend || balance.hasSpace);
  const payoutCents = (line: string) =>
    inRange.filter((p) => p.line_id === line).reduce((acc, p) => acc + payoutRevenueCents(p), 0);
  const lineName = new Map(revenue.lines.map((l) => [l.id, l.name]));
  const sources = [...new Set(payouts.map((p) => p.source))];
  // Whether the books are connected, for the "read them from your books" note.
  const booksConnected = manager
    ? await supabase
        .from("connections")
        .select("status")
        .eq("tenant_id", tenant.id)
        .eq("provider", "quickbooks")
        .then(({ data }) => (data ?? []).some((c) => c.status === "active"))
    : false;
  // The list folds by year, newest open, so years of payouts stay short.
  const payoutYears: { year: string; rows: typeof payouts }[] = [];
  for (const p of payouts) {
    const year = p.payout_day.slice(0, 4);
    const last = payoutYears.at(-1);
    if (last?.year === year) last.rows.push(p);
    else payoutYears.push({ year, rows: [p] });
  }

  return (
    <>
      <PageHeader
        title="Revenue"
        description="What came in, by business line: your shop's sales, invoices from your books and payouts from another shop. Revenue only, before costs."
      />
      <RangePicker here={here} shown={shown} timezone={tenant.timezone} />

      {totals.length > 0 && (
        <StatGrid
          cols={
            Math.min(6, Math.max(2, totals.length + (totals.length > 1 ? 1 : 0))) as
              2 | 3 | 4 | 5 | 6
          }
        >
          {totals.length > 1 && (
            <Stat
              label="Total revenue"
              value={money(sum)}
              note={[
                `${totals.length} business lines`,
                inRange.length > 0
                  ? `${money(inRange.reduce((acc, p) => acc + payoutRevenueCents(p), 0))} from payouts`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          )}
          {totals.map((t) => (
            <Stat
              key={t.id}
              label={t.name}
              value={money(t.cents)}
              note={[
                sum > 0 ? `${formatPercent(t.cents / sum)} of ${money(sum)}` : null,
                payoutCents(t.id) !== 0 ? `${money(payoutCents(t.id))} from payouts` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </StatGrid>
      )}

      <div className="grid gap-4">
        <Widget
          widget={layout.widgets[0]}
          data={withPayouts ?? { type: "empty", needs: "shopify" }}
          currency={tenant.currency}
          rangePhrase={shown.phrase}
          connectionsHref={`${base}/connections`}
          linesHref={`${base}/settings/money/lines`}
          inboxHref={`${base}/dashboard/expenses`}
          profitHref={`${base}/settings/money/profit`}
        />

        {balance && balanceSaved && (balanceFilled || manager) && (
          <Card>
            <CardHeader>
              <CardTitle as="h3">Time and money against revenue</CardTitle>
              <CardDescription>
                {balanceFilled
                  ? `Each line's share of what you kept track of${balanceSaved.tracked ? ` in ${balanceSaved.tracked}` : ""}, beside its share of revenue ${shown.phrase}. A rough check, not a profit figure.`
                  : "Kept track of your hours, spending or floor space for a while? Put the totals for each line here and this card shows whether each line takes about as much as it brings in."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {balanceFilled && (
                <>
                  {balance.rows.some((r) => r.sentence) && (
                    <ul className="flex flex-col gap-1 text-sm">
                      {balance.rows
                        .filter((r) => r.sentence)
                        .map((r) => (
                          <li key={r.id}>{r.sentence}</li>
                        ))}
                    </ul>
                  )}
                  {balance.insights.length > 0 && (
                    <div className="bg-panel flex flex-col gap-2 rounded-2xl p-4">
                      <p className="text-label font-semibold">What this means</p>
                      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
                        {balance.insights.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                      <p className="text-meta text-muted-foreground">
                        Revenue isn&rsquo;t what you keep: a line with high material or shipping
                        costs keeps less of each dollar. Some hours also feed other lines (a class
                        can sell supplies, a big rug can bring in classes), so read these as
                        questions to think about, not answers.
                      </p>
                    </div>
                  )}
                  <TableScroll>
                    <Table>
                      <thead>
                        <tr>
                          <Th sticky>Line</Th>
                          <Th numeric>Revenue</Th>
                          {balance.hasHours && <Th numeric>Time</Th>}
                          {balance.hasSpend && <Th numeric>Spending</Th>}
                          {balance.hasSpace && <Th numeric>Floor space</Th>}
                          {balance.hasHours && <Th numeric>Revenue an hour</Th>}
                          {balance.hasMonth && (
                            <Th numeric>An hour in {balanceSaved.tracked || "that month"}</Th>
                          )}
                          {balance.hasSpend && <Th numeric>Revenue per $1 spent</Th>}
                          {balance.hasTrend && <Th>Share of revenue</Th>}
                          <Th>How it looks</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {balance.rows.map((r) => (
                          <tr key={r.id}>
                            <Td sticky className="font-medium">
                              {r.name}
                            </Td>
                            <Td numeric>{formatPercent(r.revenueShare)}</Td>
                            {balance.hasHours && (
                              <Td numeric>
                                {r.timeShare === null ? "—" : formatPercent(r.timeShare)}
                              </Td>
                            )}
                            {balance.hasSpend && (
                              <Td numeric>
                                {r.spendShare === null ? "—" : formatPercent(r.spendShare)}
                              </Td>
                            )}
                            {balance.hasSpace && (
                              <Td numeric>
                                {r.spaceShare === null ? "—" : formatPercent(r.spaceShare)}
                              </Td>
                            )}
                            {balance.hasHours && (
                              <Td numeric>
                                {r.revenuePerHourCents === null
                                  ? "—"
                                  : money(r.revenuePerHourCents)}
                              </Td>
                            )}
                            {balance.hasMonth && (
                              <Td numeric>
                                {r.monthPerHourCents === null ? "—" : money(r.monthPerHourCents)}
                              </Td>
                            )}
                            {balance.hasSpend && (
                              <Td numeric>
                                {r.revenuePerDollar === null
                                  ? "—"
                                  : money(Math.round(r.revenuePerDollar * 100))}
                              </Td>
                            )}
                            {balance.hasTrend && (
                              <Td>
                                {r.trend
                                  ? `${TREND_WORDS[r.trend.direction]}: ${formatPercent(r.trend.earlier)} → ${formatPercent(r.trend.later)}`
                                  : "—"}
                              </Td>
                            )}
                            <Td>
                              <Badge
                                tone={
                                  r.verdict === "heavy"
                                    ? "waiting"
                                    : r.verdict === "light"
                                      ? "good"
                                      : "closed"
                                }
                              >
                                {VERDICT_WORDS[r.verdict]}
                              </Badge>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </TableScroll>
                  <p className="text-meta text-muted-foreground">
                    Shares are of what you entered over {balanceSaved.days} days
                    {balance.hasHours
                      ? ` (${balance.totalHours.toLocaleString("en-US")} hours${balance.hasSpend ? `, ${money(balance.totalSpendCents)}` : ""}${balance.hasSpace ? `, ${balance.totalSpace.toLocaleString("en-US")} sq ft` : ""})`
                      : balance.hasSpend || balance.hasSpace
                        ? ` (${[balance.hasSpend ? money(balance.totalSpendCents) : null, balance.hasSpace ? `${balance.totalSpace.toLocaleString("en-US")} sq ft` : null].filter(Boolean).join(", ")})`
                        : ""}
                    {balanceSaved.shared_space > 0
                      ? `, leaving out ${balanceSaved.shared_space.toLocaleString("en-US")} sq ft the lines share`
                      : ""}
                    . &ldquo;Revenue an hour&rdquo; and &ldquo;per $1 spent&rdquo; set an average
                    month of revenue from this range against a month of what you entered
                    {balance.hasMonth ? "; the month column uses that month's own revenue" : ""}.
                    {balance.hasTrend
                      ? " The share of revenue compares the first and second half of the range's whole months."
                      : ""}{" "}
                    A line is called out when its time, spending or space is at least 10 points and
                    half again away from its share of revenue.
                    {balanceSaved.note ? ` Your note: ${balanceSaved.note}` : ""}
                  </p>
                  {spending && (
                    <div className="flex flex-col gap-3 border-t pt-4">
                      <CardTitle as="h4" className="text-title-sm">
                        Spending in {balanceSaved.tracked || "that month"}, two ways
                      </CardTitle>
                      <p className="text-meta text-muted-foreground">
                        From your books
                        {spending.bookingsCents !== null ? " and your Bookings budget" : ""}.
                        &ldquo;Clear costs&rdquo; counts only what certainly belongs to one line.
                        &ldquo;With shared costs&rdquo; adds everything shared, by your hours or
                        floor space. If a line reads the same both ways, how you&rsquo;d split the
                        shared bills doesn&rsquo;t change the answer. Shares are held against{" "}
                        {spendingAgainst}.
                      </p>
                      {spending.insights.length > 0 && (
                        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
                          {spending.insights.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      )}
                      <TableScroll>
                        <Table>
                          <thead>
                            <tr>
                              <Th sticky>Line</Th>
                              <Th numeric>Revenue</Th>
                              <Th numeric>Clear costs</Th>
                              <Th numeric>Share</Th>
                              <Th numeric>With shared costs</Th>
                              <Th numeric>Share</Th>
                              <Th>Both ways</Th>
                            </tr>
                          </thead>
                          <tbody>
                            {spending.rows.map((r) => (
                              <tr key={r.id}>
                                <Td sticky className="font-medium">
                                  {r.name}
                                </Td>
                                <Td numeric>{formatPercent(r.revenueShare)}</Td>
                                <Td numeric>{money(r.clearCents)}</Td>
                                <Td numeric>
                                  {r.clearShare === null ? "—" : formatPercent(r.clearShare)}
                                </Td>
                                <Td numeric>{money(r.withSharedCents)}</Td>
                                <Td numeric>
                                  {r.withSharedShare === null
                                    ? "—"
                                    : formatPercent(r.withSharedShare)}
                                </Td>
                                <Td>
                                  <Badge
                                    tone={
                                      !r.agree
                                        ? "open"
                                        : r.verdictClear === "heavy"
                                          ? "waiting"
                                          : r.verdictClear === "light"
                                            ? "good"
                                            : "closed"
                                    }
                                  >
                                    {r.agree ? VERDICT_WORDS[r.verdictClear] : "Too close to call"}
                                  </Badge>
                                </Td>
                              </tr>
                            ))}
                          </tbody>
                        </Table>
                      </TableScroll>
                      <p className="text-meta text-muted-foreground">
                        {money(spending.totalClearCents)} in clear costs and{" "}
                        {money(spending.totalWithSharedCents - spending.totalClearCents)} shared.
                        {spending.bookingsCents !== null
                          ? ` The classes line uses the Bookings budget (${money(spending.bookingsCents)})${spending.bookingsLeftOutCents !== 0 ? `; ${money(spending.bookingsLeftOutCents)} sorted to it in the books is left out` : ""}.`
                          : ""}
                        {spending.setAsideCents !== 0
                          ? ` ${money(spending.setAsideCents)} set aside as not spending isn't counted.`
                          : ""}
                        {spending.unsortedCents !== 0
                          ? ` ${money(spending.unsortedCents)} still waiting to be sorted counts as shared.`
                          : ""}
                        {spending.spaceFellBackToTime
                          ? " With no floor space given, space costs follow your hours."
                          : ""}
                        {spending.sharedLeftOutCents !== 0
                          ? ` ${money(spending.sharedLeftOutCents)} shared is left out until you give hours or floor space.`
                          : ""}{" "}
                        Loan payments, transfers and other things that aren&rsquo;t spending belong
                        under &ldquo;Set aside&rdquo; on{" "}
                        <Link className="text-link" href={`${base}/dashboard/expenses`}>
                          Expenses
                        </Link>
                        , and a cost that&rsquo;s plainly one line&rsquo;s can go to that line
                        there.
                      </p>
                      {manager && (
                        <details>
                          <summary className="text-link w-fit cursor-pointer text-sm underline underline-offset-2">
                            Choose how shared costs are shared
                          </summary>
                          <div className="mt-3">
                            <SpendingForm
                              slug={tenant.slug}
                              lines={totals.map((t) => ({ id: t.id, name: t.name }))}
                              bookingsLine={balanceSettings?.bookings_line ?? null}
                              hasBookings={hasBookings}
                              accounts={spending.shared}
                              money={Object.fromEntries(
                                spending.shared.map((a) => [a.key, money(a.cents)]),
                              )}
                            />
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                </>
              )}
              {manager &&
                (balanceFilled ? (
                  <details>
                    <summary className="text-link w-fit cursor-pointer text-sm underline underline-offset-2">
                      Change these figures
                    </summary>
                    <div className="mt-3">
                      <BalanceForm
                        slug={tenant.slug}
                        lines={totals.map((t) => ({ id: t.id, name: t.name }))}
                        saved={balanceSaved}
                        months={pickMonths}
                      />
                    </div>
                  </details>
                ) : (
                  <BalanceForm
                    slug={tenant.slug}
                    lines={totals.map((t) => ({ id: t.id, name: t.name }))}
                    saved={balanceSaved}
                    months={pickMonths}
                  />
                ))}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle as="h3">Where each line comes from</CardTitle>
            <CardDescription>
              Shop sales follow the rules in{" "}
              <Link className="text-link" href={`${base}/settings/money/lines`}>
                Revenue and business lines
              </Link>
              . Paid invoices from your books count in the line{" "}
              <Link className="text-link" href={`${base}/dashboard/invoices`}>
                Invoices
              </Link>{" "}
              sorts them into (an invoice not sorted yet isn&apos;t in any line). Payouts from
              another shop count on their payout day at sales less refunds, before fees.
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h3">Payouts from another shop</CardTitle>
            <CardDescription>
              For a shop that isn&apos;t connected here. In that shop&apos;s admin, open Payouts and
              export them as CSV, then add the file. Adding the same file again, or a newer one,
              only adds payouts that aren&apos;t here yet.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {manager && (
              <BooksPayoutsForm
                slug={tenant.slug}
                lines={revenue.lines.map((l) => ({ id: l.id, name: l.name }))}
                saved={saved.payout_deposits}
                sources={sources}
                defaultLine={payouts[0]?.line_id ?? revenue.lines.at(-1)?.id ?? ""}
                booksConnected={booksConnected}
              />
            )}
            {!manager && saved.payout_deposits && (
              <p className="text-meta text-muted-foreground">
                Deposits in your books whose memo says &ldquo;{saved.payout_deposits.word}
                &rdquo; are added here with each sync.
              </p>
            )}
            {manager ? (
              <PayoutsForm
                slug={tenant.slug}
                lines={revenue.lines.map((l) => ({ id: l.id, name: l.name }))}
                currency={tenant.currency}
                sources={sources}
                defaultLine={payouts[0]?.line_id ?? revenue.lines.at(-1)?.id ?? ""}
              />
            ) : (
              <p className="text-meta text-muted-foreground">
                Ask an owner or admin to add payouts.
              </p>
            )}
            {payoutYears.map(({ year, rows }, index) => (
              <details
                key={year}
                open={index === 0}
                className="border-border group rounded-lg border"
              >
                <summary className="hover:bg-hover flex cursor-pointer list-none flex-wrap items-baseline gap-x-4 gap-y-1 rounded-lg px-3 py-2.5 text-sm">
                  <span className="text-muted-foreground w-3 group-open:rotate-90" aria-hidden>
                    ›
                  </span>
                  <span className="font-semibold">{year}</span>
                  <span className="text-muted-foreground">
                    {rows.length} payout{rows.length === 1 ? "" : "s"}
                  </span>
                  <span className="ml-auto tabular-nums">
                    {money(rows.reduce((acc, p) => acc + payoutRevenueCents(p), 0))} sales less
                    refunds
                  </span>
                </summary>
                <div className="px-3 pb-2">
                  <TableScroll>
                    <Table>
                      <thead>
                        <tr>
                          <Th>Paid out</Th>
                          <Th>Shop</Th>
                          <Th>Counts as</Th>
                          <Th numeric>Sales less refunds</Th>
                          <Th numeric>Fees</Th>
                          <Th numeric>Paid to the bank</Th>
                          {manager && <Th />}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((p) => (
                          <tr key={p.id}>
                            <Td>{p.payout_day}</Td>
                            <Td>
                              {p.source}
                              {p.payout_key.startsWith("books:") && (
                                <span className="text-meta text-muted-foreground">
                                  {" "}
                                  · from your books
                                </span>
                              )}
                            </Td>
                            <Td>{lineName.get(p.line_id) ?? "A line that's gone"}</Td>
                            <Td numeric>{money(payoutRevenueCents(p))}</Td>
                            <Td numeric>{money(p.fees_cents)}</Td>
                            <Td numeric>{money(p.total_cents)}</Td>
                            {manager && (
                              <Td>
                                <RemovePayouts slug={tenant.slug} ids={[p.id]} label="Take away" />
                              </Td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </TableScroll>
                </div>
              </details>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
