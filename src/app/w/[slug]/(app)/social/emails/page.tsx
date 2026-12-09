import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { workspaceTemplates } from "@/lib/brand/email";
import { loadBrandKit, loadBrands, pickBrand } from "@/lib/brand/brands";
import { normalizeDoc, renderDocHtml } from "@/lib/design";
import { parseFixedEmail, renderFixedEmail } from "@/lib/design/fixed-email";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { socialAccess } from "../gate";
import { NewEmail, WriteWithClaude } from "./new-email";
import { RowActions } from "./row-actions";
import { DesignWithStitch, type StitchDesignRow } from "./stitch";

export const metadata: Metadata = { title: "Emails" };

/** How many of the newest emails are shown with a preview. */
const PREVIEWS = 24;

export default async function EmailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ brand?: string }>;
}) {
  const { slug } = await params;
  const { brand: wanted } = await searchParams;
  const access = await socialAccess(slug, `/w/${slug}/social/emails`);
  if (!access.ok) return access.upsell;
  const { tenant, entitlements, role } = access;
  const supabase = await createClient();
  const [{ data: rows }, brands, { data: stitchLink }, { data: stitchRows }] = await Promise.all([
    supabase
      .from("emails")
      .select("id, title, updated_at")
      .eq("tenant_id", tenant.id)
      .order("updated_at", { ascending: false })
      .limit(100),
    loadBrands(supabase, tenant.id),
    supabase
      .from("connections")
      .select("status")
      .eq("tenant_id", tenant.id)
      .eq("provider", "stitch")
      .maybeSingle(),
    supabase
      .from("stitch_designs")
      .select("id, prompt, status, title, problem, email_id")
      .eq("tenant_id", tenant.id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const stitchOn = (stitchLink as { status?: string } | null)?.status === "active";
  const designs = (stitchRows ?? []) as StitchDesignRow[];
  // New emails are drawn in the brand picked here (the main brand unless another is chosen).
  const brand = pickBrand(
    brands.filter((each) => !each.archived_at),
    wanted,
  );
  const { kit } = await loadBrandKit(supabase, tenant.id, brand?.id);
  // Which Stitch style this brand's emails are drawn in (allowed to fail).
  const { data: styleRow } =
    stitchOn && brand
      ? await supabase
          .from("stitch_styles")
          .select("picked_asset, picked_label")
          .eq("tenant_id", tenant.id)
          .eq("brand_id", brand.id)
          .maybeSingle()
      : { data: null };
  const pickedStyle = (styleRow as { picked_asset: string | null; picked_label: string } | null)
    ?.picked_asset
    ? (styleRow as { picked_label: string }).picked_label || "A style from your Stitch account"
    : null;
  const many = brands.filter((each) => !each.archived_at).length > 1;
  const emails = (rows ?? []) as { id: string; title: string; updated_at: string }[];
  // The newest emails are shown as pictures of themselves; older ones as a plain list.
  const shownIds = emails.slice(0, PREVIEWS).map((e) => e.id);
  const { data: docs } = shownIds.length
    ? await supabase
        .from("emails")
        .select("id, doc, fixed")
        .eq("tenant_id", tenant.id)
        .in("id", shownIds)
    : { data: [] };
  const previews = new Map<string, string>();
  for (const row of (docs ?? []) as { id: string; doc: unknown; fixed: unknown }[]) {
    try {
      const fixed = row.fixed ? parseFixedEmail(row.fixed) : null;
      previews.set(row.id, fixed ? renderFixedEmail(fixed) : renderDocHtml(normalizeDoc(row.doc)));
    } catch {
      // A picture that can't be drawn just leaves the card without one.
    }
  }
  const recent = emails.slice(0, PREVIEWS);
  const older = emails.slice(PREVIEWS);
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <>
      <PageHeader
        title="Emails"
        description="Design an email in your brand, then copy it into whatever you send email with."
      />

      {entitlements.canWrite && many && (
        <form method="get" className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs">New emails are drawn in</span>
            <select
              name="brand"
              defaultValue={brand?.id}
              className="border-input bg-card h-8 rounded-sm border px-2 text-sm"
            >
              {brands
                .filter((each) => !each.archived_at)
                .map((each) => (
                  <option key={each.id} value={each.id}>
                    {each.name}
                  </option>
                ))}
            </select>
          </label>
          <Button type="submit" variant="outline" size="sm">
            Use this brand
          </Button>
        </form>
      )}
      {entitlements.canWrite &&
        (kit ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Write it with Claude</CardTitle>
                <CardDescription>
                  A first draft in your voice and colors. It opens in the builder for you to edit;
                  nothing is sent.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <WriteWithClaude slug={tenant.slug} brandId={many ? (brand?.id ?? null) : null} />
              </CardContent>
            </Card>
            {(stitchOn || designs.length > 0) && (
              <Card>
                <CardHeader>
                  <CardTitle>Design it with Google Stitch</CardTitle>
                  <CardDescription>
                    Stitch draws the whole email; you change the words, links and pictures here.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {stitchOn ? (
                    <DesignWithStitch
                      slug={tenant.slug}
                      brandId={many ? (brand?.id ?? null) : null}
                      designs={designs}
                      style={{
                        brandId: brand?.id ?? null,
                        brandName: kit?.name ?? brand?.name ?? "",
                        picked: pickedStyle,
                        canChoose: canManage(role),
                      }}
                    />
                  ) : (
                    <p className="text-sm">
                      Stitch isn&apos;t connected any more.{" "}
                      <Link
                        href={`/w/${tenant.slug}/connections`}
                        className="text-link hover:underline"
                      >
                        Connect it again
                      </Link>
                    </p>
                  )}
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader>
                <CardTitle>Or start from a template</CardTitle>
                <CardDescription>
                  Each starter comes in your colors. Drag blocks around once it opens.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <NewEmail
                  slug={tenant.slug}
                  brandId={many ? (brand?.id ?? null) : null}
                  starters={workspaceTemplates(kit).map(({ id, name, about }) => ({
                    id,
                    name,
                    about,
                  }))}
                />
              </CardContent>
            </Card>
          </>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Set up your brand kit first</CardTitle>
              <CardDescription>
                Emails are drawn in your colors, so we need to know them.
                {!canManage(role) && " Ask an owner or admin to set it up."}
              </CardDescription>
            </CardHeader>
            {canManage(role) && (
              <CardContent>
                <Button asChild>
                  <Link href={`/w/${tenant.slug}/settings/brand`}>Set up brand kit</Link>
                </Button>
              </CardContent>
            )}
          </Card>
        ))}

      {emails.length === 0 ? (
        <p className="text-muted-foreground text-sm">No emails yet.</p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-4">
            {recent.map((email) => (
              <li
                key={email.id}
                className="bg-card flex w-[318px] flex-col gap-2 rounded-lg border p-2"
              >
                <Link
                  href={`/w/${tenant.slug}/emails/${email.id}`}
                  aria-label={`Open ${email.title}`}
                  className="border-border block h-[400px] w-[300px] overflow-hidden rounded border bg-white"
                >
                  {previews.has(email.id) ? (
                    <iframe
                      title={`${email.title} preview`}
                      srcDoc={previews.get(email.id)}
                      sandbox=""
                      loading="lazy"
                      tabIndex={-1}
                      className="pointer-events-none h-[800px] w-[600px] origin-top-left scale-50 border-0"
                    />
                  ) : (
                    <span className="text-muted-foreground flex h-full items-center justify-center text-sm">
                      No preview
                    </span>
                  )}
                </Link>
                <div className="flex items-start gap-2 px-1">
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/w/${tenant.slug}/emails/${email.id}`}
                      className="block truncate text-sm font-semibold hover:underline"
                    >
                      {email.title}
                    </Link>
                    <span className="text-muted-foreground text-xs">
                      Edited {when.format(new Date(email.updated_at))}
                    </span>
                  </div>
                  {entitlements.canWrite && (
                    <RowActions slug={tenant.slug} id={email.id} title={email.title} />
                  )}
                </div>
              </li>
            ))}
          </ul>
          {older.length > 0 && (
            <ul className="bg-card divide-border divide-y rounded-lg border">
              {older.map((email) => (
                <li key={email.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Link
                    href={`/w/${tenant.slug}/emails/${email.id}`}
                    className="min-w-0 flex-1 truncate text-sm font-semibold hover:underline"
                  >
                    {email.title}
                  </Link>
                  <span className="text-muted-foreground text-xs">
                    Edited {when.format(new Date(email.updated_at))}
                  </span>
                  {entitlements.canWrite && (
                    <RowActions slug={tenant.slug} id={email.id} title={email.title} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
