import { z } from "zod";
import { DASHBOARD_MODULE } from "./schema";

/**
 * "Time and money against revenue" (Money → Revenue): a rough, back-pocket
 * check of whether each business line takes about as much as it brings in.
 * A person types in a snapshot once (hours worked and money spent on each
 * line over one stretch they kept track of, a month or so); the page sets
 * each line's share of those against its share of revenue for the range
 * shown. Nothing is worked out from the books and nothing is stored but the
 * snapshot (`dashboard` / `balance`). Pure: no network, no database.
 */
export const BALANCE_MODULE = DASHBOARD_MODULE;
export const BALANCE_KEY = "balance";

const lineId = z.string().regex(/^[a-z0-9-]{1,40}$/);

export const balanceSettingsSchema = z.object({
  version: z.literal(1).default(1),
  /** What stretch the snapshot covers, in the person's words ("May 2026"). */
  tracked: z.string().trim().max(60).default(""),
  /** How many days it covers, so hours and spending compare with a month of revenue. */
  days: z.number().int().min(1).max(366).default(30),
  /** Hours worked on each line over that stretch. */
  hours: z.record(lineId, z.number().min(0).max(10_000)).default({}),
  /** Money spent on each line over that stretch, whole cents. */
  spend_cents: z.record(lineId, z.number().int().min(0).max(1_000_000_000)).default({}),
  note: z.string().trim().max(500).default(""),
});
export type BalanceSettings = z.infer<typeof balanceSettingsSchema>;

export const DEFAULT_BALANCE: BalanceSettings = balanceSettingsSchema.parse({});

export function parseBalanceSettings(body: unknown): BalanceSettings {
  const parsed = balanceSettingsSchema.safeParse(body ?? {});
  return parsed.success ? parsed.data : DEFAULT_BALANCE;
}

/** How far a line's load may sit from its revenue share and still read as "about even". */
export const EVEN_POINTS = 0.1;
export const EVEN_RATIO = 1.5;

export type Verdict = "heavy" | "light" | "even";

export const VERDICT_WORDS: Record<Verdict, string> = {
  heavy: "Takes more than it brings in",
  light: "Brings in more than it takes",
  even: "About in balance",
};

export type BalanceRow = {
  id: string;
  name: string;
  revenueCents: number;
  revenueShare: number;
  timeShare: number | null;
  spendShare: number | null;
  /** Revenue in an average 30-day month of the range, per hour of a 30-day month. */
  revenuePerHourCents: number | null;
  /** Revenue for every dollar spent, on the same 30-day footing. */
  revenuePerDollar: number | null;
  verdict: Verdict;
  /** One plain sentence, only for a line that's out of balance. */
  sentence: string | null;
};

export type BalanceCheck = {
  rows: BalanceRow[];
  hasHours: boolean;
  hasSpend: boolean;
  totalHours: number;
  totalSpendCents: number;
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const pct = (share: number) => `${Math.round(share * 1000) / 10}%`;

/** Out of balance when the load is both 10 points and half again away from revenue. */
export function verdictFor(revenueShare: number, load: number | null): Verdict {
  if (load === null) return "even";
  if (load - revenueShare >= EVEN_POINTS && load >= revenueShare * EVEN_RATIO) return "heavy";
  if (revenueShare - load >= EVEN_POINTS && revenueShare >= load * EVEN_RATIO) return "light";
  return "even";
}

/**
 * Each line's revenue share for the range against its share of the
 * snapshot's hours and spending. `rangeDays` is how long the range is, so
 * the per-hour and per-dollar figures put revenue and the snapshot on the
 * same 30-day footing.
 */
export function balanceCheck(
  lines: { id: string; name: string; revenueCents: number }[],
  settings: BalanceSettings,
  rangeDays: number,
): BalanceCheck {
  const ids = new Set(lines.map((l) => l.id));
  const hoursOf = (id: string) => settings.hours[id] ?? 0;
  const spendOf = (id: string) => settings.spend_cents[id] ?? 0;
  const totalHours = sum([...ids].map(hoursOf));
  const totalSpendCents = sum([...ids].map(spendOf));
  const totalRevenue = sum(lines.map((l) => Math.max(0, l.revenueCents)));
  const hasHours = totalHours > 0;
  const hasSpend = totalSpendCents > 0;
  const revenuePerMonth = (cents: number) => (rangeDays > 0 ? (cents * 30) / rangeDays : 0);
  const perMonth = (value: number) => (value * 30) / settings.days;

  const rows = lines.map((line): BalanceRow => {
    const revenueShare = totalRevenue > 0 ? Math.max(0, line.revenueCents) / totalRevenue : 0;
    const timeShare = hasHours ? hoursOf(line.id) / totalHours : null;
    const spendShare = hasSpend ? spendOf(line.id) / totalSpendCents : null;
    const loads = [timeShare, spendShare].filter((v): v is number => v !== null);
    const load = loads.length > 0 ? Math.max(...loads) : null;
    const verdict = totalRevenue > 0 ? verdictFor(revenueShare, load) : "even";
    const monthRevenue = revenuePerMonth(Math.max(0, line.revenueCents));
    const monthHours = perMonth(hoursOf(line.id));
    const monthSpend = perMonth(spendOf(line.id));

    let sentence: string | null = null;
    if (verdict !== "even") {
      const takes = [
        timeShare !== null ? `${pct(timeShare)} of your time` : null,
        spendShare !== null ? `${pct(spendShare)} of your spending` : null,
      ]
        .filter(Boolean)
        .join(" and ");
      sentence =
        verdict === "heavy"
          ? `${line.name} takes ${takes} but brings in ${pct(revenueShare)} of revenue.`
          : `${line.name} brings in ${pct(revenueShare)} of revenue on ${takes}.`;
    }

    return {
      id: line.id,
      name: line.name,
      revenueCents: line.revenueCents,
      revenueShare,
      timeShare,
      spendShare,
      revenuePerHourCents: monthHours > 0 ? Math.round(monthRevenue / monthHours) : null,
      revenuePerDollar: monthSpend > 0 ? monthRevenue / monthSpend : null,
      verdict,
      sentence,
    };
  });

  return { rows, hasHours, hasSpend, totalHours, totalSpendCents };
}
