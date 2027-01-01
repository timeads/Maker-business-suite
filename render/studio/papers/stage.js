/* Cut paper as a picture on the stage, or as a layer over any other, in the same words
   as every engine in archive/stage.js. The cuts are a person's own: the shapes in the SVG
   files in My designs (designs/store.js), all of them or one folder's. */
self.OwnCuts = (() => {
  const read = new Map(), MOST = 120, dice = s => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, size = p => { const b = Papers.box(p.pts); return b.w * b.h; };
  const one = o => { if (!read.has(o.id)) { if (read.size > 400) read.delete(read.keys().next().value); read.set(o.id, (async () => { const s = self.Svg.shapes(await (await self.Designs.file(o.id)).text()); if (!s?.parts.length) return null; const A = s.parts, solid = A.filter(p => !p.line), sheet = p => { const b = Papers.box(p.pts); return b.w > s.W * .92 && b.h > s.H * .92 && p.pts.length < 12; };
    /* what there is to cut out of it: not the sheet it was drawn on, nor lines when there is anything else, and the biggest first */
    let c = solid.filter(p => !sheet(p)); if (!c.length) c = solid.length ? solid : A; return { cuts: [...c].sort((a, b) => size(b) - size(a)).slice(0, 40), design: { id: o.id, W: s.W, H: s.H, layers: A } }; })()); } return read.get(o.id).catch(e => { read.delete(o.id); throw e; }); };
  const svg = o => o.kind === 'svg';
  return {
    count: k => self.Designs.of(k || 'own').filter(svg).length, options: () => self.Designs.options(svg),
    /* different whenever what it would hand out is */
    sign: (k, seed) => `${k}${self.Designs.sign(k)}${self.Designs.of(k).length > MOST ? seed : ''}`,
    async of(k, seed = 1) { await self.Designs.ready; let L = self.Designs.of(k).filter(svg); if (!L.length && k !== 'own') L = self.Designs.of('own').filter(svg); if (L.length > MOST) { const r = dice(seed ^ 0x2b), d = [...L]; for (let i = d.length; i-- > 1;) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } L = d.slice(0, MOST); } const got = (await Promise.allSettled(L.map(one))).map(x => x.value).filter(Boolean); if (L.length && !got.length) throw Error('no cuts'); return { cuts: got.map(x => x.cuts), designs: got.map(x => x.design) }; },
  };
})();
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, of = Object.entries;
Pictures.papers = (canvas, small, seed = roll()) => {
  const { PALETTES, WAYS, GROUNDS } = Papers, a = new Papers(canvas, { seed }); let autoAt = 0, held = '', asked = 0, deal = '';
  const START = { way: 'scatter', shapes: 'own', ground: 'sheet', pal: 'Cutouts', seed: 7, own: true, work: false, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, many: 50, size: 50, edge: 50, lift: 45, prints: 0 }, ways = Object.keys(WAYS);
  return {
    name: 'Paper cuts', dye: 'archive', sets: PALETTES, canvas, ear: a.ear, base: () => START, clear2: true, key: 'shapes',
    files: '.svg,image/svg+xml', addWord: 'Add cuts (SVG files)', add: async (files, tell, k = '') => { const r = await self.Designs.add(files, { tell, folder: self.Designs.is(k) ? k.slice(4) : '' }); return r.n + r.same; }, mine: () => OwnCuts.count(),
    empty: () => (OwnCuts.count() ? '' : 'Paper cuts are made only from your own designs, and there are none here yet. Add SVG files and every shape in them becomes a piece of paper.'),
    fix(o) { const s = Object.fromEntries(of(START).map(([n, v]) => [n, o && typeof o[n] === typeof v && (typeof v !== 'number' || Number.isFinite(o[n])) ? o[n] : v])); if (!Object.hasOwn(WAYS, s.way)) s.way = 'scatter'; if (!self.Designs.is(s.shapes)) s.shapes = 'own'; if (!Object.hasOwn(GROUNDS, s.ground)) s.ground = 'sheet'; if (!Dyes.known(PALETTES, 'archive', s.pal)) s.pal = 'Cutouts'; return s; },
    title: s => `Paper cuts, ${WAYS[s.way].name.toLowerCase()}`, sound: () => 'cornershop',
    groups: () => [{ key: 'way', name: 'Arrangement', options: of(WAYS).sort((x, y) => !!y[1].mine - !!x[1].mine).map(([k, v]) => [k, v.name]) }, ...(OwnCuts.count() ? [{ key: 'shapes', name: 'Cuts', options: OwnCuts.options() }] : []), { key: 'ground', name: 'Behind them', options: of(GROUNDS) }, { key: 'pal', name: 'Color', swatch: true, options: of(PALETTES).map(([k, v]) => [k, k, v]) }],
    toggles: s => [['own', 'Their own colors'], ...(WAYS[s.way].mine ? [] : [['work', 'Slice and blend them']]), ['auto', 'Change by itself']], knobs: () => [['many', 'How many'], ['size', 'Size'], ['edge', 'Torn to smooth'], ['lift', 'Shadow'], ['prints', 'Printed paper'], ['react', 'Follows sound'], ['speed', 'Speed']],
    set(s, k, v) { if (k === 'theme') { s.shapes = self.Designs.is(v) ? v : 'own'; s.seed = roll(); return; } s[k] = v; }, shuffle(s) { s.seed = roll(); },
    surprise(s) { s.way = any(ways); if (s.ground !== 'clear') s.ground = any(['sheet', 'sheet', 'blocks', 'bands']); s.pal = any(Object.keys(PALETTES)); s.own = Math.random() < .6; s.seed = roll(); s.many = some(25, 80); s.size = some(42, 62); s.edge = any([50, 50, some(5, 40), some(60, 95)]); },
    async show(s) { this.s = s; if (a.pal !== s.pal) a.palette(s.pal); a.react = s.react / 55; a.speed = Math.max(.15, (s.speed / 50) ** 1.3); await self.Designs.ready; const k = OwnCuts.sign(s.shapes, s.seed); if (k !== held) { const me = ++asked, m = await OwnCuts.of(s.shapes, s.seed); if (me !== asked) return; /* one came or went: it carries on from where it was */ const same = `${s.way} ${s.shapes} ${s.seed}`; if (held && deal === same && a.showing) a.stay = a.page % a.mine.designs.length; held = k; a.mine = m; } const t = this.s; deal = `${t.way} ${t.shapes} ${t.seed}`; a.set({ way: t.way, shapes: t.shapes, ground: t.ground, seed: t.seed, own: t.own, work: t.work, many: t.many / 100, size: 2 ** ((t.size - 50) / 40), edge: (t.edge - 50) / 50, lift: t.lift / 100, prints: t.prints / 100, mineAt: held }); },
    /** Whether one design is up at a time, and which. */
    alone: s => !!WAYS[s.way].mine && OwnCuts.count() > 0, get showing() { return a.showing; },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn() {}, grow: k => { a.near = Math.min(3, Math.max(.4, a.near * k)); }, turns: false,
    /* `over`: it lies on another picture, so whatever isn't paper stays clear */
    draw(dt, { over } = {}) { a.draw(over); }, due: () => a.time - autoAt > 16 && a.ear.since < .05, next(s) { autoAt = a.time; s.way = any(ways.filter(k => k !== s.way)); s.seed = roll(); }, free: () => a.free(),
  };
};
}
