/**
 * Debt payoff, ported from the earlier finance dashboard (`debt-engine.ts`,
 * `useDebtProjection.ts`, `useDebtStrategySim.ts`) onto whole cents. Pure:
 * no database, no clock (the first month is handed in), no network.
 *
 * ONE schedule (`runPlan`). The earlier dashboard had two calculations that
 * disagreed: its month-by-month projection (`generatePayoffProjection`,
 * where a pool debt that wasn't the target paid nothing and the order was
 * always the priority) and its strategy simulation (`debt-engine.ts`, pool
 * debts only, with the projection's budget less the minimums as the
 * extra). Different parts of its page read different ones, so its headline
 * and its schedule named different months. Here every figure a person
 * reads as "the plan" (the debt-free month, interest, this month, the
 * milestones, the cards per debt, the chart and its table, the month by
 * month table, after the debt, the what-if's baseline, the summary and the
 * spreadsheet) comes from `runPlan` in the order the plan follows; the four
 * order cards are `runPlan` run in each order, so the one marked as your
 * plan is the headline exactly. What it keeps from the dashboard: the pool
 * of freed payments, the emergency fund's share, fixed and share-of-revenue
 * debts paid from the business, revolving minimums, amounts set by hand;
 * from the strategy simulation: every pool debt pays its minimum and the
 * extra goes to them in the chosen order (avalanche, highest rate first;
 * snowball, smallest balance first; hybrid, balances at or under a cut-off
 * smallest first, then highest rate; custom, the debts' own place).
 *
 * ROUNDING RULE (one rule, everywhere): every amount is whole cents; a
 * month's interest is balance × annual rate (basis points) ÷ 120,000, and
 * every other share (a share of the pool, of revenue, of a balance) is
 * amount × part ÷ whole, each worked out exactly in integers and rounded
 * to the nearest cent, half a cent up (`shareOf`). Nothing is carried as
 * a fraction of a cent, so the same inputs always give the same cents.
 *
 * Where this differs from the dashboard on purpose (each also noted where
 * it happens): a debt is "paid off" at zero cents rather than under half a
 * cent; a month's cash paid is what was really paid (the dashboard adds
 * interest to principal paid, which overstates the month when a minimum is
 * below that month's interest); the hybrid threshold compares cents; and
 * one schedule instead of two (above), so a pool debt that isn't the target
 * still pays its minimum, and a total set by hand for a month is that
 * month's minimums plus the extra.
 */

export const STRATEGIES = ["avalanche", "snowball", "hybrid", "custom"] as const;
export type Strategy = (typeof STRATEGIES)[number];

export const STRATEGY_META: Record<
  Strategy,
  { label: string; tagline: string; pros: string[]; cons: string[] }
> = {
  avalanche: {
    label: "Avalanche",
    tagline: "Highest rate first",
    pros: ["Pays the least interest", "The plan the arithmetic favours"],
    cons: ["The first payoff can take a while", "Asks for patience"],
  },
  snowball: {
    label: "Snowball",
    tagline: "Smallest balance first",
    pros: ["Early payoffs you can feel", "Fewer bills to juggle sooner"],
    cons: ["Usually a little more interest", "Chosen for momentum, not arithmetic"],
  },
  hybrid: {
    label: "Hybrid",
    tagline: "Small balances, then highest rate",
    pros: ["Quick wins on the tiny ones", "Then the interest-saving order"],
    cons: ["A little more interest than avalanche", "The cut-off is your call"],
  },
  custom: {
    label: "Your own order",
    tagline: "The order you set",
    pros: ["You decide what goes first", "Room for reasons the numbers don't see"],
    cons: ["No promise on interest", "Easy to put the costly one last"],
  },
};

/** The dashboard's hybrid cut-off: balances at or under this go first. */
export const DEFAULT_HYBRID_THRESHOLD = 100_000;
/** 50 years, as the dashboard caps a simulation. */
export const DEFAULT_MAX_MONTHS = 600;
/** At least this many months are worked out: the fund keeps growing once the debts are gone. */
export const PLAN_MONTHS = 60;

// ---------------------------------------------------------------------------
// Whole-cent arithmetic
// ---------------------------------------------------------------------------

/**
 * amount × part ÷ whole, to the nearest whole cent, half a cent up (amounts
 * here are never below zero). Exact: worked out in big integers, so a large
 * balance at a high rate has no floating-point drift.
 */
export function shareOf(amount: number, part: number, whole: number): number {
  if (!Number.isInteger(amount) || !Number.isInteger(part) || !Number.isInteger(whole)) {
    throw new Error("shareOf takes whole numbers");
  }
  if (whole <= 0) throw new Error("shareOf needs a positive whole");
  if (amount <= 0 || part <= 0) return 0;
  const product = BigInt(amount) * BigInt(part) * BigInt(2) + BigInt(whole);
  return Number(product / (BigInt(whole) * BigInt(2)));
}

/** One month's interest on a balance at an annual rate in basis points (2299 = 22.99%). */
export const monthlyInterest = (balance: number, rateBp: number) =>
  shareOf(balance, rateBp, 120_000);

/** `YYYY-MM` moved by whole months. */
export function addMonth(month: string, delta: number): string {
  const [year, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, m - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

const clean = (cents: number) => (Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0);

// ---------------------------------------------------------------------------
// The four orders (debt-engine.ts)
// ---------------------------------------------------------------------------

/** What an order is decided on. */
export type DebtInput = {
  id: string;
  name: string;
  /** Whole cents owed now. */
  balance: number;
  /** Annual rate in basis points. */
  rateBp: number;
  /** Whole cents a month. */
  minimum: number;
  /** Lower goes first; only for the custom order. */
  priority?: number | null;
};

/**
 * The order extra money goes in. Sorted once, at the start, on the starting
 * balances, as the dashboard does; ties keep the order the debts came in.
 */
export function attackOrder<T extends DebtInput>(
  debts: readonly T[],
  strategy: Strategy,
  hybridThreshold = DEFAULT_HYBRID_THRESHOLD,
): T[] {
  const rank = (d: DebtInput): [number, number] => {
    switch (strategy) {
      case "avalanche":
        return [0, -d.rateBp];
      case "snowball":
        return [0, d.balance];
      case "hybrid":
        return d.balance <= hybridThreshold ? [0, d.balance] : [1, -d.rateBp];
      case "custom":
        return [0, d.priority ?? 9999];
    }
  };
  return debts
    .map((debt, at) => ({ debt, at, key: rank(debt) }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.at - b.at)
    .map((one) => one.debt);
}

// ---------------------------------------------------------------------------
// The debts the plan counts
// ---------------------------------------------------------------------------

/**
 * How a debt is paid in the plan (the dashboard decided this from words in
 * the debt's name; here it is the debt's own field):
 * - pool: paid down by the plan: its minimum every month, and the extra in
 *   the chosen order; its minimum joins the extra once it is gone;
 * - fixed: keeps paying its fixed payment from the business until done,
 *   then that payment joins the extra;
 * - revenue_share: paid from the business as a share of sales; when done,
 *   that money stays in the business and never joins the extra.
 */
export const PLAN_KINDS = ["pool", "fixed", "revenue_share"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

export type PlanDebt = {
  id: string;
  name: string;
  balance: number;
  rateBp: number;
  minimum: number;
  /** The usual monthly payment; null uses the minimum. */
  payment: number | null;
  plan: PlanKind;
  /**
   * A revolving line's least payment as a share of its balance (basis
   * points): its minimum each month is the larger of this and its own
   * minimum. Null for none. (The dashboard used 1.8% for a name with "loc"
   * in it.)
   */
  revolvingBp: number | null;
  priority: number | null;
  /** Counted in the plan (the dashboard's active, waiting and auto). */
  active: boolean;
  /**
   * Its payment goes on to the other debts once it's paid off (a person's
   * tick, `money_debts.still_paying`). Needed for a debt already paid off
   * when the plan starts to free its payment from the first month, and for
   * a share-of-revenue debt to free what it was taking when it's paid off.
   * Pool and fixed debts paid off during the plan free theirs regardless.
   */
  stillPaying?: boolean;
};

/**
 * Amounts set by hand for a month. `pool` is the TOTAL for the debts the
 * plan pays down that month, their minimums included (what
 * `money_debt_plan_months.pool_cents` has always held): the extra is that
 * total less the month's minimums. `emergency` is what goes into the fund.
 */
export type PlanOverride = { pool: number | null; emergency: number | null };

export type PlanInput = {
  debts: readonly PlanDebt[];
  /** The first month, `YYYY-MM` (the month in progress). */
  start: string;
  /** At least this many months are worked out (the fund keeps growing after the debts). */
  months?: number;
  /** Average monthly revenue, whole cents, for share-of-revenue debts with no payment. */
  averageRevenue: number;
  /** Whole percent of revenue a share-of-revenue debt takes when it has no payment. */
  revenueSharePct: number;
  emergency: {
    target: number;
    /** What's in the fund now. */
    current: number;
    /** Whole percent of the freed payments, used when `monthly` is 0. */
    splitPct: number;
    /** A fixed amount a month; 0 uses the split. */
    monthly: number;
  };
  /** Amounts set by hand, by `YYYY-MM`. */
  overrides: ReadonlyMap<string, PlanOverride>;
  /**
   * What the business puts toward the plan every month on top of the
   * payments freed as debts are paid off (the setting's
   * `monthly_extra_cents`). It is part of the pool, so the emergency fund
   * takes its share or set amount from it first, until the target is reached.
   */
  monthlyExtra?: number;
  /**
   * A what-if's extra a month for the debts, on top of everything else
   * (never part of the saved plan). Once no pool debt is left it is set
   * aside in the fund instead.
   */
  extraEachMonth?: number;
};

const basePayment = (d: PlanDebt) => clean(d.payment ?? d.minimum);

/** Debts the plan counts, in priority order (no priority last, as 99). */
export function planOrder<T extends { priority: number | null; name: string }>(
  debts: readonly T[],
): T[] {
  return debts
    .map((debt, at) => ({ debt, at }))
    .sort((a, b) => (a.debt.priority ?? 99) - (b.debt.priority ?? 99) || a.at - b.at)
    .map((one) => one.debt);
}

/** The debts the plan counts: active and owing something. */
export const countedDebts = (debts: readonly PlanDebt[]) =>
  debts.filter((d) => d.active && clean(d.balance) > 0);

// ---------------------------------------------------------------------------
// The one schedule
// ---------------------------------------------------------------------------

export type ScheduleRow = {
  id: string;
  name: string;
  plan: PlanKind;
  /** Owed at the start of the month. */
  startBalance: number;
  interest: number;
  /** Its own payment: a pool debt's minimum, a fixed or share-of-revenue debt's payment. */
  minPaid: number;
  /** The extra it got (pool debts only). */
  extraPaid: number;
  totalPaid: number;
  endBalance: number;
  /** The first debt in the order still owing: where the extra goes. */
  isTarget: boolean;
  paidOff: boolean;
};

export type PlanMonth = {
  index: number;
  month: string;
  /** Owed at the end of the month, per debt the plan counts. */
  balances: Record<string, number>;
  /** Every counted debt together at the end of the month. */
  total: number;
  /** Each debt owing at the start of the month (or paid this month). */
  rows: ScheduleRow[];
  targetId: string | null;
  targetName: string | null;
  /** The pool debts' own minimums paid this month. */
  minimums: number;
  /** The extra paid on pool debts this month, beyond their minimums. */
  extra: number;
  /** Minimums and extra together: everything toward the pool debts. */
  forDebts: number;
  /** Fixed and share-of-revenue debts' own payments this month. */
  others: number;
  /** Interest charged on every counted debt this month. */
  interest: number;
  /** Cash paid to every counted debt this month. */
  paid: number;
  /** The freed payments this month (debts already paid off). */
  pool: number;
  emergencyIn: number;
  emergencyBalance: number;
  /** Extra that had no debt left to go to. */
  notUsed: number;
  /** A what-if's extra in this month (0 in the plan itself). */
  extraIn: number;
  /** The total set by hand for the pool debts this month; null when worked out. */
  setTotal: number | null;
  /** A total set by hand that is below the month's minimums (the minimums are still paid). */
  short: boolean;
  overridden: boolean;
};

export type PlanDebtSummary = {
  id: string;
  name: string;
  plan: PlanKind;
  startBalance: number;
  rateBp: number;
  minimum: number;
  /** What its payoff frees each month for the extra (0 for a share of revenue). */
  freed: number;
};

export type PlanRun = {
  strategy: Strategy;
  start: string;
  /** Every debt the plan counts, in priority order. */
  debts: PlanDebtSummary[];
  /** The pool debts, in the order the extra goes to them. */
  order: string[];
  months: PlanMonth[];
  /** The month index each counted debt is paid off in. */
  payoffs: Record<string, number>;
  interestByDebt: Record<string, number>;
  /** Interest on every counted debt until the plan ends (or the cap). */
  totalInterest: number;
  /** Cash paid to every counted debt until the plan ends (or the cap). */
  totalPaid: number;
  /** The month index the last counted debt is paid off in; null with none, or when capped. */
  debtFreeIndex: number | null;
  /** The month the last counted debt is paid off, `YYYY-MM`; null with none, or when capped. */
  payoffMonth: string | null;
  /** Months to debt-free (0 with nothing owed; every month worked out when capped). */
  monthsToFreedom: number;
  /** Stopped at the limit with money still owed. */
  capped: boolean;
};

export type RunOptions = {
  strategy: Strategy;
  hybridThreshold?: number;
  /** Most months worked out (50 years). */
  maxMonths?: number;
  /**
   * The comparison "paying only the minimums": no extra at all (nothing
   * freed rolls on, no amounts set by hand, no what-if), each debt only its
   * own payment.
   */
  minimumsOnly?: boolean;
};

/**
 * THE plan, month by month: the one schedule every figure a person reads
 * as "the plan" comes from. Pure.
 *
 * Each month, in this order:
 * 1. The pool is the payments freed by debts already paid off (a debt paid
 *    off before the plan starts frees its usual payment only when ticked as
 *    still paying, `stillPaying`; one cleared during
 *    the plan frees what the plan was paying it: a pool debt's minimum, a
 *    fixed debt's payment; a share of revenue frees what it was taking only when ticked).
 * 2. The emergency fund takes its share of the pool first: a fixed amount
 *    a month, else a share of it, until the target is reached; all of it
 *    once no pool debt is left; or the amount set by hand (never more than
 *    the pool).
 * 3. Interest is charged on every debt (balance × rate ÷ 120,000).
 * 4. Every debt pays its own payment: a pool debt its minimum (a revolving
 *    line the larger of its minimum and its share of the balance), a fixed
 *    debt its payment, a share-of-revenue debt its payment or its share of
 *    average revenue.
 *    The pool is the freed payments plus the extra put in each month.
 * 5. The extra goes to the pool debts in the chosen order, the first still
 *    owing first, anything left over on to the next. The extra is the pool
 *    less the fund's share, or, in a month set by hand, the total set less
 *    that month's minimums (never below nothing), plus a what-if's extra.
 *
 * The order is the strategy's (`attackOrder`), sorted once on the starting
 * balances. It runs at least `input.months` months and on until every
 * counted debt is paid off, up to `maxMonths`.
 */
export function runPlan(input: PlanInput, options: RunOptions): PlanRun {
  const maxMonths = options.maxMonths ?? DEFAULT_MAX_MONTHS;
  const minMonths = Math.min(maxMonths, input.months ?? PLAN_MONTHS);
  const onlyMinimums = options.minimumsOnly === true;
  const debts = planOrder(countedDebts(input.debts)).map((d) => ({
    id: d.id,
    name: d.name,
    plan: d.plan,
    balance: clean(d.balance),
    startBalance: clean(d.balance),
    rateBp: clean(d.rateBp),
    minimum: clean(d.minimum),
    base: basePayment(d),
    revolvingBp: d.revolvingBp ? clean(d.revolvingBp) : 0,
    priority: d.priority,
    stillPaying: d.stillPaying === true,
  }));
  const byId = new Map(debts.map((d) => [d.id, d]));
  const order = attackOrder(
    debts.filter((d) => d.plan === "pool"),
    options.strategy,
    options.hybridThreshold,
  ).map((d) => d.id);
  const revenueShare = shareOf(clean(input.averageRevenue), clean(input.revenueSharePct), 100);
  // A share-of-revenue debt frees what it was taking only when a person
  // ticked that the money goes on to the debts once it's paid off; untouched,
  // that money stays in the business.
  const freedBy = (d: (typeof debts)[number]) =>
    d.plan === "pool"
      ? d.minimum
      : d.plan === "fixed"
        ? d.base
        : d.stillPaying
          ? d.base > 0
            ? d.base
            : revenueShare
          : 0;

  // Debts already paid off when the plan starts free their usual payments
  // at once only when a person ticked that the money still goes to the
  // debts (paid off long ago, it has usually gone back into the business);
  // a share-of-revenue debt's never joins the extra.
  let freed = onlyMinimums
    ? 0
    : input.debts
        .filter(
          (d) =>
            d.active &&
            d.stillPaying === true &&
            clean(d.balance) <= 0 &&
            d.plan !== "revenue_share",
        )
        .reduce((s, d) => s + basePayment(d), 0);
  let emergencyBalance = clean(input.emergency.current);
  const target = clean(input.emergency.target);
  const whatIf = onlyMinimums ? 0 : clean(input.extraEachMonth ?? 0);
  const payoffs: Record<string, number> = {};
  const interestByDebt: Record<string, number> = Object.fromEntries(debts.map((d) => [d.id, 0]));
  const months: PlanMonth[] = [];
  let totalInterest = 0;
  let totalPaid = 0;

  for (let index = 0; index < maxMonths; index++) {
    const owing = debts.some((d) => d.balance > 0);
    if (index >= minMonths && !owing) break;
    const month = addMonth(input.start, index);
    const override = onlyMinimums ? undefined : input.overrides.get(month);
    const pool = freed + (onlyMinimums ? 0 : clean(input.monthlyExtra ?? 0));
    const setTotal = override?.pool ?? null;
    const setEmergency = override?.emergency ?? null;
    const hasPoolDebt = debts.some((d) => d.balance > 0 && d.plan === "pool");

    // 2. The fund's share of the pool.
    const needed = Math.max(0, target - emergencyBalance);
    let emergencyIn: number;
    if (setEmergency !== null) {
      // Set by hand: may go past the target, never past the pool.
      emergencyIn = Math.min(clean(setEmergency), pool);
    } else if (!hasPoolDebt) {
      // Nothing left for the extra to pay: all of it is set aside.
      emergencyIn = pool;
    } else if (needed > 0) {
      emergencyIn =
        clean(input.emergency.monthly) > 0
          ? Math.min(clean(input.emergency.monthly), needed, pool)
          : Math.min(needed, shareOf(pool, clean(input.emergency.splitPct), 100));
    } else {
      emergencyIn = 0;
    }
    const extraIn = hasPoolDebt ? whatIf : 0;
    if (!hasPoolDebt) emergencyIn += whatIf;
    emergencyBalance += emergencyIn;

    // 3 and 4. Interest, then each debt's own payment.
    const targetId = order.find((id) => (byId.get(id)?.balance ?? 0) > 0) ?? null;
    const rows = new Map<string, ScheduleRow>();
    let minimums = 0;
    let others = 0;
    let interest = 0;
    for (const d of debts) {
      if (d.balance <= 0) continue;
      const startBalance = d.balance;
      const charge = monthlyInterest(startBalance, d.rateBp);
      const owed = startBalance + charge;
      let own: number;
      if (d.plan === "fixed") own = d.base;
      else if (d.plan === "revenue_share") own = d.base > 0 ? d.base : revenueShare;
      else
        own = d.revolvingBp
          ? Math.max(d.minimum, shareOf(startBalance, d.revolvingBp, 10_000))
          : d.minimum;
      const pay = Math.min(owed, own);
      d.balance = owed - pay;
      interest += charge;
      interestByDebt[d.id] += charge;
      if (d.plan === "pool") minimums += pay;
      else others += pay;
      rows.set(d.id, {
        id: d.id,
        name: d.name,
        plan: d.plan,
        startBalance,
        interest: charge,
        minPaid: pay,
        extraPaid: 0,
        totalPaid: pay,
        endBalance: d.balance,
        isTarget: false,
        paidOff: false,
      });
    }

    // 5. The extra, in the chosen order.
    const fromPool =
      setTotal !== null
        ? hasPoolDebt
          ? Math.max(0, clean(setTotal) - minimums)
          : 0
        : hasPoolDebt
          ? Math.max(0, pool - emergencyIn)
          : 0;
    let left = fromPool + extraIn;
    for (const id of order) {
      if (left <= 0) break;
      const d = byId.get(id);
      if (!d || d.balance <= 0) continue;
      const pay = Math.min(left, d.balance);
      d.balance -= pay;
      left -= pay;
      const row = rows.get(id)!;
      row.extraPaid += pay;
      row.totalPaid += pay;
      row.endBalance = d.balance;
    }
    const extra = fromPool + extraIn - left;

    for (const row of rows.values()) {
      row.isTarget = row.id === targetId && row.extraPaid > 0;
      if (row.endBalance <= 0) {
        row.paidOff = true;
        payoffs[row.id] = index;
        if (!onlyMinimums) freed += freedBy(byId.get(row.id)!);
      }
    }
    const paid = minimums + extra + others;
    totalInterest += interest;
    totalPaid += paid;
    months.push({
      index,
      month,
      balances: Object.fromEntries(debts.map((d) => [d.id, d.balance])),
      total: debts.reduce((s, d) => s + d.balance, 0),
      rows: [...rows.values()],
      targetId,
      targetName: targetId ? (byId.get(targetId)?.name ?? null) : null,
      minimums,
      extra,
      forDebts: minimums + extra,
      others,
      interest,
      paid,
      pool,
      emergencyIn,
      emergencyBalance,
      notUsed: left,
      extraIn,
      setTotal: setTotal === null ? null : clean(setTotal),
      short: setTotal !== null && hasPoolDebt && clean(setTotal) < minimums,
      overridden: setTotal !== null || setEmergency !== null,
    });
  }

  const free = months.findIndex((m) => m.total <= 0);
  const capped = debts.length > 0 && free < 0;
  const debtFreeIndex = debts.length > 0 && free >= 0 ? free : null;
  return {
    strategy: options.strategy,
    start: input.start,
    debts: debts.map((d) => ({
      id: d.id,
      name: d.name,
      plan: d.plan,
      startBalance: d.startBalance,
      rateBp: d.rateBp,
      minimum: d.minimum,
      freed: freedBy(d),
    })),
    order,
    months,
    payoffs,
    interestByDebt,
    totalInterest,
    totalPaid,
    debtFreeIndex,
    payoffMonth: debtFreeIndex === null ? null : months[debtFreeIndex].month,
    monthsToFreedom: debtFreeIndex !== null ? debtFreeIndex + 1 : capped ? months.length : 0,
    capped,
  };
}

/** The first month the fund reaches its target; null when it doesn't within the months worked out. */
export function emergencyReached(months: readonly PlanMonth[], target: number): PlanMonth | null {
  return months.find((m) => m.emergencyBalance >= target) ?? null;
}

/** Each debt's payoff month in the plan; null when it is still owed at the plan's end. */
export function planPayoffs(run: PlanRun, ids: readonly string[]) {
  return new Map(
    ids.map((id) => [
      id,
      run.payoffs[id] === undefined ? null : (run.months[run.payoffs[id]]?.month ?? null),
    ]),
  );
}

export type Milestone = {
  id: string;
  name: string;
  plan: PlanKind;
  index: number;
  month: string;
  /** What it frees each month for the extra (0 for a share of revenue: that stays in the business). */
  freed: number;
  /** The debt the extra goes to next; null for the last one, or when nothing is freed. */
  rollsInto: string | null;
};

/** Each counted debt's payoff month in the plan, in order, and where what it frees goes next. */
export function milestones(run: PlanRun): Milestone[] {
  return run.debts
    .flatMap((d) => {
      const index = run.payoffs[d.id];
      if (index === undefined) return [];
      const next = run.months[index + 1]?.targetName ?? null;
      return [
        {
          id: d.id,
          name: d.name,
          plan: d.plan,
          index,
          month: run.months[index].month,
          freed: d.freed,
          rollsInto: d.freed > 0 && next && next !== d.name ? next : null,
        },
      ];
    })
    .sort((a, b) => a.index - b.index);
}

export type DebtCard = {
  id: string;
  name: string;
  plan: PlanKind;
  startBalance: number;
  rateBp: number;
  /** Null when it isn't paid off within the months worked out. */
  payoffIndex: number | null;
  payoffMonth: string | null;
  /** Interest still to come on it, in the plan. */
  interest: number;
  /** How far along the plan this debt's payoff falls, 0–1. */
  progress: number;
};

/** One card per counted debt, in payoff order. */
export function debtCards(run: PlanRun): DebtCard[] {
  const length = Math.max(1, run.monthsToFreedom);
  return run.debts
    .map((d, at) => {
      const payoffIndex = run.payoffs[d.id] ?? null;
      return {
        card: {
          id: d.id,
          name: d.name,
          plan: d.plan,
          startBalance: d.startBalance,
          rateBp: d.rateBp,
          payoffIndex,
          payoffMonth: payoffIndex === null ? null : run.months[payoffIndex].month,
          interest: run.interestByDebt[d.id] ?? 0,
          progress: payoffIndex === null ? 1 : Math.min(1, (payoffIndex + 1) / length),
        },
        at,
      };
    })
    .sort(
      (a, b) => (a.card.payoffIndex ?? Infinity) - (b.card.payoffIndex ?? Infinity) || a.at - b.at,
    )
    .map((one) => one.card);
}

/** The dashboard calls strategies "nearly identical" within $50 of interest and a month. */
export function strategiesConverge(runs: Record<Strategy, PlanRun>): boolean {
  const interest = STRATEGIES.map((s) => runs[s].totalInterest);
  const months = STRATEGIES.map((s) => runs[s].monthsToFreedom);
  return (
    Math.max(...interest) - Math.min(...interest) < 5_000 &&
    Math.max(...months) - Math.min(...months) <= 1
  );
}

// ---------------------------------------------------------------------------
// The plan in every order
// ---------------------------------------------------------------------------

export type DebtPlan = {
  /** The plan in the order it follows: what every page and figure reads. */
  chosen: PlanRun;
  /** The same schedule in each of the four orders, for the cards. */
  runs: Record<Strategy, PlanRun>;
  /** The pool debts the orders decide between. */
  poolDebts: PlanDebtSummary[];
  /** Every debt paying only its own payment, nothing extra. */
  minimumsOnly: PlanRun;
  /** Interest the plan saves against minimums only; null when either never clears the debts. */
  interestSaved: number | null;
};

/** The one schedule in all four orders; `chosen` is the one in `input.strategy`. */
export function debtPlan(
  input: PlanInput & { strategy: Strategy; hybridThreshold?: number },
): DebtPlan {
  const runs = Object.fromEntries(
    STRATEGIES.map((strategy) => [
      strategy,
      runPlan(input, { strategy, hybridThreshold: input.hybridThreshold }),
    ]),
  ) as Record<Strategy, PlanRun>;
  const chosen = runs[input.strategy];
  const minimumsOnly = runPlan(input, {
    strategy: input.strategy,
    hybridThreshold: input.hybridThreshold,
    minimumsOnly: true,
  });
  return {
    chosen,
    runs,
    poolDebts: chosen.debts.filter((d) => d.plan === "pool"),
    minimumsOnly,
    interestSaved:
      minimumsOnly.capped || chosen.capped
        ? null
        : minimumsOnly.totalInterest - chosen.totalInterest,
  };
}
