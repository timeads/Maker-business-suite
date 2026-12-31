/* The cutout as a picture on the stage, in the same words as every engine in
   archive/stage.js, and the pictures it is dealt. Its own tab is built from this too. */
{
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, of = Object.entries;
/* who can be on the sheet. The heads are picked by hand; the rest are the Archive's own subjects */
const HEADS = ['head-18', 'animal2-05', 'animal2-43', 'animal2-07', 'animal2-13', 'animal2-42', 'eye-04', 'eye-14', 'hand-10', 'hand-09', 'hand-01'];
const { heads: HB, ...MORE } = self.ARCHIVE_PICTURES.later, SUBJECTS = { busts: HB, ...MORE, heads: 'Bronzes, eyes and hands', animals: 'Animals', birds: 'Birds', insects: 'Beetles and moths', flowers: 'Wildflowers', shells: 'Shells and coral', eyes: 'Eyes', stones: 'Crystals and fossils', jewels: 'Jewels', instruments: 'Machines', glass: 'Glass and silver', mix: 'Everything' };
const shuffle = (l, r) => { const d = [...l]; for (let i = d.length; i-- > 1;) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return d; };
/* where a picture's darks, lights and middle really are, so a black bronze can still be printed in three inks */
const levels = c => { const t = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, 64, 64); const d = g.getImageData(0, 0, 64, 64).data, l = []; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) l.push((d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) / 255); if (l.length < 40) return [0, 1, 1]; l.sort((a, b) => a - b); const at = p => l[Math.floor(l.length * p)], lo = at(.03), hi = Math.max(lo + .15, at(.97)), m = Math.min(.95, Math.max(.05, (at(.5) - lo) / (hi - lo))); return [lo, hi, Math.min(1.5, Math.max(.45, Math.log(.47) / Math.log(m)))]; };
const kept = new Map(), load = (p, most, cut) => { const id = p.id, key = id + most; if (!kept.has(key)) { if (kept.size > 60) kept.delete(kept.keys().next().value); kept.set(key, (async () => { let i; if (p.pack) i = await createImageBitmap(await self.ARCHIVE_PICTURES.packed(`${Cast.at}archive/pictures/`, p)); else { i = new Image(); i.src = `${Cast.at}archive/pictures/${id}.webp`; await i.decode(); } const W = i.naturalWidth || i.width, H = i.naturalHeight || i.height, k = Math.min(1, most / Math.max(W, H)), c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(W * k)), height: Math.max(1, Math.round(H * k)) }), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height); return { image: c, w: c.width, h: c.height, cols: 1, n: 1, run: 1, fps: 1, levels: levels(c), cut }; })().catch(e => { kept.delete(key); throw e; })); } return kept.get(key); };
const deal = async (theme, seed, small) => {
  const r = Cast.dice(seed ^ 0x51f3), later = theme === 'busts' || Object.hasOwn(MORE, theme), P = later ? self.ARCHIVE_PICTURES : self.ARCHIVE_PICTURES.first, cuts = P.filter(p => p.kind === 'cut'), big = small ? 560 : 860, all = async l => { const got = await Promise.allSettled(l); return got.filter(x => x.status === 'fulfilled').map(x => x.value); };
  let heroes = []; if (theme === 'own') { await Cast.ready; heroes = shuffle(Cast.own, r).slice(0, small ? 5 : 8).map(o => ({ image: o.image, w: o.w, h: o.h, cols: o.cols, n: o.n, run: o.run, fps: o.fps, levels: levels(o.image), cut: o.kind === 'cut' })); }
  /* long thin things make poor heads */
  const long = later && theme !== 'busts' && theme !== 'rugs' ? 3.3 : 2.1, fair = p => p.w / p.h < long && p.h / p.w < long, whom = cuts.filter(p => (theme === 'busts' ? p.theme === 'heads' : theme === 'heads' || theme === 'own' ? HEADS.includes(p.id) : theme === 'mix' || p.theme === theme) && fair(p));
  if (!heroes.length) { const l = shuffle(whom, r); if (theme === 'heads') l.sort((a, b) => (b.id === 'head-18') - (a.id === 'head-18')); heroes = await all(l.slice(0, small ? 6 : 9).map(p => load(p, big, true))); }
  const fills = await all(shuffle(P.filter(p => p.kind !== 'cut' && (theme !== 'rugs' || p.theme === 'rugs')), r).slice(0, 5).map(p => load(p, small ? 360 : 560, false))), bits = await all(shuffle(cuts.filter(p => ['flowers', 'birds', 'insects', 'shells', 'jewels', 'keepsakes', 'stones', 'wings', 'trinkets', 'eyes'].includes(p.theme) && fair(p)), r).slice(0, small ? 8 : 12).map(p => load(p, small ? 260 : 400, true)));
  if (!heroes.length) throw Error('no pictures'); return { heroes, fills, bits };
};
Pictures.cutout = (canvas, small, seed = roll()) => {
  const { PALETTES, FAMILIES } = Cutout, a = new Cutout(canvas, { seed, small }); let autoAt = 0, hand = '', last = 0;
  const START = { theme: 'busts', family: 'mix', pal: 'Studio', seed: 7, auto: false, react: calm ? 20 : 55, rate: calm ? 30 : 75, keep: 45, size: 50, mess: 72, boil: calm ? 15 : 50 };
  return {
    name: 'Cutout', dye: 'systems', sets: PALETTES, canvas, ear: a.ear, credits: true, base: () => START,
    files: 'image/*,video/*', about: 'Photos and videos stay on this device. A PNG with a clear background is cut out along its edge; any other picture is torn out as a square.', add: (files, tell) => Cast.add(files, tell), mine: () => Cast.count(), clear: () => Cast.clear(),
    fix(o) { const s = Object.fromEntries(of(START).map(([n, v]) => [n, o && typeof o[n] === typeof v && (typeof v !== 'number' || Number.isFinite(o[n])) ? o[n] : v])); if (!SUBJECTS[s.theme] && s.theme !== 'own') s.theme = 'heads'; if (!FAMILIES[s.family]) s.family = 'mix'; if (!Dyes.known(PALETTES, 'systems', s.pal)) s.pal = 'Studio'; return s; },
    title: s => 'Cutout, ' + (s.theme === 'own' ? 'your pictures' : SUBJECTS[s.theme].toLowerCase()), sound: () => 'doubletake',
    groups: () => [{ key: 'theme', name: 'On the paper', options: [...of(SUBJECTS), ...(Cast.count() ? [['own', `Yours (${Cast.count()})`]] : [])] }, { key: 'family', name: 'What happens to it', options: of(FAMILIES) }, { key: 'pal', name: 'Color', swatch: true, options: of(PALETTES).map(([k, v]) => [k, k, v]) }],
    toggles: () => [['auto', 'Change by itself']], knobs: () => [['rate', 'How often it changes'], ['keep', 'Stays on one picture'], ['mess', 'Marks and scraps'], ['size', 'Size'], ['boil', 'Wobble'], ['react', 'Follows sound']],
    set(s, k, v) { s[k] = k === 'theme' && v === 'mixed' ? 'mix' : v; if (k === 'theme') s.seed = roll(); }, shuffle(s) { s.seed = roll(); },
    surprise(s) { s.theme = Cast.count() && Math.random() < .4 ? 'own' : any(Object.keys(SUBJECTS)); s.family = Math.random() < .6 ? 'mix' : any(Object.keys(FAMILIES)); s.pal = any(Object.keys(PALETTES)); s.seed = roll(); s.mess = some(35, 90); s.keep = some(20, 70); s.size = some(42, 62); },
    async show(s) {
      if (a.pal !== s.pal) a.palette(s.pal); a.react = s.react / 55; a.every = s.rate > 66 ? 1 : s.rate > 40 ? 2 : s.rate > 18 ? 4 : 8; a.keep = Math.max(1, Math.round(2 ** (s.keep / 17))); a.mess = s.mess / 100; a.size = 2 ** ((s.size - 50) / 40); a.boil = s.boil / 50; if (a.family !== s.family) { a.family = s.family; if (a.heroes.length) a.change(); }
      const h = s.theme + s.seed + (s.theme === 'own' ? Cast.count() : ''); if (h === hand) return; hand = h; autoAt = a.time;
      try { const l = await deal(s.theme, s.seed, small); if (hand !== h) return; if (last !== s.seed) { last = s.seed; a.heroes = []; a.again(s.seed); } a.at = 0; a.count = 0; a.cast(l); } catch (e) { if (hand === h) hand = ''; throw e; }
    },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn() {}, grow: k => { a.near = Math.min(3, Math.max(.4, a.near * k)); }, draw() { a.draw(); },
    due: () => a.time - autoAt > 24 && a.ear.since < .05, next(s) { autoAt = a.time; s.theme = any(Object.keys(SUBJECTS).filter(k => k !== s.theme)); s.seed = roll(); }, free: () => a.free(),
  };
};
}
