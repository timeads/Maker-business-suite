"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import type { BookingsState } from "./actions";

const NO_ACCESS = "Bookings aren't part of this workspace's plan right now.";
const NOT_ALLOWED = "Only owners and admins can sync the calendar.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";

/** "Sync now": makes the calendar's next run due straight away. */
export async function syncCalendarNow(slug: string, _prev: BookingsState): Promise<BookingsState> {
  const user = await requireUser(`/w/${slug}/settings/bookings/google-calendar`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.bookings")) return { error: NO_ACCESS };
  if (!entitlements.canWrite) return { error: READ_ONLY };
  if (!canManage(ctx.role)) return { error: NOT_ALLOWED };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_calendar_sync", {
    p_tenant_id: ctx.tenant.id,
  });
  if (error) return { error: "That didn't work. Please try again." };
  if (data !== true) return { error: "Connect Google Calendar under Connections first." };
  revalidatePath(`/w/${slug}/settings`, "layout");
  return { message: "Asked for. Your calendar will be brought up to date within a minute or two." };
}
