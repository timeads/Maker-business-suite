import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfirmEmailInput } from "@/lib/email-list/confirm-email";
import type { SignupResult } from "@/lib/email-list/public-pages";
import { readConfirmToken } from "@/lib/email-list/tokens";

const SITE = "https://suite.example";
const ORIGIN = "https://tiernanalexander.com";
const PAGE = `${ORIGIN}/news`;
const TENANT = "0b6f5f7e-3b5e-4f62-9a55-6f1a2b3c4d5e";
const SUBSCRIBER = "7d0c2a7e-1f45-4c3b-8a3e-5b2c1d0e9f8a";
const SECRET = "s".repeat(40);

let origins: string[] = [];
let open = true;
let allowed = true;
let dayAllowed = true;
let signup: SignupResult = {
  ok: true,
  status: "check_email",
  subscriberId: SUBSCRIBER,
  send: true,
};
let sendOutcome: "sent" | "failed" = "sent";
const signups: { email: string; name: string; consentText: string }[] = [];
const sent: ConfirmEmailInput[] = [];
const limits: { ip: string; email: string }[] = [];

vi.mock("@/lib/site-url", () => ({ getSiteUrl: async () => SITE }));
vi.mock("@/lib/helpdesk/help-centre-server", () => ({
  visitorAddress: (h: Headers) => h.get("x-forwarded-for") ?? "",
}));
vi.mock("@/lib/bookings/server", () => ({
  getWebsite: async () => ({ version: 1, origins }),
}));
vi.mock("@/lib/email-list/confirm-email", () => ({
  sendConfirmEmail: async (input: ConfirmEmailInput) => {
    sent.push(input);
    return sendOutcome === "sent"
      ? { outcome: "sent", messageId: "m-1" }
      : { outcome: "failed", detail: "no" };
  },
}));
vi.mock("@/lib/email-list/public-pages", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/email-list/public-pages")>();
  return {
    ...real,
    listConfigured: () => true,
    findListWorkspace: async (slug: string) =>
      slug === "tiernan" && open ? { id: TENANT, name: "Tiernan", slug: "tiernan" } : null,
    confirmationAllowed: async () => dayAllowed,
    signupAllowed: async (_tenant: string, who: { ip: string; email: string }) => {
      limits.push(who);
      return allowed;
    },
    websiteSignup: async (_tenant: string, input: (typeof signups)[number]) => {
      signups.push(input);
      return signup;
    },
    senderSettings: async () => null,
  };
});

const { POST, OPTIONS } = await import("./route");

const before = process.env.EMAIL_LINK_SECRET;
afterAll(() => {
  process.env.EMAIL_LINK_SECRET = before;
});

async function post(
  fields: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Response> {
  const body = new URLSearchParams({
    workspace: "tiernan",
    email: "Sam@Example.com",
    name: "Sam Potter",
    website: "",
    ...fields,
  });
  return POST(
    new Request(`${SITE}/api/site/subscribe`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": "203.0.113.9",
        ...headers,
      },
      body,
    }),
  );
}

const json = (fields: Record<string, string>, origin = ORIGIN) =>
  post(fields, { accept: "application/json", origin });

beforeEach(() => {
  process.env.EMAIL_LINK_SECRET = SECRET;
  origins = [ORIGIN];
  open = true;
  allowed = true;
  dayAllowed = true;
  signup = { ok: true, status: "check_email", subscriberId: SUBSCRIBER, send: true };
  sendOutcome = "sent";
  signups.length = 0;
  sent.length = 0;
  limits.length = 0;
});

describe("the website's form, without JavaScript", () => {
  it("sends a confirmation and goes back to the page, keeping its fragment", async () => {
    const res = await post({ return_to: `${PAGE}?utm=x#signup` });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${PAGE}?notice=subscribe_check#signup`);
    expect(signups).toHaveLength(1);
    expect(signups[0].email).toBe("sam@example.com");
    expect(signups[0].name).toBe("Sam Potter");
    expect(signups[0].consentText).toMatch(
      /^Signed up on https:\/\/tiernanalexander\.com on \d{4}-\d{2}-\d{2}: asked for news by email\.$/,
    );
    expect(limits).toEqual([{ ip: "203.0.113.9", email: "sam@example.com" }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ workspaceName: "Tiernan", to: "sam@example.com" });
    const token = decodeURIComponent(sent[0].link.split("/subscribe/confirm/")[1]);
    expect(sent[0].link.startsWith(`${SITE}/subscribe/confirm/`)).toBe(true);
    expect(readConfirmToken(token, SECRET)).toEqual({
      ok: true,
      tenantId: TENANT,
      subscriberId: SUBSCRIBER,
    });
  });

  it("answers the same for someone already on the list, and sends nothing", async () => {
    signup = { ok: true, status: "subscribed", subscriberId: SUBSCRIBER, send: false };
    const res = await post({ return_to: PAGE });
    expect(res.headers.get("location")).toBe(`${PAGE}?notice=subscribe_check`);
    expect(sent).toHaveLength(0);
  });

  it("sends nothing past the workspace's daily cap, which only real sends count", async () => {
    dayAllowed = false;
    const res = await post({ return_to: PAGE });
    expect(res.headers.get("location")).toBe(`${PAGE}?error=failed`);
    expect(sent).toHaveLength(0);
  });

  it("doesn't email again when the database says not yet, but still says check your email", async () => {
    signup = { ok: true, status: "check_email", subscriberId: SUBSCRIBER, send: false };
    const res = await post({ return_to: PAGE });
    expect(res.headers.get("location")).toBe(`${PAGE}?notice=subscribe_check`);
    expect(sent).toHaveLength(0);
  });

  it("sends problems back to the page", async () => {
    expect((await post({ email: "nope", return_to: PAGE })).headers.get("location")).toBe(
      `${PAGE}?error=email`,
    );
    signup = { ok: false, error: "email" };
    expect((await post({ return_to: PAGE })).headers.get("location")).toBe(`${PAGE}?error=email`);
    signup = { ok: false, error: "failed" };
    expect((await post({ return_to: `${PAGE}#f` })).headers.get("location")).toBe(
      `${PAGE}?error=failed#f`,
    );
    signup = { ok: true, status: "check_email", subscriberId: SUBSCRIBER, send: true };
    sendOutcome = "failed";
    expect((await post({ return_to: PAGE })).headers.get("location")).toBe(`${PAGE}?error=failed`);
    allowed = false;
    expect((await post({ return_to: PAGE })).headers.get("location")).toBe(`${PAGE}?error=failed`);
  });

  it("uses our own page for a return_to that isn't listed, or none", async () => {
    const ours = `${SITE}/subscribe/thanks?notice=subscribe_check`;
    expect(
      (await post({ return_to: "https://elsewhere.example/news" })).headers.get("location"),
    ).toBe(ours);
    expect(
      (await post({ return_to: "http://tiernanalexander.com/news" })).headers.get("location"),
    ).toBe(ours);
    expect((await post({})).headers.get("location")).toBe(ours);
    expect(signups.at(-1)?.consentText).toMatch(/^Signed up on the website on /);
    expect((await post({ email: "" })).headers.get("location")).toBe(
      `${SITE}/subscribe/thanks?error=email`,
    );
  });

  it("refuses a workspace that doesn't exist or can't use Social", async () => {
    expect((await post({ workspace: "nobody", return_to: PAGE })).headers.get("location")).toBe(
      `${SITE}/subscribe/thanks?error=failed`,
    );
    open = false;
    expect((await post({ return_to: PAGE })).headers.get("location")).toBe(
      `${SITE}/subscribe/thanks?error=failed`,
    );
    expect(signups).toHaveLength(0);
  });

  it("tells a bot it worked and does nothing", async () => {
    const res = await post({ website: "https://spam.example", return_to: PAGE });
    expect(res.headers.get("location")).toBe(`${PAGE}?notice=subscribe_check`);
    expect(signups).toHaveLength(0);
    expect(limits).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("does nothing without the link secret", async () => {
    process.env.EMAIL_LINK_SECRET = "";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post({ return_to: PAGE });
    expect(res.headers.get("location")).toBe(`${PAGE}?error=failed`);
    expect(signups).toHaveLength(0);
    expect(error.mock.calls.flat().join(" ")).not.toContain(SECRET);
    error.mockRestore();
  });

  it("takes multipart forms too", async () => {
    const body = new FormData();
    body.set("workspace", "tiernan");
    body.set("email", "jo@example.com");
    body.set("return_to", PAGE);
    const res = await POST(new Request(`${SITE}/api/site/subscribe`, { method: "POST", body }));
    expect(res.headers.get("location")).toBe(`${PAGE}?notice=subscribe_check`);
    expect(signups[0]).toMatchObject({ email: "jo@example.com", name: "" });
  });
});

describe("the website's form, with fetch", () => {
  it("answers JSON with CORS for the business's own origin", async () => {
    const res = await json({});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "check_email" });
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("vary")).toBe("Origin");

    signup = { ok: true, status: "subscribed", subscriberId: SUBSCRIBER, send: false };
    expect(await (await json({})).json()).toEqual({ ok: true, status: "check_email" });
  });

  it("gives no CORS headers to another origin", async () => {
    const res = await json({}, "https://elsewhere.example");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("vary")).toBeNull();
  });

  it("names each problem", async () => {
    const email = await json({ email: "nope" });
    expect(email.status).toBe(400);
    expect(await email.json()).toEqual({ ok: false, error: "email" });
    allowed = false;
    const busy = await json({});
    expect(busy.status).toBe(429);
    expect(await busy.json()).toEqual({ ok: false, error: "busy" });
    allowed = true;
    signup = { ok: false, error: "failed" };
    expect(await (await json({})).json()).toEqual({ ok: false, error: "failed" });
    const none = await json({ workspace: "nobody" });
    expect(await none.json()).toEqual({ ok: false, error: "failed" });
    expect(none.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("tells a bot it worked", async () => {
    expect(await (await json({ website: "x" })).json()).toEqual({
      ok: true,
      status: "check_email",
    });
    expect(signups).toHaveLength(0);
  });

  it("takes a JSON body, naming the workspace in the address for the preflight", async () => {
    const pre = await OPTIONS(
      new Request(`${SITE}/api/site/subscribe?workspace=tiernan`, {
        method: "OPTIONS",
        headers: { origin: ORIGIN },
      }),
    );
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(pre.headers.get("access-control-allow-methods")).toContain("POST");

    const other = await OPTIONS(
      new Request(`${SITE}/api/site/subscribe?workspace=tiernan`, {
        method: "OPTIONS",
        headers: { origin: "https://elsewhere.example" },
      }),
    );
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    const nameless = await OPTIONS(
      new Request(`${SITE}/api/site/subscribe`, { method: "OPTIONS", headers: { origin: ORIGIN } }),
    );
    expect(nameless.headers.get("access-control-allow-origin")).toBeNull();

    const res = await POST(
      new Request(`${SITE}/api/site/subscribe?workspace=tiernan`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", origin: ORIGIN },
        body: JSON.stringify({ email: "kit@example.com" }),
      }),
    );
    expect(await res.json()).toEqual({ ok: true, status: "check_email" });
    expect(signups[0].email).toBe("kit@example.com");
  });
});
