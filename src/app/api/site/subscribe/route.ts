import { NextResponse } from "next/server";
import { getWebsite } from "@/lib/bookings/server";
import { allowedReturnTo } from "@/lib/bookings/website";
import { sendConfirmEmail } from "@/lib/email-list/confirm-email";
import {
  findListWorkspace,
  listConfigured,
  returnToKeepingFragment,
  senderSettings,
  confirmationAllowed,
  signupAllowed,
  trustedVisitor,
  websiteSignup,
} from "@/lib/email-list/public-pages";
import { confirmToken, confirmUrl, linkSecret } from "@/lib/email-list/tokens";
import { getSiteUrl } from "@/lib/site-url";
import { emailSchema } from "@/lib/validation";

/**
 * The newsletter form on the business's own website posts here (a contract
 * with that site; see docs/email-list.md). Fields: `workspace` (slug),
 * `email`, optional `name`, `return_to` (the page's address) and `website`,
 * a honeypot that must be empty.
 *
 * Without JavaScript the answer is a 303 back to `return_to` (only when its
 * origin is one the business listed under Settings → Bookings → Your
 * website, the same list booking forms use) with `?notice=subscribe_check`,
 * `?error=email` or `?error=failed`, keeping its `#fragment`; otherwise to
 * our own /subscribe/thanks. (`?notice=subscribed` is part of the contract
 * but never sent: see below.)
 *
 * With `Accept: application/json` the answer is
 * `{ ok: true, status: "check_email" }` or
 * `{ ok: false, error: "email" | "failed" | "busy" }`, with CORS headers only
 * for the business's own origins.
 *
 * Always "check_email", whoever it is: the form never says whether an
 * address is on the list. A new or pending person (or one who stopped) gets
 * a confirmation email, at most three in all; someone already subscribed
 * gets nothing.
 */

type Outcome =
  { ok: true; status: "check_email" } | { ok: false; error: "email" | "failed" | "busy" };

const ERROR_STATUS = { email: 400, busy: 429, failed: 503 } as const;

function corsHeaders(origin: string | null, origins: string[]): Record<string, string> {
  if (!origin || !origins.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

async function readFields(request: Request): Promise<(name: string) => string> {
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const text = await request.text();
      const body = text.length <= 10_000 ? (JSON.parse(text) as unknown) : null;
      const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
      return (name) => (typeof record[name] === "string" ? (record[name] as string) : "");
    }
    const form = await request.formData();
    return (name) => {
      const value = form.get(name);
      return typeof value === "string" ? value : "";
    };
  } catch {
    return () => "";
  }
}

/** Preflight, for a site that posts with fetch and a JSON body. Names the workspace in the query. */
export async function OPTIONS(request: Request) {
  const slug = new URL(request.url).searchParams.get("workspace") ?? "";
  let cors: Record<string, string> = {};
  if (listConfigured() && slug) {
    try {
      const tenant = await findListWorkspace(slug);
      if (tenant)
        cors = corsHeaders(request.headers.get("origin"), (await getWebsite(tenant.id)).origins);
    } catch {
      cors = {};
    }
  }
  return new Response(null, { status: 204, headers: cors });
}

export async function POST(request: Request) {
  const site = await getSiteUrl();
  const wantsJson = (request.headers.get("accept") ?? "").includes("application/json");
  const origin = request.headers.get("origin");
  const field = await readFields(request);
  const slug = field("workspace") || (new URL(request.url).searchParams.get("workspace") ?? "");
  const rawReturnTo = field("return_to");

  let cors: Record<string, string> = {};
  let returnTo: string | null = null;

  const answer = (outcome: Outcome) => {
    if (wantsJson) {
      return new Response(JSON.stringify(outcome), {
        status: outcome.ok ? 200 : ERROR_STATUS[outcome.error],
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    const query: Record<string, string> = outcome.ok
      ? { notice: "subscribe_check" }
      : { error: outcome.error === "email" ? "email" : "failed" };
    const to = returnTo
      ? returnToKeepingFragment(returnTo, query, rawReturnTo)
      : `${site}/subscribe/thanks?${new URLSearchParams(query).toString()}`;
    return NextResponse.redirect(to, 303);
  };

  if (!listConfigured()) return answer({ ok: false, error: "failed" });
  let tenant;
  try {
    tenant = await findListWorkspace(slug);
    if (tenant) {
      const website = await getWebsite(tenant.id);
      cors = corsHeaders(origin, website.origins);
      returnTo = rawReturnTo ? allowedReturnTo(rawReturnTo, website) : null;
    }
  } catch {
    return answer({ ok: false, error: "failed" });
  }
  if (!tenant) return answer({ ok: false, error: "failed" });

  // Bots fill in every field they find; tell them it worked and do nothing.
  if (field("website")) return answer({ ok: true, status: "check_email" });

  const parsed = emailSchema.safeParse(field("email"));
  if (!parsed.success || parsed.data.length > 254) return answer({ ok: false, error: "email" });
  const email = parsed.data;
  const name = field("name").replace(/\s+/g, " ").trim().slice(0, 120);

  const secret = linkSecret();
  if (!secret) {
    console.error("List sign-up refused: EMAIL_LINK_SECRET isn't set (32+ characters).");
    return answer({ ok: false, error: "failed" });
  }

  try {
    if (!(await signupAllowed(tenant.id, { ip: trustedVisitor(request.headers), email }))) {
      return answer({ ok: false, error: "busy" });
    }

    const where = returnTo ? new URL(returnTo).origin : "the website";
    const today = new Date().toISOString().slice(0, 10);
    const result = await websiteSignup(tenant.id, {
      email,
      name,
      consentText: `Signed up on ${where} on ${today}: asked for news by email.`,
    });
    if (!result.ok) return answer(result);

    if (result.send) {
      if (!(await confirmationAllowed(tenant.id))) return answer({ ok: false, error: "busy" });
      const sent = await sendConfirmEmail({
        workspaceName: tenant.name,
        sender: await senderSettings(tenant.id),
        to: email,
        link: confirmUrl(site, confirmToken(tenant.id, result.subscriberId, secret)),
      });
      if (sent.outcome === "failed" || sent.outcome === "retry") {
        console.error(`List confirmation email not sent: ${sent.detail}`);
        return answer({ ok: false, error: "failed" });
      }
    }
    // Always the same answer, whether or not they were on the list already:
    // the form never tells anyone who is on it.
    return answer({ ok: true, status: "check_email" });
  } catch (error) {
    console.error("List sign-up failed", error instanceof Error ? error.message : error);
    return answer({ ok: false, error: "failed" });
  }
}
