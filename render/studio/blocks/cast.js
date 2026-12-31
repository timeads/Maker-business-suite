/* The pictures and films that Blocks and Flash are made of: old film loops, cloth and
   things from the Archive, and a person's own photos and videos.

     const { items, films } = await Cast.deal('films', seed, small);   // the same seed deals the same hand
     const n = await Cast.add(files, words => …);                      // kept on this device only

   An item is a sheet of one or more frames, all the same size, in rows:
     { kind: 'film' | 'flat' | 'cut', image, w, h, cols, n, run, fps, levels, title }
   `run` is how many frames belong together: a long video is kept as a few short moments. */
self.Cast = (() => {
const THEMES = { mix: 'Film and cloth', films: 'Old films', cloth: 'Cloth and patterns', heads: 'Heads and busts', rugs: 'Rugs and textiles', stones: 'Crystals and fossils', shells: 'Shells and coral', skies: 'Skies and seas', flowers: 'Wildflowers', wings: 'Wings', animals: 'Animals', birds: 'Birds', insects: 'Beetles and moths', eyes: 'Eyes', jewels: 'Jewels', purses: 'Beaded purses', machines: 'Machines on film' };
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

/* ---------- a person's own ---------- */
let own = [], db = null;
const store = (mode, f) => new Promise((ok, no) => { if (!db) return no(); const t = db.transaction('own', mode), r = f(t.objectStore('own')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = no; });
const wake = async o => { const i = await createImageBitmap(o.blob), c = shrink(i, 4096); i.close?.(); return { kind: o.kind, title: o.title, image: c, w: c.width / o.cols, h: c.height / o.rows, cols: o.cols, n: o.n, run: o.run, fps: o.fps, levels: [0, 1], mine: true }; };
const ready = new Promise(ok => { try { const r = indexedDB.open('unwell-own-films', 1); r.onupgradeneeded = () => r.result.createObjectStore('own', { autoIncrement: true }); r.onerror = e => { e.preventDefault(); ok(); }; r.onsuccess = async () => { db = r.result; try { for (const o of (await store('readonly', s => s.getAll())).slice(-MOST)) try { own.push(await wake(o)); } catch (e) {} } catch (e) {} ok(); }; } catch (e) { ok(); } });
const MOST = 16, pack = (c, type = 'image/jpeg') => new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(Error('no picture'))), type, .88));
async function photo(f) { const i = await createImageBitmap(f, { imageOrientation: 'from-image' }), c = shrink(i, 1400); i.close?.(); const t = make(32, 32), g = t.getContext('2d'); g.drawImage(c, 0, 0, 32, 32); const clear = /png|webp|avif/.test(f.type) && g.getImageData(0, 0, 32, 32).data.filter((v, k) => k % 4 === 3 && v < 40).length > 40; /* one with a clear background keeps it */ return { kind: clear ? 'cut' : 'flat', title: f.name, blob: await pack(c, clear ? 'image/webp' : undefined), cols: 1, rows: 1, n: 1, run: 1, fps: 1 }; }
/* a video becomes thirty-six frames: three moments of a second each, from its start, its middle and its end. A short one is one moment. */
async function video(f, tell) {
  const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' }), url = URL.createObjectURL(new Blob([f], { type: 'application/octet-stream' })), once = (n, ms) => new Promise((ok, no) => { const end = e => { clearTimeout(t); v.removeEventListener(n, good); v.removeEventListener('error', bad); e ? no(e) : ok(); }, good = () => end(), bad = () => end(Error('unreadable')), t = setTimeout(() => end(Error('slow')), ms); v.addEventListener(n, good); v.addEventListener('error', bad); });
  try {
    v.src = url; v.load(); await once('loadeddata', 15000); if (!v.videoWidth) throw Error('no picture');
    if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await once('seeked', 8000).catch(() => {}); }
    const D = Math.max(.1, Number.isFinite(v.duration) ? v.duration : 3), N = 36, long = D > 6, run = long ? 12 : 36, fps = long ? 12 : Math.max(12, N / D), k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)), w = Math.max(2, Math.round(v.videoWidth * k)), h = Math.max(2, Math.round(v.videoHeight * k)), c = make(w * 6, h * 6), g = c.getContext('2d', { alpha: false });
    for (let i = 0; i < N; i++) { const from = long ? (D - 1.2) * [.08, .5, .9][Math.floor(i / run)] : 0, t = Math.min(Math.max(0, D - .06), from + (i % run) / fps); if (Math.abs(v.currentTime - t) > .003) { v.currentTime = t; await once('seeked', 6000); } g.drawImage(v, (i % 6) * w, Math.floor(i / 6) * h, w, h); if (i % 6 === 0) tell?.(`Reading your video… ${Math.round(i / N * 100)}%`); }
    return { kind: 'film', title: f.name, blob: await pack(c), cols: 6, rows: 6, n: N, run, fps };
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}

const api = {
  THEMES, at: '../', dice, ready, count: () => own.length, get own() { return own; },
  async add(files, tell) { await ready; let n = 0; for (const f of [...files].slice(0, MOST)) try { const o = await (/^video\//.test(f.type) || /\.(mp4|mov|webm|m4v)$/i.test(f.name) ? video(f, tell) : photo(f)); own.push(await wake(o)); n++; store('readwrite', s => s.add(o)).catch(() => {}); } catch (e) {} own = own.slice(-MOST); return n; },
  clear() { own = []; store('readwrite', s => s.clear()).catch(() => {}); },
  async deal(theme, seed, small) {
    const r = dice(seed ^ 0x3c6e), F = self.SCENE_CLIPS, LATER = theme === 'heads' || theme === 'rugs', P = LATER ? self.ARCHIVE_PICTURES : self.ARCHIVE_PICTURES.first, reel = (n, ok = () => true) => shuffle(F.filter(ok), r).slice(0, n).map(c => ['f' + c.id + small, film(c, small)]), pics = (n, ok) => shuffle(P.filter(ok), r).slice(0, n).map(p => ['p' + p.id + small, still(p, small)]), pattern = p => p.kind === 'pattern';
    if (theme === 'own') { await ready; if (own.length) { const l = shuffle(own, r), f = l.filter(x => x.kind === 'film').slice(0, small ? 3 : 5), rest = l.filter(x => x.kind !== 'film').slice(0, 9); return shuffle([...f, ...rest], r); } theme = 'mix'; }
    const want = theme === 'films' ? reel(small ? 3 : 4) : theme === 'machines' ? reel(small ? 3 : 4, c => c.kind === 'machine' || c.kind === 'stuff') : theme === 'cloth' ? pics(8, pattern) : theme === 'rugs' ? [...pics(4, p => p.theme === 'rugs' && p.kind === 'cut'), ...pics(4, p => p.theme === 'rugs' && p.kind === 'pattern')] : theme === 'mix' ? [...reel(2), ...pics(4, pattern), ...pics(2, p => p.theme === 'stones' || p.theme === 'shells')] : [...pics(6, p => p.theme === theme && p.kind !== 'pattern'), ...pics(2, pattern)], names = new Set(want.map(x => x[0]));
    /* one that will not load is left out, unless none will */
    const got = await Promise.allSettled(want.map(([k, get]) => hold(k, get, names))), l = got.filter(x => x.status === 'fulfilled').map(x => x.value); if (!l.length) throw Error('no pictures'); return shuffle(l, r);
  },
};
return api;
})();
