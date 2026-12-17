"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

export type PayoutActionState = { error?: string; message?: string };

const rowSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  charges_cents: z.number().int(),
  refunds_cents: z.number().int(),
  fees_cents: z.number().int(),
  total_cents: z.number().int(),
  reference: z.string().max(60).nullable(),
});

const addSchema = z.object({
  source: z.string().trim().min(1, "Give the other shop a name.").max(60),
  line: z.string().regex(/^[a-z0-9-]{1,40}$/, "Choose one of your lines."),
  rows: z.array(rowSchema).min(1, "That file has no paid payouts in it.").max(2000),
});

async function gate(slug: string) {
  const user = await requireUser(`/w/${slug}/dashboard/revenue`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx || !canManage(ctx.role)) return null;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.canWrite || !entitlements.can("module.dashboard")) return null;
  return ctx;
}

/** Adds the paid payouts of another shop's export to one line. */
export async function addPayouts(slug: string, input: unknown): Promise<PayoutActionState> {
  const ctx = await gate(slug);
  if (!ctx) return { error: "Only owners and admins can add payouts." };
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Those payouts couldn't be read." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_money_payouts", {
    p_tenant_id: ctx.tenant.id,
    p_source: parsed.data.source,
    p_line: parsed.data.line,
    p_rows: parsed.data.rows,
  });
  if (error) return { error: error.message };
  revalidatePath(`/w/${slug}/dashboard`, "layout");
  const added = Number(data ?? 0);
  const total = parsed.data.rows.length;
  return {
    message:
      added === 0
        ? `All ${total} payouts were already here, so nothing changed.`
        : `Added ${added} new payout${added === 1 ? "" : "s"}${
            added < total ? ` (${total - added} were already here)` : ""
          }.`,
  };
}

/** Takes payouts away: a wrong file, or one that wasn't the other shop's. */
export async function removePayouts(slug: string, ids: string[]): Promise<PayoutActionState> {
  const ctx = await gate(slug);
  if (!ctx) return { error: "Only owners and admins can take payouts away." };
  const picked = z.array(z.string().uuid()).min(1).max(2000).safeParse(ids);
  if (!picked.success) return { error: "Choose the payouts to take away." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_money_payouts", {
    p_tenant_id: ctx.tenant.id,
    p_ids: picked.data,
  });
  if (error) return { error: error.message };
  revalidatePath(`/w/${slug}/dashboard`, "layout");
  const n = Number(data ?? 0);
  return { message: `Took away ${n} payout${n === 1 ? "" : "s"}.` };
}
