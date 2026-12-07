import { bookingsConfigured, getClassFeed } from "@/lib/bookings/server";

// Read by a business's own website: once when the site is built, for its
// class pages, and again from the visitor's browser for places left. So this
// answers any origin, and says only what our booking page shows anyway
// (workshops, dates, prices, places left), nothing about anyone booked.
// Kept short everywhere: half a minute at the edge, in the browser and on the
// server, so places left stay close to the truth.
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "public, max-age=30, s-maxage=30",
  "Content-Type": "application/json",
};

const unavailable = () =>
  new Response(JSON.stringify({ error: "unavailable" }), {
    status: 503,
    headers: { ...HEADERS, "Cache-Control": "no-store" },
  });

export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get("workspace") ?? "";
  if (!bookingsConfigured()) return unavailable();
  try {
    const answer = await getClassFeed(slug);
    return new Response(JSON.stringify(answer), { status: 200, headers: HEADERS });
  } catch (err) {
    console.error(`Class list failed: ${err instanceof Error ? err.message : "unknown"}`);
    return unavailable();
  }
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...HEADERS, "Access-Control-Allow-Methods": "GET, OPTIONS" },
  });
}
