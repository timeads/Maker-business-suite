import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readIdentity, signIdentity, verifiedEmail } from "./identity";

const SECRET = "0123456789abcdef".repeat(4);
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const ts = Math.floor(NOW / 1000);
/** What Liquid's `hmac_sha256` makes of "email|ts" with the secret. */
const liquid = (email: string, at: number, secret = SECRET) =>
  createHmac("sha256", secret).update(`${email}|${at}`).digest("hex");

describe("a shopper signed in on the shop", () => {
  it("signs the way the theme does, over the lowercased email", () => {
    expect(signIdentity(SECRET, " Sam@Example.com ", ts)).toBe(liquid("sam@example.com", ts));
  });

  it("vouches for a good, recent signature", () => {
    const identity = { email: "Sam@Example.com", ts, sig: liquid("sam@example.com", ts) };
    expect(verifiedEmail(SECRET, identity, NOW)).toBe("sam@example.com");
    // The time may come as text from a data attribute.
    expect(verifiedEmail(SECRET, { ...identity, ts: String(ts) }, NOW)).toBe("sam@example.com");
    // Upper-case hex reads the same.
    expect(verifiedEmail(SECRET, { ...identity, sig: identity.sig.toUpperCase() }, NOW)).toBe(
      "sam@example.com",
    );
  });

  it("refuses another email, another secret or a changed time", () => {
    const sig = liquid("sam@example.com", ts);
    expect(verifiedEmail(SECRET, { email: "pat@example.com", ts, sig }, NOW)).toBeNull();
    expect(verifiedEmail("f".repeat(64), { email: "sam@example.com", ts, sig }, NOW)).toBeNull();
    expect(verifiedEmail(SECRET, { email: "sam@example.com", ts: ts - 1, sig }, NOW)).toBeNull();
  });

  it("refuses a signature older than a day or from the future", () => {
    const old = ts - 24 * 3600 - 1;
    expect(
      verifiedEmail(SECRET, { email: "a@b.co", ts: old, sig: liquid("a@b.co", old) }, NOW),
    ).toBeNull();
    const day = ts - 24 * 3600 + 60;
    expect(
      verifiedEmail(SECRET, { email: "a@b.co", ts: day, sig: liquid("a@b.co", day) }, NOW),
    ).toBe("a@b.co");
    const ahead = ts + 10 * 60;
    expect(
      verifiedEmail(SECRET, { email: "a@b.co", ts: ahead, sig: liquid("a@b.co", ahead) }, NOW),
    ).toBeNull();
    const skew = ts + 60;
    expect(
      verifiedEmail(SECRET, { email: "a@b.co", ts: skew, sig: liquid("a@b.co", skew) }, NOW),
    ).toBe("a@b.co");
  });

  it("vouches for nobody without a secret or with a malformed identity", () => {
    const identity = { email: "a@b.co", ts, sig: liquid("a@b.co", ts) };
    expect(verifiedEmail(null, identity, NOW)).toBeNull();
    expect(verifiedEmail("short", identity, NOW)).toBeNull();
    expect(readIdentity(null)).toBeNull();
    expect(readIdentity("x")).toBeNull();
    expect(readIdentity({ email: "not an email", ts, sig: identity.sig })).toBeNull();
    expect(readIdentity({ email: "a@b.co", ts: 1.5, sig: identity.sig })).toBeNull();
    expect(readIdentity({ email: "a@b.co", ts, sig: "abc" })).toBeNull();
  });
});
