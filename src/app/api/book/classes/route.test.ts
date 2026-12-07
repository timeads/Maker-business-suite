import { beforeEach, describe, expect, it, vi } from "vitest";

let configured = true;
let fail = false;
const asked: string[] = [];

vi.mock("@/lib/bookings/server", () => ({
  bookingsConfigured: () => configured,
  getClassFeed: async (slug: string) => {
    asked.push(slug);
    if (fail) throw new Error("database down");
    return slug === "tiernan" ? { found: true, classes: [] } : { found: false };
  },
}));

const { GET, OPTIONS } = await import("./route");

const get = (query: string) => GET(new Request(`https://suite.example/api/book/classes${query}`));

beforeEach(() => {
  configured = true;
  fail = false;
  asked.length = 0;
});

describe("the class list endpoint", () => {
  it("answers any origin, briefly cached", async () => {
    const res = await get("?workspace=tiernan");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: true, classes: [] });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("public, max-age=30, s-maxage=30");
    expect(asked).toEqual(["tiernan"]);
  });

  it("says found: false, with a 200, for a workspace it can't show", async () => {
    const res = await get("?workspace=nobody");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: false });
    expect(await (await get("")).json()).toEqual({ found: false });
  });

  it("says unavailable when bookings aren't set up or the read fails", async () => {
    configured = false;
    let res = await get("?workspace=tiernan");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    configured = true;
    fail = true;
    res = await get("?workspace=tiernan");
    expect(res.status).toBe(503);
  });

  it("answers the browser's preflight", () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
  });
});
