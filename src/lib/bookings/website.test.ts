import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEBSITE,
  allowedReturnTo,
  originsFromText,
  parseWebsite,
  returnToWith,
  websiteOrigin,
} from "./website";

const site = parseWebsite({ version: 1, origins: ["https://tiernanalexander.com"] });

describe("the business's website address", () => {
  it("is read as an https origin, with or without the https typed", () => {
    expect(websiteOrigin("tiernanalexander.com")).toBe("https://tiernanalexander.com");
    expect(websiteOrigin("https://TiernanAlexander.com/")).toBe("https://tiernanalexander.com");
    expect(websiteOrigin("http://tiernanalexander.com")).toBeNull();
    expect(websiteOrigin("https://tiernanalexander.com/classes")).toBeNull();
    expect(websiteOrigin("https://me:pw@tiernanalexander.com")).toBeNull();
    expect(websiteOrigin("https://tiernanalexander.com:8443")).toBeNull();
    expect(websiteOrigin("https://localhost")).toBeNull();
    expect(websiteOrigin("javascript:alert(1)")).toBeNull();
    expect(websiteOrigin("")).toBeNull();
  });

  it("takes one address per line or comma, and says which ones it couldn't read", () => {
    expect(
      originsFromText(
        "tiernanalexander.com/\nhttps://www.tiernanalexander.com, tiernanalexander.com",
      ),
    ).toEqual({
      origins: ["https://tiernanalexander.com", "https://www.tiernanalexander.com"],
      bad: [],
    });
    expect(originsFromText("http://insecure.example\n\n").bad).toEqual(["http://insecure.example"]);
    expect(originsFromText("  ")).toEqual({ origins: [], bad: [] });
  });

  it("falls back to no addresses when the stored setting can't be read", () => {
    expect(parseWebsite(undefined)).toEqual(DEFAULT_WEBSITE);
    expect(parseWebsite({ version: 1, origins: ["http://bad.example"] })).toEqual(DEFAULT_WEBSITE);
    expect(DEFAULT_WEBSITE.origins).toEqual([]);
  });
});

describe("return_to", () => {
  it("is used only when its origin is exactly one the business listed", () => {
    const page = "https://tiernanalexander.com/classes/intro-to-clay-2027-01-16";
    expect(allowedReturnTo(page, site)).toBe(page);
    expect(allowedReturnTo("https://www.tiernanalexander.com/classes/x", site)).toBeNull();
    expect(allowedReturnTo("http://tiernanalexander.com/classes/x", site)).toBeNull();
    expect(allowedReturnTo("https://tiernanalexander.com.evil.example/x", site)).toBeNull();
    expect(allowedReturnTo("https://evil.example/?https://tiernanalexander.com", site)).toBeNull();
    expect(allowedReturnTo("https://user@tiernanalexander.com/x", site)).toBeNull();
    expect(allowedReturnTo("https://tiernanalexander.com:444/x", site)).toBeNull();
    expect(allowedReturnTo("//tiernanalexander.com/x", site)).toBeNull();
    expect(allowedReturnTo("/classes/x", site)).toBeNull();
    expect(allowedReturnTo("not a url", site)).toBeNull();
    expect(allowedReturnTo("", site)).toBeNull();
    expect(allowedReturnTo(page, DEFAULT_WEBSITE)).toBeNull();
  });

  it("drops the page's own query and fragment, so ours replace them", () => {
    const page = allowedReturnTo(
      "https://tiernanalexander.com/classes/intro?error=full&utm=x#book",
      site,
    );
    expect(page).toBe("https://tiernanalexander.com/classes/intro");
    expect(returnToWith(page!, { error: "details" })).toBe(
      "https://tiernanalexander.com/classes/intro?error=details",
    );
    expect(returnToWith(page!, { notice: "cancelled" })).toBe(
      "https://tiernanalexander.com/classes/intro?notice=cancelled",
    );
  });
});
