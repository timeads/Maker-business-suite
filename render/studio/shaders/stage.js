/* The shaders as a picture on the stage, in the same words as every engine in
   archive/stage.js. Their own tab (archive/tab.js) is built from this too. */
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, of = Object.entries;
Pictures.shaders = (canvas, small, seed = roll()) => {
  const { PIECES, PALETTES, FOLDS } = Shaders, a = new Shaders(canvas, { seed, small }), KNOBS = ['bend', 'detail', 'shine', 'spread'], first = (k, n) => PIECES[k].knobs[n][1]; let autoAt = 0, hand = '', asked = 0, last = 0;
  const START = { piece: 'marble', pal: 'Agate', fold: 'none', theme: 'mix', seed: 7, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, zoom: 50, bend: 55, detail: 65, shine: 36, spread: 50 };
  const base = s => ({ ...START, ...Object.fromEntries(KNOBS.map(n => [n, first(s.piece, n)])) }), lead = (s, k) => { s.piece = k; s.pal = PIECES[k].palette; for (const n of KNOBS) s[n] = first(k, n); };
  return {
    name: 'Shaders', dye: 'systems', sets: PALETTES, canvas, ear: a.ear, credits: true, film: self.SCENE_CLIPS, turns: true, base,
    files: 'image/*,video/*', about: 'Photos and videos stay on this device. A long video is kept as three short moments.', add: (files, tell) => Cast.add(files, tell), mine: () => Cast.count(), clear: () => Cast.clear(),
    fix(o) { const k = Object.hasOwn(PIECES, o?.piece) ? o.piece : 'marble', from = { ...START, piece: k, pal: PIECES[k].palette, ...Object.fromEntries(KNOBS.map(n => [n, first(k, n)])) }, s = Object.fromEntries(of(from).map(([n, v]) => [n, o && typeof o[n] === typeof v && (typeof v !== 'number' || Number.isFinite(o[n])) ? o[n] : v])); s.piece = k; if (!Object.hasOwn(FOLDS, s.fold)) s.fold = 'none'; if (!Cast.THEMES[s.theme] && s.theme !== 'own') s.theme = 'mix'; if (!Dyes.known(PALETTES, 'systems', s.pal)) s.pal = PIECES[k].palette; return s; },
    title: s => PIECES[s.piece].name + (s.fold === 'none' ? '' : ', mirrored'), sound: s => PIECES[s.piece].sounds,
    groups: s => [{ key: 'piece', name: 'Shader', options: of(PIECES).map(([k, v]) => [k, v.name]) }, ...(PIECES[s.piece].pictures ? [{ key: 'theme', name: 'Pictures', options: [...of(Cast.THEMES), ...(Cast.count() ? [['own', `Yours (${Cast.count()})`]] : [])] }] : []), { key: 'fold', name: 'Mirror', options: of(FOLDS) }, { key: 'pal', name: 'Color', swatch: true, options: of(PALETTES).map(([k, v]) => [k, k, v]) }],
    toggles: () => [['auto', 'Change by itself']], knobs: s => [...KNOBS.map(n => [n, PIECES[s.piece].knobs[n][0]]), ['speed', 'Speed'], ['zoom', 'Size'], ['react', 'Follows sound']],
    /* a new piece brings its own colors and settings; a person's own pictures bring the piece that shows them */
    set(s, k, v) { if (k === 'piece') return lead(s, v); s[k] = k === 'theme' && v === 'mixed' ? 'mix' : v; if (k === 'theme') { if (!PIECES[s.piece].pictures) lead(s, 'melt'); s.seed = roll(); } }, shuffle(s) { s.seed = roll(); },
    surprise(s) { lead(s, any(Object.keys(PIECES).filter(k => k !== s.piece))); if (Math.random() < .55) s.pal = any(Object.keys(PALETTES)); s.fold = Math.random() < .72 ? 'none' : any(Object.keys(FOLDS)); s.theme = Cast.count() ? 'own' : any(Object.keys(Cast.THEMES)); s.seed = roll(); for (const n of KNOBS) s[n] = Math.min(95, Math.max(5, s[n] + some(-22, 22))); s.zoom = some(38, 62); s.speed = calm ? 25 : some(35, 65); },
    async show(s) {
      this.s = s; const me = ++asked, turn = () => { if (a.pal !== s.pal) a.palette(s.pal); if (last !== s.seed) { last = s.seed; a.again(s.seed); autoAt = a.time; } a.fold = s.fold; for (const n of KNOBS) a.k[n] = s[n] / 100; a.speed = Math.max(.08, (s.speed / 50) ** 1.4); a.react = s.react / 55; a.zoom = 2 ** ((s.zoom - 50) / 24); };
      if (a.name === s.piece && a.want === s.piece) turn(); else { await a.piece(s.piece); if (me !== asked) return; turn(); }
      if (!PIECES[s.piece].pictures) return; const h = s.theme + s.seed + (s.theme === 'own' ? Cast.count() : ''); if (h === hand) return; hand = h; try { const l = await Cast.deal(s.theme, s.seed, small); if (hand === h) a.cast(l); } catch (e) { if (hand === h) hand = ''; throw e; }
    },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn: (x, y) => a.move(x, y), grow: k => { a.near = Math.min(6, Math.max(.25, a.near * k)); }, draw() { a.draw(); },
    due: () => a.time - autoAt > 18 && a.ear.since < .05, next(s) { autoAt = a.time; lead(s, any(Object.keys(PIECES).filter(k => k !== s.piece && !PIECES[k].pictures))); }, free: () => a.free(),
  };
};
}
