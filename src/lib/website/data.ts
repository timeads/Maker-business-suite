import { createClient } from "@/lib/supabase/server";
import type { SizeLabel } from "@/lib/website/limits";
import { websitePhotoUrl } from "@/lib/website/photo-url";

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
};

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

type PieceRow = Omit<DraftPiece, "photo" | "size"> & {
  photo_id: string | null;
  size: number | string | null;
};

/** Every piece of the draft, hidden ones too, in site order. */
export async function loadPieces(supabase: Client, tenantId: string): Promise<DraftPiece[]> {
  const { data, error } = await supabase
    .from("website_pieces")
    .select("id, position, title, photo_id, alt, year, size, size_label, materials, hero, visible")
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
  return rows.map(({ photo_id, size, ...row }) => ({
    ...row,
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
      .select("service_id, photo_id, summary, whats_included, what_to_bring")
      .eq("tenant_id", tenantId),
  ]);
  if (error) throw new Error(`Could not read your class extras: ${error.message}`);
  type ExtraRow = {
    service_id: string;
    photo_id: string | null;
    summary: string | null;
    whats_included: string | null;
    what_to_bring: string | null;
  };
  const byService = new Map(((extras ?? []) as ExtraRow[]).map((row) => [row.service_id, row]));
  const photos = await loadPhotos(
    supabase,
    tenantId,
    [...byService.values()].map((row) => row.photo_id),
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
