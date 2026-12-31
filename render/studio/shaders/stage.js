/* The shaders as a picture on the stage, in the same words as every engine in
   archive/stage.js. Their own tab (archive/tab.js) is built from this too. */
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, of = Object.entries;
const { PIECES, PALETTES, FOLDS, HOWS } = Shaders, KNOBS = ['bend', 'detail', 'shine', 'spread'], first = (k, n) => PIECES[k].knobs[n][1];
const START = { piece: 'marble', pal: 'Agate', fold: 'none', theme: 'mix', seed: 7, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, zoom: 50, bend: 55, detail: 65, shine: 36, spread: 50 };
const base = s => ({ ...START, ...Object.fromEntries(KNOBS.map(n => [n, first(s.piece, n)])) }), lead = (s, k) => { s.piece = k; s.pal = PIECES[k].palette; for (const n of KNOBS) s[n] = first(k, n); };
/* the gradients are pieces like the rest, on a list of their own */
const kind = s => (PIECES[s.piece].gradient ? 'gradient' : 'shader'), kin = k => Object.keys(PIECES).filter(x => kind({ piece: x }) === k);
const fix = o => { const k = Object.hasOwn(PIECES, o?.piece) ? o.piece : 'marble', from = { ...START, piece: k, pal: PIECES[k].palette, ...Object.fromEntries(KNOBS.map(n => [n, first(k, n)])) }, s = Object.fromEntries(of(from).map(([n, v]) => [n, o && typeof o[n] === typeof v && (typeof v !== 'number' || Number.isFinite(o[n])) ? o[n] : v])); s.piece = k; if (!Object.hasOwn(FOLDS, s.fold)) s.fold = 'none'; if (!Cast.THEMES[s.theme] && s.theme !== 'own') s.theme = 'mix'; if (!Dyes.known(PALETTES, 'systems', s.pal)) s.pal = PIECES[k].palette; return s; };
Pictures.shaders = (canvas, small, seed = roll()) => {
  const a = new Shaders(canvas, { seed, small }); let autoAt = 0, hand = '', asked = 0, last = 0;
  return {
    raw: a, name: 'Shaders', dye: 'systems', sets: PALETTES, canvas, ear: a.ear, credits: true, film: self.SCENE_CLIPS, turns: true, base,
    files: 'image/*,video/*', about: 'Photos and videos stay on this device. A long video is kept as three short moments.', add: (files, tell) => Cast.add(files, tell), mine: () => Cast.count(), clear: () => Cast.clear(),
    fix,
    title: s => PIECES[s.piece].name + (s.fold === 'none' ? '' : ', mirrored'), sound: s => PIECES[s.piece].sounds,
    groups: s => [{ key: 'kind', name: 'Kind', now: kind(s), options: [['shader', 'Shaders'], ['gradient', 'Gradients']] }, { key: 'piece', name: kind(s) === 'gradient' ? 'Gradient' : 'Shader', options: of(PIECES).filter(([k]) => kind({ piece: k }) === kind(s)).map(([k, v]) => [k, v.name]) }, ...(PIECES[s.piece].pictures ? [{ key: 'theme', name: 'Pictures', options: [...of(Cast.THEMES), ...(Cast.count() ? [['own', `Yours (${Cast.count()})`]] : [])] }] : []), { key: 'fold', name: 'Mirror', options: of(FOLDS) }, { key: 'pal', name: 'Color', swatch: true, options: of(PALETTES).map(([k, v]) => [k, k, v]) }],
    toggles: () => [['auto', 'Change by itself']], knobs: s => [...KNOBS.map(n => [n, PIECES[s.piece].knobs[n][0]]), ['speed', 'Speed'], ['zoom', 'Size'], ['react', 'Follows sound']],
    /* a new piece brings its own colors and settings; a person's own pictures bring the piece that shows them */
    set(s, k, v) { if (k === 'kind') return v === kind(s) ? undefined : lead(s, kin(v)[0]); if (k === 'piece') return lead(s, v); s[k] = k === 'theme' && v === 'mixed' ? 'mix' : v; if (k === 'theme') { if (!PIECES[s.piece].pictures) lead(s, 'melt'); s.seed = roll(); } }, shuffle(s) { s.seed = roll(); },
    surprise(s) { lead(s, any(kin(kind(s)).filter(k => k !== s.piece))); if (Math.random() < .55) s.pal = any(Object.keys(PALETTES)); s.fold = Math.random() < .72 ? 'none' : any(Object.keys(FOLDS)); s.theme = Cast.count() ? 'own' : any(Object.keys(Cast.THEMES)); s.seed = roll(); for (const n of KNOBS) s[n] = Math.min(95, Math.max(5, s[n] + some(-22, 22))); s.zoom = some(38, 62); s.speed = calm ? 25 : some(35, 65); },
    async show(s) {
      this.s = s; const me = ++asked, turn = () => { if (a.pal !== s.pal) a.palette(s.pal); if (last !== s.seed) { last = s.seed; a.again(s.seed); autoAt = a.time; } a.fold = s.fold; for (const n of KNOBS) a.k[n] = s[n] / 100; a.speed = Math.max(.08, (s.speed / 50) ** 1.4); a.react = s.react / 55; a.zoom = 2 ** ((s.zoom - 50) / 24); };
      if (a.name === s.piece && a.want === s.piece) turn(); else { await a.piece(s.piece); if (me !== asked) return; turn(); }
      if (this.bare || !PIECES[s.piece].pictures) return; const h = s.theme + s.seed + (s.theme === 'own' ? Cast.count() : ''); if (h === hand) return; hand = h; try { const l = await Cast.deal(s.theme, s.seed, small); if (hand === h) a.cast(l); } catch (e) { if (hand === h) hand = ''; throw e; }
    },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn: (x, y) => a.move(x, y), grow: k => { a.near = Math.min(6, Math.max(.25, a.near * k)); }, draw() { a.draw(); },
    due: () => a.time - autoAt > 18 && a.ear.since < .05, next(s) { autoAt = a.time; lead(s, any(kin(kind(s)).filter(k => k !== s.piece && !PIECES[k].pictures))); }, free: () => a.free(),
  };
};
/* the gradients alone, as a picture or a layer on top */
Pictures.gradients = (canvas, small, seed) => {
  const p = Pictures.shaders(canvas, small, seed), { groups } = p, only = o => fix({ ...o, piece: PIECES[o?.piece]?.gradient ? o.piece : 'mesh' });
  return Object.assign(p, { name: 'Gradients', fix: only, add: null, credits: false, groups: s => groups(s).filter(g => g.key !== 'kind') });
};
/* a shader laid over whatever picture is up: it is handed that picture and gives it back changed.
   The same settings as above, with whether it is on, how it meets the picture (`how`) and how much */
const VEIL = { on: false, how: 'bend', amount: 60 };
self.Veil = {
  HOWS, START: { ...VEIL, ...START }, fix(o) { const s = { on: !!o?.on, how: Object.hasOwn(HOWS, o?.how) ? o.how : 'bend', amount: Number.isFinite(o?.amount) ? Math.min(100, Math.max(0, o.amount)) : 60, ...fix(o) }; delete s.theme; return s; },
  /* a change, in a film's words */
  words(k, v, s) { return k === 'on' ? `Shader ${v ? 'on' : 'off'}` : k === 'piece' ? `Shader to ${PIECES[v]?.name.toLowerCase() || v}` : k === 'how' ? `Shader ${(HOWS[v] || '').toLowerCase()}` : k === 'amount' ? `Shader strength to ${Math.round(v)}` : k === 'fold' ? 'Shader mirrored' : k === 'pal' ? 'Shader colors' : `Shader, ${(PIECES[s?.piece]?.knobs[k]?.[0] || k).toLowerCase()} to ${typeof v === 'number' ? Math.round(v) : v}`; },
};
Pictures.veil = (canvas, small, seed) => {
  const p = Pictures.shaders(canvas, small, seed), { set, groups, knobs, surprise, show, draw } = p, raw = p.raw; p.bare = true;
  return Object.assign(p, {
    name: 'Shader', fix: Veil.fix, base: s => ({ ...VEIL, ...base(s) }), add: null, credits: false,
    groups: s => { const [sort, piece, ...rest] = groups(s).filter(g => g.key !== 'theme'); return [sort, piece, { key: 'how', name: 'What it does to the picture', options: Object.entries(HOWS) }, ...rest]; }, knobs: s => [['amount', 'Strength'], ...knobs(s)],
    /* the melted one is the picture itself, melted, so it takes its place */
    set(s, k, v) { const was = s.piece, sort = kind(s); set(s, k, v); if (kind(s) !== sort) { s.how = sort === 'shader' ? 'color' : 'bend'; s.amount = sort === 'shader' ? 80 : 60; } else if (k === 'piece' && v === 'melt') { s.how = 'cover'; s.amount = 100; } else if (k === 'piece' && was === 'melt') { s.how = 'bend'; s.amount = 60; } },
    surprise(s) { surprise(s); s.how = s.piece === 'melt' ? 'cover' : any(Object.keys(HOWS).filter(h => h !== 'cover' && (h !== 'bend' || kind(s) === 'shader'))); s.amount = s.piece === 'melt' ? 100 : some(45, 85); },
    /** `under`: a canvas the size of this one. */
    over(under, s) { raw.draw(under, s.how, s.amount / 100); return p.canvas; },
  });
};
}
