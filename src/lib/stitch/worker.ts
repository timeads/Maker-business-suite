import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBrandKit } from "../brand/brands";
import type { TokenDeps } from "../connections/tokens";
import { moduleOpen } from "../module-access";
import { getStitchAccess } from "./access";
import type { BrandKitConfig } from "../brand/kit";
import {
  StitchError,
  createStitchClient,
  type GenerateResult,
  type StitchClient,
  type StitchScreen,
} from "./client";
import { stitchEmailPrompt } from "./prompt";
import { copiedStyle, kitStyle, type KitStyle } from "./style";

/**
 * The worker's Stitch job (docs/stitch-emails.md). Each "Design with Stitch"
 * ask is claimed once; Stitch takes minutes to draw a page, so each one runs
 * on its own while the worker gets on with everything else (at most two at
 * a time). Drawing is asked for ONCE: when the answer is lost, we look in
 * the project for a page that wasn't there before instead of asking again.
 * How it went is written down on the design; nothing is sent anywhere.
 */

export type Claimed = {
  id: string;
  tenant_id: string;
  brand_id: string | null;
  prompt: string;
  project_ref: string | null;
};

export type StitchRunDeps = {
  tokenDeps?: TokenDeps;
  client?: (tenantId: string) => Promise<StitchClient>;
  open?: (tenantId: string) => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  /** How many times to look for a lost page, 30 seconds apart. */
  looks?: number;
};

const MAX_IN_FLIGHT = 2;
const inFlight = new Set<string>();
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function problemWords(err: unknown, step = ""): string {
  if (err instanceof StitchError) {
    if (err.isAuthError)
      return "Stitch didn't accept your API key. Connect Stitch again with a new key.";
    if (err.isRateLimited) return "Stitch says you've used today's designs. Try again tomorrow.";
    if (err.words) {
      return (
        step ? `Stitch said “${err.words}” when we were ${step}.` : `Stitch said: ${err.words}`
      ).slice(0, 300);
    }
  }
  return "We couldn't reach Stitch. Ask again in a moment.";
}

/** Stitch won't work in that project (a clear 400, nothing done). */
function refusesProject(err: unknown): boolean {
  return (
    err instanceof StitchError &&
    err.status === 400 &&
    !err.unclear &&
    /precondition/i.test(err.words)
  );
}

export type StyleRow = {
  brand_id: string;
  picked_asset: string | null;
  picked_project: string | null;
  kit_asset: string | null;
  kit_project: string | null;
  kit_fingerprint: string;
};

async function readStyles(admin: SupabaseClient, tenantId: string): Promise<StyleRow[]> {
  const { data, error } = await admin
    .from("stitch_styles")
    .select("brand_id, picked_asset, picked_project, kit_asset, kit_project, kit_fingerprint")
    .eq("tenant_id", tenantId);
  if (error) {
    // Before the styles table exists, everything is drawn as before.
    console.error(`stitch: couldn't read styles: ${error.message}`);
    return [];
  }
  return (data ?? []) as StyleRow[];
}

/**
 * The style made from the brand kit, in our project: the one made before
 * while the kit is the same, else a new one (made once and written down).
 * Null when Stitch won't make one; the design is then drawn as before.
 */
async function kitStyleFor(
  admin: SupabaseClient,
  client: StitchClient,
  design: Claimed,
  brandId: string,
  kit: BrandKitConfig,
  mine: StyleRow | null,
  project: string,
): Promise<string | null> {
  return styleInProject(admin, client, design, brandId, kitStyle(kit), mine, project);
}

/**
 * A style picked from the business's account, copied into our project and
 * drawn there: Stitch won't always let another app draw in the business's
 * own projects. Copied once while the style is the same. Null when it can't
 * be read or copied; the brand kit's style is used then.
 */
async function pickedStyleFor(
  admin: SupabaseClient,
  client: StitchClient,
  design: Claimed,
  brandId: string,
  picked: { asset: string; project: string | null },
  mine: StyleRow | null,
  project: string,
): Promise<string | null> {
  try {
    const raw = await client.readStyleRaw(picked.project, picked.asset);
    const want = raw ? copiedStyle(picked.asset, raw) : null;
    if (!want) {
      console.error(`stitch: design ${design.id}: the picked style couldn't be read`);
      return null;
    }
    return await styleInProject(admin, client, design, brandId, want, mine, project);
  } catch (err) {
    if (err instanceof StitchError && err.isAuthError) throw err;
    console.error(
      `stitch: design ${design.id}: the picked style couldn't be copied (${err instanceof Error ? err.message : "?"})`,
    );
    return null;
  }
}

async function styleInProject(
  admin: SupabaseClient,
  client: StitchClient,
  design: Claimed,
  brandId: string,
  want: KitStyle,
  mine: StyleRow | null,
  project: string,
): Promise<string | null> {
  if (
    mine?.kit_asset &&
    mine.kit_project === project &&
    mine.kit_fingerprint === want.fingerprint
  ) {
    return mine.kit_asset;
  }
  try {
    const asset = await client.createStyle(
      project,
      want.name,
      want.theme,
      want.designTokens ? { designTokens: want.designTokens } : undefined,
    );
    const { error } = await admin.rpc("note_stitch_kit_style", {
      p_tenant_id: design.tenant_id,
      p_brand_id: brandId,
      p_asset: asset,
      p_project: project,
      p_fingerprint: want.fingerprint,
    });
    if (error) console.error(`stitch: couldn't write down the kit style: ${error.message}`);
    return asset;
  } catch (err) {
    if (err instanceof StitchError && err.isAuthError) throw err;
    console.error(
      `stitch: design ${design.id}: no style from the kit (${err instanceof Error ? err.message : "?"})`,
    );
    return null;
  }
}

/** One claimed design, start to finish. Never throws. */
export async function runStitchDesign(
  admin: SupabaseClient,
  design: Claimed,
  deps: StitchRunDeps = {},
): Promise<void> {
  const sleep = deps.sleep ?? defaultSleep;
  const finish = async (
    ok: boolean,
    fields: { html?: string; screen?: string; title?: string; problem?: string },
  ) => {
    const { error } = await admin.rpc("finish_stitch_design", {
      p_design_id: design.id,
      p_ok: ok,
      p_html: fields.html ?? null,
      p_screen_ref: fields.screen ?? null,
      p_title: fields.title ?? "",
      p_problem: fields.problem ?? "",
    });
    if (error) console.error(`stitch: couldn't write down design ${design.id}: ${error.message}`);
  };
  let step = "";
  try {
    const open = deps.open ?? ((t: string) => moduleOpen(t, "social", admin));
    if (!(await open(design.tenant_id))) {
      await finish(false, { problem: "Emails aren't part of this workspace's plan." });
      return;
    }
    const client = deps.client
      ? await deps.client(design.tenant_id)
      : createStitchClient(await getStitchAccess(design.tenant_id, deps.tokenDeps));
    const { brand, kit } = await loadBrandKit(admin, design.tenant_id, design.brand_id);
    const styles = await readStyles(admin, design.tenant_id);
    const mine = styles.find((s) => s.brand_id === brand?.id) ?? null;
    const picked = mine?.picked_asset
      ? { asset: mine.picked_asset, project: mine.picked_project }
      : null;
    // Our own project for this workspace's designs: never one of the business's
    // own projects that a picked style lives in.
    const theirs = new Set(styles.map((s) => s.picked_project).filter(Boolean));
    const ownProject =
      styles.find((s) => s.kit_project)?.kit_project ??
      (design.project_ref && !theirs.has(design.project_ref) ? design.project_ref : null);
    const makeProject = async () => {
      const made = await client.createProject(`${kit?.name ?? "Our"} emails`.slice(0, 60));
      await admin.rpc("note_stitch_project", { p_design_id: design.id, p_project_ref: made });
      return made;
    };

    // Always our own project: a picked style is copied in (Stitch refuses to
    // let another app draw in some of a business's projects).
    step = "opening our Stitch project";
    let fresh = !ownProject;
    let project = ownProject ?? (await makeProject());
    if (project !== design.project_ref) {
      await admin.rpc("note_stitch_project", { p_design_id: design.id, p_project_ref: project });
    }
    let before: Set<string>;
    try {
      before = new Set((await client.listScreens(project)).map((s) => s.id));
    } catch (err) {
      if (!(err instanceof StitchError) || (err.status !== 404 && !refusesProject(err))) throw err;
      // Our project went (deleted in Stitch) or Stitch won't work in it any
      // more: start a new one.
      console.error(`stitch: design ${design.id}: project ${project} unusable, making a new one`);
      step = "making a new Stitch project";
      project = await makeProject();
      fresh = true;
      before = new Set();
    }

    const styleIn = async (where: string, row: StyleRow | null) => {
      step = "setting up your style in Stitch";
      let found: string | null = null;
      if (picked && brand)
        found = await pickedStyleFor(admin, client, design, brand.id, picked, row, where);
      if (!found && kit && brand)
        found = await kitStyleFor(admin, client, design, brand.id, kit, row, where);
      return found;
    };
    const draw = async (where: string, style: string | null): Promise<GenerateResult> => {
      step = "asking Stitch to draw it";
      try {
        return await client.generate(
          where,
          stitchEmailPrompt(design.prompt, kit, { styled: Boolean(style) }),
          style,
        );
      } catch (err) {
        // A clear "no" to the style (nothing was drawn): draw once more without
        // it, with the brand's colors and type in words instead.
        if (!(style && err instanceof StitchError && err.status === 400 && !err.unclear)) throw err;
        console.error(`stitch: design ${design.id}: Stitch refused the style, drawing without it`);
        return client.generate(where, stitchEmailPrompt(design.prompt, kit));
      }
    };

    let screen: StitchScreen | null = null;
    try {
      let result: GenerateResult;
      try {
        result = await draw(project, await styleIn(project, mine));
      } catch (err) {
        // Stitch won't draw in this project: once, in a new one.
        if (fresh || !refusesProject(err)) throw err;
        console.error(`stitch: design ${design.id}: project ${project} refused, trying a new one`);
        step = "making a new Stitch project";
        project = await makeProject();
        before = new Set();
        result = await draw(project, await styleIn(project, null));
      }
      if (result.kind === "words") {
        await finish(false, {
          problem: `Stitch wanted to know more before drawing it${result.text ? `: “${result.text.slice(0, 280)}”` : "."} Ask again with more detail.`,
        });
        return;
      }
      screen = result.screen;
    } catch (err) {
      if (!(err instanceof StitchError) || !err.unclear) throw err;
      // The answer was lost; Stitch may still be drawing. Look, don't ask again.
      for (let i = 0; i < (deps.looks ?? 10) && !screen; i++) {
        await sleep(30_000);
        try {
          screen = (await client.listScreens(project)).find((s) => !before.has(s.id)) ?? null;
        } catch {
          // keep looking
        }
      }
      if (!screen) {
        await finish(false, {
          problem: "Stitch didn't finish this one in time. Ask again in a moment.",
        });
        return;
      }
    }
    step = "fetching the page Stitch drew";
    if (!screen.htmlFile) {
      // A screen from the answer may come without its file; the list has it.
      const listed = (await client.listScreens(project)).find((s) => s.id === screen!.id);
      if (listed?.htmlFile) screen = listed;
    }
    if (!screen.htmlFile) {
      await finish(false, { problem: "Stitch drew it but didn't give us the page. Ask again." });
      return;
    }
    const html = await client.downloadHtml(screen.htmlFile);
    if (html.length > 800_000) {
      await finish(false, { problem: "Stitch's page was too big to bring across." });
      return;
    }
    await finish(true, { html, screen: screen.id, title: screen.title });
  } catch (err) {
    console.error(
      `stitch: design ${design.id} failed: ${err instanceof Error ? err.message : "?"}`,
    );
    await finish(false, { problem: problemWords(err, step) });
  }
}

/**
 * Claims waiting designs and starts each on its own. Returns how many it
 * started; it doesn't wait for Stitch.
 */
export async function drainStitchDesigns(
  admin: SupabaseClient,
  deps: StitchRunDeps = {},
): Promise<number> {
  const room = MAX_IN_FLIGHT - inFlight.size;
  if (room <= 0) return 0;
  const { data, error } = await admin.rpc("claim_stitch_designs", { p_limit: room });
  if (error) throw new Error(`Could not claim Stitch designs: ${error.message}`);
  const claimed = (data ?? []) as Claimed[];
  for (const design of claimed) {
    inFlight.add(design.id);
    void runStitchDesign(admin, design, deps).finally(() => inFlight.delete(design.id));
  }
  return claimed.length;
}
