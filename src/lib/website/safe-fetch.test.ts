import { describe, expect, it } from "vitest";
import { checkSiteAddress, safeSiteFetch } from "./safe-fetch";

type Call = { url: string; init: RequestInit | undefined };

function fakeFetch(answers: Record<string, () => Response>) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const answer = answers[url];
    if (!answer) throw new Error(`unexpected ${url}`);
    return answer();
  }) as typeof fetch;
  return { fetcher, calls };
}

const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

describe("checkSiteAddress", () => {
  it.each([
    ["http://ada.example", "https"],
    ["https://127.0.0.1", "number"],
    ["https://2130706433/", "number"],
    ["https://[::1]/", "number"],
    ["https://localhost", "public"],
    ["https://shop.localhost", "public"],
    ["https://intranet/", "public"],
    ["https://me:pw@ada.example", "password"],
    ["https://ada.example:8443", "port"],
    ["not a url", "web address"],
  ])("refuses %s", (address, words) => {
    const answer = checkSiteAddress(address);
    expect("error" in answer && answer.error).toMatch(new RegExp(words, "i"));
  });

  it("takes an ordinary https site", () => {
    expect(checkSiteAddress("https://ada.example/")).toBeInstanceOf(URL);
    expect(checkSiteAddress("https://ada.example:443/")).toBeInstanceOf(URL);
  });
});

describe("safeSiteFetch", () => {
  it("reads a page on the site, without following redirects by itself", async () => {
    const { fetcher, calls } = fakeFetch({
      "https://ada.example/site-version.json": () =>
        new Response('{"content_version":3}', {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    const answer = await safeSiteFetch("https://ada.example/", "/site-version.json", {
      fetch: fetcher,
      accept: "application/json",
    });
    expect(answer).toMatchObject({
      ok: true,
      status: 200,
      text: '{"content_version":3}',
      contentType: "application/json",
      truncated: false,
    });
    expect(calls[0].init?.redirect).toBe("manual");
    expect(calls[0].init?.headers).toEqual({ accept: "application/json" });
  });

  it("keeps the path on the site's own host", async () => {
    const { fetcher, calls } = fakeFetch({});
    const answer = await safeSiteFetch("https://ada.example", "//evil.example/x", {
      fetch: fetcher,
    });
    expect(answer).toEqual({ error: "That isn't a page on your site." });
    expect(calls).toHaveLength(0);
  });

  it("follows up to three redirects on the same host", async () => {
    const { fetcher, calls } = fakeFetch({
      "https://ada.example/a": () => redirect("/b"),
      "https://ada.example/b": () => redirect("https://ada.example/c", 301),
      "https://ada.example/c": () => redirect("/d", 308),
      "https://ada.example/d": () => new Response("done"),
    });
    const answer = await safeSiteFetch("https://ada.example", "/a", { fetch: fetcher });
    expect(answer).toMatchObject({ ok: true, text: "done", url: "https://ada.example/d" });
    expect(calls).toHaveLength(4);
  });

  it("stops at a fourth redirect", async () => {
    const { fetcher } = fakeFetch({
      "https://ada.example/a": () => redirect("/b"),
      "https://ada.example/b": () => redirect("/c"),
      "https://ada.example/c": () => redirect("/d"),
      "https://ada.example/d": () => redirect("/e"),
    });
    expect(await safeSiteFetch("https://ada.example", "/a", { fetch: fetcher })).toEqual({
      error: "Your site sent us round in circles.",
    });
  });

  it("never follows a redirect to another host or to http", async () => {
    for (const location of [
      "https://evil.example/x",
      "http://ada.example/x",
      "https://ada.example:8443/x",
    ]) {
      const { fetcher, calls } = fakeFetch({
        "https://ada.example/a": () => redirect(location),
      });
      expect(await safeSiteFetch("https://ada.example", "/a", { fetch: fetcher })).toEqual({
        error: "Your site sent us somewhere else.",
      });
      expect(calls).toHaveLength(1);
    }
  });

  it("reads no more than the cap", async () => {
    const { fetcher } = fakeFetch({
      "https://ada.example/big": () => new Response("x".repeat(1000)),
    });
    const answer = await safeSiteFetch("https://ada.example", "/big", {
      fetch: fetcher,
      maxBytes: 10,
    });
    expect(answer).toMatchObject({ text: "xxxxxxxxxx", truncated: true });
  });

  it("gives up after the timeout", async () => {
    const fetcher = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;
    expect(
      await safeSiteFetch("https://ada.example", "/slow", { fetch: fetcher, timeoutMs: 20 }),
    ).toEqual({ error: "Your site didn't answer in time." });
  });

  it("says so plainly when the site can't be reached", async () => {
    const fetcher = (async () => {
      throw new Error("ECONNREFUSED https://ada.example");
    }) as typeof fetch;
    expect(await safeSiteFetch("https://ada.example", "/x", { fetch: fetcher })).toEqual({
      error: "We couldn't reach your site.",
    });
  });

  it("passes a non-2xx answer back with its status", async () => {
    const { fetcher } = fakeFetch({
      "https://ada.example/missing": () => new Response("nope", { status: 404 }),
    });
    expect(
      await safeSiteFetch("https://ada.example", "/missing", { fetch: fetcher }),
    ).toMatchObject({ ok: false, status: 404 });
  });
});
