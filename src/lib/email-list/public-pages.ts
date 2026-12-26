import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { returnToWith } from "../bookings/website";
import { moduleOpen } from "../module-access";
import { getAdminClient, withTenant } from "../supabase/admin";
import { linkSecret, readConfirmToken, readUnsubscribeToken } from "./tokens";

/**
 * The public side of "Your list": the website's sign-up form
 * (/api/site/subscribe), the confirmation link (/subscribe/confirm/[token])
 * and the unsubscribe links (/unsubscribe/[token], /api/list/unsubscribe/[token]).
 * Those pages have no database access of their own; everything goes through
 * the service-role helpers here, each naming the workspace, or reading it
 * from a signed link.
 */

export const listConfigured = () => Boolean(process.env.SUPABASE_SECRET_KEY);

/** The token test emails carry: its links lead somewhere friendly and do nothing. */
export const TEST_TOKEN = "test";

/** "#form" from "https://example.com/news?x=1#form"; "" when there is none. */
export function fragmentOf(address: string): string {
  try {
    const hash = new URL(address).hash;
    return hash.length > 1 ? hash : "";
  } catch {
    return "";
  }
}

/**
 * `{page}?{query}#{fragment}`: our words on the page's own address, keeping
 * the fragment the form's `return_to` had (so a long page lands back on its
 * form). `allowedReturnTo` drops the query and fragment; this puts the
 * fragment back after our query.
 */
export function returnToKeepingFragment(
  page: string,
  query: Record<string, string>,
  original: string,
): string {
  return `${returnToWith(page, query)}${fragmentOf(original)}`;
}

export type ListWorkspace = { id: string; name: string; slug: string };

/**
 * The workspace behind a sign-up form, or null when there's none, its Social
 * tool is closed, or it can't send yet. Sign-ups wait for the workspace's own
 * verified domain, so every confirmation email comes from that domain and
 * never from ours.
 */
export async function findListWorkspace(
  slug: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<ListWorkspace | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const { data } = await admin
    .from("tenants")
    .select("id, name, slug")
    .eq("slug", slug)
    .maybeSingle();
  const tenant = data as ListWorkspace | null;
  if (!tenant) return null;
  if (!(await moduleOpen(tenant.id, "social", admin))) return null;
  const { data: problem, error } = await admin.rpc("email_sending_problem", {
    p_tenant_id: tenant.id,
  });
  return !error && problem === null ? tenant : null;
}

/**
 * The visitor's address as our host's edge saw it: the LAST entry of
 * X-Forwarded-For, which the edge appends (earlier entries are whatever the
 * visitor sent). Empty when there's none.
 */
export const trustedVisitor = (headers: { get(name: string): string | null }): string =>
  (headers.get("x-forwarded-for") ?? "").split(",").pop()?.trim().slice(0, 60) ||
  (headers.get("x-real-ip") ?? "").trim().slice(0, 60);

/** A workspace's name, for the confirm page. */
async function workspaceName(tenantId: string, admin: SupabaseClient): Promise<string | null> {
  const { data } = await admin.from("tenants").select("name").eq("id", tenantId).maybeSingle();
  const name = (data as { name?: unknown } | null)?.name;
  return typeof name === "string" ? name : null;
}

/** How many sign-ups one visitor, and one address, may make. */
export const SIGNUP_LIMITS = {
  ip: { kind: "list_signup_ip", limit: 10, seconds: 3600 },
  email: { kind: "list_signup_email", limit: 5, seconds: 3600 },
  // However many visitors: a form can't be used to mail the world.
  workspace: { kind: "list_signup_day", limit: 500, seconds: 86400 },
} as const;

/** A fingerprint for the counter (sha256, hex): never the raw address. */
export const limitKey = (tenantId: string, value: string) =>
  createHash("sha256").update(`${tenantId}|${value.trim().toLowerCase()}`).digest("hex");

/** One rate-limit counter; false when over, or when the count can't be kept. */
async function within(
  admin: SupabaseClient,
  tenantId: string,
  rule: { kind: string; limit: number; seconds: number },
  value: string,
): Promise<boolean> {
  const { data, error } = await admin.rpc("help_centre_allow", {
    p_tenant_id: tenantId,
    p_kind: rule.kind,
    p_key: limitKey(tenantId, value),
    p_limit: rule.limit,
    p_seconds: rule.seconds,
  });
  return !error && data === true;
}

/**
 * Whether this sign-up is within the limits, per visitor address (when the
 * proxy in front of us told us one) and per email. If the count can't be
 * kept the answer is no: a public form never runs unmetered. The
 * workspace's daily cap is NOT counted here, so one busy visitor can't use
 * it up for everyone: see `confirmationAllowed`.
 */
export async function signupAllowed(
  tenantId: string,
  who: { ip: string; email: string },
  admin: SupabaseClient = getAdminClient(),
): Promise<boolean> {
  if (who.ip && !(await within(admin, tenantId, SIGNUP_LIMITS.ip, who.ip))) return false;
  return within(admin, tenantId, SIGNUP_LIMITS.email, who.email);
}

/** The workspace's daily cap, counted only when a confirmation email is really about to go. */
export function confirmationAllowed(
  tenantId: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<boolean> {
  return within(admin, tenantId, SIGNUP_LIMITS.workspace, "all");
}

export type SignupResult =
  | { ok: true; status: "check_email" | "subscribed"; subscriberId: string; send: boolean }
  | { ok: false; error: "email" | "failed" };

/** `list_website_signup`: adds a pending person (or finds them) and says whether to email now. */
export async function websiteSignup(
  tenantId: string,
  input: { email: string; name: string; consentText: string },
  admin: SupabaseClient = getAdminClient(),
): Promise<SignupResult> {
  const { data, error } = await admin.rpc("list_website_signup", {
    p_tenant_id: tenantId,
    p_email: input.email,
    p_name: input.name,
    p_consent_text: input.consentText,
  });
  if (error) {
    if (error.code === "22023") return { ok: false, error: "email" };
    console.error(`List sign-up failed (${error.code ?? "no code"})`);
    return { ok: false, error: "failed" };
  }
  const row = data as { status?: unknown; subscriber_id?: unknown; send?: unknown } | null;
  if (
    (row?.status !== "check_email" && row?.status !== "subscribed") ||
    typeof row.subscriber_id !== "string"
  ) {
    return { ok: false, error: "failed" };
  }
  return { ok: true, status: row.status, subscriberId: row.subscriber_id, send: row.send === true };
}

/** The sender settings the confirmation email needs. */
export type SenderSettings = {
  sender_name: string;
  sender_email: string;
  reply_to: string;
  domain: string;
  dkim_verified: boolean;
  return_path_verified: boolean;
};

export async function senderSettings(tenantId: string): Promise<SenderSettings | null> {
  return withTenant(tenantId, async (scope) => {
    const { data } = await scope
      .select(
        "email_list_settings",
        "sender_name, sender_email, reply_to, domain, dkim_verified, return_path_verified",
      )
      .maybeSingle();
    return (data as SenderSettings | null) ?? null;
  });
}

// ---------------------------------------------------------------------------
// The links
// ---------------------------------------------------------------------------

/** Says in the server's log that the links can't be read here. Never the secret. */
function noSecret(): void {
  console.error("Email list links aren't working: EMAIL_LINK_SECRET isn't set (32+ characters).");
}

/** The secret, or null (logged) when the links can't work on this server. */
function readySecret(): string | null {
  const secret = linkSecret();
  if (!secret) noSecret();
  return secret && listConfigured() ? secret : null;
}

export type ConfirmOutcome =
  "confirmed" | "already" | "gone" | "expired" | "bad" | "off" | "failed";

/** The click on "Yes, add me": checks the link, then puts the person on the list. */
export async function confirmByToken(
  token: string,
  admin?: SupabaseClient,
): Promise<ConfirmOutcome> {
  const secret = readySecret();
  if (!secret) return "off";
  const read = readConfirmToken(token, secret);
  if (!read.ok) return read.reason;
  const { data, error } = await (admin ?? getAdminClient()).rpc("list_confirm_subscriber", {
    p_tenant_id: read.tenantId,
    p_subscriber_id: read.subscriberId,
  });
  if (error) {
    console.error(`List confirmation failed (${error.code ?? "no code"})`);
    return "failed";
  }
  return data === "confirmed" || data === "already" || data === "gone" ? data : "failed";
}

export type ConfirmLink =
  { kind: "ok"; name: string } | { kind: "off" } | { kind: "bad" } | { kind: "expired" };

/** What the confirm page shows before anything is done. */
export async function readConfirmLink(token: string, admin?: SupabaseClient): Promise<ConfirmLink> {
  const secret = readySecret();
  if (!secret) return { kind: "off" };
  const read = readConfirmToken(token, secret);
  if (!read.ok) return { kind: read.reason };
  const name = await workspaceName(read.tenantId, admin ?? getAdminClient());
  return name ? { kind: "ok", name } : { kind: "bad" };
}

export type UnsubscribeLink =
  | { kind: "test" }
  | { kind: "off" }
  | { kind: "bad" }
  | { kind: "ok"; workspace: string; unsubscribed: boolean };

/** What the unsubscribe page shows: the workspace's name and whether it's already done. */
export async function readUnsubscribeLink(
  token: string,
  admin?: SupabaseClient,
): Promise<UnsubscribeLink> {
  if (token === TEST_TOKEN) return { kind: "test" };
  const secret = readySecret();
  if (!secret) return { kind: "off" };
  const sendId = readUnsubscribeToken(token, secret);
  if (!sendId) return { kind: "bad" };
  const { data, error } = await (admin ?? getAdminClient()).rpc("list_unsubscribe_info", {
    p_send_id: sendId,
  });
  if (error) {
    console.error(`Unsubscribe page couldn't read its email (${error.code ?? "no code"})`);
    return { kind: "off" };
  }
  const info = data as { workspace?: unknown; unsubscribed?: unknown } | null;
  if (!info || typeof info.workspace !== "string") return { kind: "bad" };
  return { kind: "ok", workspace: info.workspace, unsubscribed: info.unsubscribed === true };
}

export type UnsubscribeOutcome = "done" | "test" | "gone" | "bad" | "off" | "failed";

/** Unsubscribes the address a campaign email went to. Safe to repeat. */
export async function unsubscribeByToken(
  token: string,
  admin?: SupabaseClient,
): Promise<UnsubscribeOutcome> {
  if (token === TEST_TOKEN) return "test";
  const secret = readySecret();
  if (!secret) return "off";
  const sendId = readUnsubscribeToken(token, secret);
  if (!sendId) return "bad";
  const { data, error } = await (admin ?? getAdminClient()).rpc("list_unsubscribe_send", {
    p_send_id: sendId,
  });
  if (error) {
    console.error(`Unsubscribe failed (${error.code ?? "no code"})`);
    return "failed";
  }
  return data === true ? "done" : "gone";
}
