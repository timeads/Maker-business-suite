"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, type Role, type Tenant } from "@/lib/tenants";
import { countsProblem, menuItemProblem, shownCountsProblem } from "@/lib/website/menu";
import type { EditResult, MenuItemPatch, MenuItemResult } from "@/lib/website/types";

// The header menu a maker arranges herself (docs/website-menu.md). The same
// gate and words as `page-actions.ts`: a member who may open Website, in a
// workspace that can change things; every write is a checked database
// function, which refuses in plain words of its own. An item's words and link
// are checked here first with `menuItemProblem`, the twin of the database's
// `private.website_menu_item_ok`.

const NO_ACCESS = "Website isn't part of this workspace right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const OOPS = "That didn't save. Please try again.";
const CLASHED = "Someone else just changed this. Reload the page to see the latest.";
const NO_ITEM = "That menu item isn't here any more.";
const MOVED = "Things changed while you were moving them. Reload the page and try again.";
const TWO_LEVELS = "A submenu item can't have a submenu of its own.";
const HAS_CHILDREN =
  "This item has its own submenu. Move or remove those items first, then put it in a submenu.";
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
  console.error(`Website menu write failed: ${code}`);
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

/** The menu changed beyond one box (items added, moved, shown or hidden; the switch): pages re-read. */
function refresh(slug: string) {
  revalidatePath(`/w/${slug}/website`, "layout");
}

const uuid = z.string().uuid();
const isId = (value: unknown): value is string => uuid.safeParse(value).success;

const patchSchema = z
  .strictObject(
    {
      parent_id: uuid.nullable(),
      label: z.string(),
      link: z.string().nullable(),
      hidden: z.boolean(),
    },
    { error: "That isn't something a menu item has." },
  )
  .partial();

type ItemRow = {
  id: string;
  parent_id: string | null;
  label: string;
  link: string | null;
  hidden: boolean;
};

/** Every item of the menu (hidden ones too), as the member reads them. */
async function itemsOf(ctx: Ctx): Promise<ItemRow[] | null> {
  const { data, error } = await ctx.supabase
    .from("website_menu_items")
    .select("id, parent_id, label, link, hidden")
    .eq("tenant_id", ctx.tenant.id)
    .limit(1000);
  if (error) return null;
  return (data ?? []) as ItemRow[];
}

/**
 * The first time: copies today's automatic header into items and switches
 * the menu on. With items already there it only switches the menu on, so
 * the earlier items come back.
 */
export async function startMenu(slug: string): Promise<EditResult> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_start_menu", { p_tenant_id: ctx.tenant.id });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/** On: the header is the business's own menu. Off: back to the automatic header; the items stay. */
export async function setOwnMenu(slug: string, on: boolean): Promise<EditResult> {
  if (typeof on !== "boolean") return { error: OOPS };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_set_own_menu", {
    p_tenant_id: ctx.tenant.id,
    p_on: on,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/**
 * Changes an item (only the keys given), or adds one at the end of its level
 * when `id` is null. A link that is empty is no link. The words and link are
 * checked here first, with the item as it would be after the change; a new
 * item or a move to another level is held to the menu's limits (hidden items
 * counted), and a hidden item shown again to them over the shown items only.
 * Nothing else is: a menu a restore left over the limits can still be
 * renamed, relinked and hidden, as the database allows.
 */
export async function saveMenuItem(
  slug: string,
  id: string | null,
  patch: MenuItemPatch,
): Promise<MenuItemResult> {
  if (id !== null && !isId(id)) return { error: NO_ITEM };
  const parsed = patchSchema.safeParse(patch ?? {});
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? OOPS };
  const item: MenuItemPatch = { ...parsed.data };
  if (item.link !== undefined && (item.link === null || item.link.trim() === "")) {
    item.link = null;
  }

  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (id !== null && Object.keys(item).length === 0) {
    return { ok: true, id, revision: await revisionOf(ctx) };
  }

  const items = await itemsOf(ctx);
  if (!items) return { error: OOPS };
  const stored = id === null ? null : items.find((row) => row.id === id);
  if (id !== null && !stored) return { error: NO_ITEM };

  const parentId = item.parent_id !== undefined ? item.parent_id : (stored?.parent_id ?? null);
  if (parentId !== null) {
    const parent = items.find((row) => row.id === parentId);
    if (!parent || parent.id === id) return { error: NO_ITEM };
    if (parent.parent_id !== null) return { error: TWO_LEVELS };
    if (id !== null && items.some((row) => row.parent_id === id)) return { error: HAS_CHILDREN };
  }
  const problem = menuItemProblem(
    parentId === null,
    item.label ?? stored?.label ?? "",
    item.link !== undefined ? item.link : (stored?.link ?? null),
  );
  if (problem) return { error: problem };

  const moved = id === null || (item.parent_id !== undefined && parentId !== stored?.parent_id);
  const hidden = item.hidden ?? stored?.hidden ?? false;
  const after = [
    ...items.filter((row) => row.id !== id),
    { id: id ?? "new", parent_id: parentId, hidden },
  ];
  if (moved) {
    const over = countsProblem(after);
    if (over) return { error: over };
  } else if (stored?.hidden === true && !hidden) {
    const over = shownCountsProblem(after);
    if (over) return { error: over };
  }

  const { data, error } = await ctx.supabase.rpc("website_save_menu_item", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
    p_item: item,
  });
  if (error || typeof data !== "string") return { error: refusal(error) };
  if (moved || item.hidden !== undefined) refresh(slug);
  return { ok: true, id: data, revision: await revisionOf(ctx) };
}

/** Removes an item and its submenu (the editor asks first). */
export async function deleteMenuItem(slug: string, id: string): Promise<EditResult> {
  if (!isId(id)) return { error: NO_ITEM };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_delete_menu_item", {
    p_tenant_id: ctx.tenant.id,
    p_id: id,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}

/**
 * Puts the items of one level in this order: along the top when `parentId`
 * is null, else that item's submenu. It must be every item at that level.
 */
export async function orderMenu(
  slug: string,
  parentId: string | null,
  ids: string[],
): Promise<EditResult> {
  if (parentId !== null && !isId(parentId)) return { error: NO_ITEM };
  const parsed = z.array(uuid).max(100).safeParse(ids);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return { error: MOVED };
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { error } = await ctx.supabase.rpc("website_order_menu", {
    p_tenant_id: ctx.tenant.id,
    p_parent_id: parentId,
    p_ids: parsed.data,
  });
  if (error) return { error: refusal(error) };
  refresh(slug);
  return { ok: true, revision: await revisionOf(ctx) };
}
