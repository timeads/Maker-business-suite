import { campaignMessage } from "./message";
import { fromLine, sendOne, type Fetcher, type OutgoingMessage } from "./postmark";
import { oneClickUrl, unsubscribePageUrl } from "./tokens";

/**
 * "Send yourself a test" (docs/email-list.md). The test is built exactly as
 * a campaign email is (`campaignMessage`: the footer, the preview line, the
 * List-Unsubscribe headers), with "test" in place of a real unsubscribe
 * token, and it goes ONLY to the signed-in person: the caller passes their
 * own address, never one typed in.
 *
 * Who it comes from:
 *   - once the workspace's sending domain is verified, from their own
 *     sender on the Broadcast stream, as the real thing will;
 *   - before that, from the suite's own address (EMAIL_FROM) on the
 *     "outbound" stream with the workspace's name, so a person can see
 *     their email before the domain is ready. The result says so.
 */

export type TestSettings = {
  sender_name: string;
  sender_email: string;
  reply_to: string;
  mailing_address: string;
  domain: string;
  dkim_verified: boolean;
  return_path_verified: boolean;
};

/** Stands in for the postal address until one is set. */
export const ADDRESS_PLACEHOLDER =
  "Your postal mailing address goes here. Add it under Settings → Social → Sending email.";

/** The same test as `private.email_sending_problem`'s domain check. */
export function domainVerified(settings: TestSettings | null): boolean {
  if (!settings || !settings.sender_email || !settings.domain) return false;
  return (
    settings.sender_email.split("@")[1] === settings.domain &&
    settings.dkim_verified &&
    settings.return_path_verified
  );
}

/** Where a reply goes: the reply-to when set, otherwise the sender. */
export const replyAddress = (s: { reply_to: string; sender_email: string }) =>
  s.reply_to.trim() || s.sender_email.trim();

export type TestInput = {
  html: string;
  subject: string;
  previewText: string;
  /** Class news to one date's bookings (changes the footer's "why"). */
  classNews?: boolean;
  workspaceName: string;
  settings: TestSettings | null;
  /** The signed-in person's own address. */
  to: string;
  site: string;
};

export type BuiltTest = { message: OutgoingMessage; fromOurAddress: boolean };

/** The test email, or null when there's nothing to send it from. */
export function buildTestMessage(
  input: TestInput,
  ourAddress: string | undefined = process.env.EMAIL_FROM,
): BuiltTest | null {
  const settings = input.settings;
  const ready = domainVerified(settings);
  const senderName = (settings?.sender_name.trim() || input.workspaceName).trim();
  const mailingAddress = settings?.mailing_address.trim() || ADDRESS_PLACEHOLDER;
  const built = campaignMessage({
    html: input.html,
    previewText: input.previewText,
    senderName,
    mailingAddress,
    unsubscribeUrl: unsubscribePageUrl(input.site, "test"),
    oneClickUrl: oneClickUrl(input.site, "test"),
    classNews: input.classNews,
  });
  const subject = `[Test] ${input.subject.trim()}`.slice(0, 200);
  const base = {
    to: input.to,
    subject,
    html: built.html,
    text: built.text,
    headers: built.headers,
    metadata: { kind: "list_test" },
    trackOpens: false,
    trackClicks: false,
  };
  if (ready && settings) {
    const replyTo = replyAddress(settings);
    return {
      fromOurAddress: false,
      message: {
        ...base,
        from: fromLine(senderName, settings.sender_email),
        ...(replyTo && replyTo !== settings.sender_email ? { replyTo } : {}),
      },
    };
  }
  const ours = (ourAddress ?? "").trim();
  if (!ours) return null;
  // EMAIL_FROM may already be "Name <address>"; only the address is kept.
  const address = /<([^<>]+)>/.exec(ours)?.[1]?.trim() ?? ours;
  const replyTo = settings ? replyAddress(settings) : "";
  return {
    fromOurAddress: true,
    message: {
      ...base,
      from: fromLine(input.workspaceName, address),
      ...(replyTo ? { replyTo } : {}),
      stream: "outbound",
    },
  };
}

export type TestResult = { ok: true; words: string } | { ok: false; words: string };

/** Builds and sends the test to the signed-in person. */
export async function sendTest(
  input: TestInput,
  fetcher: Fetcher = fetch,
  ourAddress: string | undefined = process.env.EMAIL_FROM,
): Promise<TestResult> {
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(input.to.trim())) {
    return { ok: false, words: "We don't have an email address for you to send the test to." };
  }
  const built = buildTestMessage({ ...input, to: input.to.trim() }, ourAddress);
  if (!built) return { ok: false, words: "Sending isn't set up on this server yet." };
  const outcome = await sendOne(built.message, fetcher);
  if (outcome.outcome !== "sent") {
    return {
      ok: false,
      words:
        outcome.outcome === "unsure"
          ? "We're not sure the test went. Check your inbox before trying again."
          : `The test didn't go. ${outcome.detail}`,
    };
  }
  return {
    ok: true,
    words: built.fromOurAddress
      ? `Test sent to ${input.to.trim()}. It comes from our address for now, because your sending domain isn't verified yet.`
      : `Test sent to ${input.to.trim()}.`,
  };
}
