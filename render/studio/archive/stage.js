/* The picture side of the stage: its own four engines (guests.js adds the four sound machines) behind one set of words, so the
   page can switch between them, and write any picture down as a few numbers.

     const p = Pictures.archive(canvas, small, seed);  // made once, when first asked for. The same seed makes the same picture
     await p.show(state);                               // `state` is plain data: keep it, bring it back
     p.hear(L, R, rate, dt); p.draw(dt, { live, tall, screen });
     p.groups(state), p.knobs(state), p.toggles(state)  // what a person can turn, for the page to draw */
self.Pictures = (() => {
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), named = o => Object.entries(o).map(([k, v]) => [k, v.name || v]), calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const colors = (o, of) => ({ key: 'pal', name: 'Color', swatch: true, options: Object.entries(o).map(([k, v]) => [k, k, of(v)]) });
/* numbers and names from outside are only used where this list has a place for them */
const tidy = (start, o) => Object.fromEntries(Object.entries(start).map(([k, v]) => [k, o && typeof o[k] === typeof v && (typeof v !== 'number' || Number.isFinite(o[k])) ? o[k] : v]));

function archive(canvas, small, seed = roll()) {
  const { LOOKS, THEMES, PALETTES } = Archive, kind = k => (Archive.COLLAGES.includes(k) ? 'cut' : 'film'), a = new Archive(canvas, { seed, size: small ? 640 : 900 }); let own = [], db = null, shown = '', asked = 0, autoAt = 0;
  const START = { look: 'collage', theme: 'mixed', pal: 'Night', seed: 7, words: true, auto: false, react: calm ? 20 : 55, speed: calm ? 25 : 50, dense: 100, natural: 50, grain: 50, tape: calm ? 0 : 35 };
  const store = (mode, f) => new Promise((ok, no) => { if (!db) return no(); const t = db.transaction('own', mode), r = f(t.objectStore('own')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = no; });
  const take = async (files, save) => { let n = 0; for (const f of files) try { own.push(await Archive.own(f, (f.name || '').replace(/\.\w+$/, '').slice(0, 80))); n++; if (save) store('readwrite', s => s.add(f)).catch(() => {}); } catch (e) {} own = own.slice(-24); return n; };
  /* the same store as the Archive page, so pictures added in either are in both */
  const ready = new Promise(ok => { try { const r = indexedDB.open('unwell-archive', 1); r.onupgradeneeded = () => r.result.createObjectStore('own', { autoIncrement: true }); r.onerror = e => { e.preventDefault(); ok(); }; r.onsuccess = async () => { db = r.result; try { await take(await store('readonly', s => s.getAll()), false); } catch (e) {} ok(); }; } catch (e) { ok(); } });
  return {
    name: 'Archive', dye: 'archive', sets: PALETTES, canvas, ear: a.ear, credits: true,
    fix(o) { const s = tidy(START, o); if (!LOOKS[s.look]) s.look = 'collage'; if (!THEMES[s.theme] && s.theme !== 'own') s.theme = 'mixed'; if (!Dyes.known(PALETTES, 'archive', s.pal)) s.pal = LOOKS[s.look].palette; return s; },
    title: s => `${LOOKS[s.look].name}, ${(THEMES[s.theme] || 'your pictures').toLowerCase()}`, sound: s => LOOKS[s.look].sounds[0],
    groups: s => [{ key: 'kind', name: 'Kind', now: kind(s.look), options: [['cut', 'Collages'], ['film', 'Film and glitch']] }, { key: 'look', name: kind(s.look) === 'cut' ? 'Collage' : 'Look', options: named(LOOKS).filter(([k]) => kind(k) === kind(s.look)) }, { key: 'theme', name: 'Subject', options: [...Object.entries(THEMES), ...(own.length ? [['own', `Yours (${own.length})`]] : [])] }, colors(PALETTES, v => v)],
    toggles: () => [['words', 'Words'], ['auto', 'Change by itself']], knobs: () => [['react', 'Follows sound'], ['speed', 'Speed'], ['dense', 'Layers'], ['natural', 'Real colors'], ['grain', 'Fine grain'], ['tape', 'Wear']],
    /* a new look brings its own colors with it */
    set(s, k, v) { if (k === 'kind') { if (v === kind(s.look)) return; k = 'look'; v = Object.keys(LOOKS).find(x => kind(x) === v); } s[k] = v; if (k === 'look') s.pal = LOOKS[v].palette; if (k === 'theme') s.seed = roll(); }, shuffle(s) { s.seed = roll(); },
    surprise(s) { s.look = any(Object.keys(LOOKS)); s.theme = any(Object.keys(THEMES)); s.pal = Math.random() < .6 ? LOOKS[s.look].palette : any(Object.keys(PALETTES)); s.seed = roll(); s.dense = some(55, 100); s.natural = some(25, 75); s.speed = calm ? 25 : some(35, 65); },
    async show(s) {
      a.react = s.react / 55; a.dense = .3 + .7 * s.dense / 100; a.speed = Math.max(.15, (s.speed / 50) ** 1.3); a.natural = s.natural / 100; a.grain = s.grain / 100; a.tape = s.tape / 100; this.words = s.words; this.s = s; if (a.pal !== s.pal) a.palette(a.pal = s.pal);
      const hand = s.theme + s.seed + (s.theme === 'own' ? own.length : ''); if (hand === shown) { if (a.name !== s.look) a.look(s.look); return; }
      const me = ++asked; await ready; const mine = s.theme === 'own' && own.length, deal = Archive.of(ARCHIVE_PICTURES, THEMES[s.theme] ? s.theme : 'mixed', s.seed), pics = mine ? [...own, ...(await Archive.load(deal.filter(p => p.kind === 'pattern')))] : await Archive.load(deal);
      if (me !== asked) return; shown = hand; autoAt = a.time; a.name = s.look; a.pictures(pics); a.again(s.seed);
    },
    resize(w, h, tall) { a.resize(w, h); a.at = tall ? -.45 : .04; }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() { a.said = null; },
    draw(dt, { live }) { a.words = this.words && live; a.draw(); }, due: s => a.time - autoAt > 13 && a.ear.since < .05,
    next(s) { autoAt = a.time; s.look = any(Object.keys(LOOKS).filter(k => k !== s.look && kind(k) === kind(s.look))); s.pal = LOOKS[s.look].palette; s.seed = roll(); },
    async add(files) { await ready; return take([...files].slice(0, 24), true); }, mine: () => own.length, clear() { own = []; store('readwrite', s => s.clear()).catch(() => {}); },
  };
}

function systems(canvas, small, seed = roll()) {
  const { SYSTEMS, PALETTES } = Systems, a = new Systems(canvas, { seed }), START = { system: 'glow', pal: 'Lagoon', auto: false, react: calm ? 20 : 55 };
  const own = s => SYSTEMS[s.system], first = (sys, s) => { for (const k in sys.choices) if (!sys.choices[k].of[s[k]]) s[k] = Object.keys(sys.choices[k].of)[0]; for (const k in sys.knobs) if (!(s[k] >= 0 && s[k] <= 100)) s[k] = Math.round(sys.knobs[k][1] * 100); return s; };
  const knobs = s => Object.fromEntries(Object.keys(own(s).knobs).map(k => [k, s[k] / 100]));
  return {
    name: 'Systems', dye: 'systems', sets: PALETTES, canvas, ear: a.ear,
    fix(o) { const s = tidy(START, o); if (!SYSTEMS[s.system]) s.system = 'glow'; if (!Dyes.known(PALETTES, 'systems', s.pal)) s.pal = own(s).palette; for (const k of [...Object.keys(own(s).choices), ...Object.keys(own(s).knobs)]) if (o) s[k] = o[k]; return first(own(s), s); },
    title: s => { const c = Object.entries(own(s).choices)[0]; return `${own(s).name}, ${c[1].of[s[c[0]]].toLowerCase()}`; }, sound: s => own(s).sounds[0],
    groups: s => [{ key: 'system', name: 'System', options: named(SYSTEMS) }, ...Object.entries(own(s).choices).map(([key, c]) => ({ key, name: c.name, options: Object.entries(c.of) })), colors(PALETTES, v => v)],
    toggles: () => [['auto', 'Change by itself']], knobs: s => [['react', 'Follows sound'], ...Object.entries(own(s).knobs).map(([k, v]) => [k, v[0]])],
    set(s, k, v) { s[k] = v; if (k === 'system') { s.pal = own(s).palette; for (const x in own(s).knobs) s[x] = undefined; first(own(s), s); } else if (k !== 'pal') s.auto = false; },
    shuffle(s) { for (const [k, c] of Object.entries(own(s).choices)) s[k] = any(Object.keys(c.of)); for (const k in own(s).knobs) s[k] = some(15, 85); }, surprise(s) { this.set(s, 'system', any(Object.keys(SYSTEMS))); this.shuffle(s); s.pal = any(Object.keys(PALETTES)); },
    async show(s) { this.s = s; a.react = s.react / 55; a.auto = s.auto; a.palette(s.pal); if (this.on !== s.system) { this.on = s.system; a.system(s.system, { ...s, ...knobs(s) }); } else { Object.assign(a.knobs, knobs(s)); for (const k in own(s).choices) a.set(k, s[k]); } },
    resize(w, h, tall) { a.resize(w, h); a.lift = tall ? .045 : 0; }, hear: (...x) => a.hear(...x), bump() { a.bump(); this.took(); }, again() {},
    /* what it changed by itself is written back, so the buttons and a saved scene stay true */
    took() { Object.assign(this.s, a.choice); }, draw() { a.draw(); }, due: () => a.auto && a.changed === a.time, next() { this.took(); },
  };
}

function blooms(canvas, small, seed = roll()) {
  const { SHAPES, PALETTES } = Blooms, { strip, caption, shatter, pairUp } = BloomWords, b = new Blooms(canvas, { at: 0, seed: seed % 1000 }); let thin = 1, autoAt = 0, tall = false;
  const START = { shape: 'agapanthus', pal: 'Verdigris', words: true, broke: false, auto: false, points: small ? 45 : 70, react: calm ? 35 : 60, loose: 0, speed: 50, glow: 50, zoom: 50 }, points = s => { b.points = Math.round((20000 + 580000 * (s.points / 100) ** 1.6) * thin); };
  return {
    name: 'Blooms', dye: 'blooms', sets: PALETTES, canvas, ear: b.ear, turns: true,
    fix(o) { const s = tidy(START, o); if (!SHAPES[s.shape]) s.shape = 'agapanthus'; if (!Dyes.known(PALETTES, 'blooms', s.pal)) s.pal = 'Verdigris'; return s; }, title: s => SHAPES[s.shape].name, sound: s => (SHAPES[s.shape].flower ? 'garden' : 'tones'),
    groups: s => { const f = !!SHAPES[s.shape].flower; return [{ key: 'kind', name: 'Kind', now: f ? 'flower' : 'form', options: [['flower', 'Flowers'], ['form', 'Forms']] }, { key: 'shape', name: f ? 'Flower' : 'Form', options: named(SHAPES).filter(o => !!SHAPES[o[0]].flower === f) }, colors(PALETTES, v => v)]; }, toggles: () => [['words', 'Words'], ['broke', 'Shatter on hits'], ['auto', 'Change by itself']],
    knobs: () => [['react', 'Follows sound'], ['points', 'Points'], ['loose', 'Looseness'], ['speed', 'Speed'], ['glow', 'Glow'], ['zoom', 'Size']],
    set(s, k, v) { if (k !== 'kind') s[k] = v; else if ((v === 'flower') !== !!SHAPES[s.shape].flower) s.shape = v === 'flower' ? 'agapanthus' : 'medusa'; }, shuffle(s) { s.shape = any(Object.keys(SHAPES).filter(k => k !== s.shape)); }, surprise(s) { this.shuffle(s); s.pal = any(Object.keys(PALETTES)); s.broke = Math.random() < .3; s.glow = some(35, 70); },
    async show(s) { const o = this.s; this.s = s; if (b.colors !== s.pal) b.palette(s.pal, !o); if (!o) b.show(s.shape, { now: true, grow: .6 }); else if (b.shape !== s.shape) { b.show(s.shape); autoAt = b.time; } if (!o || o.points !== s.points || this.was !== s.points) { this.was = s.points; points(s); } b.react = s.react / 60; b.speed = (s.speed / 50) ** 1.4; b.glow = s.glow / 50 * .55; if (this.size !== s.zoom) { this.size = s.zoom; b.zoom = 2 ** ((s.zoom - 50) / 40); } },
    resize(w, h, t) { b.resize(w, h); tall = t; b.at = t ? .16 : .06; caption.was = ''; }, hear: (...x) => b.hear(...x), bump: () => b.hit(1), again() { caption.was = ''; },
    turn(x, y) { b.turn[0] += x * .008; b.turn[1] = Math.min(1.4, Math.max(-1.4, b.turn[1] + y * .008)); }, grow(k) { b.zoom = Math.min(3, Math.max(.4, b.zoom * k)); },
    lighter() { if (thin < .3) return false; thin *= .8; points(this.s); return true; },
    draw(dt, { live, screen }) {
      const s = this.s, w = b.w, h = b.h; shatter(b, dt, s.broke, (s.loose / 100) ** 1.5 * .8);
      if (s.words && live) { const wide = tall ? .85 : Math.min(1, 900 / screen[0]) * (w > h ? .42 : .92), px = Math.round(w * wide); caption(b, px); b.words = strip; b.box = [tall ? .075 : (1 - wide) / 2, tall ? .225 : screen[2] / screen[1], wide, px * 132 / 1080 / h]; } else b.words = null;
      b.draw();
    },
    due: () => b.time - autoAt > 9 && b.ear.hits[0]?.age < .06, next(s) { s.shape = pairUp(b.shape, Math.random); },
  };
}
function words(canvas, small, seed = roll()) {
  const { MIXES, PALETTES } = Words, { THEMES } = Archive, a = new Words(canvas, { seed }), other = s => { const was = s.word; while (s.word === was) s.word = Words.any(Math.random); }, START = { word: Words.any(Math.random), mix: 'all', theme: 'mixed', pal: 'Kiosk', seed: 7, auto: false, pace: calm ? 5 : 55, size: 50, move: calm ? 20 : 50, react: calm ? 20 : 55 };
  let hand = '', asked = 0, autoAt = 0; Words.ready().then(() => { a.sizes.clear(); a.blocks.clear(); a.lay(); }, () => {});
  return {
    name: 'Words', dye: 'words', sets: PALETTES, canvas, ear: a.ear, credits: true, write: 'word', other,
    fix(o) { const s = tidy(START, o); s.word = Words.tidy(s.word) || START.word; if (!MIXES[s.mix]) s.mix = 'all'; if (!THEMES[s.theme]) s.theme = 'mixed'; if (!Dyes.known(PALETTES, 'words', s.pal)) s.pal = 'Kiosk'; return s; },
    title: s => `“${s.word}”`, sound: () => 'chip',
    groups: () => [{ key: 'mix', name: 'Round the word', options: Object.entries(MIXES) }, { key: 'theme', name: 'Pictures', options: Object.entries(THEMES) }, colors(PALETTES, v => v)],
    toggles: () => [['auto', 'New word now and then']], knobs: () => [['react', 'Follows sound'], ['pace', 'Pace'], ['size', 'Word size'], ['move', 'Movement']],
    set(s, k, v) { s[k] = v; if (k === 'theme') s.seed = roll(); }, shuffle(s) { s.seed = roll(); }, surprise(s) { other(s); s.mix = Math.random() < .6 ? 'all' : any(Object.keys(MIXES)); s.theme = any(Object.keys(THEMES)); s.pal = any(Object.keys(PALETTES)); s.seed = roll(); s.pace = calm ? 5 : some(40, 70); },
    async show(s) {
      if (a.pal !== s.pal) a.palette(s.pal); if (a.word !== s.word) { a.write(s.word); autoAt = a.time; } if (a.mix !== s.mix) { a.mix = s.mix; a.bump(); } a.react = s.react / 55; a.pace = 1 + 3.8 * s.pace / 100; a.move = s.move / 50; a.bigger(.55 + .9 * s.size / 100);
      if (hand === s.theme + s.seed) return; const me = ++asked, l = await Archive.load(Archive.of(ARCHIVE_PICTURES, s.theme, s.seed)); if (me !== asked) return; hand = s.theme + s.seed; a.again(s.seed); a.pictures(l);
    },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, draw() { a.draw(); }, due: () => a.time - autoAt > 9, next(s) { autoAt = a.time; other(s); },
  };
}

function scenes(canvas, small, seed = roll()) {
  const { MIXES, PLACES, PALETTES } = Scenes, { THEMES } = Archive, a = new Scenes(canvas, { seed }), START = { mix: 'all', place: 'any', theme: 'mixed', pal: 'Changing', seed: 7, auto: true, people: true, react: calm ? 20 : 55, hold: 45, size: 50, move: calm ? 15 : 50 };
  let hand = '', film = '', asked = 0, autoAt = 0; Scenes.at = '../scenes/'; Scenes.rest = true;
  return {
    name: 'Film scenes', dye: 'scenes', sets: PALETTES, canvas, ear: a.ear, credits: true, film: SCENE_CLIPS,
    fix(o) { const s = tidy(START, o); if (!MIXES[s.mix]) s.mix = 'all'; if (!PLACES[s.place]) s.place = 'any'; if (!THEMES[s.theme]) s.theme = 'mixed'; if (!Dyes.known(PALETTES, 'scenes', s.pal)) s.pal = 'Changing'; return s; },
    title: s => `${MIXES[s.mix]}, ${PLACES[s.place].toLowerCase()}`, sound: () => 'tide',
    groups: () => [{ key: 'mix', name: 'Kind of scene', options: Object.entries(MIXES) }, { key: 'place', name: 'Place', options: Object.entries(PLACES) }, { key: 'theme', name: 'Things', options: Object.entries(THEMES) }, colors(PALETTES, v => v)],
    toggles: () => [['people', 'People'], ['auto', 'Change by itself']], knobs: () => [['react', 'Follows sound'], ['hold', 'How long'], ['size', 'Size of things'], ['move', 'Movement']],
    set(s, k, v) { s[k] = v; if (k === 'theme' || k === 'place') s.seed = roll(); }, shuffle(s) { s.seed = roll(); }, surprise(s) { s.mix = Math.random() < .5 ? 'all' : any(Object.keys(MIXES)); s.place = any(Object.keys(PLACES)); s.theme = any(Object.keys(THEMES)); s.pal = Math.random() < .4 ? 'Changing' : any(Object.keys(PALETTES)); s.seed = roll(); },
    async show(s) {
      if (a.pal !== s.pal) a.palette(s.pal); if (a.mix !== s.mix) { a.mix = s.mix; a.bump(); } a.people = s.people; a.react = s.react / 55; a.hold = 1.8 + 7 * s.hold / 100; a.move = s.move / 50; a.size = .6 + .8 * s.size / 100;
      const f = s.place + s.seed, h = s.theme + s.seed; if (hand === h && film === f) return; const me = ++asked, [c, l] = await Promise.all([Scenes.load(Scenes.of(SCENE_CLIPS, s.place, s.seed, 4)), Archive.load(Archive.of(ARCHIVE_PICTURES, s.theme, s.seed))]); if (me !== asked) return; const first = !hand; hand = h; film = f; if (first) a.again(s.seed); a.clips(c); a.pictures(l); autoAt = a.time;
    },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, draw() { a.draw(); }, due: () => a.time - autoAt > 40, next(s) { autoAt = a.time; s.seed = roll(); },
  };
}
return { archive, systems, blooms, words, scenes };
})();
