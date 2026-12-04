import type { SupabaseClient } from "@supabase/supabase-js";
import { withTenant } from "../../supabase/admin";
import { shiftDay } from "../../stock/engine/closures";
import { loadIncomingForItems, type RestockRow } from "../../stock/restock";
import { dayWords } from "./orders";

/**
 * "When will this be back?" in website chat. Only with the chat setting
 * `stock_answers` switched on by an owner or admin, only in a workspace with
 * Stock, and only when the shopper's words ask about stock (`asksAboutStock`).
 * The items are the ones on the page the shopper is looking at, else the ones
 * their words name (`matchChatItems`); what Claude reads about each is only
 * whether it is in stock and, if not, roughly when more is expected, from the
 * business's own orders on their way (`loadIncomingForItems`, the same rule
 * the help desk uses). Never a count, a supplier, a cost, an order reference
 * or a date already passed. Read from what the sync and the orders already
 * hold, naming the workspace through `withTenant`; no call to the shop.
 */

export type ChatStockItem = {
  name: string;
  inStock: boolean;
  /** Not in stock and more is coming: when, in words, or null when nobody knows (or it's late). */
  expected: string | null;
  /** More is coming at all. */
  onItsWay: boolean;
  /** More has arrived and is being checked in. */
  arriving: boolean;
};

export const MAX_STOCK_ITEMS = 8;

const STOCK_WORDS =
  /\b(in[- ]?stock|out[- ]of[- ]stock|back[- ]?in|restock|re-stock|sold[- ]?out|available|availability|back[- ]?order|pre[- ]?order|when (will|is|are|do|does|can)\b.{0,60}\b(back|arrive|available|come|coming|ship|get|restock)|come back|coming back|have any|any left|run out|ran out)/i;

/** Whether the shopper's words ask about having something. Pure. */
export function asksAboutStock(words: string): boolean {
  return STOCK_WORDS.test(words);
}

const STOP = new Set(
  "the and for you your with this that are was were when will back have has any can get got does what which there their them they its it's from into about also just more some size color colour stock again".split(
    " ",
  ),
);

const tokens = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word))
      .filter((word) => word.length >= 3 && !STOP.has(word)),
  );

/** "/products/<handle>" of an address, lower case, or null. */
export function productHandle(address: string | null | undefined): string | null {
  if (!address) return null;
  const match = /\/products\/([^/?#]+)/i.exec(address);
  return match ? decodeURIComponent(match[1]).toLowerCase() : null;
}

export type ChatItemRow = {
  id: string;
  title: string;
  variant_title: string | null;
  sku: string | null;
  on_hand: number;
  product_url: string | null;
};

/**
 * Which items a chat is about: those on the product page the shopper is on,
 * else those whose name shares the most words with what they wrote (at least
 * two, or the whole name when it is one word). At most `MAX_STOCK_ITEMS`. Pure.
 */
export function matchChatItems(
  items: ChatItemRow[],
  words: string,
  page: string | null,
): ChatItemRow[] {
  const handle = productHandle(page);
  if (handle) {
    const onPage = items.filter((item) => productHandle(item.product_url) === handle);
    if (onPage.length > 0) return onPage.slice(0, MAX_STOCK_ITEMS);
  }
  const said = tokens(words);
  if (said.size === 0) return [];
  const scored = items
    .map((item) => {
      const name = tokens(`${item.title} ${item.variant_title ?? ""}`);
      const title = tokens(item.title);
      let shared = 0;
      for (const word of name) if (said.has(word)) shared += 1;
      const sku = item.sku?.trim().toLowerCase();
      if (sku && sku.length >= 3 && words.toLowerCase().includes(sku)) shared += 3;
      const enough = shared >= 2 || (title.size === 1 && shared === 1);
      return { item, shared: enough ? shared : 0 };
    })
    .filter((entry) => entry.shared > 0);
  if (scored.length === 0) return [];
  const best = Math.max(...scored.map((entry) => entry.shared));
  return scored
    .filter((entry) => entry.shared === best)
    .map((entry) => entry.item)
    .slice(0, MAX_STOCK_ITEMS);
}

const nameOf = (item: Pick<ChatItemRow, "title" | "variant_title">) =>
  item.variant_title && item.variant_title !== "Default Title"
    ? `${item.title} (${item.variant_title})`
    : item.title;

/** What Claude may say about each item. Pure; `today` is YYYY-MM-DD on the workspace's clocks. */
export function chatStockFrom(
  items: ChatItemRow[],
  incoming: Map<string, RestockRow>,
  opts: { today: string; bufferDays: number; timeZone: string },
): ChatStockItem[] {
  return items.map((item) => {
    const inStock = item.on_hand > 0;
    const more = incoming.get(item.id) ?? null;
    const arriving = more?.stage === "arrived";
    // A date already passed is no answer to give a shopper; nor is a guess.
    const day =
      !inStock && more && !arriving && more.expected && !more.late
        ? shiftDay(more.expected, opts.bufferDays)
        : null;
    return {
      name: nameOf(item).slice(0, 160),
      inStock,
      expected: day && day >= opts.today ? dayWords(`${day}T12:00:00Z`, "UTC") : null,
      onItsWay: !inStock && Boolean(more),
      arriving: !inStock && arriving,
    };
  });
}

const PAGE = 1000;
const MAX_ROWS = 6000;

/** The items a chat asks about, with what may be said of them; [] when none match. */
export async function loadChatStock(
  admin: SupabaseClient,
  tenantId: string,
  input: {
    words: string;
    page: string | null;
    today: string;
    bufferDays: number;
    timeZone: string;
  },
): Promise<ChatStockItem[]> {
  return withTenant(
    tenantId,
    async (scope) => {
      const rows: ChatItemRow[] = [];
      for (let from = 0; from < MAX_ROWS; from += PAGE) {
        const { data, error } = await scope
          .select("stock_items", "id, title, variant_title, sku, on_hand, product_url")
          .eq("hidden", false)
          .eq("tracked", true)
          .or("product_status.is.null,product_status.eq.ACTIVE")
          .order("id")
          .range(from, from + PAGE - 1);
        if (error) throw new Error(`stock not read: ${error.message}`);
        const page = (data ?? []) as unknown as ChatItemRow[];
        rows.push(...page);
        if (page.length < PAGE) break;
      }
      const items = matchChatItems(rows, input.words, input.page);
      if (items.length === 0) return [];
      const incoming = await loadIncomingForItems(
        scope.select,
        items.map((item) => ({
          id: item.id,
          name: nameOf(item),
          sku: item.sku,
          onHand: item.on_hand,
        })),
        input.today,
      );
      return chatStockFrom(items, incoming, input);
    },
    admin,
  );
}
