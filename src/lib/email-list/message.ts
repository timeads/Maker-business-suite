import { UNSUBSCRIBE_PLACEHOLDER } from "../design/email";
import { UNSUBSCRIBE_TAG, escapeHtml } from "../design/email-doc";
import { htmlToText } from "../helpdesk/inbound";

/**
 * One person's copy of a campaign (docs/email-list.md). Pure: the worker and
 * "Send yourself a test" both build every email here, so the headers, the
 * footer and the plain-text part are the same wherever it is sent from.
 */

export type MessageHeader = { Name: string; Value: string };

/**
 * List-Unsubscribe with the one-click address, and List-Unsubscribe-Post so
 * mail apps can unsubscribe in one press (RFC 8058, what Gmail and Yahoo ask
 * bulk senders for).
 */
export function listHeaders(oneClickAddress: string): MessageHeader[] {
  if (!/^https:\/\/[^\s<>]+$/.test(oneClickAddress)) {
    throw new Error("The one-click unsubscribe address must be https");
  }
  return [
    { Name: "List-Unsubscribe", Value: `<${oneClickAddress}>` },
    { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
  ];
}

export type FooterFacts = {
  /** Who it's from, as the reader knows them. */
  senderName: string;
  /** The postal address (CAN-SPAM). */
  mailingAddress: string;
  unsubscribeUrl: string;
  /** Class news to one date's bookings rather than the list. */
  classNews?: boolean;
};

function why(facts: FooterFacts): string {
  const name = facts.senderName.trim() || "us";
  return facts.classNews
    ? `You're getting this because you're booked on a class with ${name}.`
    : `You're getting this because you joined ${name}'s list.`;
}

/** The small print at the foot of every list email: why, where from, and the way off. */
export function footerHtml(facts: FooterFacts): string {
  const address = escapeHtml(facts.mailingAddress.trim()).replace(/\r?\n/g, "<br>");
  const link = escapeHtml(facts.unsubscribeUrl);
  return [
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0;padding:0;">',
    '<tr><td align="center" style="padding:24px 16px 32px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6b6b6b;">',
    `<p style="margin:0 0 8px;">${escapeHtml(why(facts))}</p>`,
    `<p style="margin:0 0 8px;">${address}</p>`,
    `<p style="margin:0;"><a href="${link}" style="color:#6b6b6b;text-decoration:underline;">Unsubscribe</a></p>`,
    "</td></tr></table>",
  ].join("");
}

export function footerText(facts: FooterFacts): string {
  return [
    "--",
    why(facts),
    facts.mailingAddress.trim(),
    `Unsubscribe: ${facts.unsubscribeUrl}`,
  ].join("\n");
}

/** Puts the reader's own unsubscribe link where the designer left its marker (either kind). */
export function fillUnsubscribe(html: string, unsubscribeUrl: string): string {
  const link = escapeHtml(unsubscribeUrl);
  return html
    .split(UNSUBSCRIBE_TAG)
    .join(link)
    .split(escapeHtml(UNSUBSCRIBE_TAG))
    .join(link)
    .split(UNSUBSCRIBE_PLACEHOLDER)
    .join(link);
}

/** The hidden line inboxes show after the subject. */
function preheader(previewText: string): string {
  const words = previewText.trim();
  if (!words) return "";
  return `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:transparent;opacity:0;">${escapeHtml(words)}${"&#847;&zwnj;&nbsp;".repeat(30)}</div>`;
}

function insertAfterBodyOpen(html: string, part: string): string {
  if (!part) return html;
  const match = /<body\b[^>]*>/i.exec(html);
  if (!match) return part + html;
  const at = match.index + match[0].length;
  return html.slice(0, at) + part + html.slice(at);
}

function insertBeforeBodyClose(html: string, part: string): string {
  const at = html.search(/<\/body\s*>/i);
  return at < 0 ? html + part : html.slice(0, at) + part + html.slice(at);
}

export type CampaignMessageInput = FooterFacts & {
  /** The copy of the designed email taken when the campaign was scheduled. */
  html: string;
  previewText: string;
  /** The one-click (List-Unsubscribe) address. */
  oneClickUrl: string;
};

export type CampaignMessage = { html: string; text: string; headers: MessageHeader[] };

/**
 * One reader's email: their unsubscribe link in the designer's marker, the
 * preview line, our footer (always, with the postal address), a plain-text
 * part made from the same HTML, and the List-Unsubscribe headers.
 */
export function campaignMessage(input: CampaignMessageInput): CampaignMessage {
  const filled = fillUnsubscribe(input.html, input.unsubscribeUrl);
  const withFooter = insertBeforeBodyClose(filled, footerHtml(input));
  const html = insertAfterBodyOpen(withFooter, preheader(input.previewText));
  const body = htmlToText(filled).trim();
  const text = `${body}\n\n${footerText(input)}\n`;
  return { html, text, headers: listHeaders(input.oneClickUrl) };
}
