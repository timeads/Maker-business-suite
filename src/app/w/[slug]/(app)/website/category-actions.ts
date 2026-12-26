"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, type Role, type Tenant } from "@/lib/tenants";
import {
  CATEGORY_LIMITS,
  CATEGORY_WORDS,
  categoryProblem,
  type CategoryPatch,
  type CategoryResult,
} from "@/lib/website/categories";
import { slugFrom } from "@/lib/website/sections";

// Categories of the work, and the two helpers that give classes and work a
// page of their own (docs/website-classes-work.md, the contract's §4.7). The
// same gate and words as `page-actions.ts`: a member who may open Website, in
// a workspace that can change things; every write is a checked database
// function, which refuses in plain words of its own and does the whole
// change in one transaction.

const NO_ACCESS = "Website isn't part of this workspace right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const OOPS = "That didn't save. Please try again.";
const CLASHED = "Someone else just changed this. Reload the page to see the latest.";
const NO_CATEGORY = "That category isn't here any more.";
const NO_PIECE = "That piece isn't here any more.";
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
 * someone else's change has its own words (an address taken a moment ago
 * included); anything else is our own short apology, never the database's
 * message.
 */
function refusal(error: { code?: string; message?: string } | null, fallback = OOPS): string {
  if (!error) return fallback;
  const code = error.code ?? "";
  if (code === "23505") return CLASHED;
  const message = error.message?.trim() ?? "";
  if (OUR_WORDS.has(code) && message !== "" && !/^permission denied\b/i.test(message)) {
    return message;
  }
  console.error(`Website category write failed: ${code}`);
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

/** Categories, pages or the menu changed: the editor's lists re-read. */
function refresh(slug: string) {
  revalidatePath(`/w/${slug}/website`, "layout");
}

const uuid = z.string().uuid();
const isId = (value: unknown): value is string => uuid.safeParse(value).success;
const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? OOPS;

const categorySchema = z
  .strictObject(
    {
      slug: z.string(),
      name: z.string(),
      description: z.string().nullable(),
    },
    { error: "That isn't something a category has." },
  )
  .partial();

type CategoryRow = { slug: string; name: string | null; description: string | null };

/**
 * Changes a category (only the keys given), or adds one at the end when `id`
 * is null. A new category needs a name; its address is made from the name
 * (`slugFrom`, never one another category has) unless one is given. Checked
 * here first with the database's own rule (`categoryProblem`).
 */
export async function saveCategory(
  slug: string,
  id: string | null,
  patch: CategoryPatch,
): Promise<CategoryResult> {
  if (id !== null && !isId(id)) return { error: NO_CATEGORY };
  const parsed = categorySchema.safeParse(patch ?? {});
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const change: CategoryPatch = { ...parsed.data };
  if (change.name !== undefined) change.name = change.name.trim();
  if (change.slug !== undefined) change.slug = change.slug.trim();
  if (change.description !== undefined) {
    change.description = change.description?.trim() ? change.description : null;
  }
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };

  const { data: rows, error: readError } = await ctx.supabase
    .from("website_piece_categories")
    .select("id, slug, name, description")
    .eq("tenant_id", ctx.tenant.id)
    .limit(200);
  if (readError) return { error: OOPS };
  const all = (rows ?? []) as (CategoryRow & { id: string })[];

  let whole: CategoryRow;
  if (id === null) {
    if (!change.name) return { error: CATEGORY_WORDS.name };
    if (all.length >= CATEGORY_LIMITS.count) return { error: CATEGORY_WORDS.count };
    if (!change.slug) {
      change.slug = slugFrom(change.name, new Set(all.map((row) => row.slug)));
    }
    whole = { slug: change.slug, name: change.name, description: change.description ?? null };
  } else {
    const stored = all.find((row) => row.id === id);
    if (!stored) return { error: NO_CATEGORY };
    if (Object.keys(change).length === 0) {
      return { ok: true, id, revision: await revisionOf(ctx) };
    }
    whole = { ...stored, ...change } as CategoryRow;
  }
  const problem = categoryProblem(whole.slug, whole.name ?? "", whole.description);
  if (problem) return { error: problem };
  if (all.some((row) => row.id !== id && row.slug === whole.slug)) {
    return { error: CATEGORY_WORDS.taken };
  }

  const { data, error } = await ctx.supabase.rpc("website_save_category", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
    p_category: change,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  refresh(slug);
  return { ok: true, id: data, revision: await revisionOf(ctx) };
}

/**
 * Removes a category. The database takes its id off every piece and clears
 * any work section showing only it, in the same transaction.
 */
export async function deleteCategory(slug: string, id: string): Promise<CategoryResult> {
  if (!isId(id)) return { error: NO_CATEGORY };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_delete_category", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/** Puts every category in this order (it must be all of them). */
export async function orderCategories(slug: string, ids: string[]): Promise<CategoryResult> {
  const parsed = z.array(uuid).max(200).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return { error: MOVED };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_order_categories", {
    p_tenant_id: ctx.tenant.id,
    p_ids: parsed.data,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/** Sets a piece's categories, the whole list (none is fine). Each must be one of hers. */
export async function setPieceCategories(
  slug: string,
  pieceId: string,
  ids: string[],
): Promise<CategoryResult> {
  if (!isId(pieceId)) return { error: NO_PIECE };
  const parsed = z
    .array(uuid)
    .max(CATEGORY_LIMITS.count)
    .safeParse(ids ?? []);
  if (!parsed.success) return { error: NO_CATEGORY };
  const unique = [...new Set(parsed.data.map((one) => one.toLowerCase()))];
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_set_piece_categories", {
    p_tenant_id: ctx.tenant.id,
    p_piece_id: pieceId,
    p_category_ids: unique,
  });
  if (error) return { error: refusal(error) };
  return { ok: true, id: pieceId, revision: await revisionOf(ctx) };
}

/** One of the two helpers: the new page's id, or the database's plain refusal. */
async function give(
  slug: string,
  fn: "website_give_classes_page" | "website_give_work_page",
): Promise<CategoryResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { data, error } = await ctx.supabase.rpc(fn, { p_tenant_id: ctx.tenant.id });
  if (error || typeof data !== "string") return { error: refusal(error) };
  refresh(slug);
  return { ok: true, id: data, revision: await revisionOf(ctx) };
}

/**
 * "Give classes their own page": a page `classes` with the classes as cards,
 * the home classes section cut to three with "See all classes", the opening's
 * button and the menu pointed at the new page (docs/website-classes-work.md).
 */
export async function giveClassesPage(slug: string): Promise<CategoryResult> {
  return give(slug, "website_give_classes_page");
}

/**
 * "Give your work its own page": a page `work` showing every piece with the
 * categories above, the home work section cut to six with "See all work",
 * and the menu pointed at the new page.
 */
export async function giveWorkPage(slug: string): Promise<CategoryResult> {
  return give(slug, "website_give_work_page");
}
