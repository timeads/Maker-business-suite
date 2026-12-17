import { describe, expect, it } from "vitest";
import { WEBSITE_PHOTO_PATH, websitePhotoUrl } from "./photo-url";

const T = "11111111-2222-4333-8444-555555555555";
const P = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("websitePhotoUrl", () => {
  it("is the public bucket address", () => {
    expect(websitePhotoUrl(`${T}/${P}.jpg`, "https://x.supabase.co/")).toBe(
      `https://x.supabase.co/storage/v1/object/public/website/${T}/${P}.jpg`,
    );
  });

  it("reads the base from the environment by default", () => {
    const before = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://y.supabase.co";
    expect(websitePhotoUrl(`${T}/${P}.png`)).toBe(
      `https://y.supabase.co/storage/v1/object/public/website/${T}/${P}.png`,
    );
    if (before === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = before;
  });
});

describe("WEBSITE_PHOTO_PATH", () => {
  it("takes only <tenant>/<uuid>.jpg|png", () => {
    expect(WEBSITE_PHOTO_PATH.test(`${T}/${P}.jpg`)).toBe(true);
    expect(WEBSITE_PHOTO_PATH.test(`${T}/${P}.png`)).toBe(true);
    expect(WEBSITE_PHOTO_PATH.test(`${T}/${P}.gif`)).toBe(false);
    expect(WEBSITE_PHOTO_PATH.test(`${T}/../${P}.jpg`)).toBe(false);
    expect(WEBSITE_PHOTO_PATH.test(`${P}.jpg`)).toBe(false);
  });
});
