import type { ModuleKey } from "@/lib/modules";

/** Each tool's own dye as a background, for Home's chips, knots and tiles. Words on it are indigo. */
export const DYE_BG: Record<ModuleKey, string> = {
  messages: "bg-dye-messages",
  dashboard: "bg-dye-money",
  helpdesk: "bg-dye-helpdesk",
  bookings: "bg-dye-bookings",
  social: "bg-dye-social",
  stock: "bg-dye-stock",
  shipping: "bg-dye-shipping",
  website: "bg-dye-website",
};

/** Indigo, the one colour words take on a dye, in light and dark alike. */
export const ON_DYE = "text-[#1b2340]";
