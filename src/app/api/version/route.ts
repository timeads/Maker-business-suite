import { APP_VERSION } from "@/lib/app-version/version";

/** The build this server runs, for open pages to compare with their own. Nothing secret. */
export function GET() {
  return Response.json(
    { version: APP_VERSION },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
