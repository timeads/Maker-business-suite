import { describe, expect, it } from "vitest";
import {
  confirmToken,
  confirmUrl,
  oneClickUrl,
  readConfirmToken,
  readUnsubscribeToken,
  unsubscribePageUrl,
  unsubscribeToken,
} from "./tokens";

const SECRET = "s".repeat(40);
const OTHER = "o".repeat(40);
const SEND = "0b9c5e1e-3f0a-4d63-9a7e-2c1c8a6f4b11";
const TENANT = "6f1d2b3c-4a5e-4f60-8b7a-1c2d3e4f5a6b";
const SUB = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

describe("unsubscribe links", () => {
  it("round-trips the send id", () => {
    const token = unsubscribeToken(SEND, SECRET);
    expect(token.startsWith(`u.${SEND}.`)).toBe(true);
    expect(readUnsubscribeToken(token, SECRET)).toBe(SEND);
  });

  it("refuses a link signed with another secret, changed, or for another send", () => {
    const token = unsubscribeToken(SEND, SECRET);
    expect(readUnsubscribeToken(token, OTHER)).toBeNull();
    const other = "0b9c5e1e-3f0a-4d63-9a7e-2c1c8a6f4b12";
    expect(readUnsubscribeToken(token.replace(SEND, other), SECRET)).toBeNull();
    expect(readUnsubscribeToken(`${token}x`, SECRET)).toBeNull();
    expect(readUnsubscribeToken(`${token}.extra`, SECRET)).toBeNull();
  });

  it("refuses anything that isn't one", () => {
    for (const bad of [
      "",
      "test",
      "u..",
      `u.${SEND}`,
      `c.${SEND}.abc`,
      42,
      null,
      "u.x".repeat(100),
    ]) {
      expect(readUnsubscribeToken(bad, SECRET)).toBeNull();
    }
  });

  it("won't sign something that isn't a send id", () => {
    expect(() => unsubscribeToken("someone@example.com", SECRET)).toThrow();
  });
});

describe("confirm links", () => {
  const now = Date.UTC(2027, 3, 12, 12, 0, 0);

  it("round-trips workspace and subscriber", () => {
    const token = confirmToken(TENANT, SUB, SECRET, now);
    expect(readConfirmToken(token, SECRET, now)).toEqual({
      ok: true,
      tenantId: TENANT,
      subscriberId: SUB,
    });
  });

  it("stops working after seven days", () => {
    const token = confirmToken(TENANT, SUB, SECRET, now);
    expect(readConfirmToken(token, SECRET, now + 6 * 86_400_000).ok).toBe(true);
    expect(readConfirmToken(token, SECRET, now + 8 * 86_400_000)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("refuses a changed expiry, a swapped workspace or another secret", () => {
    const token = confirmToken(TENANT, SUB, SECRET, now);
    const parts = token.split(".");
    const later = [...parts];
    later[3] = String(Number(parts[3]) + 86_400 * 365);
    expect(readConfirmToken(later.join("."), SECRET, now)).toEqual({ ok: false, reason: "bad" });
    const swapped = [...parts];
    swapped[1] = SUB;
    swapped[2] = TENANT;
    expect(readConfirmToken(swapped.join("."), SECRET, now)).toEqual({ ok: false, reason: "bad" });
    expect(readConfirmToken(token, OTHER, now)).toEqual({ ok: false, reason: "bad" });
  });

  it("an unsubscribe link is never a confirm link, and back", () => {
    const unsub = unsubscribeToken(SEND, SECRET);
    expect(readConfirmToken(unsub, SECRET).ok).toBe(false);
    expect(readUnsubscribeToken(confirmToken(TENANT, SUB, SECRET), SECRET)).toBeNull();
  });
});

describe("addresses", () => {
  it("builds each page's address without a doubled slash", () => {
    expect(unsubscribePageUrl("https://app.example.com/", "u.a.b")).toBe(
      "https://app.example.com/unsubscribe/u.a.b",
    );
    expect(oneClickUrl("https://app.example.com", "u.a.b")).toBe(
      "https://app.example.com/api/list/unsubscribe/u.a.b",
    );
    expect(confirmUrl("https://app.example.com", "c.a.b.c.d")).toBe(
      "https://app.example.com/subscribe/confirm/c.a.b.c.d",
    );
  });
});
