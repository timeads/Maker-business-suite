import { beforeEach, describe, expect, it, vi } from "vitest";

const SITE = "https://suite.example";
const PAGE = "https://tiernanalexander.com/classes/intro-to-clay-2027-01-16";
const SESSION = "6f1b8d6e-4a54-4bb4-9b1e-2c2b7d5b0c11";

let origins: string[] = [];
let joins: boolean | "closed" = true;
const joined: unknown[] = [];

vi.mock("@/lib/site-url", () => ({ getSiteUrl: async () => SITE }));
vi.mock("@/lib/bookings/server", () => ({
  bookingsConfigured: () => true,
  getPublicWorkspace: async (slug: string) =>
    slug === "tiernan" ? { id: "t-1", name: "Tiernan", slug: "tiernan" } : null,
  getPublicService: async (_tenant: string, slug: string) =>
    slug === "intro-to-clay" ? { id: "s-1", kind: "workshop", slug: "intro-to-clay" } : null,
  getWebsite: async () => ({ version: 1, origins }),
  joinWaitlist: async (input: unknown) => {
    joined.push(input);
    return joins;
  },
}));

const { POST } = await import("./route");

const post = async (fields: Record<string, string>) => {
  const body = new FormData();
  const all = {
    workspace: "tiernan",
    service: "intro-to-clay",
    session: SESSION,
    name: "Sam Potter",
    email: "Sam@Example.com",
    website: "",
    ...fields,
  };
  for (const [key, value] of Object.entries(all)) body.set(key, value);
  const res = await POST(new Request(`${SITE}/api/book/waitlist`, { method: "POST", body }));
  return { status: res.status, location: res.headers.get("location") };
};

beforeEach(() => {
  origins = ["https://tiernanalexander.com"];
  joins = true;
  joined.length = 0;
});

describe("joining a waitlist from the business's own website", () => {
  it("goes back to the site's page with how it went", async () => {
    expect(await post({ return_to: `${PAGE}?old=1` })).toEqual({
      status: 303,
      location: `${PAGE}?notice=waitlisted`,
    });
    expect(joined).toEqual([
      {
        tenantId: "t-1",
        sessionId: SESSION,
        name: "Sam Potter",
        email: "sam@example.com",
        seats: 1,
      },
    ]);
    expect(await post({ email: "nope", return_to: PAGE })).toMatchObject({
      location: `${PAGE}?error=details`,
    });
    expect(await post({ session: "x", return_to: PAGE })).toMatchObject({
      location: `${PAGE}?error=details`,
    });
    expect(await post({ website: "bot", return_to: PAGE })).toMatchObject({
      location: `${PAGE}?error=failed`,
    });
    joins = false;
    expect(await post({ return_to: PAGE })).toMatchObject({ location: `${PAGE}?error=gone` });
    expect(await post({ service: "gone-now", return_to: PAGE })).toMatchObject({
      location: `${PAGE}?error=gone`,
    });
  });

  it("behaves exactly as before for a site that isn't listed, or no return_to at all", async () => {
    const ours = `${SITE}/book/tiernan/intro-to-clay`;
    expect(await post({ return_to: "https://elsewhere.example/x" })).toMatchObject({
      location: `${ours}?notice=waitlisted`,
    });
    expect(await post({ embed: "1" })).toMatchObject({
      location: `${ours}?notice=waitlisted&embed=1`,
    });
    expect(await post({ email: "nope" })).toMatchObject({
      location: `${ours}?error=details&waitlist=${SESSION}`,
    });
    origins = [];
    expect(await post({ website: "bot", return_to: PAGE })).toMatchObject({
      location: `${ours}?error=failed`,
    });
  });

  it("says plainly when online booking for the class has closed", async () => {
    joins = "closed";
    expect(await post({ return_to: PAGE })).toEqual({
      status: 303,
      location: `${PAGE}?error=closed`,
    });
    expect(await post({})).toMatchObject({
      location: `${SITE}/book/tiernan/intro-to-clay?error=closed`,
    });
    expect(await post({ embed: "1" })).toMatchObject({
      location: `${SITE}/book/tiernan/intro-to-clay?error=closed&embed=1`,
    });
  });
});
