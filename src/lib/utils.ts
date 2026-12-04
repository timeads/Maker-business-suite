import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * The house's named sizes (globals.css) are sizes, not colours: without
 * this, `text-figure text-brick` would lose the size.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        {
          text: [
            "headline",
            "title",
            "title-sm",
            "body",
            "read",
            "label",
            "meta",
            "tiny",
            "figure",
          ],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
