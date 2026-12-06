import { STRATEGY_META, type Strategy } from "./debt/engine";
import { recommendationWords, type Recommendation } from "./debt/recommend";
import { actionWords, type ExpenseSorting, type SortAction } from "./expenses";
import { FIGURE_WORDS, MATCH_WORDS, hasLines, type RevenueSettings } from "./lines";
import type { ProfitSettings } from "./profit";
import type { ProjectionSettings } from "./projection";
import { someNames } from "../setup/items";

/**
 * "How this is worked out": plain words for Money's figures and the
 * decisions it makes by itself, built only from the workspace's own
 * settings and facts. Pure, no model. Each returns the lines to show; the
 * page puts the link that changes the setting beside them.
 */

const quoted = (words: readonly string[]) => someNames(words.map((w) => `“${w}”`));

/** Which figure counts as revenue, when classes count, and how sales find their line. */
export function revenueExplained(settings: RevenueSettings): string[] {
  const out = [
    `Revenue is ${FIGURE_WORDS[settings.figure].lower}: ${FIGURE_WORDS[settings.figure].detail}. Cancelled and test orders never count.`,
    settings.by_class_date
      ? "A class counts in the month it runs, not the month it was bought."
      : "A class counts in the month it was bought.",
  ];
  if (!hasLines(settings)) {
    out.push("There are no business lines yet, so every sale counts as one business.");
    return out;
  }
  const name = (id: string) => settings.lines.find((l) => l.id === id)?.name ?? "a removed line";
  out.push(
    `Sales are sorted into ${settings.lines.length} lines: ${someNames(
      settings.lines.map((l) => l.name),
      6,
    )}.`,
  );
  for (const rule of settings.rules.slice(0, 8)) {
    const what = MATCH_WORDS[rule.match].needsWords
      ? `${MATCH_WORDS[rule.match].label.toLowerCase()} ${quoted(rule.words)}`
      : MATCH_WORDS[rule.match].label.toLowerCase();
    out.push(`If ${what}, it goes to ${name(rule.line)}.`);
  }
  if (settings.rules.length > 8) out.push(`…and ${settings.rules.length - 8} more rules.`);
  out.push(
    `Rules are checked from the top and the first that matches decides. Anything no rule matches goes to ${name(settings.default_line ?? "")}.`,
  );
  return out;
}

/**
 * How the books' revenue joins the shop's, and why nothing counts twice.
 * Shown beside revenue, profit by line and the invoice list.
 */
export function booksRevenueExplained(settings: RevenueSettings): string[] {
  const books = settings.books;
  const name = (id: string) => settings.lines.find((l) => l.id === id)?.name ?? "a removed line";
  if (!books.invoices && !books.other_income) {
    return [
      "Only sales from your shop count as revenue here. Invoices and other income in your books aren't added.",
    ];
  }
  const out: string[] = [];
  if (books.invoices) {
    const toLines = books.accounts.filter((a) => "line" in a.choice);
    const shop = books.accounts.filter((a) => "skip" in a.choice && a.choice.skip === "shop");
    out.push(
      "Paid invoices from your books are added, before tax, in the month of the invoice's date.",
      "Where each one goes is decided in this order: your own choice for that invoice on the Invoices page first, then your choice for its customer, then each line's income account.",
    );
    if (books.customers.length) {
      out.push(
        `Invoices to ${someNames(
          books.customers.map((c) => c.name),
          4,
        )} go where you chose for ${books.customers.length === 1 ? "that customer" : "those customers"}, unless you sorted one yourself.`,
      );
    }
    if (toLines.length) {
      out.push(
        `Each invoice line goes to the business line its income account is pointed at: ${someNames(
          toLines.map((a) => ("line" in a.choice ? `${a.name} → ${name(a.choice.line)}` : a.name)),
          5,
        )}.`,
      );
    }
    out.push(
      shop.length
        ? `${someNames(
            shop.map((a) => a.name),
            4,
          )} ${shop.length === 1 ? "holds" : "hold"} your shop's own sales, so ${shop.length === 1 ? "it's" : "they're"} left out: those sales already count from the shop.`
        : "An account that holds your shop's own sales should be marked that way, so those sales aren't counted twice.",
      "An invoice nobody has chosen for (not you, its customer or its account) counts nowhere until you do; it's shown apart.",
    );
  }
  if (books.other_income) {
    out.push(
      books.other_income_line
        ? `Your books' other income (interest, one-off income) is added to ${name(books.other_income_line)}. It never holds shop sales.`
        : "Your books' other income (interest, one-off income) is shown as other revenue beside your lines. It never holds shop sales.",
    );
  }
  return out;
}

/**
 * Where a books month's income goes when it is more than the shop's sales
 * (the `books_extra` setting; `closed-months.ts` applies it).
 */
export function extraExplained(settings: RevenueSettings): string[] {
  const line = settings.books_extra_line
    ? settings.lines.find((l) => l.id === settings.books_extra_line)?.name
    : undefined;
  switch (settings.books_extra) {
    case "line":
      return line
        ? [
            `Where your books took in more than your shop's sales${settings.books.invoices ? " and the invoices in your lines" : ""}, each line keeps your shop's own sales and the extra all goes to ${line}.`,
            "A month with no shop sales puts all of its income there too.",
          ]
        : [
            "The line you chose for the extra from your books is gone, so the extra is shown beside your lines until you choose again.",
          ];
    case "beside":
      return [
        `Where your books took in more than your shop's sales${settings.books.invoices ? " and the invoices in your lines" : ""}, each line keeps your shop's own sales and the extra is shown on its own beside your lines, as "from your books, not through your shop".`,
        "A month with no shop sales shows all of its income there too.",
      ];
    default:
      return [
        "Where your books took in more than your shop's sales, the extra is shared in your shop's proportions too, so every line grows by the same share. If the extra came from somewhere that isn't one of those lines (another place you sell, a payment service, invoices in no line), you can send it to one line or show it beside your lines instead.",
        "A books month with no shop sales to share by shows as other revenue from your books, beside your lines.",
      ];
  }
}

/**
 * Where a complete month's revenue comes from (the `closed_months` setting),
 * and how a books month is shared among the lines without counting twice.
 */
export function closedMonthsExplained(settings: RevenueSettings): string[] {
  if (settings.closed_months !== "books") {
    return [
      "Every month's revenue is your shop's sales, with what your books add beside it where you've chosen that.",
      "You can make your books the final number for months that have closed: they hold what really came in.",
    ];
  }
  const out = [
    "For every month that has ended and that your books have a profit and loss for, revenue is the books' income for that month. That's the final number.",
    "This month, and any month your books don't have yet, stays on your shop's sales until the books close it. Where a date range mixes the two, Money says so.",
  ];
  if (hasLines(settings)) {
    out.push(
      settings.books.invoices
        ? "A books month is shared among your lines like this: paid invoices in a line (by your choice for the invoice, its customer or its account) go to that line first (they're already inside the books' income, so they're never added on top); the rest is shared in the same proportions as your shop's own sales that month."
        : "A books month is shared among your lines in the same proportions as your shop's own sales that month, so your shop still decides what's product and what's classes.",
      ...extraExplained(settings),
      "Where your books' income is less than your shop's sales for a month (a refund booked the month after, a deposit your books hold back), every line is scaled down together by your shop's split, so the month still adds up to the books' income. Whatever you chose for the extra makes no difference then.",
    );
  }
  out.push(
    settings.books.other_income
      ? "Your books' other income isn't part of a month's income; it's still added as you chose below."
      : "Your books' other income (interest, one-off income) isn't part of a month's income, and stays out unless you add it below.",
    "Your books close by month, so wherever a date range takes in a month from your books, the sales charts are drawn by month, and a month still on your shop's sales is marked. A range too short for a month that has ended (this month, say) charts your shop's sales by day or week.",
    "Where sales come from and best sellers are always your shop's own orders: your books don't say where a sale came from or which item it was.",
  );
  return out;
}

/** What the invoice list shows and how its standing is decided. */
export function invoicesExplained(settings: RevenueSettings): string[] {
  return [
    "Invoices are read from your books every few hours, from three Januaries back. Nothing is ever changed there.",
    "An invoice is paid when nothing is owed on it, overdue once its due day has gone by (in your workspace's time zone), and open otherwise.",
    ...(hasLines(settings)
      ? [
          "Filtering by a business line shows invoices any of which count in it. “Not sorted yet” shows invoices some of which counts nowhere yet.",
        ]
      : []),
    ...booksRevenueExplained(settings),
  ];
}

/** Why one invoice counts where it does (the Invoices page's “Why?”). */
export function invoiceLineExplained(input: {
  by: "person" | "customer" | "account";
  state: "sorted" | "waiting" | "left_out";
  /** The person's or customer's choice was a split. */
  split: boolean;
  /** The shop already counted it. */
  shop: boolean;
  customer: string | null;
  paid: boolean;
  /** Paid invoices are added to revenue (the setting). */
  counting: boolean;
}): string[] {
  const out: string[] = [];
  if (input.by === "person") {
    out.push(
      "You chose this for this invoice yourself, so it stays that way whatever its customer or income account says, through every read of your books.",
    );
  } else if (input.by === "customer") {
    out.push(
      `You chose where invoices to ${input.customer ?? "this customer"} go, so this one follows that. Choose for this invoice to make an exception.`,
    );
  } else if (input.state === "waiting") {
    out.push(
      "Its income account hasn't been pointed at a line, so it counts nowhere yet. Choose a line for it here, or for its income account in Settings to sort every invoice on it at once.",
    );
  } else {
    out.push(
      "Each line of the invoice goes where its income account is pointed (Settings → Money → Revenue and business lines). Choose for this invoice to make an exception.",
    );
  }
  if (input.split) {
    out.push(
      "A split shares the invoice before tax by whole percents, to the cent; a cent left over goes to the biggest share.",
    );
  }
  if (input.shop) {
    out.push("It's left out because your shop already counted the sale, so it never counts twice.");
  }
  if (!input.counting) {
    out.push(
      "Invoices aren't added to your revenue yet: switch on “Add paid invoices from my books” in Settings to count them.",
    );
  } else if (!input.paid && input.state !== "left_out") {
    out.push("It counts once it's paid, before tax, in the month of its date.");
  }
  return out;
}

/** Which of the books' accounts feed one line's expenses, by the account choices. */
export function lineExpensesExplained(
  sorting: Pick<ExpenseSorting, "accounts">,
  lineId: string,
  lineName: string,
): string[] {
  const whole: string[] = [];
  const part: string[] = [];
  for (const choice of sorting.accounts) {
    if (choice.action.sort === "line" && choice.action.line === lineId) whole.push(choice.name);
    if (choice.action.sort === "split" && choice.action.split[lineId]) {
      part.push(`${choice.name} (${choice.action.split[lineId]}%)`);
    }
  }
  if (whole.length === 0 && part.length === 0) {
    return [
      `No account in your books is pointed at ${lineName} yet, so its own expenses are only what you or your rules sorted there one by one.`,
    ];
  }
  return [
    ...(whole.length ? [`${lineName} takes everything in ${someNames(whole, 5)}.`] : []),
    ...(part.length ? [`It takes a share of ${someNames(part, 5)}.`] : []),
    "Your own choice on a single expense, and your payee defaults and rules, come first.",
  ];
}

/** How a line's profit is put together. */
export function profitExplained(
  settings: ProfitSettings,
  lineName: (id: string) => string,
): string[] {
  const split = Object.entries(settings.shared_split);
  return [
    "Each line's profit is its revenue, less its cost of goods, its own expenses, its share of shared expenses and its share of your monthly costs.",
    settings.cost_of_goods === "shop_item_costs"
      ? "Cost of goods comes from the item costs in your shop, where an item has one."
      : "Cost of goods is among the expenses sorted into lines, like any other expense.",
    split.length
      ? `Shared expenses are split ${split.map(([id, pct]) => `${pct}% ${lineName(id)}`).join(", ")}.`
      : "Shared expenses aren't split between lines yet, so they're shown apart.",
    settings.monthly_costs.length
      ? `${settings.monthly_costs.length} monthly ${settings.monthly_costs.length === 1 ? "cost" : "costs"} your books don't hold ${settings.monthly_costs.length === 1 ? "is" : "are"} shared in by the day.`
      : "No monthly costs outside your books are added.",
  ];
}

/** Why one of the books' liabilities is, or isn't, counted as a debt. */
export function liabilityExplained(input: {
  typeWords: string;
  /** "debt" a person counted it, "not_debt" a person left it out, null the setting decides. */
  choice: "debt" | "not_debt" | null;
  /** Whether the workspace's setting counts this kind of account by itself. */
  byRule: boolean;
}): string {
  if (input.choice === "not_debt") {
    return `You said this isn't a debt. That sticks, even after the next sync.`;
  }
  if (input.choice === "debt") {
    return `You counted this as a debt yourself. QuickBooks lists it as ${input.typeWords}.`;
  }
  return input.byRule
    ? `QuickBooks lists this as ${input.typeWords}, and your setting counts that kind of account as a debt.`
    : `QuickBooks lists this as ${input.typeWords}, which your setting doesn't count as a debt by itself.`;
}

/** Why an expense is sorted the way it is. */
export function expenseSortExplained(
  sortedBy: "person" | "rule" | "vendor" | "account" | "ai" | null,
  action: SortAction | null,
  lineName: (id: string) => string,
): string {
  if (!action) {
    return "Nothing has sorted this yet: its account is set to “decide each one”, so it waits for you.";
  }
  const where = actionWords(action, lineName);
  switch (sortedBy) {
    case "person":
      return `You sorted this one yourself (${where}). Nothing changes it after that.`;
    case "rule":
      return `One of your rules sorted it: ${where}.`;
    case "vendor":
      return `Your default for this payee sorted it: ${where}.`;
    case "account":
      return `Its account in your books is set to ${where.toLowerCase()}, so every expense in it goes the same way.`;
    case "ai":
      return `Claude suggested this and a person said yes: ${where}.`;
    default:
      return `Its account has no choice yet, so it counts as shared across your lines.`;
  }
}

/** Which order the plan follows, and why. */
export function orderExplained(input: {
  from: "recommended" | "person";
  strategy: Strategy;
  recommendation: Recommendation | null;
  money: (cents: number) => string;
}): string[] {
  const label = STRATEGY_META[input.strategy].label;
  const tagline = STRATEGY_META[input.strategy].tagline.toLowerCase();
  if (input.from === "person") {
    return [
      `You chose ${label.toLowerCase()} (${tagline}), so the plan follows it until you change it.`,
      ...(input.recommendation && input.recommendation.strategy !== input.strategy
        ? [
            `The order that pays the least interest right now is ${STRATEGY_META[input.recommendation.strategy].label.toLowerCase()}.`,
          ]
        : []),
    ];
  }
  if (!input.recommendation) {
    return ["With nothing owing at a rate, there's no order to choose yet."];
  }
  return [
    `The plan follows the order that pays the least interest, worked out again each time: now ${label.toLowerCase()} (${tagline}).`,
    recommendationWords(input.recommendation, input.money),
    "Choose another order and the plan keeps to yours.",
  ];
}

/**
 * How the payoff plan is worked out: one schedule, month by month, that
 * every figure on the page comes from (`runPlan`). In the workspace's own
 * settings.
 */
export function payoffPlanExplained(input: {
  strategy: Strategy;
  from: "recommended" | "person";
  splitPct: number;
  monthlyToFund: number;
  /** The extra put toward the debts each month, on top of freed payments. */
  monthlyExtra?: number;
  /** Months set by hand in the plan. */
  handSet: number;
  money: (cents: number) => string;
}): string[] {
  const order = STRATEGY_META[input.strategy].label.toLowerCase();
  return [
    "Everything on this page comes from one plan worked out a month at a time: the debt-free month, the interest, this month, the milestones, each debt's card, the chart and the table. Nothing is estimated a second way.",
    "Each month every debt is charged a month's interest (its yearly rate ÷ 12, to the cent) and pays its own payment: a debt the plan pays down its minimum (a line of credit the larger of its minimum and its share of what's owed), a fixed-payment debt its payment, and a debt paid from sales its share.",
    `The extra goes to the debts the plan pays down in the ${order} order${input.from === "recommended" ? ", the one that pays the least interest" : ", the one you chose"}: all of it to the first still owing, anything left over on to the next.`,
    `The extra is ${(input.monthlyExtra ?? 0) > 0 ? `the ${input.money(input.monthlyExtra ?? 0)} you put in each month plus ` : ""}the payments freed as debts are paid off (a debt paid off before the plan counts only when you tick on Debts that its payment still goes to your debts). ${input.monthlyToFund > 0 ? `${input.money(input.monthlyToFund)} a month of it` : `${input.splitPct}% of it`} goes into the emergency fund first until the fund reaches its target; once no debt is left for the extra, all of it goes into the fund. A fixed-payment debt's payment joins the extra when it's done; money paid from sales stays in the business, unless you tick on Debts that it goes to your other debts once it's paid off.`,
    input.handSet > 0
      ? `${input.handSet} ${input.handSet === 1 ? "month is" : "months are"} set by hand. A month set by hand sends the total you set to these debts: their minimums first, the rest as extra. A total below the minimums still pays the minimums.`
      : "You can set any month's total by hand: the minimums are paid first and the rest goes as extra.",
    "Each of the four order cards is this same plan run in that order, so the card marked as your plan shows exactly the figures above.",
  ];
}

/** How the 3-year projection is put together, in the workspace's own rates. */
export function projectionExplained(
  settings: ProjectionSettings,
  lines: readonly { id: string; name: string }[],
): string[] {
  const rate = (pct: number) => `${pct >= 0 ? "grows" : "shrinks"} ${Math.abs(pct)}% a year`;
  return [
    "It starts from your books' last twelve complete months: their revenue, cost of goods and running costs.",
    lines.length
      ? "Revenue is shared among your lines as your shop (and your books, where you count them) split it over the same months."
      : "With no business lines yet, revenue is one figure.",
    ...lines.map((l) => `${l.name} ${rate(settings.line_growth[l.id] ?? settings.other_growth)}.`),
    `Cost of goods ${rate(settings.cogs_growth)}; running costs ${rate(settings.fixed_growth)}.`,
    "Each year grows from the one before, in whole cents. It's a sketch, not a forecast: nothing about the year ahead is known to it.",
  ];
}
