"use client";

import { useId } from "react";
import { Input, Label, Textarea } from "@/components/ui/input";
import { lengthNote, type FieldLimit } from "@/lib/website/limits";
import { cn } from "@/lib/utils";

/**
 * A labelled box for the website's words. The length beside it is a hint,
 * never a stop: past the suggested length it turns marigold and says so, and
 * only the database's own cap keeps a save from going.
 */
export function WordsField({
  label,
  value,
  onChange,
  onBlur,
  limit,
  help,
  multiline = false,
  rows = 4,
  type = "text",
  placeholder,
  required = false,
  autoComplete = "off",
  inputMode,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  limit?: FieldLimit;
  help?: React.ReactNode;
  multiline?: boolean;
  rows?: number;
  type?: "text" | "email" | "url";
  placeholder?: string;
  required?: boolean;
  autoComplete?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  className?: string;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  const countId = `${id}-count`;
  const note = limit ? lengthNote(value, limit) : "ok";
  const describedBy = [help ? helpId : null, limit ? countId : null].filter(Boolean).join(" ");
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {required && <span className="text-muted-foreground font-normal"> (needed)</span>}
      </Label>
      {multiline ? (
        <Textarea
          id={id}
          value={value}
          rows={rows}
          placeholder={placeholder}
          aria-describedby={describedBy || undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
      ) : (
        <Input
          id={id}
          type={type}
          value={value}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          aria-describedby={describedBy || undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
      )}
      {(help || limit) && (
        <div className="text-meta flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          {help ? (
            <p id={helpId} className="text-muted-foreground font-read min-w-0 flex-1">
              {help}
            </p>
          ) : (
            <span />
          )}
          {limit && limit.hint < limit.max && (
            <LengthHint id={countId} length={value.length} limit={limit} note={note} />
          )}
        </div>
      )}
    </div>
  );
}

function LengthHint({
  id,
  length,
  limit,
  note,
}: {
  id: string;
  length: number;
  limit: FieldLimit;
  note: "ok" | "long" | "too_long";
}) {
  if (note === "too_long") {
    return (
      <span id={id} className="text-brick tabular-nums">
        {length} of {limit.max}: too long to save
      </span>
    );
  }
  if (note === "long") {
    return (
      <span id={id} className="text-ochre-text tabular-nums">
        {length} characters: a little long (about {limit.hint} reads best)
      </span>
    );
  }
  return (
    <span id={id} className="text-muted-foreground tabular-nums">
      {length} of about {limit.hint}
    </span>
  );
}
