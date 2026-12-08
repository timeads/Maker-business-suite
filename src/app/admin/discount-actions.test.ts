import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-1111-4111-8111-111111111111";

/** Everything that happened, in order: audit rows and Stripe calls. */
let events: string[] = [];
let admin = true;
let traceFails = false;
let subscription: { status: string; stripe_subscription_id: string } | null;
let currentDiscounts: unknown[] = [];

const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
  events.push(`audit:${String(args.p_action)}:${String(args.p_coupon_id)}`);
  expect(fn).toBe("admin_log_discount");
  return { error: traceFails ? { message: "no" } : null };
});
const retrieveCoupon = vi.fn(async (id: string) => ({ id, valid: id !== "expired" }));
const updateSubscription = vi.fn(async (id: string, params: Record<string, unknown>) => {
  events.push(`stripe:update:${id}`);
  return { id, params };
});
const retrieveSubscription = vi.fn(async () => ({ discounts: currentDiscounts }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getUser: async () => ({ id: "root", email: "root@suite.test" }) }));
vi.mock("@/lib/admin/platform", () => ({ isPlatformAdmin: async () => admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("@/lib/admin/data", () => ({
  loadWorkspace: async () => ({ subscription }),
}));
vi.mock("@/lib/billing/stripe", () => ({
  billingConfigured: () => true,
  getStripe: () => ({
    coupons: { retrieve: retrieveCoupon },
    subscriptions: { update: updateSubscription, retrieve: retrieveSubscription },
  }),
}));

const { applyDiscount, removeDiscount } = await import("./discount-actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

beforeEach(() => {
  events = [];
  admin = true;
  traceFails = false;
  subscription = { status: "active", stripe_subscription_id: "sub_1" };
  currentDiscounts = [];
  rpc.mockClear();
  retrieveCoupon.mockClear();
  updateSubscription.mockClear();
  updateSubscription.mockImplementation(async (id, params) => {
    events.push(`stripe:update:${id}`);
    return { id, params };
  });
});

describe("applyDiscount", () => {
  it("refuses anyone who isn't a platform admin, before Stripe or the record", async () => {
    admin = false;
    const out = await applyDiscount(TENANT, {}, form({ coupon: "FOUNDER", note: "why" }));
    expect(out.error).toBeTruthy();
    expect(events).toEqual([]);
    expect(retrieveCoupon).not.toHaveBeenCalled();
  });

  it("needs a note", async () => {
    const out = await applyDiscount(TENANT, {}, form({ coupon: "FOUNDER", note: "  " }));
    expect(out.error).toMatch(/note/i);
    expect(events).toEqual([]);
  });

  it("refuses a workspace without a Stripe subscription", async () => {
    subscription = null;
    const out = await applyDiscount(TENANT, {}, form({ coupon: "FOUNDER", note: "why" }));
    expect(out.error).toMatch(/no Stripe subscription/);
    expect(events).toEqual([]);
  });

  it("refuses a subscription that has ended", async () => {
    subscription = { status: "canceled", stripe_subscription_id: "sub_1" };
    const out = await applyDiscount(TENANT, {}, form({ coupon: "FOUNDER", note: "why" }));
    expect(out.error).toMatch(/ended/);
    expect(events).toEqual([]);
  });

  it("refuses a coupon that can't be used any more", async () => {
    const out = await applyDiscount(TENANT, {}, form({ coupon: "expired", note: "why" }));
    expect(out.error).toMatch(/can't be used/);
    expect(events).toEqual([]);
  });

  it("writes the record first, then changes only the discounts, with no proration", async () => {
    const out = await applyDiscount(TENANT, {}, form({ coupon: "FOUNDER", note: "founding" }));
    expect(out.done).toBeTruthy();
    expect(events).toEqual(["audit:discount.applied:FOUNDER", "stripe:update:sub_1"]);
    expect(rpc).toHaveBeenCalledWith("admin_log_discount", {
      p_tenant_id: TENANT,
      p_action: "discount.applied",
      p_coupon_id: "FOUNDER",
      p_note: "founding",
    });
    expect(updateSubscription).toHaveBeenCalledWith("sub_1", {
      discounts: [{ coupon: "FOUNDER" }],
      proration_behavior: "none",
    });
  });

  it("changes nothing in Stripe when the record can't be written", async () => {
    traceFails = true;
    const out = await applyDiscount(TENANT, {}, form({ coupon: "FOUNDER", note: "why" }));
    expect(out.error).toMatch(/nothing was changed/);
    expect(updateSubscription).not.toHaveBeenCalled();
  });

  it("records the failure when Stripe refuses", async () => {
    updateSubscription.mockImplementation(async () => {
      throw new Error("card_declined");
    });
    const out = await applyDiscount(TENANT, {}, form({ coupon: "FOUNDER", note: "why" }));
    expect(out.error).toMatch(/Stripe didn't take/);
    expect(events).toEqual([
      "audit:discount.applied:FOUNDER",
      "audit:discount.apply_failed:FOUNDER",
    ]);
  });
});

describe("removeDiscount", () => {
  const founder = { id: "di_1", source: { type: "coupon", coupon: { id: "FOUNDER" } } };

  it("refuses anyone who isn't a platform admin", async () => {
    admin = false;
    currentDiscounts = [founder];
    const out = await removeDiscount(TENANT, {}, form({ note: "why" }));
    expect(out.error).toBeTruthy();
    expect(events).toEqual([]);
  });

  it("needs a note", async () => {
    currentDiscounts = [founder];
    const out = await removeDiscount(TENANT, {}, form({ note: "" }));
    expect(out.error).toMatch(/note/i);
    expect(events).toEqual([]);
  });

  it("refuses a workspace without a Stripe subscription", async () => {
    subscription = null;
    const out = await removeDiscount(TENANT, {}, form({ note: "why" }));
    expect(out.error).toMatch(/no Stripe subscription/);
    expect(events).toEqual([]);
  });

  it("says so when there is nothing to remove", async () => {
    const out = await removeDiscount(TENANT, {}, form({ note: "why" }));
    expect(out.error).toMatch(/no discount/);
    expect(events).toEqual([]);
  });

  it("writes the record first, then empties the discounts, with no proration", async () => {
    currentDiscounts = [founder];
    const out = await removeDiscount(TENANT, {}, form({ note: "back to full" }));
    expect(out.done).toBeTruthy();
    expect(events).toEqual(["audit:discount.removed:FOUNDER", "stripe:update:sub_1"]);
    expect(updateSubscription).toHaveBeenCalledWith("sub_1", {
      discounts: "",
      proration_behavior: "none",
    });
  });

  it("records the failure when Stripe refuses", async () => {
    currentDiscounts = [founder];
    updateSubscription.mockImplementation(async () => {
      throw new Error("down");
    });
    const out = await removeDiscount(TENANT, {}, form({ note: "why" }));
    expect(out.error).toMatch(/Stripe didn't take/);
    expect(events).toEqual([
      "audit:discount.removed:FOUNDER",
      "audit:discount.remove_failed:FOUNDER",
    ]);
  });
});
