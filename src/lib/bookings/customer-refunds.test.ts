import { describe, expect, it } from "vitest";
import {
  DEFAULT_CUSTOMER_REFUNDS,
  afterCancelWords,
  beforeCancelWords,
  customerRefundChoice,
  customerRefundsSchema,
  customerRefundsWords,
  ownerRefundLine,
  parseCustomerRefunds,
  refundHoursFromBox,
  type PaymentFacts,
} from "./customer-refunds";

const STARTS = "2027-05-01T17:00:00.000Z";
const paid = (over: Partial<PaymentFacts> = {}): PaymentFacts => ({
  paid_online: true,
  amount_cents: 2500,
  currency: "USD",
  refunded_cents: null,
  ...over,
});
const on24 = { version: 1 as const, on: true, hours: 24 };
const hoursBefore = (h: number) => new Date(Date.parse(STARTS) - h * 3_600_000);

describe("the setting", () => {
  it("is on, 24 hours, by default and for anything unreadable", () => {
    expect(DEFAULT_CUSTOMER_REFUNDS).toEqual({ version: 1, on: true, hours: 24 });
    expect(parseCustomerRefunds(undefined)).toEqual(DEFAULT_CUSTOMER_REFUNDS);
    expect(parseCustomerRefunds({ version: 1 })).toEqual(DEFAULT_CUSTOMER_REFUNDS);
    expect(parseCustomerRefunds({ version: 1, hours: "lots" })).toEqual(DEFAULT_CUSTOMER_REFUNDS);
    expect(parseCustomerRefunds({ version: 1, on: false, hours: 48 })).toEqual({
      version: 1,
      on: false,
      hours: 48,
    });
  });

  it("takes whole hours from 0 to 30 days", () => {
    const ok = (hours: unknown) =>
      customerRefundsSchema.safeParse({ version: 1, on: true, hours }).success;
    expect(ok(0)).toBe(true);
    expect(ok(720)).toBe(true);
    expect(ok(721)).toBe(false);
    expect(ok(-1)).toBe(false);
    expect(ok(1.5)).toBe(false);
    expect(refundHoursFromBox(" 48 ")).toBe(48);
    expect(refundHoursFromBox("0")).toBe(0);
    expect(refundHoursFromBox("721")).toBeNull();
    expect(refundHoursFromBox("1.5")).toBeNull();
    expect(refundHoursFromBox("")).toBeNull();
  });

  it("says itself in a sentence", () => {
    expect(customerRefundsWords(on24)).toBe(
      "Customers who cancel from their booking link at least 24 hours before the start get their money back to their card automatically.",
    );
    expect(customerRefundsWords({ ...on24, hours: 1 })).toContain("at least 1 hour before");
    expect(customerRefundsWords({ ...on24, on: false })).toContain("aren't refunded automatically");
  });
});

describe("the refund window", () => {
  it("refunds in full at exactly N hours before the start, and earlier", () => {
    expect(customerRefundChoice(paid(), STARTS, on24, hoursBefore(24))).toEqual({
      kind: "auto",
      cents: 2500,
      amount: "$25.00",
    });
    expect(customerRefundChoice(paid(), STARTS, on24, hoursBefore(100)).kind).toBe("auto");
  });

  it("doesn't, a moment inside N hours, or once the start has passed", () => {
    const justInside = new Date(Date.parse(STARTS) - 24 * 3_600_000 + 1);
    expect(customerRefundChoice(paid(), STARTS, on24, justInside)).toEqual({
      kind: "too_late",
      hours: 24,
      amount: "$25.00",
    });
    expect(customerRefundChoice(paid(), STARTS, on24, hoursBefore(-1)).kind).toBe("too_late");
    // With 0 hours, any time before the start counts, but never after it.
    const zero = { ...on24, hours: 0 };
    expect(customerRefundChoice(paid(), STARTS, zero, hoursBefore(0.01)).kind).toBe("auto");
    expect(customerRefundChoice(paid(), STARTS, zero, hoursBefore(0)).kind).toBe("too_late");
  });

  it("does nothing with the setting off: today's behaviour", () => {
    expect(customerRefundChoice(paid(), STARTS, { ...on24, on: false }, hoursBefore(100))).toEqual({
      kind: "none",
    });
  });

  it("does nothing without a card payment on our page, an amount, or once refunded", () => {
    const now = hoursBefore(100);
    // Eventbrite, the shop, the door or a place added by hand: no payment intent.
    expect(customerRefundChoice(paid({ paid_online: false }), STARTS, on24, now).kind).toBe("none");
    expect(customerRefundChoice(paid({ amount_cents: 0 }), STARTS, on24, now).kind).toBe("none");
    expect(customerRefundChoice(paid({ refunded_cents: 2500 }), STARTS, on24, now).kind).toBe(
      "none",
    );
  });
});

describe("what the booking page says", () => {
  it("before cancelling, inside the policy and not", () => {
    expect(
      beforeCancelWords({ kind: "auto", cents: 2500, amount: "$25.00" }, "Tiernan", "workshop"),
    ).toBe("You'll get your $25.00 back to your card.");
    expect(
      beforeCancelWords({ kind: "too_late", hours: 24, amount: "$25.00" }, "Tiernan", "workshop"),
    ).toBe(
      "It's less than 24 hours before the class, so this isn't refunded automatically. Get in touch with Tiernan about a refund.",
    );
    expect(
      beforeCancelWords({ kind: "too_late", hours: 1, amount: "$25.00" }, "Tiernan", "appointment"),
    ).toBe(
      "It's less than 1 hour before the appointment, so this isn't refunded automatically. Get in touch with Tiernan about a refund.",
    );
    expect(beforeCancelWords({ kind: "none" }, "Tiernan", "workshop")).toBeNull();
  });

  it("after cancelling, from what is stored", () => {
    const refunded = { refunded_cents: 2500, currency: "USD" };
    const not = { refunded_cents: null, currency: "USD" };
    expect(afterCancelWords("refunded", refunded, "Tiernan")).toEqual({
      kind: "success",
      text: "Canceled. We've refunded $25.00 to your card; it can take 5–10 days to show.",
    });
    expect(afterCancelWords("refund_failed", not, "Tiernan")).toEqual({
      kind: "error",
      text: "Canceled. Your refund didn't go through automatically; Tiernan has been told and will sort it out.",
    });
    expect(afterCancelWords("cancelled", not, "Tiernan")).toEqual({
      kind: "success",
      text: "Your booking has been canceled.",
    });
  });

  it("never claims a refund the database doesn't have, whatever the address says", () => {
    const not = { refunded_cents: null, currency: "USD" };
    expect(afterCancelWords("refunded", not, "Tiernan")?.text).toBe(
      "Your booking has been canceled.",
    );
    expect(afterCancelWords("moved", not, "Tiernan")).toBeNull();
    expect(afterCancelWords("", not, "Tiernan")).toBeNull();
  });
});

describe("the owner's line", () => {
  it("says the refund went, or that it needs doing by hand", () => {
    expect(ownerRefundLine({ result: "refunded", cents: 2500, amount: "$25.00" })).toBe(
      "Refunded $25.00 automatically.",
    );
    expect(
      ownerRefundLine({ result: "refused", reason: "Stripe didn't accept it", amount: "$25.00" }),
    ).toBe(
      "Their refund of $25.00 didn't go through automatically (Stripe didn't accept it), so it needs doing by hand: press “Refund $25.00” on the booking, or refund them from your Stripe account.",
    );
    expect(
      ownerRefundLine({
        result: "unsure",
        reason: "we couldn't get an answer from Stripe",
        amount: "$25.00",
      }),
    ).toContain("needs checking by hand");
    expect(ownerRefundLine({ result: "not_refundable" })).toBeNull();
  });
});
