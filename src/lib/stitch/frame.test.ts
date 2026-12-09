import { describe, expect, it } from "vitest";
import { readLiteral, stitchFramePage, tailwindConfigIn } from "./frame";

describe("Stitch's Tailwind settings", () => {
  it("reads the plain form Stitch's API writes", () => {
    const json = tailwindConfigIn(
      "tailwind.config = { theme: { extend: { colors: { 'canary': '#FDE100', }, }, }, };",
    );
    expect(JSON.parse(json!)).toEqual({ theme: { extend: { colors: { canary: "#FDE100" } } } });
  });

  it("reads the export's form, after a comment, and ignores the code around it", () => {
    const script = `/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class', // a note
  theme: { extend: {
    fontFamily: { 'display': ['"Instrument Serif"', 'sans-serif'] },
    fontSize: { 'display-lg': ['56px', { lineHeight: '62px', letterSpacing: '-0.5px' }] },
    borderRadius: { 'DEFAULT': '8px', full: '9999px' },
    zIndex: { 1: 1, '-1': -1.5 },
  } },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;`;
    expect(JSON.parse(tailwindConfigIn(script)!)).toEqual({
      darkMode: "class",
      theme: {
        extend: {
          fontFamily: { display: ['"Instrument Serif"', "sans-serif"] },
          fontSize: { "display-lg": ["56px", { lineHeight: "62px", letterSpacing: "-0.5px" }] },
          borderRadius: { DEFAULT: "8px", full: "9999px" },
          zIndex: { "1": 1, "-1": -1.5 },
        },
      },
    });
  });

  it("refuses anything that isn't plain data", () => {
    for (const body of [
      "tailwind.config = { a: fetch('x') }",
      "tailwind.config = { a: () => 1 }",
      "tailwind.config = { a: `t` }",
      "tailwind.config = { a: 1 + 2 }",
      "tailwind.config = { a: window }",
      "tailwind.config = { __proto__: { x: 1 } }",
      "tailwind.config = { a: 'unclosed }",
      "alert(1)",
    ]) {
      expect(tailwindConfigIn(body)).toBeNull();
    }
    expect(readLiteral("[1, 2, ]")?.value).toEqual([1, 2]);
  });

  it("keeps the settings as data in the frame, and nothing else that runs", () => {
    const page = stitchFramePage(
      `<html><head><script src="https://cdn.tailwindcss.com?plugins=forms"></script>
<script>globalThis.tailwind.config = { theme: { x: '</script><script>alert(1)//' } }; alert(2);</script>
<script src="https://unpkg.com/lucide@latest"></script><script>lucide.createIcons()</script>
</head><body>hi</body></html>`,
      "N",
    );
    expect(page).toContain('<script nonce="N" src="https://cdn.tailwindcss.com?plugins=forms">');
    expect(page).not.toContain("alert(2)");
    expect(page).not.toContain("lucide");
    expect(page).not.toMatch(/<script>alert/);
  });
});
