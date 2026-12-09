"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { parseFixedEmail } from "@/lib/design/fixed-email";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";

export type StitchAskState = { error?: string; asked?: boolean };

const UUID = /^[0-9a-f-]{36}$/i;
const NO_ACCESS = "Emails aren't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/social/emails`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  return { tenant: ctx.tenant, supabase: await createClient() } as const;
}

const WORDS: Record<string, string> = {
  say_more: "Say a little more about the email you want.",
  not_connected: "Connect Stitch on the Connections page first.",
  too_many_waiting: "Stitch is already working on three designs. Wait for one to finish.",
  too_many_today: "That's thirty designs today. Ask again tomorrow.",
  not_ready: "Stitch hasn't finished this design yet.",
  too_many_emails: "This workspace has as many emails as it can keep. Delete some first.",
};
const said = (message: string, fallback: string) =>
  Object.entries(WORDS).find(([code]) => message.includes(code))?.[1] ?? fallback;

/** "Design with Stitch": queues the ask; the worker hands it to Stitch. */
export async function requestStitchDesign(
  slug: string,
  _prev: StitchAskState,
  formData: FormData,
): Promise<StitchAskState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  const prompt = String(formData.get("prompt") ?? "")
    .trim()
    .slice(0, 2000);
  const rawBrand = String(formData.get("brand_id") ?? "");
  const { error } = await ctx.supabase.rpc("request_stitch_design", {
    p_tenant_id: ctx.tenant.id,
    p_brand_id: UUID.test(rawBrand) ? rawBrand : null,
    p_prompt: prompt,
  });
  if (error) return { error: said(error.message, "That couldn't be asked. Try again.") };
  revalidatePath(`/w/${slug}/social/emails`);
  return { asked: true };
}

export async function dismissStitchDesign(slug: string, id: string): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx || !UUID.test(id)) return;
  await ctx.supabase.rpc("dismiss_stitch_design", { p_tenant_id: ctx.tenant.id, p_design_id: id });
  revalidatePath(`/w/${slug}/social/emails`);
}

/** Keeps a design, as the browser converted it, as an email; then opens it. */
export async function keepStitchEmail(
  slug: string,
  designId: string,
  fixed: unknown,
  title: string,
): Promise<{ error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(designId)) return { error: "Design not found." };
  const email = parseFixedEmail(fixed);
  if (!email) return { error: "That design couldn't be brought across. Try asking Stitch again." };
  const { data, error } = await ctx.supabase.rpc("keep_stitch_email", {
    p_tenant_id: ctx.tenant.id,
    p_design_id: designId,
    p_fixed: email,
    p_title: String(title ?? "").slice(0, 160),
  });
  if (error || !data) return { error: said(error?.message ?? "", "That email couldn't be kept.") };
  revalidatePath(`/w/${slug}/social/emails`);
  redirect(`/w/${slug}/emails/${data as string}`);
}

/** Saves an email kept from a design. */
export async function saveFixedEmail(
  slug: string,
  id: string,
  fixed: unknown,
  title: string,
): Promise<{ error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(id)) return { error: "Email not found." };
  const email = parseFixedEmail(fixed);
  if (!email)
    return {
      error: "Something in this email isn't allowed (links and pictures must start https://).",
    };
  const { error } = await ctx.supabase.rpc("save_fixed_email", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: id,
    p_fixed: email,
    p_title: String(title ?? "").slice(0, 160),
  });
  if (error) return { error: said(error.message, "The email couldn't be saved.") };
  revalidatePath(`/w/${slug}/social/emails`);
  return {};
}
