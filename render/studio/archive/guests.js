/* The four sound machines as pictures on the stage. Each one's own page is
   opened out of sight, in its guest mode: no sound, no buttons, no clock of its
   own. The stage hands it what is playing and copies the picture it draws, so
   there is one Equations, not two.

     Pictures.equations(canvas, small)   // the same words as every engine in stage.js

   The names here are the machines' own, which the tests hold them to. */
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const tidy = (start, o) => Object.fromEntries(Object.entries(start).map(([k, v]) => [k, o && typeof o[k] === typeof v && (typeof v !== 'number' || Number.isFinite(o[k])) ? o[k] : v]));
/* paper, first and second ink, and the dark one */
const INKS = {
  Mustard: ['#ffcf1f', '#ff3b2f', '#1a7bff', '#1b1230'], Tomato: ['#ff5a36', '#fff1c9', '#ffd02e', '#2b0a1e'], Mint: ['#35c9b5', '#fff6d8', '#ff4f79', '#0f2533'], Cobalt: ['#4453ff', '#ffe14a', '#ff8fc4', '#0c0b33'],
  Lime: ['#d7ef3c', '#ff4fa0', '#ff9d2e', '#16240f'], Newsprint: ['#fff3dc', '#ff4d2e', '#0b63f6', '#151515'], Laundry: ['#ff9ecf', '#d4145a', '#008f8a', '#2a0f3a'], Ember: ['#ff7a1a', '#ffe9a8', '#e0127a', '#2a0638'],
  Paper: ['#f7efeb', '#7d5601', '#b7a998', '#1e1b19'], Harbor: ['#0f3d4c', '#f7b7a3', '#e8503a', '#fbeed7'], Night: ['#1b1230', '#ff4fa0', '#35c9b5', '#ffe14a'], Sky: ['#b9d8f2', '#f4f0d0', '#e2567a', '#1d2352'], Ink: ['#111111', '#f7f3ea', '#e0402b', '#fff8e8'], Plum: ['#2a0f3a', '#ff9ecf', '#00a89f', '#fff1c9'],
  Persimmon: ['#dce8d8', '#f2501e', '#1f4a7a', '#1a1a16'], Afterglow: ['#140329', '#b9ff2c', '#8d45ff', '#f4edff'], Glacier: ['#e4f0f4', '#0b6db3', '#ff6f4d', '#08202e'], Rust: ['#1a0f0a', '#dd5c2b', '#ebba74', '#fbeedd'], Candy: ['#ffd3e2', '#dd1068', '#0097b8', '#2b0a2e'],
};
const LOUD = {
  Siren: ['#ff2e1f', '#ffd21f', '#0a7cff', '#fff4dc', '#120a1c', '#ff8ad0'], Parrot: ['#00a878', '#ff5a36', '#ffe7b8', '#1c1c5c', '#ffb000', '#f7f7f0'], Copier: ['#111111', '#ffffff', '#111111', '#ff0040', '#ffffff', '#ffe600'], Bruise: ['#ff9ecf', '#c8102e', '#007f7a', '#ffe9a8', '#29104a', '#ffffff'], Acid: ['#e8ff3c', '#ff4a9e', '#141414', '#3a5bff', '#fff6e0', '#ff3b00'],
  Furnace: ['#ffb800', '#f03a17', '#5a0f24', '#ffe8c4', '#0c8f8f', '#101010'], Desert: ['#b7f0d0', '#0f4c5c', '#fb8b24', '#e36414', '#9a031e', '#fff8ea'], Arcade: ['#2b59ff', '#ffef5a', '#ff5d8f', '#0a0a2a', '#46e0c4', '#ffffff'], Poster: ['#f4e8d0', '#d62718', '#101820', '#f4e8d0', '#1d8a5b', '#ffc400'],
  Biscuit: ['#f6e7d2', '#e9b89a', '#8fb8a8', '#f3d6b8', '#33586b', '#fff8ec'], Moss: ['#dfe9df', '#7fa99b', '#f2c57c', '#efe3cf', '#c96f4a', '#20404a'], Shell: ['#f7d9d0', '#f2a48f', '#fbeedd', '#7f9fb8', '#d9e4e8', '#2f3f5c'],
  Persimmon: ['#dce8d8', '#f2501e', '#1a1a16', '#1f4a7a', '#f2a7bd', '#1d3248'], Afterglow: ['#140329', '#b9ff2c', '#f4edff', '#8d45ff', '#ff5fae', '#c199ff'], Glacier: ['#e4f0f4', '#0b6db3', '#08202e', '#ff6f4d', '#86c7d3', '#84483e'], Rust: ['#1a0f0a', '#dd5c2b', '#fbeedd', '#ebba74', '#4f8f8a', '#f3d4a9'], Candy: ['#ffd3e2', '#dd1068', '#2b0a2e', '#0097b8', '#ffcb33', '#165173'],
};
const CLOTH = {
  Rosewood: ['#2a0510', '#b51f45', '#ff7d5c', '#fff0ea', '#6fb7e8', '#ffc24a'], Carnival: ['#ffdbe5', '#f0452f', '#231634', '#009aa0', '#ffd433', '#ffffff'], Studio: ['#17130a', '#1746c4', '#c22a12', '#f4b400', '#f58fb0', '#fff3cf'], Reef: ['#08343c', '#0f7c86', '#ff6b4a', '#ffd9cc', '#ffb300', '#ffffff'],
  'Black and white': ['#ffffff', '#111111', '#ffffff', '#111111', '#ffffff', '#111111'], Shore: ['#10243f', '#1f5d8c', '#5fb0c9', '#d7f0ea', '#f6c66b', '#e8664a'], Dusk: ['#2b1a4a', '#6b2f8f', '#e0559a', '#ffb3a7', '#ffe9c9', '#3aa6a0'], Orchard: ['#1d2b1f', '#3f6b3a', '#a9b84a', '#f2e6b1', '#e2793a', '#7a2c1d'],
  Terracotta: ['#f7e7c4', '#e8a33d', '#c4502a', '#6d1f2c', '#264653', '#7fb7a6'], Neon: ['#0b0b12', '#ff3d6e', '#ffe14a', '#2ad1c4', '#3a4bff', '#f5f3ff'], Lilac: ['#e9e4f5', '#8c7ae6', '#40327a', '#f5a3c7', '#ffd27a', '#ffffff'], Lagoon: ['#001a1f', '#00545c', '#00a29a', '#9be8c9', '#fff6c7', '#ff8552'],
  Persimmon: ['#dce8d8', '#f2501e', '#f2a7bd', '#1a1a16', '#1f4a7a', '#1d3248'], Afterglow: ['#140329', '#b9ff2c', '#ff5fae', '#f4edff', '#8d45ff', '#c199ff'], Glacier: ['#e4f0f4', '#0b6db3', '#86c7d3', '#08202e', '#ff6f4d', '#84483e'], Rust: ['#1a0f0a', '#dd5c2b', '#4f8f8a', '#fbeedd', '#ebba74', '#f3d4a9'], Candy: ['#ffd3e2', '#dd1068', '#ffcb33', '#2b0a2e', '#0097b8', '#165173'],
  Billboard: ['#0f0f10', '#f0392b', '#efe9dc', '#3a22f2', '#cdf34a', '#ec93c4'], Schoolroom: ['#f3ead7', '#e8482c', '#17324d', '#f2b632', '#2f8f7f', '#f3a6a0'],
};
const TWISTS = { none: 'None', mirror: 'Mirror', hole: 'Black hole', bowl: 'Fishbowl', spin: 'Spin', dots: 'Newsprint', wrong: 'Wrong colors', melt: 'Melting', clones: 'Clones', neg: 'Negative', slice: 'Paper jam', tape: 'Drunk tape' };
const HARSH = ['slice', 'spin', 'hole', 'tape'], gentle = o => (calm ? Object.keys(o).filter(k => !HARSH.includes(k)) : Object.keys(o));

/* `picks`: each row of choices, the first one leading. `goes`: what a leading choice brings with it. */
const MACHINES = {
  equations: {
    name: 'Equations', dye: 'inks', colors: INKS, sound: { lorenz: 'swarm', pend: 'motor', logi: 'chip', bodies: 'sonar', mold: 'garden', chaos: 'ticks', cliff: 'tide', julia: 'acid' },
    start: { world: 'lorenz', pal: 'Mustard', twist: 'none', also: 'none', seed: 7, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, trail: 0, wild: calm ? 0 : 25 },
    picks: { world: ['Equation', { lorenz: 'Butterfly', pend: 'Pendulums', logi: 'Rabbits', bodies: 'Three bodies', mold: 'Mold', chaos: 'Dice', cliff: 'Ghost laundry', julia: 'Lightning' }], twist: ['Twist', TWISTS], also: ['And another', TWISTS] },
    goes: { lorenz: 'Mustard', pend: 'Tomato', logi: 'Mint', bodies: 'Cobalt', mold: 'Lime', chaos: 'Newsprint', cliff: 'Laundry', julia: 'Ember' },
    knobs: [['react', 'Follows sound'], ['speed', 'Speed'], ['trail', 'Trails'], ['wild', 'Unsteady']], toggles: [],
    shuffle: s => { s.seed = roll(); }, surprise: s => { s.twist = any(gentle(TWISTS)); s.also = Math.random() < .3 ? any(gentle(TWISTS)) : 'none'; s.trail = Math.random() < .3 ? some(40, 90) : 0; s.wild = calm ? 0 : some(0, 60); },
  },
  frequencies: {
    name: 'Frequencies', dye: 'inks', colors: INKS, sound: { drift: 'tones', build: 'motor', drop: 'acid', wreck: 'static', fall: 'tide' },
    start: { mood: 'drift', form: 'grid', finish: 'plain', pal: 'Paper', seed: 7, score: false, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, smoke: 70, chaos: 20 },
    picks: { mood: ['Mood', { drift: 'Drift', build: 'Build', drop: 'Drop', wreck: 'Wreck', fall: 'Fall' }], form: ['Arrangement', { grid: 'Grid', swarm: 'Swarm', flower: 'Flower', pile: 'Pile', ring: 'Ring', wires: 'Wires' }], finish: ['Finish', { plain: 'Plain', mirror: 'Mirror', dots: 'Newsprint', bowl: 'Fishbowl', melt: 'Melting', clones: 'Clones' }] },
    goes: { drift: 'Paper', build: 'Mint', drop: 'Mustard', wreck: 'Lime', fall: 'Plum' },
    knobs: [['react', 'Follows sound'], ['speed', 'Speed'], ['smoke', 'Smoke'], ['chaos', 'Chaos']], toggles: [['score', 'Show the score']],
    shuffle: s => { s.seed = roll(); }, surprise: s => { s.form = any(Object.keys(MACHINES.frequencies.picks.form[1])); s.finish = any(Object.keys(MACHINES.frequencies.picks.finish[1])); s.smoke = some(30, 100); s.chaos = some(10, 80); s.score = Math.random() < .2; },
  },
  critical: {
    name: 'Critical', dye: 'loud', colors: LOUD, sound: {}, fits: 'acid',
    start: { world: 'Ink', also: 'none', pal: 'Siren', seed: 7, words: false, fold: false, dots: false, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, chaos: calm ? 35 : 60 },
    picks: { world: ['Picture', { Ink: 'Ink', Swarm: 'Swarm', Eyes: 'Eyes', City: 'City', Mould: 'Mold', Drips: 'Drips', Words: 'Words', 'Op grid': 'Op grid', Automaton: 'Automaton', Blobs: 'Blobs', Soundwave: 'Soundwave', Kaleidoscope: 'Kaleidoscope' }], also: ['Cut with', null] },
    knobs: [['react', 'Follows sound'], ['speed', 'Speed'], ['chaos', 'Order to chaos']], toggles: [['words', 'Shout words'], ['fold', 'Fold'], ['dots', 'Newsprint']],
    shuffle: s => { s.seed = roll(); }, surprise: s => { s.also = Math.random() < .3 ? any(Object.keys(MACHINES.critical.picks.world[1])) : 'none'; s.chaos = calm ? some(20, 45) : some(20, 85); s.fold = Math.random() < .2; s.dots = Math.random() < .15; s.words = Math.random() < .25; },
  },
  loom: {
    name: 'Loom', kinds: { cloth: ['Weaves', 'Weave'], tile: ['Tiles', 'Tile'] }, /* tiles want to be bigger than threads */ arrive: (s, v) => { s.den = v === 'tile' ? 26 : 45; }, kind: k => (k === '3' || +k > 11 ? 'tile' : 'cloth'), dye: 'cloth', colors: CLOTH, sound: {}, fits: 'tones',
    start: { a: '0', b: '1', bx: 'mix', sym: '1', fin: 'none', pal: 'Rosewood', auto: false, react: calm ? 20 : 55, spd: calm ? 15 : 35, bm: 0, den: 45, wt: 50, warp: 0, trail: 0, spin: 50, zoom: 50, cyc: 0 },
    picks: { a: ['Weave', Object.fromEntries(['Weave', 'Rings', 'Waves', 'Tiles', 'Plate', 'Tunnel', 'Liquid', 'Seeds', 'Crystal', 'Voice', 'Knot', 'Contours', 'Poster', 'Pipes', 'Quilt blocks', 'Leaning squares', 'Stars and crosses', 'Scales', 'Cubes', 'Hexagon flowers', 'Stripes', 'Petals', 'Broken tiles', 'Maze', 'Big and small', 'Lanterns'].map((n, i) => [i + '', n]))], b: ['Mixed with', null], bx: ['How they mix', { mix: 'Fade', diff: 'Clash', mult: 'Shade', cut: 'Cut out' }], sym: ['Folds', { 1: 'None', 2: '2', 3: '3', 4: '4', 6: '6', 8: '8', 12: '12' }], fin: ['Finish', { none: 'Clean', grain: 'Grain', dots: 'Halftone', tufted: 'Tufted', mosaic: 'Mosaic' }] },
    knobs: [['react', 'Follows sound'], ['spd', 'Speed'], ['bm', 'Second weave'], ['den', 'Density'], ['wt', 'Weight'], ['warp', 'Warp'], ['trail', 'Trails'], ['spin', 'Spin'], ['zoom', 'Size'], ['cyc', 'Color drift']], toggles: [],
    shuffle: s => { s.b = any(Object.keys(MACHINES.loom.picks.a[1])); s.bx = any(['mix', 'diff', 'mult', 'cut']); s.bm = Math.random() < .5 ? some(25, 80) : 0; s.den = some(15, 75); s.wt = some(30, 70); s.warp = Math.random() < .4 ? some(10, 45) : 0; s.sym = any(['1', '1', '1', '2', '4', '6', '8']); },
    surprise: s => { MACHINES.loom.shuffle(s); s.fin = any(['none', 'none', 'grain', 'dots', 'tufted', 'mosaic']); s.trail = Math.random() < .3 ? some(30, 80) : 0; s.spin = calm ? 50 : some(40, 60); s.cyc = Math.random() < .3 ? some(5, 30) : 0; },
    /* the loom's own words for the same things */
    pass: s => ({ pic: { ...Object.fromEntries(['spd', 'bm', 'den', 'wt', 'warp', 'trail', 'cyc'].map(k => [k, s[k]])), a: +s.a, b: +s.b, bx: s.bx, sym: +s.sym, fin: s.fin, pal: CLOTH[s.pal], spin: s.spin * 2 - 100, zoom: 100 * 2 ** ((s.zoom - 50) / 25) } }),
  },
};
MACHINES.loom.picks.b[1] = MACHINES.loom.picks.a[1]; MACHINES.critical.picks.also[1] = { none: 'Nothing', ...MACHINES.critical.picks.world[1] };

/* the machine's page, out of sight but still able to draw */
const dice = s => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const open = (src, seed) => new Promise((ok, no) => {
  const f = Object.assign(document.createElement('iframe'), { title: '', tabIndex: -1 }); f.dataset.guest = ''; f.setAttribute('aria-hidden', 'true'); f.inert = true; f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:640px;border:0;visibility:hidden;pointer-events:none;z-index:-1'; f.src = src;
  const late = setTimeout(() => { f.remove(); no(Error('slow')); }, 30000), done = () => { clearTimeout(late); let g; try { g = f.contentWindow.guest; if (g && seed) f.contentWindow.Math.random = dice(seed); } catch (e) {} if (g) { g.leave = () => f.remove(); ok(g); } else { f.remove(); no(Error('no picture')); } }; f.onload = done; f.onerror = done; document.body.append(f);
});

function machine(id, canvas, small, seed) {
  const M = MACHINES[id], lead = Object.keys(M.picks)[0], names = Object.keys(M.picks[lead][1]), MOST = small ? 1100 : 1500; let guest = null, coming = null, scale = 1, size = [640, 640], shown = null, since = 0, asked = 0;
  const fit = () => { if (!guest) return; const [w, h] = size, k = Math.min(1, MOST / Math.max(w, h)) * scale; guest.w = Math.max(2, Math.round(w * k / 2) * 2); guest.h = Math.max(2, Math.round(h * k / 2) * 2); guest.resize(); };
  const steady = Steady();
  return {
    name: M.name, dye: M.dye, sets: M.colors, ear: new Ear(), turns: true, get canvas() { return shown || canvas; }, get want() { return size; },
    fix(o) { const s = tidy(M.start, o); for (const k in M.picks) if (!Object.hasOwn(M.picks[k][1], s[k])) s[k] = M.start[k]; if (!Dyes.known(M.colors, M.dye, s.pal)) s.pal = M.start.pal; for (const [k] of M.knobs) s[k] = Math.min(100, Math.max(0, s[k])); return s; },
    title: s => `${M.name}, ${M.picks[lead][1][s[lead]].toLowerCase()}`, sound: s => M.sound[s[lead]] || M.fits,
    groups: s => [...(M.kinds ? [{ key: 'kind', name: 'Kind', now: M.kind(s[lead]), options: Object.entries(M.kinds).map(([k, v]) => [k, v[0]]) }] : []), ...Object.entries(M.picks).map(([key, [name, of]]) => (M.kinds && key === lead ? { key, name: M.kinds[M.kind(s[lead])][1], options: Object.entries(of).filter(([k]) => M.kind(k) === M.kind(s[lead])) } : { key, name, options: Object.entries(of) })), { key: 'pal', name: 'Color', swatch: true, options: Object.entries(M.colors).map(([k, v]) => [k, k, v]) }],
    toggles: () => [...M.toggles, ['auto', 'Change by itself']], knobs: () => M.knobs,
    set(s, k, v) { if (k === 'kind' && M.kinds) { if (v === M.kind(s[lead])) return; k = lead; M.arrive?.(s, v); v = names.find(x => M.kind(x) === v && x !== '3'); } s[k] = v; if (k === lead && M.goes) s.pal = M.goes[v]; }, shuffle: s => M.shuffle(s),
    surprise(s) { s[lead] = any(names); M.shuffle(s); M.surprise(s); s.pal = any(Object.keys(M.colors)); s.auto = false; },
    async show(s) { const me = ++asked; if (!guest) { try { guest = await (coming ||= open(self.STAGE_MACHINES[id], seed)); } catch (e) { coming = null; throw e; } fit(); } if (me !== asked) return; guest.show(M.pass ? { react: s.react, ...M.pass(s) } : { ...s, ink: M.colors[s.pal] }); this.s = s; },
    resize(w, h) { if (w === size[0] && h === size[1]) return; size = [w, h]; fit(); }, hear(...x) { this.ear.hear(...x); }, bump() { guest?.bump(); }, again() {},
    turn(x, y) { guest?.turn(x / innerWidth, y / innerHeight); }, grow() {}, free() { asked++; guest?.leave(); guest = null; coming = null; },
    lighter() { if (scale < .55) return false; scale *= .85; fit(); return true; },
    draw(dt) { since += dt; if (!guest?.s) return; guest.draw(dt, this.ear); shown = steady.pass(guest.canvas, dt); }, due() { return since > 14 && this.ear.since < .05; },
    next(s) { since = 0; s[lead] = any(names.filter(k => k !== s[lead] && (!M.kinds || M.kind(k) === M.kind(s[lead])))); if (M.goes) s.pal = M.goes[s[lead]]; if ('seed' in s) s.seed = roll(); },
  };
}
for (const id in MACHINES) Pictures[id] = (canvas, small, seed) => machine(id, canvas, small, seed);
Pictures.MACHINES = MACHINES;
}
