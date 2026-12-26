import {
  fromLine,
  sendOne,
  type BatchOutcome,
  type Fetcher,
  type OutgoingMessage,
} from "./postmark";
import { CONFIRM_DAYS } from "./tokens";

/**
 * The double opt-in email a website sign-up gets (docs/email-list.md): who
 * it's from, one link to confirm, and nothing else. It goes on the
 * transactional stream ("outbound"), never the Broadcast one, since the
 * person asked for it.
 *
 * Only from the workspace's own address, once its sending domain is
 * verified (sign-ups are refused before then), and with nothing the visitor
 * typed in it.
 */

export type ConfirmSender = {
  sender_name: string;
  sender_email: string;
  reply_to: string;
  domain: string;
  dkim_verified: boolean;
  return_path_verified: boolean;
};

const PLAIN_ADDRESS = /^[^\s@,;<>"]+@([^\s@,;<>"]+\.[^\s@,;<>"]+)$/;

/** Whether the workspace may send as itself: both records seen, and the sender on that domain. */
export function ownDomainReady(sender: ConfirmSender | null): boolean {
  if (!sender || !sender.dkim_verified || !sender.return_path_verified || !sender.domain) {
    return false;
  }
  const domain = PLAIN_ADDRESS.exec(sender.sender_email)?.[1]?.toLowerCase();
  return domain === sender.domain.toLowerCase();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type ConfirmEmailInput = {
  workspaceName: string;
  sender: ConfirmSender | null;
  to: string;
  link: string;
};

/** The message, or null when there's no address we may send it from. */
export function confirmEmail(input: ConfirmEmailInput): OutgoingMessage | null {
  const business = input.workspaceName.trim() || "us";
  const sender = input.sender;
  // Only ever from the workspace's own verified domain: a public form must
  // never be a way to send mail from ours.
  if (!ownDomainReady(sender)) return null;
  const from = fromLine(sender!.sender_name || business, sender!.sender_email);
  const replyTo = PLAIN_ADDRESS.test(sender!.reply_to) ? sender!.reply_to : undefined;

  // Nothing the visitor typed goes in the email (not even their name), so
  // it can't carry someone else's words to a stranger.
  const hello = "Hi,";
  const subject = `Please confirm: news from ${business}`;
  const text = [
    hello,
    "",
    `Thanks for signing up on ${business}'s website.`,
    "",
    `Tap to confirm you'd like news from ${business}:`,
    input.link,
    "",
    `The link works for ${CONFIRM_DAYS} days.`,
    "",
    "If you didn't ask, ignore this and you won't hear from us.",
    "",
    business,
    "",
  ].join("\n");

  const b = escapeHtml(business);
  const link = escapeHtml(input.link);
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#ffffff;color:#1f1f1f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">
<div style="max-width:480px;margin:0 auto">
<p>${escapeHtml(hello)}</p>
<p>Thanks for signing up on ${b}'s website.</p>
<p>Tap to confirm you'd like news from ${b}:</p>
<p style="margin:24px 0"><a href="${link}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#1f1f1f;color:#ffffff;text-decoration:none;font-weight:600">Yes, add me</a></p>
<p style="font-size:14px;color:#555555">The link works for ${CONFIRM_DAYS} days. If the button doesn't work, copy this into your browser:<br><a href="${link}" style="color:#555555;word-break:break-all">${link}</a></p>
<p style="font-size:14px;color:#555555">If you didn't ask, ignore this and you won't hear from us.</p>
<p>${b}</p>
</div>
</body></html>`;

  return {
    from,
    to: input.to,
    ...(replyTo ? { replyTo } : {}),
    subject,
    html,
    text,
    metadata: { kind: "list_confirm" },
    trackOpens: false,
    trackClicks: false,
    stream: "outbound",
  };
}

/** Builds and sends it. `failed` with a reason when there's no address to send from. */
export async function sendConfirmEmail(
  input: ConfirmEmailInput,
  fetcher: Fetcher = fetch,
): Promise<BatchOutcome> {
  const message = confirmEmail(input);
  if (!message) {
    console.error(
      "List confirmation not sent: EMAIL_FROM isn't set and the workspace's domain isn't verified.",
    );
    return { outcome: "failed", detail: "There's no address to send from." };
  }
  return sendOne(message, fetcher);
}
