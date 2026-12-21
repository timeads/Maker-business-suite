import { describe, expect, it } from "vitest";
import {
  attentionReasons,
  auditWords,
  endOfDayUtc,
  entitlementsFor,
  filterAndSort,
  inviteState,
  planWords,
  rowEntitlements,
  toolSources,
  workspaceRowSchema,
  type WorkspaceRow,
} from "./facts";
import { PLANS, choosableModules, moduleChoiceProblem } from "@/lib/billing/plans";

const now = new Date("2026-12-10T12:00:00Z");

function row(overrides: Partial<WorkspaceRow> = {}): WorkspaceRow {
  return {
    tenant_id: "11111111-1111-4111-8111-111111111111",
    name: "Alice Rugs",
    slug: "alice-rugs",
    created_at: "2026-11-01T00:00:00Z",
    owner_email: "alice@a.test",
    member_count: 2,
    plan: "growth",
    status: "active",
    trial_end: null,
    current_period_end: "2026-12-21T00:00:00Z",
    cancel_at_period_end: false,
    grant_plan: null,
    grant_ends_at: null,
    extras: [],
    tools_off: [],
    connections: [{ provider: "shopify", health: "active" }],
    last_synced_at: "2026-12-10T11:00:00Z",
    failed_jobs_7d: 0,
    ai_tokens_month: 1200,
    ...overrides,
  };
}

describe("planWords", () => {
  const words = (r: WorkspaceRow) => planWords(rowEntitlements(r, now), r);

  it("names each billing state", () => {
    expect(words(row())).toMatchObject({ plan: "Growth", word: "Active", tone: "good" });
    expect(words(row({ status: "trialing", trial_end: "2026-12-14T00:00:00Z" }))).toMatchObject({
      word: "Trialing",
      date: { label: "trial ends", at: "2026-12-14T00:00:00Z" },
    });
    expect(words(row({ status: "past_due" }))).toMatchObject({ word: "Past due", tone: "bad" });
    expect(words(row({ status: "canceled" }))).toMatchObject({ plan: "Growth", word: "Ended" });
    expect(words(row({ plan: null, status: null }))).toMatchObject({ word: "No plan" });
  });

  it("shows a running grant as internal, and an ended one as whatever Stripe says", () => {
    expect(
      words(
        row({ status: "past_due", grant_plan: "studio", grant_ends_at: "2027-01-01T00:00:00Z" }),
      ),
    ).toMatchObject({
      plan: "Studio",
      word: "Internal",
      date: { label: "until", at: "2027-01-01T00:00:00Z" },
    });
    expect(
      words(
        row({ status: "past_due", grant_plan: "studio", grant_ends_at: "2026-12-01T00:00:00Z" }),
      ),
    ).toMatchObject({ plan: "Growth", word: "Past due" });
  });
});

describe("attention and ordering", () => {
  const calm = row();
  const failing = row({
    tenant_id: "22222222-2222-4222-8222-222222222222",
    name: "Bob Pottery",
    slug: "bob-pottery",
    owner_email: "bob@b.test",
    created_at: "2026-10-01T00:00:00Z",
    failed_jobs_7d: 3,
    connections: [{ provider: "quickbooks", health: "needs reconnect" }],
  });
  const late = row({
    tenant_id: "33333333-3333-4333-8333-333333333333",
    name: "Cara Candles",
    slug: "cara",
    owner_email: null,
    created_at: "2026-09-01T00:00:00Z",
    status: "past_due",
  });

  it("says why in plain words, and nothing when all is well", () => {
    expect(attentionReasons(calm, now)).toEqual([]);
    expect(attentionReasons(failing, now)).toEqual([
      "quickbooks needs reconnecting",
      "3 failed jobs this week",
    ]);
    expect(attentionReasons(late, now)).toEqual(["Payment is past due"]);
    // An internal plan sets a late payment aside.
    expect(attentionReasons({ ...late, grant_plan: "growth" }, now)).toEqual([]);
  });

  it("puts newest first, or the ones needing a look first", () => {
    const all = [late, calm, failing];
    expect(filterAndSort(all, "", "newest", now).map((r) => r.slug)).toEqual([
      "alice-rugs",
      "bob-pottery",
      "cara",
    ]);
    expect(filterAndSort(all, "", "attention", now).map((r) => r.slug)).toEqual([
      "bob-pottery",
      "cara",
      "alice-rugs",
    ]);
  });

  it("searches name, slug and owner's email", () => {
    const all = [late, calm, failing];
    expect(filterAndSort(all, " POTTERY ", "newest", now).map((r) => r.slug)).toEqual([
      "bob-pottery",
    ]);
    expect(filterAndSort(all, "cara", "newest", now)).toHaveLength(1);
    expect(filterAndSort(all, "alice@a", "newest", now)).toHaveLength(1);
    expect(filterAndSort(all, "nobody", "newest", now)).toEqual([]);
  });
});

describe("parsing what the database hands back", () => {
  it("drops anything that isn't a listed fact", () => {
    const parsed = workspaceRowSchema.parse({ ...row(), shopper_name: "Someone" });
    expect(parsed).not.toHaveProperty("shopper_name");
  });
});

describe("endOfDayUtc", () => {
  it("means through the end of the day", () => {
    expect(endOfDayUtc("2027-03-31")).toBe("2027-03-31T23:59:59.000Z");
  });
  it("refuses things that aren't a real day", () => {
    expect(endOfDayUtc("2027-02-30")).toBeNull();
    expect(endOfDayUtc("31/03/2027")).toBeNull();
    expect(endOfDayUtc("")).toBeNull();
  });
});

describe("auditWords", () => {
  it("reads as a sentence", () => {
    expect(auditWords("plan_grant.set", { plan: "growth", ends_at: null })).toBe(
      "Set an internal plan: Growth, no end date",
    );
    expect(auditWords("plan_grant.set", { plan: "studio", ends_at: "2027-01-01T23:59:59Z" })).toBe(
      "Set an internal plan: Studio until Jan 1, 2027",
    );
    expect(auditWords("sync.requeued", { provider: "shopify", queued: true })).toBe(
      "Asked for a fresh sync for shopify",
    );
    expect(auditWords("plan_grant.ended", {})).toBe("Ended the internal plan");
    expect(
      auditWords("customer_invite.claimed", {
        plan: "starter",
        ends_at: null,
        modules: ["bookings"],
      }),
    ).toBe("Signed up from an invite: Starter, no end date, picked Bookings");
  });
});

describe("inviteState", () => {
  it("is open only until it's used or withdrawn", () => {
    expect(inviteState({ claimed_at: null, revoked_at: null })).toMatchObject({ open: true });
    expect(inviteState({ claimed_at: "2027-01-02T00:00:00Z", revoked_at: null })).toMatchObject({
      label: "Used",
      open: false,
    });
    expect(inviteState({ claimed_at: null, revoked_at: "2027-01-02T00:00:00Z" })).toMatchObject({
      label: "Withdrawn",
      open: false,
    });
  });
});

describe("where each tool comes from", () => {
  const starter = {
    plan: "starter",
    status: "active",
    trial_end: null,
    current_period_end: "2026-12-21T00:00:00Z",
    cancel_at_period_end: false,
    selected_modules: ["bookings"],
  };
  const source = (key: string, rows: ReturnType<typeof toolSources>) =>
    rows.find((r) => r.key === key)!;

  it("names the plan, the pick, an extra and off, from the resolver's own answer", () => {
    const e = entitlementsFor("t", starter, null, now, [
      { tool: "stock", ends_at: "2027-01-31T23:59:59.000Z" },
      { tool: "mcp", ends_at: null },
    ]);
    const rows = toolSources(e);
    expect(rows.map((r) => r.key)).toEqual([
      "messages",
      "dashboard",
      "helpdesk",
      "bookings",
      "social",
      "stock",
      "shipping",
      "website",
      "mcp",
      "michaels",
      "texts",
      "eventbrite",
    ]);
    expect(source("dashboard", rows)).toMatchObject({ label: "In plan", on: true, extra: null });
    // On every plan by default (OPEN_ON_EVERY_PLAN).
    expect(source("website", rows)).toMatchObject({ label: "In plan", on: true, extra: null });
    expect(source("bookings", rows)).toMatchObject({ label: "Their pick", on: true });
    expect(source("texts", rows)).toMatchObject({
      label: "Their pick",
      note: "Comes with Bookings.",
      on: true,
    });
    expect(source("stock", rows)).toMatchObject({
      label: "Extra, until Jan 31, 2027",
      on: true,
      note: null,
      extra: { endsAt: "2027-01-31T23:59:59.000Z" },
    });
    expect(source("michaels", rows)).toMatchObject({ label: "With Stock's extra", on: true });
    expect(source("mcp", rows)).toMatchObject({ label: "Extra, no end date", on: true });
    expect(source("helpdesk", rows)).toMatchObject({ label: "Off", on: false, extra: null });
    // Every row's on/off is the resolver's.
    for (const row of rows) {
      const feature = ["mcp", "michaels", "texts", "eventbrite"].includes(row.key)
        ? row.key
        : `module.${row.key}`;
      expect(row.on, row.key).toBe(e.onPlan(feature as never));
    }
  });

  it("says when an extra is also in their plan or their pick", () => {
    const e = entitlementsFor("t", starter, null, now, [
      { tool: "dashboard", ends_at: null },
      { tool: "bookings", ends_at: null },
    ]);
    const rows = toolSources(e);
    expect(source("dashboard", rows)).toMatchObject({
      label: "Extra, no end date",
      note: "Also in their plan.",
    });
    expect(source("bookings", rows).note).toBe("Also their pick.");
  });

  it("shows everything off with no plan running, extras included", () => {
    const e = entitlementsFor("t", { ...starter, status: "canceled" }, null, now, [
      { tool: "stock", ends_at: null },
    ]);
    const rows = toolSources(e);
    expect(rows.every((r) => !r.on && r.label === "Off")).toBe(true);
  });

  it("counts the list's extras for each row", () => {
    const e = rowEntitlements(row({ plan: "starter", extras: ["shipping"] }), now);
    expect(e.can("module.shipping")).toBe(true);
    expect(e.can("module.stock")).toBe(false);
  });

  it("words the extra and pick entries of the record", () => {
    expect(
      auditWords("tool_grant.set", { tool: "stock", ends_at: "2027-01-31T23:59:59.000Z" }),
    ).toBe("Turned on an extra: Stock until Jan 31, 2027");
    expect(auditWords("tool_grant.set", { tool: "mcp", ends_at: null })).toBe(
      "Turned on an extra: Own Claude (MCP), no end date",
    );
    expect(auditWords("tool_grant.ended", { tool: "texts" })).toBe(
      "Ended an extra: Text reminders",
    );
    expect(auditWords("chosen_modules.set", { modules: ["helpdesk"] })).toBe(
      "Set their pick of tools: Help desk",
    );
    expect(auditWords("chosen_modules.set", { modules: [] })).toBe("Set their pick of tools: none");
  });
});

describe("the rule for a workspace's pick", () => {
  it("allows up to the plan's choices of tools it doesn't already have", () => {
    expect(moduleChoiceProblem(PLANS.starter, [])).toBeNull();
    expect(moduleChoiceProblem(PLANS.starter, ["stock"])).toBeNull();
    expect(moduleChoiceProblem(PLANS.starter, ["shipping"])).toBeNull();
    expect(moduleChoiceProblem(PLANS.starter, ["stock", "social"])).toBe("Pick one tool.");
    expect(moduleChoiceProblem(PLANS.starter, ["dashboard"])).toBe("Pick one tool.");
    expect(moduleChoiceProblem(PLANS.starter, ["teleport"])).toBe("Pick one tool.");
    expect(moduleChoiceProblem(PLANS.growth, ["stock"])).toBe(
      "This plan doesn't include a choice of tools.",
    );
    expect(moduleChoiceProblem(null, [])).toBe("This plan doesn't include a choice of tools.");
    expect(choosableModules(PLANS.starter)).toEqual([
      "helpdesk",
      "bookings",
      "social",
      "stock",
      "shipping",
    ]);
  });
});

describe("tools switched off on the admin page", () => {
  it("says a tool is switched off, and that its features went with it", () => {
    const e = rowEntitlements(row({ plan: "studio", tools_off: ["bookings"] }), now);
    const rows = toolSources(e);
    const bookings = rows.find((r) => r.key === "bookings");
    expect(bookings?.on).toBe(false);
    expect(bookings?.label).toBe("Switched off");
    expect(rows.find((r) => r.key === "texts")?.label).toBe("Off with Bookings");
    expect(rows.find((r) => r.key === "social")?.on).toBe(true);
  });

  it("words the record", () => {
    expect(auditWords("tools_off.set", { tools: ["dashboard", "stock"] })).toBe(
      "Changed which tools they see: switched off Money, Stock",
    );
    expect(auditWords("tools_off.set", { tools: [] })).toBe(
      "Changed which tools they see: every tool on",
    );
  });
});
