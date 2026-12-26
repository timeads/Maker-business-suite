import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RefundDeps } from "@/lib/bookings/refunds";

/**
 * "Cancel booking" with "Refund their $25.00 to their card", and "Refund
 * $25.00" afterwards, with the signed-in person, the database and Stripe all
 * stood in for. Stripe here keeps its promise about idempotency keys.
 */

const TENANT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";

const world = vi.hoisted(() => ({
  booking: {} as {
    status: string;
    stripe_payment_intent_id: string | null;
    amount_cents: number;
    refunded_cents: number | null;
    refund_tries: number;
    refund_problem: string | null;
  },
  emails: [] as { to: string; text: string }[],
  stripeCalls: [] as string[],
  byKey: new Map<string, { id: string } | { err: unknown }>(),
  refuse: null as unknown,
  cancels: 0,
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "user-1" }) }));
vi.mock("@/lib/entitlements", () => ({
  getEntitlements: async () => ({ can: () => true, canWrite: true }),
}));
vi.mock("@/lib/tenants", () => ({
  canManage: (role: string) => role === "owner" || role === "admin",
  getTenantContext: async () => ({
    role: "owner",
    tenant: {
      id: TENANT,
      name: "The Studio",
      slug: "studio",
      timezone: "America/New_York",
      currency: "USD",
    },
  }),
}));
vi.mock("@/lib/site-url", () => ({ getSiteUrl: async () => "https://app.example" }));
vi.mock("@/lib/texts/queue", () => ({ queueBookingText: async () => {} }));
vi.mock("@/lib/supabase/admin", () => ({ getAdminClient: () => ({}) }));
vi.mock("@/lib/email", () => ({
  emailConfigured: () => true,
  sendEmail: async (email: { to: string; text: string }) => {
    world.emails.push(email);
    return true;
  },
}));
vi.mock("@/lib/bookings/email-settings", () => ({
  readEmailSettings: async () => ({
    words: { version: 1, reply_to: "", messages: {} },
    timing: {},
  }),
}));

// The database, as the signed-in owner sees it.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string) => {
      if (name !== "admin_cancel_booking") throw new Error(`unexpected rpc ${name}`);
      world.cancels += 1;
      world.booking.status = "cancelled";
      return { data: [], error: null };
    },
    from: () => {
      let columns = "";
      const chain = {
        select: (c: string) => {
          columns = c;
          return chain;
        },
        eq: () => chain,
        maybeSingle: async () => ({
          data: columns.includes("sessions(")
            ? {
                id: BOOKING,
                status: world.booking.status,
                seats: 1,
                amount_cents: world.booking.amount_cents,
                currency: "USD",
                customer_name: "Pat Example",
                customer_email: "pat@example.com",
                oversold: false,
                email_opt_in: true,
                session_id: "s1",
                sessions: {
                  starts_at: "2027-03-06T15:00:00.000Z",
                  ends_at: "2027-03-06T17:00:00.000Z",
                  cancelled_at: null,
                  service_id: "v1",
                  services: { name: "Rug tufting", kind: "workshop" },
                },
              }
            : { id: BOOKING, status: world.booking.status },
        }),
      };
      return chain;
    },
  }),
}));

// Stripe on the connected account, and the service-role writes.
vi.mock("@/lib/bookings/server", () => ({
  liveRefundDeps: (): RefundDeps => ({
    load: async () => ({ ...world.booking, currency: "USD" }),
    account: async () => "acct_studio",
    async createRefund({ account, idempotencyKey, cents }) {
      world.stripeCalls.push(`${account} ${idempotencyKey}`);
      const seen = world.byKey.get(idempotencyKey);
      if (seen) {
        if ("err" in seen) throw seen.err;
        return { id: seen.id, status: "succeeded", amount: cents };
      }
      if (world.refuse) {
        const err = world.refuse;
        world.refuse = null;
        world.byKey.set(idempotencyKey, { err });
        throw err;
      }
      const id = `re_${world.byKey.size + 1}`;
      world.byKey.set(idempotencyKey, { id });
      return { id, status: "succeeded", amount: cents };
    },
    async record(_t, _b, _id, cents) {
      if (world.booking.refunded_cents !== null) return false;
      world.booking.refunded_cents = cents;
      world.booking.refund_problem = null;
      return true;
    },
    async noteProblem(_t, _b, words) {
      world.booking.refund_tries += 1;
      world.booking.refund_problem = words;
    },
  }),
}));

import { cancelBooking, refundCancelledBooking } from "./roster-actions";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

/** Refunds Stripe actually made (one per key that succeeded). */
const refundsMade = () => [...world.byKey.values()].filter((v) => "id" in v).length;

beforeEach(() => {
  world.booking = {
    status: "confirmed",
    stripe_payment_intent_id: "pi_1",
    amount_cents: 2500,
    refunded_cents: null,
    refund_tries: 0,
    refund_problem: null,
  };
  world.emails = [];
  world.stripeCalls = [];
  world.byKey = new Map();
  world.refuse = null;
  world.cancels = 0;
});

describe("cancelBooking with the refund ticked", () => {
  it("cancels, refunds on the business's account, and says so in the email", async () => {
    const result = await cancelBooking("studio", BOOKING, {}, form({ tell: "on", refund: "on" }));
    expect(result.error).toBeUndefined();
    expect(result.message).toBe(
      "Canceled. Pat Example has been emailed. $25.00 has been refunded to their card.",
    );
    expect(world.cancels).toBe(1);
    expect(world.stripeCalls).toEqual([`acct_studio booking-refund-${BOOKING}-0`]);
    expect(world.booking.refunded_cents).toBe(2500);
    expect(world.emails).toHaveLength(1);
    expect(world.emails[0].text).toContain(
      "We've refunded $25.00 to your card. It can take 5–10 days to show.",
    );
    expect(world.emails[0].text).not.toContain("will be in touch about your payment");
  });

  it("leaves the money alone when the box is unticked, as before", async () => {
    const result = await cancelBooking("studio", BOOKING, {}, form({ tell: "on" }));
    expect(world.stripeCalls).toEqual([]);
    expect(world.booking.refunded_cents).toBeNull();
    expect(result.message).toContain("If they paid, send the refund from your Stripe account.");
    expect(world.emails[0].text).toContain("The Studio will be in touch about your payment.");
  });

  it("keeps the cancel when Stripe says no, says why plainly, and records nothing refunded", async () => {
    world.refuse = { type: "StripeInvalidRequestError", code: "charge_already_refunded" };
    const result = await cancelBooking("studio", BOOKING, {}, form({ tell: "on", refund: "on" }));
    expect(world.booking.status).toBe("cancelled");
    expect(result.message).toBe("Canceled. Pat Example has been emailed.");
    expect(result.error).toBe(
      "The refund of $25.00 didn't go through: it was already refunded in Stripe. Refund them from your Stripe account, or press “Refund $25.00” on this booking to try again.",
    );
    expect(world.booking.refunded_cents).toBeNull();
    expect(world.booking.refund_problem).toBe("it was already refunded in Stripe");
    // The customer isn't told about a refund that didn't happen.
    expect(world.emails[0].text).not.toContain("refunded");
  });
});

describe("refundCancelledBooking (“Refund $25.00”)", () => {
  it("tries again after a refusal with a fresh ask, and then it's done", async () => {
    world.refuse = { type: "StripePermissionError" };
    await cancelBooking("studio", BOOKING, {}, form({ refund: "on" }));
    expect(world.booking.refunded_cents).toBeNull();

    const retry = await refundCancelledBooking("studio", BOOKING);
    expect(retry).toEqual({ message: "$25.00 has been refunded to their card." });
    expect(world.stripeCalls).toEqual([
      `acct_studio booking-refund-${BOOKING}-0`,
      `acct_studio booking-refund-${BOOKING}-1`,
    ]);
    expect(world.booking.refunded_cents).toBe(2500);
  });

  it("never refunds twice for a double press", async () => {
    await cancelBooking("studio", BOOKING, {}, form({}));
    const [a, b] = await Promise.all([
      refundCancelledBooking("studio", BOOKING),
      refundCancelledBooking("studio", BOOKING),
    ]);
    expect(a.message).toBe("$25.00 has been refunded to their card.");
    expect(b.message).toBe("$25.00 has been refunded to their card.");
    expect(refundsMade()).toBe(1);
    // Pressed again later: already done, Stripe isn't asked.
    const calls = world.stripeCalls.length;
    expect((await refundCancelledBooking("studio", BOOKING)).message).toBe(
      "$25.00 has been refunded to their card.",
    );
    expect(world.stripeCalls).toHaveLength(calls);
    expect(refundsMade()).toBe(1);
  });

  it("won't refund a booking that hasn't been cancelled", async () => {
    const result = await refundCancelledBooking("studio", BOOKING);
    expect(result.error).toBe("Cancel the booking first; the refund comes with it.");
    expect(world.stripeCalls).toEqual([]);
  });

  it("has nothing to refund for a booking with no card payment", async () => {
    world.booking.stripe_payment_intent_id = null;
    await cancelBooking("studio", BOOKING, {}, form({}));
    expect((await refundCancelledBooking("studio", BOOKING)).error).toBe(
      "There's no card payment on this booking for us to refund.",
    );
    expect(world.stripeCalls).toEqual([]);
  });
});
