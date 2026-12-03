import type { Metadata } from "next";
import { SectionHeading } from "@/components/settings/section-heading";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { helpdeskAccess } from "@/app/w/[slug]/helpdesk/gate";
import { Snippet } from "@/app/w/[slug]/(app)/bookings/shop-page-form";
import { HELPDESK_MODULE } from "@/lib/helpdesk/config";
import { CHAT_KEY, parseChatConfig } from "@/lib/helpdesk/chat/config";
import { CHAT_AI_LABELS, chatSnippet } from "@/lib/helpdesk/chat/form";
import { getSiteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { ChatSettingsForm } from "./form";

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
