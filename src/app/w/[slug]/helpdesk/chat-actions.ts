"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { nameOf, type Person } from "@/lib/messages/format";
import { parseRichDoc, richToText } from "@/lib/helpdesk/rich";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import { sendMail, type SendState } from "./actions";

/**
 * A person answers a website chat. While the shopper is still on the page the
 * words go into the chat (`post_chat_reply`); once they've left, the same
 * reply goes by email through the ordinary send (with its undo wait), and the
 * chat says it carried on by email.
 */

const ID = /^[0-9a-f-]{36}$/;
const MAX = 4000;

export async function sendChatReply(
  slug: string,
  ticketId: string,
  formData: FormData,
): Promise<SendState> {
  const user = await requireUser(`/w/${slug}/helpdesk`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx || !ID.test(ticketId)) return { error: "That conversation couldn't be found." };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.helpdesk")) return { error: "The help desk isn't open to you." };
  if (!entitlements.canWrite) return { error: "This workspace is read-only for now." };
  const supabase = await createClient();

  let text = "";
  try {
    const doc = parseRichDoc(JSON.parse(String(formData.get("doc") ?? "[]")));
    text = doc ? richToText(doc).trim() : "";
  } catch {
    return { error: "That reply couldn't be read. Try typing it again." };
  }
  if (!text) return { error: "Write a reply first." };
  if (text.length > MAX) return { error: "Keep a chat reply under 4,000 characters." };

  const { data: people } = await supabase.rpc("chat_people", { p_tenant_id: ctx.tenant.id });
  const me = nameOf(((people ?? []) as Person[]).find((person) => person.user_id === user.id));
  const { data: outcome, error } = await supabase.rpc("post_chat_reply", {
    p_ticket_id: ticketId,
    p_body: text,
    p_name: me,
  });
  if (error) return { error: "That didn't send. Try again in a moment." };

  if (outcome === "sent") {
    const then = String(formData.get("then") ?? "pending");
    if (then === "closed" || then === "open") {
      await supabase.rpc("set_ticket_status", { p_ticket_id: ticketId, p_status: then });
    } else if (then === "snoozed") {
      const until = String(formData.get("snooze_until") ?? "");
      if (Date.parse(until) > Date.now()) {
        await supabase.rpc("snooze_ticket", { p_ticket_id: ticketId, p_until: until });
      }
    }
    revalidatePath(`/w/${slug}/helpdesk`, "layout");
    return { sent: true, message: "Sent in the chat." };
  }

  // They've left: the reply goes by email instead, and the chat says so.
  const mailed = await sendMail(slug, ticketId, formData);
  if (mailed.error) return mailed;
  const { data: contact } = await supabase
    .from("chats")
    .select("email")
    .eq("ticket_id", ticketId)
    .eq("tenant_id", ctx.tenant.id)
    .maybeSingle();
  await supabase.rpc("note_chat_moved_to_email", {
    p_ticket_id: ticketId,
    p_notice: contact?.email
      ? `We've replied by email to ${contact.email}.`
      : "We've replied by email.",
  });
  return {
    ...mailed,
    message: "They'd left the chat, so your reply goes by email.",
  };
}

/** "Typing…" for the shopper while a person writes. Allowed to fail. */
export async function chatTyping(slug: string, ticketId: string): Promise<void> {
  if (!ID.test(ticketId)) return;
  const user = await requireUser(`/w/${slug}/helpdesk`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return;
  const supabase = await createClient();
  await supabase.rpc("chat_team_typing", { p_ticket_id: ticketId });
}
