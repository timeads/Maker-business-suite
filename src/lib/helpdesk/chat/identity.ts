import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Shoppers signed in on the business's own shop. The theme snippet
 * (`signedChatSnippet` in `form.ts`) signs "lowercased email|unix seconds"
 * with the workspace's chat secret (Liquid's `hmac_sha256`, hex), and the
 * bubble hands us `{ email, ts, sig }`. A good, recent signature means the
 * shop vouches for the email, so the chat may talk about that customer's
 * orders. Pure; the secret is read by the route (`chat_identity_key`).
 */

/** How long a signed page stays good for, and how far ahead a clock may run. */
export const IDENTITY_MAX_AGE_SECONDS = 24 * 3600;
export const IDENTITY_FUTURE_SECONDS = 5 * 60;

const HEX64 = /^[0-9a-f]{64}$/;
const EMAIL = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]{2,}$/;

export type ChatIdentity = { email: string; ts: number; sig: string };

/** What the page sent, if it has the shape of an identity at all. */
export function readIdentity(value: unknown): ChatIdentity | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  const ts = typeof raw.ts === "number" ? raw.ts : Number(raw.ts);
  const sig = typeof raw.sig === "string" ? raw.sig.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !EMAIL.test(email)) return null;
  if (!Number.isSafeInteger(ts) || ts <= 0) return null;
  if (!HEX64.test(sig)) return null;
  return { email, ts, sig };
}

/** The signature the theme makes: hex HMAC-SHA256 of "email|ts". */
export function signIdentity(secret: string, email: string, ts: number): string {
  return createHmac("sha256", secret).update(`${email.trim().toLowerCase()}|${ts}`).digest("hex");
}

/**
 * The email the shop vouched for, or null: no secret set, a signature that
 * doesn't match (compared in constant time), older than a day or from the
 * future.
 */
export function verifiedEmail(
  secret: string | null | undefined,
  value: unknown,
  nowMs = Date.now(),
): string | null {
  if (!secret || !HEX64.test(secret)) return null;
  const identity = readIdentity(value);
  if (!identity) return null;
  const age = nowMs / 1000 - identity.ts;
  if (age > IDENTITY_MAX_AGE_SECONDS || age < -IDENTITY_FUTURE_SECONDS) return null;
  const expected = Buffer.from(signIdentity(secret, identity.email, identity.ts), "utf8");
  const given = Buffer.from(identity.sig, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return identity.email;
}
