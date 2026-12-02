import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createGoogleCalendarAdapter } from "../connections/providers/google-calendar";
import { ConnectError } from "../connections/types";
import {
  CALENDAR_SCOPE,
  GoogleCalendarError,
  createGoogleCalendarClient,
  parseServiceAccount,
  signAssertion,
} from "./client";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const ROBOT = "robot@example-project.iam.gserviceaccount.com";
const KEY = JSON.stringify({ type: "service_account", client_email: ROBOT, private_key: pem });
const CAL = "studio@group.calendar.google.com";

type Call = { url: string; method: string; body?: string };
function fakeFetch(answer: (call: Call) => { status: number; body?: unknown }) {
  const calls: Call[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    const call = { url: String(url), method: init?.method ?? "GET", body: init?.body?.toString() };
    calls.push(call);
    if (call.url.startsWith("https://oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
    }
    const a = answer(call);
    return new Response(a.status === 204 ? null : JSON.stringify(a.body ?? {}), {
      status: a.status,
    });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("the service account key", () => {
  it("takes only a real service account key", () => {
    expect(parseServiceAccount(KEY)?.client_email).toBe(ROBOT);
    expect(parseServiceAccount("{}")).toBeNull();
    expect(parseServiceAccount("not json")).toBeNull();
    expect(
      parseServiceAccount(
        JSON.stringify({ type: "authorized_user", client_email: ROBOT, private_key: pem }),
      ),
    ).toBeNull();
  });

  it("signs a claim Google can check with the account's public key", () => {
    const jwt = signAssertion({ client_email: ROBOT, private_key: pem }, 1_800_000_000);
    const [h, c, s] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims).toMatchObject({
      iss: ROBOT,
      scope: CALENDAR_SCOPE,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
    const verify = createVerify("RSA-SHA256");
    verify.update(`${h}.${c}`);
    expect(verify.verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
  });
});

describe("the calendar client", () => {
  const account = { client_email: ROBOT, private_key: pem };

  it("rewrites an event whose id is taken, and treats a gone event as removed", async () => {
    const f = fakeFetch((call) =>
      call.method === "POST"
        ? { status: 409 }
        : call.method === "DELETE"
          ? { status: 410 }
          : { status: 200 },
    );
    const client = await createGoogleCalendarClient(
      { account, calendarId: CAL },
      { fetchImpl: f.impl },
    );
    const event = { id: "abc12", summary: "x" } as never;
    expect(await client.upsert(event)).toBe("updated");
    await client.remove("abc12");
    expect(f.calls.map((c) => c.method)).toEqual(["POST", "POST", "PUT", "DELETE"]);
    expect(f.calls[2].url).toContain(
      `/calendars/${encodeURIComponent(CAL)}/events/abc12?sendUpdates=none`,
    );
  });

  it("tries a read again after a server error, but never a write", async () => {
    let n = 0;
    const f = fakeFetch((call) => {
      if (call.method === "GET")
        return ++n < 2
          ? { status: 503 }
          : { status: 200, body: { summary: "Studio", accessRole: "writer" } };
      return { status: 500 };
    });
    const client = await createGoogleCalendarClient(
      { account, calendarId: CAL },
      { fetchImpl: f.impl, wait: async () => {} },
    );
    expect(await client.calendarInfo()).toEqual({ name: "Studio", accessRole: "writer" });
    await expect(client.update({ id: "abc12" } as never)).rejects.toBeInstanceOf(
      GoogleCalendarError,
    );
    expect(f.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });
});

describe("connecting Google Calendar", () => {
  const connect = (impl: typeof fetch, key = KEY, calendar_id = CAL) =>
    createGoogleCalendarAdapter(impl).connectWithKey!({ service_account_key: key, calendar_id });

  it("keeps the key in the token and only the robot's address and calendar name beside it", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { summary: "Studio", accessRole: "writer" } }));
    const account = await connect(f.impl);
    expect(account.externalAccountId).toBe(CAL);
    expect(account.displayName).toBe("Studio");
    expect(account.token.access_token).toBe(KEY);
    expect(account.metadata).toEqual({ client_email: ROBOT, calendar_name: "Studio" });
    expect(JSON.stringify(account.metadata)).not.toContain("PRIVATE KEY");
  });

  it("says who to share the calendar with when the robot can't write to it", async () => {
    const reader = fakeFetch(() => ({
      status: 200,
      body: { summary: "Studio", accessRole: "reader" },
    }));
    await expect(connect(reader.impl)).rejects.toThrow(ROBOT);
    const unshared = fakeFetch(() => ({ status: 404 }));
    await expect(connect(unshared.impl)).rejects.toThrow(/Make changes to events/);
  });

  it("refuses something that isn't a key or a calendar id", async () => {
    const f = fakeFetch(() => ({ status: 200 }));
    await expect(connect(f.impl, "hello")).rejects.toBeInstanceOf(ConnectError);
    await expect(connect(f.impl, KEY, "primary")).rejects.toThrow(/calendar id/);
    expect(f.calls).toHaveLength(0);
  });
});
