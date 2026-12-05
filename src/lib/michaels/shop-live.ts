import { ProviderHttpError, requestJson } from "../connections/http";
import { shopifyApiVersion } from "../connections/providers/shopify";
import { ReconnectRequiredError, type Fetch, type TokenSet } from "../connections/types";
import type { LiveFigures } from "./send";

/**
 * Reads the shop's own count ("available") and price for the items Michaels
 * sells, live, right before stock goes to Michaels: the count the last shop
 * sync stored is too old to sell against. Reads only. The location is the
 * shop's one active location; a shop that keeps stock in more than one place
 * is refused rather than guessed at (the same rule as checking deliveries in).
 */

export class LiveStockError extends Error {}

/** The shop permissions a live read needs. */
export const canReadLiveStock = (scopes: unknown): boolean =>
  Array.isArray(scopes) && scopes.includes("read_inventory") && scopes.includes("read_locations");

const LOCATIONS = `{ locations(first: 10) { nodes { id isActive } } }`;
const LEVELS = `query MichaelsLive($ids: [ID!]!, $locationId: ID!) {
  nodes(ids: $ids) {
    ... on InventoryItem {
      id
      tracked
      variant { price }
      inventoryLevel(locationId: $locationId) {
        quantities(names: ["available"]) { name quantity }
      }
    }
  }
}`;

type LevelNode = {
  id: string;
  tracked: boolean;
  variant: { price: string } | null;
  inventoryLevel: { quantities: { name: string; quantity: number }[] } | null;
} | null;

export async function readLiveStock(
  shop: string,
  token: TokenSet,
  inventoryItemIds: string[],
  fetchImpl: Fetch = fetch,
): Promise<Map<string, LiveFigures>> {
  async function graphql<T>(query: string, variables?: object): Promise<T> {
    try {
      const result = await requestJson<{ data?: T; errors?: unknown }>(
        fetchImpl,
        "Shopify",
        `https://${shop}/admin/api/${shopifyApiVersion()}/graphql.json`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": token.access_token,
          },
          body: JSON.stringify({ query, variables }),
        },
      );
      if (result.errors || !result.data) {
        throw new LiveStockError("Your shop wouldn't share its stock counts just now");
      }
      return result.data;
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status === 401) {
        throw new ReconnectRequiredError("Shopify no longer accepts this store's access");
      }
      throw err;
    }
  }

  const out = new Map<string, LiveFigures>();
  const ids = [...new Set(inventoryItemIds.filter((id) => id.startsWith("gid://")))];
  if (ids.length === 0) return out;

  const places = await graphql<{ locations: { nodes: { id: string; isActive: boolean }[] } }>(
    LOCATIONS,
  );
  const active = places.locations.nodes.filter((p) => p.isActive);
  if (active.length === 0) throw new LiveStockError("Your shop has no active location");
  if (active.length > 1) {
    throw new LiveStockError(
      "Your shop keeps stock in more than one place, so we can't tell which count to send to Michaels",
    );
  }
  const locationId = active[0].id;

  for (let i = 0; i < ids.length; i += 100) {
    const data = await graphql<{ nodes: LevelNode[] }>(LEVELS, {
      ids: ids.slice(i, i + 100),
      locationId,
    });
    for (const node of data.nodes ?? []) {
      if (!node?.id) continue;
      const q = node.tracked
        ? node.inventoryLevel?.quantities.find((x) => x.name === "available")
        : undefined;
      out.set(node.id, {
        available: q && Number.isFinite(q.quantity) ? q.quantity : null,
        price: node.variant?.price ?? null,
      });
    }
  }
  return out;
}
