import { CHANNELS_KEY, parseChannelSettings } from "@/lib/helpdesk/social/channels";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { BillingBanner } from "@/components/shell/billing-banner";
import { HubRail } from "@/components/shell/hub-rail";
import { MenuPanel } from "@/components/shell/menu-panel";
import { NewVersionNotice } from "@/components/shell/new-version-notice";
import { NavProvider } from "@/components/shell/nav-context";
import { isPlatformAdmin } from "@/lib/admin/platform";
import { loadAttention } from "@/lib/attention";
import { getUser, requireUser } from "@/lib/auth";
import { daysFromNow } from "@/lib/bookings/slots";
import {
  APPEARANCE_KEY,
  brandThemeVars,
  brandThemeVarsDark,
  parseAppearance,
} from "@/lib/brand/appearance";
import { loadBrands, pickBrand } from "@/lib/brand/brands";
import { loadRailLogo, loadTabIcon } from "@/lib/brand/rail-logo";
import { BRAND_MODULE, KIT_KEY, parseBrandKit } from "@/lib/brand/kit";
import { googleMailConfigured } from "@/lib/connections/providers/google-mail";
import { getEntitlements } from "@/lib/entitlements";
import { HELPDESK_MODULE } from "@/lib/helpdesk/config";
import { MANUAL_KEY, parseManual } from "@/lib/helpdesk/manual/config";
import { PANEL_COOKIE, buildNav } from "@/lib/nav/model";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { VIDEO_SOURCES_KEY, sourcesOn } from "@/lib/social/reel/sources";
import { hasStudio } from "@/lib/social/studio-files";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext, listMyTenants } from "@/lib/tenants";

/**
 * The browser tab's icon: the picture chosen in Settings → Look, else the main
 * brand's logo. Given to Next as the page's icon so it replaces the app's own
 * (set in the root layout) wherever a workspace page is open. Allowed to fail:
 * the app's own icon stays.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  try {
    const { slug } = await params;
    const user = await getUser();
    if (!user) return {};
    const ctx = await getTenantContext(slug, user.id);
    if (!ctx) return {};
    const supabase = await createClient();
    const [{ data: brandRows }, brands] = await Promise.all([
      supabase
        .from("configs")
        .select("key, body")
        .eq("tenant_id", ctx.tenant.id)
        .eq("module", BRAND_MODULE),
      loadBrands(supabase, ctx.tenant.id),
    ]);
    const setting = (key: string) => (brandRows ?? []).find((row) => row.key === key)?.body;
    const look = parseAppearance(setting(APPEARANCE_KEY));
    const mainKit = parseBrandKit(setting(pickBrand(brands)?.kit_key ?? KIT_KEY));
    const logo = await loadRailLogo(supabase, ctx.tenant.id, mainKit);
    const icon = await loadTabIcon(supabase, ctx.tenant.id, look.favicon, logo);
    return icon ? { icons: { icon, apple: icon } } : {};
  } catch {
    return {};
  }
}

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}`);
  const ctx = await getTenantContext(slug, user.id);
  // Not a member looks exactly like "doesn't exist".
  if (!ctx) notFound();
  const supabase = await createClient();
  // Everything the shell needs is asked for at once; the menu's counts start the
  // moment the plan is known rather than waiting on the rest.
  const entitlementsRead = getEntitlements(ctx.tenant.id);
  const toolReads = entitlementsRead.then((entitlements) =>
    Promise.all([
      loadAttention(
        supabase,
        ctx.tenant.id,
        (key) => entitlements.can(`module.${key}`),
        daysFromNow(0),
      ).catch(() => ({})),
      // Stock's menu has a Michaels row only once a seller account is connected.
      entitlements.can("module.stock")
        ? supabase
            .from("connections")
            .select("status")
            .eq("tenant_id", ctx.tenant.id)
            .eq("provider", "michaels")
            .maybeSingle()
        : Promise.resolve({ data: null }),
      // The help desk's manual goes by the workspace's own name for it in the
      // menu, and "Instagram & Facebook" is a place only where those messages are on.
      entitlements.can("module.helpdesk")
        ? supabase
            .from("configs")
            .select("key, body")
            .eq("tenant_id", ctx.tenant.id)
            .eq("module", HELPDESK_MODULE)
            .in("key", [MANUAL_KEY, CHANNELS_KEY])
        : Promise.resolve({ data: null }),
      // Social's menu has Videos only where an app to make them from is on.
      entitlements.can("module.social")
        ? supabase
            .from("configs")
            .select("body")
            .eq("tenant_id", ctx.tenant.id)
            .eq("module", SOCIAL_MODULE)
            .eq("key", VIDEO_SOURCES_KEY)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]),
  );
  const [
    tenants,
    platformAdmin,
    entitlements,
    jar,
    { data: brandRows },
    brands,
    [attention, { data: michaels }, { data: deskRows }, { data: videoSources }],
  ] = await Promise.all([
    listMyTenants(),
    isPlatformAdmin(),
    entitlementsRead,
    cookies(),
    supabase
      .from("configs")
      .select("key, body")
      .eq("tenant_id", ctx.tenant.id)
      .eq("module", BRAND_MODULE),
    loadBrands(supabase, ctx.tenant.id),
    toolReads,
  ]);
  const deskSetting = (key: string) => (deskRows ?? []).find((row) => row.key === key)?.body;
  const manual = { body: deskSetting(MANUAL_KEY) };
  const channels = parseChannelSettings(deskSetting(CHANNELS_KEY));
  const videoApps = sourcesOn(videoSources?.body);
  // The rail and every tool's menu, decided in one place for this person.
  const tools = buildNav(
    {
      can: (feature) => entitlements.can(feature),
      onPlan: (feature) => entitlements.onPlan(feature),
      toolsOff: entitlements.toolsOff,
      manager: canManage(ctx.role),
      canWrite: entitlements.canWrite,
      gmailOrders: googleMailConfigured(),
      michaels: michaels?.status === "active" || michaels?.status === "needs_reconnect",
      manualName: parseManual(manual?.body).name,
      socialInbox:
        channels.instagram ||
        channels.facebook ||
        channels.instagram_comments ||
        channels.facebook_comments,
      videoSources: videoApps.length > 0,
      studio: hasStudio(videoApps),
    },
    attention,
  );
  const setting = (key: string) => (brandRows ?? []).find((row) => row.key === key)?.body;
  const look = parseAppearance(setting(APPEARANCE_KEY));
  // The workspace wears its default brand's colours.
  const mainKit = parseBrandKit(setting(pickBrand(brands)?.kit_key ?? KIT_KEY));
  const kit = look.brand_colors ? mainKit : null;
  // The main brand's logo on the rail's round mark, in place of the letters.
  // The main brand's logo, for the rail's mark and (unless another picture
  // was chosen) the browser tab's icon.
  const brandLogo = await loadRailLogo(supabase, ctx.tenant.id, mainKit);
  const railLogo = look.rail_logo === "letters" ? null : brandLogo;
  // Brand colours for a known mode are set here. For "match my device" the
  // light set is used: the text shades differ between modes and the server
  // can't know which the device will pick.
  const brandVars = look.mode === "dark" ? brandThemeVarsDark(kit) : brandThemeVars(kit);

  return (
    <div
      className="tuft-scope flex min-h-dvh"
      data-theme={look.mode}
      style={brandVars as React.CSSProperties}
    >
      <NavProvider
        slug={ctx.tenant.slug}
        tools={tools}
        startCollapsed={jar.get(PANEL_COOKIE)?.value === "closed"}
      >
        <HubRail
          tenant={ctx.tenant}
          tenants={tenants}
          userEmail={user.email}
          platformAdmin={platformAdmin}
          phoneBar={look.phone_bar}
          logo={railLogo}
          logoStyle={look.rail_logo}
        />
        <MenuPanel />
        {/* A full-window page (help desk, Messages) fills what the banner leaves, never more. */}
        <div
          id="workspace-column"
          className="flex min-w-0 flex-1 flex-col data-[full-window]:h-dvh data-[full-window]:overflow-hidden"
        >
          <NewVersionNotice />
          <BillingBanner
            entitlements={entitlements}
            billingHref={`/w/${ctx.tenant.slug}/settings/billing`}
            timeZone={ctx.tenant.timezone}
            canManage={canManage(ctx.role)}
          />
          {children}
        </div>
      </NavProvider>
    </div>
  );
}
