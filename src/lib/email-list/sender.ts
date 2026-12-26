import type { SupabaseClient } from "@supabase/supabase-js";
import { moduleOpen } from "../module-access";
import { withTenant } from "../supabase/admin";
import { audienceSchema, isClassNews } from "./audience";
import { campaignMessage } from "./message";
import {
  BATCH_LIMIT,
  fromLine,
  sendBatch,
  sendingConfigured,
  type BatchOutcome,
  type Fetcher,
  type OutgoingMessage,
} from "./postmark";
import { linkSecret, oneClickUrl, unsubscribePageUrl, unsubscribeToken } from "./tokens";

/**
 * Sends "Your list" campaigns (docs/email-list.md), for the worker.
 *
 * The database decides everything that matters for "at most once", in the
 * same way as Bookings' once-only emails (lib/bookings/email-sends.ts):
 *   due_email_campaigns          what is due or part way through
 *   start_email_campaign         checks sending is set up, writes one queued send per address
 *   claim_email_campaign_sends   hands each send out ONCE (queued -> sending)
 *   finish_email_campaign_sends  writes how each went
 * Here we only build each person's email, hand a batch to Postmark, and write
 * down the answer. Nothing is kept in memory between ticks, so a restart picks
 * up from the database: a send handed out and never finished becomes
 * "unsure" there and is never sent again by itself.
 *
 * A batch Postmark plainly took none of goes back to "queued" (tried again
 * on a later tick, three times at most). A batch we never heard back about is
 * "unsure".
 */

/** Sends claimed (and so sent) in one batch. */
export const CHUNK = 100;
/** Batches per tick, across all campaigns, so one big list can't hold up the worker. */
export const MAX_BATCHES_PER_TICK = 6;
/** Batches per campaign per tick, so one campaign can't hold up another. */
export const MAX_BATCHES_PER_CAMPAIGN = 3;
/** The pause between two batches. */
export const PAUSE_MS = 1_000;
/** Postmark takes 50 MB in one batch request; we stay well under. */
const BATCH_BYTES = 30 * 1024 * 1024;

type Due = { id: string; tenant_id: string; status: string };
type Claimed = { id: string; email: string; name: string; subscriber_id: string | null };
type Campaign = {
  id: string;
  status: string;
  subject: string;
  preview_text: string;
  audience: unknown;
  html: string;
  from_name: string;
  from_email: string;
  reply_to: string;
};
type Settings = { mailing_address: string; track_opens: boolean; track_clicks: boolean };
type Result = {
  id: string;
  outcome: "sent" | "failed" | "unsure" | "queued" | "refused";
  message_id?: string;
  detail: string;
};

export type CampaignSenderDeps = {
  fetcher?: Fetcher;
  /** Whether the workspace's Social tool is open (its plan, its switches). */
  open?: (tenantId: string, admin: SupabaseClient) => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  /** For tests; read from the environment otherwise. */
  site?: string;
  secret?: string | null;
  configured?: () => boolean;
  chunk?: number;
  maxBatches?: number;
  maxBatchesPerCampaign?: number;
  pauseMs?: number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What stops sending altogether, said once per worker run (never a secret's value). */
let refusedSaid = "";
function refuse(why: string): number {
  if (refusedSaid !== why) {
    refusedSaid = why;
    console.error(`list campaigns not sent: ${why}`);
  }
  return 0;
}

/** How many sends fit in one batch request for this campaign's size. */
function chunkFor(html: string, wanted: number): number {
  // Each copy carries the HTML, a plain-text part about as long, and the footer.
  const each = Buffer.byteLength(html) * 2 + 8 * 1024;
  return Math.max(1, Math.min(wanted, BATCH_LIMIT, Math.floor(BATCH_BYTES / each)));
}

function resultFor(id: string, sent: BatchOutcome): Result {
  switch (sent.outcome) {
    case "sent":
      return { id, outcome: "sent", message_id: sent.messageId, detail: "" };
    case "retry":
      return { id, outcome: "queued", detail: sent.detail };
    default:
      return { id, outcome: sent.outcome, detail: sent.detail };
  }
}

async function readCampaign(
  admin: SupabaseClient,
  tenantId: string,
  campaignId: string,
): Promise<{ campaign: Campaign; settings: Settings } | null> {
  return withTenant(
    tenantId,
    async (scope) => {
      const [c, s] = await Promise.all([
        scope
          .select(
            "email_campaigns",
            "id, status, subject, preview_text, audience, html, from_name, from_email, reply_to",
          )
          .eq("id", campaignId)
          .maybeSingle(),
        scope
          .select("email_list_settings", "mailing_address, track_opens, track_clicks")
          .maybeSingle(),
      ]);
      if (c.error) throw new Error(`Could not read campaign ${campaignId}: ${c.error.message}`);
      if (s.error) throw new Error(`Could not read list settings: ${s.error.message}`);
      if (!c.data || !s.data) return null;
      return { campaign: c.data as unknown as Campaign, settings: s.data as unknown as Settings };
    },
    admin,
  );
}

/**
 * Sends what is due, a few batches at a time. Returns how many emails
 * Postmark took this tick.
 */
export async function drainEmailCampaigns(
  admin: SupabaseClient,
  deps: CampaignSenderDeps = {},
): Promise<number> {
  const site = (deps.site ?? process.env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  const secret = deps.secret === undefined ? linkSecret() : deps.secret;
  // Nothing is claimed unless every email could carry a working way off the
  // list, so nothing is used up while something is missing.
  if (!(deps.configured ?? sendingConfigured)()) return refuse("POSTMARK_SERVER_TOKEN isn't set");
  if (!secret) return refuse("EMAIL_LINK_SECRET isn't set (or is shorter than 32 characters)");
  if (!/^https:\/\/[^\s/]+/.test(site)) {
    return refuse("NEXT_PUBLIC_SITE_URL isn't an https address (one-click unsubscribe needs one)");
  }
  refusedSaid = "";

  const fetcher = deps.fetcher ?? fetch;
  const open = deps.open ?? ((tenantId, a) => moduleOpen(tenantId, "social", a));
  const sleep = deps.sleep ?? defaultSleep;
  const maxBatches = deps.maxBatches ?? MAX_BATCHES_PER_TICK;
  const perCampaign = deps.maxBatchesPerCampaign ?? MAX_BATCHES_PER_CAMPAIGN;
  const pauseMs = deps.pauseMs ?? PAUSE_MS;

  // The most the database hands back, so campaigns of workspaces whose tool
  // is closed (skipped below) can't fill the list and hold up everyone else.
  const { data, error } = await admin.rpc("due_email_campaigns", { p_limit: 50 });
  if (error) throw new Error(`Could not read due campaigns: ${error.message}`);

  let batches = 0;
  let sentCount = 0;
  for (const due of (data ?? []) as Due[]) {
    if (batches >= maxBatches) break;
    // A workspace whose Social tool is closed (plan ended, tool switched
    // off) keeps its campaign as it is until the tool is open again; it is
    // set aside for an hour so it never crowds out the others.
    if (!(await open(due.tenant_id, admin))) {
      const { error: holdError } = await admin.rpc("hold_email_campaign", {
        p_campaign_id: due.id,
        p_seconds: 3600,
      });
      if (holdError) console.error(`Could not set campaign ${due.id} aside: ${holdError.message}`);
      continue;
    }

    if (due.status === "scheduled") {
      const { data: status, error: startError } = await admin.rpc("start_email_campaign", {
        p_campaign_id: due.id,
      });
      if (startError) {
        console.error(`Could not start campaign ${due.id}: ${startError.message}`);
        continue;
      }
      if (status !== "sending") continue;
    }

    const read = await readCampaign(admin, due.tenant_id, due.id);
    if (!read || read.campaign.status !== "sending") continue;
    const { campaign, settings } = read;
    const audience = audienceSchema.safeParse(campaign.audience);
    if (!audience.success || !campaign.from_email || !settings.mailing_address.trim()) {
      // The database checked these when it started; never send without them.
      console.error(`campaign ${campaign.id} is missing its sender, audience or postal address`);
      continue;
    }
    const classNews = isClassNews(audience.data);
    const from = fromLine(campaign.from_name, campaign.from_email);
    const chunk = chunkFor(campaign.html, deps.chunk ?? CHUNK);

    for (let n = 0; n < perCampaign && batches < maxBatches; n += 1) {
      if (batches > 0) await sleep(pauseMs);
      const { data: claimed, error: claimError } = await admin.rpc("claim_email_campaign_sends", {
        p_campaign_id: campaign.id,
        p_limit: chunk,
      });
      if (claimError) throw new Error(`Could not claim campaign sends: ${claimError.message}`);
      const people = (claimed ?? []) as Claimed[];
      if (people.length === 0) break;
      batches += 1;

      const results: Result[] = [];
      const ready: { id: string; message: OutgoingMessage }[] = [];
      for (const person of people) {
        try {
          const token = unsubscribeToken(person.id, secret);
          const built = campaignMessage({
            html: campaign.html,
            previewText: campaign.preview_text,
            senderName: campaign.from_name,
            mailingAddress: settings.mailing_address,
            unsubscribeUrl: unsubscribePageUrl(site, token),
            oneClickUrl: oneClickUrl(site, token),
            classNews,
          });
          ready.push({
            id: person.id,
            message: {
              from,
              to: person.email,
              ...(campaign.reply_to ? { replyTo: campaign.reply_to } : {}),
              subject: campaign.subject,
              html: built.html,
              text: built.text,
              headers: built.headers,
              metadata: { campaign: campaign.id, send: person.id },
              trackOpens: settings.track_opens,
              trackClicks: settings.track_clicks,
            },
          });
        } catch (err) {
          console.error(
            `campaign ${campaign.id} send ${person.id}: could not build it:`,
            err instanceof Error ? err.message : err,
          );
          results.push({
            id: person.id,
            outcome: "failed",
            detail: "We couldn't put this email together.",
          });
        }
      }

      const outcomes = await sendBatch(
        ready.map((r) => r.message),
        fetcher,
      );
      ready.forEach((r, i) => results.push(resultFor(r.id, outcomes[i])));

      // If this write fails the sends stay "sending", and the database marks
      // them "unsure" later: we can't know it was recorded, so none is resent.
      const { error: finishError } = await admin.rpc("finish_email_campaign_sends", {
        p_results: results,
      });
      if (finishError) {
        throw new Error(`Could not record campaign sends: ${finishError.message}`);
      }

      const count = (o: Result["outcome"]) => results.filter((r) => r.outcome === o).length;
      const sent = count("sent");
      sentCount += sent;
      console.log(
        `campaign ${campaign.id}: ${sent} sent, ${count("failed")} failed, ` +
          `${count("unsure")} unsure, ${count("queued") + count("refused")} put back`,
      );
      // Postmark took nothing from the whole batch: leave the rest for a
      // later tick rather than hammering it.
      if (
        ready.length > 0 &&
        outcomes.every((o) => o.outcome === "retry" || o.outcome === "refused")
      ) {
        return sentCount;
      }
    }
  }
  return sentCount;
}
