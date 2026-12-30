/* Blocks and Flash as pictures on the stage, in the same words as every engine in
   archive/stage.js. Their own tabs (archive/tab.js) are built from these too, so
   there is one list of what each can do. Flash is held under three flashes a second
   by Steady; only its own tab can turn that off, with `full`. */
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const tidy = (start, o) => Object.fromEntries(Object.entries(start).map(([k, v]) => [k, o && typeof o[k] === typeof v && (typeof v !== 'number' || Number.isFinite(o[k])) ? o[k] : v])), colors = P => ({ key: 'pal', name: 'Color', swatch: true, options: Object.entries(P).map(([k, v]) => [k, k, v]) }), of = o => Object.entries(o);
const themes = () => ({ key: 'theme', name: 'Pictures', options: [...of(Cast.THEMES), ...(Cast.count() ? [['own', `Yours (${Cast.count()})`]] : [])] });
/* what both share: a hand of pictures, dealt again only when it has to be, and a person's own */
const hand = (a, small, s0 = { hand: '', asked: 0 }) => async s => { const h = s.theme + s.seed + (s.theme === 'own' ? Cast.count() : ''); if (h === s0.hand) return false; const me = ++s0.asked; const l = await Cast.deal(s.theme, s.seed, small); if (me !== s0.asked) return false; s0.hand = h; a.again(s.seed); a.cast(l); return true; };
const mine = { files: 'image/*,video/*', about: 'Photos and videos stay on this device. A long video is kept as three short moments.', add: (files, tell) => Cast.add(files, tell), mine: () => Cast.count(), clear: () => Cast.clear() };

Pictures.blocks = (canvas, small, seed = roll()) => {
  const { PALETTES, SHAPES, VIEWS, FAULTS, BEST } = Blocks, a = new Blocks(canvas, { seed, small }), deal = hand(a, small); let autoAt = 0;
  const START = { shape: 'block', view: 'swing', theme: 'mix', fault: 'mixed', pal: 'Concrete', seed: 7, wire: true, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, cuts: calm ? 15 : 60, thick: 40, fine: 50, real: 100, zoom: 50 };
  return {
    name: 'Blocks', dye: 'archive', sets: PALETTES, canvas, ear: a.ear, credits: true, film: self.SCENE_CLIPS, turns: true, ...mine,
    fix(o) { const s = tidy(START, o); if (!SHAPES[s.shape]) s.shape = 'block'; if (!VIEWS[s.view]) s.view = BEST[s.shape]; if (!FAULTS[s.fault]) s.fault = 'mixed'; if (!Cast.THEMES[s.theme] && s.theme !== 'own') s.theme = 'mix'; if (!Dyes.known(PALETTES, 'archive', s.pal)) s.pal = 'Concrete'; return s; },
    title: s => `${SHAPES[s.shape]}, ${(Cast.THEMES[s.theme] || 'your pictures').toLowerCase()}`, sound: s => ({ block: 'motor', slabs: 'ticks', cubes: 'chip', city: 'rumble', stairs: 'clockwork', tower: 'tide', hall: 'swarm' })[s.shape],
    groups: s => [{ key: 'shape', name: 'Shape', options: of(SHAPES) }, themes(), ...(s.shape === 'cubes' || s.shape === 'hall' ? [] : [{ key: 'view', name: 'Seen from', options: of(VIEWS) }]), { key: 'fault', name: 'Treatment', options: of(FAULTS) }, colors(PALETTES)],
    toggles: () => [['wire', 'Wire boxes'], ['auto', 'Change by itself']],
    knobs: s => [['react', 'Follows sound'], ['speed', 'Speed'], ['cuts', 'Cuts'], ...(s.shape === 'hall' ? [] : [['thick', s.shape === 'city' ? 'Height' : s.shape === 'slabs' ? 'Gaps' : 'Depth']]), ...(s.shape === 'block' || s.shape === 'hall' ? [] : [['fine', 'Pieces']]), ['real', 'Real colors'], ['zoom', 'Size']],
    set(s, k, v) { s[k] = k === 'theme' && v === 'mixed' ? 'mix' : v; if (k === 'shape') s.view = BEST[v]; if (k === 'theme') s.seed = roll(); }, shuffle(s) { s.seed = roll(); },
    surprise(s) { s.shape = any(Object.keys(SHAPES)); s.view = Math.random() < .6 ? BEST[s.shape] : any(Object.keys(VIEWS)); s.theme = any([...Object.keys(Cast.THEMES), 'mix', 'cloth', 'films', ...(Cast.count() > 2 ? ['own', 'own', 'own'] : [])]); s.fault = Math.random() < .6 ? 'mixed' : any(Object.keys(FAULTS)); s.pal = any(Object.keys(PALETTES)); s.seed = roll(); s.thick = some(20, 80); s.fine = some(20, 80); s.cuts = calm ? 15 : some(35, 80); s.real = Math.random() < .75 ? 100 : some(0, 60); s.speed = calm ? 25 : some(35, 65); },
    async show(s) { this.s = s; if (a.pal !== s.pal) a.palette(s.pal); if (a.shape !== s.shape) { a.shape = s.shape; a.hand[0] = a.hand[1] = 0; a.nook = a.nookNow = null; } a.view = s.view; if (a.fault !== s.fault) { a.fault = s.fault; if (a.shot) a.cutTo(); } a.wire = s.wire; a.react = s.react / 55; a.speed = Math.max(.1, (s.speed / 50) ** 1.4); a.cuts = s.cuts / 100; a.thick = s.thick / 100; a.fine = s.fine / 100; a.real = s.real / 100; if (this.size !== s.zoom) { this.size = s.zoom; a.zoom = 2 ** ((s.zoom - 50) / 40); } if (await deal(s)) autoAt = a.time; },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn: (x, y) => a.turn(x, y), grow: k => a.grow(k), draw(dt) { a.draw(dt); }, due: () => a.time - autoAt > 16 && a.ear.since < .05, next(s) { autoAt = a.time; s.shape = any(Object.keys(SHAPES).filter(k => k !== s.shape)); s.view = BEST[s.shape]; }, free: () => a.free(),
  };
};

Pictures.flash = (canvas, small, seed = roll()) => {
  const { PALETTES, MOTIONS, UNDERS, FOLDS } = Flash, a = new Flash(canvas, { seed, small }), deal = hand(a, small), steady = Steady({ blocks: true }); let autoAt = 0, last = 0, shown = canvas;
  const START = { motion: 'bounce', under: 'blocks', theme: 'mix', fold: 'none', pal: 'Broken TV', seed: 7, line: true, words: false, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, many: 40, wide: 40, gap: 20, fine: 50, hold: 55, damage: calm ? 15 : 50, flash: calm ? 0 : 30 };
  const letters = document.fonts?.load('44px VT323').catch(() => {});
  return {
    name: 'Flash', dye: 'loud', sets: PALETTES, get canvas() { return shown; }, full: false, ear: a.ear, credits: true, film: self.SCENE_CLIPS, ...mine,
    fix(o) { const s = tidy(START, o); if (!MOTIONS[s.motion]) s.motion = 'bounce'; if (!UNDERS[s.under]) s.under = 'blocks'; if (!FOLDS[s.fold]) s.fold = 'none'; if (!Cast.THEMES[s.theme] && s.theme !== 'own') s.theme = 'mix'; if (!Dyes.known(PALETTES, 'loud', s.pal)) s.pal = 'Broken TV'; return s; },
    title: s => `${MOTIONS[s.motion]} over ${UNDERS[s.under].toLowerCase()}`, sound: s => ({ bounce: 'motor', arms: 'swarm', rope: 'tide', web: 'chip', orbit: 'acid', sweep: 'static', swarm: 'rumble' })[s.motion],
    groups: s => [{ key: 'motion', name: 'Movement', options: of(MOTIONS) }, { key: 'under', name: 'Underneath', options: of(UNDERS) }, ...(s.under === 'picture' ? [themes()] : []), { key: 'fold', name: 'Mirror', options: of(FOLDS) }, colors(PALETTES)],
    toggles: () => [['line', 'Sound line'], ['words', 'Numbers'], ['auto', 'Change by itself']],
    knobs: () => [['react', 'Follows sound'], ['speed', 'Speed'], ['many', 'Pieces'], ['wide', 'Thickness'], ['gap', 'Stripe width'], ['fine', 'Fine grain'], ['hold', 'Marks stay'], ['damage', 'Damage'], ['flash', 'Flashes']],
    set(s, k, v) { s[k] = k === 'theme' && v === 'mixed' ? 'mix' : v; if (k === 'theme') { s.seed = roll(); s.under = 'picture'; } }, shuffle(s) { s.seed = roll(); },
    surprise(s) { s.motion = any(Object.keys(MOTIONS)); s.under = any(Object.keys(UNDERS)); s.theme = any([...Object.keys(Cast.THEMES), ...(Cast.count() ? ['own', 'own', 'own', 'own'] : [])]); s.fold = Math.random() < .6 ? 'none' : any(Object.keys(FOLDS)); s.pal = Math.random() < .3 ? 'Broken TV' : any(Object.keys(PALETTES)); s.seed = roll(); s.many = some(15, 75); s.wide = some(10, 75); s.gap = some(0, 50); s.fine = some(25, 80); s.hold = some(40, 80); s.damage = calm ? 15 : some(20, 75); },
    /* the pictures are only fetched for a look that has them in it */
    async show(s) { this.s = s; if (a.pal !== s.pal) { a.palette(s.pal); a.clean = true; } if (a.under !== s.under) { a.under = s.under; a.clean = true; } a.motion = s.motion; a.fold = s.fold; a.line = s.line; a.words = s.words; a.react = s.react / 55; a.speed = Math.max(.1, (s.speed / 50) ** 1.3); for (const k of ['many', 'wide', 'gap', 'fine', 'hold', 'damage', 'flash']) a[k] = s[k] / 100; await letters; if (s.under === 'picture') { if (await deal(s)) autoAt = a.time; } else if (last !== s.seed) { a.again(s.seed); autoAt = a.time; } last = s.seed; },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn: (x, y) => a.turn(x, y), draw(dt) { a.draw(dt); shown = this.full ? canvas : steady.pass(canvas, dt); }, due: () => a.time - autoAt > 14 && a.ear.since < .05, next(s) { autoAt = a.time; s.motion = any(Object.keys(MOTIONS).filter(k => k !== s.motion)); }, free: () => a.free(),
  };
};
}
