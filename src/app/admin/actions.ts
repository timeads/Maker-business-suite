"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isPlatformAdmin } from "@/lib/admin/platform";
import { loadWorkspace } from "@/lib/admin/data";
import { endOfDayUtc, entitlementsFor, formatDay } from "@/lib/admin/facts";
import { getUser } from "@/lib/auth";
import { PLANS, isPlanKey, moduleChoiceProblem } from "@/lib/billing/plans";
import { customerInviteMessage, deliverEmail } from "@/lib/email";
import { SWITCHABLE_TOOLS, isExtraKey } from "@/lib/entitlements";
import { getSiteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

export type AdminState = {
  error?: string;
  done?: string;
  /** A page to go to next, shown under the message. */
  link?: { href: string; label: string };
  /** A link for the admin to copy and send themselves, when the email didn't go. */
  copy?: string;
};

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
 * Sets which tools a workspace sees. The ticked tools stay on; every other
 * tool that can be switched off is, whatever the plan says. Nothing in the
 * workspace is deleted, so ticking a tool again brings everything back.
 */
export async function setToolsOff(
  tenantId: string,
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(tenantId).success) return { error: NOT_FOUND };
  const kept = new Set(formData.getAll("on").map(String));
  const off = SWITCHABLE_TOOLS.filter((tool) => !kept.has(tool));
  const note = noteFrom(formData);
  if (!note) return { error: NEED_NOTE };
  if (note.length > 500) return { error: "Keep the note under 500 characters." };

  const { error } = await supabase.rpc("admin_set_tools_off", {
    p_tenant_id: tenantId,
    p_tools: off,
    p_note: note,
  });
  if (error) return { error: FAILED };
  revalidatePath(`/admin/${tenantId}`);
  revalidatePath("/admin");
  return {
    done:
      off.length === 0
        ? "Saved. Every tool their plan has is showing."
        : "Saved. They'll see the change the next time a page loads.",
  };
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
    detail.tools_off.map((t) => t.tool),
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

const inviteEmail = z.email().max(254);

/**
 * Invites a new customer: records the plan they'll have and emails them a
 * sign-up link. The plan is given to the first workspace they create, by the
 * database (create_tenant), when they sign in with this address. Someone who
 * already owns a workspace is pointed at its page instead.
 */
export async function createCustomerInvite(
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase) return { error: NOT_FOUND };

  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!inviteEmail.safeParse(email).success) return { error: "That email doesn't look right." };
  const planKey = formData.get("plan");
  if (!isPlanKey(planKey)) return { error: "Pick a plan." };
  const plan = PLANS[planKey];
  const picked =
    plan.moduleChoices > 0
      ? formData
          .getAll("module")
          .map(String)
          .filter((key) => key !== "")
      : [];
  if (picked.length > 0) {
    const problem = moduleChoiceProblem(plan, picked);
    if (problem) return { error: problem };
  }
  const note = noteFrom(formData);
  if (!note) return { error: NEED_NOTE };
  if (note.length > 500) return { error: "Keep the note under 500 characters." };
  const message = String(formData.get("message") ?? "").trim();
  if (message.length > 1000) return { error: "Keep the message under 1,000 characters." };
  const ends = endsAtFrom(formData);
  if ("error" in ends) return ends;

  const { data, error } = await supabase
    .rpc("admin_create_customer_invite", {
      p_email: email,
      p_plan: planKey,
      p_modules: picked,
      p_ends_at: ends.endsAt,
      p_note: note,
    })
    .single<{
      invite_id: string | null;
      existing_tenant_id: string | null;
      existing_tenant_name: string | null;
    }>();
  if (error || !data) return { error: FAILED };
  if (data.existing_tenant_id) {
    return {
      error: `${email} already owns the workspace “${data.existing_tenant_name ?? "unnamed"}”. An invite only applies to a new workspace, so give the plan on its page instead.`,
      link: { href: `/admin/${data.existing_tenant_id}`, label: "Open their workspace" },
    };
  }
  revalidatePath("/admin/invites");

  const link = `${await getSiteUrl()}/login`;
  const delivery = await deliverEmail(
    customerInviteMessage({
      to: email,
      planName: plan.name,
      endsOn: ends.endsAt ? formatDay(ends.endsAt) : null,
      link,
      message,
    }),
  );
  if (delivery.outcome === "sent") {
    return { done: `Invited. ${email} has an email with the sign-up link.` };
  }
  return {
    done: `Invited, but the email didn't go (${delivery.detail.replace(/\.$/, "")}). Send them this link yourself, and tell them to sign in with ${email}:`,
    copy: link,
  };
}

/** Withdraws an invite nobody has used yet. */
export async function revokeCustomerInvite(
  inviteId: string,
  _prev: AdminState,
): Promise<AdminState> {
  const supabase = await adminClient();
  if (!supabase || !uuid.safeParse(inviteId).success) return { error: NOT_FOUND };
  const { data, error } = await supabase.rpc("admin_revoke_customer_invite", {
    p_invite_id: inviteId,
  });
  if (error) return { error: FAILED };
  revalidatePath("/admin/invites");
  return data === true
    ? { done: "Withdrawn. Signing up with that email no longer gives the plan." }
    : { error: "There was nothing to withdraw: it was already used or withdrawn." };
}
