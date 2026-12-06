import { describe, expect, it } from "vitest";
import {
  brandLogoAssets,
  hasLogo,
  matchPhotos,
  matchWords,
  pickLogoAsset,
  pickPhoto,
  type TaggedAsset,
} from "./photo-match";

const asset = (
  id: string,
  title: string,
  tags: string[],
  mimeType = "image/jpeg",
): TaggedAsset => ({
  id,
  title,
  tags,
  mimeType,
});

// Newest first, as the library lists them.
const library = [
  asset("clip", "Workshop clip", ["workshop"], "video/mp4"),
  asset("logo", "Our logo", ["logo", "workshop"]),
  asset("logo-light", "Logo, white", ["logo-light"]),
  asset("ws-new", "IMG_2041", ["workshop", "studio"]),
  asset("ws-old", "Saturday class", ["workshop"]),
  asset("yarn", "Autumn yarn wall", ["yarn", "autumn sale"]),
  asset("slide", "Workshop poster", ["designed", "banner"]),
  asset("rug", "Blue rug", []),
];

describe("matching photos to words by their tags", () => {
  it("reads the words that matter, without the small ones or a plain plural", () => {
    expect([...matchWords("Our new Workshops are on this Saturday!")].sort()).toEqual([
      "saturday",
      "workshop",
    ]);
    expect(matchWords("a to the of").size).toBe(0);
  });

  it("picks by tag first, newest first, and says why", () => {
    const found = matchPhotos(library, "Two places left in the weekend workshops");
    expect(found.map((m) => m.asset.id)).toEqual(["ws-new", "ws-old", "slide"]);
    expect(found[0].reason).toBe("matched your tag: workshop");
    expect(found[0].tag).toBe("workshop");
    // A name counts for less than a tag, and says so.
    expect(found[2].reason).toBe("matched its name: Workshop poster");
    expect(found[2].score).toBeLessThan(found[0].score);
  });

  it("never offers a video or a logo, whatever they are tagged", () => {
    const ids = matchPhotos(library, "workshop logo studio", { limit: 10 }).map((m) => m.asset.id);
    expect(ids).not.toContain("clip");
    expect(ids).not.toContain("logo");
    expect(ids).not.toContain("logo-light");
  });

  it("needs every word of a tag, and ignores the tags the library adds itself", () => {
    expect(pickPhoto(library, "Our autumn update")).toMatchObject({
      asset: { id: "yarn" },
      reason: "matched its name: Autumn yarn wall",
    });
    expect(pickPhoto(library, "The autumn sale starts Friday")?.tag).toBe("autumn sale");
    expect(matchPhotos(library, "a designed banner")).toEqual([]);
  });

  it("gives one photo at most, skips ones already used, and gives none when nothing fits", () => {
    expect(pickPhoto(library, "workshop")?.asset.id).toBe("ws-new");
    expect(pickPhoto(library, "workshop", ["ws-new"])?.asset.id).toBe("ws-old");
    expect(pickPhoto(library, "workshop", ["ws-new", "ws-old", "slide"])).toBeNull();
    expect(pickPhoto(library, "something about glazing pots")).toBeNull();
    expect(pickPhoto(library, "")).toBeNull();
    expect(pickPhoto([], "workshop")).toBeNull();
  });

  it("finds the logo by its tag, and the light one for dark backgrounds", () => {
    expect(pickLogoAsset(library)?.id).toBe("logo");
    expect(pickLogoAsset(library, true)?.id).toBe("logo-light");
    const onlyDark = library.filter((a) => a.id !== "logo-light");
    expect(pickLogoAsset(onlyDark, true)?.id).toBe("logo");
    expect(pickLogoAsset(library.filter((a) => !a.id.startsWith("logo")))).toBeNull();
    // A video tagged as the logo is not a logo.
    expect(pickLogoAsset([asset("v", "", ["logo"], "video/mp4")])).toBeNull();
  });
});

describe("hasLogo", () => {
  const row = (tags: string[], mime_type = "image/png") => ({ id: "a", tags, mime_type });
  it("finds a logo in any capitalization, as the slip and email header do", () => {
    expect(hasLogo([row(["logo"])])).toBe(true);
    expect(hasLogo([row(["Logo"])])).toBe(true);
    expect(hasLogo([row(["shop", "LOGO"])])).toBe(true);
  });
  it("leaves out videos, other tags and the dark-background logo alone", () => {
    expect(hasLogo([row(["logo"], "video/mp4")])).toBe(false);
    expect(hasLogo([row(["logos"]), row(["logo-light"])])).toBe(false);
    expect(hasLogo([])).toBe(false);
  });
});

describe("brandLogoAssets", () => {
  const byId = (a: TaggedAsset) => `ws/${a.id}`;
  const shelf = [
    ...library,
    asset("second", "Second brand mark", ["logo-second"]),
    asset("second-light", "Second brand mark, white", ["logo-second-light"]),
    asset("second-clip", "", ["logo-second"], "video/mp4"),
  ];

  it("uses the tagged logos when the kit names none", () => {
    for (const kit of [null, undefined, { logo_on_light: null, logo_on_dark: null }]) {
      const logos = brandLogoAssets(shelf, kit, byId);
      expect(logos.onLight?.id).toBe("logo");
      expect(logos.onDark?.id).toBe("logo-light");
    }
  });

  it("uses the kit's own logos, by storage path", () => {
    const logos = brandLogoAssets(
      shelf,
      { logo_on_light: "ws/second", logo_on_dark: "ws/second-light" },
      byId,
    );
    expect(logos.onLight?.id).toBe("second");
    expect(logos.onDark?.id).toBe("second-light");
  });

  it("puts the light-background logo on dark too when that's all the kit names", () => {
    const logos = brandLogoAssets(shelf, { logo_on_light: "ws/second", logo_on_dark: null }, byId);
    expect(logos.onDark?.id).toBe("second");
  });

  it("never falls back to the tagged logo once the kit names one", () => {
    const gone = brandLogoAssets(shelf, { logo_on_light: "ws/deleted", logo_on_dark: null }, byId);
    expect(gone).toEqual({ onLight: null, onDark: null });
    const darkOnly = brandLogoAssets(
      shelf,
      { logo_on_light: null, logo_on_dark: "ws/second-light" },
      byId,
    );
    expect(darkOnly.onLight).toBeNull();
    expect(darkOnly.onDark?.id).toBe("second-light");
  });

  it("never picks a video", () => {
    const logos = brandLogoAssets(
      shelf,
      { logo_on_light: "ws/second-clip", logo_on_dark: null },
      byId,
    );
    expect(logos.onLight).toBeNull();
  });
});
