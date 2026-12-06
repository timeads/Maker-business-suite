import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatTile } from "@/components/charts/stat-tile";
import { MultiLineChart } from "@/components/charts/multi-line-chart";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardSubheading,
  CardTitle,
} from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { HowWorkedOut } from "@/components/setup/how-worked-out";
import { requireUser } from "@/lib/auth";
import { loadDebtView } from "@/lib/dashboard/debt/data";
import { STRATEGIES, STRATEGY_META, strategiesConverge } from "@/lib/dashboard/debt/engine";
import { bankKey, scheduleLength } from "@/lib/dashboard/debt/figures";
import { bpWords } from "@/lib/dashboard/debt/settings";
import { payoffPlanExplained } from "@/lib/dashboard/explain";
import { formatMoney, formatPercent } from "@/lib/dashboard/format";
import { payoffChart } from "@/lib/dashboard/debt/payoff-chart";
import { payoffProjection } from "@/lib/dashboard/debt/projection";
import { periodLabel } from "@/lib/dashboard/range";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import {
  EmergencyAccountPicker,
  FollowRecommended,
  ScheduleEditor,
  UseStrategy,
} from "../debt-forms";
import { choiceNote, recommendationWords } from "@/lib/dashboard/debt/recommend";

export const metadata: Metadata = { title: "Payoff plan" };

/** A month with its year, always: "Jun 2027". */
const monthWords = (month: string) => periodLabel(`${month}-01`, "month", true);
const span = (months: number) => {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return (
    [
      years ? `${years} ${years === 1 ? "year" : "years"}` : "",
      rest ? `${rest} ${rest === 1 ? "month" : "months"}` : "",
    ]
      .filter(Boolean)
      .join(" ") || "under a month"
  );
};

/**
 * Money → Payoff plan: the debts paid down month by month, the emergency
 * fund built alongside, and the four orders compared. Owners and admins
 * only: for anyone else this page doesn't exist, and the database gives
 * them no debts to show.
 */
export default async function PayoffPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ months?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const user = await requireUser(`/w/${slug}/dashboard/debts`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx || !canManage(ctx.role)) notFound();
  const { tenant } = ctx;
  const entitlements = await getEntitlements(tenant.id);
  if (!entitlements.can("module.dashboard")) notFound();
  const canEdit = entitlements.canWrite;
  const base = `/w/${tenant.slug}`;

  const supabase = await createClient();
  const view = await loadDebtView(supabase, tenant);
  const money = (cents: number) => formatMoney(cents / 100, tenant.currency);
  const { result, totals, emergency, settings } = view;
  const all = query.months === "all";

  const header = (
    <PageHeader
      title="Payoff plan"
      description="Your debts paid down a month at a time, with a safety cushion built up alongside. Only owners and admins can see this."
    >
      {view.debts.length > 0 && (
        <Button asChild variant="ghost" size="sm">
          <a href={`${base}/dashboard/debts/export`}>Download the debts</a>
        </Button>
      )}
      <Button asChild variant="outline" size="sm">
        <Link href={`${base}/settings/money/debts`}>Plan settings</Link>
      </Button>
    </PageHeader>
  );

  if (view.debts.length === 0) {
    return (
      <>
        {header}
        <Card>
          <CardHeader>
            <CardTitle>Your debts come from your books</CardTitle>
            <CardDescription>
              Each time QuickBooks syncs, the cards, loans and lines of credit on your balance sheet
              come in by themselves. Add each one&apos;s rate and minimum and the plan works out the
              rest, month by month. Nothing here changes anything in your books or with a lender.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href={`${base}/dashboard/debts/accounts`}>See your debts</Link>
            </Button>
          </CardContent>
        </Card>
      </>
    );
  }

  // THE plan: one schedule (`runPlan`, in the order followed) that every
  // figure below comes from. The order cards run the same schedule in
  // each order, so the one marked "Your plan" is this one exactly.
  const plan = result.chosen;
  const thisMonth = plan.months[0];
  const atYear = plan.months[11]?.emergencyBalance ?? null;
  const shown = plan.months.slice(0, scheduleLength(plan.months, all));
  const nameOf = new Map(plan.debts.map((d) => [d.id, d.name]));
  const extraOrder = plan.order.map((id) => nameOf.get(id) ?? "").filter(Boolean);
  const withExtra = shown.some((m) => m.extra > 0);
  const withFund = shown.some((m) => m.emergencyIn > 0);
  const handSetCount = [...view.overrides.values()].filter(
    (o) => o.pool !== null || o.emergency !== null,
  ).length;
  // The projection: one chart, a line per debt in its own colour (the owner's
  // choice; the one exception to the house's single series colour), its words
  // worked out here on the server, every month with its year.
  const chart = payoffChart(
    payoffProjection({
      run: plan,
      fundTarget: emergency.target,
      monthWords: (month) => monthWords(month),
      money,
    }),
    {
      money,
      axisMoney: (cents) => formatMoney(cents / 100, tenant.currency, true),
      monthLabel: (month) => monthWords(month),
      monthLong: (month) => monthWords(month),
    },
  );
  const runs = result.runs;
  const converge = result.poolDebts.length > 0 && strategiesConverge(runs);
  const cleared = STRATEGIES.filter((s) => !runs[s].capped);
  const fastest = Math.min(...cleared.map((s) => runs[s].monthsToFreedom));
  const cheapest = Math.min(...cleared.map((s) => runs[s].totalInterest));
  const names = new Map(view.debts.map((d) => [d.id, d.name]));
  const lastMilestone = view.milestones.at(-1)?.id ?? null;
  const notCleared = plan.debts.filter((d) => plan.payoffs[d.id] === undefined);
  const freedomWords = (run: typeof plan) =>
    run.debtFreeIndex === null
      ? run.debts.length === 0
        ? "Nothing owed"
        : "Not within 50 years"
      : monthWords(run.payoffMonth!);

  return (
    <>
      {header}

      {view.noBalance.length > 0 && (
        <p
          className="border-ochre/30 bg-ochre-soft text-ochre-text rounded-lg border px-3 py-2 text-sm"
          role="status"
        >
          {view.noBalance.map((d) => d.name).join(", ")}{" "}
          {view.noBalance.length === 1 ? "has" : "have"} no balance yet, so the plan leaves{" "}
          {view.noBalance.length === 1 ? "it" : "them"} out.{" "}
          <Link href={`${base}/dashboard/debts/accounts`} className="underline underline-offset-4">
            Give a balance
          </Link>
          .
        </p>
      )}

      {view.noRate.length > 0 && (
        <p
          className="border-ochre/30 bg-ochre-soft text-ochre-text rounded-lg border px-3 py-2 text-sm"
          role="status"
        >
          {view.noRate.map((d) => d.name).join(", ")} {view.noRate.length === 1 ? "has" : "have"} no
          rate yet, so the plan counts {view.noRate.length === 1 ? "it" : "them"} at 0%: the
          interest below leaves {view.noRate.length === 1 ? "it" : "them"} out, and paying off may
          take longer than shown.{" "}
          <Link href={`${base}/dashboard/debts/accounts`} className="underline underline-offset-4">
            Add the rate
          </Link>{" "}
          from the statement.
        </p>
      )}

      <Section title="Where you stand">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              <StatTile
                label="Debt-free"
                value={freedomWords(plan)}
                note={
                  plan.debtFreeIndex === null
                    ? plan.debts.length > 0
                      ? "At these payments the debts aren't all cleared"
                      : undefined
                    : `In ${span(plan.monthsToFreedom)}, in the ${STRATEGY_META[view.strategy].label.toLowerCase()} order`
                }
              />
              <StatTile
                label="Interest to come"
                value={money(plan.totalInterest)}
                note={`${money(plan.totalPaid)} paid in all from now`}
              />
              <StatTile label="Owed now" value={money(totals.owed)} />
              <StatTile label="Payments a month" value={money(totals.monthly)} />
              <StatTile
                label="Paid off so far"
                value={money(totals.paidOff)}
                note="Against what each debt started at, where you gave it"
              />
              <StatTile
                label="Emergency fund in a year"
                value={atYear === null ? "—" : money(atYear)}
                note={
                  emergency.target > 0
                    ? `Aiming for ${money(emergency.target)}`
                    : "Set a target in plan settings"
                }
              />
            </div>
            <HowWorkedOut
              lines={payoffPlanExplained({
                strategy: view.strategy,
                from: view.strategyFrom,
                splitPct: settings.emergency_split_pct,
                monthlyToFund: settings.emergency_monthly_cents,
                monthlyExtra: settings.monthly_extra_cents,
                handSet: handSetCount,
                money,
              })}
              change={{ href: `${base}/settings/money/debts`, label: "Plan settings" }}
            />
          </CardContent>
        </Card>

        {thisMonth && (
          <Card>
            <CardHeader>
              <CardTitle as="h3">This month, {monthWords(thisMonth.month)}</CardTitle>
              <CardDescription>
                The {STRATEGY_META[view.strategy].label.toLowerCase()} order
                {view.strategyFrom === "recommended" ? " (recommended)" : ""}, for the debts the
                plan pays down.
                {thisMonth.setTotal !== null ? " This month is set by hand." : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-3">
              <StatTile
                label="Pay the minimums"
                value={money(thisMonth.minimums)}
                note={`Across ${thisMonth.rows.filter((r) => r.plan === "pool").length} ${thisMonth.rows.filter((r) => r.plan === "pool").length === 1 ? "debt" : "debts"}`}
              />
              <StatTile
                label={
                  thisMonth.targetName ? `Send extra to ${thisMonth.targetName}` : "Send extra to"
                }
                value={money(thisMonth.extra)}
                note={
                  thisMonth.extra === 0
                    ? thisMonth.short
                      ? "The total set by hand is below the minimums"
                      : "Nothing extra this month yet: set an extra each month in plan settings, and it grows as debts are paid off"
                    : undefined
                }
              />
              <StatTile
                label="All together"
                value={money(thisMonth.forDebts)}
                note={
                  thisMonth.others > 0
                    ? `Plus ${money(thisMonth.others)} on debts paid their own way. ${money(thisMonth.interest)} of everything is interest.`
                    : `${money(thisMonth.interest)} of it is interest`
                }
              />
            </CardContent>
          </Card>
        )}
      </Section>

      <Section title="The plan over time">
        {(view.milestones.length > 0 || notCleared.length > 0) && (
          <Card>
            <CardHeader>
              <CardTitle as="h3">Payoff milestones</CardTitle>
              <CardDescription>
                The order your debts finish in, and where what each one frees goes next. This
                isn&apos;t where the extra goes
                {extraOrder.length > 0 ? `: that goes to ${extraOrder.join(", then ")}` : ""}. A
                debt with a payment of its own (a plan, a fixed loan, a share of sales) can finish
                early on that payment alone.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="flex flex-col gap-2 text-sm">
                {view.milestones.map((m, i) => (
                  <li
                    key={m.id}
                    className="border-border flex flex-wrap items-baseline justify-between gap-2 rounded-lg border p-3"
                  >
                    <span>
                      <span className="text-muted-foreground mr-2 tabular-nums">{i + 1}.</span>
                      <span className="font-medium">{m.name}</span>
                      <span className="text-muted-foreground">
                        {m.id === lastMilestone && notCleared.length === 0
                          ? " is the last one"
                          : m.plan === "revenue_share" && m.freed === 0
                            ? " stops taking a share of sales: that stays in the business"
                            : m.rollsInto
                              ? ` frees ${money(m.freed)} a month for ${m.rollsInto}`
                              : m.freed > 0
                                ? ` frees ${money(m.freed)} a month`
                                : ""}
                      </span>
                    </span>
                    <Badge tone="good">Paid off {monthWords(m.month)}</Badge>
                  </li>
                ))}
                {notCleared.map((d) => (
                  <li
                    key={d.id}
                    className="border-border flex flex-wrap items-baseline justify-between gap-2 rounded-lg border p-3"
                  >
                    <span className="font-medium">{d.name}</span>
                    <Badge tone="bad">Not paid off within 50 years</Badge>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle as="h3">Payoff projection</CardTitle>
            <CardDescription>
              What&apos;s owed on each debt at the end of each month as the plan pays it down. Point
              at a month (or tab to it) for every figure there; tap a name to hide or show its line.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <MultiLineChart chart={chart} valueLabel="Owed at the end of the month" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h3">Month by month</CardTitle>
            <CardDescription>
              What you pay toward all your debts each month: every minimum and payment, plus any
              extra. The extra goes to one debt at a time, in the plan&apos;s order, and when a debt
              is paid off its payment moves on to the next. Months you set by hand are marked.{" "}
              <Link
                href={`${base}/dashboard/debts${all ? "" : "?months=all"}`}
                className="underline underline-offset-4"
              >
                {all ? "Show 24 months" : "Show every month to payoff"}
              </Link>
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {canEdit && (
              <ScheduleEditor
                slug={tenant.slug}
                currency={tenant.currency}
                rows={shown.map((m) => ({
                  month: m.month,
                  label: monthWords(m.month),
                  minimums: m.minimums,
                  setTotal: m.setTotal,
                  overridden: m.overridden,
                }))}
              />
            )}
            <TableScroll>
              <Table className="min-w-[40rem]">
                <caption className="sr-only">The payoff plan month by month</caption>
                <thead>
                  <tr>
                    {[
                      "Month",
                      "You pay",
                      ...(withExtra ? ["Extra goes to"] : []),
                      "Interest",
                      ...(withFund ? ["Into the emergency fund"] : []),
                      "Still owed",
                    ].map((h, i) => (
                      <Th key={h} numeric={i > 0} sticky={i === 0}>
                        {h}
                      </Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((m) => (
                    <tr key={m.month}>
                      <th
                        scope="row"
                        className="border-border/60 bg-card sticky left-0 z-[1] border-b py-2 pr-3 text-left align-top font-normal whitespace-nowrap"
                      >
                        {monthWords(m.month)}{" "}
                        {m.overridden && <Badge tone="open">Set by hand</Badge>}{" "}
                        {m.short && <Badge tone="waiting">Below the minimums</Badge>}
                      </th>
                      <Td numeric>{money(m.paid)}</Td>
                      {withExtra && (
                        <Td numeric>
                          {m.extra > 0
                            ? `${money(m.extra)}${m.targetName ? ` to ${m.targetName}` : ""}`
                            : "None"}
                        </Td>
                      )}
                      <Td numeric>{money(m.interest)}</Td>
                      {withFund && (
                        <Td numeric>
                          {m.emergencyIn > 0
                            ? `${money(m.emergencyIn)} (${money(m.emergencyBalance)} in it)`
                            : "None"}
                        </Td>
                      )}
                      <Td numeric>{money(m.total)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          </CardContent>
        </Card>
      </Section>

      {(result.poolDebts.length > 0 || view.cards.length > 0) && (
        <Section title="Which debt comes first">
          {result.poolDebts.length > 0 && (
            <Card id="order" className="scroll-mt-4">
              <CardHeader>
                <CardTitle as="h3">Four ways to send the extra</CardTitle>
                <CardDescription>
                  Each card is the whole plan above, worked out again in that order: the same
                  minimums, months set by hand and emergency fund. Only the order of the extra
                  changes.
                  {converge
                    ? " Here they come out nearly the same: the same debt comes first whichever way you look at it."
                    : ""}
                </CardDescription>
              </CardHeader>
              {view.recommendation && (
                <CardContent className="flex flex-col gap-2 pb-0">
                  <p className="text-sm" role="status">
                    <Badge tone="good" className="mr-2">
                      Recommended
                    </Badge>
                    {recommendationWords(view.recommendation, money)}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {view.strategyFrom === "recommended"
                      ? "You haven't chosen an order, so the plan follows the recommended one by itself, and keeps following it as your balances change."
                      : `You chose ${STRATEGY_META[view.strategy].label.toLowerCase()}, so the plan keeps to it.`}{" "}
                    {view.strategyFrom === "person" &&
                      choiceNote(view.strategy, view.recommendation, runs, money)}
                  </p>
                  {view.strategyFrom === "person" && canEdit && (
                    <FollowRecommended slug={tenant.slug} />
                  )}
                  {view.noRate.length > 0 && (
                    <p className="text-muted-foreground text-xs">
                      {view.noRate.map((d) => d.name).join(", ")}{" "}
                      {view.noRate.length === 1 ? "has" : "have"} no rate yet, so{" "}
                      {view.noRate.length === 1 ? "its" : "their"} interest is left out of this
                      comparison.
                    </p>
                  )}
                </CardContent>
              )}
              <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {STRATEGIES.map((s) => {
                  const run = runs[s];
                  const meta = STRATEGY_META[s];
                  return (
                    <div
                      key={s}
                      className={`flex flex-col gap-3 rounded-lg border p-4 ${s === view.strategy ? "border-teal ring-teal/30 ring-2" : "border-border"}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardSubheading className="text-base">{meta.label}</CardSubheading>
                        <span className="flex flex-wrap gap-1">
                          {s === view.recommendation?.strategy && (
                            <Badge tone="good">Recommended</Badge>
                          )}
                          {s === view.strategy && <Badge tone="open">Your plan</Badge>}
                        </span>
                      </div>
                      <span className="text-muted-foreground text-xs">{meta.tagline}</span>
                      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
                        <dt className="text-muted-foreground">Debt-free</dt>
                        <dd className="text-right tabular-nums">
                          {freedomWords(run)}
                          {!run.capped && run.monthsToFreedom === fastest && (
                            <Badge tone="good" className="ml-1">
                              Fastest
                            </Badge>
                          )}
                        </dd>
                        {!run.capped && run.debtFreeIndex !== null && (
                          <>
                            <dt className="text-muted-foreground">Takes</dt>
                            <dd className="text-right tabular-nums">{span(run.monthsToFreedom)}</dd>
                          </>
                        )}
                        <dt className="text-muted-foreground">Interest</dt>
                        <dd className="text-right tabular-nums">
                          {money(run.totalInterest)}
                          {!run.capped && run.totalInterest === cheapest && (
                            <Badge tone="good" className="ml-1">
                              Least
                            </Badge>
                          )}
                        </dd>
                        <dt className="text-muted-foreground">Paid in all</dt>
                        <dd className="text-right tabular-nums">{money(run.totalPaid)}</dd>
                      </dl>
                      <ul className="text-muted-foreground flex flex-col gap-0.5 text-xs">
                        {[...meta.pros.map((p) => `+ ${p}`), ...meta.cons.map((c) => `– ${c}`)].map(
                          (line) => (
                            <li key={line}>{line}</li>
                          ),
                        )}
                      </ul>
                      {canEdit && (s !== view.strategy || view.strategyFrom === "recommended") && (
                        <UseStrategy slug={tenant.slug} strategy={s} label={meta.label} />
                      )}
                      {s === "custom" && (
                        <Link
                          href={`${base}/dashboard/debts/accounts#own-order`}
                          className="text-sm underline underline-offset-4"
                        >
                          Set your own order
                        </Link>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {view.cards.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle as="h3">By debt</CardTitle>
                <CardDescription>In the order they&apos;re paid off.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {view.cards.map((card, i) => (
                  <div
                    key={card.id}
                    className="border-border flex flex-col gap-2 rounded-lg border p-4"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">
                        {i + 1}. {card.name}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {bpWords(card.rateBp)} a year
                      </span>
                    </div>
                    <div className="bg-muted h-1.5 overflow-hidden rounded-full" aria-hidden>
                      <div
                        className="bg-teal h-full"
                        style={{ width: `${Math.round(card.progress * 100)}%` }}
                      />
                    </div>
                    <dl className="grid grid-cols-2 gap-1 text-sm">
                      <dt className="text-muted-foreground">Owed now</dt>
                      <dd className="text-right tabular-nums">{money(card.startBalance)}</dd>
                      <dt className="text-muted-foreground">Interest to come</dt>
                      <dd className="text-right tabular-nums">{money(card.interest)}</dd>
                      <dt className="text-muted-foreground">Paid off</dt>
                      <dd className="text-right">
                        {card.payoffMonth ? monthWords(card.payoffMonth) : "Not within 50 years"}
                      </dd>
                      {card.plan !== "pool" && (
                        <>
                          <dt className="text-muted-foreground">Paid</dt>
                          <dd className="text-right">
                            {card.plan === "fixed" ? "Its own fixed payment" : "From sales"}
                          </dd>
                        </>
                      )}
                    </dl>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </Section>
      )}

      <Section title="Emergency fund and after">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle as="h3">Emergency fund</CardTitle>
              <CardDescription>
                {emergency.targetFrom === "months" && emergency.usualMonth !== null
                  ? `${settings.emergency_months} months of your usual ${money(emergency.usualMonth)} of expenses.`
                  : "The amount you chose."}{" "}
                {emergency.currentFrom === "books"
                  ? emergency.accounts.length > 0
                    ? `Read from ${emergency.accounts.join(", ")} in your books, at every sync.`
                    : "None of its accounts is on your latest balance sheet."
                  : emergency.currentFrom === "typed"
                    ? "The amount you typed in."
                    : "Tick the account it's kept in and its balance comes from your books."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-figure tabular-nums">{money(emergency.current)}</span>
                <span className="text-muted-foreground">of {money(emergency.target)}</span>
              </div>
              <div
                className="bg-muted h-2 overflow-hidden rounded-full"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(emergency.progress * 100)}
                aria-label="Emergency fund"
              >
                <div
                  className="bg-mint-ink h-full"
                  style={{ width: `${Math.round(emergency.progress * 100)}%` }}
                />
              </div>
              <span className="text-muted-foreground text-sm">
                {emergency.progress >= 1
                  ? "Reached. Everything freed now goes to the debts."
                  : `${formatPercent(emergency.progress)} of the way there`}
                {settings.emergency_monthly_cents > 0
                  ? `, with ${money(settings.emergency_monthly_cents)} a month going in.`
                  : `, with ${settings.emergency_split_pct}% of freed payments going in.`}
              </span>
              {emergency.missing.length > 0 && (
                <span className="text-ochre-text text-sm">
                  Your latest balance sheet doesn&apos;t have {emergency.missing.join(", ")}.{" "}
                  <Link
                    href={`${base}/settings/money/debts#emergency-accounts`}
                    className="underline underline-offset-4"
                  >
                    Tick the account it&apos;s in now
                  </Link>
                  .
                </span>
              )}
              {emergency.currentFrom !== "books" && canEdit && view.banks.length > 0 && (
                <EmergencyAccountPicker
                  slug={tenant.slug}
                  banks={view.banks.map((bank) => ({
                    key: bankKey(bank),
                    id: bank.id ?? null,
                    name: bank.name,
                    balance: money(bank.cents),
                  }))}
                  picked={[]}
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h3">After the debt</CardTitle>
              <CardDescription>
                What a month looks like once the plan&apos;s debts are gone.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Debt-free</dt>
                <dd className="text-right">
                  {view.after.month === null
                    ? "Not within 50 years"
                    : `${monthWords(view.after.month)}, in ${span(view.after.months ?? 0)}`}
                </dd>
                <dt className="text-muted-foreground">The debts&apos; own payments, freed</dt>
                <dd className="text-right tabular-nums">{money(view.after.freed)}</dd>
                <dt className="text-muted-foreground">Operating profit a month now</dt>
                <dd className="text-right tabular-nums">{money(view.after.profitNow)}</dd>
                <dt className="text-muted-foreground">…and after</dt>
                <dd className="text-right tabular-nums">{money(view.after.profitAfter)}</dd>
                <dt className="text-muted-foreground">Share of revenue going to debt</dt>
                <dd className="text-right tabular-nums">
                  {view.after.shareOfRevenue === null
                    ? "—"
                    : formatPercent(view.after.shareOfRevenue)}
                </dd>
              </dl>
            </CardContent>
          </Card>
        </div>
      </Section>

      {view.payments.length > 0 && (
        <Section title="From your books">
          <Card>
            <CardHeader>
              <CardTitle as="h3">Payments from your books</CardTitle>
              <CardDescription>
                Money moved into each debt&apos;s own account, as your books show it. These never
                count as expenses.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-1 text-sm">
                {view.payments.slice(0, 12).map((p, i) => (
                  <li
                    key={`${p.debtId}-${p.date}-${i}`}
                    className="flex flex-wrap justify-between gap-2"
                  >
                    <span>
                      {names.get(p.debtId) ?? "A debt"}
                      {p.fromAccount && (
                        <span className="text-muted-foreground"> from {p.fromAccount}</span>
                      )}
                    </span>
                    <span className="tabular-nums">
                      {money(p.cents)} · {periodLabel(p.date, "day", true)}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </Section>
      )}
    </>
  );
}
