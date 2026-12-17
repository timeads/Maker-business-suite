import { getSiteContent, siteContentConfigured } from "@/lib/website/server";

// Read by a business's own static website when it builds (docs/website-tool.md,
// "The contract"): the published words and pictures, which anyone can see on
// that site anyway, so this answers any origin. Published answers are cached a
// minute at the edge and in the browser; a draft (asked for with the workspace's
// draft token) and every error are never cached.
const CORS = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };
const PUBLISHED = { ...CORS, "Cache-Control": "public, max-age=60, s-maxage=60" };
const NO_STORE = { ...CORS, "Cache-Control": "no-store" };

const unavailable = () =>
  new Response(JSON.stringify({ error: "unavailable" }), { status: 503, headers: NO_STORE });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const slug = params.get("workspace") ?? "";
  const token = params.get("draft") || null;
  if (!siteContentConfigured()) return unavailable();
  try {
    const answer = await getSiteContent(slug, token);
    // Anything asked with a draft token is the preview's: never cached, right token or not.
    const headers = token || (answer.found && answer.draft) ? NO_STORE : PUBLISHED;
    return new Response(JSON.stringify(answer), { status: 200, headers });
  } catch (err) {
    console.error(`Site content failed: ${err instanceof Error ? err.message : "unknown"}`);
    return unavailable();
  }
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...PUBLISHED, "Access-Control-Allow-Methods": "GET, OPTIONS" },
  });
}
