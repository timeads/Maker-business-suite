import type { Metadata } from "next";
import { SubmitButton } from "@/components/ui/submit-button";
import { FormMessage } from "@/components/ui/form-message";
import { readConfirmLink } from "@/lib/email-list/public-pages";
import { ListHeading, ListShell, ListText, NotFoundLink, NotWorking } from "../../shell";
import { confirmSubscription } from "./actions";

export const metadata: Metadata = {
  title: "Confirm",
  robots: { index: false },
  referrer: "no-referrer",
};

/**
 * The link in the confirmation email. Opening it only shows a button; the
 * button's POST (`confirmSubscription`) is what puts the person on the list,
 * so a mail scanner that follows links never confirms anyone.
 */
export default async function ConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ result?: string }>;
}) {
  const { token } = await params;
  const { result } = await searchParams;
  const link = await readConfirmLink(token);

  if (link.kind === "off") return <NotWorking />;
  if (link.kind === "bad") return <NotFoundLink />;
  if (link.kind === "expired") {
    return (
      <ListShell>
        <ListHeading>This link has expired</ListHeading>
        <ListText>Sign up again on the website and we&apos;ll send you a fresh one.</ListText>
      </ListShell>
    );
  }

  const name = link.name;
  if (result === "confirmed" || result === "already") {
    return (
      <ListShell workspaceName={name}>
        <ListHeading>
          {result === "confirmed" ? "You're on the list!" : "You're already on the list"}
        </ListHeading>
        <ListText>
          Thanks! You&apos;ll get news from {name} by email. Every email has a link at the bottom if
          you ever want to stop.
        </ListText>
      </ListShell>
    );
  }
  if (result === "gone") {
    return (
      <ListShell workspaceName={name}>
        <ListHeading>We couldn&apos;t find your sign-up</ListHeading>
        <ListText>
          Sign up again on {name}&apos;s website and we&apos;ll send a fresh link.
        </ListText>
      </ListShell>
    );
  }

  return (
    <ListShell workspaceName={name}>
      <ListHeading>One more tap</ListHeading>
      <ListText>Tap below to confirm you&apos;d like news from {name} by email.</ListText>
      {result === "failed" && (
        <FormMessage>Sorry, that didn&apos;t work. Please try again in a moment.</FormMessage>
      )}
      <form action={confirmSubscription}>
        <input type="hidden" name="token" value={token} />
        <SubmitButton pendingText="Adding you…">Yes, add me</SubmitButton>
      </form>
      <ListText>If you didn&apos;t ask for this, you can close this page.</ListText>
    </ListShell>
  );
}
