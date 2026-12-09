"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { newWorkspaceEmail, workspaceTemplates } from "@/lib/brand/email";
import {
  shortlistCatalog,
  tidyPicks,
  type CatalogItem,
  type CatalogRow,
} from "@/lib/brand/email-catalog";
import { emailLooks, logoForHeader, writeEmail } from "@/lib/brand/write-email";
import {
  MAX_LOOKS,
  exampleFromBytes,
  lookFromDoc,
  looksKeyFor,
  parseLooks,
  readEmailExample,
  type EmailLookSpec,
} from "@/lib/brand/email-looks";
import { loadBrandKit } from "@/lib/brand/brands";
import { BRAND_MODULE, type BrandKitConfig } from "@/lib/brand/kit";
import {
  normalizeDoc,
  normalizeSavedSections,
  renderDocHtml,
  normalizeTemplates,
  type EmailDoc,
  type EmailTemplate,
  type SavedSection,
} from "@/lib/design";
import { getEntitlements } from "@/lib/entitlements";
import {
  brandLogoAssets,
  pickPhoto,
  type KitLogos,
  type TaggedAsset,
} from "@/lib/social/photo-match";
import { publicAssetUrl } from "@/lib/social/worker";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

export type EmailState = { error?: string };

/** One way the written email could look, for the person to choose before the builder opens. */
export type EmailLookChoice = {
  /** A built-in look's name, or "saved:<id>" / "example" for one read from an example. */
  look: string;
  name: string;
  about: string;
  doc: EmailDoc;
  /** The email as it reads, for the preview. */
  html: string;
};
export type WriteEmailState = EmailState & {
  looks?: EmailLookChoice[];
  prompt?: string;
  notice?: string;
};

const SOCIAL_MODULE = "social";
const SHARED_KEYS = { sections: "email_sections", templates: "email_templates" } as const;
const UUID = /^[0-9a-f-]{36}$/i;
const NO_ACCESS = "Social isn't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/social/emails`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  return {
    tenant: ctx.tenant,
    role: ctx.role,
    entitlements,
    supabase: await createClient(),
  } as const;
}
type Ctx = Exclude<Awaited<ReturnType<typeof context>>, { error: string }>;

/** The brand picked on the form, if it names one. */
const brandOf = (formData: FormData) => {
  const raw = String(formData.get("brand_id") ?? "");
  return /^[0-9a-f-]{36}$/.test(raw) ? raw : null;
};

/** Notes which brand a new email is drawn in (the main brand's, when none was picked). */
async function keepBrand(ctx: Ctx, emailId: string, brandId: string | null) {
  if (!brandId) return;
  const { error } = await ctx.supabase.rpc("set_email_brand", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: emailId,
    p_brand_id: brandId,
  });
  if (error) console.error(`could not note an email's brand: ${error.message}`);
}

/** One brand's kit (the default's unless a brand is named). */
async function loadKit(ctx: Ctx, brandId?: string | null): Promise<BrandKitConfig | null> {
  return (await loadBrandKit(ctx.supabase, ctx.tenant.id, brandId)).kit;
}

/** `designed`: made in the designer, so it carries words of its own and isn't a photo. */
type Picture = TaggedAsset & { url: string; path: string; designed: boolean };

/** A brand's own looks, read from its examples (the main brand's unless one is named). Never stops an email. */
async function loadSavedLooks(ctx: Ctx, brandId: string | null): Promise<EmailLookSpec[]> {
  try {
    const { brand } = await loadBrandKit(ctx.supabase, ctx.tenant.id, brandId);
    const { data } = await ctx.supabase
      .from("configs")
      .select("body")
      .eq("tenant_id", ctx.tenant.id)
      .eq("module", BRAND_MODULE)
      .eq("key", looksKeyFor(brand?.kit_key))
      .maybeSingle();
    return parseLooks(data?.body);
  } catch {
    return [];
  }
}

/** The workspace's pictures with their names and tags, newest first. Videos and put-away files are left out. */
async function loadPictures(ctx: Ctx): Promise<Picture[]> {
  const { data } = await ctx.supabase
    .from("social_assets")
    .select("id, storage_path, title, tags, mime_type, design")
    .eq("tenant_id", ctx.tenant.id)
    .eq("hidden", false)
    .like("mime_type", "image/%")
    .order("created_at", { ascending: false })
    .limit(500);
  return (data ?? []).map((row) => ({
    designed: row.design !== null && row.design !== undefined,
    id: row.id as string,
    url: publicAssetUrl(row.storage_path as string),
    path: row.storage_path as string,
    title: (row.title as string) ?? "",
    tags: (row.tags as string[] | null) ?? [],
    mimeType: row.mime_type as string,
  }));
}

const CATALOG_COLUMNS =
  "external_id, title, variant_title, price, image_url, variant_image_url, product_url, product_status, hidden, tags";

/**
 * The shop's products that match what the email is about, from what the shop sync keeps (read as
 * the member; no cost is read). Never stops an email: a shop that isn't connected has none.
 */
async function loadCatalog(ctx: Ctx, ask: string): Promise<CatalogItem[]> {
  const rows: CatalogRow[] = [];
  try {
    for (let from = 0; from < 10_000; from += 1000) {
      const { data, error } = await ctx.supabase
        .from("stock_items")
        .select(CATALOG_COLUMNS)
        .eq("tenant_id", ctx.tenant.id)
        .order("title")
        .range(from, from + 999);
      if (error || !data) break;
      rows.push(...(data as unknown as CatalogRow[]));
      if (data.length < 1000) break;
    }
  } catch {
    return [];
  }
  return shortlistCatalog(rows, ask, ctx.tenant.currency || "USD");
}

/** A brand's logos: the ones its kit names, else the assets tagged `logo` and `logo-light`. */
const logosFrom = (pictures: Picture[], kit: KitLogos | null) => {
  const found = brandLogoAssets(pictures, kit, (picture) => picture.path);
  const onLight = found.onLight?.url ?? null;
  const light = found.onDark?.url ?? null;
  return { onLight, onDark: light === onLight ? null : light };
};

/** Starts a new email from one of the workspace's starters and opens it in the builder. */
export async function createEmail(
  slug: string,
  _prev: EmailState,
  formData: FormData,
): Promise<EmailState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const brandId = brandOf(formData);
  const kit = await loadKit(ctx, brandId);
  if (!kit) return { error: "Set up your brand kit first, so the email comes out in your colors." };
  const templateId = String(formData.get("template") ?? "") || null;
  const template = workspaceTemplates(kit).find((t) => t.id === templateId);
  const logos = logosFrom(await loadPictures(ctx), kit);
  const plain = newWorkspaceEmail(kit, template?.id ?? null);
  // The workspace's own logo, when one is tagged in its assets, in the copy that reads on the header.
  const logo = logoForHeader(plain, logos);
  const doc = logo ? newWorkspaceEmail(kit, template?.id ?? null, logo) : plain;
  const { data, error } = await ctx.supabase.rpc("save_email", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: null,
    p_doc: doc,
  });
  if (error || !data) {
    return {
      error: error?.message.includes("too_many_emails")
        ? "That's the most emails a workspace can keep. Delete some you no longer need."
        : "We couldn't start that email. Please try again.",
    };
  }
  await keepBrand(ctx, data as string, brandId);
  revalidatePath(`/w/${slug}/social/emails`);
  redirect(`/w/${slug}/emails/${data as string}`);
}

/**
 * Asks Claude to write an email from a sentence and lays the words out in three looks from the
 * workspace's own starter and kit, for the person to choose one (`keepEmailLook`). Nothing is
 * saved until they do, and nothing is sent.
 */
export async function writeEmailWithClaude(
  slug: string,
  _prev: WriteEmailState,
  formData: FormData,
): Promise<WriteEmailState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.SUPABASE_SECRET_KEY) {
    return { error: "Writing with Claude isn't switched on for this environment yet." };
  }
  const ask = String(formData.get("ask") ?? "")
    .trim()
    .slice(0, 2000);
  if (ask.length < 8) return { error: "Say what the email is about, in a sentence or two." };
  const brandId = brandOf(formData);
  const kit = await loadKit(ctx, brandId);
  if (!kit)
    return { error: "Set up your brand kit first, so the email sounds and looks like you." };

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { data: usage } = await ctx.supabase
    .from("usage_events")
    .select("quantity")
    .eq("tenant_id", ctx.tenant.id)
    .eq("type", "ai_tokens")
    .gte("occurred_at", monthStart.toISOString());
  const used = (usage ?? []).reduce((sum, row) => sum + Number(row.quantity), 0);
  if (used >= ctx.entitlements.limit("ai_credits")) {
    return {
      error:
        "You've used this month's AI allowance. It resets next month, or you can start from a template.",
    };
  }

  // A one-off example for this email only: read into a look alongside the writing, never kept.
  const file = formData.get("example");
  let example: ReturnType<typeof exampleFromBytes> | null = null;
  if (file instanceof File && file.size > 0) {
    example = exampleFromBytes(new Uint8Array(await file.arrayBuffer()));
    if ("error" in example) return { error: example.error, prompt: ask };
  }

  try {
    const [catalog, saved, read] = await Promise.all([
      loadCatalog(ctx, ask),
      loadSavedLooks(ctx, brandId),
      // A one-off example is read first, so Claude can write for its slots too.
      example && !("error" in example)
        ? readEmailExample(kit, example).catch(() => null)
        : Promise.resolve(null),
    ]);
    const oneOff = read?.ok ? [{ ...read.look, name: "From your example" }] : [];
    const offered = [...oneOff, ...saved].slice(0, 3);
    const draft = await writeEmail({
      kit,
      ask,
      catalog,
      looks: offered,
      today: new Intl.DateTimeFormat("en-US", {
        timeZone: ctx.tenant.timezone,
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      }).format(new Date()),
    });
    // Metered whether or not a draft came back: the tokens were spent.
    const { error: usageError } = await getAdminClient().rpc("record_usage", {
      p_tenant_id: ctx.tenant.id,
      p_type: "ai_tokens",
      p_quantity: draft.tokens + (read?.tokens ?? 0),
    });
    if (usageError) console.error(`Could not record AI usage: ${usageError.message}`);
    if (!draft.ok) {
      return {
        error:
          "Claude couldn't write this one. Try saying it another way, or start from a template.",
      };
    }
    // A photo to go with the words is chosen from the workspace's own assets by their tags and
    // names: what was asked for, and what the email turned out to be about. Nothing is fetched.
    const pictures = await loadPictures(ctx);
    const about = [
      ask,
      draft.written.subject,
      draft.written.banner.headline,
      ...draft.written.sections.map((section) => section.heading),
    ].join(" ");
    // Banners and slides made in the designer carry words of their own, so they never stand in
    // for a photo.
    const match = pickPhoto(
      pictures.filter((p) => !p.designed),
      about,
    );
    const looks = emailLooks(
      kit,
      draft.written,
      {
        photo: match ? { url: match.asset.url, alt: match.asset.title } : null,
        products: tidyPicks(draft.written.products, catalog, draft.written.product_badges),
        logos: logosFrom(pictures, kit),
      },
      offered,
    ).map((l) => (oneOff[0] && l.look === `saved:${oneOff[0].id}` ? { ...l, look: "example" } : l));
    return {
      prompt: ask,
      looks: looks.map((l) => ({ ...l, html: renderDocHtml(l.doc) })),
      ...(example && !read?.ok
        ? {
            notice:
              "Claude couldn't read a layout from your example, so here are your usual looks.",
          }
        : {}),
    };
  } catch (err) {
    console.error(`Email draft failed: ${err instanceof Error ? err.message : "unknown"}`);
    return { error: "Claude isn't answering right now. Try again in a minute." };
  }
}

/**
 * Keeps the look the person chose and opens it in the builder. The document came back from the
 * browser, so it is tidied and bounded like every other save.
 */
export async function keepEmailLook(
  slug: string,
  doc: EmailDoc,
  prompt: string,
  brandId: string | null,
): Promise<EmailState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const brand = brandId && /^[0-9a-f-]{36}$/.test(brandId) ? brandId : null;
  const { data, error } = await ctx.supabase.rpc("save_email", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: null,
    p_doc: normalizeDoc(doc),
    p_prompt: String(prompt ?? "").slice(0, 2000),
  });
  if (error || !data) {
    return {
      error: error?.message.includes("too_many_emails")
        ? "That's the most emails a workspace can keep. Delete some you no longer need."
        : "The email couldn't be saved. Please try again.",
    };
  }
  await keepBrand(ctx, data as string, brand);
  revalidatePath(`/w/${slug}/social/emails`);
  redirect(`/w/${slug}/emails/${data as string}`);
}

/** Saves the email being edited. The document is tidied and bounded first. */
export async function saveEmailDoc(slug: string, id: string, doc: EmailDoc): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx) throw new Error(String(ctx.error));
  if (!UUID.test(id)) throw new Error("Email not found");
  const { error } = await ctx.supabase.rpc("save_email", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: id,
    p_doc: normalizeDoc(doc),
  });
  if (error) throw new Error("The email could not be saved.");
}

export async function copyEmail(slug: string, id: string): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx || !UUID.test(id)) return;
  const { data: row } = await ctx.supabase
    .from("emails")
    .select("doc, fixed, title, brand_id")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", id)
    .maybeSingle();
  if (!row) return;
  if (row.fixed) {
    // An email kept from a Stitch design is copied as it is.
    await ctx.supabase.rpc("save_fixed_email", {
      p_tenant_id: ctx.tenant.id,
      p_email_id: null,
      p_fixed: row.fixed,
      p_title: `Copy of ${row.title as string}`.slice(0, 160),
      p_brand_id: (row.brand_id as string | null) ?? null,
    });
    revalidatePath(`/w/${slug}/social/emails`);
    return;
  }
  const doc = normalizeDoc(row.doc);
  const { data: copyId } = await ctx.supabase.rpc("save_email", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: null,
    p_doc: { ...doc, title: `Copy of ${row.title as string}`.slice(0, 120) },
  });
  // A copy is drawn in the same brand.
  if (copyId) await keepBrand(ctx, copyId as string, (row.brand_id as string | null) ?? null);
  revalidatePath(`/w/${slug}/social/emails`);
}

export async function deleteEmail(slug: string, id: string): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx || !UUID.test(id)) return;
  await ctx.supabase.rpc("remove_email", { p_tenant_id: ctx.tenant.id, p_email_id: id });
  revalidatePath(`/w/${slug}/social/emails`);
}

async function loadShared(ctx: Ctx, kind: keyof typeof SHARED_KEYS): Promise<unknown> {
  const { data } = await ctx.supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("module", SOCIAL_MODULE)
    .eq("key", SHARED_KEYS[kind])
    .maybeSingle();
  return (data?.body as { items?: unknown } | null)?.items ?? [];
}

async function storeShared(ctx: Ctx, kind: keyof typeof SHARED_KEYS, items: unknown[]) {
  if (!canManage(ctx.role)) throw new Error("Only owners and admins can change these.");
  const { error } = await ctx.supabase.rpc("save_config", {
    p_tenant_id: ctx.tenant.id,
    p_module: SOCIAL_MODULE,
    p_key: SHARED_KEYS[kind],
    p_body: { version: 1, items },
  });
  if (error) throw new Error("That could not be saved.");
}

/** Sections the workspace has kept to use again. */
export async function loadSavedSections(slug: string): Promise<SavedSection[]> {
  const ctx = await context(slug);
  if ("error" in ctx) return [];
  return normalizeSavedSections(await loadShared(ctx, "sections"));
}

export async function storeSavedSections(slug: string, list: SavedSection[]): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx) throw new Error(String(ctx.error));
  await storeShared(ctx, "sections", normalizeSavedSections(list));
}

/**
 * Keeps the email being edited as one of its brand's looks for "Write with Claude": the design
 * stays as it is and the words that change from email to email become slots, by rule
 * (`lookFromDoc`, no model). Owners and admins, at most six looks a brand.
 */
export async function saveEmailAsLook(
  slug: string,
  emailId: string,
  doc: EmailDoc,
  name: string,
): Promise<{ error?: string; saved?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!canManage(ctx.role)) return { error: "Only owners and admins can save looks." };
  let brandId: string | null = null;
  if (UUID.test(emailId)) {
    const { data } = await ctx.supabase
      .from("emails")
      .select("brand_id")
      .eq("tenant_id", ctx.tenant.id)
      .eq("id", emailId)
      .maybeSingle();
    brandId = (data?.brand_id as string | null) ?? null;
  }
  const { brand } = await loadBrandKit(ctx.supabase, ctx.tenant.id, brandId);
  const key = looksKeyFor(brand?.kit_key);
  const { data } = await ctx.supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("module", BRAND_MODULE)
    .eq("key", key)
    .maybeSingle();
  const items = parseLooks(data?.body);
  if (items.length >= MAX_LOOKS) {
    return {
      error: `You can keep up to ${MAX_LOOKS} looks. Remove one under Settings → Brand kit to add another.`,
    };
  }
  const look = lookFromDoc(doc, String(name ?? ""));
  if (!look)
    return { error: "Add a heading or some text first, so Claude has somewhere to write." };
  const { error } = await ctx.supabase.rpc("save_config", {
    p_tenant_id: ctx.tenant.id,
    p_module: BRAND_MODULE,
    p_key: key,
    p_body: { version: 1, items: [...items, look].slice(0, MAX_LOOKS) },
  });
  if (error) return { error: "The look couldn't be saved. Please try again." };
  revalidatePath(`/w/${slug}/settings/brand`);
  return { saved: look.name };
}

/** Templates the workspace has saved. */
export async function loadTemplates(slug: string): Promise<EmailTemplate[]> {
  const ctx = await context(slug);
  if ("error" in ctx) return [];
  return normalizeTemplates(await loadShared(ctx, "templates"));
}

export async function storeTemplates(slug: string, list: EmailTemplate[]): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx) throw new Error(String(ctx.error));
  await storeShared(ctx, "templates", normalizeTemplates(list));
}

/** The shop's products whose names match the words, for the builder's products block. */
export async function findShopProducts(
  slug: string,
  words: string,
): Promise<{ title: string; price: string; image: string; url: string }[]> {
  const ctx = await context(slug);
  if ("error" in ctx) return [];
  const items = await loadCatalog(ctx, String(words ?? "").slice(0, 200));
  return items.slice(0, 24).map(({ title, price, image, url }) => ({ title, price, image, url }));
}

/** The workspace's library photos, for the builder's photo picker and the banner designer. */
export async function listPhotos(
  slug: string,
): Promise<{ id: string; url: string; title: string; tags: string[] }[]> {
  const ctx = await context(slug);
  if ("error" in ctx) return [];
  return (await loadPictures(ctx)).map(({ id, url, title, tags }) => ({ id, url, title, tags }));
}

/** A brand's logos (the main brand's unless one is named), for the builder's logo block: for light backgrounds and for dark ones. */
export async function loadLogos(
  slug: string,
  brandId?: string | null,
): Promise<{ onLight: string | null; onDark: string | null }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { onLight: null, onDark: null };
  const [pictures, kit] = await Promise.all([loadPictures(ctx), loadKit(ctx, brandId)]);
  return logosFrom(pictures, kit);
}
