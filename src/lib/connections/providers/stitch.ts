import { randomUUID } from "node:crypto";
import { StitchError, createStitchClient } from "../../stitch/client";
import { ConnectError, type ConnectedAccount, type Fetch, type ProviderAdapter } from "../types";

const KEYS_ONLY = "Stitch connects with an API key. Paste it in the box and try again.";

/**
 * A workspace's own Google Stitch account, for designing marketing emails
 * (docs/stitch-emails.md). The business makes an API key in Stitch
 * (Settings → API Keys) and pastes it here; we prove it with one read of its
 * projects and keep it in Vault as the connection's token. Everything that
 * later talks to Stitch reads it through `getStitchAccess`.
 */
export function createStitchAdapter(fetchImpl?: Fetch): ProviderAdapter {
  return {
    key: "stitch",
    name: "Google Stitch",
    blurb: "Design marketing emails with Google Stitch, then change the words and pictures here",
    connectFields: [
      {
        name: "api_key",
        label: "API key",
        placeholder: "Paste your Stitch API key",
        help: "In Stitch (stitch.withgoogle.com), open your profile picture → Stitch settings → API Keys and make a key. We keep it locked away and never show it again.",
        secret: true,
      },
    ],
    configured: () => true,
    nothingToSync: true,
    pollEveryHours: null,
    disconnectNote:
      "We'll forget your Stitch key: new designs stop. Emails you already kept stay as they are.",

    beginConnect() {
      throw new ConnectError(KEYS_ONLY);
    },
    async completeConnect() {
      throw new ConnectError(KEYS_ONLY);
    },

    async connectWithKey(input): Promise<ConnectedAccount> {
      const key = (input.api_key ?? "").trim();
      if (!/^[A-Za-z0-9_.-]{20,200}$/.test(key)) {
        throw new ConnectError(
          "That doesn't look like a Stitch API key. Copy it again from Stitch settings → API Keys.",
        );
      }
      try {
        await createStitchClient({ key }, { fetchImpl, maxRetries: 1 }).listProjects();
      } catch (err) {
        if (err instanceof StitchError && err.isAuthError) {
          throw new ConnectError("Stitch didn't accept that key. Check you copied all of it.");
        }
        throw new ConnectError(
          "We couldn't reach Stitch to check that key. Try again in a moment.",
        );
      }
      return {
        // A key says nothing about whose it is, and an account id must be one
        // of a kind across workspaces, so each connection gets its own.
        externalAccountId: `stitch-${randomUUID()}`,
        displayName: "Google Stitch",
        scopes: [],
        token: { access_token: key },
        metadata: {},
      };
    },

    async refresh(token) {
      return token;
    },
    async disconnect() {},
    async sync() {
      return {};
    },
  };
}
