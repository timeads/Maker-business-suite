"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/**
 * After a form's action finishes, React resets the form, which puts every
 * field back to the value it was first drawn with. A field the page controls
 * (`value` or `checked` given) keeps its state, so React never draws it again
 * and the screen shows the old value while the state holds the new one: a
 * second save would then send the stale value. This puts the controlled value
 * back once the reset has happened. Uncontrolled fields are left alone.
 */
function useKeepAfterReset<T extends Field>(
  forwarded: React.Ref<T> | undefined,
  value: unknown,
  checked: boolean | undefined,
) {
  const own = React.useRef<T>(null);
  const latest = React.useRef({ value, checked });
  React.useImperativeHandle(forwarded, () => own.current as T, []);
  React.useLayoutEffect(() => {
    latest.current = { value, checked };
  });
  React.useEffect(() => {
    const form = own.current?.form;
    if (!form) return;
    const restore = () => {
      // The reset event comes before the fields are reset.
      setTimeout(() => {
        const field = own.current;
        if (!field) return;
        const { value: v, checked: c } = latest.current;
        if (c !== undefined && field instanceof HTMLInputElement) field.checked = c;
        else if (v !== undefined && v !== null) field.value = String(v);
      }, 0);
    };
    form.addEventListener("reset", restore);
    return () => form.removeEventListener("reset", restore);
  }, []);
  return own;
}

const fieldClasses =
  "h-10 w-full rounded-full border border-input bg-card px-4 text-sm outline-none max-md:h-11 max-md:text-base transition-colors duration-150 placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-foreground/15 disabled:cursor-not-allowed disabled:opacity-60";

function Input({ className, ref, ...props }: React.ComponentProps<"input">) {
  const keep = useKeepAfterReset(ref, props.value, props.checked);
  return <input ref={keep} className={cn(fieldClasses, className)} {...props} />;
}

function Select({ className, ref, ...props }: React.ComponentProps<"select">) {
  const keep = useKeepAfterReset(ref, props.value, undefined);
  return <select ref={keep} className={cn(fieldClasses, className)} {...props} />;
}

function Textarea({ className, ref, ...props }: React.ComponentProps<"textarea">) {
  const keep = useKeepAfterReset(ref, props.value, undefined);
  return (
    <textarea
      ref={keep}
      className={cn(
        fieldClasses,
        "font-read h-auto min-h-24 rounded-lg py-2.5 leading-relaxed max-md:h-auto",
        className,
      )}
      {...props}
    />
  );
}

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      className={cn("text-text-2 text-xs leading-tight font-semibold", className)}
      {...props}
    />
  );
}

export { Input, Label, Select, Textarea };
