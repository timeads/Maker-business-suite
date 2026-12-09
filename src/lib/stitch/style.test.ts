import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { parseBrandKit } from "../brand/kit";
import type { StitchClient, StitchScreen, StitchTheme } from "./client";
import { StitchError } from "./client";
import { stitchEmailPrompt } from "./prompt";
import { copiedStyle, kitStyle, stitchFont } from "./style";
import { runStitchDesign, type Claimed, type StyleRow } from "./worker";

const KIT = parseBrandKit({
  version: 1,
  name: "Wild Thread",
  site: "wildthread.example",
  about: "Yarn and classes for rug makers.",
  look: "Warm, handmade, a little playful.",
  voice: "Friendly and plain.",
  colors: [
    { name: "rust", hex: "#C4552D" },
    { name: "cream", hex: "#faf6ef" },
    { name: "ink", hex: "#1d2b2a" },
  ],
  fonts: {
    heading: {
      name: "Larken",
      path: "00000000-0000-0000-0000-000000000000/font-aaaaaaaa.woff2",
      fallback: "serif",
    },
    body: {
      name: "Roboto",
      path: "00000000-0000-0000-0000-000000000000/font-bbbbbbbb.woff2",
      fallback: "sans",
    },
  },
  words_to_avoid: ["cheap"],
})!;

describe("a brand kit as a Stitch style", () => {
  it("finds Stitch's own typeface, else a plain stand-in of the same kind", () => {
    expect(stitchFont("DM Sans", "sans")).toBe("DM_SANS");
    expect(stitchFont("Roboto", "sans")).toBe("ROBOTO_FLEX");
    expect(stitchFont("Playfair Display", "serif")).toBe("PLAYFAIR_DISPLAY");
    expect(stitchFont("Larken", "serif")).toBe("NEWSREADER");
    expect(stitchFont("Mystery Grotesk", "sans")).toBe("DM_SANS");
    expect(stitchFont(null, "serif")).toBe("NEWSREADER");
    // Never a coding typeface for a family that only matches one.
    expect(stitchFont("Google Sans", "sans")).toBe("GOOGLE_SANS");
  });

  it("keeps the brand's own colors and says the rest in its notes", () => {
    const { name, theme } = kitStyle(KIT);
    expect(name).toBe("Wild Thread (from your brand kit)");
    expect(theme).toMatchObject({
      colorMode: "LIGHT",
      customColor: "#c4552d",
      overridePrimaryColor: "#c4552d",
      overrideSecondaryColor: "#faf6ef",
      overrideTertiaryColor: "#1d2b2a",
      colorVariant: "FIDELITY",
      headlineFont: "NEWSREADER",
      bodyFont: "ROBOTO_FLEX",
    });
    expect(theme.designMd).toContain("Headings: Larken");
    expect(theme.designMd).toContain("- ink: #1d2b2a");
    expect(theme.designMd).toContain("cheap");
  });

  it("has a fingerprint that changes only when the kit does", () => {
    expect(kitStyle(KIT).fingerprint).toBe(kitStyle({ ...KIT }).fingerprint);
    expect(kitStyle({ ...KIT, voice: "Short." }).fingerprint).not.toBe(kitStyle(KIT).fingerprint);
  });

  it("leaves colors and type out of the words when a style draws them", () => {
    const styled = stitchEmailPrompt("A spring yarn sale", KIT, { styled: true });
    expect(styled).not.toContain("#c4552d");
    expect(styled).not.toContain("Larken");
    expect(styled).toContain("design system");
    expect(stitchEmailPrompt("A spring yarn sale", KIT)).toContain("#c4552d");
  });
});

/* ---------- The worker's choice of style ---------- */

const TENANT = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";

function fakeAdmin(styles: StyleRow[]) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const tables: Record<string, unknown[]> = {
    brands: [
      {
        id: BRAND,
        name: "Wild Thread",
        slug: "wild",
        kit_key: "kit",
        is_default: true,
        archived_at: null,
      },
    ],
    configs: [{ key: "kit", body: KIT }],
    stitch_styles: styles,
  };
  const from = (table: string) => {
    const result = { data: tables[table] ?? [], error: null };
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      then: (ok: (v: typeof result) => unknown) => Promise.resolve(result).then(ok),
    };
    return chain;
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    rpcs.push({ name, args });
    return { data: null, error: null };
  };
  return { admin: { from, rpc } as unknown as SupabaseClient, rpcs };
}

const screen: StitchScreen = {
  id: "s9",
  title: "Sale",
  width: null,
  height: null,
  htmlFile: "projects/p1/files/f9",
};

function fakeClient(over: Partial<StitchClient> = {}) {
  const calls: { generate: [string, string, string | null | undefined][]; styles: StitchTheme[] } =
    {
      generate: [],
      styles: [],
    };
  const client: StitchClient = {
    listProjects: async () => [],
    createProject: async () => "pnew",
    listScreens: async () => [],
    listStyles: async () => [],
    readStyleRaw: async (_p, asset) => ({
      name: asset,
      designSystem: {
        displayName: "Tuft look",
        theme: {
          colorMode: "LIGHT",
          headlineFont: "NEWSREADER",
          bodyFont: "DM_SANS",
          roundness: "ROUND_TWELVE",
          customColor: "#1F4E79",
          overrideSecondaryColor: "#e8b04a",
          designMd: "# Tuft look",
          readOnlyThing: "x",
        },
      },
    }),
    createStyle: async (_p, _n, theme) => {
      calls.styles.push(theme);
      return "assets/kit1";
    },
    generate: async (project, prompt, style) => {
      calls.generate.push([project, prompt, style]);
      return { kind: "screen", screen };
    },
    downloadHtml: async () => "<html><body>hi</body></html>",
    ...over,
  };
  return { client, calls };
}

const design = (over: Partial<Claimed> = {}): Claimed => ({
  id: "33333333-3333-3333-3333-333333333333",
  tenant_id: TENANT,
  brand_id: null,
  prompt: "A spring yarn sale",
  project_ref: null,
  ...over,
});
const deps = (client: StitchClient) => ({
  client: async () => client,
  open: async () => true,
  sleep: async () => {},
});
const row = (over: Partial<StyleRow>): StyleRow => ({
  brand_id: BRAND,
  picked_asset: null,
  picked_project: null,
  kit_asset: null,
  kit_project: null,
  kit_fingerprint: "",
  ...over,
});

describe("drawing with a style", () => {
  it("copies the picked style into our own project and draws there", async () => {
    const { admin, rpcs } = fakeAdmin([
      row({ picked_asset: "assets/mine", picked_project: "brandproj" }),
    ]);
    const { client, calls } = fakeClient();
    await runStitchDesign(admin, design({ project_ref: "brandproj" }), deps(client));
    expect(calls.generate).toHaveLength(1);
    expect(calls.generate[0][0]).toBe("pnew");
    expect(calls.generate[0][2]).toBe("assets/kit1");
    expect(calls.generate[0][1]).not.toContain("#c4552d");
    expect(calls.styles).toEqual([
      {
        colorMode: "LIGHT",
        headlineFont: "NEWSREADER",
        bodyFont: "DM_SANS",
        roundness: "ROUND_TWELVE",
        customColor: "#1f4e79",
        overrideSecondaryColor: "#e8b04a",
        designMd: "# Tuft look",
      },
    ]);
    const noted = rpcs.find((r) => r.name === "note_stitch_kit_style")?.args;
    expect(noted).toMatchObject({ p_asset: "assets/kit1", p_project: "pnew" });
    expect(String(noted?.p_fingerprint)).toMatch(/^picked-/);
    expect(rpcs.find((r) => r.name === "finish_stitch_design")?.args.p_ok).toBe(true);

    // Next time the copy is used again.
    const again = fakeAdmin([
      row({
        picked_asset: "assets/mine",
        picked_project: "brandproj",
        kit_asset: "assets/kit1",
        kit_project: "pnew",
        kit_fingerprint: String(noted?.p_fingerprint),
      }),
    ]);
    const second = fakeClient();
    await runStitchDesign(again.admin, design(), deps(second.client));
    expect(second.calls.styles).toEqual([]);
    expect(second.calls.generate[0]).toEqual(["pnew", expect.any(String), "assets/kit1"]);
  });

  it("falls back to the brand kit when the picked style can't be read", async () => {
    const { admin } = fakeAdmin([row({ picked_asset: "assets/gone", picked_project: "p" })]);
    const { client, calls } = fakeClient({ readStyleRaw: async () => null });
    await runStitchDesign(admin, design(), deps(client));
    expect(calls.styles).toHaveLength(1);
    expect(calls.styles[0].customColor).toBe(kitStyle(KIT).theme.customColor);
    expect(calls.generate[0][0]).toBe("pnew");
  });

  it("otherwise makes the brand kit into a style once, in our own project", async () => {
    const { admin, rpcs } = fakeAdmin([]);
    const { client, calls } = fakeClient();
    await runStitchDesign(admin, design(), deps(client));
    expect(calls.styles).toHaveLength(1);
    expect(calls.generate[0]).toEqual(["pnew", expect.any(String), "assets/kit1"]);
    const noted = rpcs.find((r) => r.name === "note_stitch_kit_style")?.args;
    expect(noted).toMatchObject({ p_brand_id: BRAND, p_asset: "assets/kit1", p_project: "pnew" });

    // Next time, the same kit's style is used again without making another.
    const again = fakeAdmin([
      row({
        kit_asset: "assets/kit1",
        kit_project: "pnew",
        kit_fingerprint: kitStyle(KIT).fingerprint,
      }),
    ]);
    const second = fakeClient();
    await runStitchDesign(again.admin, design(), deps(second.client));
    expect(second.calls.styles).toEqual([]);
    expect(second.calls.generate[0]).toEqual(["pnew", expect.any(String), "assets/kit1"]);
  });

  it("never draws kit designs in the business's own project", async () => {
    const { client, calls } = fakeClient();
    // The last design went into a project that a picked style lived in.
    const other = fakeAdmin([
      row({}),
      row({
        brand_id: "44444444-4444-4444-4444-444444444444",
        picked_project: "brandproj",
        picked_asset: "assets/x",
      }),
    ]);
    await runStitchDesign(other.admin, design({ project_ref: "brandproj" }), deps(client));
    expect(calls.generate[0][0]).toBe("pnew");
  });

  it("still draws when Stitch won't make the style, with the brand in words", async () => {
    const { admin, rpcs } = fakeAdmin([]);
    const { client, calls } = fakeClient({
      createStyle: async () => {
        throw new StitchError("no", 400, "bad font", false);
      },
    });
    await runStitchDesign(admin, design(), deps(client));
    expect(calls.generate[0][2]).toBeNull();
    expect(calls.generate[0][1]).toContain("#c4552d");
    expect(rpcs.find((r) => r.name === "finish_stitch_design")?.args.p_ok).toBe(true);
  });

  it("draws once more without the style when Stitch refuses it outright", async () => {
    const { admin } = fakeAdmin([
      row({ picked_asset: "assets/mine", picked_project: "brandproj" }),
    ]);
    const { client, calls } = fakeClient();
    const generate = client.generate;
    client.generate = async (project, prompt, style) => {
      if (style) {
        calls.generate.push([project, prompt, style]);
        throw new StitchError("no", 400, "invalid argument", false);
      }
      return generate(project, prompt, style);
    };
    await runStitchDesign(admin, design(), deps(client));
    expect(calls.generate.map((c) => c[2] ?? null)).toEqual(["assets/kit1", null]);
  });

  it("never asks again after a lost answer, style or not", async () => {
    const { admin } = fakeAdmin([
      row({ picked_asset: "assets/mine", picked_project: "brandproj" }),
    ]);
    let asked = 0;
    const { client } = fakeClient({
      generate: async () => {
        asked++;
        throw new StitchError("lost", 503, "", true);
      },
      listScreens: async () => (asked ? [screen] : []),
    });
    await runStitchDesign(admin, design(), deps(client));
    expect(asked).toBe(1);
  });

  it("starts a new project once when Stitch refuses to draw in ours", async () => {
    const { admin, rpcs } = fakeAdmin([
      row({ kit_asset: "assets/kit1", kit_project: "old", kit_fingerprint: "x" }),
    ]);
    const { client, calls } = fakeClient();
    const generate = client.generate;
    client.generate = async (project, prompt, style) => {
      if (project === "old") {
        calls.generate.push([project, prompt, style]);
        throw new StitchError("no", 400, "Precondition check failed.", false);
      }
      return generate(project, prompt, style);
    };
    await runStitchDesign(admin, design(), deps(client));
    expect(calls.generate.map((c) => c[0])).toEqual(["old", "old", "pnew"]);
    expect(rpcs.find((r) => r.name === "finish_stitch_design")?.args.p_ok).toBe(true);
  });

  it("starts a new project when Stitch won't open ours", async () => {
    const { admin } = fakeAdmin([row({ kit_project: "old" })]);
    const { client, calls } = fakeClient({
      listScreens: async (p) => {
        if (p === "old") throw new StitchError("no", 400, "Precondition check failed.", false);
        return [];
      },
    });
    await runStitchDesign(admin, design(), deps(client));
    expect(calls.generate[0][0]).toBe("pnew");
  });

  it("says which step Stitch refused", async () => {
    const { admin, rpcs } = fakeAdmin([]);
    const { client } = fakeClient({
      createProject: async () => {
        throw new StitchError("no", 400, "Precondition check failed.", false);
      },
    });
    await runStitchDesign(admin, design(), deps(client));
    const done = rpcs.find((r) => r.name === "finish_stitch_design")?.args;
    expect(done?.p_ok).toBe(false);
    expect(String(done?.p_problem)).toContain("when we were opening our Stitch project");
  });
});

describe("copying a picked style", () => {
  it("keeps a newer style's tokens and notes, and finds its color in them", () => {
    const tokens = { color: { primary: { $value: "#2B4C7E" }, surface: { $value: "#FFF6E5" } } };
    const copy = copiedStyle("assets/a1", {
      name: "assets/a1",
      designSystem: {
        displayName: "Tuft look",
        theme: { headlineFont: "NEWSREADER" },
        manifestJson: JSON.stringify({ designMd: "# Warm and crafty", tokens }),
      },
    });
    expect(copy?.theme.customColor).toBe("#2b4c7e");
    expect(copy?.theme.designMd).toBe("# Warm and crafty");
    expect(JSON.parse(copy?.designTokens ?? "{}")).toEqual(tokens);
    expect(copy?.fingerprint).toMatch(/^picked-/);
  });

  it("passes on designTokens as Stitch gave them, only when well-formed", () => {
    const good = copiedStyle("assets/a1", {
      designSystem: { theme: { customColor: "#112233" }, designTokens: '{"a":1}' },
    });
    expect(good?.designTokens).toBe('{"a":1}');
    const bad = copiedStyle("assets/a1", {
      designSystem: { theme: { customColor: "#112233" }, designTokens: "{nope" },
    });
    expect(bad?.designTokens).toBeUndefined();
  });

  it("gives up only when there's no color anywhere", () => {
    expect(copiedStyle("assets/a1", { designSystem: { theme: {} } })).toBeNull();
  });
});
