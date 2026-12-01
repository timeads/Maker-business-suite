import { describe, expect, it } from "vitest";
import { centsText, handSet, typedCents } from "./hand-set";

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const at = { minimums: 76_500, money, when: "in Jan 2027" };

describe("a month's amount set by hand", () => {
  it("reads typed money as whole cents", () => {
    expect(typedCents("")).toBeNull();
    expect(typedCents(" 1,234.5 ")).toBe(123_450);
    expect(typedCents("$250")).toBe(25_000);
    expect(typedCents(".5")).toBe(50);
    expect(typedCents("12.345")).toBe("bad");
    expect(typedCents("ten")).toBe("bad");
    expect(typedCents("-5")).toBe("bad");
    expect(centsText(123_405)).toBe("1234.05");
  });

  it("adds an extra to the month's minimums: what is saved is the total", () => {
    expect(handSet({ ...at, mode: "extra", typed: "735" })).toEqual({
      minimums: 76_500,
      extra: 73_500,
      total: 150_000,
      below: false,
      words: "Minimums $765.00 + extra $735.00 = $1500.00 toward these debts in Jan 2027.",
    });
  });

  it("takes a total as it is, and works the extra out of it", () => {
    expect(handSet({ ...at, mode: "total", typed: "1500" })).toMatchObject({
      extra: 73_500,
      total: 150_000,
      words: "Minimums $765.00 + extra $735.00 = $1500.00 toward these debts in Jan 2027.",
    });
  });

  it("says plainly when a total is below the minimums", () => {
    const below = handSet({ ...at, mode: "total", typed: "500" });
    expect(below).toMatchObject({ extra: 0, total: 50_000, below: true });
    expect("words" in below && below.words).toBe(
      "That's less than the minimums of $765.00 in Jan 2027. The minimums are still paid, so nothing extra goes to these debts.",
    );
  });

  it("goes back to worked out when blank, and refuses what isn't an amount", () => {
    expect(handSet({ ...at, mode: "extra", typed: "" })).toMatchObject({ total: null });
    expect(handSet({ ...at, mode: "extra", typed: "lots" })).toEqual({
      error: "Give the amount like 250 or 250.00.",
    });
  });
});
