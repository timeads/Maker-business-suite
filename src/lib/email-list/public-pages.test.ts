import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirmByToken,
  fragmentOf,
  limitKey,
  readUnsubscribeLink,
  returnToKeepingFragment,
  signupAllowed,
  unsubscribeByToken,
  websiteSignup,
} from "./public-pages";
import { confirmToken, unsubscribeToken } from "./tokens";

vi.mock("../module-access", () => ({ moduleOpen: async () => true }));

const SECRET = "k".repeat(40);
const TENANT = "0b6f5f7e-3b5e-4f62-9a55-6f1a2b3c4d5e";
const SUBSCRIBER = "7d0c2a7e-1f45-4c3b-8a3e-5b2c1d0e9f8a";
const SEND = "3c9e1a2b-4d5f-4a6b-8c7d-9e0f1a2b3c4d";

type Call = { fn: string; args: Record<string, unknown> };
function fakeAdmin(answers: Record<string, { data?: unknown; error?: { code?: string } | null }>) {
  const calls: Call[] = [];
  const admin = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      const answer = answers[fn] ?? { data: null };
      return { data: answer.data ?? null, error: answer.error ?? null };
    },
  } as unknown as SupabaseClient;
  return { admin, calls };
}

const env = { secret: process.env.EMAIL_LINK_SECRET, key: process.env.SUPABASE_SECRET_KEY };
beforeEach(() => {
  process.env.EMAIL_LINK_SECRET = SECRET;
  process.env.SUPABASE_SECRET_KEY = "service";
});
afterAll(() => {
  process.env.EMAIL_LINK_SECRET = env.secret;
  process.env.SUPABASE_SECRET_KEY = env.key;
});

describe("returnToKeepingFragment", () => {
  const page = "https://example.com/news";
  it("puts our query before the page's own fragment", () => {
    expect(returnToKeepingFragment(page, { notice: "subscribed" }, `${page}?utm=1#signup`)).toBe(
      `${page}?notice=subscribed#signup`,
    );
  });
  it("adds nothing when there's no fragment, or an empty one", () => {
    expect(returnToKeepingFragment(page, { error: "email" }, page)).toBe(`${page}?error=email`);
    expect(returnToKeepingFragment(page, { error: "email" }, `${page}#`)).toBe(
      `${page}?error=email`,
    );
  });
  it("keeps an encoded fragment as it was, and ignores an address that won't parse", () => {
    expect(fragmentOf("https://example.com/a#sign%20up")).toBe("#sign%20up");
    expect(fragmentOf("::nope::#x")).toBe("");
  });
});

describe("signupAllowed", () => {
  it("counts the visitor and the address by fingerprint, never raw", async () => {
    const { admin, calls } = fakeAdmin({ help_centre_allow: { data: true } });
    expect(
      await signupAllowed(TENANT, { ip: "203.0.113.9", email: "sam@example.com" }, admin),
    ).toBe(true);
    // The workspace's daily cap isn't touched by a sign-up, only by a send.
    expect(calls.map((c) => c.args.p_kind)).toEqual(["list_signup_ip", "list_signup_email"]);
    expect(calls[0].args.p_key).toBe(limitKey(TENANT, "203.0.113.9"));
    expect(calls[1].args.p_key).toBe(limitKey(TENANT, "sam@example.com"));
    for (const c of calls) {
      expect(c.args.p_key).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(c.args)).not.toContain("sam@example.com");
      expect(JSON.stringify(c.args)).not.toContain("203.0.113.9");
    }
  });
  it("says no when over the limit or the count can't be kept", async () => {
    expect(
      await signupAllowed(
        TENANT,
        { ip: "", email: "a@b.co" },
        fakeAdmin({ help_centre_allow: { data: false } }).admin,
      ),
    ).toBe(false);
    expect(
      await signupAllowed(
        TENANT,
        { ip: "1.2.3.4", email: "a@b.co" },
        fakeAdmin({ help_centre_allow: { error: { code: "XX000" } } }).admin,
      ),
    ).toBe(false);
  });
});

describe("websiteSignup", () => {
  it("reads the database's answer", async () => {
    const { admin } = fakeAdmin({
      list_website_signup: {
        data: { status: "check_email", subscriber_id: SUBSCRIBER, send: true },
      },
    });
    expect(
      await websiteSignup(TENANT, { email: "a@b.co", name: "", consentText: "x" }, admin),
    ).toEqual({
      ok: true,
      status: "check_email",
      subscriberId: SUBSCRIBER,
      send: true,
    });
  });
  it("turns a bad address into error email, anything else into failed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await websiteSignup(
        TENANT,
        { email: "x", name: "", consentText: "" },
        fakeAdmin({ list_website_signup: { error: { code: "22023" } } }).admin,
      ),
    ).toEqual({ ok: false, error: "email" });
    expect(
      await websiteSignup(
        TENANT,
        { email: "a@b.co", name: "", consentText: "" },
        fakeAdmin({ list_website_signup: { error: { code: "P0001" } } }).admin,
      ),
    ).toEqual({ ok: false, error: "failed" });
    error.mockRestore();
  });
});

describe("confirmByToken", () => {
  it("confirms the person the signed link names", async () => {
    const { admin, calls } = fakeAdmin({ list_confirm_subscriber: { data: "confirmed" } });
    expect(await confirmByToken(confirmToken(TENANT, SUBSCRIBER, SECRET), admin)).toBe("confirmed");
    expect(calls).toEqual([
      { fn: "list_confirm_subscriber", args: { p_tenant_id: TENANT, p_subscriber_id: SUBSCRIBER } },
    ]);
  });
  it("refuses a changed, foreign or expired link without asking the database", async () => {
    const { admin, calls } = fakeAdmin({ list_confirm_subscriber: { data: "confirmed" } });
    const good = confirmToken(TENANT, SUBSCRIBER, SECRET);
    expect(await confirmByToken(`${good}x`, admin)).toBe("bad");
    expect(await confirmByToken(confirmToken(TENANT, SUBSCRIBER, "o".repeat(40)), admin)).toBe(
      "bad",
    );
    const old = confirmToken(TENANT, SUBSCRIBER, SECRET, Date.now() - 8 * 86_400_000);
    expect(await confirmByToken(old, admin)).toBe("expired");
    expect(calls).toHaveLength(0);
  });
  it("says it isn't working without the secret, and logs a line without it", async () => {
    process.env.EMAIL_LINK_SECRET = "";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await confirmByToken(confirmToken(TENANT, SUBSCRIBER, SECRET), fakeAdmin({}).admin),
    ).toBe("off");
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});

describe("unsubscribing", () => {
  it("does nothing for the test token", async () => {
    const { admin, calls } = fakeAdmin({});
    expect(await unsubscribeByToken("test", admin)).toBe("test");
    expect(await readUnsubscribeLink("test", admin)).toEqual({ kind: "test" });
    expect(calls).toHaveLength(0);
  });
  it("unsubscribes the send the link names", async () => {
    const { admin, calls } = fakeAdmin({ list_unsubscribe_send: { data: true } });
    expect(await unsubscribeByToken(unsubscribeToken(SEND, SECRET), admin)).toBe("done");
    expect(calls).toEqual([{ fn: "list_unsubscribe_send", args: { p_send_id: SEND } }]);
    expect(await unsubscribeByToken("u.nope.sig", admin)).toBe("bad");
    expect(
      await unsubscribeByToken(
        unsubscribeToken(SEND, SECRET),
        fakeAdmin({ list_unsubscribe_send: { data: false } }).admin,
      ),
    ).toBe("gone");
  });
  it("reads what the page shows", async () => {
    const { admin } = fakeAdmin({
      list_unsubscribe_info: { data: { workspace: "Tiernan", unsubscribed: false } },
    });
    expect(await readUnsubscribeLink(unsubscribeToken(SEND, SECRET), admin)).toEqual({
      kind: "ok",
      workspace: "Tiernan",
      unsubscribed: false,
    });
    expect(await readUnsubscribeLink(unsubscribeToken(SEND, SECRET), fakeAdmin({}).admin)).toEqual({
      kind: "bad",
    });
  });
});
