import { z } from "zod";

/**
 * A supplier's minimum order by weight ("200 kg of yarn or a $30 fee"). Data,
 * like every setting (CLAUDE.md rule 4): which products count, what one of
 * them weighs and the minimum are the workspace's own, kept in `configs`
 * (module "stock", key "order_minimums"). Nothing here names a product.
 */

export const STOCK_ORDER_MINIMUMS_KEY = "order_minimums";

export const WEIGHT_UNITS = ["kg", "lb", "g", "oz"] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

/** Grams in one of each unit; exact to the milligram for pounds and ounces. */
const GRAMS: Record<WeightUnit, number> = { kg: 1000, lb: 453.59237, g: 1, oz: 28.349523125 };

export const WEIGHT_UNIT_WORDS: Record<WeightUnit, string> = {
  kg: "kg",
  lb: "lb",
  g: "g",
  oz: "oz",
};

export const orderMinimumSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{1,24}$/),
  supplier_id: z.string().uuid(),
  /** Product names from the shop, matched whole, any capitals. */
  products: z.array(z.string().trim().min(1).max(200)).min(1).max(50),
  unit_weight: z.number().positive().max(100000),
  unit_weight_unit: z.enum(WEIGHT_UNITS),
  minimum: z.number().positive().max(10000000),
  minimum_unit: z.enum(WEIGHT_UNITS),
  /** What happens below it, in the business's words ("a $30 processing fee"). */
  short_words: z.string().trim().max(200).default(""),
});
export type OrderMinimum = z.infer<typeof orderMinimumSchema>;

export const orderMinimumsSchema = z.object({
  version: z.literal(1),
  rules: z.array(orderMinimumSchema).max(100).default([]),
});
export type OrderMinimums = z.infer<typeof orderMinimumsSchema>;
export const DEFAULT_ORDER_MINIMUMS: OrderMinimums = { version: 1, rules: [] };

export function parseOrderMinimums(body: unknown): OrderMinimums {
  const parsed = orderMinimumsSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_ORDER_MINIMUMS;
}

const fold = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether an item of this product counts toward the rule. */
export function countsToward(rule: OrderMinimum, product: string): boolean {
  const wanted = fold(product);
  return rule.products.some((p) => fold(p) === wanted);
}

export type MinimumCheck = {
  rule: OrderMinimum;
  /** Units on the order that count. */
  units: number;
  /** Their weight in the rule's minimum unit, to two places. */
  weight: number;
  met: boolean;
  /** How much more is needed, in the minimum unit (0 when met). */
  short: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Converts a weight from one unit to another, to two places. */
export function convertWeight(amount: number, from: WeightUnit, to: WeightUnit): number {
  return round2((amount * GRAMS[from]) / GRAMS[to]);
}

/**
 * How an order stands against each of its supplier's minimums. Lines with a
 * quantity that isn't a whole number above zero count as nothing.
 */
export function checkMinimums(
  rules: readonly OrderMinimum[],
  supplierId: string,
  lines: readonly { product: string; qty: number }[],
): MinimumCheck[] {
  return rules
    .filter((rule) => rule.supplier_id === supplierId)
    .map((rule) => {
      const units = lines
        .filter((line) => countsToward(rule, line.product))
        .reduce(
          (sum, line) => sum + (Number.isInteger(line.qty) && line.qty > 0 ? line.qty : 0),
          0,
        );
      const grams = units * rule.unit_weight * GRAMS[rule.unit_weight_unit];
      const weight = round2(grams / GRAMS[rule.minimum_unit]);
      // Compared in grams so rounding the shown figure never flips the answer.
      const met = grams + 1e-6 >= rule.minimum * GRAMS[rule.minimum_unit];
      return { rule, units, weight, met, short: met ? 0 : round2(rule.minimum - weight) };
    });
}

/** One line of words for a check, e.g. "Reflect Wool Yarn: 136.08 kg of the 200 kg minimum". */
export function minimumWords(check: MinimumCheck): string {
  const { rule } = check;
  const name = rule.products.length === 1 ? rule.products[0] : `${rule.products.length} products`;
  const unit = WEIGHT_UNIT_WORDS[rule.minimum_unit];
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const each = `${check.units} at ${fmt(rule.unit_weight)} ${WEIGHT_UNIT_WORDS[rule.unit_weight_unit]} each`;
  const head = `${name}: ${fmt(check.weight)} ${unit} on this order (${each}).`;
  if (check.met) return `${head} That meets the ${fmt(rule.minimum)} ${unit} minimum.`;
  const after = rule.short_words ? `, or ${rule.short_words}` : "";
  return `${head} ${fmt(check.short)} ${unit} short of the ${fmt(rule.minimum)} ${unit} minimum${after}.`;
}
