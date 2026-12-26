import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient, withTenant } from "../supabase/admin";
import {
  PostmarkAccountError,
  accountConfigured,
  createDomain,
  findDomain,
  setReturnPath,
  verifyDomain,
  type Fetcher,
  type PostmarkDomain,
} from "./postmark";

/**
 * A workspace's sending domain at Postmark (docs/email-list.md), for the
 * Settings screen's server actions. The CALLER has already checked the
 * person is an owner or admin of `tenantId`.
 *
 * Campaigns go from the workspace's own domain, verified at Postmark with a
 * DKIM TXT record and a Return-Path CNAME. The Return-Path is on a subdomain
 * (pm-bounces.<domain>), so the domain's own MX (say Cloudflare Email
 * Routing to Gmail) is never touched.
 *
 * Domains live on one Postmark account shared by every workspace, so a domain
 * already there is only taken by the workspace that set it up: never one
 * another workspace has, nor one already verified there for something else
 * (our own mail, say). Otherwise anyone could send as someone else's domain.
 */

export type DomainDeps = { admin?: SupabaseClient; fetcher?: Fetcher };

const NOT_ON = "Domain set-up isn't switched on yet. Ask the person who runs your workspace.";
const UNREACHABLE = "We couldn't reach Postmark. Try again in a moment.";
const NOT_SAVED = "We couldn't save that. Try again in a moment.";
const TAKEN =
  "That domain is already set up for sending by someone else. If it's yours, write to us and we'll sort it out.";
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Plain words for what went wrong, never Postmark's own text or a token. */
function wordsFor(error: unknown): string {
  if (error instanceof PostmarkAccountError) {
    console.error(`Postmark domains: ${error.message}`);
    if (error.status === 422) {
      return "Postmark wouldn't take that domain. Check the part of your address after the @ and try again.";
    }
    if (error.status === 401 || error.status === 403) {
      return "Domain set-up isn't working on our side right now. Try again later, or write to us.";
    }
    return UNREACHABLE;
  }
  console.error("Sending domain:", error instanceof Error ? error.message : error);
  return UNREACHABLE;
}

async function note(
  admin: SupabaseClient,
  tenantId: string,
  d: PostmarkDomain,
): Promise<boolean | "taken"> {
  const { error } = await admin.rpc("note_email_domain", {
    p_tenant_id: tenantId,
    p_domain: d.name,
    p_postmark_domain_id: d.id,
    p_dkim_host: d.dkimHost,
    p_dkim_value: d.dkimValue,
    p_return_path_host: d.returnPathHost,
    p_return_path_value: d.returnPathValue,
    p_dkim_verified: d.dkimVerified,
    p_return_path_verified: d.returnPathVerified,
  });
  if (error?.message.includes("domain_taken")) return "taken";
  if (error) console.error(`Could not note sending domain: ${error.message}`);
  return !error;
}

type Mine = { domain: string; postmark_domain_id: number | null };

async function readMine(admin: SupabaseClient, tenantId: string): Promise<Mine | null> {
  return withTenant(
    tenantId,
    async (scope) => {
      const { data, error } = await scope
        .select("email_list_settings", "domain, postmark_domain_id")
        .maybeSingle();
      if (error) throw new Error(`Could not read list settings: ${error.message}`);
      return (data as Mine | null) ?? null;
    },
    admin,
  );
}

/** Which workspace set this domain up on our Postmark account, or null. */
async function claimant(
  admin: SupabaseClient,
  domain: string,
  postmarkId: number,
): Promise<string | null> {
  const { data, error } = await admin.rpc("email_domain_claimant", {
    p_domain: domain,
    p_postmark_domain_id: postmarkId,
  });
  if (error) throw new Error(`Could not check the domain: ${error.message}`);
  return typeof data === "string" ? data : null;
}

export async function setUpSendingDomain(
  tenantId: string,
  senderEmail: string,
  deps: { admin?: SupabaseClient; fetcher?: typeof fetch } = {},
): Promise<{ ok: true } | { ok: false; words: string }> {
  if (!accountConfigured()) return { ok: false, words: NOT_ON };
  const at = senderEmail.trim().toLowerCase().lastIndexOf("@");
  const domain =
    at > 0
      ? senderEmail
          .trim()
          .toLowerCase()
          .slice(at + 1)
      : "";
  if (!DOMAIN.test(domain)) {
    return {
      ok: false,
      words: "Add the address your emails come from first, like hello@yourshop.com.",
    };
  }
  const admin = deps.admin ?? getAdminClient();
  const fetcher = deps.fetcher ?? fetch;
  const returnPath = `pm-bounces.${domain}`;

  try {
    let found = await findDomain(domain, fetcher);
    if (found) {
      const who = await claimant(admin, domain, found.id);
      if (who && who !== tenantId) return { ok: false, words: TAKEN };
      // On the account and verified, but no workspace set it up here:
      // something else uses it (our own mail, say). Proving control would
      // need new DNS records Postmark can't issue for an existing domain.
      if (!who && (found.dkimVerified || found.returnPathVerified)) {
        return { ok: false, words: TAKEN };
      }
      if (!found.returnPathHost) found = await setReturnPath(found.id, returnPath, fetcher);
    } else {
      const who = await claimant(admin, domain, -1);
      if (who && who !== tenantId) return { ok: false, words: TAKEN };
      try {
        found = await createDomain(domain, returnPath, fetcher);
      } catch (error) {
        // Made by a second press a moment ago: use that one.
        const again =
          error instanceof PostmarkAccountError && error.status === 422
            ? await findDomain(domain, fetcher)
            : null;
        if (!again) throw error;
        found = again;
      }
    }
    if (found.name !== domain) return { ok: false, words: UNREACHABLE };
    const noted = await note(admin, tenantId, found);
    if (noted === "taken") return { ok: false, words: TAKEN };
    return noted ? { ok: true } : { ok: false, words: NOT_SAVED };
  } catch (error) {
    return { ok: false, words: wordsFor(error) };
  }
}

export async function checkSendingDomain(
  tenantId: string,
  deps: { admin?: SupabaseClient; fetcher?: typeof fetch } = {},
): Promise<{ ok: true; verified: boolean } | { ok: false; words: string }> {
  if (!accountConfigured()) return { ok: false, words: NOT_ON };
  const admin = deps.admin ?? getAdminClient();
  const fetcher = deps.fetcher ?? fetch;
  try {
    const mine = await readMine(admin, tenantId);
    if (!mine?.postmark_domain_id || !mine.domain) {
      return { ok: false, words: "Set up your sending domain first, then check it here." };
    }
    const d = await verifyDomain(mine.postmark_domain_id, fetcher);
    if (d.name !== mine.domain) {
      return {
        ok: false,
        words: "Your sending domain has changed. Set it up again, then check it.",
      };
    }
    const noted = await note(admin, tenantId, d);
    if (noted === "taken") return { ok: false, words: TAKEN };
    if (!noted) return { ok: false, words: NOT_SAVED };
    return { ok: true, verified: d.dkimVerified && d.returnPathVerified };
  } catch (error) {
    return { ok: false, words: wordsFor(error) };
  }
}
