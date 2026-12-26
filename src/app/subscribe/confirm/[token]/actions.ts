"use server";

import { redirect } from "next/navigation";
import { confirmByToken } from "@/lib/email-list/public-pages";

/**
 * "Yes, add me" on the confirm page. Only this POST puts someone on the list:
 * opening the link (a GET, which mail scanners do too) only shows the page.
 * The signed link is the whole authority: it names the workspace and the
 * person, and is checked (signature, timing-safe, and age) before anything.
 */
export async function confirmSubscription(formData: FormData): Promise<void> {
  const token = formData.get("token");
  const value = typeof token === "string" ? token.slice(0, 300) : "";
  if (!value) redirect("/subscribe/thanks?error=failed");
  const result = await confirmByToken(value);
  redirect(`/subscribe/confirm/${encodeURIComponent(value)}?result=${result}`);
}
