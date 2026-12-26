import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfirmOutcome } from "@/lib/email-list/public-pages";

let outcome: ConfirmOutcome = "confirmed";
const tokens: string[] = [];

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/lib/email-list/public-pages", () => ({
  confirmByToken: async (token: string) => {
    tokens.push(token);
    return outcome;
  },
}));

const { confirmSubscription } = await import("./actions");

async function press(token: unknown): Promise<string> {
  const form = new FormData();
  if (typeof token === "string") form.set("token", token);
  try {
    await confirmSubscription(form);
  } catch (error) {
    return (error as { to: string }).to;
  }
  throw new Error("expected a redirect");
}

beforeEach(() => {
  outcome = "confirmed";
  tokens.length = 0;
});

describe("Yes, add me", () => {
  it("confirms the link's person and shows the page with the result", async () => {
    expect(await press("c.a.b.1.sig")).toBe("/subscribe/confirm/c.a.b.1.sig?result=confirmed");
    expect(tokens).toEqual(["c.a.b.1.sig"]);
  });

  it("carries every other answer back to the page", async () => {
    for (const result of ["already", "gone", "expired", "bad", "off", "failed"] as const) {
      outcome = result;
      expect(await press("c.x")).toBe(`/subscribe/confirm/c.x?result=${result}`);
    }
  });

  it("keeps an odd token inside the path", async () => {
    outcome = "bad";
    expect(await press("../../x?y#z")).toBe(
      `/subscribe/confirm/${encodeURIComponent("../../x?y#z")}?result=bad`,
    );
    expect(await press(undefined)).toBe("/subscribe/thanks?error=failed");
  });
});
