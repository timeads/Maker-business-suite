"use client";

import { useActionState, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { saveKitParts } from "./actions";
import { Result } from "./forms";

export type KitChoice = { id: string; name: string; sku: string | null };
type Part = KitChoice & { quantity: number };

const MAX_PARTS = 20;
const SHOWN = 8;

/**
 * What's in a kit: add a part (search by name or SKU), set how many, take one
 * off, save. The whole list is sent; the server checks it again.
 */
export function KitPartsForm({
  slug,
  kitId,
  parts: start,
  choices,
}: {
  slug: string;
  kitId: string;
  parts: Part[];
  /** Items that can go in a kit: not kits themselves, not this one. */
  choices: KitChoice[];
}) {
  const [state, action] = useActionState(saveKitParts.bind(null, slug, kitId), {});
  const [parts, setParts] = useState<Part[]>(start);
  const [search, setSearch] = useState("");
  const changed =
    JSON.stringify(parts.map((p) => [p.id, p.quantity])) !==
    JSON.stringify(start.map((p) => [p.id, p.quantity]));
  const found = useMemo(() => {
    const words = search.trim().toLowerCase();
    if (words.length < 2) return [];
    const taken = new Set(parts.map((p) => p.id));
    return choices
      .filter(
        (c) =>
          !taken.has(c.id) &&
          (c.name.toLowerCase().includes(words) || (c.sku ?? "").toLowerCase().includes(words)),
      )
      .slice(0, SHOWN);
  }, [search, parts, choices]);

  return (
    <form action={action} className="flex flex-col gap-3">
      <input
        type="hidden"
        name="parts"
        value={JSON.stringify(parts.map((p) => ({ item_id: p.id, quantity: p.quantity })))}
      />
      {parts.length > 0 ? (
        <TableScroll>
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>SKU</Th>
                <Th className="w-28">How many</Th>
                <Th className="w-12">
                  <span className="sr-only">Take off</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {parts.map((part) => (
                <tr key={part.id}>
                  <Td>{part.name}</Td>
                  <Td className="text-muted-foreground">{part.sku ?? "–"}</Td>
                  <Td>
                    <Input
                      aria-label={`How many ${part.name} in each kit`}
                      inputMode="numeric"
                      type="number"
                      min={1}
                      max={1000}
                      value={part.quantity}
                      onChange={(e) => {
                        const quantity = Math.max(1, Math.min(1000, Number(e.target.value) || 1));
                        setParts((list) =>
                          list.map((p) => (p.id === part.id ? { ...p, quantity } : p)),
                        );
                      }}
                      className="w-20"
                    />
                  </Td>
                  <Td>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Take ${part.name} off`}
                      onClick={() => setParts((list) => list.filter((p) => p.id !== part.id))}
                    >
                      <X className="size-4" />
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </TableScroll>
      ) : (
        <p className="text-muted-foreground text-sm">
          Nothing yet. If this is a kit, add what goes in it and its sales will count toward each of
          them.
        </p>
      )}
      {parts.length < MAX_PARTS && (
        <div className="flex max-w-md flex-col gap-1.5">
          <Label htmlFor="kit-search">Add an item</Label>
          <Input
            id="kit-search"
            type="search"
            placeholder="Search by name or SKU"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {found.length > 0 && (
            <ul className="border-border flex flex-col rounded-md border">
              {found.map((choice) => (
                <li key={choice.id}>
                  <button
                    type="button"
                    className="hover:bg-panel w-full px-3 py-2 text-left text-sm"
                    onClick={() => {
                      setParts((list) => [...list, { ...choice, quantity: 1 }]);
                      setSearch("");
                    }}
                  >
                    {choice.name}
                    {choice.sku && <span className="text-muted-foreground"> · {choice.sku}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {search.trim().length >= 2 && found.length === 0 && (
            <p className="text-muted-foreground text-xs">No item matches that.</p>
          )}
        </div>
      )}
      <div>
        {/* Filled only once the list changes, like every settings Save. */}
        <SubmitButton variant={changed ? "default" : "outline"} pendingText="Saving…">
          Save what&apos;s in this kit
        </SubmitButton>
      </div>
      <Result state={state} />
    </form>
  );
}
