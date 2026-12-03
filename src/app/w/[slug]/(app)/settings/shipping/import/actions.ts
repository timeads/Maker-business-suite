"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import {
  MAX_SHIPPING_IMPORT_BYTES,
  readShippingImport,
  type Problem,
  type ShippingImportFormat,
} from "@/lib/shipping/import/history";
import type { ShippingImportCounts } from "@/lib/shipping/import/words";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

export type ShippingImportLook = {
  format: ShippingImportFormat;
  fileName: string;
  /** Rows the file held. */
  read: number;
  /** Orders or labels we could use. */
  usable: number;
  counts: ShippingImportCounts;
  problems: Problem[];
  problemCount: number;
  notes: string[];
  /** What this look came to, handed back with "Bring these in" so a changed picture is caught. */
  seen: string;
};
export type ShippingImportState = {
  error?: string;
  look?: ShippingImportLook;
  moved?: boolean;
  done?: {
    format: ShippingImportFormat;
    fileName: string;
    counts: ShippingImportCounts;
    repeated: boolean;
  };
};

const NO_ACCESS = "Shipping isn't part of this workspace's plan right now.";
const NOT_ALLOWED = "Only owners and admins can bring shipping history in.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";
const OOPS = "That didn't work, and nothing was changed. Please try again.";
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHOWN_PROBLEMS = 200;

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/settings/shipping/import`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.shipping")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  if (!canManage(ctx.role)) return { error: NOT_ALLOWED } as const;
  return { tenant: ctx.tenant, supabase: await createClient() } as const;
}
type Ctx = Extract<Awaited<ReturnType<typeof context>>, { tenant: unknown }>;

const tidyCounts = (raw: unknown): ShippingImportCounts & { repeated: boolean } => {
  const value = (raw ?? {}) as Record<string, unknown>;
  const n = (key: string) => (typeof value[key] === "number" ? (value[key] as number) : 0);
  return {
    new: n("new"),
    changed: n("changed"),
    same: n("same"),
    matched: n("matched"),
    voided: n("voided"),
    repeated: value.repeated === true,
  };
};

const cleanName = (name: string) =>
  String(name ?? "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, 200);

/**
 * Reads the file and asks the database what bringing it in would do. The
 * database does the whole import and undoes it, so the answer is exact and
 * nothing is written.
 */
async function look(
  ctx: Ctx,
  fileName: string,
  text: string,
): Promise<
  { error: string } | { look: ShippingImportLook; payload: unknown[]; format: ShippingImportFormat }
> {
  if (typeof text !== "string" || text.length > MAX_SHIPPING_IMPORT_BYTES) {
    return {
      error: `That file is bigger than ${MAX_SHIPPING_IMPORT_BYTES / 1_000_000} MB. Split it into smaller files and bring them in one at a time.`,
    };
  }
  const read = readShippingImport(text, ctx.tenant.timezone);
  if (!read.ok) return { error: read.error };
  const { data, error } = await ctx.supabase.rpc("import_shipping_history", {
    p_tenant_id: ctx.tenant.id,
    p_rows: read.payload,
    p_confirm: false,
    p_request_key: null,
    p_file_name: fileName,
    p_format: read.format,
  });
  if (error) {
    console.error("shipping import look failed", error.code, error.message);
    return {
      error:
        "We read the file, but couldn't work out what bringing it in would change. Nothing was changed. Check the file against the guide and try again.",
    };
  }
  const { repeated: _repeated, ...counts } = tidyCounts(data);
  return {
    payload: read.payload,
    format: read.format,
    look: {
      format: read.format,
      fileName,
      read: read.read,
      usable: read.payload.length,
      counts,
      problems: read.problems.slice(0, SHOWN_PROBLEMS),
      problemCount: read.problems.length,
      notes: read.notes,
      seen: JSON.stringify([read.format, read.payload.length, counts]),
    },
  };
}

/** Step one: read the file and show what bringing it in would do. Writes nothing. */
export async function lookAtShippingImport(
  slug: string,
  fileName: string,
  text: string,
): Promise<ShippingImportState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  const result = await look(ctx, cleanName(fileName), text);
  return "error" in result ? { error: result.error } : { look: result.look };
}

/**
 * Step two: bring it in. The file is read again from scratch; if what it
 * would do is no longer what the person was shown, nothing is written and
 * they see the new picture. The key makes a second press find the first.
 */
export async function runShippingImport(
  slug: string,
  fileName: string,
  text: string,
  requestKey: string,
  seen: string,
): Promise<ShippingImportState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: ctx.error };
  if (!KEY.test(requestKey)) return { error: OOPS };
  const name = cleanName(fileName);

  const { data: earlier } = await ctx.supabase
    .from("shipping_imports")
    .select("format, counts")
    .eq("tenant_id", ctx.tenant.id)
    .eq("request_key", requestKey)
    .maybeSingle();
  if (earlier) {
    const { repeated: _repeated, ...counts } = tidyCounts(earlier.counts);
    return {
      done: {
        format: earlier.format as ShippingImportFormat,
        fileName: name,
        counts,
        repeated: true,
      },
    };
  }

  const result = await look(ctx, name, text);
  if ("error" in result) return { error: result.error };
  if (result.look.seen !== seen) return { look: result.look, moved: true };
  if (result.payload.length === 0) {
    return { error: "There is nothing in that file we can bring in." };
  }
  const { data, error } = await ctx.supabase.rpc("import_shipping_history", {
    p_tenant_id: ctx.tenant.id,
    p_rows: result.payload,
    p_confirm: true,
    p_request_key: requestKey,
    p_file_name: name,
    p_format: result.format,
  });
  if (error) {
    console.error("shipping import failed", error.code, error.message);
    return { error: OOPS };
  }
  const { repeated, ...counts } = tidyCounts(data);
  revalidatePath(`/w/${slug}/shipping`, "layout");
  revalidatePath(`/w/${slug}/dashboard`, "layout");
  revalidatePath(`/w/${slug}/settings`, "layout");
  return { done: { format: result.format, fileName: name, counts, repeated } };
}
