"use client";

import { useActionState, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { updateShopCosts, type CostsState } from "./actions";

export type CostRow = {
  stockItemId: string;
  title: string;
  sku: string | null;
  shop: string | null;
  supplier: string;
  shipping: string;
  shelf: string;
  /** Shelf less shop, in words ("+$0.64"), or null when the shop has none. */
  change: string | null;
  differs: boolean;
  how: string;
  noShipping: boolean;
  order: { reference: string; href: string };
  canSend: boolean;
};

/** The list, with ticks, and the one press that changes the shop. */
export function CostsForm({
  slug,
  requestKey,
  rows,
  canSend,
}: {
  slug: string;
  requestKey: string;
  rows: CostRow[];
  canSend: boolean;
}) {
  const [state, action] = useActionState<CostsState, FormData>(
    updateShopCosts.bind(null, slug, requestKey),
    {},
  );
  // Ticked to start: items that differ, have shipping on their order and can be sent.
  const [ticked, setTicked] = useState(
    () =>
      new Set(
        rows.filter((r) => r.differs && !r.noShipping && r.canSend).map((r) => r.stockItemId),
      ),
  );
  const count = ticked.size;
  const toggle = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const sendable = useMemo(() => rows.filter((r) => r.canSend), [rows]);

  return (
    <form action={action} className="flex flex-col gap-3">
      <TableScroll>
        <Table>
          <thead>
            <tr>
              {canSend && (
                <Th className="w-8">
                  <span className="sr-only">Change in your shop</span>
                  <input
                    type="checkbox"
                    aria-label="Tick every item"
                    checked={count > 0 && count === sendable.length}
                    onChange={(e) =>
                      setTicked(
                        e.target.checked ? new Set(sendable.map((r) => r.stockItemId)) : new Set(),
                      )
                    }
                  />
                </Th>
              )}
              <Th>Item</Th>
              <Th className="text-right">In your shop</Th>
              <Th className="text-right">Supplier&apos;s price</Th>
              <Th className="text-right">Shipping each</Th>
              <Th className="text-right">On the shelf</Th>
              <Th className="text-right">Change</Th>
              <Th>From</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.stockItemId} className="align-top">
                {canSend && (
                  <Td>
                    <input
                      type="checkbox"
                      name="item"
                      value={r.stockItemId}
                      aria-label={`Change ${r.title} in your shop`}
                      disabled={!r.canSend}
                      checked={ticked.has(r.stockItemId)}
                      onChange={() => toggle(r.stockItemId)}
                    />
                  </Td>
                )}
                <Td>
                  <span className="font-read">{r.title}</span>
                  {r.sku && <span className="text-muted-foreground block text-xs">{r.sku}</span>}
                </Td>
                <Td className="text-right tabular-nums">{r.shop ?? "—"}</Td>
                <Td className="text-right tabular-nums">{r.supplier}</Td>
                <Td className="text-right tabular-nums">{r.shipping}</Td>
                <Td className="text-right font-semibold tabular-nums">{r.shelf}</Td>
                <Td className="text-right tabular-nums">
                  {r.differs ? r.change : <Badge tone="good">Matches</Badge>}
                </Td>
                <Td>
                  <a href={r.order.href} className="text-link font-semibold hover:underline">
                    {r.order.reference}
                  </a>
                  <span
                    className={
                      r.noShipping
                        ? "text-ochre-text block text-xs"
                        : "text-muted-foreground block text-xs"
                    }
                  >
                    {r.how}
                  </span>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </TableScroll>
      {canSend && (
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton disabled={count === 0} pendingText="Changing your shop…">
            {count === 0
              ? "Tick items to update"
              : `Update ${count} ${count === 1 ? "cost" : "costs"} in your shop`}
          </SubmitButton>
          <span className="text-muted-foreground text-xs">
            Only the cost changes. Prices, counts and everything else stay as they are.
          </span>
        </div>
      )}
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
      {state.problems && (
        <ul className="text-brick flex flex-col gap-0.5 text-sm" role="alert">
          {state.problems.map((p, i) => (
            <li key={i}>
              {p.title}: {p.problem}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
