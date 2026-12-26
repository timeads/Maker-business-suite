import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The links in list emails (docs/email-list.md). Each carries an id and an
 * HMAC-SHA256 signature made with EMAIL_LINK_SECRET (server only), so a link
 * can't be guessed or changed to point at someone else:
 *
 *   unsubscribe   "u.<send id>.<sig>"                         one campaign email
 *   confirm       "c.<tenant id>.<subscriber id>.<expires>.<sig>"  the double opt-in link
 *
 * Pure apart from reading the secret; the secret is passed in for tests.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** How long a confirmation link works. */
export const CONFIRM_DAYS = 7;

export function linkSecret(): string | null {
  const secret = process.env.EMAIL_LINK_SECRET ?? "";
  return secret.length >= 32 ? secret : null;
}

function sign(secret: string, purpose: string, parts: string[]): string {
  return createHmac("sha256", secret)
    .update(`${purpose}|${parts.join("|")}`)
    .digest("base64url");
}

function sameSig(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function unsubscribeToken(sendId: string, secret: string): string {
  if (!UUID.test(sendId)) throw new Error("unsubscribeToken needs a send id");
  return `u.${sendId}.${sign(secret, "unsubscribe", [sendId])}`;
}

/** The send id a link is for, or null when it isn't one of ours. */
export function readUnsubscribeToken(token: unknown, secret: string): string | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const [kind, sendId, sig, extra] = token.split(".");
  if (kind !== "u" || extra !== undefined || !sendId || !sig || !UUID.test(sendId)) return null;
  return sameSig(sig, sign(secret, "unsubscribe", [sendId])) ? sendId : null;
}

export function confirmToken(
  tenantId: string,
  subscriberId: string,
  secret: string,
  now: number = Date.now(),
): string {
  if (!UUID.test(tenantId) || !UUID.test(subscriberId)) {
    throw new Error("confirmToken needs a workspace and a subscriber");
  }
  const expires = String(Math.floor(now / 1000) + CONFIRM_DAYS * 86_400);
  return `c.${tenantId}.${subscriberId}.${expires}.${sign(secret, "confirm", [tenantId, subscriberId, expires])}`;
}

export type ConfirmRead =
  { ok: true; tenantId: string; subscriberId: string } | { ok: false; reason: "bad" | "expired" };

export function readConfirmToken(
  token: unknown,
  secret: string,
  now: number = Date.now(),
): ConfirmRead {
  if (typeof token !== "string" || token.length > 300) return { ok: false, reason: "bad" };
  const [kind, tenantId, subscriberId, expires, sig, extra] = token.split(".");
  if (
    kind !== "c" ||
    extra !== undefined ||
    !tenantId ||
    !subscriberId ||
    !sig ||
    !UUID.test(tenantId) ||
    !UUID.test(subscriberId) ||
    !/^\d{1,12}$/.test(expires ?? "")
  ) {
    return { ok: false, reason: "bad" };
  }
  if (!sameSig(sig, sign(secret, "confirm", [tenantId, subscriberId, expires]))) {
    return { ok: false, reason: "bad" };
  }
  if (Number(expires) * 1000 < now) return { ok: false, reason: "expired" };
  return { ok: true, tenantId, subscriberId };
}

/** The page a person lands on from the footer link. */
export const unsubscribePageUrl = (site: string, token: string) =>
  `${site.replace(/\/+$/, "")}/unsubscribe/${encodeURIComponent(token)}`;
/** The List-Unsubscribe address: a one-click POST (RFC 8058); a GET shows the page. */
export const oneClickUrl = (site: string, token: string) =>
  `${site.replace(/\/+$/, "")}/api/list/unsubscribe/${encodeURIComponent(token)}`;
/** The double opt-in link. */
export const confirmUrl = (site: string, token: string) =>
  `${site.replace(/\/+$/, "")}/subscribe/confirm/${encodeURIComponent(token)}`;
