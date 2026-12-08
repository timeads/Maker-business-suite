import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { loadPeople } from "@/lib/admin/data";
import { PEOPLE_PAGE, formatDay, formatMoment } from "@/lib/admin/facts";
import { requirePlatformAdmin } from "@/lib/admin/platform";

export const metadata: Metadata = { title: "People" };

const ROLE_WORDS: Record<string, string> = { owner: "Owner", admin: "Admin", member: "Member" };

function pageHref(query: string, page: number): string {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/admin/people?${search}` : "/admin/people";
}

/**
 * Every account on the suite: email, when they signed up and last signed in,
 * the workspaces they belong to and their role there. Nothing from inside a
 * workspace.
 */
export default async function AdminPeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  await requirePlatformAdmin("/admin/people");
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.slice(0, 200) : "";
  const page = Math.max(1, Math.min(10_000, Number.parseInt(params.page ?? "1", 10) || 1));
  const { people, total } = await loadPeople(query, page);
  const pages = Math.max(1, Math.ceil(total / PEOPLE_PAGE));
  const from = (page - 1) * PEOPLE_PAGE + 1;

  return (
    <>
      <PageHeader
        title="People"
        description="Everyone with an account, and the workspaces they belong to. Who they are and where, never what they or their customers wrote."
      />

      <form method="get" action="/admin/people" className="flex flex-wrap items-end gap-3">
        <div className="flex w-full min-w-0 flex-col gap-1 sm:w-auto sm:max-w-sm sm:flex-1">
          <Label htmlFor="q">Search by email</Label>
          <Input
            id="q"
            name="q"
            type="search"
            defaultValue={query}
            placeholder="name@example.com"
          />
        </div>
        <Button type="submit" variant="outline">
          Search
        </Button>
        {query && (
          <Link href="/admin/people" className="text-link text-sm underline underline-offset-2">
            Show everyone
          </Link>
        )}
      </form>

      {people.length === 0 ? (
        <Card className="text-muted-foreground p-5 text-sm">
          {query ? "Nobody's email matches that search." : "No accounts yet."}
        </Card>
      ) : (
        <Card>
          <CardContent>
            <TableScroll>
              <Table>
                <thead>
                  <tr>
                    <Th className="pr-8">Email</Th>
                    <Th className="pr-8">Signed up</Th>
                    <Th className="pr-8">Last signed in</Th>
                    <Th>Workspaces</Th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((person) => (
                    <tr key={person.user_id}>
                      <Td className="max-w-80 py-3 pr-8">
                        <span className="break-all">{person.email ?? "No email"}</span>
                        {person.is_platform_admin && (
                          <span className="ml-2 inline-block align-middle">
                            <Badge tone="open">Platform admin</Badge>
                          </span>
                        )}
                      </Td>
                      <Td className="py-3 pr-8 whitespace-nowrap">
                        {formatDay(person.signed_up_at)}
                      </Td>
                      <Td className="py-3 pr-8 whitespace-nowrap">
                        {person.last_sign_in_at ? formatMoment(person.last_sign_in_at) : "Never"}
                      </Td>
                      <Td className="py-3">
                        {person.workspaces.length === 0 ? (
                          <span className="text-muted-foreground">None</span>
                        ) : (
                          <ul className="flex flex-col gap-1">
                            {person.workspaces.map((w) => (
                              <li key={w.tenant_id} className="flex flex-wrap items-center gap-2">
                                <Link
                                  href={`/admin/${w.tenant_id}`}
                                  className="text-link underline underline-offset-2"
                                >
                                  {w.name}
                                </Link>
                                <Badge tone={w.role === "owner" ? "open" : "closed"}>
                                  {ROLE_WORDS[w.role] ?? w.role}
                                </Badge>
                              </li>
                            ))}
                          </ul>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          </CardContent>
        </Card>
      )}

      {total > 0 && (
        <nav
          aria-label="Pages"
          className="text-muted-foreground flex flex-wrap items-center gap-4 text-sm"
        >
          <span>
            {from.toLocaleString("en-US")}–{(from + people.length - 1).toLocaleString("en-US")} of{" "}
            {total.toLocaleString("en-US")}
          </span>
          {page > 1 && (
            <Link href={pageHref(query, page - 1)} className="text-link underline">
              Newer
            </Link>
          )}
          {page < pages && (
            <Link href={pageHref(query, page + 1)} className="text-link underline">
              Older
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
