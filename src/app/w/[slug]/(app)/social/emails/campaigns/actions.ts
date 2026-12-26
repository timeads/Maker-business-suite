"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { audienceSchema, type Audience } from "@/lib/email-list/audience";
import { campaignContent, loadClassDates, type ClassDate } from "@/lib/email-list/render";
import { zonedToUtc } from "@/lib/email-list/schedule-time";
import { replyAddress, sendTest, type TestSettings } from "@/lib/email-list/test-send";
import { getEntitlements } from "@/lib/entitlements";
import { getSiteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import { SETTINGS_COLUMNS, setupSteps, type SetupSteps } from "./shared";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_ACCESS = "Social isn't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const MANAGERS_ONLY = "Only owners and admins can send to your list.";

/** What the database's refusals mean, in plain words. */
const REFUSALS: Record<string, string> = {
  no_sender: "Add the address your emails come from first (Settings → Social → Sending email).",
  domain_unverified: "Your sending domain isn't verified yet (Settings → Social → Sending email).",
  no_address: "Add your postal mailing address first (Settings → Social → Sending email).",
  in_the_past: "That time has already passed. Pick a time later on.",
  too_far: "Campaigns can be scheduled up to a year ahead.",
  not_a_draft: "This campaign has already been scheduled or sent.",
  already_started: "It has already started sending, so it can't be canceled now.",
  bad_audience: "That group of people can't be found any more. Pick another.",
  needs_subject: "Give it a subject line.",
  bad_html: "This email is too big to send. Try taking some of it out.",
  too_many_campaigns: "This workspace has made a great many campaigns. Ask us to make room.",
  request_changed:
    "This was changed after you first pressed send. Close this and press Send… again to start fresh.",
};

function refusal(message: string | undefined): string {
  const key = Object.keys(REFUSALS).find((k) => (message ?? "").includes(k));
  return key ? REFUSALS[key] : "That didn't work. Please try again in a moment.";
}

type Ctx = {
  user: Awaited<ReturnType<typeof requireUser>>;
  tenant: NonNullable<Awaited<ReturnType<typeof getTenantContext>>>["tenant"];
  supabase: Awaited<ReturnType<typeof createClient>>;
};

async function context(
  slug: string,
  opts: { write?: boolean } = {},
): Promise<{ error: string } | Ctx> {
  const user = await requireUser(`/w/${slug}/social/emails/campaigns`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS };
  if (opts.write) {
    if (!entitlements.canWrite) return { error: READ_ONLY };
    if (!canManage(ctx.role)) return { error: MANAGERS_ONLY };
  }
  return { user, tenant: ctx.tenant, supabase: await createClient() };
}

async function readSettings(ctx: Ctx): Promise<TestSettings | null> {
  const { data } = await ctx.supabase
    .from("email_list_settings")
    .select(SETTINGS_COLUMNS)
    .eq("tenant_id", ctx.tenant.id)
    .maybeSingle();
  return (data as TestSettings | null) ?? null;
}

async function readProblem(ctx: Ctx): Promise<string | null> {
  const { data, error } = await ctx.supabase.rpc("email_sending_problem", {
    p_tenant_id: ctx.tenant.id,
  });
  if (error) return "unknown";
  return (data as string | null) ?? null;
}

async function readContent(ctx: Ctx, emailId: string) {
  if (!UUID.test(emailId)) return null;
  const { data } = await ctx.supabase
    .from("emails")
    .select("id, title, doc, fixed")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", emailId)
    .maybeSingle();
  if (!data) return null;
  const row = data as { title: string; doc: unknown; fixed: unknown };
  return campaignContent(row);
}

export type SendSetup = {
  subject: string;
  previewText: string;
  /** Null when sending is ready; otherwise the first thing to do. */
  problem: string | null;
  steps: SetupSteps;
  /** "Name <address>" or "" when no sender yet. */
  from: string;
  replyTo: string;
  timezone: string;
  classDates: ClassDate[];
  tags: string[];
};

/** Everything the Send dialog needs when it opens. */
export async function prepareSend(
  slug: string,
  emailId: string,
): Promise<{ error: string } | { setup: SendSetup }> {
  const ctx = await context(slug, { write: true });
  if ("error" in ctx) return { error: ctx.error };
  const content = await readContent(ctx, emailId);
  if (!content) return { error: "This email can't be found, or can't be drawn." };
  const [settings, problem, classDates, tagRows] = await Promise.all([
    readSettings(ctx),
    readProblem(ctx),
    loadClassDates(ctx.supabase, ctx.tenant.id, ctx.tenant.timezone),
    ctx.supabase.rpc("email_list_tags", { p_tenant_id: ctx.tenant.id, p_subscribed_only: true }),
  ]);
  const tags = new Set<string>();
  for (const row of (tagRows.data ?? []) as { tag: string }[]) tags.add(row.tag);
  const senderName = settings?.sender_name.trim() || ctx.tenant.name;
  return {
    setup: {
      subject: content.subject,
      previewText: content.previewText,
      problem,
      steps: setupSteps(settings, problem),
      from: settings?.sender_email ? `${senderName} <${settings.sender_email}>` : "",
      replyTo: settings ? replyAddress(settings) : "",
      timezone: ctx.tenant.timezone,
      classDates,
      tags: [...tags].sort((a, b) => a.localeCompare(b)).slice(0, 200),
    },
  };
}

/** The live count: how many people an audience is right now. */
export async function countAudience(
  slug: string,
  raw: unknown,
): Promise<{ error: string } | { count: number }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const audience = audienceSchema.safeParse(raw);
  if (!audience.success) return { error: "Pick who it goes to." };
  const { data, error } = await ctx.supabase.rpc("email_audience_count", {
    p_tenant_id: ctx.tenant.id,
    p_audience: audience.data,
  });
  if (error) return { error: refusal(error.message) };
  return { count: Number(data ?? 0) };
}

export type SendInput = {
  emailId: string;
  /** The draft made by an earlier press that didn't go through, to reuse. */
  campaignId?: string | null;
  /** Made when the dialog opens: the same press again finds its campaign. */
  requestKey?: string | null;
  subject: string;
  previewText: string;
  audience: Audience;
  when: { kind: "now" } | { kind: "later"; date: string; time: string };
};

function readInput(raw: SendInput): { error: string } | { input: SendInput } {
  const audience = audienceSchema.safeParse(raw?.audience);
  if (!audience.success) return { error: "Pick who it goes to." };
  const subject = String(raw?.subject ?? "").trim();
  if (!subject) return { error: "Give it a subject line." };
  if (subject.length > 200) return { error: "Keep the subject under 200 characters." };
  const previewText = String(raw?.previewText ?? "").trim();
  if (previewText.length > 200) return { error: "Keep the preview text under 200 characters." };
  const when =
    raw?.when?.kind === "later"
      ? { kind: "later" as const, date: String(raw.when.date), time: String(raw.when.time) }
      : { kind: "now" as const };
  return {
    input: {
      emailId: String(raw?.emailId ?? ""),
      campaignId: raw?.campaignId && UUID.test(raw.campaignId) ? raw.campaignId : null,
      requestKey: raw?.requestKey && UUID.test(raw.requestKey) ? raw.requestKey : null,
      subject,
      previewText,
      audience: audience.data,
      when,
    },
  };
}

/**
 * "Send now" / "Schedule", after the person confirmed the number: saves the
 * campaign (a copy of the email as it is now) and schedules it in one press.
 * When scheduling is refused the draft is kept and its id handed back, so
 * the next press reuses it rather than making another.
 */
export async function sendCampaign(
  slug: string,
  raw: SendInput,
): Promise<{ error: string; campaignId?: string } | { id: string }> {
  const ctx = await context(slug, { write: true });
  if ("error" in ctx) return { error: ctx.error };
  const read = readInput(raw);
  if ("error" in read) return { error: read.error };
  const { input } = read;
  let at: string | null = null;
  if (input.when.kind === "later") {
    const moment = zonedToUtc(input.when.date, input.when.time, ctx.tenant.timezone);
    if (!moment) return { error: "Pick a date and a time." };
    at = moment.iso;
  }
  const content = await readContent(ctx, input.emailId);
  if (!content) return { error: "This email can't be found, or can't be drawn." };
  const { data: id, error: saveError } = await ctx.supabase.rpc("save_email_campaign", {
    p_tenant_id: ctx.tenant.id,
    p_campaign_id: input.campaignId ?? null,
    p_email_id: input.emailId,
    p_subject: input.subject,
    p_preview_text: input.previewText,
    p_audience: input.audience,
    p_html: content.html,
    p_request_key: input.requestKey ?? null,
  });
  // Already on its way from an earlier press whose answer was lost: done.
  const onItsWay = async (campaignId: string) => {
    const { data } = await ctx.supabase
      .from("email_campaigns")
      .select("status")
      .eq("tenant_id", ctx.tenant.id)
      .eq("id", campaignId)
      .maybeSingle();
    const status = (data as { status?: string } | null)?.status;
    return status === "scheduled" || status === "sending" || status === "sent";
  };
  if (saveError?.message.includes("not_a_draft") && input.campaignId) {
    if (await onItsWay(input.campaignId)) return { id: input.campaignId };
  }
  if (saveError || typeof id !== "string") return { error: refusal(saveError?.message) };
  const { error } = await ctx.supabase.rpc("schedule_email_campaign", {
    p_tenant_id: ctx.tenant.id,
    p_campaign_id: id,
    p_at: at,
  });
  revalidatePath(`/w/${slug}/social/emails/campaigns`);
  if (error?.message.includes("not_a_draft") && (await onItsWay(id))) return { id };
  if (error) return { error: refusal(error.message), campaignId: id };
  return { id };
}

/** "Send yourself a test": only ever to the signed-in person. */
export async function sendTestEmail(
  slug: string,
  raw: Pick<SendInput, "emailId" | "subject" | "previewText" | "audience">,
): Promise<{ ok: boolean; words: string }> {
  const ctx = await context(slug, { write: true });
  if ("error" in ctx) return { ok: false, words: ctx.error };
  const subject = String(raw?.subject ?? "").trim();
  if (!subject) return { ok: false, words: "Give it a subject line first." };
  const content = await readContent(ctx, String(raw?.emailId ?? ""));
  if (!content) return { ok: false, words: "This email can't be found, or can't be drawn." };
  const audience = audienceSchema.safeParse(raw?.audience);
  return sendTest({
    html: content.html,
    subject: subject.slice(0, 200),
    previewText: String(raw?.previewText ?? "")
      .trim()
      .slice(0, 200),
    classNews: audience.success && audience.data.kind === "session",
    workspaceName: ctx.tenant.name,
    settings: await readSettings(ctx),
    to: ctx.user.email ?? "",
    site: await getSiteUrl(),
  });
}

/** Cancels a draft or a scheduled campaign that hasn't started. */
export async function cancelCampaign(slug: string, id: string): Promise<{ error?: string }> {
  const ctx = await context(slug, { write: true });
  if ("error" in ctx) return { error: ctx.error };
  if (!UUID.test(id)) return { error: "This campaign can't be found." };
  const { error } = await ctx.supabase.rpc("cancel_email_campaign", {
    p_tenant_id: ctx.tenant.id,
    p_campaign_id: id,
  });
  if (error) return { error: refusal(error.message) };
  revalidatePath(`/w/${slug}/social/emails/campaigns`);
  revalidatePath(`/w/${slug}/social/emails/campaigns/${id}`);
  return {};
}
