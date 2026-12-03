"use client";

import { useEffect, useRef, useState } from "react";
import { SubmitButton } from "@/components/ui/submit-button";

type Props = Omit<React.ComponentProps<typeof SubmitButton>, "variant">;

/**
 * Save for a settings form: quiet (outlined) until something in its form
 * changes, then the one filled ochre button on the screen, so a page with
 * several forms points at the one you've touched. It listens to its own form
 * (`button.form`), so it works wherever it sits, and goes quiet again when
 * the form is reset (as it is after a saved action).
 */
export function SaveButton({ children, ...props }: Props) {
  const ref = useRef<HTMLButtonElement>(null);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const on = () => setChanged(true);
    const off = () => setChanged(false);
    form.addEventListener("input", on);
    form.addEventListener("change", on);
    form.addEventListener("reset", off);
    return () => {
      form.removeEventListener("input", on);
      form.removeEventListener("change", on);
      form.removeEventListener("reset", off);
    };
  }, []);
  return (
    <SubmitButton ref={ref} variant={changed ? "default" : "outline"} {...props}>
      {children}
    </SubmitButton>
  );
}
