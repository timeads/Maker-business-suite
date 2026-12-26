"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { MAX_IMPORT_ROWS, parseTags, type ImportAnswer } from "@/lib/email-list/csv";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

export type ListState = { error?: string; message?: string };

const OOPS = "Something went wrong. Try again in a moment.";
const ERRORS: Record<string, string> = {
  needs_consent: "Tick “They agreed to hear from you” first.",
  needs_consent_text: "Say where these people agreed to hear from you.",
  bad_email: "That doesn't look like an email address. Check it and try again.",
  they_stopped:
    "They unsubscribed, bounced or marked you as spam, so only they can sign up again. We keep them so they're never added back by mistake.",
  list_full: "Your list is at its limit of 100,000 people.",
  too_many_rows: `Bring up to ${MAX_IMPORT_ROWS.toLocaleString("en-US")} people across at a time.`,
  "Not found": "That person isn't on your list any more.",
};
const wordsFor = (error: { message: string }) => ERRORS[error.message] ?? OOPS;

/** The signed-in owner or admin of a workspace with Social, allowed to change its list. */
async function manager(slug: string) {
  const user = await requireUser(`/w/${slug}/social/emails/list`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: "We couldn't find that workspace." };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) {
    return { error: "Social isn't part of this workspace's plan right now." };
  }
  if (!canManage(ctx.role)) return { error: "Only owners and admins can change your list." };
  if (!entitlements.canWrite) {
    return {
      error: "This workspace is read-only because its plan has ended. Pick a plan to make changes.",
    };
  }
  return { tenantId: ctx.tenant.id, supabase: await createClient() };
}

const refresh = (slug: string) => revalidatePath(`/w/${slug}/social/emails/list`);

/** Adds one person by hand. The tick "They agreed to hear from you" is required. */
export async function addSubscriber(
  slug: string,
  _prev: ListState,
  formData: FormData,
): Promise<ListState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (formData.get("consent") !== "on") return { error: ERRORS.needs_consent };
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!email) return { error: "Add their email address." };
  const { error } = await ctx.supabase.rpc("add_list_subscriber", {
    p_tenant_id: ctx.tenantId,
    p_email: email.slice(0, 320),
    p_name: String(formData.get("name") ?? "")
      .trim()
      .slice(0, 120),
    p_tags: parseTags(String(formData.get("tags") ?? "")),
    p_consent: true,
  });
  if (error) return { error: wordsFor(error) };
  refresh(slug);
  return { message: `${email} is on your list.` };
}

const importSchema = z.object({
  rows: z
    .array(
      z.object({
        email: z.string().max(320),
        name: z.string().max(200),
        tags: z.array(z.string().max(60)).max(30),
        notes: z.string().max(500),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_ROWS),
  tags: z.array(z.string().max(60)).max(30),
  consent: z.boolean(),
  consentText: z.string().trim().max(300),
});
export type ImportInput = z.infer<typeof importSchema>;

/**
 * Brings people across from a spreadsheet read in the browser. With `dryRun`
 * nothing is written and the same counts come back, for the preview. Only new
 * people are added; nobody already on the list is changed, and nothing is sent.
 */
export async function importSubscribers(
  slug: string,
  input: ImportInput,
  dryRun: boolean,
): Promise<{ error: string } | { answer: ImportAnswer }> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error ?? OOPS };
  const parsed = importSchema.safeParse(input);
  if (!parsed.success)
    return { error: "We couldn't read that file. Save it as CSV and try again." };
  if (!parsed.data.consent) return { error: ERRORS.needs_consent };
  if (!parsed.data.consentText) return { error: ERRORS.needs_consent_text };
  const { data, error } = await ctx.supabase.rpc("import_list_subscribers", {
    p_tenant_id: ctx.tenantId,
    p_rows: parsed.data.rows.map((row) => ({ ...row, tags: parseTags(row.tags) })),
    p_tags: parseTags(parsed.data.tags),
    p_consent: true,
    p_consent_text: parsed.data.consentText,
    p_dry_run: dryRun,
  });
  if (error) return { error: wordsFor(error) };
  const answer = data as Partial<ImportAnswer> | null;
  if (!dryRun) refresh(slug);
  return {
    answer: {
      added: answer?.added ?? 0,
      unchanged: answer?.unchanged ?? 0,
      stopped: answer?.stopped ?? [],
      bad: answer?.bad ?? [],
      twice: answer?.twice ?? 0,
    },
  };
}

const idsSchema = z.array(z.string().uuid()).min(1).max(500);

/** Adds and takes off tags for the people ticked. */
export async function tagSubscribers(
  slug: string,
  ids: string[],
  add: string,
  remove: string,
): Promise<ListState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success) return { error: "Tick the people first." };
  const adding = parseTags(add);
  const removing = parseTags(remove);
  if (!adding.length && !removing.length) return { error: "Type a tag to add or take off." };
  const { data, error } = await ctx.supabase.rpc("tag_list_subscribers", {
    p_tenant_id: ctx.tenantId,
    p_ids: parsed.data,
    p_add: adding,
    p_remove: removing,
  });
  if (error) return { error: wordsFor(error) };
  refresh(slug);
  const count = typeof data === "number" ? data : parsed.data.length;
  return { message: `Tags changed for ${count} ${count === 1 ? "person" : "people"}.` };
}

/** Unsubscribes someone on their behalf (they asked by reply, say). */
export async function unsubscribeSubscriber(slug: string, id: string): Promise<ListState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!z.string().uuid().safeParse(id).success) return { error: ERRORS["Not found"] };
  const { error } = await ctx.supabase.rpc("unsubscribe_list_subscriber", {
    p_tenant_id: ctx.tenantId,
    p_id: id,
  });
  if (error) return { error: wordsFor(error) };
  refresh(slug);
  return { message: "Unsubscribed. They won't get emails from your list." };
}

/**
 * Takes someone off the list altogether. Refused for people who unsubscribed,
 * bounced or complained: we keep them so they're never added back by mistake.
 */
export async function removeSubscriber(slug: string, id: string): Promise<ListState> {
  const ctx = await manager(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!z.string().uuid().safeParse(id).success) return { error: ERRORS["Not found"] };
  const { error } = await ctx.supabase.rpc("remove_list_subscriber", {
    p_tenant_id: ctx.tenantId,
    p_id: id,
  });
  if (error) return { error: wordsFor(error) };
  refresh(slug);
  return { message: "Removed from your list." };
}
