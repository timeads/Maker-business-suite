import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { callHook } from "./hooks";

const TENANT = "11111111-1111-4111-8111-111111111111";
const SECRET = "https://api.buildhost.com/build_hooks/very-secret-id";
const publicDns = async () => ["93.184.216.34"];

function fakeAdmin(answer: { data?: unknown; error?: unknown }) {
  const asked: unknown[] = [];
  const admin = {
    rpc: async (fn: string, args: unknown) => {
      asked.push({ fn, args });
      return { data: answer.data ?? null, error: answer.error ?? null };
    },
  } as unknown as SupabaseClient;
  return { admin, asked };
}

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond();
  }) as typeof fetch;
  return { fetcher, calls };
}

describe("callHook", () => {
  it("reads the address for the workspace and kind, and posts an empty body", async () => {
    const { admin, asked } = fakeAdmin({ data: SECRET });
    const { fetcher, calls } = fakeFetch(() => new Response("{}", { status: 201 }));
    expect(
      await callHook(TENANT, "preview", { admin, fetch: fetcher, resolve: publicDns }),
    ).toEqual({ ok: true });
    expect(asked).toEqual([
      { fn: "website_hook_url", args: { p_tenant_id: TENANT, p_kind: "preview" } },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(SECRET);
    expect(calls[0].init).toMatchObject({ method: "POST", body: "", redirect: "manual" });
  });

  it("says plainly when no hook is saved", async () => {
    const { admin } = fakeAdmin({ data: null });
    const { fetcher, calls } = fakeFetch(() => new Response());
    const answer = await callHook(TENANT, "publish", { admin, fetch: fetcher, resolve: publicDns });
    expect(answer).toMatchObject({ ok: false, missing: true });
    expect(!answer.ok && answer.reason).toMatch(/no publish hook/);
    expect(calls).toHaveLength(0);
  });

  it("never puts the address in its answer", async () => {
    const cases: (() => Response | Promise<Response>)[] = [
      () => new Response("nope", { status: 404 }),
      () => new Response(null, { status: 302, headers: { location: SECRET } }),
      () => Promise.reject(new Error(`fetch failed for ${SECRET}`)),
    ];
    for (const respond of cases) {
      const { admin } = fakeAdmin({ data: SECRET });
      const { fetcher } = fakeFetch(respond);
      const answer = await callHook(TENANT, "publish", {
        admin,
        fetch: fetcher,
        resolve: publicDns,
      });
      expect(answer.ok).toBe(false);
      expect(JSON.stringify(answer)).not.toContain("very-secret-id");
    }
  });

  it("gives up after the timeout", async () => {
    const { admin } = fakeAdmin({ data: SECRET });
    const fetcher = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;
    expect(
      await callHook(TENANT, "publish", {
        admin,
        fetch: fetcher,
        resolve: publicDns,
        timeoutMs: 20,
      }),
    ).toEqual({
      ok: false,
      reason: "Your site's host didn't answer in time.",
    });
  });

  it("refuses an address that isn't a public https one, without calling it", async () => {
    const { admin } = fakeAdmin({ data: "http://localhost:3000/hook" });
    const { fetcher, calls } = fakeFetch(() => new Response());
    const answer = await callHook(TENANT, "publish", { admin, fetch: fetcher, resolve: publicDns });
    expect(answer.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("refuses a private name, without looking it up or calling it", async () => {
    const { admin } = fakeAdmin({ data: "https://builds.internal/hook" });
    const { fetcher, calls } = fakeFetch(() => new Response());
    const looked: string[] = [];
    const resolve = async (host: string) => {
      looked.push(host);
      return ["93.184.216.34"];
    };
    const answer = await callHook(TENANT, "publish", { admin, fetch: fetcher, resolve });
    expect(answer.ok).toBe(false);
    expect(looked).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("refuses a name that leads into a private network, without calling it", async () => {
    for (const addresses of [["10.0.0.5"], ["93.184.216.34", "127.0.0.1"], ["fd00::1"], []]) {
      const { admin } = fakeAdmin({ data: SECRET });
      const { fetcher, calls } = fakeFetch(() => new Response());
      const answer = await callHook(TENANT, "publish", {
        admin,
        fetch: fetcher,
        resolve: async () => addresses,
      });
      expect(answer.ok, addresses.join()).toBe(false);
      expect(JSON.stringify(answer)).not.toContain("very-secret-id");
      expect(calls).toHaveLength(0);
    }
  });

  it("says so when the address can't be read, and needs a workspace id", async () => {
    const { admin } = fakeAdmin({ error: { message: "permission denied" } });
    const { fetcher } = fakeFetch(() => new Response());
    expect(
      (await callHook(TENANT, "publish", { admin, fetch: fetcher, resolve: publicDns })).ok,
    ).toBe(false);
    expect(
      (await callHook("nope", "publish", { admin, fetch: fetcher, resolve: publicDns })).ok,
    ).toBe(false);
  });
});
