"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadWorkspace } from "@/lib/admin/data";
import { readSubscriptionDiscounts } from "@/lib/admin/discounts";
import { isPlatformAdmin } from "@/lib/admin/platform";
import { getUser } from "@/lib/auth";
import { billingConfigured, getStripe } from "@/lib/billing/stripe";
import { createClient } from "@/lib/supabase/server";
import type { AdminState } from "./actions";

const uuid = z.uuid();
const NOT_FOUND = "We couldn't find that.";
const NEED_NOTE = "Add a note saying why, so the next person knows.";
const NOT_READY = "Billing isn't switched on for this environment.";
const NO_TRACE = "We couldn't write that down, so nothing was changed in Stripe. Try again.";
const STRIPE_FAILED =
  "Stripe didn't take that change, so nothing is different. The try is in the record below.";
/** Stripe won't change a subscription that has finished. */
const FINISHED = ["canceled", "incomplete_expired"];

/**
 * The checks every discount action shares, before anything reaches Stripe:
 * a platform admin (the database checks again when the trace is written), a
 * real workspace, a note, and a Stripe subscription that is still going.
 */
async function discountContext(tenantId: string, formData: FormData) {
  const user = await getUser();
  if (!user || !(await isPlatformAdmin())) return { error: NOT_FOUND } as const;
  if (!uuid.safeParse(tenantId).success) return { error: NOT_FOUND } as const;
  const note = String(formData.get("note") ?? "").trim();
  if (!note) return { error: NEED_NOTE } as const;
  if (note.length > 500) return { error: "Keep the note under 500 characters." } as const;
  if (!billingConfigured()) return { error: NOT_READY } as const;

  const detail = await loadWorkspace(tenantId);
  if (!detail) return { error: NOT_FOUND } as const;
  const sub = detail.subscription;
  if (!sub) {
    return {
      error:
        "This workspace has no Stripe subscription, so there's nothing to discount. An internal plan is the way to give it a plan free.",
    } as const;
  }
  if (FINISHED.includes(sub.status)) {
    return { error: "Their Stripe subscription has ended, so it can't take a discount." } as const;
  }
  return { note, subscriptionId: sub.stripe_subscription_id, supabase: await createClient() };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Writes one row in the admin record; false when it couldn't. */
async function trace(
  supabase: Supabase,
  tenantId: string,
  action: string,
  couponId: string | null,
  note: string,
): Promise<boolean> {
  const { error } = await supabase.rpc("admin_log_discount", {
    p_tenant_id: tenantId,
    p_action: action,
    p_coupon_id: couponId,
    p_note: note,
  });
  return !error;
}

function done(tenantId: string) {
  revalidatePath(`/admin/${tenantId}`);
}

/**
 * Puts one existing Stripe coupon on the workspace's subscription, in place
 * of any discount it has. Price, quantity, trial and billing date stay as
 * they are, and nothing is prorated.
 */
export async function applyDiscount(
  tenantId: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const ctx = await discountContext(tenantId, formData);
  if ("error" in ctx) return { error: ctx.error };
  const couponId = String(formData.get("coupon") ?? "").trim();
  if (!couponId || couponId.length > 255) return { error: "Pick a coupon." };

  const stripe = getStripe();
  try {
    const coupon = await stripe.coupons.retrieve(couponId);
    if (!coupon.valid) {
      return { error: "That coupon can't be used any more. Pick another, or make one in Stripe." };
    }
  } catch {
    return { error: "Stripe doesn't know that coupon. Reload the page and pick again." };
  }

  // Written before Stripe changes, so nothing happens there without a trace.
  if (!(await trace(ctx.supabase, tenantId, "discount.applied", couponId, ctx.note))) {
    return { error: NO_TRACE };
  }
  try {
    await stripe.subscriptions.update(ctx.subscriptionId, {
      discounts: [{ coupon: couponId }],
      proration_behavior: "none",
    });
  } catch (err) {
    console.error("Applying a discount failed", err instanceof Error ? err.message : err);
    await trace(ctx.supabase, tenantId, "discount.apply_failed", couponId, ctx.note);
    done(tenantId);
    return { error: STRIPE_FAILED };
  }
  done(tenantId);
  return { done: "Applied. Their next invoice carries the discount." };
}

/** Takes every discount off the workspace's subscription. */
export async function removeDiscount(
  tenantId: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const ctx = await discountContext(tenantId, formData);
  if ("error" in ctx) return { error: ctx.error };

  const stripe = getStripe();
  let couponId: string | null = null;
  try {
    const current = await readSubscriptionDiscounts(stripe, ctx.subscriptionId);
    if (current.length === 0) {
      return { error: "There's no discount to remove: someone may have taken it off already." };
    }
    const coupon = current[0].source?.coupon;
    couponId = typeof coupon === "string" ? coupon : (coupon?.id ?? null);
  } catch {
    return { error: "We couldn't reach Stripe just now. Try again in a moment." };
  }

  if (!(await trace(ctx.supabase, tenantId, "discount.removed", couponId, ctx.note))) {
    return { error: NO_TRACE };
  }
  try {
    await stripe.subscriptions.update(ctx.subscriptionId, {
      discounts: "",
      proration_behavior: "none",
    });
  } catch (err) {
    console.error("Removing a discount failed", err instanceof Error ? err.message : err);
    await trace(ctx.supabase, tenantId, "discount.remove_failed", couponId, ctx.note);
    done(tenantId);
    return { error: STRIPE_FAILED };
  }
  done(tenantId);
  return { done: "Removed. Their next invoice is at the full price." };
}
