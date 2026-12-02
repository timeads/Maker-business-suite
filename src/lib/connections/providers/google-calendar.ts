import {
  CALENDAR_ID,
  GoogleCalendarError,
  createGoogleCalendarClient,
  parseServiceAccount,
} from "../../google-calendar/client";
import { ConnectError, type ConnectedAccount, type Fetch, type ProviderAdapter } from "../types";

const KEYS_ONLY =
  "Google Calendar connects with your service account's key. Paste it in the box and try again.";

/**
 * A workspace's own Google Calendar, kept in step with its workshop dates
 * (docs/google-calendar.md). The business pastes the key of a Google service
 * account (a robot Google user of its own) and the id of a calendar it has
 * shared with that robot ("Make changes to events"). We prove both with one
 * read of the calendar and keep the key in Vault as the connection's token;
 * the calendar's id is the account id, and its name and the robot's address
 * are kept as metadata (nothing secret) so the settings page can show who the
 * calendar must be shared with. Everything that later talks to Google reads
 * the key through `getGoogleCalendarAccess` (lib/google-calendar/access.ts).
 */
export function createGoogleCalendarAdapter(fetchImpl?: Fetch): ProviderAdapter {
  return {
    key: "google_calendar",
    name: "Google Calendar",
    blurb: "Every workshop date on your own Google Calendar, with places taken kept up to date",
    connectFields: [
      {
        name: "service_account_key",
        label: "Service account key",
        placeholder: '{ "type": "service_account", … }',
        help: "In Google Cloud, open IAM & Admin → Service Accounts, pick your service account, then Keys → Add key → JSON. Open the file it downloads and paste everything in it. We keep it locked away and never show it again.",
        secret: true,
        multiline: true,
      },
      {
        name: "calendar_id",
        label: "Calendar id",
        placeholder: "something@group.calendar.google.com",
        help: "In Google Calendar, open the calendar's Settings and sharing, then Integrate calendar → Calendar ID.",
      },
    ],
    // Nothing of ours to configure: each workspace brings its own robot.
    configured: () => true,
    // The worker keeps it in step by itself; Settings → Bookings → Google Calendar has "Sync now".
    nothingToSync: true,
    pollEveryHours: null,
    disconnectNote:
      "We'll forget your key and stop keeping the calendar in step. Events already on it stay as they are.",

    beginConnect() {
      throw new ConnectError(KEYS_ONLY);
    },
    async completeConnect() {
      throw new ConnectError(KEYS_ONLY);
    },

    async connectWithKey(input): Promise<ConnectedAccount> {
      const raw = (input.service_account_key ?? "").trim();
      const calendarId = (input.calendar_id ?? "").trim();
      const account = parseServiceAccount(raw);
      if (!account) {
        throw new ConnectError(
          "That isn't a service account key. Paste everything in the JSON file Google downloads under Keys → Add key → JSON.",
        );
      }
      if (!CALENDAR_ID.test(calendarId)) {
        throw new ConnectError(
          "That doesn't look like a calendar id. Copy it from the calendar's Settings and sharing → Integrate calendar.",
        );
      }
      const share = `Share the calendar with ${account.client_email} and choose "Make changes to events", then try again.`;
      let info;
      try {
        const client = await createGoogleCalendarClient({ account, calendarId }, { fetchImpl });
        info = await client.calendarInfo();
      } catch (err) {
        if (err instanceof GoogleCalendarError) {
          if (err.isAuthError) {
            throw new ConnectError(
              "Google didn't accept that key. Make a new JSON key for the service account and paste it again.",
            );
          }
          if (err.isNotFound || err.isForbidden) {
            throw new ConnectError(
              `Google can't find that calendar for your service account. ${share}`,
            );
          }
        }
        throw new ConnectError(
          "We couldn't reach Google to check that key. Try again in a moment.",
        );
      }
      if (info.accessRole !== "writer" && info.accessRole !== "owner") {
        throw new ConnectError(
          `Your service account can see the calendar but can't add events. ${share}`,
        );
      }
      return {
        externalAccountId: calendarId,
        displayName: info.name || "Google Calendar",
        scopes: [],
        token: { access_token: raw },
        // Nothing secret: the robot's address is what the calendar is shared with.
        metadata: { client_email: account.client_email, calendar_name: info.name },
      };
    },

    // A key doesn't run out: a new one is pasted in.
    async refresh(token) {
      return token;
    },
    // Nothing to revoke on Google's side: we simply forget the key.
    async disconnect() {},
    async sync() {
      return {};
    },
  };
}
