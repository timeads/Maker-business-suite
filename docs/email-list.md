# Your list: emailing a workspace's own people

Social → Emails → Your list / Campaigns, and Settings → Social → Sending email.
A workspace sends announcements, sales and reminders to its own list from its
own address. Gated like the other Social tools (`social`).

## Who is on the list

`subscribers` (one row per workspace and lowercase address):

| status       | means                                                                        |
| ------------ | ---------------------------------------------------------------------------- |
| pending      | signed up on the website, hasn't clicked the confirmation link               |
| subscribed   | gets campaigns                                                               |
| unsubscribed | asked to stop (our link, one-click, a teammate on their behalf, or Postmark) |
| bounced      | an address that will never work (hard bounce)                                |
| complained   | marked an email as spam                                                      |

How people join (`source`):

- **website**: the site's newsletter form posts to `POST /api/site/subscribe`.
  Double opt-in: a confirmation email (transactional stream) with a signed
  link; the person is added only when they press "Yes, add me" on that page
  (opening the link changes nothing, so link scanners can't confirm).
- **booking / eventbrite**: when "Add people who book to my list" is on
  (`email_list_settings.auto_add_bookers`, off for new workspaces), a booking
  that becomes confirmed, made online or through Eventbrite (not a shop
  order, not added by hand, not a shop's history, not one that said no to
  emails), adds the person (`bookings_join_list` trigger). Turning it on
  shows how many earlier bookers would be added and adds them after a
  confirm (`email_list_backfill_count`, `set_email_list_auto_add`). The booking
  pages show "We'll also send you occasional news. Unsubscribe any time."
  while it is on.
- **manual / import**: owners and admins add one person or a CSV, ticking
  "They agreed to hear from you"; an import also needs where they agreed
  (kept as `consent_text`). An import writes only new people, never changes
  anyone already there, and the same file again changes nothing. Nothing is
  sent on import.

The one rule everything follows: someone who unsubscribed, bounced or
complained is never put back by anything automatic (a booking, the backfill,
an import, adding by hand, Postmark lifting a suppression). Only their own
click on a confirmation link does that. "Remove" refuses them, so they stay
on file as stopped.

## Campaigns

`email_campaigns`: subject, preview text, the designed email it came from,
an audience, a copy of the email's HTML taken when it is scheduled, status
draft → scheduled → sending → sent (or canceled). Audiences
(`private.email_audience`):

- **all**: everyone subscribed
- **booked**: subscribed people with a confirmed booking
- **tag**: subscribed people with a tag
- **session**: one class date's confirmed bookings, for news about that class
  only. It goes even to people who unsubscribed from marketing, never to a
  bounced or complained address. The dialog offers no sales prompt for it.

A campaign can't be scheduled until the sender's domain is verified (DKIM
and Return-Path) and a postal address is set (`email_sending_problem`); the
worker checks again when it starts and puts it back to draft with the
problem if not. Times are picked on the workspace's own clock
(`schedule-time.ts`).

## Sending (the worker)

`drainEmailCampaigns` (`lib/email-list/sender.ts`): `due_email_campaigns` →
`start_email_campaign` (writes one `email_campaign_sends` row per address,
unique per campaign and address) → `claim_email_campaign_sends` hands each
out ONCE → Postmark batch API on the Broadcast stream → `finish_email_campaign_sends`.
A send we never heard back about is "unsure" and never sent again; a batch
Postmark plainly refused as a whole goes back to the queue (three tries).
Batches of up to 100, a pause between them and a cap per loop.

Each email (`campaignMessage`, `lib/email-list/message.ts`): the reader's own
unsubscribe link in the designer's marker, our footer (why they get it, the
postal address, unsubscribe), a plain-text part, and `List-Unsubscribe` +
`List-Unsubscribe-Post: List-Unsubscribe=One-Click`.

Links (`lib/email-list/tokens.ts`) are HMAC-signed with `EMAIL_LINK_SECRET`:
unsubscribe links name the send, confirm links the workspace and subscriber
and expire after seven days.

## Postmark

- Campaigns use a Broadcast message stream (`POSTMARK_BROADCAST_STREAM`) on
  the suite's server, with unsubscribe handling "None" (we add our own).
- Each workspace's domain is added to the Postmark account through the
  Domains API (`POSTMARK_ACCOUNT_TOKEN`, `lib/email-list/domain.ts`) with its
  Return-Path on `pm-bounces.<domain>`, so the domain's MX (and any email
  forwarding) is untouched. Settings shows the DKIM TXT and Return-Path CNAME
  and "Check again". One workspace per domain.
- The Broadcast stream's webhook (`/api/webhooks/postmark/broadcast`, HTTP
  Basic `postmark:POSTMARK_LIST_WEBHOOK_SECRET`) queues Bounce, SpamComplaint,
  SubscriptionChange, Delivery, Open and Click; the worker applies them
  (`apply_postmark_list_events`), matched by Postmark's message id to our own
  send record.

## Website sign-up contract

`POST /api/site/subscribe`, form fields `workspace`, `email`, `name`
(optional), `return_to` (only to the workspace's website origins, the same
list as bookings), honeypot `website` (must be empty).

- Without JS: 303 to `{return_to}?notice=subscribe_check` |
  `?notice=subscribed` | `?error=email` | `?error=failed`, keeping any
  `#fragment`.
- With `Accept: application/json`: `{ok: true, status: "check_email" | "subscribed"}`
  or `{ok: false, error}`, CORS for the allowed origins only.
- Rate-limited per visitor, per address and per workspace per day. Only
  "check_email" or "subscribed" is ever told.
- Sign-ups are refused ("failed") until the workspace's own domain is
  verified and its postal address set: the confirmation email only ever
  comes from the workspace's own domain, and carries nothing the visitor
  typed.
