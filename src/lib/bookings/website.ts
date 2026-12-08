import { z } from "zod";

/**
 * The business's own website (config "bookings" / "website"). A booking or
 * waitlist form on that site posts to our endpoints with `return_to`, the
 * page it came from; we send people back there only when its origin is one
 * the business listed here. Pure, so the address checks are tested alone.
 */
export const WEBSITE_KEY = "website";

/** "https://example.com": https, a plain host name, no path, user or odd port. */
export function websiteOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let text = value.trim();
  if (!text || text.length > 300) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)) return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export const websiteSchema = z.object({
  version: z.literal(1),
  /** Origins people may be sent back to, e.g. "https://example.com". */
  origins: z
    .array(
      z
        .string()
        .max(300)
        .refine((value) => websiteOrigin(value) === value, "An address like https://example.com"),
    )
    .max(5)
    .default([]),
});
export type Website = z.infer<typeof websiteSchema>;

export const DEFAULT_WEBSITE: Website = websiteSchema.parse({ version: 1 });

export function parseWebsite(body: unknown): Website {
  const parsed = websiteSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_WEBSITE;
}

/**
 * Reads what a person typed (one address per line, or separated by commas)
 * into origins. Returns the lines that weren't an https address too, so the
 * form can say which.
 */
export function originsFromText(text: string): { origins: string[]; bad: string[] } {
  const origins: string[] = [];
  const bad: string[] = [];
  for (const part of text.split(/[\n,]+/)) {
    const line = part.trim();
    if (!line) continue;
    // A trailing slash is how most people copy an address.
    const origin = websiteOrigin(line.replace(/\/+$/, ""));
    if (!origin) bad.push(line);
    else if (!origins.includes(origin)) origins.push(origin);
  }
  return { origins, bad };
}

/**
 * The page to send someone back to: `return_to` when it parses, is https and
 * its origin is exactly one the business listed, else null (and we behave as
 * if it wasn't sent). Its own query and fragment are dropped, so ours replace
 * them rather than add to them.
 */
export function allowedReturnTo(value: unknown, settings: Website): string | null {
  if (typeof value !== "string" || !value || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (!settings.origins.includes(url.origin)) return null;
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

/** `{return_to}?error=full`: the page's own address with only our words on it. */
export function returnToWith(page: string, query: Record<string, string>): string {
  return `${page}?${new URLSearchParams(query).toString()}`;
}
