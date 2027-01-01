/**
 * Background worker. Runs as its own Railway service (`pnpm worker`).
 *
 * Jobs:
 *  - on start, make sure Stripe has the plans from plans.ts
 *  - apply queued Stripe events to the subscriptions table
 *  - file inbound emails into help desk tickets, keeping their pictures and files
 *  - take help desk files out of storage once their conversation is gone
 *  - send help desk email whose "undo" wait has run out
 *  - confirm booking payments and send booking reminders
 *  - add Bookings' "needs a person" tags to shop orders
 *  - send booking texts through each workspace's own Twilio, and take STOPs off
 *  - keep places on Eventbrite in step, and book the orders Eventbrite tells us about
 *  - publish scheduled social posts
 *  - send "Your list" email campaigns through Postmark's Broadcast stream, a few
 *    batches a tick, and apply Postmark's bounces, complaints and unsubscribes
 *  - ask UPS where incoming stock orders are, a few parcels at a time
 *  - look at Michaels for workspaces that sell there (sends stock and prices only once live)
 *  - read supplier emails into supplier balances (Gmail looks, and bills forwarded in)
 *  - keep open supplier bills on the workspace's bills calendar on Google
 *  - write up finished help desk conversations into the workspace's manual
 *  - draft each brand's coming month of social posts for review (the monthly run)
 *  - run sync jobs for connected accounts (first sync, webhooks, scheduled pulls)
 *  - every few minutes, queue pulls for providers that don't push changes
 *  - once an hour, delete workspaces whose retention window has passed
 *    (only when ENABLE_TENANT_PURGE=true)
 */
import { ensureStripeCatalog } from "../src/lib/billing/setup";
import { liveSyncDeps } from "../src/lib/billing/store";
import { billingConfigured, getStripe } from "../src/lib/billing/stripe";
import { processStripeEvent, type StripeEventLike } from "../src/lib/billing/sync";
import { drainDailyEmails } from "../src/lib/bookings/daily-email";
import { drainBookingEmails } from "../src/lib/bookings/email-sends";
import { isConnectEvent, processConnectEvent } from "../src/lib/bookings/payments";
import { livePaymentDeps } from "../src/lib/bookings/server";
import { PROVIDER_ORDER, getAdapter } from "../src/lib/connections/registry";
import { runSyncJob, type RunnerDeps, type SyncJob } from "../src/lib/connections/runner";
import { rpcSyncStore } from "../src/lib/connections/store";
import {
  SHOP_NO_PERMISSION,
  ShopPermissionError,
  createShopifySender,
} from "../src/lib/connections/providers/shopify-fulfil";
import {
  StockWriteUnsureError,
  createShopifyStockWriter,
} from "../src/lib/connections/providers/shopify-stock";
import { getProviderToken, vaultTokenStore, type TokenDeps } from "../src/lib/connections/tokens";
import { ReconnectRequiredError } from "../src/lib/connections/types";
import { createShopifyBlogWriter } from "../src/lib/connections/providers/shopify-blog";
import {
  drainHelpBlogPosts,
  drainHelpBlogReads,
} from "../src/lib/helpdesk/help-centre/blog-worker";
import { sendEmail } from "../src/lib/email";
import { inboundDomain } from "../src/lib/helpdesk/addresses";
import { autoReplyDeps, considerAutoReply } from "../src/lib/helpdesk/auto-reply/worker";
import { answerChat } from "../src/lib/helpdesk/chat/answer";
import { drainChatSteps, sweepChats } from "../src/lib/helpdesk/chat/worker";
import { HELPDESK_MODULE, RULES_KEY, parseRules } from "../src/lib/helpdesk/config";
import {
  processInboundEmail,
  type InboundDeps,
  type IngestResult,
  type PostmarkInbound,
} from "../src/lib/helpdesk/inbound";
import { fromBase64 } from "../src/lib/helpdesk/files";
import {
  keepMessageFiles,
  removeQueuedFiles,
  removeQueuedHelpPictures,
} from "../src/lib/helpdesk/keep-files";
import { purgeSocialTrash, removeQueuedAssets } from "../src/lib/social/trash";
import { bodyOf, outgoingFrom, refusalCode, sendPayloadSchema } from "../src/lib/helpdesk/outbox";
import { sendOutbound } from "../src/lib/helpdesk/outbound";
import { DESK_SETTINGS_KEY, parseDeskSettings } from "../src/lib/helpdesk/settings";
import { ReplyRefused } from "../src/lib/helpdesk/reply";
import {
  drainMetaEvents,
  isSocialPayload,
  runMetaDeletions,
  sendQueuedSocial,
} from "../src/lib/helpdesk/social/worker";
import { postAlert } from "../src/lib/messages/alerts";
import { nudgeMoneySetup } from "../src/lib/dashboard/setup-nudge";
import { runClaimedLook, type ClaimedLook } from "../src/lib/michaels/worker";
import { moduleOpen } from "../src/lib/module-access";
import { trackWithUps } from "../src/lib/shipping/label-access";
import { SourceError } from "../src/lib/shipping/sources/types";
import type { UpsTracking } from "../src/lib/shipping/sources/ups";
import { removeQueuedDesigns } from "../src/lib/social/studio-designs";
import { publishPost } from "../src/lib/social/publish";
import { createLinkedInSender } from "../src/lib/social/send/linkedin";
import { createTikTokSender } from "../src/lib/social/send/tiktok";
import { tiktokAudited } from "../src/lib/social/tiktok-options";
import { getLoginToken, type LoginDeps } from "../src/lib/connections/logins";
import { tiktokConfigured } from "../src/lib/connections/providers/tiktok";
import { linkedinConfigured } from "../src/lib/connections/providers/linkedin";
import { publishDuePosts } from "../src/lib/social/worker";
import { readDuePostStats } from "../src/lib/social/post-stats";
import { readDueTikTokStats } from "../src/lib/social/tiktok-stats";
import { sendLearningNotes } from "../src/lib/social/reel/learning-notes";
import {
  billsTokenOf,
  processForwardedBill,
  type ForwardedPayload,
} from "../src/lib/stock/mail/forward";
import { runClaimedRead, type ClaimedRead } from "../src/lib/stock/mail/gmail-run";
import { lookForTracking } from "../src/lib/stock/mail/tracking-run";
import { readMail } from "../src/lib/stock/mail/reader";
import { readConversation } from "../src/lib/helpdesk/manual/reader";
import { runClaimedManual, type ClaimedRun } from "../src/lib/helpdesk/manual/run";
import { runClaimedMonth, type ClaimedMonthRun } from "../src/lib/social/month-run";
import { writeMonthPost } from "../src/lib/social/month-writer";
import { writeSlides } from "../src/lib/social/slide-writer";
import { carrierResult } from "../src/lib/stock/tracking";
import { getAdminClient, withTenant } from "../src/lib/supabase/admin";
import { drainTextOptOuts } from "../src/lib/texts/opt-out";
import { drainBookingTexts } from "../src/lib/texts/sends";
import { drainEmailCampaigns } from "../src/lib/email-list/sender";
import { drainEventbriteMoves, drainEventbriteNewEvents } from "../src/lib/eventbrite/new-events";
import { drainEventbriteOrders, drainEventbritePushes } from "../src/lib/eventbrite/worker";
import { drainCalendarSyncs } from "../src/lib/google-calendar/worker";
import { drainBillsCalendars } from "../src/lib/stock/balance/calendar-worker";
import { drainStitchDesigns } from "../src/lib/stitch/worker";
import { drainReelRenders } from "../src/lib/social/reel/worker";
import { drainAutopilot } from "../src/lib/social/reel/autopilot-worker";
import { drainVideoReviews } from "../src/lib/social/reel/review-worker";

const POLL_MS = 5_000;
const SCHEDULE_EVERY_MS = 5 * 60 * 1000;
const PURGE_EVERY_MS = 60 * 60 * 1000;
// Booking texts are looked for once a minute, so "you're booked" follows soon after.
const TEXTS_EVERY_MS = 60 * 1000;
/** Website chats left waiting or quiet are looked at this often. */
const CHAT_SWEEP_EVERY_MS = 30 * 1000;
/** How often published posts' numbers are looked at; each target's own schedule is in the database. */
const POST_STATS_EVERY_MS = 15 * 60 * 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    stopping = true;
  });
}

async function drainStripeEvents(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_stripe_events", { p_limit: 10 });
  if (error) throw new Error(`Could not claim Stripe events: ${error.message}`);
  const events = (data ?? []) as (StripeEventLike & { attempts: number })[];
  const deps = liveSyncDeps(admin);
  const paymentDeps = livePaymentDeps(admin);

  for (const event of events) {
    let failure: string | null = null;
    try {
      // Events from a business's own Stripe account are booking payments.
      const result = isConnectEvent(event)
        ? await processConnectEvent(event, paymentDeps)
        : await processStripeEvent(event, deps);
      console.log(`stripe event ${event.id} (${event.type}): ${result}`);
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      console.error(`stripe event ${event.id} failed (attempt ${event.attempts}): ${failure}`);
    }
    const { error: completeError } = await admin.rpc("complete_stripe_event", {
      p_id: event.id,
      p_error: failure,
    });
    if (completeError) console.error(`could not mark ${event.id}: ${completeError.message}`);
  }
  return events.length;
}

async function emailOwners(tenantId: string, subject: string, text: string) {
  const { data: owners } = await getAdminClient().rpc("tenant_owner_emails", {
    p_tenant_id: tenantId,
  });
  for (const { email } of (owners ?? []) as { email: string }[]) {
    await sendEmail({ to: email, subject, text });
  }
}

/** Tells a workspace's owners that a connection stopped working. */
async function notifyNeedsReconnect(info: { tenantId: string; provider: string; reason: string }) {
  const admin = getAdminClient();
  const [{ data: owners }, { data: tenants }] = await Promise.all([
    admin.rpc("tenant_owner_emails", { p_tenant_id: info.tenantId }),
    admin.from("tenants").select("name, slug").eq("id", info.tenantId),
  ]);
  const tenant = (tenants as { name: string; slug: string }[] | null)?.[0];
  if (!tenant) return;
  const name = PROVIDER_ORDER.includes(info.provider as never)
    ? getAdapter(info.provider as (typeof PROVIDER_ORDER)[number]).name
    : info.provider;
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
  for (const { email } of (owners ?? []) as { email: string }[]) {
    await sendEmail({
      to: email,
      subject: `${name} needs reconnecting for ${tenant.name}`,
      text: [
        `Maker Business Suite can no longer reach ${name} for ${tenant.name}, so its data has stopped updating.`,
        "",
        "This usually happens when access was removed or expired. Reconnecting takes a minute:",
        `${site}/w/${tenant.slug}/connections`,
      ].join("\n"),
    });
  }
}

function runnerDeps(): RunnerDeps {
  const admin = getAdminClient();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  const check = (what: string, error: { message: string } | null) => {
    if (error) throw new Error(`${what}: ${error.message}`);
  };
  return {
    adapter: getAdapter,
    getToken: (tenantId, provider) => getProviderToken(tenantId, provider, tokenDeps),
    store: (job) =>
      rpcSyncStore(admin, { tenantId: job.tenant_id, provider: job.provider }, (subject, text) =>
        emailOwners(job.tenant_id, subject, text),
      ),
    async requeue(jobId, cursor) {
      const { error } = await admin.rpc("requeue_sync_job", { p_id: jobId, p_cursor: cursor });
      check("Could not requeue sync job", error);
    },
    async finish(jobId, outcome) {
      const { error } = await admin.rpc("finish_sync_job", {
        p_id: jobId,
        p_error: outcome.error ?? null,
        p_cursor: outcome.cursor ?? null,
        p_retry: outcome.retry ?? true,
      });
      check("Could not finish sync job", error);
    },
    async updateAccount(connectionId, account) {
      const { error } = await admin.rpc("update_connection_details", {
        p_connection_id: connectionId,
        p_display_name: account.displayName ?? null,
        p_metadata: account.metadata ?? {},
      });
      check("Could not update connection", error);
    },
    async updateScopes(tenantId, connectionId, scopes) {
      const { error } = await admin.rpc("record_granted_scopes", {
        p_tenant_id: tenantId,
        p_connection_id: connectionId,
        p_scopes: scopes,
      });
      check("Could not record granted scopes", error);
    },
    async disconnect(connectionId, reason) {
      const { error } = await admin.rpc("mark_connection", {
        p_connection_id: connectionId,
        p_status: "disconnected",
        p_error: reason,
      });
      check("Could not disconnect", error);
    },
  };
}

async function drainSyncJobs(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_sync_jobs", { p_limit: 5 });
  if (error) throw new Error(`Could not claim sync jobs: ${error.message}`);
  const jobs = (data ?? []) as SyncJob[];
  const deps = runnerDeps();
  for (const job of jobs) {
    const outcome = await runSyncJob(job, deps);
    console.log(`sync job ${job.id} (${job.provider} ${job.topic ?? job.type}): ${outcome}`);
    // The books read for the first time: point at Money → Set up, once.
    if (job.provider === "quickbooks" && outcome === "succeeded") {
      await nudgeMoneySetup(getAdminClient(), job.tenant_id);
    }
  }
  return jobs.length;
}

/**
 * Files queued inbound emails: into help desk tickets, or, for mail sent to
 * a workspace's bills address, through the bills reader (never a ticket).
 */
async function drainInboundEmails(): Promise<number> {
  const domain = inboundDomain();
  if (!domain) return 0;
  const admin = getAdminClient();
  // A few at a time: an email can carry 35 MB of files.
  const { data, error } = await admin.rpc("claim_inbound_emails", { p_limit: 4 });
  if (error) throw new Error(`Could not claim inbound emails: ${error.message}`);
  const emails = (data ?? []) as { id: string; payload: PostmarkInbound; attempts: number }[];

  const deps: InboundDeps = {
    async rulesFor(slug) {
      const { data: tenants } = await admin.from("tenants").select("id").eq("slug", slug);
      const tenantId = (tenants as { id: string }[] | null)?.[0]?.id;
      if (!tenantId) return null;
      return withTenant(
        tenantId,
        async (scope) => {
          const { data: config } = await scope
            .select("configs", "body")
            .eq("module", HELPDESK_MODULE)
            .eq("key", RULES_KEY)
            .maybeSingle();
          return parseRules((config as { body?: unknown } | null)?.body);
        },
        admin,
      );
    },
    async ingest(email, tags) {
      const { data: result, error: ingestError } = await admin.rpc("file_inbound_email", {
        p_slug: email.slug,
        p_provider_message_id: email.providerMessageId,
        p_from_email: email.fromEmail,
        p_from_name: email.fromName,
        p_subject: email.subject,
        p_body: email.body,
        p_message_id: email.messageId,
        p_reply_key: email.replyKey,
        p_references: email.references,
        p_tags: tags,
        p_to: email.to,
        p_cc: email.cc,
      });
      if (ingestError) throw new Error(ingestError.message);
      return result as IngestResult;
    },
    async keepFiles(result, files) {
      if (!result.tenant_id || !result.ticket_id || !result.message_id) return;
      const { kept, notKept } = await keepMessageFiles(
        admin,
        { tenantId: result.tenant_id, ticketId: result.ticket_id, messageId: result.message_id },
        files,
      );
      if (kept + notKept > 0) console.log(`kept ${kept} file(s), left ${notKept}`);
    },
    async autoReply(email, result) {
      // Without the mail service nothing could be sent, so nothing is queued.
      if (!result.tenant_id || !result.message_id || !process.env.POSTMARK_SERVER_TOKEN) return;
      try {
        const outcome = await considerAutoReply(
          {
            tenantId: result.tenant_id,
            messageId: result.message_id,
            mail: { automated: email.noAutoReply, fromEmail: email.fromEmail },
          },
          autoReplyDeps(admin, {
            moduleOpen: (tenantId) => moduleOpen(tenantId, "helpdesk", admin),
            mailDomain: domain,
          }),
        );
        if (outcome !== "off") console.log(`automatic reply: ${outcome}`);
      } catch (err) {
        console.error("automatic reply not queued", err instanceof Error ? err.message : err);
      }
    },
    async onCreated(email, result, outcome) {
      if (!result.tenant_id || !result.ticket_id) return;
      if (outcome.priority || outcome.assignTo) {
        const { error: rulesError } = await admin.rpc("apply_ticket_rules", {
          p_tenant_id: result.tenant_id,
          p_ticket_id: result.ticket_id,
          p_priority: outcome.priority,
          p_assignee_id: outcome.assignTo,
        });
        if (rulesError) console.error(`could not apply rules: ${rulesError.message}`);
      }
      // Machines writing to the help desk don't need a heads-up.
      if (email.automated) return;
      await postAlert(
        admin,
        result.tenant_id,
        "helpdesk",
        `New conversation #${result.number} from ${email.fromName ?? email.fromEmail}: ${email.subject || "(no subject)"}${outcome.priority === "urgent" ? " (urgent)" : ""}`,
      );
    },
  };

  for (const email of emails) {
    let failure: string | null = null;
    try {
      const billsToken = billsTokenOf(email.payload as ForwardedPayload, domain);
      if (billsToken) {
        // The token is a secret: it is never logged.
        const result = await processForwardedBill(email.payload as ForwardedPayload, billsToken, {
          admin,
          read: (message, hint) => readMail(message, hint),
          now: () => new Date(),
          async tenantFor(token) {
            const { data: tenantId, error: lookupError } = await admin.rpc("receive_bills_mail", {
              p_token: token,
            });
            if (lookupError) throw new Error("could not look up a bills address");
            return (tenantId as string | null) ?? null;
          },
        });
        console.log(`inbound email ${email.id}: bills ${result}`);
      } else {
        const result = await processInboundEmail(email.payload, domain, deps);
        console.log(`inbound email ${email.id}: ${result}`);
      }
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      console.error(`inbound email ${email.id} failed (attempt ${email.attempts}): ${failure}`);
      // A bill is never kept waiting in the queue with its text and files: after
      // the last try it is let go, and the person forwards it again.
      if (email.attempts >= 8 && billsTokenOf(email.payload as ForwardedPayload, domain)) {
        failure = null;
      }
    }
    const { error: completeError } = await admin.rpc("complete_inbound_email", {
      p_id: email.id,
      p_error: failure,
    });
    if (completeError) console.error(`could not mark ${email.id}: ${completeError.message}`);
  }
  return emails.length;
}

function metaTokenDeps(): TokenDeps {
  return {
    store: vaultTokenStore(getAdminClient()),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
}

/** Files what Meta delivered: Instagram and Facebook messages for the help desk. */
async function drainMetaMessages(): Promise<number> {
  if (!process.env.META_APP_SECRET) return 0;
  const admin = getAdminClient();
  const autoReply = autoReplyDeps(admin, {
    moduleOpen: (tenantId) => moduleOpen(tenantId, "helpdesk", admin),
    mailDomain: inboundDomain(),
  });
  return (
    (await drainMetaEvents(admin, metaTokenDeps(), autoReply)) + (await runMetaDeletions(admin))
  );
}

/**
 * Sends help desk email that was queued with an "undo" wait and is now due.
 * Each is claimed once. A refusal from the mail service is written down as
 * failed (nothing went, and the words are kept for the person to try again).
 * Anything less clear is left claimed, which the database turns into "we
 * don't know if it went": it is never sent a second time by itself.
 */
async function drainOutbound(): Promise<number> {
  const domain = inboundDomain();
  // Email needs the mail service; Instagram and Facebook replies need the Meta app.
  const canMail = Boolean(domain && process.env.POSTMARK_SERVER_TOKEN);
  if (!canMail && !process.env.META_APP_SECRET) return 0;
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_outbound", { p_limit: 5 });
  if (error) throw new Error(`Could not claim email to send: ${error.message}`);
  const rows = (data ?? []) as {
    id: string;
    tenant_id: string;
    ticket_id: string;
    /** Null for the automatic first reply, which nobody wrote. */
    author_id: string | null;
    payload: unknown;
  }[];
  for (const row of rows) {
    // An Instagram or Facebook reply has a deliverer of its own; the queue is the same.
    if (isSocialPayload(row.payload)) {
      await sendQueuedSocial(admin, row, metaTokenDeps());
      continue;
    }
    const finish = (args: Record<string, unknown>) =>
      admin.rpc("finish_outbound", { p_id: row.id, ...args });
    if (!canMail || !domain) {
      // Nothing was asked of the mail service, so nothing went.
      await finish({ p_error: "not_configured" });
      continue;
    }
    const parsed = sendPayloadSchema.safeParse(row.payload);
    if (!parsed.success) {
      await finish({ p_error: "unreadable" });
      continue;
    }
    const payload = parsed.data;
    let providerId: string;
    let sentFrom: string;
    try {
      const [{ data: tenants }, { data: context, error: contextError }, { data: deskConfig }] =
        await Promise.all([
          admin.from("tenants").select("name, slug").eq("id", row.tenant_id),
          admin.rpc("ticket_reply_context", {
            p_tenant_id: row.tenant_id,
            p_ticket_id: row.ticket_id,
          }),
          admin
            .from("configs")
            .select("body")
            .eq("tenant_id", row.tenant_id)
            .eq("module", "helpdesk")
            .eq("key", DESK_SETTINGS_KEY)
            .maybeSingle(),
        ]);
      const tenant = (tenants as { name: string; slug: string }[] | null)?.[0];
      const info = (context as Record<string, string | null>[] | null)?.[0];
      if (contextError || !tenant || !info?.reply_key) {
        // Nothing was asked of the mail service, so nothing went.
        await finish({ p_error: "no_conversation" });
        continue;
      }
      const sent = await sendOutbound(
        outgoingFrom(payload, {
          workspaceName: tenant.name,
          sendFrom: parseDeskSettings(deskConfig?.body).send_from,
          slug: tenant.slug,
          domain,
          replyKey: info.reply_key,
          subject: info.subject ?? "",
          inReplyTo: info.last_message_id,
        }),
      );
      providerId = sent.id;
      sentFrom = sent.from;
    } catch (err) {
      if (err instanceof ReplyRefused) {
        await finish({ p_error: refusalCode(err) });
        console.error(`help desk email ${row.id} refused (${refusalCode(err)})`);
      } else {
        // No clear answer: left claimed, to be marked "unsure". Never resent here.
        console.error(`help desk email ${row.id}: no clear answer from the mail service`);
      }
      continue;
    }
    const { data: messageId, error: finishError } = await finish({
      p_provider_message_id: providerId,
      p_from_email: sentFrom,
      p_body: bodyOf(payload),
      p_attachments: payload.files.map((file) => ({
        name: file.name.slice(0, 120),
        size: file.size,
      })),
    });
    if (finishError) console.error(`help desk email ${row.id} went but wasn't filed`);
    if (messageId && payload.files.length > 0) {
      try {
        await keepMessageFiles(
          admin,
          { tenantId: row.tenant_id, ticketId: row.ticket_id, messageId: String(messageId) },
          payload.files.map((file) => ({
            name: file.name,
            claimed: file.type,
            bytes: fromBase64(file.base64),
            contentId: null,
          })),
        );
      } catch (err) {
        console.error("sent files weren't kept", err instanceof Error ? err.message : err);
      }
    }
  }
  return rows.length;
}

/**
 * Emails reminders ahead of each date, thank-yous after it, and the notice
 * that a shop refund cancelled a booking. The database decides what's due and
 * keeps the record of every try (`lib/bookings/email-sends.ts`).
 */
const sendBookingReminders = () => drainBookingEmails(getAdminClient());

/**
 * The owner's daily email, for workspaces that switched it on: the database
 * hands each person's email for a day out once (`lib/bookings/daily-email.ts`).
 */
const sendDailyBookingEmails = () => drainDailyEmails(getAdminClient());

/**
 * Booking texts through each workspace's own Twilio account, for people who
 * asked for them: handed out once by the database, tried once, written down
 * (`lib/texts/sends.ts`). Fixed words only; no model is asked anything.
 */
const sendBookingTexts = () => drainBookingTexts(getAdminClient());

/** Replies of STOP, queued by Twilio's webhook: those numbers get no more booking texts. */
const takeTextOptOuts = () => drainTextOptOuts(getAdminClient());

const eventbriteTokenDeps = (): TokenDeps => ({
  store: vaultTokenStore(getAdminClient()),
  adapter: getAdapter,
  now: Date.now,
  wait: sleep,
  onNeedsReconnect: notifyNeedsReconnect,
});

/**
 * Orders Eventbrite told us about (its webhook only nudges): each is read
 * afresh from Eventbrite and booked once, under the usual seat rules.
 */
const bookEventbriteOrders = () =>
  drainEventbriteOrders(getAdminClient(), { tokenDeps: eventbriteTokenDeps() });

/**
 * Places left, pushed to each linked date's ticket type on Eventbrite: every
 * few minutes, and at once after a booking changes. Each push is claimed
 * once, tried once and written down; an unclear answer waits for a person.
 */
const pushEventbriteSeats = () =>
  drainEventbritePushes(getAdminClient(), { tokenDeps: eventbriteTokenDeps() });

/**
 * New dates of workshops sold on Eventbrite get their own event, copied from
 * the workshop's latest linked one and published (the owner's choice); a
 * date moved here moves its event. The copy is asked once and written down.
 */
const makeEventbriteEvents = () =>
  drainEventbriteNewEvents(getAdminClient(), { tokenDeps: eventbriteTokenDeps() });
const moveEventbriteEvents = () =>
  drainEventbriteMoves(getAdminClient(), { tokenDeps: eventbriteTokenDeps() });

/**
 * Each workspace's own Google Calendar, kept in step with its dates about
 * every fifteen minutes (sooner on "Sync now"). Only events we made are
 * touched; a problem is written down for Settings → Bookings → Google Calendar.
 */
const syncBookingCalendars = () =>
  drainCalendarSyncs(getAdminClient(), {
    tokenDeps: eventbriteTokenDeps(),
    site: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  });

/**
 * Open supplier bills on the bills calendar a workspace named (Settings →
 * Stock → Bills on your calendar), about once an hour. Only events we made
 * are touched.
 */
const syncBillsCalendars = () =>
  drainBillsCalendars(getAdminClient(), {
    tokenDeps: eventbriteTokenDeps(),
    site: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  });

/**
 * "Design with Stitch" asks: each claimed once and drawn by the workspace's
 * own Stitch account while the worker carries on (Stitch takes minutes).
 */
const startStitchDesigns = () =>
  drainStitchDesigns(getAdminClient(), { tokenDeps: eventbriteTokenDeps() });

/**
 * "Make a reel": one at a time, made by the render service while the worker
 * carries on (a reel takes a couple of minutes). Nothing happens until this
 * deployment has a render service (RENDER_URL and RENDER_TOKEN).
 */
const startReelRenders = () => drainReelRenders(getAdminClient());

/**
 * The reviewer's look at each video made from an app (docs/social-autopilot.md):
 * writes down what it found, and nothing else. Before the next video is made,
 * since both need the render service.
 */
const startVideoReviews = () => drainVideoReviews(getAdminClient());

/**
 * The autopilot's next step (docs/social-autopilot.md, step 4), for brands an
 * owner switched on: chooses, writes and waits for the checks, then leaves the
 * draft in Review. It never schedules or posts.
 */
const startAutopilot = () => drainAutopilot(getAdminClient());

/**
 * Adds deliveries that were checked in to the shop's own count, for
 * workspaces that asked for that. Each receipt is tried once; a failure is
 * recorded on it and told to the team rather than retried blindly, because a
 * repeat could add the same boxes twice. When the shop certainly added
 * nothing (it said no, or was never asked), an owner or admin may press "Try
 * the shop again", which queues one new try; when we can't tell, they can't.
 */
async function drainStockReceipts(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_stock_receipt_tries", { p_limit: 20 });
  if (error) throw new Error(`Could not claim stock receipts: ${error.message}`);
  const receipts = (data ?? []) as {
    id: string;
    tenant_id: string;
    quantity: number;
    provider: string;
    inventory_item_id: string | null;
    po_number: number;
    attempt: number;
    shop_key: string;
  }[];
  if (receipts.length === 0) return 0;
  const writer = createShopifyStockWriter();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  for (const receipt of receipts) {
    let failure: string | null = null;
    let unsure = false;
    try {
      if (receipt.provider !== "shopify" || !receipt.inventory_item_id) {
        throw new Error("This item isn't one the shop keeps a count of");
      }
      if (!(await moduleOpen(receipt.tenant_id, "stock", admin))) {
        throw new Error("Stock isn't part of this workspace's plan right now");
      }
      const stored = await getProviderToken(receipt.tenant_id, "shopify", tokenDeps);
      await writer.add(stored.externalAccountId, stored.token, {
        inventoryItemId: receipt.inventory_item_id,
        delta: receipt.quantity,
        reference: `app://stock/receipt/${receipt.id}`,
        key: receipt.shop_key,
      });
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      unsure = err instanceof StockWriteUnsureError;
      console.error(`stock receipt ${receipt.id} (try ${receipt.attempt}): ${failure}`);
    }
    const { error: finishError } = await admin.rpc("finish_stock_receipt_try", {
      p_id: receipt.id,
      p_error: failure,
      p_can_retry: failure !== null && !unsure,
    });
    if (finishError) console.error(`could not mark receipt ${receipt.id}: ${finishError.message}`);
    if (failure) {
      await postAlert(
        admin,
        receipt.tenant_id,
        "stock",
        `A delivery on order ${receipt.po_number} (${receipt.quantity} units) couldn't be added to your shop's count: ${failure}. ${
          unsure
            ? "Check the count in your shop and add it there by hand if it's missing."
            : "Once that's sorted, an owner or admin can press “Try the shop again” on the order, or add it in your shop by hand."
        }`,
      );
    }
  }
  return receipts.length;
}

/**
 * Asks UPS where incoming parcels are, for workspaces that have connected
 * their own UPS account. The database decides which are due (every four
 * hours until delivered, for 45 days, or when a manager presses "Check now")
 * and hands out a few at a time; each is asked about once and what UPS said
 * is written down with the time. A failure is noted on the parcel and waits
 * its turn like any other: nothing here retries by itself.
 */
async function drainShipmentChecks(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_po_shipment_checks", { p_limit: 10 });
  if (error) throw new Error(`Could not claim parcel checks: ${error.message}`);
  const parcels = (data ?? []) as { id: string; tenant_id: string; tracking: string }[];
  // One number on two orders is asked about once in a pass.
  const asked = new Map<string, Promise<UpsTracking>>();
  for (const parcel of parcels) {
    let result: Record<string, string | null>;
    try {
      if (!(await moduleOpen(parcel.tenant_id, "stock", admin))) {
        throw new SourceError("Stock isn't part of this workspace's plan right now", null, false);
      }
      const key = `${parcel.tenant_id}:${parcel.tracking}`;
      let pending = asked.get(key);
      if (!pending) {
        pending = trackWithUps(parcel.tenant_id, parcel.tracking);
        asked.set(key, pending);
      }
      result = carrierResult(await pending);
    } catch (err) {
      // Only words written for people go on the parcel; anything else stays in the log.
      const said =
        err instanceof SourceError
          ? err.message
          : err instanceof ReconnectRequiredError
            ? "Your UPS connection needs reconnecting, under Connections."
            : "We couldn't reach UPS. We'll try again later.";
      console.error(
        `parcel check ${parcel.id} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      result = { error: said };
    }
    const { error: finishError } = await admin.rpc("finish_po_shipment_check", {
      p_id: parcel.id,
      p_result: result,
    });
    if (finishError) console.error(`could not note parcel ${parcel.id}: ${finishError.message}`);
  }
  return parcels.length;
}

/**
 * Marks recorded parcels as sent in the shop, for workspaces that asked for
 * that. Tried once each, like stock receipts: a repeat could tell a customer
 * twice that their order has shipped.
 */
async function drainShipments(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_shipments_to_send", { p_limit: 20 });
  if (error) throw new Error(`Could not claim shipments: ${error.message}`);
  const shipments = (data ?? []) as {
    id: string;
    tenant_id: string;
    number: number;
    provider: string | null;
    order_external_id: string | null;
    carrier: string;
    tracking_number: string;
    tracking_url: string | null;
    tracking_numbers?: string[] | null;
    tracking_urls?: (string | null)[] | null;
    items: { line_id: string; qty: number }[];
    notify_customer: boolean;
  }[];
  if (shipments.length === 0) return 0;
  const sender = createShopifySender();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  for (const shipment of shipments) {
    let failure: string | null = null;
    let fulfilmentId: string | null = null;
    try {
      if (shipment.provider !== "shopify" || !shipment.order_external_id) {
        throw new Error("This parcel isn't for an order in the shop");
      }
      if (!(await moduleOpen(shipment.tenant_id, "shipping", admin))) {
        throw new Error("Shipping isn't part of this workspace's plan right now");
      }
      const stored = await getProviderToken(shipment.tenant_id, "shopify", tokenDeps);
      ({ fulfilmentId } = await sender.send(stored.externalAccountId, stored.token, {
        orderExternalId: shipment.order_external_id,
        carrier: shipment.carrier,
        trackingNumber: shipment.tracking_number,
        trackingUrl: shipment.tracking_url,
        // A parcel in several boxes: every tracking number, on the one fulfilment.
        trackingNumbers: shipment.tracking_numbers ?? undefined,
        trackingUrls: shipment.tracking_urls ?? undefined,
        items: shipment.items,
        notifyCustomer: shipment.notify_customer,
      }));
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      console.error(`shipment ${shipment.id}: ${failure}`);
    }
    // The shop's id for what it made is kept, so the parcel can be undone there later.
    const { error: finishError } = await admin.rpc("finish_shipment_send_with", {
      p_id: shipment.id,
      p_error: failure,
      p_fulfilment_id: fulfilmentId,
    });
    if (finishError)
      console.error(`could not mark shipment ${shipment.id}: ${finishError.message}`);
    if (failure) {
      await postAlert(
        admin,
        shipment.tenant_id,
        "shipping",
        `Parcel ${shipment.number} couldn't be marked as sent in your shop: ${failure}. Mark it there by hand so your customer gets their tracking.`,
      );
    }
  }
  return shipments.length;
}

/** What a shop step came to, in the words the database keeps. */
function shopStepFailure(err: unknown): { outcome: "not_allowed" | "failed"; error: string } {
  const error = err instanceof Error ? err.message : String(err);
  return { outcome: err instanceof ShopPermissionError ? "not_allowed" : "failed", error };
}

/**
 * Undoes voided parcels in the shop, so their orders show as unfulfilled
 * again. Tried once each, like everything else we tell a shop: what happened
 * is written on the parcel, and a failure is told to the team to fix there.
 * Runs before parcels are sent, so an order that was voided and sent again
 * is free in the shop by the time the new parcel reaches it.
 */
async function drainShipmentUndos(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_shipment_undos", { p_limit: 20 });
  if (error) throw new Error(`Could not claim parcels to undo: ${error.message}`);
  const undos = (data ?? []) as {
    id: string;
    tenant_id: string;
    number: number;
    order_name: string | null;
    provider: string | null;
    order_external_id: string | null;
    fulfilment_id: string | null;
    tracking_numbers: string[] | null;
    can_write: boolean;
  }[];
  if (undos.length === 0) return 0;
  const sender = createShopifySender();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  for (const undo of undos) {
    let outcome: "done" | "not_found" | "not_allowed" | "failed" = "failed";
    let failure: string | null = null;
    try {
      if (undo.provider !== "shopify" || !undo.order_external_id) {
        throw new Error("This parcel isn't for an order in the shop");
      }
      // A shop connected to watch only is never written to.
      if (!undo.can_write) throw new ShopPermissionError(SHOP_NO_PERMISSION);
      if (!(await moduleOpen(undo.tenant_id, "shipping", admin))) {
        throw new Error("Shipping isn't part of this workspace's plan right now");
      }
      const stored = await getProviderToken(undo.tenant_id, "shopify", tokenDeps);
      const result = await sender.cancel(stored.externalAccountId, stored.token, {
        orderExternalId: undo.order_external_id,
        fulfilmentId: undo.fulfilment_id,
        trackingNumbers: undo.tracking_numbers ?? [],
      });
      outcome = result === "cancelled" ? "done" : "not_found";
    } catch (err) {
      ({ outcome, error: failure } = shopStepFailure(err));
      console.error(`undo of shipment ${undo.id}: ${failure}`);
    }
    const { error: finishError } = await admin.rpc("finish_shipment_undo", {
      p_id: undo.id,
      p_outcome: outcome,
      p_error: failure,
    });
    if (finishError) console.error(`could not mark undo ${undo.id}: ${finishError.message}`);
    if (outcome !== "done") {
      const why =
        outcome === "not_found"
          ? "your shop has no fulfilment with its tracking number"
          : outcome === "not_allowed"
            ? "your shop is connected without permission to change orders"
            : failure;
      await postAlert(
        admin,
        undo.tenant_id,
        "shipping",
        `Parcel ${undo.number}${undo.order_name ? ` (${undo.order_name})` : ""} was undone here, but we couldn't undo it in your shop: ${why}. Cancel the fulfilment there so the order shows as unfulfilled again.`,
      );
    }
  }
  return undos.length;
}

/**
 * Passes pickup steps on to the shop: "ready for pickup" (the shop emails the
 * customer to come and collect) and "picked up" (the order is marked
 * fulfilled there). Tried once each; what happened is kept on the order.
 */
async function drainPickupSteps(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_pickup_steps", { p_limit: 20 });
  if (error) throw new Error(`Could not claim pickup steps: ${error.message}`);
  const steps = (data ?? []) as {
    id: string;
    tenant_id: string;
    name: string | null;
    provider: string | null;
    order_external_id: string | null;
    step: "ready" | "picked_up";
    can_write: boolean;
  }[];
  if (steps.length === 0) return 0;
  const sender = createShopifySender();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  for (const step of steps) {
    let outcome: "sent" | "not_allowed" | "failed" = "sent";
    let failure: string | null = null;
    try {
      if (step.provider !== "shopify" || !step.order_external_id) {
        throw new Error("This order isn't one from the shop");
      }
      if (!step.can_write) throw new ShopPermissionError(SHOP_NO_PERMISSION);
      if (!(await moduleOpen(step.tenant_id, "shipping", admin))) {
        throw new Error("Shipping isn't part of this workspace's plan right now");
      }
      const stored = await getProviderToken(step.tenant_id, "shopify", tokenDeps);
      if (step.step === "ready") {
        await sender.readyForPickup(stored.externalAccountId, stored.token, step.order_external_id);
      } else {
        await sender.pickedUp(stored.externalAccountId, stored.token, step.order_external_id);
      }
    } catch (err) {
      ({ outcome, error: failure } = shopStepFailure(err));
      console.error(`pickup step for order ${step.id}: ${failure}`);
    }
    const { error: finishError } = await admin.rpc("finish_pickup_step", {
      p_id: step.id,
      p_step: step.step,
      p_outcome: outcome,
      p_error: failure,
    });
    if (finishError) console.error(`could not mark pickup step ${step.id}: ${finishError.message}`);
    if (outcome !== "sent") {
      const name = step.name ?? "A pickup order";
      await postAlert(
        admin,
        step.tenant_id,
        "shipping",
        step.step === "ready"
          ? `${name} is marked ready for pickup here, but your shop couldn't be told: ${failure}. Mark it ready in your shop so your customer hears about it.`
          : `${name} is marked picked up here, but your shop couldn't be told: ${failure}. Mark it fulfilled in your shop.`,
      );
    }
  }
  return steps.length;
}

/**
 * Adds Bookings' "needs a person" tags to shop orders (oversold, no date, a
 * date we couldn't book), as the business's earlier booking app did. Tried
 * once each; what happened is kept on the row, and a tag that didn't go is
 * told to the team so they can add it by hand.
 */
async function drainShopOrderTags(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_shop_order_tags", { p_limit: 20 });
  if (error) throw new Error(`Could not claim order tags: ${error.message}`);
  const tags = (data ?? []) as {
    id: string;
    tenant_id: string;
    provider: string;
    shop_order_id: string;
    shop_order_name: string;
    tag: string;
    can_write: boolean;
  }[];
  if (tags.length === 0) return 0;
  const sender = createShopifySender();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  for (const each of tags) {
    let outcome: "done" | "not_allowed" | "failed" = "done";
    let failure: string | null = null;
    try {
      if (each.provider !== "shopify") throw new Error("This order isn't one from the shop");
      // A shop connected without permission to change orders is never written to.
      if (!each.can_write) throw new ShopPermissionError(SHOP_NO_PERMISSION);
      if (!(await moduleOpen(each.tenant_id, "bookings", admin))) {
        throw new Error("Bookings isn't part of this workspace's plan right now");
      }
      const stored = await getProviderToken(each.tenant_id, "shopify", tokenDeps);
      await sender.addTags(stored.externalAccountId, stored.token, each.shop_order_id, [each.tag]);
    } catch (err) {
      const failed = shopStepFailure(err);
      outcome = failed.outcome;
      failure = failed.error;
      console.error(`tag for shop order ${each.id}: ${failure}`);
    }
    const { error: finishError } = await admin.rpc("finish_shop_order_tag", {
      p_id: each.id,
      p_outcome: outcome,
      p_error: failure,
    });
    if (finishError) console.error(`could not mark order tag ${each.id}: ${finishError.message}`);
    if (outcome !== "done") {
      await postAlert(
        admin,
        each.tenant_id,
        "bookings",
        `We couldn't add the tag “${each.tag}” to order ${each.shop_order_name || "in your shop"}: ${
          outcome === "not_allowed"
            ? "your shop is connected without permission to change orders"
            : failure
        }. Add it in your shop if you'd like it there.`,
      );
    }
  }
  return tags.length;
}

/**
 * Sends help articles to the shop's blog after an owner or admin pressed
 * "Send to your blog": each tried once, what happened kept on its row.
 */
async function drainBlogPosts(): Promise<number> {
  const admin = getAdminClient();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  return drainHelpBlogPosts(admin, {
    writer: createShopifyBlogWriter(),
    shopToken: async (tenantId) => {
      const stored = await getProviderToken(tenantId, "shopify", tokenDeps);
      return { shop: stored.externalAccountId, token: stored.token };
    },
    open: (tenantId) => moduleOpen(tenantId, "helpdesk", admin),
    pictureBase: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    alert: (tenantId, text) => postAlert(admin, tenantId, "helpdesk", text),
  });
}

/**
 * Website chat: each chat a shopper wrote in is answered (Claude, where the
 * workspace allows it and has allowance left) or handed to a person.
 */
const answerChats = () =>
  drainChatSteps({
    admin: getAdminClient(),
    answer: process.env.ANTHROPIC_API_KEY ? (input) => answerChat(input) : null,
  });

/** Chats left waiting, or quiet, move to email or end. */
const tidyChats = () => sweepChats({ admin: getAdminClient() });

/** "Read your blog": every post of every blog on the shop, read only, for the comparison. */
async function drainBlogReads(): Promise<number> {
  const admin = getAdminClient();
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  return drainHelpBlogReads(admin, {
    reader: createShopifyBlogWriter(),
    shopToken: async (tenantId) => {
      const stored = await getProviderToken(tenantId, "shopify", tokenDeps);
      return { shop: stored.externalAccountId, token: stored.token };
    },
    open: (tenantId) => moduleOpen(tenantId, "helpdesk", admin),
  });
}

/**
 * Looks at Michaels for workspaces that connected their seller account and
 * switched the connector on: about once an hour each, or when a manager
 * presses "Look now". The database decides who is due and hands each look to
 * one worker; a look that never finishes is marked failed, not run again.
 * A look reads Michaels and writes down what it would send; for a workspace
 * that switched sending on, and only once the database agrees, it sends the
 * stock and prices. It sends nothing to the shop.
 */
async function drainMichaelsLooks(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_michaels_runs", { p_limit: 3 });
  if (error) throw new Error(`Could not claim Michaels looks: ${error.message}`);
  const looks = (data ?? []) as ClaimedLook[];
  if (looks.length === 0) return 0;
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  for (const look of looks) {
    const outcome = await runClaimedLook(look, { admin, tokenDeps });
    console.log(`michaels look ${look.id} (${look.source}): ${outcome}`);
  }
  return looks.length;
}

/**
 * Reads supplier emails for workspaces that switched it on and gave Gmail
 * the permission to read: once a day each at the hour they chose, or when a
 * manager presses "Read now". The database decides who is due and hands each
 * look to one worker; a look that never finishes is marked failed, not run
 * again. Only mail matching the workspace's own sources is looked at.
 */
async function drainEmailReads(): Promise<number> {
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_stock_email_reads", { p_limit: 2 });
  if (error) throw new Error(`Could not claim email reads: ${error.message}`);
  const reads = (data ?? []) as ClaimedRead[];
  if (reads.length === 0) return 0;
  const tokenDeps: TokenDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
  };
  for (const read of reads) {
    const outcome = await runClaimedRead(read, {
      admin,
      tokenDeps,
      read: (message, hint) => readMail(message, hint),
      now: () => new Date(),
    });
    console.log(`email read ${read.id} (${read.source}): ${outcome}`);
    // Tracking numbers in suppliers' shipping mail: no model, so it runs
    // whatever the AI allowance says. Never throws.
    const tracking = await lookForTracking(read.tenant_id, {
      admin,
      tokenDeps,
      now: () => new Date(),
    });
    console.log(`tracking look ${read.id}: ${tracking}`);
  }
  return reads.length;
}

/**
 * Brings a workspace's help desk manual up to date: by itself for workspaces
 * that switched it on (daily or weekly), or when a manager presses "Update
 * now" or adds one conversation. The database decides who is due and hands
 * each update to one worker; one that never finishes is marked failed, not
 * run again. What Claude returns is only data: the code decides what is
 * written, new topics are drafts, and nothing goes to a customer.
 */
async function drainManualRuns(): Promise<number> {
  // Without a key there is nobody to ask; a claimed run would only fail.
  if (!process.env.ANTHROPIC_API_KEY) return 0;
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_manual_runs", { p_limit: 2 });
  if (error) throw new Error(`Could not claim manual updates: ${error.message}`);
  const runs = (data ?? []) as ClaimedRun[];
  for (const run of runs) {
    const outcome = await runClaimedManual(run, {
      admin,
      read: (input) => readConversation(input),
      now: () => new Date(),
    });
    console.log(`manual update ${run.id} (${run.source}): ${outcome}`);
  }
  return runs.length;
}

/**
 * Drafts a brand's coming month for review: by itself on the lead time of a
 * review day that was switched on, or when an owner or admin presses "Run it
 * now". The database decides who is due and hands each run to one worker,
 * once per workspace, brand and month; one that never finishes is marked
 * failed, not run again. Every draft waits for a person: nothing here
 * schedules or posts.
 */
async function drainSocialMonthRuns(): Promise<number> {
  // Without a key there is nobody to ask; a claimed run would only fail.
  if (!process.env.ANTHROPIC_API_KEY) return 0;
  const admin = getAdminClient();
  const { data, error } = await admin.rpc("claim_social_month_runs", { p_limit: 2 });
  if (error) throw new Error(`Could not claim monthly runs: ${error.message}`);
  const runs = (data ?? []) as ClaimedMonthRun[];
  for (const run of runs) {
    const outcome = await runClaimedMonth(run, {
      admin,
      write: (input) => writeMonthPost(input),
      writeSlides: (input) => writeSlides(input),
      now: () => new Date(),
    });
    console.log(`social month run ${run.id} (${run.source}): ${outcome}`);
  }
  return runs.length;
}

/** One TikTok or LinkedIn login's access token, for the worker's senders. Never logged. */
function loginAccess(provider: "tiktok" | "linkedin") {
  const admin = getAdminClient();
  const deps: LoginDeps = {
    store: vaultTokenStore(admin),
    adapter: getAdapter,
    now: Date.now,
    wait: sleep,
    onNeedsReconnect: notifyNeedsReconnect,
    async markLogin({ tenantId, loginId, needs }) {
      const { error } = await admin.rpc("mark_social_login", {
        p_tenant_id: tenantId,
        p_provider: provider,
        p_login_id: loginId,
        p_needs: needs,
      });
      if (error) console.error(`could not mark a ${provider} login: ${error.message}`);
    },
  };
  return async (tenantId: string, loginId: string) =>
    (await getLoginToken(tenantId, provider, loginId, deps)).token.access_token;
}

/** Sends scheduled social posts whose time has come. */
async function drainSocialPosts(): Promise<number> {
  const admin = getAdminClient();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
  return publishDuePosts({
    admin,
    moduleOpen: (tenantId) => moduleOpen(tenantId, "social", admin),
    getToken: (tenantId) =>
      getProviderToken(tenantId, "meta", {
        store: vaultTokenStore(admin),
        adapter: getAdapter,
        now: Date.now,
        wait: sleep,
        onNeedsReconnect: notifyNeedsReconnect,
      }),
    publish: publishPost,
    // TikTok and LinkedIn, only where this deployment has their apps. Each
    // account posts with its own login's token, renewed under the lock.
    senders: {
      ...(tiktokConfigured()
        ? {
            tiktok: createTikTokSender({
              accessToken: loginAccess("tiktok"),
              audited: tiktokAudited,
            }),
          }
        : {}),
      ...(linkedinConfigured()
        ? { linkedin: createLinkedInSender({ accessToken: loginAccess("linkedin") }) }
        : {}),
    },
    async notifyFailed(tenantId, caption, reason) {
      const { data: tenants } = await admin.from("tenants").select("slug").eq("id", tenantId);
      const slug = (tenants as { slug: string }[] | null)?.[0]?.slug;
      await postAlert(
        admin,
        tenantId,
        "social",
        `A scheduled post didn't go out: "${caption.slice(0, 100)}". ${reason}`,
      );
      await emailOwners(
        tenantId,
        "A scheduled post didn't go out",
        [
          "One of your scheduled posts couldn't be published:",
          "",
          `"${caption.slice(0, 140)}"`,
          "",
          `What we were told: ${reason}`,
          "",
          `You can fix it and schedule it again here: ${site}/w/${slug}/social`,
        ].join("\n"),
      );
    },
  });
}

/** Reads how published Facebook and Instagram posts are doing. */
async function readPostStats(): Promise<number> {
  const admin = getAdminClient();
  return readDuePostStats({
    admin,
    moduleOpen: (tenantId) => moduleOpen(tenantId, "social", admin),
    getToken: (tenantId) =>
      getProviderToken(tenantId, "meta", {
        store: vaultTokenStore(admin),
        adapter: getAdapter,
        now: Date.now,
        wait: sleep,
        onNeedsReconnect: notifyNeedsReconnect,
      }),
    loadAccess: (tenantId) =>
      withTenant(tenantId, async (scope) => {
        const [{ data: connection }, { data: accounts }] = await Promise.all([
          scope.select("connections", "scopes").eq("provider", "meta").maybeSingle(),
          scope.select("social_accounts", "id, page_id").in("network", ["facebook", "instagram"]),
        ]);
        const scopes = (connection as { scopes?: unknown } | null)?.scopes;
        return {
          scopes: Array.isArray(scopes) ? scopes.map(String) : [],
          pages: new Map(
            ((accounts ?? []) as unknown as { id: string; page_id: string | null }[]).flatMap(
              (a) => (a.page_id ? [[a.id, a.page_id] as [string, string]] : []),
            ),
          ),
        };
      }),
  });
}

/** Reads how public TikTok videos are doing, for the logins that allowed it. */
async function readTikTokStats(): Promise<number> {
  if (!tiktokConfigured()) return 0;
  const admin = getAdminClient();
  return readDueTikTokStats({
    admin,
    moduleOpen: (tenantId) => moduleOpen(tenantId, "social", admin),
    accessToken: loginAccess("tiktok"),
  });
}

async function queueScheduledSyncs() {
  const admin = getAdminClient();
  for (const key of PROVIDER_ORDER) {
    const hours = getAdapter(key).pollEveryHours;
    if (!hours) continue;
    const { data, error } = await admin.rpc("enqueue_scheduled_syncs", {
      p_provider: key,
      p_every: `${hours} hours`,
    });
    if (error) throw new Error(`Could not schedule ${key} syncs: ${error.message}`);
    if (data) console.log(`queued ${data} scheduled ${key} sync(s)`);
  }
}

/**
 * Money's one-off backfill: each shop connected before order tags and class
 * dates were kept is read once more in full, so its history fills in by
 * itself. The database decides who is due and never queues over a sync
 * already waiting; only a full read by this code marks a shop done.
 */
async function queueCommerceDetailReads() {
  const { data, error } = await getAdminClient().rpc("queue_commerce_detail_reads", {
    p_limit: 20,
  });
  if (error) throw new Error(`Could not queue order detail reads: ${error.message}`);
  if (data) console.log(`queued ${data} full shop read(s) for order tags and class dates`);
}

async function purgeExpiredTenants() {
  if (process.env.ENABLE_TENANT_PURGE !== "true") return;
  const { data, error } = await getAdminClient().rpc("purge_expired_tenants");
  if (error) throw new Error(`Purge failed: ${error.message}`);
  if (data) console.log(`purged ${data} expired workspace(s)`);
}

/**
 * Postmark's word on list emails (bounces, complaints, unsubscribes, opens):
 * applied before campaigns are sent, so someone who just left isn't sent to.
 */
async function applyListEvents(): Promise<number> {
  const { data, error } = await getAdminClient().rpc("apply_postmark_list_events", {
    p_limit: 200,
  });
  if (error) throw new Error(`Could not apply list events: ${error.message}`);
  return typeof data === "number" ? data : 0;
}

/** Runs a task so that one failing job never stops the others. */
async function attempt<T>(task: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await task();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return fallback;
  }
}

async function main() {
  console.log("worker started");
  // Keep Stripe's products and prices in step with plans.ts.
  if (billingConfigured()) {
    await attempt(
      () => ensureStripeCatalog(getStripe(), (m) => console.log(`stripe setup: ${m}`)),
      undefined,
    );
  }
  let lastSchedule = 0;
  let lastPurge = 0;
  let lastTexts = 0;
  let lastChatSweep = 0;
  let lastPostStats = 0;
  while (!stopping) {
    const handled =
      (await attempt(drainStripeEvents, 0)) +
      (await attempt(drainSyncJobs, 0)) +
      (await attempt(drainInboundEmails, 0)) +
      (await attempt(drainMetaMessages, 0)) +
      (await attempt(answerChats, 0)) +
      (await attempt(drainOutbound, 0)) +
      (await attempt(() => removeQueuedFiles(getAdminClient()), 0)) +
      (await attempt(() => removeQueuedHelpPictures(getAdminClient()), 0)) +
      (await attempt(() => removeQueuedDesigns(getAdminClient()), 0)) +
      (await attempt(() => removeQueuedAssets(getAdminClient()), 0)) +
      (await attempt(drainSocialPosts, 0)) +
      (await attempt(applyListEvents, 0)) +
      (await attempt(() => drainEmailCampaigns(getAdminClient()), 0)) +
      (await attempt(drainStockReceipts, 0)) +
      (await attempt(drainShipmentUndos, 0)) +
      (await attempt(drainShipments, 0)) +
      (await attempt(drainPickupSteps, 0)) +
      (await attempt(drainShopOrderTags, 0)) +
      (await attempt(drainBlogReads, 0)) +
      (await attempt(drainBlogPosts, 0)) +
      (await attempt(drainShipmentChecks, 0)) +
      (await attempt(drainMichaelsLooks, 0)) +
      (await attempt(drainEmailReads, 0)) +
      (await attempt(drainManualRuns, 0)) +
      (await attempt(drainSocialMonthRuns, 0)) +
      (await attempt(takeTextOptOuts, 0)) +
      // Orders first, so the places pushed next already count them.
      (await attempt(bookEventbriteOrders, 0)) +
      (await attempt(makeEventbriteEvents, 0)) +
      (await attempt(moveEventbriteEvents, 0)) +
      (await attempt(pushEventbriteSeats, 0)) +
      (await attempt(syncBookingCalendars, 0)) +
      (await attempt(syncBillsCalendars, 0)) +
      (await attempt(startStitchDesigns, 0)) +
      (await attempt(startVideoReviews, 0)) +
      (await attempt(startAutopilot, 0)) +
      (await attempt(startReelRenders, 0));

    if (Date.now() - lastPostStats > POST_STATS_EVERY_MS) {
      lastPostStats = Date.now();
      await attempt(readPostStats, 0);
      await attempt(readTikTokStats, 0);
      await attempt(() => sendLearningNotes(getAdminClient()), 0);
    }

    if (Date.now() - lastChatSweep > CHAT_SWEEP_EVERY_MS) {
      lastChatSweep = Date.now();
      await attempt(tidyChats, 0);
    }

    // Opt-outs above go first, so a STOP is always taken off before a text is sent.
    if (Date.now() - lastTexts > TEXTS_EVERY_MS) {
      lastTexts = Date.now();
      await attempt(sendBookingTexts, 0);
    }

    if (Date.now() - lastSchedule > SCHEDULE_EVERY_MS) {
      lastSchedule = Date.now();
      await attempt(queueScheduledSyncs, undefined);
      await attempt(queueCommerceDetailReads, undefined);
      await attempt(sendBookingReminders, 0);
      await attempt(sendDailyBookingEmails, 0);
    }
    if (Date.now() - lastPurge > PURGE_EVERY_MS) {
      lastPurge = Date.now();
      await attempt(purgeExpiredTenants, undefined);
      await attempt(() => purgeSocialTrash(getAdminClient()), 0);
    }
    if (handled === 0) await sleep(POLL_MS);
  }
  console.log("worker stopped");
}

void main();
