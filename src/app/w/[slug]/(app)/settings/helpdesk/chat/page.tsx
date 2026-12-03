import type { Metadata } from "next";
import { SectionHeading } from "@/components/settings/section-heading";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { helpdeskAccess } from "@/app/w/[slug]/helpdesk/gate";
import { Snippet } from "@/app/w/[slug]/(app)/bookings/shop-page-form";
import { HELPDESK_MODULE } from "@/lib/helpdesk/config";
import { CHAT_KEY, parseChatConfig } from "@/lib/helpdesk/chat/config";
import { CHAT_AI_LABELS, chatSnippet, signedChatSnippet } from "@/lib/helpdesk/chat/form";
import { getSiteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { ChatSettingsForm } from "./form";
import { ChatIdentityForm } from "./identity-form";

export const metadata: Metadata = { title: "Website chat" };

/**
 * Settings → Help desk → Website chat: a chat bubble on the business's own
 * site. Each chat is a conversation in the inbox.
 */
export default async function ChatSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await helpdeskAccess(slug, `/w/${slug}/settings/helpdesk/chat`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const canEdit = canManage(role) && entitlements.canWrite;

  const supabase = await createClient();
  const [{ data }, site] = await Promise.all([
    supabase
      .from("configs")
      .select("body")
      .eq("tenant_id", tenant.id)
      .eq("module", HELPDESK_MODULE)
      .eq("key", CHAT_KEY)
      .maybeSingle(),
    getSiteUrl(),
  ]);
  const settings = parseChatConfig(data?.body);
  // The secret the theme signs signed-in customers with: owners and admins only.
  const { data: keyRows } = canManage(role)
    ? await supabase.rpc("chat_identity_secret", { p_tenant_id: tenant.id })
    : { data: null };
  const key = ((keyRows ?? []) as { secret: string; made_at: string }[])[0] ?? null;

  return (
    <>
      <SectionHeading
        back={{ href: `/w/${tenant.slug}/helpdesk`, label: "Help desk" }}
        title="Website chat"
        description="A chat bubble on your site. Each chat lands in your inbox, and when nobody can answer in time it carries on by email."
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Where things stand
            <Badge tone={settings.on ? "good" : "closed"}>{settings.on ? "On" : "Off"}</Badge>
          </CardTitle>
          <CardDescription>
            {settings.on
              ? `${CHAT_AI_LABELS[settings.ai].title}. Paste the line below into your site once and the bubble appears.`
              : "Nothing shows on your site until you switch the bubble on and paste the line below."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Snippet code={chatSnippet(site, tenant.slug)} label="the chat bubble" />
          <p className="text-muted-foreground mt-2 text-xs">
            On a Shopify shop: Online Store → Themes → Edit code → layout/theme.liquid, just before
            &lt;/body&gt;.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Customers signed in on your shop
            <Badge tone={key ? "good" : "closed"}>{key ? "Ready" : "Not set up"}</Badge>
          </CardTitle>
          <CardDescription>
            On a Shopify shop, the chat can recognise a customer who is signed in, so Claude can
            tell them where their recent orders are (what&apos;s in them, whether they&apos;ve gone,
            the carrier and tracking number, or whether a pickup is ready). It never shows an
            address or payment details, and only ever that customer&apos;s own orders. Your theme
            vouches for them with a secret only it and we know.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {canManage(role) ? (
            <>
              <ol className="text-muted-foreground list-decimal pl-5 text-sm">
                <li>{key ? "Your secret is made." : "Make the secret below."}</li>
                <li>
                  In Shopify: Online Store → Themes → Edit code. Add a snippet called
                  mbs-chat.liquid and paste the snippet below into it.
                </li>
                <li>
                  In layout/theme.liquid, just before &lt;/body&gt;, put{" "}
                  <code className="text-xs">{"{% render 'mbs-chat' %}"}</code> where the line above
                  was.
                </li>
              </ol>
              {key && (
                <Snippet
                  code={signedChatSnippet(site, tenant.slug, key.secret)}
                  label="the theme snippet"
                />
              )}
              <p className="text-muted-foreground text-xs">
                The snippet holds your secret: keep it in your theme and nowhere else. Shopify runs
                it on its own servers, so shoppers never see it.
                {key
                  ? ` Made ${new Date(key.made_at).toLocaleDateString("en-US", { timeZone: tenant.timezone, month: "short", day: "numeric", year: "numeric" })}.`
                  : ""}
              </p>
              {canEdit && <ChatIdentityForm slug={tenant.slug} hasSecret={Boolean(key)} />}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              An owner or admin sets this up, because the snippet holds a secret.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your chat</CardTitle>
        </CardHeader>
        <CardContent>
          <ChatSettingsForm
            slug={tenant.slug}
            settings={settings}
            businessName={tenant.name}
            timeZone={tenant.timezone}
            canEdit={canEdit}
          />
        </CardContent>
      </Card>
    </>
  );
}
