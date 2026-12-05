import { describe, expect, it } from "vitest";
import { canReadLiveStock, LiveStockError, readLiveStock } from "./shop-live";

const token = { access_token: "made-up-token" };
type Answer = (body: { query: string; variables?: Record<string, unknown> }) => unknown;

function shop(answer: Answer) {
  const asked: { query: string; variables?: Record<string, unknown> }[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    asked.push(body);
    return new Response(JSON.stringify({ data: answer(body) }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, asked };
}

const oneLocation = (body: { query: string }) =>
  body.query.includes("locations")
    ? { locations: { nodes: [{ id: "gid://loc/1", isActive: true }] } }
    : null;

describe("reading the shop's live counts", () => {
  it("needs permission to read stock and locations", () => {
    expect(canReadLiveStock(["read_inventory", "read_locations"])).toBe(true);
    expect(canReadLiveStock(["read_inventory"])).toBe(false);
    expect(canReadLiveStock(null)).toBe(false);
  });

  it("reads 'available' at the one location, and no count for an untracked item", async () => {
    const { fetchImpl, asked } = shop(
      (body) =>
        oneLocation(body) ?? {
          nodes: [
            {
              id: "gid://inv/1",
              tracked: true,
              variant: { price: "12.50" },
              inventoryLevel: { quantities: [{ name: "available", quantity: 7 }] },
            },
            { id: "gid://inv/2", tracked: false, variant: { price: "3" }, inventoryLevel: null },
            null,
          ],
        },
    );
    const live = await readLiveStock(
      "made-up.myshopify.com",
      token,
      ["gid://inv/1", "gid://inv/2", "gid://inv/1", "not-a-gid"],
      fetchImpl,
    );
    expect(live.get("gid://inv/1")).toEqual({ available: 7, price: "12.50" });
    expect(live.get("gid://inv/2")).toEqual({ available: null, price: "3" });
    expect(asked[1].variables).toEqual({
      ids: ["gid://inv/1", "gid://inv/2"],
      locationId: "gid://loc/1",
    });
  });

  it("refuses to guess between two locations", async () => {
    const { fetchImpl } = shop(() => ({
      locations: {
        nodes: [
          { id: "gid://loc/1", isActive: true },
          { id: "gid://loc/2", isActive: true },
        ],
      },
    }));
    await expect(
      readLiveStock("made-up.myshopify.com", token, ["gid://inv/1"], fetchImpl),
    ).rejects.toBeInstanceOf(LiveStockError);
  });

  it("asks a hundred at a time", async () => {
    const { fetchImpl, asked } = shop((body) => oneLocation(body) ?? { nodes: [] });
    const ids = Array.from({ length: 150 }, (_, i) => `gid://inv/${i}`);
    await readLiveStock("made-up.myshopify.com", token, ids, fetchImpl);
    expect(asked.slice(1).map((b) => (b.variables?.ids as string[]).length)).toEqual([100, 50]);
  });
});
