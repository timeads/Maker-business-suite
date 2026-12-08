import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { couponOptions, discountView, durationWords, offWords } from "./discounts";

function coupon(fields: Partial<Stripe.Coupon>): Stripe.Coupon {
  return {
    id: "c1",
    object: "coupon",
    amount_off: null,
    percent_off: null,
    currency: null,
    duration: "once",
    duration_in_months: null,
    name: null,
    valid: true,
    ...fields,
  } as Stripe.Coupon;
}

describe("discount words", () => {
  it("says percent or amount off", () => {
    expect(offWords(coupon({ percent_off: 20 }))).toBe("20% off");
    expect(offWords(coupon({ percent_off: 12.5 }))).toBe("12.5% off");
    expect(offWords(coupon({ amount_off: 1000, currency: "usd" }))).toBe("$10.00 off");
  });

  it("says how long", () => {
    expect(durationWords(coupon({ duration: "forever" }))).toBe("Forever");
    expect(durationWords(coupon({ duration: "once" }))).toMatch(/^Once/);
    expect(durationWords(coupon({ duration: "repeating", duration_in_months: 3 }))).toBe(
      "For 3 months",
    );
    expect(durationWords(coupon({ duration: "repeating", duration_in_months: 1 }))).toBe(
      "For 1 month",
    );
  });

  it("reads the coupon from the discount's source, and its end", () => {
    const view = discountView({
      id: "di_1",
      end: 1_800_000_000,
      source: {
        type: "coupon",
        coupon: coupon({ id: "FOUNDER", name: "Founding maker", percent_off: 25 }),
      },
    } as Stripe.Discount);
    expect(view).toEqual({
      id: "di_1",
      couponId: "FOUNDER",
      name: "Founding maker",
      off: "25% off",
      duration: expect.stringMatching(/^Once/),
      endsAt: new Date(1_800_000_000_000).toISOString(),
    });
    expect(
      discountView({
        id: "di_2",
        end: null,
        source: { type: "coupon", coupon: "PLAIN" },
      } as Stripe.Discount),
    ).toMatchObject({ couponId: "PLAIN", name: "PLAIN", endsAt: null });
  });

  it("offers only coupons that can still be used", () => {
    const options = couponOptions([
      coupon({ id: "A", name: "Alpha", percent_off: 10 }),
      coupon({ id: "B", valid: false, percent_off: 50 }),
    ]);
    expect(options).toEqual([{ id: "A", label: "Alpha · 10% off · once (the next invoice)" }]);
  });
});
