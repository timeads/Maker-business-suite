/* Blockwork on the stage: two layers over the picture that share one set of numbers, so
   either can be up alone, or the blocks can be cut first and then filled with color. */
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, of = Object.entries, { PALETTES, PAINTS, CUTS, MOVES } = Blockwork;
const START = { on: false, paint: 'none', cut: 'none', move: 'mixed', fill: 'self', pal: 'Cards', seed: 7, react: calm ? 20 : 55, speed: calm ? 25 : 50, size: 50, mess: 55, edge: 45, photos: 45, ink: 55, line: 60, amount: 100, lay: 45 }, LATER = self.ARCHIVE_PICTURES.later;
const FILLS = { self: 'The picture itself', mix: 'Cloth and films', ...LATER, rugs: LATER.rugs, animals: 'Animals', birds: 'Birds', flowers: 'Wildflowers', skies: 'Skies and seas', eyes: 'Eyes' };
const KNOBS = { size: 'Size of the blocks', mess: 'How mixed up', edge: 'Edges', photos: 'How many are other photos', amount: 'Strength', ink: 'Ink', line: 'Engraved lines', lay: 'Fineness', speed: 'Speed', react: 'Follows sound' };
self.Blocky = {
  START, PAINTS, CUTS, KNOBS,
  fix(o) { const s = Object.fromEntries(of(START).map(([n, v]) => [n, o && typeof o[n] === typeof v && (typeof v !== 'number' || Number.isFinite(o[n])) ? (typeof v === 'number' && n !== 'seed' ? Math.min(100, Math.max(0, o[n])) : o[n]) : v])); if (!Object.hasOwn(PAINTS, s.paint)) s.paint = 'none'; if (!Object.hasOwn(CUTS, s.cut)) s.cut = 'none'; if (!Object.hasOwn(MOVES, s.move)) s.move = 'mixed'; if (!Object.hasOwn(FILLS, s.fill) && s.fill !== 'own') s.fill = 'self'; if (!Dyes.known(PALETTES, 'archive', s.pal)) s.pal = 'Cards'; if (s.paint === 'none' && s.cut === 'none') s.on = false; return s; },
  /* a change, in a film's words */
  words(k, v) { return k === 'on' ? `Blocks ${v ? 'on' : 'off'}` : k === 'paint' ? `Color blocks, ${PAINTS[v]?.toLowerCase() || v}` : k === 'cut' ? `Broken up, ${CUTS[v]?.toLowerCase() || v}` : k === 'move' ? `Blocks ${(MOVES[v] || '').toLowerCase()}` : k === 'fill' ? 'What the blocks show' : k === 'pal' ? 'Block colors' : k === 'seed' ? 'Blocks shuffled' : `${KNOBS[k] || k} to ${typeof v === 'number' ? Math.round(v) : v}`; },
};
Pictures.blocky = (canvas, small, seed = roll()) => {
  const a = new Blockwork(canvas, { seed, small }); let held = '', asked = 0;
  return {
    name: 'Blocks', dye: 'archive', sets: PALETTES, canvas, ear: a.ear, fix: Blocky.fix, base: () => START,
    /* `part`: 'paint' or 'cut' */
    groups: (s, part) => (part === 'cut' ? [{ key: 'cut', name: 'Broken into', options: of(CUTS).filter(([k]) => k !== 'none') }, { key: 'move', name: 'What the blocks do', options: of(MOVES) }, { key: 'fill', name: 'What they show', options: [...of(FILLS), ...(Cast.count() ? [['own', `Yours (${Cast.count()})`]] : [])] }] : [{ key: 'paint', name: 'Where the color goes', options: of(PAINTS).filter(([k]) => k !== 'none') }, { key: 'pal', name: 'Color', swatch: true, options: of(PALETTES).map(([k, v]) => [k, k, v]) }]),
    knobs: (s, part) => (part === 'cut' ? ['size', 'mess', ...(s.fill === 'self' ? [] : ['photos']), 'edge', 'speed', 'react'] : ['ink', 'line', ...(['swirl', 'rings', 'rays'].includes(s.paint) ? ['lay'] : []), ...(s.paint === 'blocks' && s.cut === 'none' ? ['size'] : []), 'amount', 'speed', 'react']).map(k => [k, KNOBS[k]]),
    surprise(s, part) { if (part === 'cut') { s.cut = any(Object.keys(CUTS).filter(k => k !== 'none' && k !== s.cut)); s.move = Math.random() < .5 ? 'mixed' : any(Object.keys(MOVES)); s.fill = Math.random() < .5 ? 'self' : Cast.count() ? 'own' : any(Object.keys(FILLS)); s.size = some(25, 75); s.mess = some(35, 85); s.edge = some(10, 80); } else { s.paint = any(Object.keys(PAINTS).filter(k => k !== 'none' && k !== s.paint)); s.pal = any(Object.keys(PALETTES)); s.ink = some(40, 75); s.line = some(20, 90); s.lay = some(20, 80); } s.seed = roll(); },
    async show(s) {
      this.s = s; if (a.pal !== s.pal) a.palette(s.pal); a.react = s.react / 55; a.speed = Math.max(.15, (s.speed / 50) ** 1.3); a.set({ cut: s.cut, paint: s.paint, move: s.move, seed: s.seed, size: s.size / 100, mess: s.mess / 100, edge: s.edge / 100, photos: s.fill === 'self' ? 0 : s.photos / 100, ink: s.ink / 100, line: s.line / 100, amount: s.amount / 100, lay: s.lay / 100 });
      const key = s.fill === 'self' || s.cut === 'none' ? '' : s.fill + s.seed + (s.fill === 'own' ? Cast.count() : ''); if (key === held) return; const me = ++asked; if (!key) { held = key; a.photos([]); return; } const l = await Cast.deal(s.fill, s.seed, small); if (me !== asked) return; held = key; a.photos(l); a.lay();
    },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), free: () => a.free(),
    /** `under`: a canvas. */
    over(under) { return a.draw(under); },
  };
};
}
