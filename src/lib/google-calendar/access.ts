import { getProviderToken, type TokenDeps } from "../connections/tokens";
import { parseServiceAccount, type ServiceAccount } from "./client";

export type GoogleCalendarAccess = {
  connectionId: string;
  account: ServiceAccount;
  calendarId: string;
};

/**
 * One workspace's way in to its Google Calendar, read from Vault the only way
 * tokens are read (`getProviderToken`). Server-only. The result holds the
 * service account's private key: hand it to the calendar client and nowhere
 * else; never log it or return it to a browser.
 */
export async function getGoogleCalendarAccess(
  tenantId: string,
  deps?: TokenDeps,
): Promise<GoogleCalendarAccess> {
  const stored = await getProviderToken(tenantId, "google_calendar", deps);
  const account = parseServiceAccount(stored.token.access_token);
  if (!account) throw new Error("The stored Google Calendar key can't be read.");
  return { connectionId: stored.connectionId, account, calendarId: stored.externalAccountId };
}
