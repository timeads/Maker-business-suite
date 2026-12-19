"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { applyInvoiceShipping } from "../../actions";
import { Result } from "../../forms";

/** A supplier's invoice for this order, read from their email; words worked out on the server. */
export type OrderInvoice = {
  id: string;
  reference: string;
  dateText: string;
  totalText: string;
  /** The freight printed on it, as money words, or null when none was read. */
  freightText: string | null;
  /** True when the order's shipping is already that figure. */
  freightUsed: boolean;
  description: string;
  toCheck: boolean;
  /** The email in Gmail, when it came from Gmail. */
  emailUrl: string | null;
};

export function OrderInvoices({
  slug,
  invoices,
  canUse,
}: {
  slug: string;
  invoices: OrderInvoice[];
  /** A manager, on an order still open: can set the shipping from an invoice. */
  canUse: boolean;
}) {
  return (
    <ul className="flex flex-col divide-y">
      {invoices.map((invoice) => (
        <li key={invoice.id} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className="flex flex-col gap-0.5">
              <span className="text-body font-medium">
                Invoice {invoice.reference}
                {invoice.toCheck && (
                  <Badge tone="waiting" className="ml-2">
                    To check
                  </Badge>
                )}
              </span>
              <span className="text-meta text-muted-foreground">
                {invoice.dateText} · {invoice.description}
              </span>
            </div>
            <div className="flex flex-col items-end gap-0.5">
              <span className="text-body font-medium tabular-nums">{invoice.totalText}</span>
              {invoice.freightText && (
                <span className="text-meta text-muted-foreground tabular-nums">
                  Freight on it: {invoice.freightText}
                </span>
              )}
            </div>
          </div>
          <div className="text-meta flex flex-wrap gap-x-4 gap-y-1">
            <Link href={`/w/${slug}/stock/balances/invoice/${invoice.id}`} className="text-link">
              Open it on Balances (paid or not)
            </Link>
            {invoice.emailUrl && (
              <a
                href={invoice.emailUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-link"
              >
                Open the email
              </a>
            )}
          </div>
          {canUse && !invoice.freightUsed && <UseFreight slug={slug} invoice={invoice} />}
          {invoice.freightUsed && (
            <p className="text-meta text-muted-foreground">
              This order&apos;s shipping is the invoice&apos;s freight. It&apos;s part of the
              invoice&apos;s total, so the supplier&apos;s balance already counts it.
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

function UseFreight({ slug, invoice }: { slug: string; invoice: OrderInvoice }) {
  const [state, action] = useActionState(applyInvoiceShipping.bind(null, slug, invoice.id), {});
  return (
    <form action={action} className="flex flex-col gap-2 print:hidden">
      {invoice.freightText ? (
        <SubmitButton variant="outline" pendingText="Saving…" className="sm:w-fit">
          Use {invoice.freightText} as this order&apos;s shipping
        </SubmitButton>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`freight-${invoice.id}`}>Freight on this invoice</Label>
            <Input
              id={`freight-${invoice.id}`}
              name="freight"
              inputMode="decimal"
              placeholder="0.00"
              required
              className="w-36"
            />
          </div>
          <SubmitButton variant="outline" pendingText="Saving…">
            Use it as this order&apos;s shipping
          </SubmitButton>
        </div>
      )}
      <Result state={state} />
    </form>
  );
}
