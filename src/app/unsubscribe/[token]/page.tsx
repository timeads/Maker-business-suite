import type { Metadata } from "next";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { readUnsubscribeLink } from "@/lib/email-list/public-pages";
import { ListHeading, ListShell, ListText, NotFoundLink, NotWorking } from "../../subscribe/shell";
import { unsubscribe } from "./actions";

export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false },
  referrer: "no-referrer",
};

/**
 * The footer link in a campaign email. Opening it only asks; the button's
 * POST does it. The address itself is never in the link or on the page.
 */
export default async function UnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ result?: string }>;
}) {
  const { token } = await params;
  const { result } = await searchParams;
  const link = await readUnsubscribeLink(token);

  if (link.kind === "test") {
    return (
      <ListShell>
        <ListHeading>Nothing to do here</ListHeading>
        <ListText>This is a test email, so there&apos;s nothing to unsubscribe from.</ListText>
      </ListShell>
    );
  }
  if (link.kind === "off") return <NotWorking />;
  if (link.kind === "bad") return <NotFoundLink />;

  const name = link.workspace;
  if (link.unsubscribed) {
    return (
      <ListShell workspaceName={name}>
        <ListHeading>
          {result === "done" ? "You're unsubscribed" : "You're already unsubscribed"}
        </ListHeading>
        <ListText>You won&apos;t get any more news emails from {name}.</ListText>
      </ListShell>
    );
  }

  return (
    <ListShell workspaceName={name}>
      <ListHeading>Unsubscribe from {name}?</ListHeading>
      <ListText>You&apos;ll stop getting news emails from {name}.</ListText>
      {result && result !== "done" && (
        <FormMessage>Sorry, that didn&apos;t work. Please try again in a moment.</FormMessage>
      )}
      <form action={unsubscribe}>
        <input type="hidden" name="token" value={token} />
        <SubmitButton pendingText="Unsubscribing…">Unsubscribe</SubmitButton>
      </form>
    </ListShell>
  );
}
