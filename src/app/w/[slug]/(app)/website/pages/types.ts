import type { DraftPage } from "@/lib/website/data";

/** One page of the draft as the editor reads it (`loadPages`): every section, hidden ones too. */
export type EditorPage = DraftPage;
export type { PagePatch } from "@/lib/website/types";
