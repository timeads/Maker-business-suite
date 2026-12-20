"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { CALENDAR_ID } from "@/lib/google-calendar/client";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import type { StockState } from "../actions";

const NO_ACCESS = "Stock isn't part of this workspace's plan right now.";
const NOT_ALLOWED = "Only owners and admins can change this.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const OOPS = "That didn't save. Please try again.";

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/settings/stock/bills-calendar`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.stock")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  if (!canManage(ctx.role)) return { error: NOT_ALLOWED } as const;
  return { tenant: ctx.tenant, supabase: await createClient() } as const;
}

const done = (slug: string) => revalidatePath(`/w/${slug}/settings`, "layout");

/** Names the bills calendar, or switches it off when the box is left empty. */
export async function saveBillsCalendar(
  slug: string,
  _prev: StockState,
  formData: FormData,
): Promise<StockState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const id = String(formData.get("calendar_id") ?? "").trim();
  if (id && !CALENDAR_ID.test(id)) {
    return {
      error:
        "That doesn't look like a calendar id. Copy it from the calendar's Settings and sharing, under Integrate calendar.",
    };
  }
  const { error } = await ctx.supabase.rpc("set_bills_calendar", {
    p_tenant_id: ctx.tenant.id,
    p_calendar_id: id || null,
  });
  if (error) return { error: OOPS };
  done(slug);
  return {
    message: id
      ? "Saved. Your bills will appear on that calendar within a minute or two."
      : "Switched off. Events already on the calendar stay as they are.",
  };
}

/** "Bring it up to date now". */
export async function syncBillsCalendarNow(slug: string, _prev: StockState): Promise<StockState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc("request_bills_calendar_sync", {
    p_tenant_id: ctx.tenant.id,
  });
  if (error) return { error: "That didn't work. Please try again." };
  if (data !== true) {
    return { error: "Connect Google Calendar and name your bills calendar first." };
  }
  done(slug);
  return { message: "Asked for. Your bills calendar will be up to date within a minute or two." };
}
