/**
 * What the measuring frame reports about a Stitch page (see walker.ts): each
 * element's box on screen and the computed styles that matter for an email.
 * Everything here came from a page we didn't write, so the converter treats
 * every field as untrusted and checks it.
 */
export type MeasuredStyle = {
  /** background-color, as computed ("rgb(…)" / "rgba(…)"). */
  bg: string;
  /** The first url() in background-image, if any. */
  bgi: string;
  c: string;
  ff: string;
  fs: number;
  fw: number;
  it: boolean;
  /** Line height in px; 0 when "normal". */
  lh: number;
  ls: number;
  up: boolean;
  ta: string;
  ul: boolean;
  st: boolean;
  /** Top-left corner radius in px. */
  br: number;
  /** Widest border, px, and its color. */
  bw: number;
  bc: string;
  /** Border widths, top, right, bottom, left. */
  bws?: [number, number, number, number];
  /** Padding, top, right, bottom, left. */
  pd?: [number, number, number, number];
  /** Side margins of an inline element. */
  ml?: number;
  mr?: number;
  pre: boolean;
};

export type MeasuredText = { x: string; r: [number, number, number, number] };

export type MeasuredEl = {
  tag: string;
  icon: boolean;
  r: [number, number, number, number];
  d: string;
  pos: string;
  vis: boolean;
  s: MeasuredStyle;
  href?: string;
  src?: string;
  alt?: string;
  /** The box the element's words take up, when it has words. */
  tr?: [number, number, number, number];
  k: (MeasuredEl | MeasuredText)[];
};

export type MeasuredPage = {
  tree: MeasuredEl;
  fonts: string[];
  pageBg: string;
  width: number;
};

export const isText = (n: MeasuredEl | MeasuredText): n is MeasuredText =>
  typeof (n as MeasuredText).x === "string";
