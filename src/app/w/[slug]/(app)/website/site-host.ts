/** "yourname.com" from the live address, for showing addresses on the site. */
export function siteHost(liveUrl: string | null): string {
  if (!liveUrl) return "yourname.com";
  try {
    return new URL(liveUrl).host || "yourname.com";
  } catch {
    return "yourname.com";
  }
}
