import { ProviderHttpError, requestJson } from "../http";
import { ReconnectRequiredError, type Fetch, type TokenSet } from "../types";
import { shopifyApiVersion } from "./shopify";

/**
 * The two things we ever change in the shop's stock: adding units someone
 * checked in to its count (only ever adds), and an item's cost, when an owner
 * or admin presses "Update these costs in your shop" (the owner's choice).
 */

export class StockWriteError extends Error {}
/**
 * The shop was asked to add the units and we never heard a clear answer (the
 * line dropped, or it answered with something we can't read). It may or may
 * not have added them, so this one is never offered to the shop again.
 */
export class StockWriteUnsureError extends StockWriteError {}
/**
 * The shop refused the whole request without running it (it answered with
 * errors and no data, as it does for a request it can't accept): nothing was
 * added, so it is a plain no, with the shop's own words kept.
 */
class ShopRefusedError extends StockWriteError {}

function refusalWords(errors: unknown): string {
  const first = Array.isArray(errors) ? (errors[0] as { message?: unknown } | undefined) : null;
  const words = typeof first?.message === "string" ? first.message.trim() : "";
  return words
    ? `The shop turned the request down: ${words}`.slice(0, 300)
    : "The shop turned the request down";
}

const LOCATIONS = `{ locations(first: 10) { nodes { id name isActive } } }`;
// The shop asks for a key with every change to a count (required since its
// 2026-04 version): the same key sent twice is one change, not two.
const ADJUST = `mutation Adjust($input: InventoryAdjustQuantitiesInput!, $key: String!) {
  inventoryAdjustQuantities(input: $input) @idempotent(key: $key) {
    userErrors { field message }
    inventoryAdjustmentGroup { createdAt }
  }
}`;

const SET_COST = `mutation SetCost($id: ID!, $input: InventoryItemInput!) {
  inventoryItemUpdate(id: $id, input: $input) {
    inventoryItem { id unitCost { amount } }
    userErrors { field message }
  }
}`;

/** Changing an item's cost needs only the inventory permission. */
export const canSetShopifyCosts = (scopes: unknown): boolean =>
  Array.isArray(scopes) && scopes.includes("write_inventory");

export const canWriteShopifyStock = (scopes: unknown): boolean =>
  Array.isArray(scopes) && scopes.includes("write_inventory") && scopes.includes("read_locations");

export function createShopifyStockWriter(fetchImpl: Fetch = fetch) {
  async function graphql<T>(shop: string, token: TokenSet, query: string, variables?: object) {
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
      if (!result.data) throw new ShopRefusedError(refusalWords(result.errors));
      if (result.errors) throw new StockWriteUnsureError(refusalWords(result.errors));
      return result.data;
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status === 401) {
        throw new ReconnectRequiredError("Shopify no longer accepts this store's access");
      }
      throw err;
    }
  }

  return {
    /**
     * Sets one inventory item's cost ("12.34"). Asking twice for the same cost
     * is the same as asking once, so any failure can simply be tried again.
     * Returns the cost the shop now has.
     */
    async setCost(
      shop: string,
      token: TokenSet,
      change: { inventoryItemId: string; cost: string },
    ): Promise<string | null> {
      if (!/^\d{1,7}\.\d{2}$/.test(change.cost)) throw new StockWriteError("That isn't a cost");
      const result = await graphql<{
        inventoryItemUpdate: {
          inventoryItem: { unitCost: { amount: string } | null } | null;
          userErrors: { message: string }[];
        } | null;
      }>(shop, token, SET_COST, {
        id: change.inventoryItemId,
        input: { cost: change.cost },
      });
      const answer = result.inventoryItemUpdate;
      if (!answer) throw new StockWriteError("The shop didn't say whether it changed the cost");
      if (answer.userErrors.length > 0) {
        throw new StockWriteError(
          answer.userErrors
            .map((e) => e.message)
            .join("; ")
            .slice(0, 300),
        );
      }
      return answer.inventoryItem?.unitCost?.amount ?? null;
    },

    /**
     * Adds `delta` units to one inventory item at the shop's main location.
     * `key` names this one try. Anything thrown before the shop is asked, and
     * a plain "no" from the shop, is a StockWriteError (nothing was added);
     * an unclear answer to the change itself is a StockWriteUnsureError.
     */
    async add(
      shop: string,
      token: TokenSet,
      change: { inventoryItemId: string; delta: number; reference: string; key: string },
    ): Promise<void> {
      if (!(change.delta > 0)) throw new StockWriteError("Only arrivals are added to the shop");
      const places = await graphql<{
        locations: { nodes: { id: string; name: string; isActive: boolean }[] };
      }>(shop, token, LOCATIONS);
      const active = places.locations.nodes.filter((place) => place.isActive);
      if (active.length === 0) throw new StockWriteError("The shop has no active location");
      if (active.length > 1) {
        // Guessing which shelf it went on would put the count wrong somewhere.
        throw new StockWriteError(
          "The shop keeps stock in more than one place, so add this delivery there by hand",
        );
      }
      let result: { inventoryAdjustQuantities: { userErrors: { message: string }[] } | null };
      try {
        result = await graphql(shop, token, ADJUST, {
          key: change.key,
          input: {
            reason: "received",
            name: "available",
            referenceDocumentUri: change.reference,
            changes: [
              {
                // Shopify asks every change (since 2026-04) whether to check
                // the count first. An arrival only adds, and the key above
                // already stops it counting twice, so no check: null says so.
                changeFromQuantity: null,
                delta: change.delta,
                inventoryItemId: change.inventoryItemId,
                locationId: active[0].id,
              },
            ],
          },
        });
      } catch (err) {
        // Signed out, or a request refused whole, means the shop did nothing.
        // Anything else: we can't know.
        if (err instanceof ReconnectRequiredError || err instanceof ShopRefusedError) throw err;
        throw new StockWriteUnsureError(
          `We couldn't tell whether your shop added it (${
            err instanceof Error ? err.message : "no answer"
          })`.slice(0, 300),
        );
      }
      if (!result.inventoryAdjustQuantities) {
        throw new StockWriteUnsureError("We couldn't tell whether your shop added it");
      }
      const errors = result.inventoryAdjustQuantities.userErrors;
      if (errors.length > 0) {
        throw new StockWriteError(
          errors
            .map((e) => e.message)
            .join("; ")
            .slice(0, 300),
        );
      }
    },
  };
}
