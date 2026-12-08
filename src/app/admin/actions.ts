"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isPlatformAdmin } from "@/lib/admin/platform";
import { loadWorkspace } from "@/lib/admin/data";
import { endOfDayUtc, entitlementsFor } from "@/lib/admin/facts";
import { getUser } from "@/lib/auth";
import { isPlanKey, moduleChoiceProblem } from "@/lib/billing/plans";
import { isExtraKey } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";

export type AdminState = { error?: string; done?: string };

const uuid = z.uuid();
const NOT_FOUND = "We couldn't find that.";
const FAILED = "That didn't save. Try again in a moment.";

/**
 * Every action here is a database function that checks the caller is a
 * platform admin and writes its own audit row. The check below only spares a
 * round trip; the database is the gate.
 */
async function adminClient() {
  const user = await getUser();
  if (!user || !(await isPlatformAdmin())) return null;
  return createClient();
}

function noteFrom(formData: FormData): string {
  return String(formData.get("note") ?? "").trim();
}

const NEED_NOTE = "Add a note saying why, so the next person knows.";

/** The optional end date from a form: null for none, or the words to show. */
function endsAtFrom(formData: FormData): { endsAt: string | null } | { error: string } {
  const day = String(formData.get("ends_on") ?? "").trim();
  if (!day) return { endsAt: null };
  const endsAt = endOfDayUtc(day);
  if (!endsAt) return { error: "That end date doesn't look right." };
  if (new Date(endsAt).getTime() <= Date.now()) {
    return { error: "Pick an end date in the future, or leave it empty." };
  }
  return { endsAt };
}

/** Gives a workspace a plan without Stripe, or changes the one it has. */
export async function setPlanGrant(
  tenantId: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(tenantId).success) return { error: NOT_FOUND };

  const plan = formData.get("plan");
  if (!isPlanKey(plan)) return { error: "Pick a plan." };
  const note = noteFrom(formData);
  if (!note) return { error: NEED_NOTE };
  if (note.length > 500) return { error: "Keep the note under 500 characters." };
  const ends = endsAtFrom(formData);
  if ("error" in ends) return ends;

  const { error } = await supabase.rpc("admin_set_plan_grant", {
    p_tenant_id: tenantId,
    p_plan: plan,
    p_ends_at: ends.endsAt,
    p_note: note,
  });
  if (error) return { error: FAILED };
  revalidatePath(`/admin/${tenantId}`);
  revalidatePath("/admin");
  return { done: "Saved. The workspace is on that plan now." };
}

/** Ends a grant now; the workspace goes back to whatever Stripe says. */
export async function endPlanGrant(
  tenantId: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(tenantId).success) return { error: NOT_FOUND };
  const note = noteFrom(formData);
  if (!note) return { error: NEED_NOTE };

  const { error } = await supabase.rpc("admin_end_plan_grant", {
    p_tenant_id: tenantId,
    p_note: note,
  });
  if (error) return { error: FAILED };
  revalidatePath(`/admin/${tenantId}`);
  revalidatePath("/admin");
  return { done: "Ended. The workspace follows its Stripe subscription again." };
}

/**
 * Turns one tool on for a workspace on top of its plan, or changes the end
 * date of the extra it has. Works on top of whatever plan it is on, and
 * opens nothing while it has none.
 */
export async function setToolGrant(
  tenantId: string,
  tool: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(tenantId).success || !isExtraKey(tool)) {
    return { error: NOT_FOUND };
  }
  const note = noteFrom(formData);
  if (!note) return { error: NEED_NOTE };
  if (note.length > 500) return { error: "Keep the note under 500 characters." };
  const ends = endsAtFrom(formData);
  if ("error" in ends) return ends;

  const { error } = await supabase.rpc("admin_set_tool_grant", {
    p_tenant_id: tenantId,
    p_tool: tool,
    p_ends_at: ends.endsAt,
    p_note: note,
  });
  if (error) return { error: FAILED };
  revalidatePath(`/admin/${tenantId}`);
  revalidatePath("/admin");
  return { done: "Saved. They have it now." };
}

/** Ends one extra now; the tool follows the plan alone again. */
export async function endToolGrant(
  tenantId: string,
  tool: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(tenantId).success || !isExtraKey(tool)) {
    return { error: NOT_FOUND };
  }
  const note = noteFrom(formData);
  if (!note) return { error: NEED_NOTE };

  const { data, error } = await supabase.rpc("admin_end_tool_grant", {
    p_tenant_id: tenantId,
    p_tool: tool,
    p_note: note,
  });
  if (error) return { error: FAILED };
  revalidatePath(`/admin/${tenantId}`);
  revalidatePath("/admin");
  return data === true
    ? { done: "Ended. The tool follows their plan again." }
    : { error: "There was no extra to end: someone may have ended it already." };
}

/**
 * Sets the workspace's own pick of tools (Starter's choice), checked by the
 * same rule Settings → Billing uses. The workspace can change it afterwards.
 */
export async function setChosenModules(
  tenantId: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(tenantId).success) return { error: NOT_FOUND };
  const detail = await loadWorkspace(tenantId);
  if (!detail) return { error: NOT_FOUND };

  const entitlements = entitlementsFor(
    tenantId,
    detail.subscription,
    detail.grant,
    new Date(),
    detail.extras,
  );
  const picked = formData
    .getAll("module")
    .map(String)
    .filter((key) => key !== "");
  const problem = moduleChoiceProblem(entitlements.plan, picked);
  if (problem) return { error: problem };
  const note = noteFrom(formData);
  if (!note) return { error: NEED_NOTE };
  if (note.length > 500) return { error: "Keep the note under 500 characters." };

  const { error } = await supabase.rpc("admin_set_chosen_modules", {
    p_tenant_id: tenantId,
    p_modules: picked,
    p_note: note,
  });
  if (error) return { error: FAILED };
  revalidatePath(`/admin/${tenantId}`);
  revalidatePath("/admin");
  return { done: "Saved. Their pick is changed; they can still change it in Billing." };
}

/** Queues a fresh sync for one connection. */
export async function requeueSync(
  tenantId: string,
  connectionId: string,
  _prev: AdminState,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(tenantId).success || !uuid.safeParse(connectionId).success) {
    return { error: NOT_FOUND };
  }
  const { data, error } = await supabase.rpc("admin_requeue_sync", {
    p_connection_id: connectionId,
  });
  if (error) return { error: "That sync couldn't be queued. Try again in a moment." };
  revalidatePath(`/admin/${tenantId}`);
  return data === true
    ? { done: "Queued. The worker will pick it up shortly." }
    : {
        error:
          "Nothing was queued: a sync is already waiting or running, or the connection isn't active.",
      };
}
