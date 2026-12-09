import { describe, expect, it } from "vitest";
import { getAdapter, isProviderKey, PROVIDER_ORDER } from "../connections/registry";
import { createStitchAdapter } from "../connections/providers/stitch";
import { ConnectError } from "../connections/types";
import {
  STITCH_ENDPOINT,
  StitchError,
  createStitchClient,
  lastId,
  parseRpcBody,
  screensIn,
  toolPayload,
} from "./client";
import { stitchFrameCsp, stitchFramePage } from "./frame";

const KEY = "made-up-stitch-key-000000001";

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

function fakeFetch(answers: (() => Response)[]) {
  const calls: Call[] = [];
  let i = 0;
  const impl = (async (url: URL | string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    const next = answers[Math.min(i++, answers.length - 1)];
    return next();
  }) as typeof fetch;
  return { impl, calls };
}

const rpc =
  (payload: unknown, status = 200) =>
  () =>
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
      }),
      { status },
    );
const plain =
  (status: number, text = "") =>
  () =>
    new Response(text, { status });
const noSleep = async () => {};

describe("Stitch answers", () => {
  it("reads a plain JSON answer and an event stream alike", () => {
    expect(parseRpcBody('{"result":{"a":1}}')).toEqual({ result: { a: 1 } });
    const sse = 'event: message\ndata: {"jsonrpc":"2.0","result":{"b":2}}\n\n';
    expect(parseRpcBody(sse)).toEqual({ jsonrpc: "2.0", result: { b: 2 } });
    expect(parseRpcBody("not json")).toBeNull();
  });

  it("takes a tool's structured content first, else the JSON in its text", () => {
    expect(toolPayload({ structuredContent: { x: 1 } })).toEqual({ x: 1 });
    expect(toolPayload({ content: [{ type: "text", text: '{"y":2}' }] })).toEqual({ y: 2 });
    expect(toolPayload({ content: [{ type: "text", text: "a question" }] })).toEqual({
      text: "a question",
    });
  });

  it("keeps only plain ids and finds screens wherever Stitch put them", () => {
    expect(lastId("projects/123/screens/abc")).toBe("abc");
    expect(lastId("projects/a b")).toBeNull();
    expect(lastId("projects/..")).toBeNull();
    const screen = {
      name: "projects/9/screens/s1",
      title: "Sale",
      htmlCode: { name: "projects/9/files/f1" },
    };
    expect(screensIn({ outputComponents: [{ design: { screens: [screen] } }] })).toEqual([
      { id: "s1", title: "Sale", width: null, height: null, htmlFile: "projects/9/files/f1" },
    ]);
    // A file name that isn't Stitch's shape is never asked for.
    expect(
      screensIn({ screens: [{ ...screen, htmlCode: { name: "https://elsewhere/x" } }] })[0]
        .htmlFile,
    ).toBeNull();
  });
});

describe("Stitch client", () => {
  it("sends the key in its header and one tools/call", async () => {
    const { impl, calls } = fakeFetch([rpc({ projects: [{ name: "projects/7", title: "A" }] })]);
    const out = await createStitchClient({ key: KEY }, { fetchImpl: impl }).listProjects();
    expect(out).toEqual([{ id: "7", title: "A" }]);
    expect(calls[0].url).toBe(STITCH_ENDPOINT);
    expect(calls[0].headers["X-Goog-Api-Key"]).toBe(KEY);
    expect(calls[0].body).toMatchObject({
      method: "tools/call",
      params: { name: "list_projects" },
    });
  });

  it("tries a read again after a busy answer, but never a refused key", async () => {
    const busy = fakeFetch([plain(503), rpc({ screens: [] })]);
    await createStitchClient({ key: KEY }, { fetchImpl: busy.impl, sleep: noSleep }).listScreens(
      "7",
    );
    expect(busy.calls).toHaveLength(2);

    const refused = fakeFetch([plain(401, "bad key")]);
    const err = await createStitchClient({ key: KEY }, { fetchImpl: refused.impl, sleep: noSleep })
      .listProjects()
      .catch((e) => e);
    expect(err).toBeInstanceOf(StitchError);
    expect(err.isAuthError).toBe(true);
    expect(refused.calls).toHaveLength(1);
    expect(String(err.message) + err.words).not.toContain(KEY);
  });

  it("never asks Stitch to draw twice, even after a lost answer", async () => {
    const { impl, calls } = fakeFetch([plain(503)]);
    const err = await createStitchClient({ key: KEY }, { fetchImpl: impl, sleep: noSleep })
      .generate("7", "an email")
      .catch((e) => e);
    expect(err).toBeInstanceOf(StitchError);
    expect(err.unclear).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("tells a drawn screen from a question back", async () => {
    const drawn = fakeFetch([rpc({ screens: [{ name: "projects/7/screens/s2" }] })]);
    const a = await createStitchClient({ key: KEY }, { fetchImpl: drawn.impl }).generate("7", "x");
    expect(a).toMatchObject({ kind: "screen", screen: { id: "s2" } });

    const asked = fakeFetch([
      rpc({ outputComponents: [{ text: "Which colors would you like?" }] }),
    ]);
    const b = await createStitchClient({ key: KEY }, { fetchImpl: asked.impl }).generate("7", "x");
    expect(b).toEqual({ kind: "words", text: "Which colors would you like?" });
  });

  it("lists an account's styles, keeping only what we can use", async () => {
    const { impl, calls } = fakeFetch([
      rpc({
        designSystems: [
          {
            name: "assets/abc",
            designSystem: {
              displayName: "Tuft brand",
              theme: {
                customColor: "#C4552D",
                headlineFont: "PLAYFAIR_DISPLAY",
                bodyFont: "DM_SANS",
              },
            },
          },
          { name: "https://elsewhere/x" },
        ],
      }),
    ]);
    const styles = await createStitchClient({ key: KEY }, { fetchImpl: impl }).listStyles("7");
    expect(calls[0].body).toMatchObject({
      params: { name: "list_design_systems", arguments: { projectId: "7" } },
    });
    expect(styles).toEqual([
      {
        asset: "assets/abc",
        name: "Tuft brand",
        project: "7",
        color: "#c4552d",
        headlineFont: "Playfair Display",
        bodyFont: "DM Sans",
      },
    ]);
  });

  it("makes a style once, puts it on the project, and draws with it", async () => {
    const { impl, calls } = fakeFetch([
      rpc({ name: "assets/new1" }),
      rpc({}),
      rpc({ screens: [{ name: "projects/7/screens/s3" }] }),
    ]);
    const client = createStitchClient({ key: KEY }, { fetchImpl: impl, sleep: noSleep });
    const theme = {
      colorMode: "LIGHT" as const,
      headlineFont: "NEWSREADER",
      bodyFont: "DM_SANS",
      roundness: "ROUND_EIGHT" as const,
      customColor: "#c4552d",
    };
    expect(await client.createStyle("7", "Wild Thread", theme)).toBe("assets/new1");
    await client.generate("7", "an email", "assets/new1");
    expect(calls.map((c) => (c.body.params as { name: string }).name)).toEqual([
      "create_design_system",
      "update_design_system",
      "generate_screen_from_text",
    ]);
    expect(calls[2].body).toMatchObject({ params: { arguments: { designSystem: "assets/new1" } } });
    await expect(client.generate("7", "x", "assets/../x")).rejects.toThrow();
  });

  it("refuses ids and file names that aren't Stitch's", async () => {
    const { impl, calls } = fakeFetch([rpc({})]);
    const client = createStitchClient({ key: KEY }, { fetchImpl: impl });
    await expect(client.listScreens("../x")).rejects.toThrow();
    await expect(client.downloadHtml("https://elsewhere/x")).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("Stitch connection", () => {
  it("is registered and connects with a pasted key", () => {
    expect(isProviderKey("stitch")).toBe(true);
    expect(PROVIDER_ORDER).toContain("stitch");
    const adapter = getAdapter("stitch");
    expect(adapter.connectWithKey).toBeTypeOf("function");
    expect(adapter.connectFields.find((f) => f.name === "api_key")?.secret).toBe(true);
  });

  it("proves a key with one read and keeps it only as the token", async () => {
    const { impl } = fakeFetch([rpc({ projects: [] })]);
    const account = await createStitchAdapter(impl).connectWithKey!({ api_key: ` ${KEY} ` });
    expect(account.token).toEqual({ access_token: KEY });
    expect(account.externalAccountId).toMatch(/^stitch-[0-9a-f-]{36}$/);
    expect(JSON.stringify({ ...account, token: null })).not.toContain(KEY);
  });

  it("says so plainly when Stitch refuses the key, or it doesn't look like one", async () => {
    const { impl } = fakeFetch([plain(403)]);
    await expect(createStitchAdapter(impl).connectWithKey!({ api_key: KEY })).rejects.toThrow(
      /didn't accept/,
    );
    await expect(createStitchAdapter(impl).connectWithKey!({ api_key: "short" })).rejects.toThrow(
      ConnectError,
    );
  });
});

describe("the measuring frame", () => {
  it("keeps only Tailwind and its settings, and adds our walker under the nonce", () => {
    const page = stitchFramePage(
      `<html><head><script src="https://cdn.tailwindcss.com?plugins=forms"></script>
<script>tailwind.config = { theme: {} }</script>
<script src="https://evil.example/x.js"></script>
<script>fetch("https://evil.example")</script></head>
<body><a href="javascript:alert(1)" onclick="steal()">Hi</a><form action="/x"></form>
<iframe src="https://evil.example"></iframe></body></html>`,
      "n0nce",
    );
    expect(page).toContain(
      '<script nonce="n0nce" src="https://cdn.tailwindcss.com?plugins=forms">',
    );
    expect(page).toContain('<script nonce="n0nce">tailwind.config');
    expect(page).not.toContain("evil.example");
    expect(page).not.toMatch(/onclick|javascript:|<form|<iframe/i);
    expect(page).toContain("mbs-stitch-measure");
    expect(page.match(/<script/g)).toHaveLength(3);
  });

  it("runs sandboxed with no way out but fonts and pictures", () => {
    const csp = stitchFrameCsp("n0nce");
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("script-src 'nonce-n0nce' https://cdn.tailwindcss.com");
    expect(csp).not.toContain("allow-same-origin");
  });
});

describe("stitchProjectFromLink", () => {
  it("reads the id from a project's address, a name or the id", async () => {
    const { stitchProjectFromLink } = await import("./client");
    expect(
      stitchProjectFromLink("https://stitch.withgoogle.com/projects/4044680601076201931"),
    ).toBe("4044680601076201931");
    expect(
      stitchProjectFromLink(" https://stitch.withgoogle.com/projects/4044680601076201931?node=x "),
    ).toBe("4044680601076201931");
    expect(stitchProjectFromLink("projects/4044680601076201931")).toBe("4044680601076201931");
    expect(stitchProjectFromLink("4044680601076201931")).toBe("4044680601076201931");
  });
  it("refuses anything else", async () => {
    const { stitchProjectFromLink } = await import("./client");
    expect(stitchProjectFromLink("")).toBeNull();
    expect(stitchProjectFromLink("hello there")).toBeNull();
    expect(stitchProjectFromLink("https://example.com/projects/../etc")).toBeNull();
    expect(stitchProjectFromLink("x".repeat(600))).toBeNull();
  });
});
