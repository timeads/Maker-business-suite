import { NextResponse } from "next/server";
import { unsubscribeByToken } from "@/lib/email-list/public-pages";
import { unsubscribePageUrl } from "@/lib/email-list/tokens";
import { getSiteUrl } from "@/lib/site-url";

/**
 * The List-Unsubscribe address in every campaign email. A mail app's
 * "Unsubscribe" button POSTs here (RFC 8058, body "List-Unsubscribe=One-Click";
 * any POST with a good link counts) and gets a plain 200, no redirect. A
 * person who opens the address in a browser is sent to the page, which asks
 * before doing anything.
 */

type Params = { params: Promise<{ token: string }> };

const plain = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

export async function POST(_request: Request, { params }: Params) {
  const { token } = await params;
  switch (await unsubscribeByToken(token)) {
    case "done":
      return plain("You're unsubscribed.", 200);
    case "test":
      return plain("This is a test email, so there's nothing to unsubscribe from.", 200);
    case "gone":
      return plain("We couldn't find this email.", 404);
    case "bad":
      return plain("This link isn't one of ours.", 400);
    default:
      return plain("This link isn't working right now. Please try again later.", 503);
  }
}

export async function GET(_request: Request, { params }: Params) {
  const { token } = await params;
  return NextResponse.redirect(unsubscribePageUrl(await getSiteUrl(), token), 303);
}
