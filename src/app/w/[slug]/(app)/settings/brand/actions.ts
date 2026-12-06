"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { APPEARANCE_KEY, appearanceSchema } from "@/lib/brand/appearance";
import { PHONE_BAR_MAX, PHONE_TOOLS } from "@/lib/nav/phone-bar";
import { loadBrandKit, loadBrands } from "@/lib/brand/brands";
import { draftBrandKit, type BrandGuide } from "@/lib/brand/draft";
import {
  BRAND_MODULE,
  FEELS,
  brandKitSchema,
  tidyColorName,
  tidyHex,
  type BrandKitConfig,
} from "@/lib/brand/kit";
import { FONT_MIME, brandFontUrl, sniffFont } from "@/lib/design/brand-fonts";
import {
  MAX_LOOKS,
  exampleFromBytes,
  looksKeyFor,
  parseLooks,
  readEmailExample,
  type EmailLookSpec,
} from "@/lib/brand/email-looks";
import { getEntitlements } from "@/lib/entitlements";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

export type BrandState = {
  error?: string;
  saved?: boolean;
  /** A kit Claude suggested. Shown for editing; never saved by itself. */
  draft?: BrandKitConfig;
  /** Changes with every suggestion so the editor starts afresh from it. */
  draftId?: number;
};

/** Twin of GUIDE_MAX_BYTES in the form; next.config's bodySizeLimit sits just above it. */
const MAX_GUIDE_BYTES = 20 * 1024 * 1024;
const MAX_GUIDE_IMAGE_BYTES = 5 * 1024 * 1024;

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/settings/brand`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: "We couldn't find that workspace." } as const;
  if (!canManage(ctx.role)) {
    return { error: "Only owners and admins can change the brand kit." } as const;
  }
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.canWrite) {
    return {
      error: "This workspace is read-only because its plan has ended. Pick a plan to make changes.",
    } as const;
  }
  return { tenant: ctx.tenant, entitlements, supabase: await createClient() } as const;
}

const text = (formData: FormData, name: string, max: number) =>
  String(formData.get(name) ?? "")
    .trim()
    .slice(0, max);

const tidySite = (value: string) =>
  value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .slice(0, 80);

async function readGuide(formData: FormData): Promise<BrandGuide | { error: string }> {
  const file = formData.get("guide_file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_GUIDE_BYTES)
      return {
        error: "Brand guides can be up to 20 MB. Try saving just the color and voice pages.",
      };
    const kind =
      file.type === "application/pdf"
        ? "pdf"
        : file.type === "image/png" || file.type === "image/jpeg"
          ? "image"
          : null;
    if (!kind) return { error: "Upload a PDF, PNG or JPEG, or paste the words instead." };
    // Claude reads a picture of up to 5 MB; a PDF can be bigger.
    if (kind === "image" && file.size > MAX_GUIDE_IMAGE_BYTES) {
      return { error: "A picture of your guide can be up to 5 MB. A PDF can be up to 20 MB." };
    }
    const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    return kind === "pdf"
      ? { kind, base64 }
      : { kind, base64, mediaType: file.type as "image/png" | "image/jpeg" };
  }
  const pasted = text(formData, "guide_text", 20000);
  if (pasted.length < 40) {
    return { error: "Upload your brand guide, or paste what it says (a few sentences at least)." };
  }
  return { kind: "text", text: pasted };
}

/** Asks Claude to suggest a kit, from answers or from an uploaded guide. Saves nothing. */
export async function suggestKit(
  slug: string,
  _prev: BrandState,
  formData: FormData,
): Promise<BrandState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.SUPABASE_SECRET_KEY) {
    return {
      error: "Drafting isn't switched on for this environment yet. You can fill it in by hand.",
    };
  }
  const site = tidySite(text(formData, "site", 120));
  const base = { workspaceName: ctx.tenant.name, site };
  let input: Parameters<typeof draftBrandKit>[0];
  if (formData.get("from") === "guide") {
    const guide = await readGuide(formData);
    if ("error" in guide) return { error: guide.error };
    input = { ...base, from: "guide", guide };
  } else {
    const makes = text(formData, "makes", 600);
    if (makes.length < 10) return { error: "Tell us a little about what you make first." };
    const feel = text(formData, "feel", 20);
    input = {
      ...base,
      from: "answers",
      answers: {
        makes,
        customers: text(formData, "customers", 600),
        personality: text(formData, "personality", 600),
        colours: text(formData, "colours", 300),
        feel: (FEELS as readonly string[]).includes(feel) ? feel : "minimal",
      },
    };
  }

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
    return { error: "This month's Claude allowance is used up. You can still fill it in by hand." };
  }

  try {
    const draft = await draftBrandKit(input);
    const { error: usageError } = await getAdminClient().rpc("record_usage", {
      p_tenant_id: ctx.tenant.id,
      p_type: "ai_tokens",
      p_quantity: draft.tokens,
    });
    if (usageError) console.error(`Could not record AI usage: ${usageError.message}`);
    if (!draft.ok) {
      return {
        error:
          input.from === "guide"
            ? "Claude couldn't read a brand kit out of that. Try a clearer file, or fill it in by hand."
            : "Claude couldn't put a kit together from that. Try saying a bit more, or fill it in by hand.",
      };
    }
    return { draft: draft.kit, draftId: Date.now() };
  } catch (err) {
    console.error(`Brand kit draft failed: ${err instanceof Error ? err.message : "unknown"}`);
    const status = (err as { status?: number } | null)?.status;
    if (input.from === "guide" && (status === 400 || status === 413)) {
      return {
        error:
          "That guide is too long for Claude to read in one go (it reads up to 100 pages). Try saving just the color and voice pages, or paste what it says.",
      };
    }
    return {
      error: "Claude isn't answering right now. Try again in a minute, or fill it in by hand.",
    };
  }
}

const list = (value: string) =>
  [
    ...new Set(
      value
        .split(/[,\n]/)
        .map((word) => word.trim().slice(0, 40))
        .filter(Boolean),
    ),
  ].slice(0, 15);

const MAX_FONT_BYTES = 4 * 1024 * 1024;

export type FontUpload = { error?: string; path?: string; url?: string; name?: string };

/**
 * Keeps one font file for the kit. Only what its own first bytes say is a font (WOFF2, WOFF,
 * TrueType or OpenType) is kept, under a random name in the workspace's folder of the public
 * `brand-fonts` bucket. Nothing changes in the kit until it is saved.
 */
export async function uploadBrandFont(slug: string, formData: FormData): Promise<FontUpload> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const file = formData.get("font");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a font file first." };
  if (file.size > MAX_FONT_BYTES) {
    return { error: "A font file can be up to 4 MB. A .woff2 file is usually much smaller." };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffFont(bytes);
  if (!kind) {
    return { error: "That doesn't look like a font file. Upload a .woff2, .woff, .ttf or .otf." };
  }
  const random = crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  const path = `${ctx.tenant.id}/font-${random}.${kind}`;
  const { error } = await getAdminClient()
    .storage.from("brand-fonts")
    .upload(path, bytes, { contentType: FONT_MIME[kind], upsert: false });
  if (error) return { error: "That font didn't upload. Please try again." };
  // The file's own name, tidied, as a starting name the person can change.
  const name = file.name
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .replace(/[^A-Za-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return { path, url: brandFontUrl(path), name: name || "My font" };
}

/** Saves the kit a person has looked over. */
export async function saveKit(
  slug: string,
  _prev: BrandState,
  formData: FormData,
): Promise<BrandState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };

  const names = formData.getAll("color_name").map(String);
  const hexes = formData.getAll("color_hex").map(String);
  const colors: { name: string; hex: string }[] = [];
  for (const [index, raw] of hexes.entries()) {
    const hex = tidyHex(raw);
    if (!hex)
      return {
        error: `"${raw}" isn't a color we can read. Use the picker or a code like #1f3d2b.`,
      };
    colors.push({ name: tidyColorName(names[index] ?? "", index), hex });
  }
  if (colors.length < 2) return { error: "A kit needs at least two colors: one dark, one light." };
  if (new Set(colors.map((c) => c.name)).size !== colors.length) {
    return { error: "Give each color its own name." };
  }

  // A kit's own logo must be a picture in this workspace's Assets; anything else is left off.
  const wantedLogos = ["logo_on_light", "logo_on_dark"].map((field) =>
    String(formData.get(field) ?? "").slice(0, 200),
  );
  const asked = wantedLogos.filter(Boolean);
  const known = new Set<string>();
  if (asked.length) {
    const { data: found } = await ctx.supabase
      .from("social_assets")
      .select("storage_path")
      .eq("tenant_id", ctx.tenant.id)
      .like("mime_type", "image/%")
      .in("storage_path", asked);
    for (const row of (found ?? []) as { storage_path: string }[]) known.add(row.storage_path);
  }
  const [logoOnLight, logoOnDark] = wantedLogos.map((path) =>
    known.has(path) && brandKitSchema.shape.logo_on_light.safeParse(path).success ? path : null,
  );

  const parsed = brandKitSchema.safeParse({
    version: 1,
    name: text(formData, "name", 80),
    site: tidySite(text(formData, "site", 120)),
    tagline: text(formData, "tagline", 120),
    about: text(formData, "about", 800),
    look: text(formData, "look", 400),
    voice: text(formData, "voice", 2000),
    words_to_use: list(text(formData, "words_to_use", 800)),
    words_to_avoid: list(text(formData, "words_to_avoid", 800)),
    feel: text(formData, "feel", 20),
    colors,
    logo_on_light: logoOnLight,
    logo_on_dark: logoOnDark,
    fonts: {
      heading: fontFrom(formData, "heading", ctx.tenant.id),
      body: fontFrom(formData, "body", ctx.tenant.id),
    },
  });
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return {
      error:
        field === "name"
          ? "Give your brand a name."
          : field === "site"
            ? "Write your website like yourshop.com."
            : field === "fonts"
              ? "Give each font a name using letters and numbers."
              : "Something in the kit isn't quite right. Check the fields and try again.",
    };
  }
  const brandId = String(formData.get("brand_id") ?? "");
  // Through the brand's own kit key (the main brand's is still "kit"), leaving a version row.
  const { error } = await ctx.supabase.rpc("save_brand_kit", {
    p_tenant_id: ctx.tenant.id,
    p_brand_id: UUID.test(brandId) ? brandId : null,
    p_body: parsed.data,
  });
  if (error) return { error: "We couldn't save that. Please try again." };
  revalidatePath(`/w/${slug}`, "layout");
  return { saved: true };
}

/** One of the kit's fonts from the form: only a file in this workspace's own folder, with a usable name. */
function fontFrom(formData: FormData, role: "heading" | "body", tenantId: string) {
  const path = String(formData.get(`font_${role}_path`) ?? "");
  if (!path || !path.startsWith(`${tenantId}/`)) return null;
  const name = String(formData.get(`font_${role}_name`) ?? "")
    .replace(/[^A-Za-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  const fallback = formData.get(`font_${role}_fallback`) === "serif" ? "serif" : "sans";
  return { name: name || (role === "heading" ? "Heading font" : "Body font"), path, fallback };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type BrandListState = { error?: string; message?: string };

const BRAND_ERRORS: Record<string, string> = {
  needs_name: "Give the brand a name.",
  default_brand: "The main brand can't be put away. Make another brand the main one first.",
  too_many_brands: "That's as many brands as a workspace can keep.",
  has_accounts:
    "Some social accounts still post as this brand. Move them to another brand under Settings → Social accounts first.",
};
const brandError = (error: { message: string }) =>
  BRAND_ERRORS[error.message] ?? "We couldn't do that. Please try again.";

/**
 * Adds a brand. It starts with a copy of the main brand's kit (so its
 * designs work at once) under its own name, ready to be changed.
 */
export async function addBrand(
  slug: string,
  _prev: BrandListState,
  formData: FormData,
): Promise<BrandListState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const name = text(formData, "name", 80);
  if (!name) return { error: BRAND_ERRORS.needs_name };
  const brands = await loadBrands(ctx.supabase, ctx.tenant.id);
  const allowed = ctx.entitlements.limit("brands");
  if (brands.length >= allowed) {
    return {
      error: `Your plan keeps up to ${allowed} brands, counting ones put away. Upgrade your plan to add another.`,
    };
  }
  const { kit } = await loadBrandKit(ctx.supabase, ctx.tenant.id);
  const start = brandKitSchema.safeParse({
    ...(kit ?? {
      version: 1,
      colors: [
        { name: "ink", hex: "#1f2a2e" },
        { name: "paper", hex: "#f7f3ea" },
        { name: "accent", hex: "#c8742a" },
      ],
    }),
    name,
    // A new brand's site, words and logos are its own to fill in.
    site: "",
    tagline: "",
    logo_on_light: null,
    logo_on_dark: null,
  });
  if (!start.success) return { error: "We couldn't start that brand. Please try again." };
  const { data, error } = await ctx.supabase.rpc("add_brand", {
    p_tenant_id: ctx.tenant.id,
    p_name: name,
    p_kit: start.data,
  });
  if (error) return { error: brandError(error) };
  revalidatePath(`/w/${slug}`, "layout");
  redirect(`/w/${slug}/settings/brand?brand=${data as string}`);
}

export async function renameBrand(
  slug: string,
  _prev: BrandListState,
  formData: FormData,
): Promise<BrandListState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const brandId = String(formData.get("brand_id") ?? "");
  const name = text(formData, "name", 80);
  if (!UUID.test(brandId)) return { error: "We couldn't find that brand." };
  if (!name) return { error: BRAND_ERRORS.needs_name };
  const { error } = await ctx.supabase.rpc("rename_brand", {
    p_tenant_id: ctx.tenant.id,
    p_brand_id: brandId,
    p_name: name,
  });
  if (error) return { error: brandError(error) };
  revalidatePath(`/w/${slug}`, "layout");
  return { message: `Renamed to ${name}.` };
}

/** Makes a brand the main one, or puts one away (or brings it back). */
export async function changeBrand(
  slug: string,
  _prev: BrandListState,
  formData: FormData,
): Promise<BrandListState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const brandId = String(formData.get("brand_id") ?? "");
  const what = String(formData.get("what") ?? "");
  if (!UUID.test(brandId)) return { error: "We couldn't find that brand." };
  const { error } =
    what === "default"
      ? await ctx.supabase.rpc("set_default_brand", {
          p_tenant_id: ctx.tenant.id,
          p_brand_id: brandId,
        })
      : await ctx.supabase.rpc("archive_brand", {
          p_tenant_id: ctx.tenant.id,
          p_brand_id: brandId,
          p_archived: what === "archive",
        });
  if (error) return { error: brandError(error) };
  revalidatePath(`/w/${slug}`, "layout");
  return {
    message:
      what === "default"
        ? "That's your main brand now."
        : what === "archive"
          ? "Put away. Its posts and history are kept."
          : "Brought back.",
  };
}

/** Saves how the workspace looks to its team: light or dark, and brand colours or not. */
export async function saveAppearance(
  slug: string,
  _prev: BrandState,
  formData: FormData,
): Promise<BrandState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  // The tab icon must be a picture in this workspace's photos; anything else means "the logo".
  const wantedIcon = text(formData, "favicon", 200);
  let favicon: string | null = null;
  if (wantedIcon) {
    const { data: found } = await ctx.supabase
      .from("social_assets")
      .select("storage_path")
      .eq("tenant_id", ctx.tenant.id)
      .like("mime_type", "image/%")
      .eq("storage_path", wantedIcon)
      .maybeSingle();
    favicon = found ? wantedIcon : null;
  }
  const parsed = appearanceSchema.safeParse({
    version: 1,
    favicon,
    mode: text(formData, "mode", 10),
    brand_colors: formData.get("brand_colors") === "on",
    rail_logo: text(formData, "rail_logo", 10) || "plain",
    phone_bar: formData
      .getAll("phone_bar")
      .map(String)
      .filter((key) => PHONE_TOOLS.some((tool) => tool.key === key)),
  });
  if (!parsed.success) {
    return parsed.error.issues.some((issue) => issue.path[0] === "phone_bar")
      ? { error: `The phone's bottom bar holds up to ${PHONE_BAR_MAX} tools. Untick one.` }
      : { error: "Pick light, dark or match my device." };
  }
  const { error } = await ctx.supabase.rpc("save_config", {
    p_tenant_id: ctx.tenant.id,
    p_module: BRAND_MODULE,
    p_key: APPEARANCE_KEY,
    p_body: parsed.data,
  });
  if (error) return { error: "We couldn't save that. Please try again." };
  revalidatePath(`/w/${slug}`, "layout");
  return { saved: true };
}

/* ---------- Email looks from the business's own examples ---------- */

export type LookState = { error?: string; added?: string };

/** A brand's looks setting: its key and what it holds now. */
async function brandLooks(
  ctx: Exclude<Awaited<ReturnType<typeof context>>, { error: string }>,
  brandId: string | null,
) {
  const { brand, kit } = await loadBrandKit(ctx.supabase, ctx.tenant.id, brandId);
  const key = looksKeyFor(brand?.kit_key);
  const { data } = await ctx.supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("module", BRAND_MODULE)
    .eq("key", key)
    .maybeSingle();
  return { kit, key, items: parseLooks(data?.body) };
}

async function storeLooks(
  ctx: Exclude<Awaited<ReturnType<typeof context>>, { error: string }>,
  key: string,
  items: EmailLookSpec[],
) {
  const { error } = await ctx.supabase.rpc("save_config", {
    p_tenant_id: ctx.tenant.id,
    p_module: BRAND_MODULE,
    p_key: key,
    p_body: { version: 1, items: items.slice(0, MAX_LOOKS) },
  });
  return error;
}

const brandIdOf = (raw: unknown) => {
  const id = String(raw ?? "");
  return /^[0-9a-f-]{36}$/.test(id) ? id : null;
};

/**
 * Reads an email the business likes (a picture, PDF or HTML file) into a look for its emails: a
 * template of the builder's blocks with named places for new words. The file is read once and
 * never kept; only the template is saved.
 */
export async function addEmailLook(
  slug: string,
  _prev: LookState,
  formData: FormData,
): Promise<LookState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.SUPABASE_SECRET_KEY) {
    return { error: "Reading examples isn't switched on for this environment yet." };
  }
  const file = formData.get("example");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose an email to upload: a PNG or JPEG picture, a PDF, or an HTML file." };
  }
  const { kit, key, items } = await brandLooks(ctx, brandIdOf(formData.get("brand_id")));
  if (!kit) return { error: "Save your brand kit first, so the look comes out in your colors." };
  if (items.length >= MAX_LOOKS) {
    return { error: `You can keep up to ${MAX_LOOKS} looks. Remove one to add another.` };
  }
  const example = exampleFromBytes(new Uint8Array(await file.arrayBuffer()));
  if ("error" in example) return { error: example.error };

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
    return { error: "This month's Claude allowance is used up. Try again next month." };
  }

  try {
    const reading = await readEmailExample(kit, example);
    const { error: usageError } = await getAdminClient().rpc("record_usage", {
      p_tenant_id: ctx.tenant.id,
      p_type: "ai_tokens",
      p_quantity: reading.tokens,
    });
    if (usageError) console.error(`Could not record AI usage: ${usageError.message}`);
    if (!reading.ok) {
      return {
        error: "Claude couldn't read a layout from that. Try a clearer picture or another file.",
      };
    }
    const name = String(formData.get("name") ?? "")
      .trim()
      .slice(0, 40);
    const look = name ? { ...reading.look, name } : reading.look;
    const error = await storeLooks(ctx, key, [...items, look]);
    if (error) return { error: "The look couldn't be saved. Please try again." };
    revalidatePath(`/w/${slug}/settings/brand`);
    return { added: look.name };
  } catch (err) {
    console.error(`Email example read failed: ${err instanceof Error ? err.message : "unknown"}`);
    const status = (err as { status?: number } | null)?.status;
    if (status === 400 || status === 413) {
      return {
        error: "That file is too big for Claude to read in one go. Try a shorter PDF or a picture.",
      };
    }
    return { error: "Claude isn't answering right now. Try again in a minute." };
  }
}

/** Renames one of a brand's looks. */
export async function renameEmailLook(
  slug: string,
  brandId: string | null,
  lookId: string,
  name: string,
): Promise<{ error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const clean = String(name ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  if (!clean) return { error: "Give the look a name." };
  const { key, items } = await brandLooks(ctx, brandIdOf(brandId));
  if (!items.some((l) => l.id === lookId)) return { error: "That look isn't here any more." };
  const error = await storeLooks(
    ctx,
    key,
    items.map((l) => (l.id === lookId ? { ...l, name: clean } : l)),
  );
  if (error) return { error: "The name couldn't be saved. Please try again." };
  revalidatePath(`/w/${slug}/settings/brand`);
  return {};
}

/** Removes one of a brand's looks. Emails already made with it keep their layout. */
export async function removeEmailLook(
  slug: string,
  brandId: string | null,
  lookId: string,
): Promise<{ error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const { key, items } = await brandLooks(ctx, brandIdOf(brandId));
  const error = await storeLooks(
    ctx,
    key,
    items.filter((l) => l.id !== lookId),
  );
  if (error) return { error: "The look couldn't be removed. Please try again." };
  revalidatePath(`/w/${slug}/settings/brand`);
  return {};
}
