/* The pictures and films that Blocks and Flash are made of: old film loops, cloth and
   things from the Archive, and a person's own designs, photos and videos.

     const { items, films } = await Cast.deal('films', seed, small);   // the same seed deals the same hand
     const n = await Cast.add(files, words => …, theme);               // into My designs (designs/store.js)

   An item is a sheet of one or more frames, all the same size, in rows:
     { kind: 'film' | 'flat' | 'cut', image, w, h, cols, n, run, fps, levels, title }
   `run` is how many frames belong together: a long video is kept as a few short moments. */
self.Cast = (() => {
const THEMES = { mix: 'Film and cloth', films: 'Old films', cloth: 'Cloth and patterns', ...self.ARCHIVE_PICTURES.later, stones: 'Crystals and fossils', shells: 'Shells and coral', skies: 'Skies and seas', flowers: 'Wildflowers', wings: 'Wings', animals: 'Animals', birds: 'Birds', insects: 'Beetles and moths', eyes: 'Eyes', jewels: 'Jewels', purses: 'Beaded purses', machines: 'Machines on film' };
const dice = s => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const make = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
const shuffle = (l, r) => { const d = [...l]; for (let i = d.length; i-- > 1;) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return d; };
const image = async src => { const i = new Image(); i.src = src; await i.decode(); return i; };
/* a graphics chip on a phone may take nothing wider or taller than 4096 */
const shrink = (i, most) => { const w = i.naturalWidth || i.width, h = i.naturalHeight || i.height, k = Math.min(1, most / Math.max(w, h)), c = make(w * k, h * k), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height); return c; };
/* old film is often gray on gray: where its darks and lights really are */
const levels = c => { const t = make(48, 48), g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, 48, 48); const d = g.getImageData(0, 0, 48, 48).data, l = []; for (let i = 0; i < d.length; i += 4) l.push(d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11); l.sort((a, b) => a - b); const lo = l[Math.floor(l.length * .03)] / 255, hi = l[Math.floor(l.length * .97)] / 255; return hi - lo < .12 ? [Math.max(0, lo - .1), Math.min(1, hi + .1)] : [lo, hi]; };

/* only what is in use is held on to: a sheet of film is big */
const kept = new Map(), hold = (key, get, want) => { if (!kept.has(key)) kept.set(key, get()); const p = kept.get(key); kept.delete(key); kept.set(key, p); for (const k of kept.keys()) if (kept.size > 14 && !want.has(k)) kept.delete(k); return p.catch(e => { kept.delete(key); throw e; }); };
const film = (c, small) => async () => { const s = shrink(await image(`${api.at}scenes/clips/${c.id}.webp`), small ? 2304 : 3456); return { kind: 'film', title: c.title, image: s, w: s.width / 8, h: s.height / 6, cols: 8, n: 48, run: 48, fps: 12, levels: levels(s) }; };
const still = (p, small) => async () => { const i = p.pack ? await createImageBitmap(await self.ARCHIVE_PICTURES.packed(`${api.at}archive/pictures/`, p)) : await image(`${api.at}archive/pictures/${p.id}.webp`), s = shrink(i, small ? 640 : 900); return { kind: p.kind === 'cut' ? 'cut' : 'flat', title: p.title, image: s, w: s.width, h: s.height, cols: 1, n: 1, run: 1, fps: 1, levels: [0, 1] }; };

/* ---------- a person's own: My designs (designs/store.js) ---------- */
/* `small` ones are drawn smaller. An SVG is drawn here, and keeps its clear background */
const wake = (o, small) => async () => { const b = await Designs.file(o.id), F = o.film, most = F ? 4096 : small ? 800 : 1400; let c; if (o.kind === 'svg') c = await self.Svg.draw(await b.text(), most); else { const i = await createImageBitmap(b); c = shrink(i, most); i.close?.(); } return { kind: o.kind === 'film' ? 'film' : o.clear ? 'cut' : 'flat', title: o.name, image: c, w: c.width / (F?.cols || 1), h: c.height / (F?.rows || 1), cols: F?.cols || 1, n: F?.n || 1, run: F?.run || 1, fps: F?.fps || 1, levels: [0, 1], mine: true }; };
/* some of what is in a folder (`own:` and its id) or in all of them (`own`): the same ones for the same seed */
const mine = async (theme, r, pick, small) => { await Designs.ready; const L = Designs.of(theme), l = pick(r ? shuffle(L, r) : L).filter(Boolean).map(o => ['o' + o.id + !!small, wake(o, small)]), names = new Set(l.map(x => x[0])), got = await Promise.allSettled(l.map(([k, get]) => hold(k, get, names))); return got.filter(x => x.status === 'fulfilled').map(x => x.value); };

const api = {
  THEMES, at: '../', dice, ready: Designs.ready, mine, count: () => Designs.size, is: t => Designs.is(t), options: () => Designs.options(), /* for a surprise: the folder that is picked, or any of them */ lucky: t => (Designs.is(t) ? t : 'own'), sign: t => (Designs.is(t) ? Designs.sign(t) : ''),
  /* what is added while a folder is picked goes in that folder */
  async add(files, tell, theme = '') { const r = await Designs.add(files, { tell, folder: Designs.is(theme) ? theme.slice(4) : '' }); return r.n + r.same; },
  async deal(theme, seed, small) {
    const r = dice(seed ^ 0x3c6e), F = self.SCENE_CLIPS, LATER = Object.hasOwn(self.ARCHIVE_PICTURES.later, theme), P = LATER ? self.ARCHIVE_PICTURES : self.ARCHIVE_PICTURES.first, reel = (n, ok = () => true) => shuffle(F.filter(ok), r).slice(0, n).map(c => ['f' + c.id + small, film(c, small)]), pics = (n, ok) => shuffle(P.filter(ok), r).slice(0, n).map(p => ['p' + p.id + small, still(p, small)]), pattern = p => p.kind === 'pattern';
    if (Designs.is(theme)) { const l = await mine(theme, r, L => { const f = L.filter(x => x.kind === 'film').slice(0, small ? 3 : 5); return [...f, ...L.filter(x => x.kind !== 'film').slice(0, 9)]; }, small); if (l.length) return shuffle(l, r); theme = 'mix'; }
    const want = theme === 'films' ? reel(small ? 3 : 4) : theme === 'machines' ? reel(small ? 3 : 4, c => c.kind === 'machine' || c.kind === 'stuff') : theme === 'cloth' ? pics(8, pattern) : theme === 'rugs' ? [...pics(4, p => p.theme === 'rugs' && p.kind === 'cut'), ...pics(4, p => p.theme === 'rugs' && p.kind === 'pattern')] : theme === 'mix' ? [...reel(2), ...pics(4, pattern), ...pics(2, p => p.theme === 'stones' || p.theme === 'shells')] : [...pics(6, p => p.theme === theme && p.kind !== 'pattern'), ...pics(2, pattern)], names = new Set(want.map(x => x[0]));
    /* one that will not load is left out, unless none will */
    const got = await Promise.allSettled(want.map(([k, get]) => hold(k, get, names))), l = got.filter(x => x.status === 'fulfilled').map(x => x.value); if (!l.length) throw Error('no pictures'); return shuffle(l, r);
  },
};
return api;
})();
