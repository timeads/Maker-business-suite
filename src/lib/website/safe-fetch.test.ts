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

const publicDns = async () => ["93.184.216.34"];

const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

describe("checkSiteAddress", () => {
  it.each([
    ["http://ada-rugs.com", "https"],
    ["https://127.0.0.1", "number"],
    ["https://2130706433/", "number"],
    ["https://[::1]/", "number"],
    ["https://localhost", "public"],
    ["https://shop.localhost", "public"],
    ["https://intranet/", "public"],
    ["https://me:pw@ada-rugs.com", "password"],
    ["https://ada-rugs.com:8443", "port"],
    ["not a url", "web address"],
    ["https://printer.local", "public"],
    ["https://builds.internal/hook", "public"],
    ["https://site.test", "public"],
    ["https://ada.example", "public"],
  ])("refuses %s", (address, words) => {
    const answer = checkSiteAddress(address);
    expect("error" in answer && answer.error).toMatch(new RegExp(words, "i"));
  });

  it("takes an ordinary https site", () => {
    expect(checkSiteAddress("https://ada-rugs.com/")).toBeInstanceOf(URL);
    expect(checkSiteAddress("https://ada-rugs.com:443/")).toBeInstanceOf(URL);
  });
});

describe("safeSiteFetch", () => {
  it("reads a page on the site, without following redirects by itself", async () => {
    const { fetcher, calls } = fakeFetch({
      "https://ada-rugs.com/site-version.json": () =>
        new Response('{"content_version":3}', {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    const answer = await safeSiteFetch("https://ada-rugs.com/", "/site-version.json", {
      fetch: fetcher,
      resolve: publicDns,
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
    const answer = await safeSiteFetch("https://ada-rugs.com", "//evil-site.com/x", {
      fetch: fetcher,
      resolve: publicDns,
    });
    expect(answer).toEqual({ error: "That isn't a page on your site." });
    expect(calls).toHaveLength(0);
  });

  it("follows up to three redirects on the same host", async () => {
    const { fetcher, calls } = fakeFetch({
      "https://ada-rugs.com/a": () => redirect("/b"),
      "https://ada-rugs.com/b": () => redirect("https://ada-rugs.com/c", 301),
      "https://ada-rugs.com/c": () => redirect("/d", 308),
      "https://ada-rugs.com/d": () => new Response("done"),
    });
    const answer = await safeSiteFetch("https://ada-rugs.com", "/a", {
      fetch: fetcher,
      resolve: publicDns,
    });
    expect(answer).toMatchObject({ ok: true, text: "done", url: "https://ada-rugs.com/d" });
    expect(calls).toHaveLength(4);
  });

  it("stops at a fourth redirect", async () => {
    const { fetcher } = fakeFetch({
      "https://ada-rugs.com/a": () => redirect("/b"),
      "https://ada-rugs.com/b": () => redirect("/c"),
      "https://ada-rugs.com/c": () => redirect("/d"),
      "https://ada-rugs.com/d": () => redirect("/e"),
    });
    expect(
      await safeSiteFetch("https://ada-rugs.com", "/a", { fetch: fetcher, resolve: publicDns }),
    ).toEqual({
      error: "Your site sent us round in circles.",
    });
  });

  it("never follows a redirect to another host or to http", async () => {
    for (const location of [
      "https://evil-site.com/x",
      "http://ada-rugs.com/x",
      "https://ada-rugs.com:8443/x",
    ]) {
      const { fetcher, calls } = fakeFetch({
        "https://ada-rugs.com/a": () => redirect(location),
      });
      expect(
        await safeSiteFetch("https://ada-rugs.com", "/a", { fetch: fetcher, resolve: publicDns }),
      ).toEqual({
        error: "Your site sent us somewhere else.",
      });
      expect(calls).toHaveLength(1);
    }
  });

  it("refuses a private name without looking it up or asking it", async () => {
    const { fetcher, calls } = fakeFetch({});
    const looked: string[] = [];
    const resolve = async (host: string) => {
      looked.push(host);
      return ["93.184.216.34"];
    };
    const answer = await safeSiteFetch("https://nas.lan", "/site-version.json", {
      fetch: fetcher,
      resolve,
    });
    expect(answer).toEqual({ error: "That address isn't a public website." });
    expect(looked).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("refuses a name that leads into a private network, without asking it", async () => {
    for (const addresses of [
      ["10.1.2.3"],
      ["127.0.0.1"],
      ["169.254.169.254"],
      ["100.64.0.1"],
      ["93.184.216.34", "192.168.1.1"],
      ["fd12::1"],
      ["::1"],
      ["224.0.0.1"],
      [],
    ]) {
      const { fetcher, calls } = fakeFetch({});
      const answer = await safeSiteFetch("https://ada-rugs.com", "/site-version.json", {
        fetch: fetcher,
        resolve: async () => addresses,
      });
      expect(answer, addresses.join()).toEqual({ error: "We couldn't find your site." });
      expect(calls).toHaveLength(0);
    }
  });

  it("refuses a name that can't be looked up", async () => {
    const { fetcher, calls } = fakeFetch({});
    const answer = await safeSiteFetch("https://ada-rugs.com", "/x", {
      fetch: fetcher,
      resolve: async () => {
        throw new Error("ENOTFOUND");
      },
    });
    expect(answer).toEqual({ error: "We couldn't find your site." });
    expect(calls).toHaveLength(0);
  });

  it("looks the name up again before following a redirect, and stops if it now leads inside", async () => {
    const { fetcher, calls } = fakeFetch({
      "https://ada-rugs.com/a": () => redirect("/b"),
      "https://ada-rugs.com/b": () => new Response("inside"),
    });
    const answers = [["93.184.216.34"], ["10.0.0.7"]];
    const looked: string[] = [];
    const resolve = async (host: string) => {
      looked.push(host);
      return answers[looked.length - 1] ?? [];
    };
    const answer = await safeSiteFetch("https://ada-rugs.com", "/a", { fetch: fetcher, resolve });
    expect(answer).toEqual({ error: "We couldn't find your site." });
    expect(looked).toEqual(["ada-rugs.com", "ada-rugs.com"]);
    expect(calls.map((c) => c.url)).toEqual(["https://ada-rugs.com/a"]);
  });

  it("reads no more than the cap", async () => {
    const { fetcher } = fakeFetch({
      "https://ada-rugs.com/big": () => new Response("x".repeat(1000)),
    });
    const answer = await safeSiteFetch("https://ada-rugs.com", "/big", {
      fetch: fetcher,
      resolve: publicDns,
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
      await safeSiteFetch("https://ada-rugs.com", "/slow", {
        fetch: fetcher,
        resolve: publicDns,
        timeoutMs: 20,
      }),
    ).toEqual({ error: "Your site didn't answer in time." });
  });

  it("says so plainly when the site can't be reached", async () => {
    const fetcher = (async () => {
      throw new Error("ECONNREFUSED https://ada-rugs.com");
    }) as typeof fetch;
    expect(
      await safeSiteFetch("https://ada-rugs.com", "/x", { fetch: fetcher, resolve: publicDns }),
    ).toEqual({
      error: "We couldn't reach your site.",
    });
  });

  it("passes a non-2xx answer back with its status", async () => {
    const { fetcher } = fakeFetch({
      "https://ada-rugs.com/missing": () => new Response("nope", { status: 404 }),
    });
    expect(
      await safeSiteFetch("https://ada-rugs.com", "/missing", {
        fetch: fetcher,
        resolve: publicDns,
      }),
    ).toMatchObject({ ok: false, status: 404 });
  });
});
