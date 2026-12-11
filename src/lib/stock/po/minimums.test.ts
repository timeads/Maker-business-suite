import { describe, expect, it } from "vitest";
import {
  checkMinimums,
  convertWeight,
  minimumWords,
  orderMinimumsSchema,
  parseOrderMinimums,
  type OrderMinimum,
} from "./minimums";

const SUPPLIER = "e84655d9-5a8c-4ed3-b8e4-8304abec5b0f";
const OTHER = "11111111-1111-4111-8111-111111111111";

const yarn: OrderMinimum = {
  id: "yarn",
  supplier_id: SUPPLIER,
  products: ["Wool Yarn"],
  unit_weight: 1,
  unit_weight_unit: "lb",
  minimum: 200,
  minimum_unit: "kg",
  short_words: "charge a $30 processing fee",
};

describe("minimum orders by weight", () => {
  it("adds up only the products that count, in the minimum's unit", () => {
    const [check] = checkMinimums([yarn], SUPPLIER, [
      { product: "Wool Yarn", qty: 216 },
      { product: "  wool   YARN ", qty: 72 },
      { product: "Scissors", qty: 500 },
    ]);
    // 288 lb = 130.63 kg.
    expect(check.units).toBe(288);
    expect(check.weight).toBe(130.63);
    expect(check.met).toBe(false);
    expect(check.short).toBe(69.37);
    expect(minimumWords(check)).toBe(
      "Wool Yarn: 130.63 kg on this order (288 at 1 lb each). 69.37 kg short of the 200 kg minimum, or charge a $30 processing fee.",
    );
  });

  it("meets the minimum exactly at the line, judged before rounding", () => {
    // 200 kg is 440.92 lb, so 441 one-pound cones meet it and 440 don't.
    const at = (qty: number) => checkMinimums([yarn], SUPPLIER, [{ product: "Wool Yarn", qty }])[0];
    expect(at(441).met).toBe(true);
    expect(at(441).short).toBe(0);
    expect(at(440).met).toBe(false);
    expect(minimumWords(at(441))).toContain("That meets the 200 kg minimum.");
  });

  it("only checks the order's own supplier, and ignores quantities that aren't whole", () => {
    expect(checkMinimums([yarn], OTHER, [{ product: "Wool Yarn", qty: 1000 }])).toEqual([]);
    const [check] = checkMinimums([yarn], SUPPLIER, [
      { product: "Wool Yarn", qty: Number.NaN },
      { product: "Wool Yarn", qty: -5 },
      { product: "Wool Yarn", qty: 2.5 },
    ]);
    expect(check.units).toBe(0);
    expect(check.weight).toBe(0);
  });

  it("converts between units", () => {
    expect(convertWeight(1, "kg", "lb")).toBe(2.2);
    expect(convertWeight(16, "oz", "lb")).toBe(1);
    expect(convertWeight(1500, "g", "kg")).toBe(1.5);
  });

  it("reads a saved setting and drops one that doesn't fit", () => {
    expect(parseOrderMinimums({ version: 1, rules: [yarn] }).rules).toHaveLength(1);
    expect(parseOrderMinimums({ version: 1, rules: [{ ...yarn, minimum: -1 }] }).rules).toEqual([]);
    expect(parseOrderMinimums(null).rules).toEqual([]);
    expect(
      orderMinimumsSchema.safeParse({ version: 1, rules: [{ ...yarn, products: [] }] }).success,
    ).toBe(false);
  });
});
