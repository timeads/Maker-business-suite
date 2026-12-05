import { ProviderHttpError } from "../connections/http";
import {
  ShopPermissionError,
  ShopSendError,
  shopGraphql,
} from "../connections/providers/shopify-fulfil";
import { ReconnectRequiredError, type Fetch, type TokenSet } from "../connections/types";

/**
 * What the Michaels connector asks of the shop for orders: find an order,
 * make one (the only write, asked once and never retried), make a customer
 * record for the buyer's name (best effort), and read an order's
 * fulfilments. Ported from TuftStock's `shopify.ts`, through the suite's one
 * way of asking the shop (`shopGraphql`).
 */

export type ShopOrderRef = {
  id: string;
  name: string;
  tags: string[];
  note: string | null;
  sourceIdentifier: string | null;
};

export type ShopFulfilment = {
  id: string;
  status: string;
  createdAt: string;
  trackingInfo: { company: string | null; number: string | null }[];
  lines: { sku: string | null; quantity: number }[];
};

/** The shop said no to a write: nothing was made, so it may be asked again. */
export class ShopRefusedError extends Error {}
/** No clear answer to a write: something may have been made. Never asked again by itself. */
export class ShopUnsureError extends Error {}

const FIND = `query MichaelsFind($q: String!) {
  orders(first: 10, query: $q) { nodes { id name tags note sourceIdentifier } }
}`;
const CREATE = `mutation MichaelsOrderCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) {
    order { id name }
    userErrors { field message }
  }
}`;
const CUSTOMER = `mutation MichaelsCustomer($input: CustomerInput!) {
  customerCreate(input: $input) { customer { id } userErrors { message } }
}`;
const FULFILMENTS = `query MichaelsFulfilments($id: ID!) {
  order(id: $id) {
    id
    fulfillments(first: 50) {
      id
      status
      createdAt
      trackingInfo(first: 5) { company number }
      fulfillmentLineItems(first: 100) { nodes { quantity lineItem { sku } } }
    }
  }
}`;

/** Which shop permissions each order job needs. */
export const canReadShopOrders = (scopes: unknown): boolean =>
  Array.isArray(scopes) && (scopes.includes("read_orders") || scopes.includes("write_orders"));
export const canCreateShopOrders = (scopes: unknown): boolean =>
  Array.isArray(scopes) && scopes.includes("write_orders");
export const canCreateShopCustomers = (scopes: unknown): boolean =>
  Array.isArray(scopes) && scopes.includes("write_customers");

/**
 * Sorts a failed write into "the shop said no" and "no clear answer". The
 * shop answering with its own refusal, a missing permission, a throttle or
 * any 4xx means the request didn't run; a 5xx, a timeout, a dropped
 * connection or an answer we couldn't read might have.
 */
export function writeOutcome(err: unknown): ShopRefusedError | ShopUnsureError | Error {
  if (err instanceof ShopRefusedError || err instanceof ShopUnsureError) return err;
  if (err instanceof ReconnectRequiredError) return err;
  if (err instanceof ShopPermissionError) {
    return new ShopRefusedError("Your shop hasn't given permission to make orders.");
  }
  if (err instanceof ShopSendError) return new ShopRefusedError(err.message);
  if (err instanceof ProviderHttpError && err.status >= 400 && err.status < 500) {
    return new ShopRefusedError(`Your shop answered ${err.status}.`);
  }
  return new ShopUnsureError(
    "We didn't hear back from your shop, so we can't tell whether the order was made.",
  );
}

export function createShopOrders(fetchImpl: Fetch = fetch) {
  const graphql = shopGraphql(fetchImpl);

  return {
    /** Free-text search for a Michaels order number; check each hit with isShopOrderFor. */
    async search(shop: string, token: TokenSet, orderNumber: string): Promise<ShopOrderRef[]> {
      // The order number as plain words, as TuftStock searches (proven on the owner's shop).
      const data = await graphql<{ orders: { nodes: ShopOrderRef[] } }>(shop, token, FIND, {
        q: orderNumber,
      });
      return data.orders?.nodes ?? [];
    },

    /** Makes the order. Asked once: a lost answer is ShopUnsureError, never a retry. */
    async create(
      shop: string,
      token: TokenSet,
      order: Record<string, unknown>,
      options: Record<string, unknown>,
    ): Promise<{ id: string; name: string }> {
      let data: {
        orderCreate: {
          order: { id: string; name: string } | null;
          userErrors: { field: string[] | null; message: string }[];
        } | null;
      };
      try {
        data = await graphql(shop, token, CREATE, { order, options });
      } catch (err) {
        throw writeOutcome(err);
      }
      const errors = data.orderCreate?.userErrors ?? [];
      if (errors.length > 0) {
        throw new ShopRefusedError(
          `Your shop turned it down: ${errors
            .map((e) => `${e.field?.join(".") ?? ""} ${e.message}`.trim())
            .join("; ")
            .slice(0, 300)}`,
        );
      }
      const made = data.orderCreate?.order;
      if (!made?.id) {
        throw new ShopUnsureError(
          "Your shop answered without saying which order it made. Look in your shop before trying again.",
        );
      }
      return made;
    },

    /** A customer record from the buyer's name only (Michaels shares no email). */
    async createCustomer(
      shop: string,
      token: TokenSet,
      buyer: { firstName: string | null; lastName: string | null },
    ): Promise<string> {
      const data = await graphql<{
        customerCreate: {
          customer: { id: string } | null;
          userErrors: { message: string }[];
        } | null;
      }>(shop, token, CUSTOMER, {
        input: {
          firstName: buyer.firstName ?? undefined,
          lastName: buyer.lastName ?? undefined,
          tags: ["Michaels"],
        },
      });
      const id = data.customerCreate?.customer?.id;
      if (!id) throw new ShopRefusedError("Your shop didn't make a customer record.");
      return id;
    },

    /** An order's fulfilments, with the SKUs each carried; null when the shop has no such order. */
    async fulfilments(
      shop: string,
      token: TokenSet,
      orderId: string,
    ): Promise<ShopFulfilment[] | null> {
      const data = await graphql<{
        order: {
          fulfillments: {
            id: string;
            status: string;
            createdAt: string;
            trackingInfo: { company: string | null; number: string | null }[];
            fulfillmentLineItems: {
              nodes: { quantity: number; lineItem: { sku: string | null } }[];
            };
          }[];
        } | null;
      }>(shop, token, FULFILMENTS, { id: orderId });
      if (!data.order) return null;
      return data.order.fulfillments.map((f) => ({
        id: f.id,
        status: f.status,
        createdAt: f.createdAt,
        trackingInfo: f.trackingInfo ?? [],
        lines: (f.fulfillmentLineItems?.nodes ?? []).map((n) => ({
          sku: n.lineItem?.sku ?? null,
          quantity: n.quantity,
        })),
      }));
    },
  };
}

export type ShopOrders = ReturnType<typeof createShopOrders>;
