import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UnsubscribeOutcome } from "@/lib/email-list/public-pages";

const SITE = "https://suite.example";
let outcome: UnsubscribeOutcome = "done";
const tokens: string[] = [];

vi.mock("@/lib/site-url", () => ({ getSiteUrl: async () => SITE }));
vi.mock("@/lib/email-list/public-pages", () => ({
  unsubscribeByToken: async (token: string) => {
    tokens.push(token);
    return token === "test" ? "test" : outcome;
  },
}));

const { GET, POST } = await import("./route");

const params = (token: string) => ({ params: Promise.resolve({ token }) });
const oneClick = (token: string) =>
  POST(
    new Request(`${SITE}/api/list/unsubscribe/${token}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    }),
    params(token),
  );

beforeEach(() => {
  outcome = "done";
  tokens.length = 0;
});

describe("one-click unsubscribe", () => {
  it("unsubscribes on POST and answers 200 with no redirect", async () => {
    const res = await oneClick("u.abc.sig");
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(tokens).toEqual(["u.abc.sig"]);
  });

  it("answers 200 for a test email, doing nothing", async () => {
    const res = await oneClick("test");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("This is a test email, so there's nothing to unsubscribe from.");
  });

  it("refuses a bad link, and says when it can't work", async () => {
    outcome = "bad";
    expect((await oneClick("u.x.y")).status).toBe(400);
    outcome = "gone";
    expect((await oneClick("u.x.y")).status).toBe(404);
    outcome = "off";
    expect((await oneClick("u.x.y")).status).toBe(503);
    outcome = "failed";
    expect((await oneClick("u.x.y")).status).toBe(503);
  });

  it("sends a browser's GET to the page without unsubscribing", async () => {
    const res = await GET(
      new Request(`${SITE}/api/list/unsubscribe/u.abc.sig`),
      params("u.abc.sig"),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${SITE}/unsubscribe/u.abc.sig`);
    expect(tokens).toHaveLength(0);
  });
});
