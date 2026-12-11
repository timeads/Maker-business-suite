import { NextResponse } from "next/server";
import { followPublicLink } from "@/lib/social/links-server";

/**
 * A tap on a link of a public link page: counted, then on to the address the
 * workspace saved. Anything not on the published page is a plain 404, so
 * this can never send a visitor somewhere a stranger chose.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string; id: string }> },
) {
  const { slug, id } = await params;
  const target = process.env.SUPABASE_SECRET_KEY ? await followPublicLink(slug, id) : null;
  if (!target) {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return new NextResponse(null, {
    status: 302,
    headers: { Location: target, "Cache-Control": "no-store", "Referrer-Policy": "origin" },
  });
}
