"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadBrandKit } from "@/lib/brand/brands";
import { newWorkspaceEmail } from "@/lib/brand/email";
import { parseFixedEmail } from "@/lib/design/fixed-email";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import {
  StitchError,
  createStitchClient,
  stitchProjectFromLink,
  type StitchStyle,
} from "@/lib/stitch/client";
import { getStitchAccess } from "@/lib/stitch/access";
import { docFromFixed } from "@/lib/stitch/to-builder";
import { canManage, getTenantContext } from "@/lib/tenants";

export type StitchAskState = { error?: string; asked?: boolean };

const UUID = /^[0-9a-f-]{36}$/i;
const NO_ACCESS = "Emails aren't part of this workspace's plan right now.";
const READ_ONLY =
  "This workspace is read-only because its plan has ended. Pick a plan to make changes.";

async function context(slug: string) {
  const user = await requireUser(`/w/${slug}/social/emails`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: NO_ACCESS } as const;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return { error: NO_ACCESS } as const;
  if (!entitlements.canWrite) return { error: READ_ONLY } as const;
  return { tenant: ctx.tenant, role: ctx.role, supabase: await createClient() } as const;
}

const WORDS: Record<string, string> = {
  say_more: "Say a little more about the email you want.",
  not_connected: "Connect Stitch on the Connections page first.",
  too_many_waiting: "Stitch is already working on three designs. Wait for one to finish.",
  too_many_today: "That's thirty designs today. Ask again tomorrow.",
  not_ready: "Stitch hasn't finished this design yet.",
  too_many_emails: "This workspace has as many emails as it can keep. Delete some first.",
  not_a_page: "That doesn't look like a page from Stitch.",
  too_big: "That page is too big to bring across.",
};
const said = (message: string, fallback: string) =>
  Object.entries(WORDS).find(([code]) => message.includes(code))?.[1] ?? fallback;

/** "Design with Stitch": queues the ask; the worker hands it to Stitch. */
export async function requestStitchDesign(
  slug: string,
  _prev: StitchAskState,
  formData: FormData,
): Promise<StitchAskState> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  const prompt = String(formData.get("prompt") ?? "")
    .trim()
    .slice(0, 2000);
  const rawBrand = String(formData.get("brand_id") ?? "");
  const { error } = await ctx.supabase.rpc("request_stitch_design", {
    p_tenant_id: ctx.tenant.id,
    p_brand_id: UUID.test(rawBrand) ? rawBrand : null,
    p_prompt: prompt,
  });
  if (error) return { error: said(error.message, "That couldn't be asked. Try again.") };
  revalidatePath(`/w/${slug}/social/emails`);
  return { asked: true };
}

/**
 * "Bring in a design from Stitch": a page exported from Stitch's own site,
 * read in the browser and sent here as text. It is kept like a design the
 * worker fetched (ready to look at and keep); no Stitch key is needed.
 */
export async function importStitchDesigns(
  slug: string,
  brandId: string | null,
  pages: { name: string; html: string }[],
): Promise<{ error?: string; count?: number }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!Array.isArray(pages) || !pages.length) return { error: "Choose a file to bring in." };
  let count = 0;
  for (const page of pages.slice(0, 10)) {
    const html = typeof page?.html === "string" ? page.html : "";
    const { error } = await ctx.supabase.rpc("import_stitch_design", {
      p_tenant_id: ctx.tenant.id,
      p_brand_id: brandId && UUID.test(brandId) ? brandId : null,
      p_html: html,
      p_title: String(page?.name ?? "").slice(0, 160),
    });
    if (error) {
      revalidatePath(`/w/${slug}/social/emails`);
      return {
        count,
        error: said(error.message, "That design couldn't be brought in. Try again."),
      };
    }
    count += 1;
  }
  revalidatePath(`/w/${slug}/social/emails`);
  return { count };
}

export async function dismissStitchDesign(slug: string, id: string): Promise<void> {
  const ctx = await context(slug);
  if ("error" in ctx || !UUID.test(id)) return;
  await ctx.supabase.rpc("dismiss_stitch_design", { p_tenant_id: ctx.tenant.id, p_design_id: id });
  revalidatePath(`/w/${slug}/social/emails`);
}

/** Keeps a design, as the browser converted it, as an email; then opens it. */
export async function keepStitchEmail(
  slug: string,
  designId: string,
  fixed: unknown,
  title: string,
): Promise<{ error: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(designId)) return { error: "Design not found." };
  const email = parseFixedEmail(fixed);
  if (!email) return { error: "That design couldn't be brought across. Try asking Stitch again." };
  const { data, error } = await ctx.supabase.rpc("keep_stitch_email", {
    p_tenant_id: ctx.tenant.id,
    p_design_id: designId,
    p_fixed: email,
    p_title: String(title ?? "").slice(0, 160),
  });
  if (error || !data) return { error: said(error?.message ?? "", "That email couldn't be kept.") };
  revalidatePath(`/w/${slug}/social/emails`);
  redirect(`/w/${slug}/emails/${data as string}`);
}

/** Saves an email kept from a design. */
export async function saveFixedEmail(
  slug: string,
  id: string,
  fixed: unknown,
  title: string,
): Promise<{ error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(id)) return { error: "Email not found." };
  const email = parseFixedEmail(fixed);
  if (!email)
    return {
      error: "Something in this email isn't allowed (links and pictures must start https://).",
    };
  const { error } = await ctx.supabase.rpc("save_fixed_email", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: id,
    p_fixed: email,
    p_title: String(title ?? "").slice(0, 160),
  });
  if (error) return { error: said(error.message, "The email couldn't be saved.") };
  revalidatePath(`/w/${slug}/social/emails`);
  return {};
}

/**
 * Makes a builder email from an email kept from a Stitch design (`docFromFixed`, no model), so it
 * can be changed with every block and kept as a template or a look for "Write with Claude". The
 * Stitch email stays as it is; the new one opens in the builder.
 */
export async function openInFullEditor(slug: string, id: string): Promise<{ error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(id)) return { error: "Email not found." };
  const { data: row } = await ctx.supabase
    .from("emails")
    .select("fixed, title, brand_id")
    .eq("tenant_id", ctx.tenant.id)
    .eq("id", id)
    .maybeSingle();
  const fixed = row ? parseFixedEmail(row.fixed) : null;
  if (!row || !fixed) return { error: "This email couldn't be opened in the full editor." };
  const brandId = (row.brand_id as string | null) ?? null;
  const { kit } = await loadBrandKit(ctx.supabase, ctx.tenant.id, brandId);
  if (!kit) return { error: "Set up your brand kit first, so the email has your brand's details." };
  const doc = docFromFixed(fixed, newWorkspaceEmail(kit, null), String(row.title ?? ""));
  const { data, error } = await ctx.supabase.rpc("save_email", {
    p_tenant_id: ctx.tenant.id,
    p_email_id: null,
    p_doc: doc,
  });
  if (error || !data) {
    return {
      error: error?.message.includes("too_many_emails")
        ? "That's the most emails a workspace can keep. Delete some you no longer need."
        : "We couldn't make that email. Please try again.",
    };
  }
  if (brandId) {
    await ctx.supabase.rpc("set_email_brand", {
      p_tenant_id: ctx.tenant.id,
      p_email_id: data as string,
      p_brand_id: brandId,
    });
  }
  revalidatePath(`/w/${slug}/social/emails`);
  redirect(`/w/${slug}/emails/${data as string}`);
}

export type StitchStyleOption = StitchStyle & { projectTitle: string };
const ASSET = /^assets\/[A-Za-z0-9_-]{1,100}$/;
const PROJECT = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The styles in the workspace's Stitch account, for an owner or admin to
 * pick from: each recent project's, and the ones made for the whole account.
 * Read from Stitch when asked; nothing is kept until one is chosen. Stitch
 * doesn't list projects for every key, so when it won't, the person can paste
 * the link to the project their style is in (`listStitchStylesIn`).
 */
export async function listStitchStyles(
  slug: string,
): Promise<{ styles?: StitchStyleOption[]; error?: string; askForLink?: boolean }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!canManage(ctx.role)) return { error: "Only owners and admins can choose the Stitch style." };
  const { data: ours } = await ctx.supabase
    .from("stitch_styles")
    .select("kit_project")
    .eq("tenant_id", ctx.tenant.id);
  const ownProjects = new Set(
    ((ours ?? []) as { kit_project: string | null }[]).map((r) => r.kit_project).filter(Boolean),
  );
  try {
    const client = createStitchClient(await getStitchAccess(ctx.tenant.id));
    let refused: unknown = null;
    const projects = (
      await client.listProjects(30).catch(async (err) => {
        if (err instanceof StitchError && err.isAuthError) throw err;
        noteStitchTrouble("projects", err);
        // A smaller page, as when the key was checked; else none.
        return client.listProjects(5).catch((again) => {
          if (again instanceof StitchError && again.isAuthError) throw again;
          noteStitchTrouble("projects again", again);
          refused = again;
          return [] as { id: string; title: string }[];
        });
      })
    ).filter((p) => !ownProjects.has(p.id));
    // Styles for the whole account aren't offered to every key either.
    const global = await client.listStyles(null).catch((err) => {
      if (err instanceof StitchError && err.isAuthError) throw err;
      noteStitchTrouble("account styles", err);
      return [] as StitchStyle[];
    });
    const out: StitchStyleOption[] = [];
    const seen = new Set<string>();
    const add = (list: StitchStyle[], projectTitle: string) => {
      for (const style of list) {
        if (seen.has(style.asset)) continue;
        seen.add(style.asset);
        out.push({ ...style, projectTitle });
      }
    };
    add(global, "");
    // A few projects at a time, so a big account doesn't take forever.
    for (let i = 0; i < projects.length && out.length < 60; i += 5) {
      const batch = projects.slice(i, i + 5);
      const lists = await Promise.all(
        batch.map((p) =>
          client.listStyles(p.id).catch((err) => {
            noteStitchTrouble("a project's styles", err);
            return [] as StitchStyle[];
          }),
        ),
      );
      lists.forEach((list, n) => add(list, batch[n].title || "Untitled project"));
    }
    return { styles: out.slice(0, 60), askForLink: refused !== null || out.length === 0 };
  } catch (err) {
    return { error: stitchListError(err), askForLink: true };
  }
}

/** The styles in one Stitch project, found from the link a person pasted. */
export async function listStitchStylesIn(
  slug: string,
  link: string,
): Promise<{ styles?: StitchStyleOption[]; error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!canManage(ctx.role)) return { error: "Only owners and admins can choose the Stitch style." };
  const project = stitchProjectFromLink(String(link ?? ""));
  if (!project) {
    return {
      error:
        "That doesn't look like a link to a Stitch project. Open the project on Stitch and copy the address from the top of your browser.",
    };
  }
  try {
    const client = createStitchClient(await getStitchAccess(ctx.tenant.id));
    const styles = await client.listStyles(project);
    return { styles: styles.map((s) => ({ ...s, projectTitle: "the project you linked" })) };
  } catch (err) {
    noteStitchTrouble("a linked project's styles", err);
    if (err instanceof StitchError && (err.status === 404 || err.status === 403)) {
      return {
        error:
          "Stitch couldn't find that project for this key. Check the key on Connections belongs to the Stitch account the project is in.",
      };
    }
    return { error: stitchListError(err) };
  }
}

function stitchListError(err: unknown): string {
  noteStitchTrouble("styles", err);
  if (err instanceof StitchError && err.isAuthError) {
    return "Stitch didn't accept your key. Connect Stitch again on Connections.";
  }
  if (err instanceof StitchError && err.status > 0 && err.words) {
    return `Stitch couldn't list your styles. It said: “${err.words}”`;
  }
  return "We couldn't reach Stitch just now. Try again in a moment.";
}

/** What Stitch said, for the server's log: never the key. */
function noteStitchTrouble(what: string, err: unknown) {
  if (err instanceof StitchError) {
    console.warn(`stitch: listing ${what} failed (${err.status}) ${err.words}`);
  } else {
    console.warn(`stitch: listing ${what} failed`, err instanceof Error ? err.message : "");
  }
}

/** Draw this brand's emails in a style from the Stitch account, or (null) the brand kit. */
export async function chooseStitchStyle(
  slug: string,
  brandId: string,
  pick: { asset: string; project: string | null; label: string } | null,
): Promise<{ error?: string }> {
  const ctx = await context(slug);
  if ("error" in ctx) return { error: String(ctx.error) };
  if (!UUID.test(brandId)) return { error: "Brand not found." };
  if (pick && (!ASSET.test(pick.asset) || (pick.project !== null && !PROJECT.test(pick.project)))) {
    return { error: "That isn't a Stitch style." };
  }
  const { error } = await ctx.supabase.rpc("choose_stitch_style", {
    p_tenant_id: ctx.tenant.id,
    p_brand_id: brandId,
    p_asset: pick?.asset ?? null,
    p_project: pick?.project ?? null,
    p_label: String(pick?.label ?? "").slice(0, 200),
  });
  if (error) {
    return {
      error: /owners and admins/i.test(error.message)
        ? "Only owners and admins can choose the Stitch style."
        : "That style couldn't be saved. Try again.",
    };
  }
  revalidatePath(`/w/${slug}/social/emails`);
  return {};
}
