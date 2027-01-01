// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignDoc, DesignKeeper } from "./design-keeper";
import { openDesigns, plainTrouble, unwellDesigns } from "./unwell-account";

/** The studio's Unwell account, against a stand-in for its Supabase. */
let who: { id: string; email: string } | null = null;
let rows: DesignDoc[] = [];
let asked: string[] = [];
let duringRead: () => void = () => {};
const store = new Map<string, string>();
const settle = () => new Promise((ok) => setTimeout(ok, 5));

const sb = {
  auth: {
    getSession: async () => ({ data: { session: who ? { user: who } : null }, error: null }),
    signInWithOtp: async (o: unknown) => {
      asked.push(JSON.stringify(o));
      return { error: null };
    },
    verifyOtp: async ({ email, token }: { email: string; token: string }) => {
      if (token !== "123456") return { error: { message: "Token has expired or is invalid" } };
      who = { id: "u1", email };
      return { error: null };
    },
    signOut: async () => {
      who = null;
      return { error: null };
    },
    stopAutoRefresh: async () => {},
  },
  from: () => {
    const q = {
      select: () => q,
      eq: () => q,
      order: () => q,
      range: async (a: number, b: number) => {
        duringRead();
        // As the real one: signed out is no rows, not an error.
        return { data: who ? rows.slice(a, b + 1) : [], error: null };
      },
      upsert: async (row: DesignDoc) => {
        asked.push(`save ${row.id}`);
        return { data: null, error: null };
      },
    };
    return q;
  },
} as unknown as SupabaseClient;
const own = { who: "t_p", stop: vi.fn() } as unknown as DesignKeeper;

beforeEach(() => {
  who = null;
  rows = [];
  asked = [];
  duringRead = () => {};
  store.clear();
  vi.stubGlobal("document", { addEventListener: vi.fn(), visibilityState: "visible" });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("My designs from an Unwell account", () => {
  it("reads the whole list, however long", async () => {
    who = { id: "u1", email: "a@b.c" };
    rows = Array.from({ length: 1203 }, (_, i) => ({ id: `d${i}`, data: {} }));
    const seen: number[] = [];
    unwellDesigns(sb, "u1").list((docs) => seen.push(docs.length));
    await settle();
    expect(seen).toEqual([1203]);
  });

  it("never says the list is empty because the person is signed out", async () => {
    const seen: number[] = [];
    const tell = (docs: DesignDoc[]) => seen.push(docs.length);
    unwellDesigns(sb, "u1").list(tell);
    who = { id: "someone-else", email: "x@y.z" };
    unwellDesigns(sb, "u1").list(tell);
    await settle();
    who = { id: "u1", email: "a@b.c" };
    duringRead = () => (who = null);
    unwellDesigns(sb, "u1").list(tell);
    await settle();
    expect(seen).toEqual([]);
  });

  it("saves nothing while signed out", async () => {
    await expect(unwellDesigns(sb, "u1").put("d1", {})).rejects.toThrow();
    expect(asked).toEqual([]);
  });
});

describe("connecting one", () => {
  it("is the workspace's own list until they connect, and again after they leave", async () => {
    const reopen = vi.fn();
    const first = await openDesigns("t_p", own, reopen, sb);
    expect(first.designs).toBe(own);
    expect(first.account.email).toBeUndefined();
    await first.account.ask("a@b.c");
    expect(asked[0]).toContain('"shouldCreateUser":false');
    await expect(first.account.enter("a@b.c", "000000")).rejects.toThrow("isn't right");
    expect(reopen).not.toHaveBeenCalled();
    await first.account.enter("a@b.c", "123456");
    expect(reopen).toHaveBeenCalledTimes(1);

    const second = await openDesigns("t_p", own, reopen, sb);
    expect(second.designs.who).toBe("u1");
    expect(second.account).toMatchObject({ email: "a@b.c", earlier: own });
    // Someone else in the same browser isn't connected by it.
    expect((await openDesigns("t_q", own, reopen, sb)).designs).toBe(own);

    await second.account.leave();
    expect((await openDesigns("t_p", own, reopen, sb)).designs).toBe(own);
  });

  it("asks them to sign in again when the sign-in has run out", async () => {
    store.set("unwell-link-t_p", JSON.stringify({ id: "u1", email: "a@b.c" }));
    const { designs, account } = await openDesigns("t_p", own, vi.fn(), sb);
    expect(designs.who).toBe("u1");
    expect(account.lapsed).toBe("a@b.c");
    expect(account.email).toBeUndefined();
  });

  it("says what went wrong in plain words", () => {
    expect(plainTrouble("Signups not allowed for otp")).toContain("doesn't have an Unwell account");
    expect(plainTrouble("")).toContain("Check your connection");
  });
});
