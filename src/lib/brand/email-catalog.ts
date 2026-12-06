import type { EmailProduct } from "../design/email";
import { safeProductUrl } from "../bookings/upcoming";
import { shopPhotoAddress } from "../social/product-photos";

/**
 * The shop's own products, for an email Claude writes. The shop sync already
 * keeps every variant with its photo, price and page (`stock_items`); nothing
 * is fetched from a website. Claude is shown a short list of the items whose
 * words match what the person asked for, under references of ours (`P1`…),
 * and only ever answers with those references: every name, price, photo and
 * address in the email is the shop's own, never the model's.
 */

/** What the email needs of one shop variant, read as the member (no cost). */
export type CatalogRow = {
  external_id: string;
  title: string;
  variant_title: string | null;
  price: number | string | null;
  image_url: string | null;
  variant_image_url: string | null;
  product_url: string | null;
  product_status: string | null;
  hidden: boolean | null;
  tags: string[] | null;
};

export type CatalogItem = {
  ref: string;
  /** The product's name, with the option ("Dusty Rose") when it has one. */
  title: string;
  price: string;
  image: string;
  url: string;
};

/** How many items Claude is shown, and the most an email shows. */
export const CATALOG_SHOWN = 60;
export const CATALOG_MAX_PICKS = 8;

const SKIP = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "your",
  "our",
  "this",
  "that",
  "about",
  "email",
  "write",
  "new",
  "all",
  "some",
  "sale",
  "off",
  "week",
  "weekend",
  "month",
  "today",
  "tomorrow",
  "customers",
  "announce",
  "announcing",
]);

/** The telling words of a text, lowercased, with simple plurals folded ("yarns" is "yarn"). */
export function catalogWords(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9 ]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !SKIP.has(w) && !/^\d+$/.test(w))
        .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)),
    ),
  ];
}

const option = (variant: string | null) => {
  const v = (variant ?? "").trim();
  return v && v.toLowerCase() !== "default title" ? v : "";
};

/** A shop price in the workspace's currency, or "" when the shop gave none. */
export function priceWords(price: CatalogRow["price"], currency: string): string {
  const n = typeof price === "string" ? Number(price) : price;
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return "";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(n);
  } catch {
    return n.toFixed(2);
  }
}

/** The variant's own page: the product's page with the variant picked, when the shop's id allows it. */
export function variantUrl(productUrl: string, externalId: string): string {
  const url = new URL(productUrl);
  if (/^\d{1,20}$/.test(externalId)) url.searchParams.set("variant", externalId);
  return url.toString();
}

/**
 * The items worth showing Claude for this ask: active, on show, with a photo on the shop's image
 * servers and a page in the shop, ranked by how many of the ask's words their name and tags carry.
 * An item that matches nothing is left out, so an email about a workshop isn't handed the yarn.
 */
export function shortlistCatalog(
  rows: CatalogRow[],
  ask: string,
  currency: string,
  limit = CATALOG_SHOWN,
): CatalogItem[] {
  const wanted = catalogWords(ask);
  if (wanted.length === 0) return [];
  const scored: { score: number; item: Omit<CatalogItem, "ref"> }[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.hidden) continue;
    if (row.product_status && row.product_status.toLowerCase() !== "active") continue;
    const image = shopPhotoAddress(row.variant_image_url ?? row.image_url, 600);
    const page = safeProductUrl(row.product_url);
    if (!image || !page) continue;
    const name = option(row.variant_title);
    const title = (name ? `${row.title} – ${name}` : row.title).trim().slice(0, 120);
    if (!title || seen.has(title.toLowerCase())) continue;
    const words = new Set(catalogWords([row.title, name, ...(row.tags ?? [])].join(" ")));
    const score = wanted.filter((w) => words.has(w)).length;
    if (score === 0) continue;
    seen.add(title.toLowerCase());
    scored.push({
      score,
      item: {
        title,
        price: priceWords(row.price, currency),
        image,
        url: variantUrl(page, row.external_id),
      },
    });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s, i) => ({ ref: `P${i + 1}`, ...s.item }));
}

/** The catalogue as Claude reads it: references, names and prices only. */
export function catalogForPrompt(items: CatalogItem[]): string {
  return items.map((i) => `${i.ref}: ${i.title}${i.price ? ` (${i.price})` : ""}`).join("\n");
}

/**
 * The products Claude picked, kept only where the reference is one we gave, each once, at most
 * eight and an even number (they sit two to a row); one alone is shown as one.
 */
export function tidyPicks(
  picks: unknown,
  items: CatalogItem[],
  badges: unknown = [],
): EmailProduct[] {
  if (!Array.isArray(picks)) return [];
  const byRef = new Map(items.map((i) => [i.ref, i]));
  const chosen: CatalogItem[] = [];
  for (const raw of picks) {
    const item = byRef.get(
      String(raw ?? "")
        .trim()
        .toUpperCase(),
    );
    if (item && !chosen.includes(item)) chosen.push(item);
    if (chosen.length === CATALOG_MAX_PICKS) break;
  }
  const even = chosen.length > 1 && chosen.length % 2 ? chosen.slice(0, -1) : chosen;
  // A badge only for a product that was picked, cut to a few words.
  const badgeOf = new Map<string, string>();
  for (const b of Array.isArray(badges) ? badges : []) {
    const ref = String((b as { product?: unknown })?.product ?? "")
      .trim()
      .toUpperCase();
    const words = String((b as { badge?: unknown })?.badge ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .slice(0, 3)
      .join(" ")
      .slice(0, 24);
    if (ref && words) badgeOf.set(ref, words);
  }
  return even.map(({ ref, title, price, image, url }) => ({
    title,
    price,
    image,
    url,
    ...(badgeOf.get(ref) ? { badge: badgeOf.get(ref) } : {}),
  }));
}
