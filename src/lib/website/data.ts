import { createClient } from "@/lib/supabase/server";
import type { SizeLabel } from "@/lib/website/limits";
import type { MenuRow } from "@/lib/website/menu";
import type { ClassType } from "@/lib/website/class-types";
import { websitePhotoUrl } from "@/lib/website/photo-url";
import {
  LABEL_KEYS,
  isTheme,
  sectionFinished,
  type LabelKey,
  type SectionTheme,
} from "@/lib/website/sections";

/**
 * What the Website tool's pages read, as the signed-in member under RLS
 * (docs/website-tool.md). Every column is named: `website_sites` has a column
 * members can't read (`draft_token_hash`), and a select that names it fails
 * as a whole. Site facts come from `website_status`, which any member with
 * the tool may call. Photos are rows in `website_photos`; their paths become
 * public URLs here. Server only (it reads the session through `createClient`).
 */

type Client = Awaited<ReturnType<typeof createClient>>;

export type DraftPhoto = { id: string; url: string; width: number; height: number };

export type DraftPiece = {
  id: string;
  position: number;
  title: string;
  photo: DraftPhoto | null;
  alt: string;
  year: number | null;
  size: number | null;
  size_label: SizeLabel;
  materials: string;
  hero: boolean;
  visible: boolean;
  /**
   * Its categories (§4.7), ids of `website_piece_categories`, as stored.
   * Always set by `loadPieces`; optional only so a piece made in the browser
   * before its first save needs none.
   */
  category_ids?: string[];
};

/** A category of the work (§4.7), in her order. */
export type DraftCategory = {
  id: string;
  position: number;
  slug: string;
  name: string;
  /** '' (as loaded) or null: none. */
  description: string | null;
};

/** One of a class's extra photos (§4.7): the photo when it is found, and its words. */
export type DraftClassPhoto = { photo_id: string; photo: DraftPhoto | null; alt: string };

export type DraftText = {
  display_name: string;
  tagline: string;
  intro: string;
  bio: string;
  about_photo: DraftPhoto | null;
  instagram_url: string;
  contact_email: string;
  cancellation_policy: string;
  seo_title: string;
  seo_description: string;
};

export type DraftClassExtra = {
  serviceId: string;
  name: string;
  kind: "workshop" | "appointment";
  photo: DraftPhoto | null;
  /** "More photos" (§4.7), in order, up to 12. */
  photos: DraftClassPhoto[];
  summary: string;
  whats_included: string;
  what_to_bring: string;
};

/** One row of `website_status`: the site's facts, nothing secret. */
export type SiteFacts = {
  live_url: string | null;
  preview_url: string | null;
  draft_revision: number;
  published_version: number;
  published_revision: number;
  preview_revision: number | null;
  preview_requested_at: string | null;
  publish_requested_at: string | null;
  publish_hook_set: boolean;
  preview_hook_set: boolean;
  has_draft_token: boolean;
  draft_token_made_at: string | null;
  last_hook_kind: string | null;
  last_hook_ok: boolean | null;
  last_hook_at: string | null;
  last_hook_error: string | null;
  imported_at: string | null;
  has_unpublished: boolean;
  piece_count: number;
};

export const EMPTY_FACTS: SiteFacts = {
  live_url: null,
  preview_url: null,
  draft_revision: 0,
  published_version: 0,
  published_revision: 0,
  preview_revision: null,
  preview_requested_at: null,
  publish_requested_at: null,
  publish_hook_set: false,
  preview_hook_set: false,
  has_draft_token: false,
  draft_token_made_at: null,
  last_hook_kind: null,
  last_hook_ok: null,
  last_hook_at: null,
  last_hook_error: null,
  imported_at: null,
  has_unpublished: false,
  piece_count: 0,
};

export const EMPTY_TEXT: DraftText = {
  display_name: "",
  tagline: "",
  intro: "",
  bio: "",
  about_photo: null,
  instagram_url: "",
  contact_email: "",
  cancellation_policy: "",
  seo_title: "",
  seo_description: "",
};

/** The site's facts; a workspace with no site row yet reads as an empty one. */
export async function loadSiteFacts(supabase: Client, tenantId: string): Promise<SiteFacts> {
  const { data, error } = await supabase.rpc("website_status", { p_tenant_id: tenantId });
  if (error) throw new Error(`Could not read your website's status: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as Partial<SiteFacts> | null | undefined;
  return { ...EMPTY_FACTS, ...(row ?? {}) };
}

/** Photo rows by id, as URLs. Ids not found are left out. */
async function loadPhotos(
  supabase: Client,
  tenantId: string,
  ids: (string | null | undefined)[],
): Promise<Map<string, DraftPhoto>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const photos = new Map<string, DraftPhoto>();
  for (let from = 0; from < wanted.length; from += 200) {
    const { data, error } = await supabase
      .from("website_photos")
      .select("id, path, width, height")
      .eq("tenant_id", tenantId)
      .in("id", wanted.slice(from, from + 200));
    if (error) throw new Error(`Could not read your website's photos: ${error.message}`);
    for (const row of (data ?? []) as {
      id: string;
      path: string;
      width: number;
      height: number;
    }[]) {
      photos.set(row.id, {
        id: row.id,
        url: websitePhotoUrl(row.path),
        width: row.width,
        height: row.height,
      });
    }
  }
  return photos;
}

type PieceRow = Omit<DraftPiece, "photo" | "size" | "category_ids"> & {
  photo_id: string | null;
  size: number | string | null;
  category_ids: unknown;
};

/** Ids from a stored uuid[] (anything else reads as none). */
const idList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : [];

/** Every piece of the draft, hidden ones too, in site order. */
export async function loadPieces(supabase: Client, tenantId: string): Promise<DraftPiece[]> {
  const { data, error } = await supabase
    .from("website_pieces")
    .select(
      "id, position, title, photo_id, alt, year, size, size_label, materials, hero, visible, category_ids",
    )
    .eq("tenant_id", tenantId)
    .order("position", { ascending: true })
    .order("id", { ascending: true })
    .limit(2000);
  if (error) throw new Error(`Could not read your pieces: ${error.message}`);
  const rows = (data ?? []) as PieceRow[];
  const photos = await loadPhotos(
    supabase,
    tenantId,
    rows.map((row) => row.photo_id),
  );
  return rows.map(({ photo_id, size, category_ids, ...row }) => ({
    ...row,
    category_ids: idList(category_ids),
    title: row.title ?? "",
    alt: row.alt ?? "",
    materials: row.materials ?? "",
    size: size === null || size === "" ? null : Number(size),
    photo: photo_id ? (photos.get(photo_id) ?? null) : null,
  }));
}

/** The site's words; nothing saved yet reads as blank. */
export async function loadSiteText(supabase: Client, tenantId: string): Promise<DraftText> {
  const { data, error } = await supabase
    .from("website_text")
    .select(
      "display_name, tagline, intro, bio, about_photo_id, instagram_url, contact_email, cancellation_policy, seo_title, seo_description",
    )
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw new Error(`Could not read your site text: ${error.message}`);
  if (!data) return EMPTY_TEXT;
  const { about_photo_id, ...words } = data as Omit<DraftText, "about_photo"> & {
    about_photo_id: string | null;
  };
  const photos = await loadPhotos(supabase, tenantId, [about_photo_id]);
  const text = { ...EMPTY_TEXT };
  for (const key of Object.keys(words) as (keyof typeof words)[]) {
    text[key] = words[key] ?? "";
  }
  text.about_photo = about_photo_id ? (photos.get(about_photo_id) ?? null) : null;
  return text;
}

/**
 * One entry per active Bookings service, workshops first, with whatever extra
 * the site carries for it. Services are Bookings' rows, read as the member: a
 * workspace without Bookings (or a member without it) simply has none.
 */
export async function loadClassExtras(
  supabase: Client,
  tenantId: string,
): Promise<DraftClassExtra[]> {
  const [{ data: services }, { data: extras, error }] = await Promise.all([
    supabase
      .from("services")
      .select("id, name, slug, kind, active")
      .eq("tenant_id", tenantId)
      .eq("active", true)
      .order("name", { ascending: true }),
    supabase
      .from("website_class_extras")
      .select("service_id, photo_id, photos, summary, whats_included, what_to_bring")
      .eq("tenant_id", tenantId),
  ]);
  if (error) throw new Error(`Could not read your class extras: ${error.message}`);
  type ExtraRow = {
    service_id: string;
    photo_id: string | null;
    photos: unknown;
    summary: string | null;
    whats_included: string | null;
    what_to_bring: string | null;
  };
  const byService = new Map(((extras ?? []) as ExtraRow[]).map((row) => [row.service_id, row]));
  const morePhotos = (row: ExtraRow | undefined) =>
    (Array.isArray(row?.photos) ? row.photos : [])
      .map((item) => plain(item))
      .filter((item) => typeof item.photo_id === "string")
      .map((item) => ({
        photo_id: item.photo_id as string,
        alt: typeof item.alt === "string" ? item.alt : "",
      }));
  const photos = await loadPhotos(
    supabase,
    tenantId,
    [...byService.values()].flatMap((row) => [
      row.photo_id,
      ...morePhotos(row).map((one) => one.photo_id),
    ]),
  );
  const list = (
    (services ?? []) as { id: string; name: string; kind: "workshop" | "appointment" }[]
  ).map((service) => {
    const extra = byService.get(service.id);
    return {
      serviceId: service.id,
      name: service.name,
      kind: service.kind,
      photo: extra?.photo_id ? (photos.get(extra.photo_id) ?? null) : null,
      photos: morePhotos(extra).map((one) => ({
        ...one,
        photo: photos.get(one.photo_id) ?? null,
      })),
      summary: extra?.summary ?? "",
      whats_included: extra?.whats_included ?? "",
      what_to_bring: extra?.what_to_bring ?? "",
    };
  });
  return list.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === "workshop" ? -1 : 1) || a.name.localeCompare(b.name),
  );
}

export type PublishedVersion = {
  version: number;
  published_at: string;
  published_by: string | null;
  /** The publisher's email, when the member list can still name them. */
  by: string | null;
};

/** Every published version, newest first, with who published it where known. */
export async function loadVersions(
  supabase: Client,
  tenantId: string,
): Promise<PublishedVersion[]> {
  const [{ data, error }, { data: roster }] = await Promise.all([
    supabase
      .from("website_versions")
      .select("version, published_at, published_by")
      .eq("tenant_id", tenantId)
      .order("version", { ascending: false })
      .limit(500),
    supabase.rpc("list_members", { p_tenant_id: tenantId }),
  ]);
  if (error) throw new Error(`Could not read your published versions: ${error.message}`);
  const who = new Map(
    ((roster ?? []) as { user_id: string; email: string }[]).map((member) => [
      member.user_id,
      member.email,
    ]),
  );
  return (
    (data ?? []) as { version: number; published_at: string; published_by: string | null }[]
  ).map((row) => ({
    ...row,
    by: row.published_by ? (who.get(row.published_by) ?? null) : null,
  }));
}

/** When each hook was saved: dates only, never the address. */
export async function loadHookDates(
  supabase: Client,
  tenantId: string,
): Promise<{ publish: string | null; preview: string | null }> {
  const { data } = await supabase
    .from("website_sites")
    .select("publish_hook_set_at, preview_hook_set_at")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  const row = data as {
    publish_hook_set_at: string | null;
    preview_hook_set_at: string | null;
  } | null;
  return { publish: row?.publish_hook_set_at ?? null, preview: row?.preview_hook_set_at ?? null };
}

/* -------------------------------------------------- pages and sections -- */

/**
 * A section of the draft as the editor reads it. `fields` are the stored
 * fields as they are (photos as `photo_id`, gallery `photos[].photo_id`), so
 * they can go straight back to `saveSection`; beside each `photo_id` whose
 * photo is found sits `photo: {id, url, width, height}` for drawing it (a
 * photo that can't be found has no `photo`). `finished` is `sectionFinished`
 * on the stored fields.
 */
export type DraftSection = {
  id: string;
  pageId: string;
  position: number;
  type: string;
  theme: SectionTheme | null;
  anchor: string | null;
  nav_label: string | null;
  hidden: boolean;
  fields: Record<string, unknown>;
  finished: boolean;
};

export type DraftPage = {
  id: string;
  position: number;
  /** '' is home. */
  slug: string;
  title: string;
  in_nav: boolean;
  nav_label: string | null;
  seo_title: string;
  seo_description: string;
  /** Every section, hidden ones too, in page order. */
  sections: DraftSection[];
};

type PageRow = {
  id: string;
  position: number;
  slug: string;
  title: string | null;
  in_nav: boolean;
  nav_label: string | null;
  seo_title: string | null;
  seo_description: string | null;
};

type SectionRow = {
  id: string;
  page_id: string;
  position: number;
  type: string;
  theme: string | null;
  anchor: string | null;
  nav_label: string | null;
  hidden: boolean;
  fields: unknown;
};

const PAGE_COLUMNS = "id, position, slug, title, in_nav, nav_label, seo_title, seo_description";
const SECTION_COLUMNS = "id, page_id, position, type, theme, anchor, nav_label, hidden, fields";

const plain = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Every photo id a section's stored fields name. */
function photoIdsOf(fields: Record<string, unknown>): string[] {
  const ids: string[] = [];
  if (typeof fields.photo_id === "string") ids.push(fields.photo_id);
  if (Array.isArray(fields.photos)) {
    for (const item of fields.photos) {
      const id = plain(item).photo_id;
      if (typeof id === "string") ids.push(id);
    }
  }
  return ids;
}

/** The stored fields with `photo` set beside each `photo_id` that was found. */
function withPhotos(
  fields: Record<string, unknown>,
  photos: Map<string, DraftPhoto>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...fields };
  const found = (id: unknown) => (typeof id === "string" ? photos.get(id) : undefined);
  const own = found(fields.photo_id);
  if (own) out.photo = own;
  if (Array.isArray(fields.photos)) {
    out.photos = fields.photos.map((item) => {
      const one = plain(item);
      const photo = found(one.photo_id);
      return photo ? { ...one, photo } : one;
    });
  }
  return out;
}

function toDraftSection(row: SectionRow, photos: Map<string, DraftPhoto>): DraftSection {
  const fields = plain(row.fields);
  return {
    id: row.id,
    pageId: row.page_id,
    position: row.position,
    type: row.type,
    theme: isTheme(row.theme) ? row.theme : null,
    anchor: row.anchor || null,
    nav_label: row.nav_label || null,
    hidden: row.hidden === true,
    fields: withPhotos(fields, photos),
    finished: sectionFinished(row.type, fields),
  };
}

const byPosition = (a: { position: number; id: string }, b: { position: number; id: string }) =>
  a.position - b.position || a.id.localeCompare(b.id);

/** Pages with their sections, in order, photos found once for all of them. */
async function pagesWithSections(
  supabase: Client,
  tenantId: string,
  pageRows: PageRow[],
  sectionRows: SectionRow[],
): Promise<DraftPage[]> {
  const photos = await loadPhotos(
    supabase,
    tenantId,
    sectionRows.flatMap((row) => photoIdsOf(plain(row.fields))),
  );
  const sectionsOf = new Map<string, DraftSection[]>();
  for (const row of [...sectionRows].sort(byPosition)) {
    const list = sectionsOf.get(row.page_id) ?? [];
    list.push(toDraftSection(row, photos));
    sectionsOf.set(row.page_id, list);
  }
  const pages = [...pageRows].sort(byPosition).map((row) => ({
    id: row.id,
    position: row.position,
    slug: row.slug ?? "",
    title: row.title ?? "",
    in_nav: row.in_nav !== false,
    nav_label: row.nav_label || null,
    seo_title: row.seo_title ?? "",
    seo_description: row.seo_description ?? "",
    sections: sectionsOf.get(row.id) ?? [],
  }));
  // Home is always first, as the header has it.
  return [...pages.filter((p) => p.slug === ""), ...pages.filter((p) => p.slug !== "")];
}

/** Every page of the draft (home first, then header order), each with every section. */
export async function loadPages(supabase: Client, tenantId: string): Promise<DraftPage[]> {
  const [pages, sections] = await Promise.all([
    supabase
      .from("website_pages")
      .select(PAGE_COLUMNS)
      .eq("tenant_id", tenantId)
      .order("position", { ascending: true })
      .limit(200),
    supabase
      .from("website_sections")
      .select(SECTION_COLUMNS)
      .eq("tenant_id", tenantId)
      .order("position", { ascending: true })
      .limit(5000),
  ]);
  if (pages.error) throw new Error(`Could not read your pages: ${pages.error.message}`);
  if (sections.error) throw new Error(`Could not read your sections: ${sections.error.message}`);
  return pagesWithSections(
    supabase,
    tenantId,
    (pages.data ?? []) as PageRow[],
    (sections.data ?? []) as SectionRow[],
  );
}

/** One page of the draft with every section; null when it isn't the workspace's. */
export async function loadPage(
  supabase: Client,
  tenantId: string,
  pageId: string,
): Promise<DraftPage | null> {
  const [page, sections] = await Promise.all([
    supabase
      .from("website_pages")
      .select(PAGE_COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("id", pageId)
      .maybeSingle(),
    supabase
      .from("website_sections")
      .select(SECTION_COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("page_id", pageId)
      .order("position", { ascending: true })
      .limit(500),
  ]);
  if (page.error) throw new Error(`Could not read your page: ${page.error.message}`);
  if (sections.error) throw new Error(`Could not read your sections: ${sections.error.message}`);
  if (!page.data) return null;
  const [one] = await pagesWithSections(
    supabase,
    tenantId,
    [page.data as PageRow],
    (sections.data ?? []) as SectionRow[],
  );
  return one ?? null;
}

/** The schema-2 site-wide words: the footer note and the words on class pages ('' where unset). */
export type DraftSiteExtras = {
  footer_note: string;
  labels: Record<LabelKey, string>;
};

export async function loadSiteExtras(supabase: Client, tenantId: string): Promise<DraftSiteExtras> {
  const { data, error } = await supabase
    .from("website_text")
    .select("footer_note, labels")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw new Error(`Could not read your site text: ${error.message}`);
  const row = (data ?? {}) as { footer_note?: string | null; labels?: unknown };
  const labels = plain(row.labels);
  return {
    footer_note: row.footer_note ?? "",
    labels: Object.fromEntries(
      LABEL_KEYS.map((key) => [key, typeof labels[key] === "string" ? labels[key] : ""]),
    ) as Record<LabelKey, string>,
  };
}

/**
 * The header menu of the draft (docs/website-menu.md): whether the business's
 * own menu is on (`website_text.own_menu`, off when there is no row yet) and
 * every item, hidden ones too, along the top in order, each top-level item
 * followed by its submenu items in order (`parent_id` says which is which).
 */
export type DraftMenu = { ownMenu: boolean; items: MenuRow[] };

const MENU_COLUMNS = "id, parent_id, position, label, link, hidden";

export async function loadMenu(supabase: Client, tenantId: string): Promise<DraftMenu> {
  const [text, items] = await Promise.all([
    supabase.from("website_text").select("own_menu").eq("tenant_id", tenantId).maybeSingle(),
    supabase
      .from("website_menu_items")
      .select(MENU_COLUMNS)
      .eq("tenant_id", tenantId)
      .order("position", { ascending: true })
      .limit(1000),
  ]);
  if (text.error) throw new Error(`Could not read your menu: ${text.error.message}`);
  if (items.error) throw new Error(`Could not read your menu: ${items.error.message}`);
  const rows = ((items.data ?? []) as Partial<MenuRow>[]).map((row): MenuRow => ({
    id: String(row.id),
    parent_id: typeof row.parent_id === "string" ? row.parent_id : null,
    position: Number(row.position ?? 0),
    label: row.label ?? "",
    link: typeof row.link === "string" && row.link !== "" ? row.link : null,
    hidden: row.hidden === true,
  }));
  const byPlace = (a: MenuRow, b: MenuRow) => a.position - b.position || a.id.localeCompare(b.id);
  const ordered: MenuRow[] = [];
  const tops = rows.filter((row) => row.parent_id === null).sort(byPlace);
  const topIds = new Set(tops.map((row) => row.id));
  for (const top of tops) {
    ordered.push(top, ...rows.filter((row) => row.parent_id === top.id).sort(byPlace));
  }
  // Anything under an item that isn't along the top (which the database
  // refuses) is still listed, last, so nothing a person made goes missing.
  ordered.push(
    ...rows.filter((row) => row.parent_id !== null && !topIds.has(row.parent_id)).sort(byPlace),
  );
  return {
    ownMenu: (text.data as { own_menu?: unknown } | null)?.own_menu === true,
    items: ordered,
  };
}

/* ---------------------------------------------------------- categories -- */

type CategoryRow = {
  id: string;
  position: number;
  slug: string;
  name: string | null;
  description: string | null;
};

/** Her categories of the work (§4.7), in her order. */
export async function loadCategories(supabase: Client, tenantId: string): Promise<DraftCategory[]> {
  const { data, error } = await supabase
    .from("website_piece_categories")
    .select("id, position, slug, name, description")
    .eq("tenant_id", tenantId)
    .order("position", { ascending: true })
    .order("id", { ascending: true })
    .limit(200);
  if (error) throw new Error(`Could not read your categories: ${error.message}`);
  return ((data ?? []) as CategoryRow[]).map((row) => ({
    id: row.id,
    position: Number(row.position ?? 0),
    slug: row.slug ?? "",
    name: row.name ?? "",
    description: row.description ?? "",
  }));
}

/**
 * Her class types for a classes section's "Which classes" (§4.8): every
 * Bookings workshop (a deleted one is simply not here), by name, with whether
 * it is on the site's class list (active, not sold through the shop, as
 * `public_class_feed`) and whether it has a public date still to come. Read
 * as the member: a workspace without Bookings, or a member without it, has
 * none, and the choice then offers only "All classes".
 */
export async function loadClassTypes(supabase: Client, tenantId: string): Promise<ClassType[]> {
  const { data: services } = await supabase
    .from("services")
    .select("id, name, slug, active, shop_product_id")
    .eq("tenant_id", tenantId)
    .eq("kind", "workshop")
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .limit(200);
  type Row = {
    id: string;
    name: string | null;
    slug: string | null;
    active: boolean | null;
    shop_product_id: string | null;
  };
  const rows = (services ?? []) as Row[];
  const offered = (row: Row) => row.active === true && !row.shop_product_id;
  const now = new Date().toISOString();
  // One date each is enough: asked per offered type, so a busy one never hides another.
  const coming = await Promise.all(
    rows.map(async (row) => {
      if (!offered(row)) return false;
      const { data } = await supabase
        .from("sessions")
        .select("id")
        .eq("tenant_id", tenantId)
        .eq("service_id", row.id)
        .is("cancelled_at", null)
        .eq("private", false)
        .gt("starts_at", now)
        .limit(1);
      return (data ?? []).length > 0;
    }),
  );
  return rows.map((row, i) => ({
    id: row.id,
    name: row.name ?? "",
    slug: row.slug ?? "",
    offered: offered(row),
    hasComingDates: coming[i] ?? false,
  }));
}
