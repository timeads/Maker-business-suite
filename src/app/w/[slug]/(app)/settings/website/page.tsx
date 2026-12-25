import type { Metadata } from "next";
import { SectionHeading } from "@/components/settings/section-heading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadHookDates, loadSiteFacts } from "@/lib/website/data";
import { websiteAccess } from "../../website/gate";
import { AddressesForm, DraftTokenForm, HookForm } from "./forms";

export const metadata: Metadata = { title: "Website settings" };

/**
 * Settings → Website: how the business's own site is connected. The two
 * hooks are kept where nobody can read them back (the page only says when
 * they were saved), and the draft token is shown once. Owners and admins.
 */
export default async function WebsiteSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await websiteAccess(slug, `/w/${slug}/settings/website`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const base = `/w/${tenant.slug}`;
  const heading = (
    <SectionHeading
      back={{ href: `${base}/website`, label: "Website" }}
      title="Website"
      description="Connect your own site, so Preview and Publish can rebuild it."
    />
  );

  if (!canManage(role)) {
    return (
      <>
        {heading}
        <Card>
          <CardHeader>
            <CardTitle>Owners and admins connect your site</CardTitle>
            <CardDescription>
              Ask an owner or admin of this workspace if your site needs connecting. You can still
              change your pieces and words, and preview and publish them, under Website.
            </CardDescription>
          </CardHeader>
        </Card>
      </>
    );
  }

  const supabase = await createClient();
  const [facts, hookDates] = await Promise.all([
    loadSiteFacts(supabase, tenant.id),
    loadHookDates(supabase, tenant.id),
  ]);
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: tenant.timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const on = (at: string | null) => (at ? day.format(new Date(at)) : null);
  const canEdit = entitlements.canWrite;

  return (
    <>
      {heading}
      {!canEdit && (
        <p role="status" className="border-border bg-sunken rounded-lg border px-3 py-2 text-sm">
          This workspace is read-only because its plan has ended. Pick a plan to make changes.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Your site&apos;s addresses</CardTitle>
          <CardDescription>
            We look at these to tell you when a preview is ready and when your changes are live.
            They must start with https://.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AddressesForm slug={tenant.slug} live={facts.live_url} preview={facts.preview_url} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Build hooks</CardTitle>
          <CardDescription>
            A build hook is an address from your site&apos;s host (Netlify, Vercel, Cloudflare and
            others call it a deploy hook) that starts a fresh build. We keep each one locked away
            and never show it again, so paste it here straight from your host.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <HookForm
            slug={tenant.slug}
            kind="publish"
            isSet={facts.publish_hook_set}
            savedOn={on(hookDates.publish)}
          />
          <HookForm
            slug={tenant.slug}
            kind="preview"
            isSet={facts.preview_hook_set}
            savedOn={on(hookDates.preview)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Draft token</CardTitle>
          <CardDescription>
            Your preview build uses this to read your draft, which nobody else can see. Keep it in
            your host&apos;s settings and nowhere else.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DraftTokenForm
            slug={tenant.slug}
            hasToken={facts.has_draft_token}
            madeOn={on(facts.draft_token_made_at)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How to connect your site</CardTitle>
          <CardDescription>
            Whoever looks after your site&apos;s code sets this up once.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="font-read text-body flex list-decimal flex-col gap-2 pl-5">
            <li>
              When your site builds, it reads your words and pictures from{" "}
              <code className="bg-sunken rounded px-1 text-sm break-all">
                /api/site/content?workspace={tenant.slug}
              </code>{" "}
              on this app.
            </li>
            <li>
              The publish hook is your host&apos;s deploy hook for the live site. Pressing Publish
              keeps a new version here, then calls it so your site rebuilds with that version.
            </li>
            <li>
              The preview hook is your host&apos;s deploy hook for the preview branch. That build
              reads your draft with the draft token (SITE_PREVIEW_TOKEN), so you can see changes
              before anyone else does.
            </li>
            <li>
              Every build writes{" "}
              <code className="bg-sunken rounded px-1 text-sm">/site-version.json</code>, which is
              how we can tell you when a preview is ready and when your changes are live.
            </li>
            <li>
              If your site runs a live preview server (LIVE_PREVIEW=true), put its address in
              Preview address. It draws every page from your draft as it&apos;s asked, so your site
              shows beside the page editor and changes a moment after each edit saves, with no build
              to wait for. It has to allow this app to show it: set its FRAME_ANCESTORS to this
              app&apos;s address
              {process.env.NEXT_PUBLIC_SITE_URL ? (
                <>
                  {" "}
                  (
                  <code className="bg-sunken rounded px-1 text-sm break-all">
                    {process.env.NEXT_PUBLIC_SITE_URL}
                  </code>
                  )
                </>
              ) : null}
              .
            </li>
          </ol>
        </CardContent>
      </Card>
    </>
  );
}
