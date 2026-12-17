import type { SupabaseClient } from "@supabase/supabase-js";
import { getProviderToken, type TokenDeps } from "../../connections/tokens";
import { withTenant } from "../../supabase/admin";
import type { SupplierSource } from "./config";
import { canReadGmail } from "./gmail-run";
import { gmailMailbox, type Mailbox } from "./gmail";
import { loadWorkspace } from "./intake";
import { BadSourceError, buildQuery, senderMatches } from "./query";
import {
  findParcels,
  planTracking,
  type PoCandidate,
  type TrackingEmail,
  type TrackingPlan,
} from "./tracking-email";

/**
 * Once a day, with the bills read: each supplier source that looks for
 * tracking (`tracking`, on unless switched off) is searched for mail that
 * says "tracking", the supplier's own messages are read for tracking numbers
 * (no model: `tracking-email.ts`), and what was found is filed through the
 * one writer, `file_stock_tracking`. Nothing about the message is kept but
 * its ids, subject and the supplier's lines about the parcel.
 */

export const TRACKING_LOOKBACK_DAYS = 30;
export const MAX_TRACKING_MESSAGES = 40;

export type TrackingDeps = {
  admin: SupabaseClient;
  tokenDeps: TokenDeps;
  mailboxFor?: (tenantId: string) => Promise<Mailbox>;
  now: () => Date;
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

/** The words put on the parcel's note: whose email, when, and what's in it. */
export function parcelNote(
  supplierName: string,
  p: { sentAt: string; eta: string | null; mode: "sea" | "air" | null; summary: string },
): string {
  const head = `From ${supplierName}'s email of ${short(p.sentAt.slice(0, 10))}${
    p.eta ? `, arriving around ${short(p.eta)}` : ""
  }${p.mode ? ` (by ${p.mode})` : ""}.`;
  return (p.summary ? `${head} ${p.summary}` : head).slice(0, 300);
}

/** The finds to file for one supplier's plan. Pure. */
export function findsFor(plan: TrackingPlan, supplierName: string) {
  const out = new Map<string, Record<string, unknown>>();
  const base = (p: TrackingPlan["add"][number] | TrackingPlan["review"][number]) => ({
    message_id: p.messageId,
    thread_id: p.threadId,
    tracking: p.tracking,
    carrier: p.carrier,
    mode: p.mode,
    eta: p.eta,
    sent_at: p.sentAt,
    subject: p.subject,
    summary: p.summary,
    note: parcelNote(supplierName, p),
  });
  for (const a of plan.add) {
    const found = out.get(a.key) as { adds: unknown[] } | undefined;
    const add = {
      po_id: a.poId,
      lines: a.lines.map((l) => ({ line_id: l.lineId, quantity: l.quantity })),
    };
    if (found) found.adds.push(add);
    else out.set(a.key, { ...base(a), state: "added", reason: "", adds: [add] });
  }
  for (const r of plan.review) {
    if (out.has(r.key)) continue;
    out.set(r.key, {
      ...base(r),
      state: "waiting",
      reason: r.reason,
      suggestions: r.suggestions.map((p) => p.id),
    });
  }
  return [...out.values()];
}

type Context = {
  pos: (PoCandidate & { supplierId: string })[];
  threadOrders: Map<string, string>;
  existingOn: Map<string, Set<string>>;
  handled: Set<string>;
  names: Map<string, string>;
};

async function loadContext(tenantId: string, admin: SupabaseClient): Promise<Context> {
  return withTenant(
    tenantId,
    async (scope) => {
      const [orders, lines, emails, parcels, finds, suppliers] = await Promise.all([
        scope.select("purchase_orders", "id, reference, status, supplier_id").limit(2000),
        scope
          .select(
            "purchase_order_lines",
            "id, po_id, qty_ordered, qty_received, supplier_sku, stock_items(title, variant_title, sku), purchase_orders!inner(status)",
          )
          .in("purchase_orders.status", ["draft", "ordered", "partial"])
          .limit(5000),
        scope.select("purchase_order_emails", "po_id, gmail_thread_id").limit(2000),
        scope
          .select("purchase_order_shipments", "po_id, tracking")
          .is("removed_at", null)
          .limit(5000),
        scope
          .select("stock_tracking_finds", "message_id, tracking")
          .order("created_at", { ascending: false })
          .limit(5000),
        scope.select("suppliers", "id, name").limit(1000),
      ]);
      for (const r of [orders, lines, emails, parcels, finds, suppliers]) {
        if (r.error) throw new Error(`Could not load orders for tracking: ${r.error.message}`);
      }
      type Line = {
        id: string;
        po_id: string;
        qty_ordered: number;
        qty_received: number;
        supplier_sku: string | null;
        stock_items: { title: string; variant_title: string | null; sku: string | null } | null;
      };
      const byPo = new Map<string, PoCandidate["lines"]>();
      for (const l of (lines.data ?? []) as unknown as Line[]) {
        if (l.qty_ordered <= 0) continue;
        const list = byPo.get(l.po_id) ?? [];
        list.push({
          id: l.id,
          title: [l.stock_items?.title, l.stock_items?.variant_title].filter(Boolean).join(" "),
          sku: l.stock_items?.sku ?? null,
          supplierSku: l.supplier_sku,
          qtyOrdered: l.qty_ordered,
          qtyReceived: l.qty_received,
        });
        byPo.set(l.po_id, list);
      }
      const pos = (
        (orders.data ?? []) as unknown as {
          id: string;
          reference: string | null;
          status: string;
          supplier_id: string;
        }[]
      ).map((o) => ({
        id: o.id,
        reference: o.reference ?? "",
        status: o.status,
        supplierId: o.supplier_id,
        lines: byPo.get(o.id) ?? [],
      }));
      const threadOrders = new Map<string, string>();
      for (const e of (emails.data ?? []) as unknown as {
        po_id: string;
        gmail_thread_id: string | null;
      }[]) {
        if (e.gmail_thread_id) threadOrders.set(e.gmail_thread_id.toLowerCase(), e.po_id);
      }
      const existingOn = new Map<string, Set<string>>();
      for (const p of (parcels.data ?? []) as unknown as { po_id: string; tracking: string }[]) {
        const n = p.tracking.replace(/\s+/g, "").toUpperCase();
        existingOn.set(n, (existingOn.get(n) ?? new Set()).add(p.po_id));
      }
      return {
        pos,
        threadOrders,
        existingOn,
        handled: new Set(
          ((finds.data ?? []) as unknown as { message_id: string; tracking: string }[]).map(
            (f) => `${f.message_id}:${f.tracking}`,
          ),
        ),
        names: new Map(
          ((suppliers.data ?? []) as unknown as { id: string; name: string }[]).map((s) => [
            s.id,
            s.name,
          ]),
        ),
      };
    },
    admin,
  );
}

/** One source's shipping mail, read. Messages with no tracking number are left out. */
async function emailsFor(
  source: SupplierSource,
  mailbox: Mailbox,
  handled: Set<string>,
): Promise<TrackingEmail[]> {
  let query: string;
  try {
    query = `${buildQuery({ ...source, subject_words: [], reads: "both" }, TRACKING_LOOKBACK_DAYS)} tracking`;
  } catch (err) {
    if (err instanceof BadSourceError) return [];
    throw err;
  }
  const page = await mailbox.list(query, MAX_TRACKING_MESSAGES);
  const out: TrackingEmail[] = [];
  const threads = new Map<string, TrackingEmail["threadFiles"]>();
  for (const found of page.found) {
    const message = await mailbox.get(found.id);
    if (!senderMatches(message.fromHeader, source.from)) continue;
    const email: TrackingEmail = {
      messageId: message.id,
      threadId: message.threadId.toLowerCase(),
      sentAt: message.sentAt.toISOString(),
      from: message.fromHeader,
      subject: message.subject,
      body: message.text,
      threadFiles: [],
    };
    const parcels = findParcels(email);
    if (parcels.length === 0) continue;
    if (parcels.every((p) => handled.has(`${message.id}:${p.tracking}`))) continue;
    if (mailbox.thread) {
      const thread = email.threadId;
      if (!threads.has(thread)) {
        threads.set(thread, await mailbox.thread(thread).catch(() => []));
      }
      email.threadFiles = threads.get(thread) ?? [];
    }
    out.push(email);
  }
  return out;
}

/**
 * Looks through a workspace's supplier mail for tracking numbers. Never
 * throws: what went wrong is said in the line it returns.
 */
export async function lookForTracking(tenantId: string, deps: TrackingDeps): Promise<string> {
  try {
    const ws = await loadWorkspace(tenantId, deps.admin);
    if (!ws || !ws.sources.enabled || !canReadGmail(ws)) return "not switched on";
    const sources = ws.sources.suppliers.filter((s) => s.tracking);
    if (sources.length === 0) return "no sources look for tracking";
    const mailbox = deps.mailboxFor
      ? await deps.mailboxFor(tenantId)
      : gmailMailbox(
          (await getProviderToken(tenantId, "google_mail", deps.tokenDeps)).token.access_token,
        );
    const ctx = await loadContext(tenantId, deps.admin);
    let added = 0;
    let waiting = 0;
    // One supplier can have several sources; each is read once.
    const done = new Set<string>();
    for (const source of sources) {
      const key = `${source.supplier_id}|${source.from}|${source.label}`;
      if (done.has(key)) continue;
      done.add(key);
      const emails = await emailsFor(source, mailbox, ctx.handled);
      if (emails.length === 0) continue;
      const pos = ctx.pos.filter((p) => p.supplierId === source.supplier_id);
      const plan = planTracking(emails, {
        pos,
        supplierFrom: source.from,
        threadOrders: ctx.threadOrders,
        existingOn: ctx.existingOn,
        handled: ctx.handled,
      });
      const finds = findsFor(plan, ctx.names.get(source.supplier_id) ?? "your supplier");
      for (const f of finds) ctx.handled.add(`${f.message_id}:${f.tracking}`);
      if (finds.length === 0) continue;
      const { data, error } = await deps.admin.rpc("file_stock_tracking", {
        p_tenant_id: tenantId,
        p_supplier_id: source.supplier_id,
        p_finds: finds,
      });
      if (error) throw new Error(error.message);
      const r = (data ?? {}) as { added?: number; waiting?: number };
      added += r.added ?? 0;
      waiting += r.waiting ?? 0;
    }
    return `${added} added, ${waiting} waiting`;
  } catch (err) {
    return `failed: ${err instanceof Error ? err.message : "unknown"}`;
  }
}
