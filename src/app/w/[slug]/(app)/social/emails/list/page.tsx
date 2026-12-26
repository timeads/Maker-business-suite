import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { Stat, StatGrid } from "@/components/ui/stat";
import {
  SENDING_PROBLEMS,
  STATUS_WORDS,
  SUBSCRIBER_STATUSES,
  type SubscriberStatus,
} from "@/lib/email-list/audience";
import { LIST_PAGE_SIZE, listHref, pageRange, parseListQuery } from "@/lib/email-list/list-query";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../../gate";
import { AddPerson, ImportPeople, PeopleTable, type PersonRow } from "./forms";

export const metadata: Metadata = { title: "Your list" };

/** How many people's tags are read to offer the tag filter. */
const TAG_SCAN = 5000;

/**
 * Social → Emails → Your list: everyone the workspace can email, how they
 * joined and where they stand. Teammates with Social can look; owners and
 * admins add, bring across, tag, unsubscribe, remove and export.
 */
export default async function YourListPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = parseListQuery(await searchParams);
  const access = await socialAccess(slug, `/w/${slug}/social/emails/list`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const manager = canManage(role);
  const canEdit = manager && entitlements.canWrite;
  const base = `/w/${tenant.slug}/social/emails/list`;
  const supabase = await createClient();

  const count = (status: SubscriberStatus) =>
    supabase
      .from("subscribers")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenant.id)
      .eq("status", status)
      .then(({ count: n }) => [status, n ?? 0] as const);

  let list = supabase
    .from("subscribers")
    .select("id, email, name, status, source, tags, created_at", { count: "exact" })
    .eq("tenant_id", tenant.id);
  if (query.status) list = list.eq("status", query.status);
  if (query.tag) list = list.contains("tags", [query.tag]);
  if (query.q) list = list.or(`email.ilike."*${query.q}*",name.ilike."*${query.q}*"`);
  const [from, to] = pageRange(query.page);

  const [counts, { data: rows, count: matching }, { data: tagRows }, { data: problem }] =
    await Promise.all([
      Promise.all(SUBSCRIBER_STATUSES.map(count)),
      list.order("created_at", { ascending: false }).range(from, to),
      supabase
        .from("subscribers")
        .select("tags")
        .eq("tenant_id", tenant.id)
        .neq("tags", "{}")
        .limit(TAG_SCAN),
      supabase.rpc("email_sending_problem", { p_tenant_id: tenant.id }),
    ]);
  const byStatus = Object.fromEntries(counts) as Record<SubscriberStatus, number>;
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  const tags = [
    ...new Set(((tagRows ?? []) as { tags: string[] }[]).flatMap((row) => row.tags)),
  ].sort();
  if (query.tag && !tags.includes(query.tag)) tags.unshift(query.tag);
  const pages = Math.max(1, Math.ceil((matching ?? 0) / LIST_PAGE_SIZE));
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const people: PersonRow[] = (
    (rows ?? []) as {
      id: string;
      email: string;
      name: string;
      status: SubscriberStatus;
      source: string;
      tags: string[];
      created_at: string;
    }[]
  ).map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    status: row.status,
    source: row.source,
    tags: row.tags,
    joined: day.format(new Date(row.created_at)),
  }));
  const problemWords = typeof problem === "string" ? SENDING_PROBLEMS[problem] : undefined;
  const filtered = Boolean(query.q || query.status || query.tag);

  return (
    <>
      <PageHeader
        title="Your list"
        description="Everyone you can email, how they joined, and where they stand."
      >
        {manager && (
          <Button asChild variant="outline">
            <a href={`${base}/export`} download>
              Download as CSV
            </a>
          </Button>
        )}
      </PageHeader>

      {problemWords && (
        <p className="text-sm">
          <span className="text-ochre-text font-semibold">Before your first email:</span>{" "}
          {problemWords}{" "}
          {manager && (
            <Link
              href={`/w/${tenant.slug}/settings/social/sending`}
              className="text-link hover:underline"
            >
              Sending email settings
            </Link>
          )}
        </p>
      )}

      <StatGrid cols={5}>
        {SUBSCRIBER_STATUSES.map((status) => (
          <Stat
            key={status}
            label={STATUS_WORDS[status]}
            value={byStatus[status].toLocaleString("en-US")}
            tone={
              status === "subscribed"
                ? null
                : status === "pending" && byStatus.pending > 0
                  ? "warn"
                  : "muted"
            }
            note={
              <Link href={listHref(base, query, { status })} className="text-link hover:underline">
                Show them
              </Link>
            }
          />
        ))}
      </StatGrid>

      <Section
        title="People"
        description={
          total === 0
            ? "Nobody yet. Add people below, or bring them across from a spreadsheet."
            : `${total.toLocaleString("en-US")} ${total === 1 ? "person" : "people"} in all. Only people marked Subscribed get your emails.`
        }
      >
        <form method="get" action={base} className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-label text-muted-foreground">Search</span>
            <input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Email or name"
              className="border-input bg-card h-10 w-64 rounded-full border px-4"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-label text-muted-foreground">Status</span>
            <select
              name="status"
              defaultValue={query.status ?? ""}
              className="border-input bg-card h-10 rounded-full border px-3"
            >
              <option value="">Everyone</option>
              {SUBSCRIBER_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_WORDS[status]}
                </option>
              ))}
            </select>
          </label>
          {tags.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="text-label text-muted-foreground">Tag</span>
              <select
                name="tag"
                defaultValue={query.tag ?? ""}
                className="border-input bg-card h-10 rounded-full border px-3"
              >
                <option value="">Any tag</option>
                {tags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button type="submit" variant="outline">
            Show
          </Button>
          {filtered && (
            <Button asChild variant="ghost">
              <Link href={base}>Clear</Link>
            </Button>
          )}
        </form>

        {people.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {filtered ? "Nobody matches that. Try fewer words or another filter." : ""}
          </p>
        ) : (
          <Card>
            <CardContent className="pt-4">
              <PeopleTable slug={tenant.slug} people={people} canEdit={canEdit} />
            </CardContent>
          </Card>
        )}

        {pages > 1 && (
          <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
            {query.page > 1 && (
              <Link
                href={listHref(base, query, { page: query.page - 1 })}
                className="text-link hover:underline"
              >
                ← Newer
              </Link>
            )}
            <span className="text-muted-foreground">
              Page {Math.min(query.page, pages)} of {pages}
            </span>
            {query.page < pages && (
              <Link
                href={listHref(base, query, { page: query.page + 1 })}
                className="text-link hover:underline"
              >
                Older →
              </Link>
            )}
          </nav>
        )}
      </Section>

      {canEdit && (
        <Section
          title="Add people"
          description="Only add people who said yes to hearing from you. Nobody is emailed when you add them."
        >
          <Card>
            <CardHeader>
              <CardTitle as="h3">Add one person</CardTitle>
              <CardDescription>
                Someone who unsubscribed, bounced or marked you as spam can only sign up again
                themselves.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AddPerson slug={tenant.slug} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle as="h3">Bring people across from a spreadsheet</CardTitle>
              <CardDescription>
                Save it as CSV. You&apos;ll see what it would do before anything is added. Only new
                people are added; everyone already here stays as they are.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ImportPeople slug={tenant.slug} />
            </CardContent>
          </Card>
        </Section>
      )}
      {!manager && (
        <p className="text-muted-foreground text-sm">
          An owner or admin can add people, change tags and download the list.
        </p>
      )}
    </>
  );
}
