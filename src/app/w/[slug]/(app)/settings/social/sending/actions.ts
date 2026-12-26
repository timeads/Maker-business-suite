"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { checkSendingDomain, setUpSendingDomain } from "@/lib/email-list/domain";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

export type SendingState = { error?: string; message?: string };

const OOPS = "Something went wrong. Try again in a moment.";
const SAVE_ERRORS: Record<string, string> = {
  bad_sender: "The sender address doesn't look like an email address. Check it and try again.",
  bad_reply_to: "The reply-to address doesn't look like an email address. Check it and try again.",
  campaign_waiting:
    "A campaign is scheduled or on its way, and it needs your postal address and this sending address. Cancel it first, or wait until it has gone.",
};

/** The signed-in owner or admin of a workspace with Social, ready to change its sending. */
async function manager(slug: string) {
  const user = await requireUser(`/w/${slug}/settings/social/sending`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: "We couldn't find that workspace." };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) {
    return { error: "Social isn't part of this workspace's plan right now." };
  }
  if (!canManage(ctx.role)) return { error: "Only owners and admins can change how emails go." };
  if (!entitlements.canWrite) {
    return {
      error: "This workspace is read-only because its plan has ended. Pick a plan to make changes.",
    };
  }
  return { tenant: ctx.tenant, supabase: await createClient() };
}

function refresh(slug: string) {
  revalidatePath(`/w/${slug}/settings`, "layout");
  revalidatePath(`/w/${slug}/social/emails`, "layout");
}

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

/** Sender name and address, reply-to, postal address and tracking. */
export async function saveSending(
  slug: string,
  _prev: SendingState,
  formData: FormData,
): Promise<SendingState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  const sender = text(formData, "sender_email").toLowerCase();
  const reply = text(formData, "reply_to").toLowerCase();
  const { error } = await ctx.supabase.rpc("save_email_list_settings", {
    p_tenant_id: ctx.tenant.id,
    p_sender_name: text(formData, "sender_name").slice(0, 80),
    p_sender_email: sender,
    // Empty means "the sender address": replies then go back to the sender.
    p_reply_to: reply === sender ? "" : reply,
    p_mailing_address: text(formData, "mailing_address").slice(0, 400),
    p_track_opens: formData.get("track_opens") === "on",
    p_track_clicks: formData.get("track_clicks") === "on",
  });
  if (error) return { error: SAVE_ERRORS[error.message] ?? OOPS };
  refresh(slug);
  return { message: "Saved." };
}

/** Asks for the sender's domain to be set up for sending, and shows its DNS records. */
export async function setUpDomain(slug: string, _prev: SendingState): Promise<SendingState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data } = await ctx.supabase
    .from("email_list_settings")
    .select("sender_email")
    .eq("tenant_id", ctx.tenant.id)
    .maybeSingle();
  const sender = (data as { sender_email?: string } | null)?.sender_email ?? "";
  if (!sender) return { error: "Save the address your emails come from first." };
  const result = await setUpSendingDomain(ctx.tenant.id, sender);
  if (!result.ok) return { error: result.words };
  refresh(slug);
  return {
    message:
      "Done. Add the two records below where your domain's DNS is kept, then press Check again.",
  };
}

/** Asks again whether the DNS records are in place. */
export async function checkDomain(slug: string, _prev: SendingState): Promise<SendingState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  const result = await checkSendingDomain(ctx.tenant.id);
  if (!result.ok) return { error: result.words };
  refresh(slug);
  return {
    message: result.verified
      ? "Your domain is verified. Emails can go from your own address."
      : "Not yet. DNS changes can take a few minutes, sometimes a few hours. Try again a little later.",
  };
}

/**
 * Turns "Add people who book to my list" on or off. On with `backfill`, the
 * people who booked before are added too (the person has seen how many).
 */
export async function setAutoAdd(
  slug: string,
  on: boolean,
  backfill: boolean,
): Promise<SendingState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc("set_email_list_auto_add", {
    p_tenant_id: ctx.tenant.id,
    p_on: on,
    p_backfill: on && backfill,
  });
  if (error) return { error: OOPS };
  refresh(slug);
  const added = typeof data === "number" ? data : 0;
  if (!on) return { message: "Off. People who book aren't added to your list." };
  return {
    message: backfill
      ? `On. ${added.toLocaleString("en-US")} ${added === 1 ? "person who booked before was" : "people who booked before were"} added, and new bookings will be too.`
      : "On. People who book from now on are added to your list.",
  };
}
