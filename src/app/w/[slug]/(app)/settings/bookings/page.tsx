import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionHeading } from "@/components/settings/section-heading";
import { FormMessage } from "@/components/ui/form-message";
import {
  BOOKINGS_MODULE,
  EMAILS_KEY,
  FORM_KEY,
  parseBookingEmails,
  parseBookingForm,
  questionsToText,
} from "@/lib/bookings/config";
import { WEBSITE_KEY, parseWebsite } from "@/lib/bookings/website";
import { ONLINE_CUTOFF_KEY, cutoffWords, parseOnlineCutoff } from "@/lib/bookings/online-cutoff";
import {
  CUSTOMER_REFUNDS_KEY,
  customerRefundsWords,
  parseCustomerRefunds,
} from "@/lib/bookings/customer-refunds";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import {
  BookingEmailsForm,
  BookingQuestionsForm,
  CustomerRefundsForm,
  OnlineCutoffForm,
  WebsiteForm,
} from "../../bookings/forms";
import { bookingsAccess } from "../../bookings/gate";

export const metadata: Metadata = { title: "Booking page settings" };

export default async function BookingSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await bookingsAccess(slug, `/w/${slug}/settings/bookings`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;

  const supabase = await createClient();
  const { data } = await supabase
    .from("configs")
    .select("key, body")
    .eq("tenant_id", tenant.id)
    .eq("module", BOOKINGS_MODULE)
    .in("key", [FORM_KEY, EMAILS_KEY, WEBSITE_KEY, ONLINE_CUTOFF_KEY, CUSTOMER_REFUNDS_KEY]);
  const body = (key: string) => (data ?? []).find((row) => row.key === key)?.body;
  const form = parseBookingForm(body(FORM_KEY));
  const emails = parseBookingEmails(body(EMAILS_KEY));
  const website = parseWebsite(body(WEBSITE_KEY));
  const cutoff = parseOnlineCutoff(body(ONLINE_CUTOFF_KEY));
  const refunds = parseCustomerRefunds(body(CUSTOMER_REFUNDS_KEY));
  const canEdit = canManage(role) && entitlements.canWrite;

  return (
    <>
      <SectionHeading
        back={{ href: `/w/${tenant.slug}/bookings`, label: "Bookings" }}
        title="Bookings"
        description="What you ask people when they book, when online booking closes, and the emails they get from you."
      />
      <Card>
        <CardHeader>
          <CardTitle>Emails to your customers</CardTitle>
          <CardDescription>
            Everyone gets a confirmation with a link to change or cancel, then a reminder. Add a
            note to each here, or change every word of them under{" "}
            <Link className="underline" href={`/w/${tenant.slug}/settings/bookings/words`}>
              Email words
            </Link>
            .
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canEdit ? (
            <BookingEmailsForm slug={tenant.slug} settings={emails} />
          ) : (
            <p className="text-muted-foreground text-sm">
              An owner or admin can change these emails.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>When online booking closes</CardTitle>
          <CardDescription>
            Give yourself time to get ready: a class stops taking bookings and waitlist places on
            your booking page and your website a set time before it starts, and your website shows
            it as closed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canEdit ? (
            <OnlineCutoffForm slug={tenant.slug} minutes={cutoff.minutes} />
          ) : (
            <p className="text-muted-foreground text-sm">
              {cutoff.minutes > 0
                ? `Online booking closes ${cutoffWords(cutoff.minutes)} before each class starts. An owner or admin can change this.`
                : "People can book online right up until a class starts. An owner or admin can change this."}
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>When customers cancel</CardTitle>
          <CardDescription>
            People can cancel from the link in their confirmation email. Give them their money back
            by themselves when they cancel in good time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canEdit ? (
            <CustomerRefundsForm slug={tenant.slug} on={refunds.on} hours={refunds.hours} />
          ) : (
            <p className="text-muted-foreground text-sm">
              {customerRefundsWords(refunds)} An owner or admin can change this.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Extra questions</CardTitle>
          <CardDescription>
            Anything you need to know from people when they book. Their answers show next to their
            name on the list of who&apos;s coming.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canEdit ? (
            <BookingQuestionsForm slug={tenant.slug} questions={questionsToText(form)} />
          ) : (
            <p className="text-muted-foreground text-sm">
              An owner or admin can change these questions.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Your website</CardTitle>
          <CardDescription>
            If your own website has booking or waitlist forms that send people here, add its address
            and we&apos;ll bring them back to your class page afterwards, with a note saying how it
            went. Those forms only ask for a name and email, so keep every extra question above
            optional, or bookings from your site won&apos;t go through.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {website.origins.length > 0 && form.questions.some((q) => q.required) && (
            <FormMessage>
              One of your extra questions must be answered, and your website&apos;s forms don&apos;t
              ask it, so bookings from your site will be turned back. Take the * off to make it
              optional.
            </FormMessage>
          )}
          {canEdit ? (
            <WebsiteForm slug={tenant.slug} origins={website.origins} />
          ) : website.origins.length > 0 ? (
            <p className="text-sm">{website.origins.join(", ")}</p>
          ) : (
            <p className="text-muted-foreground text-sm">
              An owner or admin can add your website here.
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
