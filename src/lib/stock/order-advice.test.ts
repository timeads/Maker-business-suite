import { describe, expect, it } from "vitest";
import { budgetCheck, lineWords, type LineAdvice } from "./order-advice";

const advice = (over: Partial<LineAdvice> = {}): LineAdvice => ({
  verdict: "worth",
  returnBp: 14_000,
  missing: null,
  onTheWay: 0,
  onDrafts: [],
  ...over,
});
const card = { debtName: "Card", debtBp: 2499 };

describe("lineWords", () => {
  it("names the return, and the debt only when the item earns less", () => {
    expect(lineWords(advice(), 10, 10, card)).toMatchObject({
      badge: "Worth stocking",
      tone: "open",
      detail: "Earns about 140% a year on what it costs to keep.",
      warning: null,
    });
    expect(lineWords(advice({ verdict: "below", returnBp: 950 }), 5, 5, card).detail).toBe(
      "Earns about 9.5% a year on what it costs to keep, less than Card at 25%.",
    );
  });

  it("warns only when an item that earns less is ordered past the suggestion", () => {
    const below = advice({ verdict: "below", returnBp: 950 });
    expect(lineWords(below, 5, 5, card).warning).toBeNull();
    expect(lineWords(below, 8, 5, card).warning).toBe(
      "3 more than suggested: the extra would do more paying down your debt.",
    );
    expect(lineWords(below, 4, 0, card).warning).toBe(
      "Not needed yet: the money would do more paying down your debt.",
    );
    expect(lineWords(advice(), 50, 5, card).warning).toBeNull();
  });

  it("says what's on its way and on other drafts", () => {
    const words = lineWords(
      advice({ onTheWay: 78, onDrafts: [{ number: 12, qty: 134 }] }),
      20,
      20,
      card,
    );
    expect(words.coming).toBe(
      "78 already on their way on sent orders (the suggestion already counts them).",
    );
    expect(words.drafts).toBe("Also on draft order #12 (134): not counted until sent.");
  });

  it("says what's missing instead of a verdict", () => {
    expect(
      lineWords(advice({ verdict: "unknown", returnBp: null, missing: "No cost yet" }), 1, 0, card),
    ).toMatchObject({ badge: "No cost yet", tone: "closed", detail: null });
  });
});

describe("budgetCheck", () => {
  it("adds this order to the month so far", () => {
    const budget = {
      debtName: null,
      debtBp: null,
      monthlyBudgetCents: 100_000,
      sentThisMonthCents: 40_000,
    };
    expect(budgetCheck(50_000, budget)).toEqual({
      togetherCents: 90_000,
      leftCents: 10_000,
      over: false,
    });
    expect(budgetCheck(70_000, budget)).toEqual({
      togetherCents: 110_000,
      leftCents: -10_000,
      over: true,
    });
  });
});
