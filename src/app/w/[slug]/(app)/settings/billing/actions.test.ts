import { beforeEach, describe, expect, it, vi } from "vitest";

const createSession = vi.fn();
const redirected: string[] = [];

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    redirected.push(url);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "user-1", email: "owner@shop.test" }),
}));
vi.mock("@/lib/tenants", () => ({
  getTenantContext: async () => ({ tenant: { id: "tenant-1" }, role: "owner" }),
  canManage: () => true,
}));
vi.mock("@/lib/entitlements", () => ({ getEntitlements: async () => ({ internal: null }) }));
vi.mock("@/lib/billing/store", () => ({ getSubscriptionRow: async () => null }));
vi.mock("@/lib/site-url", () => ({ getSiteUrl: async () => "https://suite.test" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/billing/stripe", () => ({
  billingConfigured: () => true,
  getStripe: () => ({
    prices: { list: async () => ({ data: [{ id: "price_growth" }] }) },
    checkout: { sessions: { create: createSession } },
  }),
}));

const { startCheckout } = await import("./actions");

beforeEach(() => {
  createSession.mockReset();
  createSession.mockResolvedValue({ url: "https://checkout.stripe.test/s" });
  redirected.length = 0;
});

describe("startCheckout", () => {
  it("lets the customer type a promotion code, and keeps the rest as it was", async () => {
    const form = new FormData();
    form.set("plan", "growth");
    await startCheckout("shop", {}, form);

    expect(createSession).toHaveBeenCalledTimes(1);
    const params = createSession.mock.calls[0][0];
    expect(params.allow_promotion_codes).toBe(true);
    expect(params).toMatchObject({
      mode: "subscription",
      line_items: [{ price: "price_growth", quantity: 1 }],
      client_reference_id: "tenant-1",
      metadata: { tenant_id: "tenant-1" },
      subscription_data: { metadata: { tenant_id: "tenant-1" }, trial_period_days: 14 },
      customer_email: "owner@shop.test",
      success_url: "https://suite.test/w/shop/settings/billing?checkout=success",
      cancel_url: "https://suite.test/w/shop/settings/billing",
    });
    expect(params).not.toHaveProperty("discounts");
    expect(redirected).toEqual(["https://checkout.stripe.test/s"]);
  });
});
