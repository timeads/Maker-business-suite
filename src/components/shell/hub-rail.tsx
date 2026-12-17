"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  Check,
  Ellipsis,
  Globe,
  Home,
  Inbox,
  LifeBuoy,
  LineChart,
  Lock,
  Megaphone,
  MessagesSquare,
  Package,
  Plug,
  Plus,
  Settings,
  Sparkles,
  Truck,
  Wrench,
} from "lucide-react";
import type { NavTool, ToolKey } from "@/lib/nav/model";
import { phoneBar } from "@/lib/nav/phone-bar";
import type { Appearance } from "@/lib/brand/appearance";
import type { RailLogo } from "@/lib/brand/rail-logo";
import type { Tenant } from "@/lib/tenants";
import { cn } from "@/lib/utils";
import { useShell } from "./nav-context";

const ICONS: Record<ToolKey, typeof Home> = {
  home: Home,
  assistant: Sparkles,
  messages: MessagesSquare,
  dashboard: LineChart,
  helpdesk: Inbox,
  bookings: CalendarDays,
  social: Megaphone,
  stock: Package,
  shipping: Truck,
  website: Globe,
  connections: Plug,
  settings: Settings,
};

/** Each tool's own dye: the colour of its round button and of its chips. */
const DYE: Record<ToolKey, string> = {
  home: "bg-dye-home [--dye:var(--dye-home)]",
  assistant: "bg-dye-assistant [--dye:var(--dye-assistant)]",
  messages: "bg-dye-messages [--dye:var(--dye-messages)]",
  dashboard: "bg-dye-money [--dye:var(--dye-money)]",
  helpdesk: "bg-dye-helpdesk [--dye:var(--dye-helpdesk)]",
  bookings: "bg-dye-bookings [--dye:var(--dye-bookings)]",
  social: "bg-dye-social [--dye:var(--dye-social)]",
  stock: "bg-dye-stock [--dye:var(--dye-stock)]",
  shipping: "bg-dye-shipping [--dye:var(--dye-shipping)]",
  website: "bg-dye-website [--dye:var(--dye-website)]",
  connections: "bg-dye-workspace [--dye:var(--dye-workspace)]",
  settings: "bg-dye-workspace [--dye:var(--dye-workspace)]",
};
/** The lit tool: an indigo gap, then a ring of its own dye. */
const LIT = "shadow-[0_0_0_3px_var(--tuft-teal),0_0_0_6px_var(--dye)]";
/** Words and icons on a dye: always the light page's indigo, whatever the theme. */
const ON_DYE = "text-[#1b2340]";

const SPOT =
  "focus-visible:ring-on-teal focus-visible:ring-offset-teal relative flex size-12 shrink-0 items-center justify-center rounded-full outline-none transition-[transform,box-shadow,opacity] duration-150 focus-visible:ring-2 focus-visible:ring-offset-2 [&_svg]:size-5";
const POPOVER =
  "border-border bg-card text-foreground absolute left-full z-40 ml-2 w-60 rounded-lg border p-1 shadow-lg";
const POP_ROW = "hover:bg-hover flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm";

/** Up to two letters for the workspace's mark: "Wild Thread Studio" → "WT". */
function markOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

const shown = (n: number) => (n > 99 ? "99+" : String(n));

/**
 * The hub rail: a slim strip of the workspace's tools that is the same on
 * every page. Each icon carries its name for screen readers and shows it
 * beside the rail on hover or focus. On a phone the rail becomes a bar along
 * the bottom with the first tools, and everything else behind "More".
 */
export function HubRail({
  tenant,
  tenants,
  userEmail,
  platformAdmin = false,
  phoneBar: chosen = [],
  logo = null,
  logoStyle = "plain",
}: {
  tenant: Tenant;
  tenants: Tenant[];
  userEmail: string | undefined;
  /** Shows the "Admin" link; true only for the people who run the suite. */
  platformAdmin?: boolean;
  /** The tools the workspace chose for the phone's bottom bar (Settings → Look). */
  phoneBar?: string[];
  /** The brand kit's logo, shown on the round mark in place of the letters. */
  logo?: RailLogo | null;
  /** How the logo sits: on its own on the rail, or in a white circle or square. */
  logoStyle?: Appearance["rail_logo"];
}) {
  const shell = useShell();
  const [tip, setTip] = useState<{ label: string; top: number } | null>(null);
  useEffect(() => {
    if (!tip) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTip(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tip]);
  if (!shell) return null;

  const base = `/w/${tenant.slug}`;
  const { tools } = shell;
  const current = shell.tool?.key;
  const hrefOf = (tool: NavTool) => (tool.to ? `${base}/${tool.to}` : base);
  const tips = (label: string) => ({
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      const box = event.currentTarget.getBoundingClientRect();
      setTip({ label, top: box.top + box.height / 2 });
    },
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      const box = event.currentTarget.getBoundingClientRect();
      setTip({ label, top: box.top + box.height / 2 });
    },
    onPointerLeave: () => setTip(null),
    onBlur: () => setTip(null),
  });

  const spot = (tool: NavTool) => {
    const Icon = ICONS[tool.key];
    if (tool.state !== "open") {
      const why =
        tool.state === "soon"
          ? `${tool.name} is on your plan and arrives soon`
          : `${tool.name} isn't on your plan`;
      return (
        <li key={tool.key}>
          <span
            role="link"
            aria-disabled="true"
            aria-label={why}
            tabIndex={0}
            className={cn(SPOT, DYE[tool.key], ON_DYE, "cursor-not-allowed opacity-35")}
            {...tips(why)}
          >
            <Icon aria-hidden />
            {tool.state === "locked" && (
              <Lock aria-hidden className="absolute right-1 bottom-1 size-2.5!" />
            )}
          </span>
        </li>
      );
    }
    const on = tool.key === current;
    return (
      <li key={tool.key}>
        <Link
          href={hrefOf(tool)}
          aria-label={tool.count ? `${tool.name}, ${shown(tool.count)} waiting` : tool.name}
          aria-current={on ? "page" : undefined}
          className={cn(
            SPOT,
            DYE[tool.key],
            ON_DYE,
            on ? LIT : "opacity-90 hover:scale-105 hover:opacity-100",
          )}
          {...tips(tool.name)}
        >
          <Icon aria-hidden />
          {tool.count ? (
            <span
              aria-hidden
              className={cn(
                "ring-teal absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-white px-1 text-center text-[11px] leading-5 font-bold ring-2",
                ON_DYE,
              )}
            >
              {shown(tool.count)}
            </span>
          ) : null}
        </Link>
      </li>
    );
  };
  const stretch = (place: NavTool["place"]) => tools.filter((tool) => tool.place === place);
  const phone = phoneBar(tools, chosen);
  const RULE = "bg-teal-3 mx-auto my-2 h-px w-8";

  return (
    <>
      <aside className="rail-texture sticky top-0 z-30 hidden h-dvh w-[76px] shrink-0 flex-col items-center py-4 md:flex print:hidden">
        <details className="group relative">
          <summary
            aria-label={`${tenant.name}: switch workspace`}
            className={cn(
              "font-display focus-visible:ring-on-teal flex size-12 cursor-pointer list-none items-center justify-center text-[17px] leading-none font-medium text-[#1b2340] outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--tuft-teal)] [&::-webkit-details-marker]:hidden",
              !logo || logoStyle === "circle"
                ? "rounded-full bg-white"
                : logoStyle === "square"
                  ? "rounded-xl bg-white"
                  : "rounded-md",
            )}
            {...tips(tenant.name)}
          >
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- our own public storage, a fixed small size
              <img
                src={logoStyle === "plain" ? logo.onDark : logo.onLight}
                alt=""
                className={cn(
                  "size-full object-contain",
                  logoStyle === "circle" && "rounded-full p-1.5",
                  logoStyle === "square" && "rounded-xl p-1",
                )}
              />
            ) : (
              markOf(tenant.name)
            )}
          </summary>
          <div className={cn(POPOVER, "top-0")}>
            <p className="truncate px-2 pt-1.5 pb-1 text-sm font-bold">{tenant.name}</p>
            <ul>
              {tenants.map((t) => (
                <li key={t.id}>
                  <Link href={`/w/${t.slug}`} className={cn(POP_ROW, "justify-between")}>
                    <span className="truncate">{t.name}</span>
                    {t.id === tenant.id && (
                      <Check className="size-4 shrink-0" aria-label="Current" />
                    )}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="border-border mt-1 border-t pt-1">
              <Link href="/onboarding" className={cn(POP_ROW, "text-muted-foreground")}>
                <Plus className="size-4" aria-hidden />
                New workspace
              </Link>
              {platformAdmin && (
                <Link href="/admin" className={cn(POP_ROW, "text-muted-foreground")}>
                  <Wrench className="size-4" aria-hidden />
                  Admin
                </Link>
              )}
            </div>
          </div>
        </details>

        <nav
          aria-label="Tools"
          className="mt-4 flex min-h-0 w-full flex-1 [scrollbar-width:none] flex-col items-center overflow-y-auto py-2"
        >
          <ul className="flex flex-col items-center gap-3">{stretch("top").map(spot)}</ul>
          <div aria-hidden className={RULE} />
          <ul className="flex flex-col items-center gap-3">{stretch("tools").map(spot)}</ul>
          <div aria-hidden className={RULE} />
          <ul className="flex flex-col items-center gap-3">{stretch("workspace").map(spot)}</ul>
        </nav>

        <div className="mt-1 flex flex-col items-center gap-1 pt-1">
          <Link
            href="/help"
            aria-label="Help"
            className={cn(SPOT, "text-on-teal-2 hover:bg-teal-2 hover:text-on-teal size-10")}
            {...tips("Help")}
          >
            <LifeBuoy aria-hidden />
          </Link>
          <details className="group relative">
            <summary
              aria-label={`You: ${userEmail ?? "signed in"}`}
              className="bg-teal-3 text-on-teal focus-visible:ring-on-teal flex size-10 cursor-pointer list-none items-center justify-center rounded-full text-xs font-bold uppercase outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden"
              {...tips("You")}
            >
              {(userEmail ?? "?").slice(0, 1)}
            </summary>
            <div className={cn(POPOVER, "bottom-0")}>
              <p className="text-muted-foreground truncate px-2 py-1.5 text-xs" title={userEmail}>
                {userEmail}
              </p>
              <form action="/auth/signout" method="post">
                <button type="submit" className={cn(POP_ROW, "w-full text-left")}>
                  Sign out
                </button>
              </form>
            </div>
          </details>
        </div>

        {tip && (
          <span
            aria-hidden
            style={{ top: tip.top }}
            className="bg-foreground text-background pointer-events-none fixed left-[84px] z-50 max-w-56 -translate-y-1/2 rounded-sm px-2 py-1 text-xs font-semibold shadow-lg"
          >
            {tip.label}
          </span>
        )}
      </aside>

      <nav
        aria-label="Tools"
        className="bg-teal fixed inset-x-0 bottom-0 z-30 flex items-stretch pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      >
        {phone.bar.map((tool) => {
          const Icon = ICONS[tool.key];
          const on = tool.key === current;
          return (
            <Link
              key={tool.key}
              href={hrefOf(tool)}
              aria-current={on ? "page" : undefined}
              className={cn(
                "flex min-w-0 flex-1 flex-col items-center gap-1 px-1 pt-2 pb-1.5 text-[10.5px] font-semibold outline-none [&_svg]:size-5",
                on ? "text-white" : "text-on-teal-2",
              )}
            >
              <span
                className={cn(
                  "relative flex h-7 w-12 items-center justify-center rounded-full",
                  on && cn(DYE[tool.key], ON_DYE),
                )}
              >
                <Icon aria-hidden />
                {tool.count ? (
                  <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-white px-1 text-center text-[10px] leading-4 font-bold text-[#1b2340]">
                    {shown(tool.count)}
                    <span className="sr-only"> waiting</span>
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate">{tool.name}</span>
            </Link>
          );
        })}
        <details className="group relative flex flex-1">
          <summary className="text-on-teal-2 flex flex-1 cursor-pointer list-none flex-col items-center gap-1 px-1 pt-2 pb-1.5 text-[10.5px] font-semibold group-open:text-white [&::-webkit-details-marker]:hidden">
            <Ellipsis className="size-5" aria-hidden /> More
          </summary>
          <div className="border-border bg-card text-foreground absolute right-2 bottom-full mb-2 flex max-h-[70dvh] w-60 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1.5 shadow-lg">
            <p className="truncate px-2 py-1.5 text-sm font-bold">{tenant.name}</p>
            {[
              ...phone.more.map((tool) => ({ href: hrefOf(tool), label: tool.name })),
              { href: "/help", label: "Help" },
              { href: "/app", label: "Switch workspace" },
              ...(platformAdmin ? [{ href: "/admin", label: "Admin" }] : []),
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="hover:bg-hover rounded-sm px-2 py-2 text-sm"
              >
                {item.label}
              </a>
            ))}
            <form action="/auth/signout" method="post" className="border-border mt-1 border-t pt-1">
              <button
                type="submit"
                className="hover:bg-hover w-full rounded-sm px-2 py-2 text-left text-sm"
              >
                Sign out
              </button>
            </form>
          </div>
        </details>
      </nav>
    </>
  );
}
