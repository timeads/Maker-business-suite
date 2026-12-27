import { beforeEach, describe, expect, it, vi } from "vitest";
import { customerCancel } from "@/lib/bookings/customer-cancel";
import type { BookingDetails } from "@/lib/bookings/emails";
import { refundBooking } from "@/lib/bookings/refunds";

const SITE = "https://suite.example";
const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2027-04-28T12:00:00.000Z");

type Stripe = "ok" | "refuse" | "lost";

// One booking in the database and a fake Stripe that remembers its keys.
let db: {
  status: BookingDetails["status"];
  intent: string | null;
  amount: number;
  starts_at: string;
  refunded_cents: number | null;
  refund_tries: number;
  refund_problem: string | null;
};
let stripe: Stripe;
let keys: Map<string, string>;
let asked: { key: string; cents: number; intent: string }[];
let seenTokens: string[];

const details = (): BookingDetails => ({
  booking_id: BOOKING,
  tenant_id: "t-1",
  status: db.status,
  seats: 1,
  amount_cents: db.amount,
  currency: "USD",
  customer_name: "Sam Potter",
  customer_email: "sam@example.com",
  oversold: false,
  session_id: "s-1",
  starts_at: db.starts_at,
  ends_at: db.starts_at,
  session_cancelled: false,
  service_id: "v-1",
  service_name: "Intro to clay",
  service_kind: "workshop",
  workspace_name: "Tiernan",
  workspace_slug: "tiernan",
  timezone: "UTC",
});

// The real customerCancel and refundBooking, over the fake database and Stripe.
const cancelByToken = vi.fn((token: string) => {
  seenTokens.push(token);
  return customerCancel(token, {
    details: async (t) => (t === TOKEN ? details() : null),
    payment: async () => ({
      paid_online: db.intent !== null,
      amount_cents: db.amount,
      currency: "USD",
      refunded_cents: db.refunded_cents,
    }),
    settings: async () => ({ version: 1, on: true, hours: 24 }),
    cancel: async (t) => {
      if (t !== TOKEN) return { ok: false, why: "missing" };
      db.status = "cancelled";
      return { ok: true, waitlist: [] };
    },
    tellWaitlist: async () => {},
    refund: (tenantId, bookingId) =>
      refundBooking(tenantId, bookingId, {
        load: async () => ({
          status: db.status,
          stripe_payment_intent_id: db.intent,
          amount_cents: db.amount,
          currency: "USD",
          refunded_cents: db.refunded_cents,
          refund_tries: db.refund_tries,
        }),
        account: async () => "acct_tiernan",
        createRefund: async ({ paymentIntent, cents, idempotencyKey }) => {
          asked.push({ key: idempotencyKey, cents, intent: paymentIntent });
          const known = keys.get(idempotencyKey);
          if (known) return { id: known, status: "succeeded", amount: cents };
          if (stripe === "refuse") throw { type: "StripeCardError", code: "charge_disputed" };
          if (stripe === "lost") throw { type: "StripeConnectionError" };
          keys.set(idempotencyKey, `re_${keys.size + 1}`);
          return { id: keys.get(idempotencyKey)!, status: "succeeded", amount: cents };
        },
        record: async (_t, _b, _id, cents) => {
          if (db.refunded_cents !== null) return false;
          db.refunded_cents = cents;
          return true;
        },
        noteProblem: async (_t, _b, words) => {
          db.refund_tries += 1;
          db.refund_problem = words;
        },
      }),
    emailCustomer: async () => {},
    tellOwners: async () => {},
    now: () => new Date(NOW),
  });
});

vi.mock("@/lib/site-url", () => ({ getSiteUrl: async () => SITE }));
vi.mock("@/lib/bookings/server", () => ({
  bookingsConfigured: () => true,
  cancelByToken: (token: string) => cancelByToken(token),
  moveByToken: async () => "moved",
}));

const { POST } = await import("./route");

const post = async (fields: Record<string, string>) => {
  const body = new FormData();
  for (const [key, value] of Object.entries({ token: TOKEN, intent: "cancel", ...fields })) {
    body.set(key, value);
  }
  const res = await POST(new Request(`${SITE}/api/book/manage`, { method: "POST", body }));
  return { status: res.status, location: res.headers.get("location") };
};
const back = (note: string) => ({ status: 303, location: `${SITE}/booking/${TOKEN}?note=${note}` });

beforeEach(() => {
  db = {
    status: "confirmed",
    intent: "pi_123",
    amount: 2500,
    starts_at: "2027-05-01T17:00:00.000Z",
    refunded_cents: null,
    refund_tries: 0,
    refund_problem: null,
  };
  stripe = "ok";
  keys = new Map();
  asked = [];
  seenTokens = [];
  cancelByToken.mockClear();
});

describe("POST /api/book/manage, cancel", () => {
  it("cancels and refunds in full through Stripe", async () => {
    expect(await post({})).toEqual(back("refunded"));
    expect(db.status).toBe("cancelled");
    expect(db.refunded_cents).toBe(2500);
    expect(asked).toEqual([{ key: `booking-refund-${BOOKING}-0`, cents: 2500, intent: "pi_123" }]);
  });

  it("cancels and says so when Stripe refuses", async () => {
    stripe = "refuse";
    expect(await post({})).toEqual(back("refund_failed"));
    expect(db.status).toBe("cancelled");
    expect(db.refunded_cents).toBeNull();
    expect(db.refund_problem).toBe("they've disputed the payment with their bank");
  });

  it("cancels and says so when Stripe's answer is lost, counting no try", async () => {
    stripe = "lost";
    expect(await post({})).toEqual(back("refund_failed"));
    expect(db.status).toBe("cancelled");
    expect(db.refund_tries).toBe(0);
  });

  it("refunds once on a double submit", async () => {
    expect(await post({})).toEqual(back("refunded"));
    expect(await post({})).toEqual(back("cancelled"));
    expect(asked).toHaveLength(1);
    await Promise.all([post({}), post({})]);
    expect(asked).toHaveLength(1);
    expect(db.refunded_cents).toBe(2500);
  });

  it("only cancels a booking not paid online, or an Eventbrite one", async () => {
    db.intent = null;
    expect(await post({})).toEqual(back("cancelled"));
    expect(db.status).toBe("cancelled");
    expect(asked).toEqual([]);
  });

  it("takes nothing from the form but the token: no amount, no other booking", async () => {
    expect(
      await post({
        amount: "999999",
        amount_cents: "999999",
        booking: "33333333-3333-4333-8333-333333333333",
        booking_id: "33333333-3333-4333-8333-333333333333",
        tenant: "someone-else",
        refund: "on",
      }),
    ).toEqual(back("refunded"));
    expect(seenTokens).toEqual([TOKEN]);
    expect(cancelByToken).toHaveBeenCalledWith(TOKEN);
    expect(asked).toEqual([{ key: `booking-refund-${BOOKING}-0`, cents: 2500, intent: "pi_123" }]);
  });

  it("sends an unknown or malformed token away without doing anything", async () => {
    expect(await post({ token: "tok_somebody_elses_token_00" })).toEqual({
      status: 303,
      location: `${SITE}/`,
    });
    expect(await post({ token: "short" })).toEqual({ status: 303, location: `${SITE}/` });
    expect(db.status).toBe("confirmed");
    expect(asked).toEqual([]);
  });
});
