"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, type Role, type Tenant } from "@/lib/tenants";
import {
  PAGE_LIMITS,
  THEME_KEYS,
  anchorOk,
  isSectionKind,
  navLabelAllowed,
  NAV_LABEL_HOME_ONLY,
  slugFrom,
  slugOk,
  validateSection,
  validateSectionChange,
} from "@/lib/website/sections";
import type {
  DuplicateResult,
  EditResult,
  IdResult,
  PagePatch,
  PageResult,
  SectionInput,
  SectionResult,
} from "@/lib/website/types";

// Pages and sections of the website (docs/website-v2.md). The same gate and
// words as `actions.ts`: a member who may open Website, in a workspace that
// can change things; every write is a checked database function, which
// refuses in plain words of its own.

const NO_ACCESS = "Website isn't part of this workspace right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const OOPS = "That didn't save. Please try again.";
const CLASHED = "Someone else just changed this. Reload the page to see the latest.";
const NO_PAGE = "That page isn't here any more.";
const NO_SECTION = "That section isn't here any more.";
const MOVED = "Things changed while you were moving them. Reload the page and try again.";
/** The codes our own functions raise their plain words under (the migrations' `raise`s). */
const OUR_WORDS = new Set(["22023", "42501", "P0002"]);

type Ctx = {
  user: Awaited<ReturnType<typeof requireUser>>;
  tenant: Tenant;
  role: Role;
  supabase: Awaited<ReturnType<typeof createClient>>;
};

/** A member who may open Website and change things, in a workspace that can. */
async function context(slug: string): Promise<Ctx | { error: string }> {
  const user = await requireUser(`/w/${slug}/website`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS };
  // `can()` already answers for this person (tools per person included).
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.website")) return { error: NO_ACCESS };
  if (!entitlements.canWrite) return { error: READ_ONLY };
  return { user, tenant: ctx.tenant, role: ctx.role, supabase: await createClient() };
}

/**
 * Our functions refuse in plain words (22023, 42501, P0002); a clash with
 * someone else's change has its own words; anything else is our own short
 * apology, never the database's message.
 */
function refusal(error: { code?: string; message?: string } | null, fallback = OOPS): string {
  if (!error) return fallback;
  const code = error.code ?? "";
  if (code === "23505") return CLASHED;
  const message = error.message?.trim() ?? "";
  if (OUR_WORDS.has(code) && message !== "" && !/^permission denied\b/i.test(message)) {
    return message;
  }
  console.error(`Website page write failed: ${code}`);
  return fallback;
}

/** The draft's revision now, after a change. */
async function revisionOf(ctx: Ctx): Promise<number> {
  const { data } = await ctx.supabase
    .from("website_sites")
    .select("draft_revision")
    .eq("tenant_id", ctx.tenant.id)
    .maybeSingle();
  const n = Number((data as { draft_revision?: unknown } | null)?.draft_revision ?? 0);
  return Number.isSafeInteger(n) ? n : 0;
}

/** Which pages and sections there are, or their order, changed: the menu and lists re-read. */
function refresh(slug: string) {
  revalidatePath(`/w/${slug}/website`, "layout");
}

const uuid = z.string().uuid();
const isId = (value: unknown): value is string => uuid.safeParse(value).success;
const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? OOPS;

const words = (max: number, what: string) =>
  z.string().max(max, `${what} can be up to ${max.toLocaleString("en")} characters.`);

const pageSchema = z
  .strictObject(
    {
      title: words(PAGE_LIMITS.title, "A page's title"),
      slug: z.string().refine((slug) => slug === "" || slugOk(slug), {
        error:
          "A page's address can use small letters, numbers and dashes (up to 60), and can't be one the site keeps for itself, like classes or admin.",
      }),
      in_nav: z.boolean(),
      nav_label: words(PAGE_LIMITS.nav_label, "The menu name").nullable(),
      seo_title: words(PAGE_LIMITS.seo_title, "The search title").nullable(),
      seo_description: words(PAGE_LIMITS.seo_description, "The search description").nullable(),
    },
    { error: "That isn't something a page has." },
  )
  .partial();

/**
 * Makes the home page from today's words the first time pages open (a
 * workspace that has pages already just gets home's id).
 */
export async function ensurePages(slug: string): Promise<IdResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc("website_ensure_pages", {
    p_tenant_id: ctx.tenant.id,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  return { ok: true, id: data, revision: await revisionOf(ctx) };
}

/** The workspace's page addresses (home's '' included). */
async function takenSlugs(ctx: Ctx): Promise<Set<string> | null> {
  const { data, error } = await ctx.supabase
    .from("website_pages")
    .select("slug")
    .eq("tenant_id", ctx.tenant.id)
    .limit(1000);
  if (error) return null;
  return new Set(((data ?? []) as { slug: string }[]).map((row) => row.slug));
}

/**
 * Changes a page (only the keys given), or adds one at the end when `id` is
 * null. A new page's address is made from its title unless one is given.
 */
export async function savePage(
  slug: string,
  id: string | null,
  patch: PagePatch,
): Promise<PageResult> {
  if (id !== null && !isId(id)) return { error: NO_PAGE };
  const parsed = pageSchema.safeParse(patch ?? {});
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const page: PagePatch = { ...parsed.data };
  if (id === null) {
    page.title = page.title?.trim() || "New page";
    if (page.slug === undefined || page.slug === "") {
      const taken = await takenSlugs(ctx);
      if (!taken) return { error: OOPS };
      page.slug = slugFrom(page.title, taken);
    }
  } else if (Object.keys(page).length === 0) {
    return { ok: true, id, revision: await revisionOf(ctx) };
  }
  const { data, error } = await ctx.supabase.rpc("website_save_page", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
    p_page: page,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  // A new page, a new address or a change to the menu shows beyond this box.
  if (id === null || page.slug !== undefined || page.in_nav !== undefined || page.title) {
    refresh(slug);
  }
  return { ok: true, id: data, revision: await revisionOf(ctx) };
}

/** Removes a page and its sections (never home). */
export async function deletePage(slug: string, id: string): Promise<EditResult> {
  if (!isId(id)) return { error: NO_PAGE };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_delete_page", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/** Puts every page in this order (it must be all of them; home stays first). */
export async function orderPages(slug: string, ids: string[]): Promise<EditResult> {
  const parsed = z.array(uuid).max(100).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return { error: MOVED };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_order_pages", {
    p_tenant_id: ctx.tenant.id,
    p_ids: parsed.data,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

const ANCHOR_HELP =
  "A link name can use small letters, numbers and dashes, starting with a letter (up to 40).";

/**
 * Changes a section (only the keys given; `fields`, when given, whole), or
 * adds one to `pageId` below `after` (at the top when null). Its fields are
 * checked here first with the same rule as the database's.
 */
export async function saveSection(slug: string, input: SectionInput): Promise<SectionResult> {
  if (!input || typeof input !== "object") return { error: OOPS };
  const { id, pageId } = input;
  if (id !== null && !isId(id)) return { error: NO_SECTION };
  if (!isId(pageId)) return { error: NO_PAGE };
  const after = input.after ?? null;
  if (after !== null && !isId(after)) return { error: NO_SECTION };
  if (input.type !== undefined && !isSectionKind(input.type)) {
    return { error: "That isn't a kind of section we know." };
  }
  if (id === null && input.type === undefined) return { error: "Pick a kind of section to add." };

  const section: Record<string, unknown> = {};
  if (id === null) section.type = input.type;
  if (input.theme !== undefined) {
    if (input.theme !== null && !(THEME_KEYS as readonly string[]).includes(input.theme)) {
      return { error: "Pick one of the three looks." };
    }
    section.theme = input.theme;
  }
  if (input.anchor !== undefined) {
    const anchor = input.anchor?.trim() || null;
    if (anchor !== null && !anchorOk(anchor)) return { error: ANCHOR_HELP };
    section.anchor = anchor;
  }
  if (input.nav_label !== undefined) {
    const label = input.nav_label?.trim() ? input.nav_label : null;
    if (label !== null && label.length > PAGE_LIMITS.nav_label) {
      return { error: `The menu name can be up to ${PAGE_LIMITS.nav_label} characters.` };
    }
    section.nav_label = label;
  }
  if (input.hidden !== undefined) {
    if (typeof input.hidden !== "boolean") return { error: OOPS };
    section.hidden = input.hidden;
  }

  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };

  if (typeof section.nav_label === "string") {
    // A menu name only on home's sections (§4.2): the section's own page.
    let page = pageId;
    if (id !== null) {
      const { data, error } = await ctx.supabase
        .from("website_sections")
        .select("page_id")
        .eq("tenant_id", ctx.tenant.id)
        .eq("id", id)
        .maybeSingle();
      if (error) return { error: OOPS };
      const row = data as { page_id?: string } | null;
      if (!row?.page_id) return { error: NO_SECTION };
      page = row.page_id;
    }
    const { data, error } = await ctx.supabase
      .from("website_pages")
      .select("slug")
      .eq("tenant_id", ctx.tenant.id)
      .eq("id", page)
      .maybeSingle();
    if (error) return { error: OOPS };
    const row = data as { slug?: string } | null;
    if (typeof row?.slug !== "string") return { error: NO_PAGE };
    if (!navLabelAllowed(row.slug, section.nav_label)) return { error: NAV_LABEL_HOME_ONLY };
  }

  if (input.fields !== undefined || id === null) {
    // The kind decides what its fields may hold: a new section's is given,
    // an existing one's is read (it never changes).
    let type = input.type as string | undefined;
    let stored: unknown = null;
    if (id !== null) {
      const { data, error } = await ctx.supabase
        .from("website_sections")
        .select("type, fields")
        .eq("tenant_id", ctx.tenant.id)
        .eq("id", id)
        .maybeSingle();
      if (error) return { error: OOPS };
      const row = data as { type?: string; fields?: unknown } | null;
      if (!row?.type) return { error: NO_SECTION };
      if (type !== undefined && type !== row.type) {
        return { error: "A section's kind can't change. Add a new section instead." };
      }
      type = row.type;
      stored = row.fields ?? null;
    }
    // Fields handed back as the section keeps them aren't checked again (a
    // long v1 bio), as the database does.
    const checked =
      id === null
        ? validateSection(type ?? "", input.fields ?? {})
        : validateSectionChange(type ?? "", input.fields ?? {}, stored);
    if (!checked.ok) return { error: checked.error };
    section.fields = checked.fields;
  }

  if (id !== null && Object.keys(section).length === 0) {
    return { ok: true, id, revision: await revisionOf(ctx) };
  }
  const { data, error } = await ctx.supabase.rpc("website_save_section", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
    p_page_id: pageId,
    p_after: id === null ? after : null,
    p_section: section,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  // A new section, or one shown, hidden or renamed in the menu, changes more than its card.
  if (id === null || section.hidden !== undefined || section.nav_label !== undefined) {
    refresh(slug);
  }
  return { ok: true, id: data, revision: await revisionOf(ctx) };
}

/**
 * A copy of a section just below it (not the opening, classes or newsletter),
 * with the link name the database gave it (e.g. about-2), read back as the member.
 */
export async function duplicateSection(slug: string, id: string): Promise<DuplicateResult> {
  if (!isId(id)) return { error: NO_SECTION };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc("website_duplicate_section", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  refresh(slug);
  const { data: copy } = await ctx.supabase
    .from("website_sections")
    .select("anchor")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", data)
    .maybeSingle();
  const anchor = (copy as { anchor?: unknown } | null)?.anchor;
  return {
    ok: true,
    id: data,
    anchor: typeof anchor === "string" && anchorOk(anchor) ? anchor : null,
    revision: await revisionOf(ctx),
  };
}

export async function deleteSection(slug: string, id: string): Promise<EditResult> {
  if (!isId(id)) return { error: NO_SECTION };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_delete_section", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/** Puts every section of a page in this order (all of them; the opening stays first). */
export async function orderSections(
  slug: string,
  pageId: string,
  ids: string[],
): Promise<EditResult> {
  if (!isId(pageId)) return { error: NO_PAGE };
  const parsed = z.array(uuid).max(100).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return { error: MOVED };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_order_sections", {
    p_tenant_id: ctx.tenant.id,
    p_page_id: pageId,
    p_ids: parsed.data,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}
