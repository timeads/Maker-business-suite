import { createSign } from "node:crypto";
/** Any event we write: it always carries the id we gave it. */
export type WritableEvent = { id: string } & Record<string, unknown>;

/**
 * ALL of our Google Calendar HTTP goes through here (plain fetch, no SDK).
 * We sign in as the workspace's own service account: a robot Google user
 * whose key the business pasted, and whom it has shared its calendar with
 * ("Make changes to events"). The key signs a short-lived token (RS256,
 * node:crypto); nothing is kept between runs.
 *
 * Reads are retried on a network error or a 5xx; writes are tried once
 * (the next run looks again and repairs anything left half done).
 */

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export type Fetch = typeof fetch;

export type ServiceAccount = { client_email: string; private_key: string };

/** The key JSON Google gives a service account, or null when it isn't one. */
export function parseServiceAccount(raw: string): ServiceAccount | null {
  try {
    const json = JSON.parse(raw) as Record<string, unknown>;
    if (
      json.type === "service_account" &&
      typeof json.client_email === "string" &&
      /^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(json.client_email) &&
      typeof json.private_key === "string" &&
      json.private_key.includes("PRIVATE KEY")
    ) {
      return { client_email: json.client_email, private_key: json.private_key };
    }
  } catch {
    // Not JSON at all.
  }
  return null;
}

/** A calendar's id as Google shows it under "Integrate calendar". */
export const CALENDAR_ID = /^[A-Za-z0-9._%+-]{1,200}@[A-Za-z0-9.-]{1,200}\.[A-Za-z]{2,}$/;

export class GoogleCalendarError extends Error {
  constructor(
    readonly status: number,
    readonly words: string,
  ) {
    super(`Google Calendar ${status}: ${words}`);
  }
  get isAuthError() {
    return this.status === 400 || this.status === 401;
  }
  get isNotFound() {
    return this.status === 404;
  }
  get isForbidden() {
    return this.status === 403;
  }
}

const b64url = (input: Buffer | string) =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The signed claim a service account trades for a token (exported for tests). */
export function signAssertion(account: ServiceAccount, nowSec: number): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: account.client_email,
      scope: CALENDAR_SCOPE,
      aud: TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(account.private_key))}`;
}

export type CalendarInfo = { name: string; accessRole: string };

export type GoogleCalendarClient = {
  /** The calendar's name and what the robot may do on it. */
  calendarInfo(): Promise<CalendarInfo>;
  /** Makes the event, or rewrites it when its id is already taken (an earlier copy, or a deleted one). */
  upsert(event: WritableEvent): Promise<"created" | "updated">;
  update(event: WritableEvent): Promise<void>;
  /** Changes only the fields given on an event we made. */
  patch(eventId: string, fields: Record<string, unknown>): Promise<void>;
  remove(eventId: string): Promise<void>;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function createGoogleCalendarClient(
  access: { account: ServiceAccount; calendarId: string },
  options: { fetchImpl?: Fetch; now?: () => number; wait?: (ms: number) => Promise<void> } = {},
): Promise<GoogleCalendarClient> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const wait = options.wait ?? sleep;
  const now = options.now ?? Date.now;

  let assertion: string;
  try {
    assertion = signAssertion(access.account, Math.floor(now() / 1000));
  } catch {
    throw new GoogleCalendarError(400, "the key couldn't be read");
  }
  const tokenRes = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const tokenBody = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!tokenRes.ok || typeof tokenBody.access_token !== "string") {
    throw new GoogleCalendarError(
      tokenRes.status >= 500 ? tokenRes.status : 401,
      String(tokenBody.error_description ?? tokenBody.error ?? "no token"),
    );
  }
  const token = tokenBody.access_token;
  const events = `${API}/calendars/${encodeURIComponent(access.calendarId)}/events`;

  async function call(method: string, url: string, body?: unknown): Promise<unknown> {
    const reading = method === "GET";
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        if (reading && attempt < 2) {
          await wait(500 * (attempt + 1));
          continue;
        }
        throw new GoogleCalendarError(0, "Google didn't answer");
      }
      if (reading && res.status >= 500 && attempt < 2) {
        await wait(500 * (attempt + 1));
        continue;
      }
      if (res.status === 204) return null;
      const json = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new GoogleCalendarError(res.status, json.error?.message ?? `HTTP ${res.status}`);
      }
      return json;
    }
  }

  const update = async (event: WritableEvent) => {
    await call("PUT", `${events}/${encodeURIComponent(event.id)}?sendUpdates=none`, event);
  };

  return {
    async calendarInfo() {
      const page = (await call("GET", `${events}?maxResults=1&singleEvents=true`)) as {
        summary?: string;
        accessRole?: string;
      };
      return {
        name: typeof page?.summary === "string" ? page.summary.slice(0, 200) : "",
        accessRole: typeof page?.accessRole === "string" ? page.accessRole : "",
      };
    },
    async upsert(event) {
      try {
        await call("POST", `${events}?sendUpdates=none`, event);
        return "created";
      } catch (err) {
        if (err instanceof GoogleCalendarError && err.status === 409) {
          await update(event);
          return "updated";
        }
        throw err;
      }
    },
    update,
    async patch(eventId, fields) {
      await call("PATCH", `${events}/${encodeURIComponent(eventId)}?sendUpdates=none`, fields);
    },
    async remove(eventId) {
      try {
        await call("DELETE", `${events}/${encodeURIComponent(eventId)}?sendUpdates=none`);
      } catch (err) {
        // Already gone is what we wanted.
        if (err instanceof GoogleCalendarError && (err.status === 404 || err.status === 410)) {
          return;
        }
        throw err;
      }
    },
  };
}
