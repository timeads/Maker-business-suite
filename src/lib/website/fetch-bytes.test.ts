import { describe, expect, it, vi } from "vitest";
import {
  fetchSiteBytes,
  isPublicHostName,
  liveSite,
  onSiteUrl,
  sniffPhotoType,
  type FetchBytesDeps,
} from "./fetch-bytes";

const LIVE = "https://www.example-maker.com/";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const publicDns = async () => ["93.184.216.34"];

function answer(status: number, body: Uint8Array | null, headers: Record<string, string> = {}) {
  return new Response(body as BodyInit | null, { status, headers });
}

describe("which hosts may be fetched", () => {
  it("takes public names only", () => {
    expect(isPublicHostName("www.example-maker.com")).toBe(true);
    for (const host of [
      "localhost",
      "foo.localhost",
      "127.0.0.1",
      "2130706433",
      "0x7f.1",
      "[::1]",
      "::1",
      "printer.local",
      "intranet",
      "site.internal",
    ]) {
      expect(isPublicHostName(host), host).toBe(false);
    }
  });

  it("needs an https live address with no port or sign-in", () => {
    expect(liveSite(LIVE)?.hostname).toBe("www.example-maker.com");
    expect(liveSite("http://www.example-maker.com")).toBeNull();
    expect(liveSite("https://user:pw@www.example-maker.com")).toBeNull();
    expect(liveSite("https://www.example-maker.com:8443")).toBeNull();
    expect(liveSite("https://10.0.0.1")).toBeNull();
    expect(liveSite(null)).toBeNull();
    expect(liveSite("not a url")).toBeNull();
  });

  it("keeps addresses on the live site's own host", () => {
    expect(onSiteUrl(LIVE, "/photos/a.jpg")?.toString()).toBe(
      "https://www.example-maker.com/photos/a.jpg",
    );
    expect(onSiteUrl(LIVE, "https://WWW.example-maker.com/a.jpg#x")?.toString()).toBe(
      "https://www.example-maker.com/a.jpg",
    );
    expect(onSiteUrl(LIVE, "https://cdn.example-maker.com/a.jpg")).toBeNull();
    expect(onSiteUrl(LIVE, "http://www.example-maker.com/a.jpg")).toBeNull();
    expect(onSiteUrl(LIVE, "https://www.example-maker.com:444/a.jpg")).toBeNull();
    expect(onSiteUrl(LIVE, "//evil.example.org/a.jpg")).toBeNull();
  });
});

describe("sniffPhotoType", () => {
  it("knows JPEG, PNG and WebP by their first bytes", () => {
    expect(sniffPhotoType(JPEG)).toBe("image/jpeg");
    expect(sniffPhotoType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      "image/png",
    );
    const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
    expect(sniffPhotoType(webp)).toBe("image/webp");
    expect(sniffPhotoType(new TextEncoder().encode("<svg xmlns="))).toBeNull();
    expect(sniffPhotoType(new Uint8Array())).toBeNull();
  });
});

describe("fetchSiteBytes", () => {
  it("returns the bytes and type", async () => {
    const fetch = vi.fn(async () => answer(200, JPEG, { "content-type": "image/jpeg; q=1" }));
    const got = await fetchSiteBytes(LIVE, "/a.jpg", {}, { fetch, resolve: publicDns });
    expect(got).toEqual({ ok: true, status: 200, bytes: JPEG, contentType: "image/jpeg" });
    expect(fetch).toHaveBeenCalledWith(
      "https://www.example-maker.com/a.jpg",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("refuses another host without fetching", async () => {
    const fetch = vi.fn();
    const got = await fetchSiteBytes(LIVE, "https://other.example.org/a.jpg", {}, {
      fetch,
      resolve: publicDns,
    } as FetchBytesDeps);
    expect(got).toEqual({ error: expect.any(String) });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a name that leads into a private network", async () => {
    const fetch = vi.fn();
    const got = await fetchSiteBytes(LIVE, "/a.jpg", {}, {
      fetch,
      resolve: async () => ["10.0.0.5"],
    } as FetchBytesDeps);
    expect(got).toEqual({ error: expect.any(String) });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("follows up to three redirects on the same host", async () => {
    let n = 0;
    const fetch = vi.fn(async () => {
      n += 1;
      return n <= 3
        ? answer(302, null, { location: `/hop${n}.jpg` })
        : answer(200, JPEG, { "content-type": "image/jpeg" });
    });
    const got = await fetchSiteBytes(LIVE, "/a.jpg", {}, { fetch, resolve: publicDns });
    expect("bytes" in got && got.ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("stops after three redirects", async () => {
    const fetch = vi.fn(async () => answer(301, null, { location: "/again.jpg" }));
    const got = await fetchSiteBytes(LIVE, "/a.jpg", {}, { fetch, resolve: publicDns });
    expect(got).toEqual({ error: expect.any(String) });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("refuses a redirect to another host", async () => {
    const fetch = vi.fn(async () =>
      answer(302, null, { location: "https://169.254.169.254/latest" }),
    );
    const got = await fetchSiteBytes(LIVE, "/a.jpg", {}, { fetch, resolve: publicDns });
    expect(got).toEqual({ error: expect.any(String) });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("refuses a body over the cap, declared or not", async () => {
    const big = new Uint8Array(20);
    const declared = vi.fn(async () => answer(200, big, { "content-length": "20" }));
    expect(
      await fetchSiteBytes(
        LIVE,
        "/a.jpg",
        { maxBytes: 10 },
        { fetch: declared, resolve: publicDns },
      ),
    ).toEqual({ error: expect.any(String) });
    const streamed = vi.fn(async () => answer(200, big));
    expect(
      await fetchSiteBytes(
        LIVE,
        "/a.jpg",
        { maxBytes: 10 },
        { fetch: streamed, resolve: publicDns },
      ),
    ).toEqual({ error: expect.any(String) });
  });

  it("gives up after the timeout", async () => {
    const fetch = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const got = await fetchSiteBytes(
      LIVE,
      "/a.jpg",
      { timeoutMs: 20 },
      { fetch, resolve: publicDns },
    );
    expect(got).toEqual({ error: "Your site took too long to answer." });
  });

  it("passes a site's error status on", async () => {
    const fetch = vi.fn(async () => answer(404, new Uint8Array([1])));
    const got = await fetchSiteBytes(LIVE, "/a.jpg", {}, { fetch, resolve: publicDns });
    expect("status" in got && got.status).toBe(404);
    expect("ok" in got && got.ok).toBe(false);
  });
});
