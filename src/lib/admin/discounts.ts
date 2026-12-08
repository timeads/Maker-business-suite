import type Stripe from "stripe";
import { billingConfigured, getStripe } from "@/lib/billing/stripe";

/**
 * Discounts on a workspace's Stripe subscription, for /admin only. The
 * discount lives in Stripe alone: we read it from there on each page load and
 * store nothing. Coupons and promotion codes are made in Stripe's dashboard
 * (docs/admin.md); this area only applies an existing coupon or takes the
 * discount off.
 */

export type DiscountView = {
  /** Stripe's id for the discount itself (di_…). */
  id: string;
  couponId: string | null;
  name: string;
  off: string;
  duration: string;
  /** ISO time the discount stops, or null when it doesn't. */
  endsAt: string | null;
};

export type CouponOption = { id: string; label: string };

export type DiscountFacts =
  { ok: true; current: DiscountView[]; coupons: CouponOption[] } | { ok: false; reason: string };

/** "20% off" or "$10.00 off" (in the coupon's own currency). */
export function offWords(coupon: Pick<Stripe.Coupon, "percent_off" | "amount_off" | "currency">) {
  if (coupon.percent_off != null) {
    const pct = Number.isInteger(coupon.percent_off)
      ? String(coupon.percent_off)
      : coupon.percent_off.toFixed(2).replace(/0+$/, "");
    return `${pct}% off`;
  }
  if (coupon.amount_off != null) {
    const currency = (coupon.currency ?? "usd").toUpperCase();
    try {
      return `${new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
        coupon.amount_off / 100,
      )} off`;
    } catch {
      return `${(coupon.amount_off / 100).toFixed(2)} ${currency} off`;
    }
  }
  return "Amount not set";
}

/** "Once", "Forever" or "For 3 months". */
export function durationWords(
  coupon: Pick<Stripe.Coupon, "duration" | "duration_in_months">,
): string {
  if (coupon.duration === "forever") return "Forever";
  if (coupon.duration === "once") return "Once (the next invoice)";
  if (coupon.duration === "repeating") {
    const months = coupon.duration_in_months ?? 0;
    return `For ${months} ${months === 1 ? "month" : "months"}`;
  }
  return String(coupon.duration);
}

function couponOf(discount: Stripe.Discount): Stripe.Coupon | null {
  const coupon = discount.source?.coupon;
  return coupon && typeof coupon === "object" ? coupon : null;
}

/** One applied discount in words; Stripe's own fields, nothing worked out. */
export function discountView(discount: Stripe.Discount): DiscountView {
  const coupon = couponOf(discount);
  const couponId =
    coupon?.id ?? (typeof discount.source?.coupon === "string" ? discount.source.coupon : null);
  return {
    id: discount.id,
    couponId,
    name: coupon?.name || couponId || "Unnamed coupon",
    off: coupon ? offWords(coupon) : "Unknown",
    duration: coupon ? durationWords(coupon) : "Unknown",
    endsAt: discount.end ? new Date(discount.end * 1000).toISOString() : null,
  };
}

/** Coupons that can still be redeemed, labelled for the picker. */
export function couponOptions(coupons: Stripe.Coupon[]): CouponOption[] {
  return coupons
    .filter((c) => c.valid)
    .map((c) => ({
      id: c.id,
      label: `${c.name || c.id} · ${offWords(c)} · ${durationWords(c).toLowerCase()}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The discounts on a subscription, expanded down to their coupons. */
export async function readSubscriptionDiscounts(
  stripe: Stripe,
  subscriptionId: string,
): Promise<Stripe.Discount[]> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["discounts.source.coupon"],
  });
  return sub.discounts.filter((d): d is Stripe.Discount => typeof d === "object" && d !== null);
}

/**
 * What the workspace page shows: the discount on the subscription now and
 * the account's coupons that can still be applied. Never throws: a page that
 * can't reach Stripe says so and carries on.
 */
export async function loadDiscountFacts(subscriptionId: string): Promise<DiscountFacts> {
  if (!billingConfigured()) {
    return { ok: false, reason: "Billing isn't switched on for this environment." };
  }
  try {
    const stripe = getStripe();
    const [discounts, coupons] = await Promise.all([
      readSubscriptionDiscounts(stripe, subscriptionId),
      stripe.coupons.list({ limit: 100 }),
    ]);
    return {
      ok: true,
      current: discounts.map(discountView),
      coupons: couponOptions(coupons.data),
    };
  } catch (err) {
    console.error("Admin discount read failed", err instanceof Error ? err.message : err);
    return { ok: false, reason: "We couldn't reach Stripe just now. Reload to try again." };
  }
}
