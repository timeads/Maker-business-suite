"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { HELPDESK_MODULE } from "@/lib/helpdesk/config";
import { CHAT_KEY } from "@/lib/helpdesk/chat/config";
import { readChatForm } from "@/lib/helpdesk/chat/form";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import type { HelpdeskState } from "./actions";

/**
 * Settings → Help desk → Website chat. Owners and admins only: switching chat
 * on, and above all letting Claude answer shoppers by itself, is theirs to
 * decide (the assistant may not propose that: `chatAiTurnedOn`).
 */
export async function saveChatSettings(
  slug: string,
  _prev: HelpdeskState,
  formData: FormData,
): Promise<HelpdeskState> {
  const user = await requireUser(`/w/${slug}/settings/helpdesk/chat`);
  const ctx = await getTenantContext(slug, user.id);
  const none = "The help desk isn't part of this workspace's plan right now.";
  if (!ctx) return { error: none };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.helpdesk")) return { error: none };
  if (!entitlements.canWrite) {
    return { error: "This workspace is read-only because its plan has ended." };
  }
  if (!canManage(ctx.role)) return { error: "Only owners and admins can change website chat." };
  const read = readChatForm((name) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : null;
  });
  if (!read.ok) return { error: read.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_config", {
    p_tenant_id: ctx.tenant.id,
    p_module: HELPDESK_MODULE,
    p_key: CHAT_KEY,
    p_body: read.value,
  });
  if (error) return { error: "We couldn't save that. Try again in a moment." };
  revalidatePath(`/w/${slug}/settings`, "layout");
  return {
    message: read.value.on
      ? "Saved. The chat bubble shows on your site where the snippet is."
      : "Saved. The chat bubble is off, so it won't show on your site.",
  };
}

/**
 * A new secret for signed-in shoppers (the theme signs their email with it).
 * The old one stops working at once. Owners and admins only, checked again by
 * `rotate_chat_identity_secret`.
 */
export async function rotateChatIdentitySecret(
  slug: string,
  _prev: HelpdeskState,
  _formData: FormData,
): Promise<HelpdeskState> {
  const user = await requireUser(`/w/${slug}/settings/helpdesk/chat`);
  const ctx = await getTenantContext(slug, user.id);
  const none = "The help desk isn't part of this workspace's plan right now.";
  if (!ctx) return { error: none };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.helpdesk")) return { error: none };
  if (!entitlements.canWrite) {
    return { error: "This workspace is read-only because its plan has ended." };
  }
  if (!canManage(ctx.role)) return { error: "Only owners and admins can make the chat secret." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("rotate_chat_identity_secret", {
    p_tenant_id: ctx.tenant.id,
  });
  if (error) return { error: "We couldn't make a new secret. Try again in a moment." };
  revalidatePath(`/w/${slug}/settings/helpdesk/chat`);
  return {
    message:
      "Done. Copy the theme snippet again and paste it into your theme now: the old secret has stopped working.",
  };
}
