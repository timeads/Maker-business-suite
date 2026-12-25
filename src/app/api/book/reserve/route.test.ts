import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReserveInput, ReserveResult } from "@/lib/bookings/server";

const SITE = "https://suite.example";
const PAGE = "https://tiernanalexander.com/classes/intro-to-clay-2027-01-16";
const SESSION = "6f1b8d6e-4a54-4bb4-9b1e-2c2b7d5b0c11";

let origins: string[] = [];
let result: ReserveResult = { ok: true, redirectTo: `${SITE}/booking/manage/abc?new=1` };
let required = false;
const reserved: ReserveInput[] = [];
const websiteReads: string[] = [];

vi.mock("@/lib/site-url", () => ({ getSiteUrl: async () => SITE }));
vi.mock("@/lib/bookings/server", () => ({
  bookingsConfigured: () => true,
  getPublicWorkspace: async (slug: string) =>
    slug === "tiernan"
      ? { id: "t-1", name: "Tiernan", slug: "tiernan", timezone: "UTC", currency: "usd" }
      : null,
  getPublicService: async (_tenant: string, slug: string) =>
    slug === "intro-to-clay"
      ? { id: "s-1", kind: "workshop", slug: "intro-to-clay", price_cents: 16500 }
      : null,
  getWebsite: async (tenantId: string) => {
    websiteReads.push(tenantId);
    return { version: 1, origins };
  },
  getBookingForm: async () => ({
    version: 1,
    questions: required ? [{ id: "q1", label: "Allergies", required: true }] : [],
  }),
  getTextOffer: async () => ({ asked: false }),
  reserve: async (input: ReserveInput) => {
    reserved.push(input);
    return result;
  },
}));

const { POST } = await import("./route");

const post = async (fields: Record<string, string>) => {
  const body = new FormData();
  const all = {
    workspace: "tiernan",
    service: "intro-to-clay",
    session: SESSION,
    seats: "2",
    name: "Sam Potter",
    email: "sam@example.com",
    website: "",
    ...fields,
  };
  for (const [key, value] of Object.entries(all)) body.set(key, value);
  const res = await POST(new Request(`${SITE}/api/book/reserve`, { method: "POST", body }));
  return { status: res.status, location: res.headers.get("location") };
};

beforeEach(() => {
  origins = ["https://tiernanalexander.com"];
  result = { ok: true, redirectTo: `${SITE}/booking/manage/abc?new=1` };
  required = false;
  reserved.length = 0;
  websiteReads.length = 0;
});

describe("booking from the business's own website", () => {
  it("sends each problem back to the site's page, replacing its query", async () => {
    expect(await post({ name: "", return_to: PAGE })).toEqual({
      status: 303,
      location: `${PAGE}?error=details`,
    });
    expect(await post({ website: "bot", return_to: `${PAGE}?utm=x#book` })).toMatchObject({
      location: `${PAGE}?error=failed`,
    });
    expect(await post({ session: "nope", return_to: PAGE })).toMatchObject({
      location: `${PAGE}?error=gone`,
    });
    expect(await post({ service: "gone-now", return_to: PAGE })).toMatchObject({
      location: `${PAGE}?error=gone`,
    });
    required = true;
    expect(await post({ return_to: PAGE })).toMatchObject({ location: `${PAGE}?error=details` });
    required = false;
    for (const reason of ["full", "taken", "gone", "payments_off", "failed"] as const) {
      result = { ok: false, reason };
      expect(await post({ return_to: PAGE })).toMatchObject({
        location: `${PAGE}?error=${reason}`,
      });
    }
  });

  it("hands the page to reserve for Stripe's cancel link, and keeps the success path ours", async () => {
    result = { ok: true, redirectTo: "https://checkout.stripe.com/c/pay/cs_test" };
    expect(await post({ return_to: `${PAGE}?x=1` })).toMatchObject({
      location: "https://checkout.stripe.com/c/pay/cs_test",
    });
    expect(reserved[0]).toMatchObject({ sessionId: SESSION, seats: 2, returnTo: PAGE });
  });

  it("behaves exactly as before for a site that isn't listed, or no return_to at all", async () => {
    const ours = `${SITE}/book/tiernan/intro-to-clay?error=details`;
    expect(await post({ name: "", return_to: "https://elsewhere.example/classes/x" })).toEqual({
      status: 303,
      location: ours,
    });
    expect(await post({ name: "", return_to: "http://tiernanalexander.com/x" })).toMatchObject({
      location: ours,
    });
    expect(await post({ name: "", return_to: "::not a url::" })).toMatchObject({ location: ours });
    origins = [];
    expect(await post({ name: "", return_to: PAGE })).toMatchObject({ location: ours });
    expect(await post({ service: "gone-now", return_to: PAGE })).toMatchObject({
      location: `${SITE}/book/tiernan`,
    });

    websiteReads.length = 0;
    expect(await post({ name: "" })).toMatchObject({ location: ours });
    await post({});
    expect(reserved.at(-1)?.returnTo).toBeNull();
    // Without return_to the website setting is never even read.
    expect(websiteReads).toEqual([]);
  });

  it("can't use return_to for an unknown workspace", async () => {
    expect(await post({ workspace: "nobody", return_to: PAGE })).toMatchObject({
      location: `${SITE}/`,
    });
  });

  it("sends a refusal for a class whose online booking has closed back like any other", async () => {
    result = { ok: false, reason: "closed" };
    expect(await post({ return_to: PAGE })).toEqual({
      status: 303,
      location: `${PAGE}?error=closed`,
    });
    expect(await post({})).toMatchObject({
      location: `${SITE}/book/tiernan/intro-to-clay?error=closed`,
    });
  });
});
