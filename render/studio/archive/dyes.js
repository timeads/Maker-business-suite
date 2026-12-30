/* Colors a person makes themselves. Every engine has its own sets, each with as
   many colors as that engine paints with. One made here is kept as words, so it
   travels inside a saved scene and works in every engine, not only the one it was
   made in.

     Dyes.write('archive', ['#0b0a1c', …])          // 'own:archive:0b0a1c.…'
     Dyes.known(PALETTES, 'systems', pal)            // true once the engine can use it by that name
     Dyes.slots(PALETTES, 'systems', pal)            // its colors, as this engine paints with them
     Dyes.invent('words', Math.random)               // colors nobody has seen yet, that go together

   In between, a set is five things: the ground, three colors, and the one that stands
   out most from the ground. */
self.Dyes = (() => {
  const HEX = /^#[0-9a-f]{6}$/, six = ['Background', 'Color 1', 'Color 2', 'Color 3', 'Color 4', 'Color 5'];
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), hex = c => '#' + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const p = rgb(a), q = rgb(b); return hex(p.map((v, i) => v + (q[i] - v) * t)); };
  /* how light it looks, as a screen makes it, and how far apart two are: 1 is the same, 21 is black on white */
  const light = h => { const [r, g, b] = rgb(h).map(v => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; }, apart = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const dark = (a, b) => (light(a) <= light(b) ? [a, b] : [b, a]);
  /* what each engine calls its colors, how they are read, and how five become as many as it needs */
  const KINDS = {
    archive: { names: ['Background', 'Main', 'Second', 'Third', 'Lines and words'], five: s => s, from: m => m },
    words: { names: ['Paper', 'Ink', 'First', 'Second', 'Third'], five: ([g, i, a, b, c]) => [g, a, b, c, i], from: ([g, a, b, c, i]) => { const [d, l] = dark(g, i); return [l, d, a, b, c]; } },
    systems: { names: ['Background', 'Deep', 'Middle', 'Light', 'Accent', 'Brightest'], five: ([g, a, b, , c, i]) => [g, a, b, c, i], from: ([g, a, b, c, i]) => { const [d, l] = dark(g, i); return [d, a, b, mix(b, l, .65), c, l]; } },
    blooms: { names: ['Background', 'Quiet', 'Middle', 'Loud', 'Words'], five: ([g, a, b, c, i]) => [g, b, a, c, i], from: ([g, a, b, c, i]) => [g, mix(g, b, .55), a, mix(c, i, .45), i] },
    scenes: { names: ['Darks', 'Middle', 'Lights', 'Accent'], five: ([g, a, i, b]) => [g, a, b, mix(a, b, .5), i], from: ([g, a, b, , i]) => { const [d, l] = dark(g, i); return [d, a, l, b]; } },
    inks: { names: ['Paper', 'First ink', 'Second ink', 'Dark ink'], five: ([g, a, b, i]) => [g, a, b, mix(a, b, .5), i], from: ([g, a, b, , i]) => [g, a, b, i] },
    loud: { names: six, five: ([g, a, i, b, c]) => [g, a, b, c, i], from: ([g, a, b, c, i]) => [g, a, i, b, c, mix(b, i, .5)] },
    type: { names: ['Background', 'Letters', 'Color 2', 'Color 3', 'Color 4', 'Color 5'], five: ([g, i, a, b, c]) => [g, a, b, c, i], from: ([g, a, b, c, i]) => [g, i, a, b, c, mix(b, i, .5)] },
    cloth: { names: six, five: ([g, a, c, i, b]) => [g, a, b, c, i], from: ([g, a, b, c, i]) => [g, a, c, i, b, mix(b, i, .5)] },
  };
  const write = (kind, slots) => `own:${kind}:${slots.map(c => c.slice(1)).join('.')}`;
  function read(pal) { const [own, kind, list, more] = String(pal).split(':'); if (own !== 'own' || more !== undefined || !Object.hasOwn(KINDS, kind) || !list) return null; const slots = list.split('.').map(c => '#' + c); return slots.length === KINDS[kind].names.length && slots.every(c => HEX.test(c)) ? { kind, slots } : null; }
  const as = (kind, p) => (p.kind === kind ? p.slots : KINDS[kind].from(KINDS[p.kind].five(p.slots)));
  /* put beside the engine's own sets under its name, out of sight, so nothing picks it by chance */
  function known(sets, kind, pal) { if (typeof pal !== 'string') return false; if (Object.hasOwn(sets, pal)) return true; const p = read(pal); if (!p) return false; Object.defineProperty(sets, pal, { value: as(kind, p), configurable: true }); return true; }
  const slots = (sets, kind, pal) => (known(sets, kind, pal) ? [...sets[pal]] : null);
  const hsl = (h, s, l) => { const f = n => { const k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return hex([f(0), f(8), f(4)].map(v => v * 255)); };
  /** Colors that go together: a ground, three that stand on it, and one that can always be read against it. */
  function invent(kind, dice) {
    const h = dice(), night = kind === 'words' ? false : /^(systems|scenes)$/.test(kind) || dice() < .55 /* some engines are always on paper, some always in the dark */, step = [.08, .33, .42, .5][Math.floor(dice() * 4)], g = night ? hsl(h, .45 + .4 * dice(), .05 + .09 * dice()) : hsl(h, .3 + .6 * dice(), .84 + .1 * dice()), i = night ? hsl(h + step, .5, .95) : hsl(h + step, .5, .08);
    const stand = (hue, s) => { let l = night ? .56 : .5, c = hsl(((hue % 1) + 1) % 1, s, l); for (let n = 0; n < 12 && apart(c, g) < 2.4; n++) c = hsl(((hue % 1) + 1) % 1, s, l += night ? .03 : -.03); return c; };
    return KINDS[kind].from([g, stand(h + step + .02, .8 + .2 * dice()), stand(h - step * .6, .55 + .4 * dice()), stand(h + step * 1.7, .6 + .35 * dice()), i]);
  }
  return { KINDS, write, read, known, slots, invent, apart, from: (kind, five) => KINDS[kind].from(five) };
})();
