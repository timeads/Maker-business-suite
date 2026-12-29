import { z } from "zod";
import megaBinauralLoom from "../../../../render/sources/mega-binaural-loom/source.json";
import unwellArchive from "../../../../render/sources/unwell-archive/source.json";
import unwellBlooms from "../../../../render/sources/unwell-blooms/source.json";
import unwellEquations from "../../../../render/sources/unwell-equations/source.json";
import unwellFrequencies from "../../../../render/sources/unwell-frequencies/source.json";
import unwellScenes from "../../../../render/sources/unwell-scenes/source.json";
import unwellSystems from "../../../../render/sources/unwell-systems/source.json";
import unwellWords from "../../../../render/sources/unwell-words/source.json";

/**
 * The video sources this deployment has (docs/social-autopilot.md): each is a
 * reviewed folder in `render/sources`, and its `source.json` is the one list
 * of what it offers, read here for the form and by the render service when it
 * films. A new source is a new folder and one line here. Which ones a
 * workspace uses is its own setting.
 */
const choice = z.object({ id: z.string(), name: z.string() });
const sourceSchema = z.object({
  name: z.string(),
  about: z.string(),
  /** What its videos look like when nothing is wrong, for the reviewer. */
  looks: z.string().min(1),
  presets: z.array(choice).min(1),
  scenes: z.array(choice).min(1),
  lengths: z.array(z.union([z.literal(15), z.literal(30)])).min(1),
});
export type VideoSource = z.infer<typeof sourceSchema> & { id: string };

export const VIDEO_SOURCES: readonly VideoSource[] = Object.entries({
  "unwell-frequencies": unwellFrequencies,
  "unwell-equations": unwellEquations,
  "mega-binaural-loom": megaBinauralLoom,
  "unwell-blooms": unwellBlooms,
  "unwell-archive": unwellArchive,
  "unwell-systems": unwellSystems,
  "unwell-words": unwellWords,
  "unwell-scenes": unwellScenes,
}).map(([id, body]) => ({ id, ...sourceSchema.parse(body) }));

export const VIDEO_SOURCES_KEY = "video_sources";
export const videoSourcesSchema = z.object({
  version: z.literal(1),
  /** The ids of the sources switched on. */
  sources: z
    .array(z.string().regex(/^[a-z0-9-]{1,40}$/))
    .max(20)
    .default([]),
  /** The brands these apps are for, by id. None named: every brand. */
  brands: z.array(z.string().uuid()).max(50).default([]),
});
export type VideoSourcesSettings = z.infer<typeof videoSourcesSchema>;
export const DEFAULT_VIDEO_SOURCES: VideoSourcesSettings = { version: 1, sources: [], brands: [] };

/** The sources a workspace has switched on, of those there are. */
export function sourcesOn(body: unknown): VideoSource[] {
  const parsed = videoSourcesSchema.safeParse(body);
  const on = parsed.success ? parsed.data.sources : [];
  return VIDEO_SOURCES.filter((s) => on.includes(s.id));
}

type LiveBrand = { id: string; is_default: boolean; archived_at: string | null };

/** The workspace's live brands these apps are for, in the order given (the database's `video_brand_on`). */
export function videoBrands<T extends LiveBrand>(body: unknown, brands: readonly T[]): T[] {
  const parsed = videoSourcesSchema.safeParse(body);
  const only = parsed.success ? parsed.data.brands : [];
  return brands.filter((b) => !b.archived_at && (only.length === 0 || only.includes(b.id)));
}

/** The one a video or a studio film is for when nobody chose: the main brand if it is among them. */
export function videoBrand<T extends LiveBrand>(body: unknown, brands: readonly T[]): T | null {
  const those = videoBrands(body, brands);
  return those.find((b) => b.is_default) ?? those[0] ?? null;
}

/** What a video was made from, kept with it so it can be made again. */
export const videoRecipeSchema = z.object({
  preset: z.string(),
  scene: z.string(),
  seed: z.number().int().min(1).max(2147483646),
});
export type VideoRecipe = z.infer<typeof videoRecipeSchema>;

/** Whether a source offers exactly this. */
export function offers(source: VideoSource, preset: string, scene: string, length: number) {
  return (
    source.presets.some((p) => p.id === preset) &&
    source.scenes.some((s) => s.id === scene) &&
    source.lengths.some((l) => l === length)
  );
}

/** The names of what a video was made from, or null when the source no longer offers it. */
export function videoWords(sourceId: string, recipe: Pick<VideoRecipe, "preset" | "scene">) {
  const source = VIDEO_SOURCES.find((s) => s.id === sourceId);
  const preset = source?.presets.find((p) => p.id === recipe.preset);
  const scene = source?.scenes.find((s) => s.id === recipe.scene);
  if (!source || !preset || !scene) return null;
  return {
    source: source.name,
    title: `${source.name}: ${preset.name}, ${scene.name.toLowerCase()}`,
    /** Only a start: the names, for a person to write around. */
    caption: `${source.name}. ${preset.name}`,
  };
}
