"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { makeReel, type ReelState } from "./reel-actions";

/** "Make a reel": a short video from the project's photos and clips, filed as a draft. */
export function MakeReelForm({
  slug,
  projectId,
  brands,
  ready,
  left,
}: {
  slug: string;
  projectId: string;
  /** With more than one brand, the person picks which one the reel is for. */
  brands: { id: string; name: string; main: boolean }[];
  /** The project has at least two photos or clips a reel can use. */
  ready: boolean;
  /** Reels left this month on the plan. */
  left: number;
}) {
  const [state, action] = useActionState<ReelState, FormData>(
    makeReel.bind(null, slug, projectId),
    {},
  );
  const can = ready && left > 0;
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4">
        {brands.length > 1 && (
          <div className="flex flex-col gap-1.5 sm:w-64">
            <Label htmlFor="reel-brand">For</Label>
            <Select
              id="reel-brand"
              name="brand_id"
              defaultValue={brands.find((b) => b.main)?.id ?? brands[0].id}
            >
              {brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div className="flex flex-col gap-1.5 sm:w-40">
          <Label htmlFor="reel-length">Length</Label>
          <Select id="reel-length" name="length" defaultValue="15">
            <option value="15">15 seconds</option>
            <option value="30">30 seconds</option>
          </Select>
        </div>
      </div>
      <div>
        <SubmitButton variant="outline" disabled={!can} pendingText="Starting…">
          Make a reel
        </SubmitButton>
      </div>
      <p className="text-muted-foreground text-xs">
        {!ready
          ? "Add at least two photos or clips to this project, then you can make a reel from them."
          : left <= 0
            ? "You've made all the reels your plan includes this month."
            : "Your photos and clips in the order they were taken, the finished photos last, with the project's name at the start and your brand at the end. It arrives as a draft for you to look at; nothing is posted until you schedule it."}
      </p>
      <FormMessage>{state.error}</FormMessage>
      {state.message && <p className="text-sm">{state.message}</p>}
    </form>
  );
}
