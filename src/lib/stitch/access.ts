import { getProviderToken, type TokenDeps } from "../connections/tokens";
import type { StitchAccess } from "./client";

/**
 * One workspace's way in to Stitch, read from Vault the only way tokens are
 * read (`getProviderToken`). Server-only. The result holds the API key: hand
 * it to the Stitch client and nowhere else; never log it or return it to a
 * browser.
 */
export async function getStitchAccess(tenantId: string, deps?: TokenDeps): Promise<StitchAccess> {
  const stored = await getProviderToken(tenantId, "stitch", deps);
  return { connectionId: stored.connectionId, key: stored.token.access_token };
}
