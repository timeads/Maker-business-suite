/**
 * The one fence for every server-side request the Website tool makes to an
 * address a person typed (the live site, the preview, a build hook): the host
 * must be a public name by its text (`isPublicHostName`), and every address
 * that name leads to must be on the public internet (`resolvesPublicly`), so
 * the server never reaches back inside a network. Checked before each request
 * and before each followed redirect. The lookup is passed in for tests.
 */

import { isPrivateAddress, parseIpv4, parseIpv6 } from "@/lib/design/link-check";

/** Every address a host name leads to. */
export type Resolve = (host: string) => Promise<string[]>;

const PRIVATE_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "localdomain",
  "lan",
  "home",
  "intranet",
  "corp",
  "test",
  "invalid",
  "example",
  "onion",
];

/** Whether a host name may be fetched at all, judged from its text: a public name, never an IP. */
export function isPublicHostName(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "" || host.startsWith("[") || host.includes(":")) return false;
  if (parseIpv6(host) || parseIpv4(host) !== null) return false;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return false;
  const last = host.split(".").pop() ?? "";
  return !/^\d+$/.test(last) && !PRIVATE_SUFFIXES.includes(last);
}

/** Looks a name up (every address, as the system resolver gives them). Server only. */
export async function defaultResolve(host: string): Promise<string[]> {
  const { lookup } = await import("node:dns/promises");
  const found = await lookup(host, { all: true, verbatim: true });
  return found.map((entry) => entry.address);
}

/**
 * Whether every address `host` leads to is public (loopback, private,
 * link-local, carrier-grade NAT, unique-local, multicast and the like are
 * refused). A name that can't be looked up, or leads nowhere, is refused too.
 */
export async function resolvesPublicly(
  host: string,
  resolve: Resolve = defaultResolve,
): Promise<boolean> {
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    return false;
  }
  return addresses.length > 0 && !addresses.some(isPrivateAddress);
}
