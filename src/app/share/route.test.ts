import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ getUser: async () => null }));
vi.mock("@/lib/entitlements", () => ({ getEntitlements: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ getAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/tenants", () => ({ listMyTenants: async () => [] }));

import { GET, POST } from "./route";

describe("the phone's Share menu", () => {
  // Behind the host's proxy the request names the server's inside address.
  const inside = "https://localhost:8080/share";

  it("sends the phone on to a relative address, never the server's inside one", async () => {
    const opened = GET(new Request(inside));
    expect(opened.status).toBe(303);
    expect(opened.headers.get("Location")).toBe("/app");

    const signedOut = await POST(new Request(inside, { method: "POST" }));
    expect(signedOut.headers.get("Location")).toBe("/login?next=/app");
  });
});
