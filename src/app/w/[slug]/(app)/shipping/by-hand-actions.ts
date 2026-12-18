"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { readByHand, readShipTo, type AddressForm, type ByHandForm } from "@/lib/shipping/by-hand";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import { loadBoxes } from "./data";

/**
 * Shipments made by hand (`lib/shipping/by-hand.ts`). Making one writes the
 * to-ship row and, when a box was given, the order's saved choice, then opens
 * its page, where the label is priced and bought as for any order.
 */

export type ByHandState = { error?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function shippingContext(slug: string, path: string) {
  const user = await requireUser(path);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return null;
  const entitlements = await getEntitlements(ctx.tenant.id);
  return entitlements.can("module.shipping") ? ctx : null;
}

export async function createShipmentByHand(
  slug: string,
  requestKey: string,
  form: ByHandForm,
): Promise<ByHandState> {
  const ctx = await shippingContext(slug, `/w/${slug}/shipping/new`);
  if (!ctx) return { error: "Shipping isn't open to you in this workspace." };
  if (!UUID.test(requestKey))
    return { error: "Something went wrong. Reload the page and try again." };
  const supabase = await createClient();
  const boxes = await loadBoxes(supabase, ctx.tenant.id);
  const plan = readByHand(form, boxes);
  if ("error" in plan) return { error: plan.error };

  const { data: id, error } = await supabase.rpc("create_manual_shipment", {
    p_tenant_id: ctx.tenant.id,
    p_request_key: requestKey,
    p_ship_to: plan.shipTo,
    p_items: plan.items,
    p_note: plan.note,
  });
  if (error || typeof id !== "string") {
    if (error?.code === "22023") return { error: error.message };
    console.error("could not make a shipment by hand", error?.message);
    return { error: "We couldn't save that just now. Try again." };
  }
  if (plan.choice) {
    const { error: kept } = await supabase.rpc("save_shipping_order_choice", {
      p_shipping_order_id: id,
      p_choice: plan.choice,
    });
    // The shipment is made; the box can still be set on its page.
    if (kept) console.error("could not keep the box for a shipment by hand", kept.message);
  }
  revalidatePath(`/w/${slug}/shipping`);
  redirect(`/w/${slug}/shipping/orders/${id}`);
}

export async function removeShipmentByHand(slug: string, id: string): Promise<ByHandState> {
  const ctx = await shippingContext(slug, `/w/${slug}/shipping`);
  if (!ctx) return { error: "Shipping isn't open to you in this workspace." };
  if (!UUID.test(id)) return { error: "We couldn't find that shipment." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_manual_shipment", { p_id: id });
  if (error) {
    if (error.code === "P0001" || error.code === "22023") return { error: error.message };
    console.error("could not remove a shipment by hand", error.message);
    return { error: "We couldn't remove that just now. Try again." };
  }
  revalidatePath(`/w/${slug}/shipping`);
  redirect(`/w/${slug}/shipping`);
}

/**
 * Changes where a shipment made by hand is going (the address, phone, email
 * and note), only while nothing has gone and no label is being bought.
 */
export async function updateShipmentByHand(
  slug: string,
  id: string,
  form: AddressForm,
  note: string,
): Promise<ByHandState & { saved?: boolean }> {
  const ctx = await shippingContext(slug, `/w/${slug}/shipping/orders/${id}`);
  if (!ctx) return { error: "Shipping isn't open to you in this workspace." };
  if (!UUID.test(id)) return { error: "We couldn't find that shipment." };
  const shipTo = readShipTo(form);
  if ("error" in shipTo) return { error: shipTo.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_manual_shipment", {
    p_id: id,
    p_ship_to: shipTo,
    p_note: typeof note === "string" ? note.trim().slice(0, 500) : "",
  });
  if (error) {
    if (error.code === "P0001" || error.code === "22023") return { error: error.message };
    console.error("could not change a shipment by hand", error.message);
    return { error: "We couldn't save that just now. Try again." };
  }
  revalidatePath(`/w/${slug}/shipping`);
  revalidatePath(`/w/${slug}/shipping/orders/${id}`);
  return { saved: true };
}
