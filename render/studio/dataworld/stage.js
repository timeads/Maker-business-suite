/* The dataworld as a picture on the stage, in the same words as every engine in
   archive/stage.js. */
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, of = Object.entries;
/* what can be scanned: things with an outline, from the Archive */
const LATER = self.ARCHIVE_PICTURES.later, THEMES = { heads: LATER.heads, figures: LATER.figures, bones: LATER.bones, masks: LATER.masks, animals: 'Animals', birds: 'Birds', shells: 'Shells and coral', insects: 'Beetles and moths', flowers: 'Wildflowers' };
const scans = new Map();
async function scan(theme, seed, small) {
  let image = null, id = ''; if (theme === 'own') { await Cast.ready; const l = Cast.own; if (l.length) { const o = l[seed % l.length]; id = 'own' + seed % l.length + l.length; image = o.cols > 1 ? Object.assign(document.createElement('canvas'), { width: o.w, height: o.h }) : o.image; if (o.cols > 1) image.getContext('2d').drawImage(o.image, 0, 0, o.w, o.h, 0, 0, o.w, o.h); } }
  if (!image) { const t = THEMES[theme] ? theme : 'heads', l = self.ARCHIVE_PICTURES.filter(p => p.kind === 'cut' && p.theme === t && p.w / p.h < 2.2 && p.h / p.w < 2.6), p = l[seed % l.length]; id = p.id; if (!scans.has(id + small)) image = (await Archive.load([p]))[0].image; }
  const key = id + small; if (!scans.has(key)) { if (scans.size > 12) scans.delete(scans.keys().next().value); scans.set(key, Dataworld.scan(image, small ? 104 : 168)); } return scans.get(key);
}
Pictures.dataworld = (canvas, small, seed = roll()) => {
  const { PALETTES, WORLDS, WORDS, CUTS } = Dataworld, a = new Dataworld(canvas, { seed, small }); let autoAt = 0, sown = 0, asked = 0;
  const START = { world: 'road', cut: 'views', theme: 'heads', word: 'echo', pal: 'Night signal', seed: 7, words: true, auto: false, react: calm ? 20 : 55, speed: calm ? 20 : 50, dense: 60, glow: 50, blur: 45, slip: calm ? 10 : 45 };
  return {
    name: 'Dataworld', dye: 'archive', sets: PALETTES, canvas, ear: a.ear, base: () => START, credits: true,
    files: 'image/*,video/*', add: (files, tell) => Cast.add(files, tell), mine: () => Cast.count(), clear: () => Cast.clear(),
    fix(o) { const s = Object.fromEntries(of(START).map(([n, v]) => [n, o && typeof o[n] === typeof v && (typeof v !== 'number' || Number.isFinite(o[n])) ? o[n] : v])); if (!Object.hasOwn(WORLDS, s.world)) s.world = 'road'; if (!Object.hasOwn(CUTS, s.cut)) s.cut = 'views'; if (!Object.hasOwn(THEMES, s.theme) && s.theme !== 'own') s.theme = 'heads'; if (!Dyes.known(PALETTES, 'archive', s.pal)) s.pal = 'Night signal'; s.word = s.word.slice(0, 24); return s; },
    title: s => `Dataworld, ${WORLDS[s.world].name.toLowerCase()}`, sound: () => 'motorway',
    get write() { return this.s && WORLDS[this.s.world].page ? 'word' : ''; }, other(s) { s.word = any(Object.keys(WORDS).filter(w => w !== s.word)); },
    groups: s => [{ key: 'world', name: 'Place', options: of(WORLDS).map(([k, v]) => [k, v.name]) }, ...(WORLDS[s.world].pictures || s.cut === 'worlds' ? [{ key: 'theme', name: 'What is scanned', options: [...of(THEMES), ...(Cast.count() ? [['own', `Yours (${Cast.count()})`]] : [])] }] : []), { key: 'cut', name: 'Cuts on the beat', options: of(CUTS) }, { key: 'pal', name: 'Color', swatch: true, options: of(PALETTES).map(([k, v]) => [k, k, v]) }],
    toggles: () => [['words', 'Small print'], ['auto', 'Change by itself']], knobs: () => [['glow', 'Glow'], ['blur', 'Out of focus'], ['slip', 'Interference'], ['dense', 'How many points'], ['speed', 'Speed'], ['react', 'Follows sound']],
    set(s, k, v) { s[k] = k === 'theme' && v === 'mixed' ? 'heads' : v; if (k === 'theme') { s.seed = roll(); if (!WORLDS[s.world].pictures) s.world = 'relic'; } if (k === 'world' && s.cut === 'worlds') s.cut = 'views'; }, shuffle(s) { s.seed = roll(); },
    surprise(s) { s.world = any(Object.keys(WORLDS)); s.cut = any(['views', 'views', 'views', 'worlds']); s.theme = Cast.count() && Math.random() < .4 ? 'own' : any(Object.keys(THEMES)); s.word = any(Object.keys(WORDS)); s.pal = Math.random() < .4 ? 'Night signal' : any(Object.keys(PALETTES)); s.seed = roll(); s.glow = some(35, 70); s.blur = some(25, 70); s.slip = calm ? 10 : some(25, 70); },
    async show(s) {
      const me = ++asked; this.s = s; if (a.pal !== s.pal) a.palette(s.pal); a.react = s.react / 55; a.speed = Math.max(.12, (s.speed / 50) ** 1.3); Object.assign(a.k, { glow: s.glow / 50 * .5, blur: s.blur / 50 * .5, slip: s.slip / 50 * .5, dense: s.dense / 100, words: s.words }); a.word = s.word.trim() || 'echo'; if (a.cut !== s.cut) { a.cut = s.cut; a.now = s.world; a.word2 = ''; }
      const need = s.world === 'relic' || s.cut === 'worlds', got = need ? await scan(s.theme, s.seed, small).catch(e => { if (s.world === 'relic') throw e; return null; }) : undefined; if (me !== asked) return; try { await document.fonts?.load('66px VT323'); } catch (e) {}
      if (me !== asked) return; if (sown !== s.seed) { sown = s.seed; a.again(s.seed); } if (a.name !== s.world) { a.view = 0; a.at = a.time; a.now = s.world; } await a.world(s.world, got);
    },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn() {}, grow: k => { a.near = Math.min(3, Math.max(.4, a.near * k)); },
    draw(dt, { live } = {}) { a.draw(live !== false); }, due: () => a.time - autoAt > 20 && a.ear.since < .05, next(s) { autoAt = a.time; s.world = any(Object.keys(WORLDS).filter(k => k !== s.world)); s.seed = roll(); s.word = any(Object.keys(WORDS)); }, free: () => a.free(),
  };
};
}
