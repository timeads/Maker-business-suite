import type { KeyExpiry } from "./mapping";

/** Where a seller makes and swaps their Michaels API keys. */
export const MICHAELS_API_KEYS_URL = "https://www.michaels.com/developer-account/ApiKeys";

export type KeyWordsTone = "good" | "waiting" | "bad" | "closed";

/**
 * What the page says about the saved key. The countdown is only our guess,
 * from the day the person said the key was made; once Michaels has refused
 * the key (`refused`), that is what is true and the countdown isn't shown.
 */
export function keyWords(
  key: KeyExpiry,
  refused: boolean,
): { label: string; tone: KeyWordsTone; note: string } {
  const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  if (refused) {
    return {
      label: "Not accepted",
      tone: "bad",
      note: "Michaels stopped accepting this key, whatever its age. Make a new one and connect again.",
    };
  }
  if (key.level === "unknown" || key.daysToReplace === null) {
    return {
      label: "Age not known",
      tone: "closed",
      note: "Connect again to give the key's date.",
    };
  }
  if (key.level === "expired") {
    return {
      label: "Run out",
      tone: "bad",
      note: `Michaels ended this key on ${key.expiresOn}. Connect again with a new one.`,
    };
  }
  if (key.daysToReplace <= 0) {
    return {
      label: "Replace now",
      tone: "bad",
      note: `Past 60 days, when Michaels keys start misbehaving. Michaels ends it on ${key.expiresOn}.`,
    };
  }
  return {
    label: `Replace in ${days(key.daysToReplace)}`,
    tone: key.level === "ok" ? "good" : key.level === "warn" ? "waiting" : "bad",
    note: `Replace by ${key.replaceOn}. Michaels ends it on ${key.expiresOn}.`,
  };
}
