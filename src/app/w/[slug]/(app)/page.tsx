import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatMoney } from "@/lib/dashboard/format";
import { loadDebtView } from "@/lib/dashboard/debt/data";
import { periodLabel } from "@/lib/dashboard/range";
import { debtHomeLine } from "@/lib/dashboard/debt/figures";
import { requireUser } from "@/lib/auth";
import { bookingsHomeLines, loadBookingsHomeFacts } from "@/lib/bookings/home-summary";
import { daysFromNow, formatTime, localDay, zoneLabel } from "@/lib/bookings/slots";
import { getEntitlements } from "@/lib/entitlements";
import type { ModuleKey } from "@/lib/modules";
import { loadIncomingParcels, type IncomingParcel } from "@/lib/stock/data";
import { loadStockHomeFacts, stockHomeLines } from "@/lib/stock/home-summary";
import { CHANNEL_CHOICES } from "@/lib/helpdesk/saved-views";
import { DYE_BG, ON_DYE } from "@/lib/home/dyes";
import { daySentence, waitedFor } from "@/lib/home/today";
import { homeCards } from "@/lib/team/home";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";
import { HomeCards } from "./home-cards";
import { ParcelCards } from "./stock/parcel-cards";

export const metadata: Metadata = { title: "Today" };

type Row = {
  key: ModuleKey;
  name: string;
  /** What's waiting, in a few words. */
  headline: string;
  detail?: string;
  /** Something here wants doing today. */
  waiting: boolean;
  href: string;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "96 units due…" → "96 units due…": the first letter raised, for a line that starts a card. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Home is the day's to-do list: one line per tool, the ones that need
 * someone at the top. Every count is read as the signed-in member.
 */
export default async function WorkspaceHomePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) notFound();
  const { tenant, role } = ctx;
  const entitlements = await getEntitlements(tenant.id);
  // A card for each tool this person can open, and nothing of the others.
  const shown = homeCards(entitlements, role);
  const has = (key: ModuleKey) => shown.tools.includes(key);
  const base = `/w/${tenant.slug}`;
  const supabase = await createClient();
  const now = daysFromNow(0);
  const skip = Promise.resolve({ data: null, count: null });
  const count = (table: string) =>
    supabase.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id);

  // The cards' extra lines start together with everything else (never one
  // after another), and none of them is allowed to cost the page.
  const recentOrdersP = has("dashboard")
    ? supabase
        .from("orders")
        .select("net_sales")
        .eq("tenant_id", tenant.id)
        .is("cancelled_at", null)
        .gte("processed_at", daysFromNow(-7))
        .limit(1000)
        .then(({ data }) => data)
    : Promise.resolve(null);
  const bookingLinesP: Promise<string[]> = has("bookings")
    ? loadBookingsHomeFacts(supabase, tenant)
        .then(bookingsHomeLines)
        .catch(() => [])
    : Promise.resolve([]);
  const stockLinesP: Promise<string[]> = has("stock")
    ? loadStockHomeFacts(supabase, tenant)
        .then(stockHomeLines)
        .catch(() => [])
    : Promise.resolve([]);
  // Parcels from suppliers still on their way, as Stock's own cards, and
  // (for managers) how many tracking numbers from email wait to be placed.
  const parcelsP: Promise<IncomingParcel[]> = has("stock")
    ? loadIncomingParcels(supabase, tenant)
        .then((r) => r.parcels)
        .catch(() => [])
    : Promise.resolve([]);
  const toPlaceP: Promise<number> =
    has("stock") && canManage(role)
      ? Promise.resolve(
          count("stock_tracking_finds")
            .eq("state", "waiting")
            .then(({ count: n }) => n ?? 0),
        ).catch(() => 0)
      : Promise.resolve(0);
  // Owners and admins only (the database hands nobody else a debt): the
  // plan's one schedule, the next debt it clears and its debt-free month, as
  // the payoff plan shows them.
  const debtLineP: Promise<string | null> =
    has("dashboard") && canManage(role)
      ? loadDebtView(supabase, tenant)
          .then((view) => {
            const plan = view.result.chosen;
            return debtHomeLine(view.debts, (cents) => formatMoney(cents / 100, tenant.currency), {
              next: view.milestones[0]?.name ?? null,
              debtFree: plan.payoffMonth
                ? periodLabel(`${plan.payoffMonth}-01`, "month", true)
                : null,
            });
          })
          .catch(() => null)
      : Promise.resolve(null);

  // The people who have waited longest for a reply, for "People waiting".
  const waitingP = has("helpdesk")
    ? supabase
        .from("tickets")
        .select("number, subject, channel, last_message_at, contacts(name, handle, email)")
        .eq("tenant_id", tenant.id)
        .eq("status", "open")
        .is("merged_into", null)
        .or(`snoozed_until.is.null,snoozed_until.lte.${now}`)
        .order("last_message_at")
        .limit(3)
        .then(({ data }) => data)
    : Promise.resolve(null);

  const [
    [chat, tickets, urgent, sessions, toSend, onOrder, nextPost, failedPosts, drafts, brand],
    waitingRows,
    recentOrders,
    bookingLines,
    stockLines,
    debtLine,
    parcels,
    toPlace,
  ] = await Promise.all([
    Promise.all([
      has("messages") ? supabase.rpc("chat_overview", { p_tenant_id: tenant.id }) : skip,
      has("helpdesk")
        ? count("tickets")
            .eq("status", "open")
            .is("merged_into", null)
            .or(`snoozed_until.is.null,snoozed_until.lte.${now}`)
        : skip,
      has("helpdesk")
        ? count("tickets").eq("status", "open").is("merged_into", null).eq("priority", "urgent")
        : skip,
      has("bookings")
        ? supabase
            .from("sessions")
            .select("id, starts_at, capacity, services(name), bookings(seats, status)")
            .eq("tenant_id", tenant.id)
            .is("cancelled_at", null)
            .gte("starts_at", now)
            .lt("starts_at", daysFromNow(7))
            .order("starts_at")
            .limit(60)
        : skip,
      has("shipping")
        ? count("shipping_orders")
            .gt("units_left", 0)
            .eq("cancelled", false)
            .eq("on_hold", false)
            .eq("paid", true)
        : skip,
      has("stock") ? count("purchase_orders").in("status", ["ordered", "partial"]) : skip,
      has("social")
        ? supabase
            .from("social_posts")
            .select("scheduled_for")
            .eq("tenant_id", tenant.id)
            .eq("status", "scheduled")
            .gte("scheduled_for", now)
            .order("scheduled_for")
            .limit(1)
        : skip,
      has("social") ? count("social_posts").eq("status", "failed") : skip,
      has("social") ? count("social_posts").eq("status", "draft") : skip,
      canManage(role)
        ? supabase
            .from("configs")
            .select("key", { count: "exact", head: true })
            .eq("tenant_id", tenant.id)
            .eq("module", "brand")
            .eq("key", "kit")
        : skip,
    ]),
    waitingP,
    recentOrdersP,
    bookingLinesP,
    stockLinesP,
    debtLineP,
    parcelsP,
    toPlaceP,
  ]);
  const weekOrders = (recentOrders ?? []) as { net_sales: number | null }[];

  const rows: Row[] = [];
  if (has("helpdesk")) {
    const n = tickets.count ?? 0;
    rows.push({
      key: "helpdesk",
      name: "Help desk",
      headline: n
        ? `${plural(n, "conversation needs", "conversations need")} a reply`
        : "All caught up",
      detail: (urgent.count ?? 0) > 0 ? `${urgent.count} marked urgent` : undefined,
      waiting: n > 0,
      href: `${base}/helpdesk`,
    });
  }
  if (has("shipping")) {
    const n = toSend.count ?? 0;
    rows.push({
      key: "shipping",
      name: "Shipping",
      headline: n ? `${plural(n, "order", "orders")} ready to send` : "Nothing waiting to go out",
      waiting: n > 0,
      href: `${base}/shipping`,
    });
  }
  type Session = {
    id: string;
    starts_at: string;
    capacity: number;
    services: { name: string } | null;
    bookings: { seats: number; status: string }[];
  };
  const booked = ((sessions.data ?? []) as unknown as Session[])
    .map((s) => ({
      ...s,
      seats: s.bookings.filter((b) => b.status === "confirmed").reduce((n, b) => n + b.seats, 0),
    }))
    .filter((s) => s.seats > 0);
  const today = localDay(new Date(now), tenant.timezone);
  const todays = booked.filter((s) => localDay(new Date(s.starts_at), tenant.timezone) === today);
  if (has("bookings")) {
    const next = booked[0];
    rows.push({
      key: "bookings",
      name: "Bookings",
      headline: todays.length
        ? `${plural(todays.length, "session", "sessions")} today, ${plural(
            todays.reduce((n, s) => n + s.seats, 0),
            "person",
            "people",
          )} coming`
        : booked.length
          ? `${plural(booked.length, "session", "sessions")} with bookings this week`
          : "Nobody booked in this week",
      detail:
        [
          next
            ? `Next: ${next.services?.name ?? "a session"}, ${
                localDay(new Date(next.starts_at), tenant.timezone) === today
                  ? "today"
                  : new Intl.DateTimeFormat("en-US", {
                      timeZone: tenant.timezone,
                      weekday: "long",
                    }).format(new Date(next.starts_at))
              } at ${formatTime(next.starts_at, tenant.timezone)}`
            : "",
          bookingLines.length > 0 ? sentence(bookingLines.slice(0, 2).join(" · ")) : "",
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      waiting: todays.length > 0,
      href: `${base}/bookings`,
    });
  }
  if (has("social")) {
    const failed = failedPosts.count ?? 0;
    const at = (nextPost.data as { scheduled_for: string }[] | null)?.[0]?.scheduled_for;
    rows.push({
      key: "social",
      name: "Social",
      headline: failed
        ? `${plural(failed, "post", "posts")} didn't go out`
        : at
          ? `Next post goes out ${new Intl.DateTimeFormat("en-US", {
              timeZone: tenant.timezone,
              weekday: "long",
            }).format(new Date(at))} at ${formatTime(at, tenant.timezone)}`
          : "Nothing scheduled",
      detail:
        (drafts.count ?? 0) > 0
          ? `${plural(drafts.count ?? 0, "draft", "drafts")} waiting on you`
          : undefined,
      waiting: failed > 0,
      href: `${base}/social`,
    });
  }
  if (has("stock")) {
    const n = onOrder.count ?? 0;
    rows.push({
      key: "stock",
      name: "Stock",
      headline: n
        ? `${plural(n, "order", "orders")} on the way from suppliers`
        : "See what needs reordering",
      detail: stockLines.length > 0 ? sentence(stockLines.slice(0, 3).join(" · ")) : undefined,
      waiting: false,
      href: `${base}/stock`,
    });
  }
  if (has("messages")) {
    const unread = ((chat.data ?? []) as { unread: number }[]).reduce(
      (n, c) => n + Number(c.unread ?? 0),
      0,
    );
    rows.push({
      key: "messages",
      name: "Messages",
      headline: unread ? `${plural(unread, "new message", "new messages")}` : "No new messages",
      waiting: unread > 0,
      href: `${base}/messages`,
    });
  }
  if (has("dashboard")) {
    rows.push({
      key: "dashboard",
      name: "Money",
      headline: weekOrders.length
        ? `${formatMoney(
            weekOrders.reduce((sum, o) => sum + Number(o.net_sales ?? 0), 0),
            tenant.currency,
          )} in sales this week`
        : "No sales in the last 7 days",
      detail:
        [
          weekOrders.length
            ? `${plural(weekOrders.length, "order", "orders")} in the last 7 days`
            : "Sales, margins and cash",
          debtLine ? sentence(debtLine) : "",
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      waiting: false,
      href: `${base}/dashboard`,
    });
  }
  // What needs someone first; otherwise the order above.
  rows.sort((a, b) => Number(b.waiting) - Number(a.waiting));
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: tenant.timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(now)),
  );
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const dateLine = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(now));
  const clock = (at: string) =>
    `${formatTime(at, tenant.timezone)} ${zoneLabel(tenant.timezone, at)}`.trim();

  // Every figure below is one the cards above already read.
  const unread = ((chat.data ?? []) as { unread: number }[]).reduce(
    (n, c) => n + Number(c.unread ?? 0),
    0,
  );
  const toAnswer = has("helpdesk") ? (tickets.count ?? 0) : 0;
  const toShip = has("shipping") ? (toSend.count ?? 0) : 0;
  const postsFailed = has("social") ? (failedPosts.count ?? 0) : 0;
  const postDrafts = has("social") ? (drafts.count ?? 0) : 0;
  const laterToday = has("bookings") ? todays : [];
  const facts = {
    toAnswer,
    toShip,
    classesToday: laterToday.length,
    peopleToday: laterToday.reduce((n, s) => n + s.seats, 0),
    unread: has("messages") ? unread : 0,
    postsFailed,
  };

  // The chips: what's waiting, a pill in each tool's dye, linking there.
  const chips: { key: ModuleKey; count: number; label: string; href: string }[] = [
    { key: "helpdesk", count: toAnswer, label: "to answer", href: `${base}/helpdesk` },
    { key: "shipping", count: toShip, label: "to ship", href: `${base}/shipping` },
    {
      key: "bookings",
      count: facts.classesToday,
      label: facts.classesToday === 1 ? "class today" : "classes today",
      href: `${base}/bookings`,
    },
    { key: "messages", count: facts.unread, label: "new messages", href: `${base}/messages` },
    {
      key: "social",
      count: postsFailed + postDrafts,
      label: "posts to look at",
      href: `${base}/social`,
    },
  ].filter((chip) => chip.count > 0) as typeof chips;

  // The day as a thread: what wants doing now, then today's times in order.
  type Knot = {
    key: ModuleKey;
    when: string;
    title: string;
    detail?: string;
    href: string;
    action: string;
    /** The one filled button on the page. */
    main?: boolean;
  };
  const knots: Knot[] = [];
  if (toShip > 0) {
    knots.push({
      key: "shipping",
      when: "Now · Shipping",
      title: `${toShip} ${toShip === 1 ? "order is" : "orders are"} ready to send`,
      href: `${base}/shipping`,
      action: "Start packing",
      main: true,
    });
  }
  if (toAnswer > 0) {
    knots.push({
      key: "helpdesk",
      when: "Now · Help desk",
      title: `${toAnswer} ${toAnswer === 1 ? "conversation needs" : "conversations need"} a reply`,
      detail: (urgent.count ?? 0) > 0 ? `${urgent.count} marked urgent` : undefined,
      href: `${base}/helpdesk`,
      action: "Open the inbox",
      main: toShip === 0,
    });
  }
  if (postsFailed > 0) {
    knots.push({
      key: "social",
      when: "Now · Social",
      title: `${postsFailed} ${postsFailed === 1 ? "post" : "posts"} didn't go out`,
      href: `${base}/social`,
      action: "See what happened",
    });
  }
  if (facts.unread > 0) {
    knots.push({
      key: "messages",
      when: "Now · Messages",
      title: `${facts.unread} new ${facts.unread === 1 ? "message" : "messages"} from the team`,
      href: `${base}/messages`,
      action: "Read them",
    });
  }
  const timed: (Knot & { at: string })[] = laterToday.map((s) => ({
    key: "bookings",
    at: s.starts_at,
    when: `${clock(s.starts_at)} · Bookings`,
    title: s.services?.name ?? "A class",
    detail: `${s.seats} of ${s.capacity} ${s.capacity === 1 ? "place" : "places"} taken`,
    href: `${base}/bookings/sessions/${s.id}`,
    action: "See who's coming",
  }));
  const postAt = has("social")
    ? (nextPost.data as { scheduled_for: string }[] | null)?.[0]?.scheduled_for
    : undefined;
  if (postAt && localDay(new Date(postAt), tenant.timezone) === today) {
    timed.push({
      key: "social",
      at: postAt,
      when: `${clock(postAt)} · Social`,
      title: "A post goes out",
      href: `${base}/social`,
      action: "See the calendar",
    });
  }
  timed.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  knots.push(...timed);

  type Waiting = {
    number: number;
    subject: string;
    channel: string | null;
    last_message_at: string;
    contacts: { name: string | null; handle: string | null; email: string } | null;
  };
  const people = (waitingRows ?? []) as unknown as Waiting[];
  const channelName = (channel: string | null) =>
    CHANNEL_CHOICES[(channel ?? "email") as keyof typeof CHANNEL_CHOICES] ?? "Email";
  const weekSales = weekOrders.reduce((sum, o) => sum + Number(o.net_sales ?? 0), 0);
  const askable = Boolean(entitlements.plan) && rows.length > 0;

  return (
    <>
      <PageHeader eyebrow={`${dateLine} · ${greeting}`} title={daySentence(facts)} />

      {chips.length > 0 && (
        <ul aria-label="Waiting on you" className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Link
                href={chip.href}
                className={cn(
                  DYE_BG[chip.key],
                  ON_DYE,
                  "focus-visible:ring-foreground flex h-11 items-center gap-2 rounded-full pr-4 pl-1.5 text-sm font-semibold outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-offset-2",
                )}
              >
                <span className="grid size-8 place-items-center rounded-full bg-[#1b2340] text-sm font-bold text-white tabular-nums">
                  {chip.count}
                </span>
                {chip.label}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {askable && (
        <form action={`${base}/assistant`} method="get" role="search" className="relative">
          <label htmlFor="home-ask" className="sr-only">
            Ask the assistant
          </label>
          <Sparkles
            aria-hidden
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-5 size-5 -translate-y-1/2"
          />
          <input
            id="home-ask"
            name="q"
            maxLength={4000}
            autoComplete="off"
            placeholder="Ask anything about your business"
            className="border-border bg-card placeholder:text-muted-foreground focus-visible:border-foreground h-14 w-full rounded-full border-2 pr-16 pl-13 text-base outline-none"
          />
          <button
            type="submit"
            aria-label="Ask"
            className="bg-teal text-on-teal hover:bg-teal-2 focus-visible:ring-foreground absolute top-1/2 right-2 grid size-10 -translate-y-1/2 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
          >
            <ArrowRight aria-hidden className="size-5" />
          </button>
        </form>
      )}

      {canManage(role) && brand.count === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Set up your brand kit</CardTitle>
            <CardDescription>
              Your colors and the way you sound. Claude follows it whenever it drafts a post or an
              email for you. Build one in two minutes, or upload the guide you already have.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href={`${base}/settings/brand?welcome=1`}>Set up brand kit</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {shown.noTools && (
        <Card>
          <CardHeader>
            <CardTitle>Your tools are on their way</CardTitle>
            <CardDescription>
              An owner or admin of {tenant.name} chooses which tools each person opens, and
              hasn&apos;t given you any yet. Ask them to tick the ones you need on the People page.
              Messages is open to you in the meantime.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {rows.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Your tools are waiting</CardTitle>
            <CardDescription>
              {canManage(role)
                ? "Choose a plan and they switch on straight away. The first 14 days are free."
                : "Ask a workspace owner to pick a plan."}
            </CardDescription>
          </CardHeader>
          {canManage(role) && (
            <CardContent>
              <Button asChild>
                <Link href={`${base}/settings/billing`}>See plans</Link>
              </Button>
            </CardContent>
          )}
        </Card>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <section aria-labelledby="your-day" className="flex flex-col gap-4">
              <h2 id="your-day" className="text-title">
                Your day
              </h2>
              {knots.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  Nothing else on today. A good day to make something.
                </p>
              ) : (
                <ol className="relative flex flex-col gap-5 pl-9">
                  <span
                    aria-hidden
                    className="bg-foreground absolute top-3 bottom-3 left-[9px] w-[3px] rounded-full"
                  />
                  {knots.map((knot, i) => (
                    <li key={`${knot.key}-${i}`} className="relative">
                      <span
                        aria-hidden
                        className={cn(
                          DYE_BG[knot.key],
                          "border-foreground absolute top-0.5 -left-9 size-5 rounded-full border-[3px]",
                        )}
                      />
                      <p className="text-muted-foreground text-tiny font-bold tracking-[0.08em] uppercase">
                        {knot.when}
                      </p>
                      <div className="bg-card border-border mt-1.5 flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-base font-semibold">{knot.title}</p>
                          {knot.detail && (
                            <p className="text-muted-foreground text-sm">{knot.detail}</p>
                          )}
                        </div>
                        <Button
                          asChild
                          size="sm"
                          variant={knot.main ? "default" : "outline"}
                          className="shrink-0 self-start sm:self-auto"
                        >
                          <Link href={knot.href}>{knot.action}</Link>
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <aside className="flex flex-col gap-4">
              {has("helpdesk") && (
                <section
                  aria-labelledby="people-waiting"
                  className="bg-teal text-on-teal border-border flex flex-col gap-3 rounded-xl border p-5"
                >
                  <h2 id="people-waiting" className="text-title">
                    People waiting
                  </h2>
                  {people.length === 0 ? (
                    <p className="text-on-teal-2 text-sm">Nobody is waiting on a reply.</p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {people.map((p) => (
                        <li key={p.number}>
                          <Link
                            href={`${base}/helpdesk?t=${p.number}`}
                            className="focus-visible:ring-on-teal -mx-2 flex flex-col rounded-lg px-2 py-2 outline-none hover:bg-white/10 focus-visible:ring-2"
                          >
                            <span className="truncate text-sm font-semibold">
                              {p.contacts?.name ||
                                p.contacts?.handle ||
                                p.contacts?.email ||
                                "Someone"}
                            </span>
                            <span className="text-on-teal-2 truncate text-sm">{p.subject}</span>
                            <span className="text-on-teal-2 text-meta">
                              {channelName(p.channel)} · waiting {waitedFor(p.last_message_at)}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {toAnswer > people.length && (
                    <Link
                      href={`${base}/helpdesk`}
                      className="text-on-teal text-sm font-semibold underline-offset-2 hover:underline"
                    >
                      See all {toAnswer} →
                    </Link>
                  )}
                </section>
              )}
              {has("dashboard") && (
                <section
                  aria-labelledby="money-week"
                  className={cn(DYE_BG.dashboard, ON_DYE, "flex flex-col gap-1 rounded-xl p-5")}
                >
                  <h2 id="money-week" className="text-sm font-semibold">
                    Sales, last 7 days
                  </h2>
                  <p className="text-figure">{formatMoney(weekSales, tenant.currency)}</p>
                  <p className="text-sm">
                    {weekOrders.length === 0
                      ? "No orders yet this week"
                      : `${weekOrders.length} ${weekOrders.length === 1 ? "order" : "orders"}`}
                  </p>
                  {debtLine && <p className="text-sm">{sentence(debtLine)}</p>}
                  <Link
                    href={`${base}/dashboard`}
                    className="mt-2 text-sm font-semibold underline-offset-2 hover:underline"
                  >
                    Open Money →
                  </Link>
                </section>
              )}
            </aside>
          </div>

          {(parcels.length > 0 || toPlace > 0) && (
            <section aria-labelledby="parcels-coming" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h2 id="parcels-coming" className="text-title">
                  On its way from suppliers{parcels.length > 0 ? ` · ${parcels.length}` : ""}
                </h2>
                <Link
                  href={`${base}/stock`}
                  className="text-link text-sm font-semibold underline-offset-2 hover:underline"
                >
                  Open Stock →
                </Link>
              </div>
              {toPlace > 0 && (
                <p className="text-ochre-text text-sm">
                  {toPlace} tracking {toPlace === 1 ? "number" : "numbers"} from your
                  suppliers&apos; emails {toPlace === 1 ? "needs" : "need"} an order.{" "}
                  <Link
                    href={`${base}/stock`}
                    className="text-link font-semibold underline-offset-2 hover:underline"
                  >
                    Place {toPlace === 1 ? "it" : "them"}
                  </Link>
                </p>
              )}
              {parcels.length > 0 && (
                <ParcelCards
                  slug={tenant.slug}
                  parcels={parcels}
                  canEdit={canManage(role) && entitlements.canWrite}
                />
              )}
            </section>
          )}

          <HomeCards
            slug={tenant.slug}
            cards={rows.map(({ key, name, headline, detail, waiting: wants, href }) => ({
              key,
              name,
              headline,
              detail,
              waiting: wants,
              href,
            }))}
          />
        </>
      )}

      {canManage(role) && (
        <p className="text-muted-foreground text-sm">
          Working with others?{" "}
          <Link
            href={`${base}/settings/team`}
            className="text-foreground font-semibold underline-offset-2 hover:underline"
          >
            Invite a teammate
          </Link>
        </p>
      )}
    </>
  );
}
