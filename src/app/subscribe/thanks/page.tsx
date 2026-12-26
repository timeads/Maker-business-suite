import type { Metadata } from "next";
import { ListHeading, ListShell, ListText } from "../shell";

export const metadata: Metadata = { title: "Thanks", robots: { index: false } };

const WORDS: Record<string, { heading: string; text: string }> = {
  subscribe_check: {
    heading: "Check your email",
    text: "We've sent you an email. Tap the link in it to confirm you'd like news.",
  },
  subscribed: {
    heading: "You're already on the list",
    text: "Thanks! There's nothing more to do.",
  },
  email: {
    heading: "That email address doesn't look right",
    text: "Go back and check it, then try again.",
  },
  failed: {
    heading: "Sorry, that didn't work",
    text: "Please go back and try again in a little while.",
  },
};

/**
 * Where a website's sign-up form lands when it didn't send a `return_to`
 * the business listed. No database: just the words for what happened.
 */
export default async function SubscribeThanksPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const { notice, error } = await searchParams;
  const words = WORDS[error ?? notice ?? ""] ?? WORDS.subscribe_check;
  return (
    <ListShell>
      <ListHeading>{words.heading}</ListHeading>
      <ListText>{words.text}</ListText>
    </ListShell>
  );
}
