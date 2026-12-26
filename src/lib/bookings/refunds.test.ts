import { describe, expect, it } from "vitest";
import {
  refundBooking,
  refundKey,
  refundMessage,
  refundOffer,
  refundProblem,
  refundedWords,
  type RefundDeps,
  type RefundFacts,
  type RefundRow,
} from "./refunds";

const TENANT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";

const facts = (over: Partial<RefundFacts> = {}): RefundFacts => ({
  paid_online: true,
  amount_cents: 2500,
  currency: "USD",
  refunded_cents: null,
  starts_at: "2027-05-01T17:00:00Z",
  ...over,
});

describe("refundOffer", () => {
  it("offers the real amount, ticked, for a booking paid online through Stripe", () => {
    expect(refundOffer(facts())).toEqual({ cents: 2500, amount: "$25.00", ticked: true, why: "" });
    expect(refundOffer(facts({ amount_cents: 15050, currency: "GBP" }))?.amount).toBe("£150.50");
  });

  it("offers nothing without a Stripe payment, without an amount, or once refunded", () => {
    // Eventbrite, the shop, the door or a place added by hand: no payment intent.
    expect(refundOffer(facts({ paid_online: false }))).toBeNull();
    expect(refundOffer(facts({ amount_cents: 0 }))).toBeNull();
    expect(refundOffer(facts({ refunded_cents: 2500 }))).toBeNull();
  });

  it("stays ticked without a cancellation window, however close the start is", () => {
    const now = new Date("2027-05-01T16:59:00Z");
    expect(refundOffer(facts(), null, now)?.ticked).toBe(true);
  });

  it("starts unticked inside a cancellation window, and says why in one line", () => {
    const window = { hours: 48 };
    const inside = refundOffer(facts(), window, new Date("2027-04-30T17:00:01Z"));
    expect(inside?.ticked).toBe(false);
    expect(inside?.why).toBe(
      "It's less than 48 hours before the start, inside your cancellation window, so this starts unticked.",
    );
    const outside = refundOffer(facts(), window, new Date("2027-04-29T17:00:00Z"));
    expect(outside).toMatchObject({ ticked: true, why: "" });
    expect(refundOffer(facts(), { hours: 1 }, new Date("2027-05-01T16:30:00Z"))?.why).toContain(
      "less than 1 hour",
    );
  });
});

describe("refundedWords and refundKey", () => {
  it("says the refunded amount only when there is one", () => {
    expect(refundedWords(2500, "USD")).toBe("Refunded $25.00");
    expect(refundedWords(null, "USD")).toBeNull();
    expect(refundedWords(0, "USD")).toBeNull();
  });

  it("keys a refund by the booking and the count of refusals", () => {
    expect(refundKey(BOOKING, 0)).toBe(`booking-refund-${BOOKING}-0`);
    expect(refundKey(BOOKING, 0)).toBe(refundKey(BOOKING, 0));
    expect(refundKey(BOOKING, 1)).not.toBe(refundKey(BOOKING, 0));
  });
});

describe("refundProblem", () => {
  it("puts Stripe's refusals in everyday words", () => {
    expect(
      refundProblem({ type: "StripeInvalidRequestError", code: "charge_already_refunded" }),
    ).toEqual({ unsure: false, reason: "it was already refunded in Stripe" });
    expect(
      refundProblem({
        type: "StripeInvalidRequestError",
        code: "payment_intent_unexpected_state",
        message: "This PaymentIntent does not have a successful charge to refund.",
      }).reason,
    ).toBe("the payment hasn't been taken from their card yet");
    expect(refundProblem({ type: "StripePermissionError" }).reason).toContain(
      "isn't letting us make refunds",
    );
    expect(refundProblem({ code: "balance_insufficient" }).reason).toContain("Stripe balance");
    expect(refundProblem(new Error("??")).reason).toBe("Stripe didn't accept it");
  });

  it("is unsure, not a refusal, when Stripe's answer never came or the first press is still going", () => {
    expect(refundProblem({ type: "StripeConnectionError" }).unsure).toBe(true);
    expect(refundProblem({ type: "StripeIdempotencyError" }).unsure).toBe(true);
    expect(refundProblem({ type: "StripeAPIError", statusCode: 500 }).unsure).toBe(true);
  });
});

/**
 * A stand-in for Stripe that keeps its promises about idempotency keys: the
 * same key gets the same answer (refund or refusal), and a payment is never
 * refunded past what was paid.
 */
function fakeStripe() {
  const byKey = new Map<string, { ok: true; id: string } | { ok: false; err: unknown }>();
  const refunded = new Map<string, number>();
  const calls: { account: string; key: string; cents: number }[] = [];
  let refuseNext: unknown = null;
  let n = 0;
  return {
    calls,
    refunded,
    refuseNextWith(err: unknown) {
      refuseNext = err;
    },
    async create(input: {
      account: string;
      paymentIntent: string;
      cents: number;
      idempotencyKey: string;
    }) {
      calls.push({ account: input.account, key: input.idempotencyKey, cents: input.cents });
      const seen = byKey.get(input.idempotencyKey);
      if (seen) {
        if (!seen.ok) throw seen.err;
        return { id: seen.id, status: "succeeded", amount: input.cents };
      }
      if (refuseNext) {
        const err = refuseNext;
        refuseNext = null;
        byKey.set(input.idempotencyKey, { ok: false, err });
        throw err;
      }
      if ((refunded.get(input.paymentIntent) ?? 0) + input.cents > 2500) {
        const err = { type: "StripeInvalidRequestError", code: "charge_already_refunded" };
        byKey.set(input.idempotencyKey, { ok: false, err });
        throw err;
      }
      n += 1;
      const id = `re_${n}`;
      refunded.set(input.paymentIntent, (refunded.get(input.paymentIntent) ?? 0) + input.cents);
      byKey.set(input.idempotencyKey, { ok: true, id });
      return { id, status: "succeeded", amount: input.cents };
    },
  };
}

function setup(row: Partial<RefundRow> = {}, account: string | null = "acct_good") {
  const stripe = fakeStripe();
  const stored: RefundRow = {
    status: "cancelled",
    stripe_payment_intent_id: "pi_1",
    amount_cents: 2500,
    currency: "USD",
    refunded_cents: null,
    refund_tries: 0,
    ...row,
  };
  const db = { stored, recorded: [] as string[], problems: [] as string[] };
  const deps: RefundDeps = {
    load: async (tenantId, bookingId) =>
      tenantId === TENANT && bookingId === BOOKING ? { ...stored } : null,
    account: async () => account,
    createRefund: (input) => stripe.create(input),
    async record(_t, _b, refundId, cents) {
      if (stored.refunded_cents !== null) return false;
      stored.refunded_cents = cents;
      db.recorded.push(refundId);
      return true;
    },
    async noteProblem(_t, _b, words) {
      if (stored.refunded_cents !== null) return;
      stored.refund_tries += 1;
      db.problems.push(words);
    },
  };
  return { stripe, db, deps };
}

describe("refundBooking", () => {
  it("refunds the whole payment on the connected account and writes it down", async () => {
    const { stripe, db, deps } = setup();
    const outcome = await refundBooking(TENANT, BOOKING, deps);
    expect(outcome).toEqual({ result: "refunded", cents: 2500, amount: "$25.00" });
    expect(stripe.calls).toEqual([
      { account: "acct_good", key: `booking-refund-${BOOKING}-0`, cents: 2500 },
    ]);
    expect(db.recorded).toEqual(["re_1"]);
    expect(db.stored.refunded_cents).toBe(2500);
    expect(refundMessage(outcome)).toEqual({
      ok: true,
      words: "$25.00 has been refunded to their card.",
    });
  });

  it("never refunds twice for a double press", async () => {
    const { stripe, db, deps } = setup();
    // Both presses read the booking before either is written down.
    const [a, b] = await Promise.all([
      refundBooking(TENANT, BOOKING, deps),
      refundBooking(TENANT, BOOKING, deps),
    ]);
    expect([a.result, b.result]).toEqual(["refunded", "refunded"]);
    expect(new Set(stripe.calls.map((c) => c.key)).size).toBe(1);
    expect(stripe.refunded.get("pi_1")).toBe(2500);
    expect(db.recorded).toEqual(["re_1"]);
    // A third press, after it's written down, doesn't ask Stripe at all.
    expect((await refundBooking(TENANT, BOOKING, deps)).result).toBe("already");
    expect(stripe.calls).toHaveLength(2);
  });

  it("when Stripe says no, writes the reason down, records nothing refunded, and lets a later press ask afresh", async () => {
    const { stripe, db, deps } = setup();
    stripe.refuseNextWith({ type: "StripePermissionError", message: "nope" });
    const refused = await refundBooking(TENANT, BOOKING, deps);
    expect(refused.result).toBe("refused");
    expect(db.stored.refunded_cents).toBeNull();
    expect(db.problems).toEqual([
      "your Stripe account isn't letting us make refunds (try reconnecting it)",
    ]);
    expect(refundMessage(refused)).toEqual({
      ok: false,
      words:
        "The refund of $25.00 didn't go through: your Stripe account isn't letting us make refunds (try reconnecting it). Refund them from your Stripe account, or press “Refund $25.00” on this booking to try again.",
    });

    // Fixed in Stripe: "Refund $25.00" asks with a new key, so it isn't handed the old "no".
    const retried = await refundBooking(TENANT, BOOKING, deps);
    expect(retried.result).toBe("refunded");
    expect(stripe.calls.map((c) => c.key)).toEqual([
      `booking-refund-${BOOKING}-0`,
      `booking-refund-${BOOKING}-1`,
    ]);
  });

  it("refuses plainly when it was already refunded in Stripe", async () => {
    const { stripe, db, deps } = setup();
    stripe.refunded.set("pi_1", 2500);
    const outcome = await refundBooking(TENANT, BOOKING, deps);
    expect(outcome).toMatchObject({
      result: "refused",
      reason: "it was already refunded in Stripe",
    });
    expect(db.stored.refunded_cents).toBeNull();
  });

  it("is unsure, and counts nothing, when Stripe's answer is lost; the next press gets the same refund", async () => {
    const { stripe, db, deps } = setup();
    const create = deps.createRefund;
    deps.createRefund = async (input) => {
      await create(input); // Stripe made it…
      throw { type: "StripeConnectionError" }; // …but we never heard back.
    };
    const lost = await refundBooking(TENANT, BOOKING, deps);
    expect(lost.result).toBe("unsure");
    expect(db.problems).toEqual([]);
    expect(db.stored.refund_tries).toBe(0);

    deps.createRefund = create;
    expect((await refundBooking(TENANT, BOOKING, deps)).result).toBe("refunded");
    expect(stripe.refunded.get("pi_1")).toBe(2500);
    expect(db.recorded).toEqual(["re_1"]);
  });

  it("refuses without asking Stripe when the workspace's Stripe isn't connected", async () => {
    const { stripe, db, deps } = setup({}, null);
    expect((await refundBooking(TENANT, BOOKING, deps)).result).toBe("refused");
    expect(stripe.calls).toEqual([]);
    expect(db.problems).toHaveLength(1);
  });

  it("does nothing for a booking with no card payment, or one not cancelled", async () => {
    for (const row of [
      { stripe_payment_intent_id: null },
      { amount_cents: 0 },
      { status: "confirmed" },
    ]) {
      const { stripe, deps } = setup(row);
      expect((await refundBooking(TENANT, BOOKING, deps)).result).toBe("not_refundable");
      expect(stripe.calls).toEqual([]);
    }
    const { deps } = setup();
    expect((await refundBooking(TENANT, "33333333-3333-4333-8333-333333333333", deps)).result).toBe(
      "not_refundable",
    );
  });
});
