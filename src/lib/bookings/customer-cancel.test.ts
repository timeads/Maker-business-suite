import { describe, expect, it } from "vitest";
import { customerCancel, type CustomerCancelDeps } from "./customer-cancel";
import type { CustomerRefunds } from "./customer-refunds";
import type { BookingDetails } from "./emails";
import { refundBooking, type RefundDeps, type RefundOutcome } from "./refunds";

const TENANT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz";
const NOW = new Date("2027-04-28T12:00:00.000Z");
const STARTS = "2027-05-01T17:00:00.000Z";

type Stripe = "ok" | "refuse" | "lost";

/**
 * A booking, the database and Stripe, for the customer's cancel. Stripe is
 * a fake that remembers each idempotency key, as the real one does.
 */
function world(
  over: {
    status?: BookingDetails["status"];
    intent?: string | null;
    amount?: number;
    eventbrite?: boolean;
    startsAt?: string;
    settings?: CustomerRefunds;
    stripe?: Stripe;
  } = {},
) {
  const booking = {
    status: over.status ?? ("confirmed" as BookingDetails["status"]),
    intent: over.intent === undefined ? "pi_123" : over.intent,
    amount: over.amount ?? 2500,
    eventbrite: over.eventbrite ?? false,
    starts_at: over.startsAt ?? STARTS,
    refunded_cents: null as number | null,
    refund_tries: 0,
    refund_problem: null as string | null,
  };
  const w = {
    booking,
    settings: over.settings ?? { version: 1 as const, on: true, hours: 24 },
    stripe: over.stripe ?? ("ok" as Stripe),
    keys: new Map<string, string>(),
    asked: [] as { key: string; cents: number; intent: string; account: string }[],
    customerEmails: [] as (number | null)[],
    ownerNotices: [] as RefundOutcome[],
    waitlistTold: 0,
  };

  const details = (): BookingDetails => ({
    booking_id: BOOKING,
    tenant_id: TENANT,
    status: booking.status,
    seats: 1,
    amount_cents: booking.amount,
    currency: "USD",
    customer_name: "Sam Potter",
    customer_email: "sam@example.com",
    oversold: false,
    session_id: "s-1",
    starts_at: booking.starts_at,
    ends_at: booking.starts_at,
    session_cancelled: false,
    service_id: "v-1",
    service_name: "Intro to clay",
    service_kind: "workshop",
    workspace_name: "Tiernan",
    workspace_slug: "tiernan",
    timezone: "UTC",
  });

  const refundDeps: RefundDeps = {
    load: async () => ({
      status: booking.status,
      stripe_payment_intent_id: booking.intent,
      amount_cents: booking.amount,
      currency: "USD",
      refunded_cents: booking.refunded_cents,
      refund_tries: booking.refund_tries,
    }),
    account: async () => "acct_tiernan",
    createRefund: async ({ account, paymentIntent, cents, idempotencyKey }) => {
      w.asked.push({ key: idempotencyKey, cents, intent: paymentIntent, account });
      const known = w.keys.get(idempotencyKey);
      if (known) return { id: known, status: "succeeded", amount: cents };
      if (w.stripe === "refuse") {
        throw { type: "StripeInvalidRequestError", code: "charge_disputed" };
      }
      if (w.stripe === "lost") throw { type: "StripeConnectionError" };
      const id = `re_${w.keys.size + 1}`;
      w.keys.set(idempotencyKey, id);
      return { id, status: "succeeded", amount: cents };
    },
    record: async (_t, _b, _id, cents) => {
      if (booking.refunded_cents !== null) return false;
      booking.refunded_cents = cents;
      booking.refund_problem = null;
      return true;
    },
    noteProblem: async (_t, _b, words) => {
      booking.refund_tries += 1;
      booking.refund_problem = words;
    },
  };

  const deps: CustomerCancelDeps = {
    details: async (token) => (token === TOKEN ? details() : null),
    payment: async () => ({
      paid_online: booking.intent !== null,
      amount_cents: booking.amount,
      currency: "USD",
      refunded_cents: booking.refunded_cents,
    }),
    settings: async () => w.settings,
    cancel: async (token) => {
      if (token !== TOKEN) return { ok: false, why: "missing" };
      if (Date.parse(booking.starts_at) <= NOW.getTime()) return { ok: false, why: "too_late" };
      const waitlist =
        booking.status === "cancelled"
          ? []
          : [{ customer_name: "Wes", customer_email: "wes@example.com" }];
      booking.status = "cancelled";
      return { ok: true, waitlist };
    },
    tellWaitlist: async (entries) => {
      w.waitlistTold += entries.length;
    },
    refund: (tenantId, bookingId) => refundBooking(tenantId, bookingId, refundDeps),
    emailCustomer: async (_d, cents) => {
      w.customerEmails.push(cents);
    },
    tellOwners: async (_d, outcome) => {
      w.ownerNotices.push(outcome);
    },
    now: () => NOW,
  };
  return { w, deps, refundDeps };
}

describe("a customer cancels from their booking link", () => {
  it("cancels, then refunds in full, emails them the refund and tells the owner", async () => {
    const { w, deps } = world();
    expect(await customerCancel(TOKEN, deps)).toBe("refunded");
    expect(w.booking.status).toBe("cancelled");
    expect(w.booking.refunded_cents).toBe(2500);
    expect(w.asked).toEqual([
      {
        key: `booking-refund-${BOOKING}-0`,
        cents: 2500,
        intent: "pi_123",
        account: "acct_tiernan",
      },
    ]);
    expect(w.waitlistTold).toBe(1);
    expect(w.customerEmails).toEqual([2500]);
    expect(w.ownerNotices).toEqual([{ result: "refunded", cents: 2500, amount: "$25.00" }]);
  });

  it("keeps the cancel when Stripe says no, writes the problem down and tells the owner", async () => {
    const { w, deps } = world({ stripe: "refuse" });
    expect(await customerCancel(TOKEN, deps)).toBe("refund_failed");
    expect(w.booking.status).toBe("cancelled");
    expect(w.booking.refunded_cents).toBeNull();
    expect(w.booking.refund_problem).toBe("they've disputed the payment with their bank");
    expect(w.booking.refund_tries).toBe(1);
    expect(w.customerEmails).toEqual([null]);
    expect(w.ownerNotices.map((o) => o.result)).toEqual(["refused"]);
  });

  it("keeps the cancel when Stripe's answer is lost, counting nothing, so a later press can't refund twice", async () => {
    const { w, deps, refundDeps } = world({ stripe: "lost" });
    expect(await customerCancel(TOKEN, deps)).toBe("refund_failed");
    expect(w.booking.status).toBe("cancelled");
    expect(w.booking.refunded_cents).toBeNull();
    // Not counted: the owner's "Refund" button asks again with the same key.
    expect(w.booking.refund_tries).toBe(0);
    expect(w.ownerNotices.map((o) => o.result)).toEqual(["unsure"]);
    w.stripe = "ok";
    expect((await refundBooking(TENANT, BOOKING, refundDeps)).result).toBe("refunded");
    expect(w.asked.map((a) => a.key)).toEqual([
      `booking-refund-${BOOKING}-0`,
      `booking-refund-${BOOKING}-0`,
    ]);
  });

  it("keeps the cancel when the refund throws on our side", async () => {
    const { w, deps } = world();
    const broken = { ...deps, refund: async () => Promise.reject(new Error("db down")) };
    expect(await customerCancel(TOKEN, broken)).toBe("refund_failed");
    expect(w.booking.status).toBe("cancelled");
    expect(w.ownerNotices).toEqual([
      { result: "unsure", reason: "something went wrong on our side", amount: "$25.00" },
    ]);
  });

  it("still says it's refunded when an email fails", async () => {
    const { w, deps } = world();
    const noMail = {
      ...deps,
      emailCustomer: async () => Promise.reject(new Error("mail down")),
      tellOwners: async () => Promise.reject(new Error("mail down")),
    };
    expect(await customerCancel(TOKEN, noMail)).toBe("refunded");
    expect(w.booking.refunded_cents).toBe(2500);
  });

  it("never refunds twice on a double submit", async () => {
    const { w, deps } = world();
    expect(await customerCancel(TOKEN, deps)).toBe("refunded");
    // The second press finds the booking already canceled: nothing more.
    expect(await customerCancel(TOKEN, deps)).toBe("cancelled");
    expect(w.asked).toHaveLength(1);
    expect(w.customerEmails).toHaveLength(1);
    expect(w.ownerNotices).toHaveLength(1);
    expect(w.booking.refunded_cents).toBe(2500);
  });

  it("never refunds twice when two presses cross on the way", async () => {
    const { w, deps } = world();
    const both = await Promise.all([customerCancel(TOKEN, deps), customerCancel(TOKEN, deps)]);
    expect(both).toContain("refunded");
    // Both asked with the same key, so Stripe made one refund.
    expect(new Set(w.asked.map((a) => a.key)).size).toBe(1);
    expect(w.keys.size).toBe(1);
    expect(w.booking.refunded_cents).toBe(2500);
  });

  it("only cancels, as before, when the booking wasn't paid online", async () => {
    const { w, deps } = world({ intent: null });
    expect(await customerCancel(TOKEN, deps)).toBe("cancelled");
    expect(w.booking.status).toBe("cancelled");
    expect(w.asked).toEqual([]);
    expect(w.customerEmails).toEqual([]);
    expect(w.ownerNotices).toEqual([]);
  });

  it("only cancels an Eventbrite booking: Eventbrite took the money, not us", async () => {
    const { w, deps } = world({ intent: null, eventbrite: true, amount: 3000 });
    expect(await customerCancel(TOKEN, deps)).toBe("cancelled");
    expect(w.asked).toEqual([]);
  });

  it("only cancels inside the window, and with the setting off", async () => {
    const late = world({ startsAt: new Date(NOW.getTime() + 23 * 3_600_000).toISOString() });
    expect(await customerCancel(TOKEN, late.deps)).toBe("cancelled");
    expect(late.w.asked).toEqual([]);
    expect(late.w.booking.status).toBe("cancelled");

    const exactly = world({ startsAt: new Date(NOW.getTime() + 24 * 3_600_000).toISOString() });
    expect(await customerCancel(TOKEN, exactly.deps)).toBe("refunded");

    const off = world({ settings: { version: 1, on: false, hours: 24 } });
    expect(await customerCancel(TOKEN, off.deps)).toBe("cancelled");
    expect(off.w.asked).toEqual([]);
  });

  it("refunds nothing once the class has started (it can't be canceled here then)", async () => {
    const { w, deps } = world({ startsAt: new Date(NOW.getTime() - 60_000).toISOString() });
    expect(await customerCancel(TOKEN, deps)).toBe("too_late");
    expect(w.booking.status).toBe("confirmed");
    expect(w.asked).toEqual([]);
  });

  it("refunds nothing for a booking still waiting for payment", async () => {
    const { w, deps } = world({ status: "pending_payment" });
    expect(await customerCancel(TOKEN, deps)).toBe("cancelled");
    expect(w.asked).toEqual([]);
  });

  it("answers missing for a token we don't know", async () => {
    const { w, deps } = world();
    expect(await customerCancel("tok_somebody_elses_token_00", deps)).toBe("missing");
    expect(w.booking.status).toBe("confirmed");
  });
});
