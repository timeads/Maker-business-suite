"use client";

import { useActionState, useId, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { addStory, duplicatePost, postAgain, type FormatState } from "./format-actions";

/** What a copy can be made from. */
export type CopyOf = {
  postId: string;
  /** Names this opening of the page, so a double press makes one copy. */
  copyKey: string;
  video: boolean;
  /** How many pictures the post has. */
  pictures: number;
};

/** "Duplicate": a new draft from this post, as it is or at another size. */
export function DuplicateForm({ slug, of }: { slug: string; of: CopyOf }) {
  const [state, action] = useActionState<FormatState, FormData>(
    duplicatePost.bind(null, slug, of.postId, of.copyKey),
    {},
  );
  const [size, setSize] = useState("same");
  const [pictures, setPictures] = useState("all");
  const ids = useId();
  const shaped = size !== "same" && !of.video;
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}size`}>Size of the copy</Label>
          <Select
            id={`${ids}size`}
            name="size"
            value={size}
            onChange={(event) => setSize(event.target.value)}
          >
            <option value="same">Same as this post</option>
            {(of.video || of.pictures > 0) && <option value="9:16">Story (9:16)</option>}
            {!of.video && of.pictures > 0 && (
              <>
                <option value="4:5">Feed, tall (4:5)</option>
                <option value="1:1">Square (1:1)</option>
              </>
            )}
          </Select>
        </div>
        {shaped && of.pictures > 1 && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}pictures`}>Pictures</Label>
            <Select
              id={`${ids}pictures`}
              name="pictures"
              value={pictures}
              onChange={(event) => setPictures(event.target.value)}
            >
              <option value="all">
                {size === "9:16" ? `All ${of.pictures}, a Story each` : `All ${of.pictures}`}
              </option>
              <option value="first">Only the first</option>
            </Select>
          </div>
        )}
        <SubmitButton variant="outline" pendingText="Duplicating…">
          Duplicate
        </SubmitButton>
      </div>
      <p className="text-muted-foreground text-xs">
        {size === "same"
          ? "You get a new draft with the same words and pictures."
          : of.video
            ? "The video goes in as it is; its shape doesn't change."
            : "You get a new draft at that size. Open its slides to move a photo or change the words."}
      </p>
      <FormMessage>{state.error}</FormMessage>
    </form>
  );
}

/** "Add a Story": the Story beside this post, made from it. */
export function AddStoryForm({ slug, postId }: { slug: string; postId: string }) {
  const [state, action] = useActionState<FormatState, FormData>(
    addStory.bind(null, slug, postId),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-2">
      <div>
        <SubmitButton variant="outline" pendingText="Making the Story…">
          Add a Story
        </SubmitButton>
      </div>
      <FormMessage>{state.error}</FormMessage>
    </form>
  );
}

/** "Post it again": the same pictures with fresh words from Claude, as a draft. */
export function PostAgainForm({
  slug,
  postId,
  label = "Post it again",
  size,
}: {
  slug: string;
  postId: string;
  label?: string;
  /** "sm" in a list of posts; the post's own page keeps every button the same size. */
  size?: "sm";
}) {
  const [state, action] = useActionState<FormatState, FormData>(
    postAgain.bind(null, slug, postId),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-2">
      <div>
        <SubmitButton variant="outline" size={size} pendingText="Writing…">
          {label}
        </SubmitButton>
      </div>
      <FormMessage>{state.error}</FormMessage>
    </form>
  );
}
