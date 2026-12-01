/**
 * A month's amount set by hand for the debts the plan pays down, in plain
 * words. Pure, so the form (in the browser) and its tests share it.
 *
 * What is stored has always been the TOTAL for those debts that month,
 * their minimums included (`money_debt_plan_months.pool_cents`; the engine
 * reads it as `PlanOverride.pool`): the extra is that total less the
 * month's minimums. A person may type either the extra on top of the
 * minimums or the total; both are turned into that total here, and the form
 * always shows "Minimums $X + extra $Y = $T toward these debts" as they
 * type, so nobody has to guess which one the box means.
 */

export type HandSetMode = "extra" | "total";

/** Typed money as whole cents: null for blank, "bad" when it isn't an amount. */
export function typedCents(raw: string): number | null | "bad" {
  const text = raw.replace(/[,$\s]/g, "");
  if (text === "") return null;
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(text);
  if (!match || (match[1] === "" && !match[2])) return "bad";
  return Number(match[1] || "0") * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** Whole cents back to what the server takes ("1234.50"). */
export const centsText = (cents: number) =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

export type HandSet = {
  /** The minimums that month, as the plan has them now. */
  minimums: number;
  /** What goes on top of them; null with nothing typed. */
  extra: number | null;
  /** The total for these debts: what is stored. Null with nothing typed. */
  total: number | null;
  /** A total typed below the minimums: they're still paid, and nothing extra goes. */
  below: boolean;
  /** The one line the form shows. */
  words: string;
};

export function handSet(input: {
  mode: HandSetMode;
  typed: string;
  /** The month's minimums in the plan as it stands, whole cents. */
  minimums: number;
  money: (cents: number) => string;
  /** "in Mar 2027". */
  when: string;
}): HandSet | { error: string } {
  const typed = typedCents(input.typed);
  const minimums = Math.max(0, input.minimums);
  if (typed === "bad") return { error: "Give the amount like 250 or 250.00." };
  if (typed === null) {
    return {
      minimums,
      extra: null,
      total: null,
      below: false,
      words: `Blank: the plan works it out. Minimums ${input.money(minimums)} ${input.when}, plus the freed payments as extra.`,
    };
  }
  const total = input.mode === "extra" ? minimums + typed : typed;
  const extra = Math.max(0, total - minimums);
  const below = total < minimums;
  return {
    minimums,
    extra,
    total,
    below,
    words: below
      ? `That's less than the minimums of ${input.money(minimums)} ${input.when}. The minimums are still paid, so nothing extra goes to these debts.`
      : `Minimums ${input.money(minimums)} + extra ${input.money(extra)} = ${input.money(total)} toward these debts ${input.when}.`,
  };
}
