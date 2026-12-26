"use server";

import { redirect } from "next/navigation";
import { unsubscribeByToken } from "@/lib/email-list/public-pages";

/** The "Unsubscribe" button. The signed link names the email it came in; nothing else is read. */
export async function unsubscribe(formData: FormData): Promise<void> {
  const token = formData.get("token");
  const value = typeof token === "string" ? token.slice(0, 200) : "";
  if (!value) redirect("/subscribe/thanks?error=failed");
  const outcome = await unsubscribeByToken(value);
  redirect(`/unsubscribe/${encodeURIComponent(value)}?result=${outcome}`);
}
