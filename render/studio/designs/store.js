/* My designs: a person's own pictures, in folders, for every engine that takes pictures.
   They are kept in this browser, and with their account when `join` is given one.

     Designs.ready                                   // when what this browser has is known
     const { n, same, bad } = await Designs.add(files, { folder, tell });
     Designs.options()                               // [['own', 'Yours (12)'], ['own:f1', 'Quilts (5)'], …], for an engine's buttons
     Designs.is(theme), Designs.of(theme), Designs.sign(theme)   // is it one of those; what is in it; different whenever that is
     const blob = await Designs.file(id), url = await Designs.thumb(id);
     Designs.on(f)                                   // f() each time the list is different
     const back = await Designs.remove(ids); back(); // into the Trash, and out again
     Designs.trash(), Designs.restore(ids), Designs.wipe(ids)   // what is in it; out of it; gone for good
     const blob = await Designs.copy(ids)            // all of them (or these), with their folders, as one file `add` can read

   A design: { id, kind: 'svg' | 'pic' | 'film', name, folder, at, rev, w, h, clear, film, out }
   A folder: { id, kind: 'folder', name, at, rev }
   An id is made from what is in the file, so the same file added on two devices is one design.
   `clear`: it has a clear background, so its own edge is its outline. `film` says how a video's
   frames are laid out on its sheet. `out`: when it went in the Trash. It is in no list an engine
   sees from then on, and thirty days later it is gone for good.

   `cloud`, for join: { who, list(f), put(id, data), drop(id), send(name, blob), get(name), bin(names) }.
   account/account.js makes one (`designs`), and the suite gives the same, from its own storage or from
   the person's Unwell account. A `list` that can't be sure it read the account says nothing: one that
   comes back empty means they were all removed. `who`
   is whoever's they are there. `key` keeps one person's or workspace's apart from another's in the
   same browser. */
self.DesignStore = ({ key = '' } = {}) => {
const LIST = 'unwell-designs' + (key ? '-' + key : ''), MOVED = 'unwell-designs-moved', MOST = 2000, KEPT = 30 * 864e5, L = new Map(), ears = new Set(), flat = new Map(); let db = null, cloud = null, seen = false, gone = [], state = { saving: 0, trouble: false, joined: false }, chan = null;
const idle = f => setTimeout(f, 0), text = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : ''), now = () => Date.now();
let told = 0; const changed = (far = true) => { if (far) try { chan?.postMessage(1); } catch (e) {} if (told) return; told = 1; idle(() => { told = 0; for (const f of ears) try { f(); } catch (e) {} }); };
/* anything from outside is rebuilt field by field */
const tidy = o => { if (!o || typeof o.id !== 'string' || !/^[\w-]{1,64}$/.test(o.id) || !['svg', 'pic', 'film', 'folder'].includes(o.kind)) return null; const r = { id: o.id, kind: o.kind, name: text(o.name, 80) || (o.kind === 'folder' ? 'Folder' : 'Design'), at: +o.at || 0, rev: +o.rev || 0 }; if (o.kind === 'folder') return r; const F = o.film; Object.assign(r, { folder: text(o.folder, 64), w: +o.w || 1, h: +o.h || 1, clear: !!o.clear }); if (+o.out > 0) r.out = +o.out; if (o.kind === 'film') { if (!F || !(F.cols > 0 && F.rows > 0 && F.n > 0 && F.run > 0 && F.fps > 0)) return null; r.film = { cols: +F.cols, rows: +F.rows, n: +F.n, run: +F.run, fps: +F.fps }; } return r; };

/* ---------- this browser ---------- */
const run = (names, mode, f) => new Promise((ok, no) => { if (!db) return no(Error('no store')); const t = db.transaction(names, mode), r = f(t); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error || Error('full')); });
const save = o => run(['list'], 'readwrite', t => t.objectStore('list').put({ ...o })).catch(() => {}), forget = ids => run(['list', 'files'], 'readwrite', t => { for (const id of ids) { t.objectStore('list').delete(id); t.objectStore('files').delete(id); t.objectStore('files').delete(id + '.t'); } }).catch(() => {});
const hold = (id, blob) => { flat.set(id, blob); for (const k of flat.keys()) if (flat.size > 60 && k !== id) flat.delete(k); else break; return run(['files'], 'readwrite', t => t.objectStore('files').put({ id, blob })).catch(() => {}); };
const open = (name, v, up) => new Promise(ok => { try { const r = indexedDB.open(name, v); r.onupgradeneeded = () => up(r.result); r.onerror = e => { e.preventDefault(); ok(null); }; r.onblocked = () => ok(null); r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); }; } catch (e) { ok(null); } });
async function load() { const all = await run(['list'], 'readonly', t => t.objectStore('list').getAll()); L.clear(); for (const o of all) { const c = tidy(o); if (c) L.set(c.id, Object.assign(c, { up: o.up || '' })); } }
const bins = () => { try { localStorage.setItem(LIST + '-gone', JSON.stringify(gone)); } catch (e) {} };
const ready = (async () => {
  db = await open(LIST, 1, d => { d.createObjectStore('list', { keyPath: 'id' }); d.createObjectStore('files', { keyPath: 'id' }); }); try { gone = JSON.parse(localStorage.getItem(LIST + '-gone')) || []; } catch (e) {} if (!Array.isArray(gone)) gone = [];
  if (db) { try { await load(); } catch (e) {} try { chan = new BroadcastChannel(LIST); chan.onmessage = async () => { try { await load(); changed(false); } catch (e) {} }; } catch (e) {} } changed(false);
})();

/* ---------- reading a file ---------- */
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) }), pack = (c, type = 'image/jpeg', q = .88) => new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(Error('no picture'))), type, q));
const shrink = (i, most) => { const w = i.naturalWidth || i.width, h = i.naturalHeight || i.height, k = Math.min(1, most / Math.max(w, h)), c = canvas(w * k, h * k), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height); return c; };
const holes = c => { const t = canvas(32, 32), g = t.getContext('2d'); g.drawImage(c, 0, 0, 32, 32); return g.getImageData(0, 0, 32, 32).data.filter((v, k) => k % 4 === 3 && v < 40).length > 40; };
const small = (c, w = c.width, h = c.height) => { const k = 220 / Math.max(w, h), t = canvas(w * k, h * k), g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, w, h, 0, 0, t.width, t.height); return pack(t, 'image/webp', .8); };
const mark = async b => { const a = await b.arrayBuffer(); if (self.crypto?.subtle) return 'd' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', a))].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join(''); let h = 5381; for (const x of new Uint8Array(a)) h = ((h * 33) ^ x) >>> 0; return `d${h.toString(16)}-${a.byteLength}`; };
async function svg(t) { const c = self.Svg.clean(t); if (!c) throw Error('not an SVG'); const blob = new Blob([c], { type: 'image/svg+xml' }), p = await self.Svg.draw(c, 900); return { kind: 'svg', id: await mark(blob), blob, w: p.width, h: p.height, clear: holes(p), thumb: await small(p) }; }
async function pic(f) { const i = await createImageBitmap(f, { imageOrientation: 'from-image' }), c = shrink(i, 1600); i.close?.(); const clear = /png|webp|avif|gif/.test(f.type) && holes(c); return { kind: 'pic', id: await mark(f), blob: await pack(c, clear ? 'image/webp' : undefined), w: c.width, h: c.height, clear, thumb: await small(c) }; }
/* a video becomes thirty-six frames: three moments of a second each, from its start, its middle and its end. A short one is one moment. */
async function film(f, tell) {
  const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' }), url = URL.createObjectURL(new Blob([f], { type: 'application/octet-stream' })), once = (n, ms) => new Promise((ok, no) => { const end = e => { clearTimeout(t); v.removeEventListener(n, good); v.removeEventListener('error', bad); e ? no(e) : ok(); }, good = () => end(), bad = () => end(Error('unreadable')), t = setTimeout(() => end(Error('slow')), ms); v.addEventListener(n, good); v.addEventListener('error', bad); });
  try {
    v.src = url; v.load(); await once('loadeddata', 15000); if (!v.videoWidth) throw Error('no picture');
    if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await once('seeked', 8000).catch(() => {}); }
    const D = Math.max(.1, Number.isFinite(v.duration) ? v.duration : 3), N = 36, long = D > 6, run = long ? 12 : 36, fps = long ? 12 : Math.max(12, N / D), k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)), w = Math.max(2, Math.round(v.videoWidth * k)), h = Math.max(2, Math.round(v.videoHeight * k)), c = canvas(w * 6, h * 6), g = c.getContext('2d', { alpha: false });
    for (let i = 0; i < N; i++) { const from = long ? (D - 1.2) * [.08, .5, .9][Math.floor(i / run)] : 0, t = Math.min(Math.max(0, D - .06), from + (i % run) / fps); if (Math.abs(v.currentTime - t) > .003) { v.currentTime = t; await once('seeked', 6000); } g.drawImage(v, (i % 6) * w, Math.floor(i / 6) * h, w, h); if (i % 6 === 0) tell?.(`Reading your video… ${Math.round(i / N * 100)}%`); }
    return { kind: 'film', id: await mark(new Blob([f.slice(0, 2e6), String(f.size)])), blob: await pack(c), w, h, clear: false, thumb: await small(c, w, h), film: { cols: 6, rows: 6, n: N, run, fps } };
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}
const isVideo = f => /^video\//.test(f.type) || /\.(mp4|mov|webm|m4v)$/i.test(f.name || ''), isSvg = f => /svg/.test(f.type) || /\.svg$/i.test(f.name || '');
const plain = n => text(String(n || '').replace(/^.*[\\/]/, '').replace(/\.\w{2,5}$/, '').replace(/[_]+/g, ' '), 80);

/* ---------- putting things in ---------- */
const own = () => [...L.values()].filter(o => o.kind !== 'folder' && !o.out), trash = () => [...L.values()].filter(o => o.out).sort((a, b) => b.out - a.out || (a.id < b.id ? -1 : 1)), by = (a, b) => a.at - b.at || (a.id < b.id ? -1 : 1), folders = () => [...L.values()].filter(o => o.kind === 'folder').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
async function put(o, r) { const was = L.get(o.id); if (was) return was; const d = Object.assign(tidy(o), { up: '' }); gone = gone.filter(x => x !== d.id); bins(); await hold(d.id, r.blob); if (r.thumb) await hold(d.id + '.t', r.thumb); await save(d); L.set(d.id, d); push(d.id); return d; }
let last = 0; const tick = () => (last = Math.max(now(), last + 1));
function folder(name, id) { name = text(name, 60); if (!name) return ''; const was = (id && L.get(id)) || folders().find(f => f.name.toLowerCase() === name.toLowerCase()); if (was) return was.id; const t = tick(), f = { id: id || 'f' + t.toString(36) + Math.random().toString(36).slice(2, 5), kind: 'folder', name, at: t, rev: t, up: '' }; L.set(f.id, f); gone = gone.filter(x => x !== f.id); bins(); save(f); push(f.id); changed(); return f.id; }
async function add(files, { folder: into = '', tell } = {}) {
  await ready; files = [...files]; const ids = []; let n = 0, same = 0, bad = 0, full = false;
  for (const [i, f] of files.entries()) {
    if (isCopy(f)) { try { const r = await uncopy(f, tell); n += r.n; same += r.same; bad += r.bad; full ||= r.full; ids.push(...r.ids); } catch (e) { bad++; } continue; }
    if (files.length > 3) tell?.(`Reading ${i + 1} of ${files.length}…`); if (own().length >= MOST) { full = true; break; }
    try {
      if (f.size > (isVideo(f) ? 2e9 : 60e6)) throw Error('too big'); const r = isSvg(f) ? await svg(await f.text()) : isVideo(f) ? await film(f, tell) : await pic(f); if (L.has(r.id)) { /* one that was thrown away is wanted again */ if (L.get(r.id).out) { change(r.id, { out: 0, ...(L.get(into)?.kind === 'folder' ? { folder: into } : f.into ? { folder: folder(f.into) } : {}) }); n++; } else same++; ids.push(r.id); continue; }
      const t = tick(), d = await put({ ...r, name: plain(f.name), folder: L.get(into)?.kind === 'folder' ? into : f.into ? folder(f.into) : '', at: t, rev: t }, r); ids.push(d.id); n++; if (n % 8 === 0) changed(false);
    } catch (e) { bad++; }
    if (i % 4 === 3) await new Promise(idle);
  }
  changed(); return { n, same, bad, full, ids };
}
/* every design and its folder in one file: to put in another browser or the suite, or to keep safe */
const isCopy = f => /json/.test(f.type) || /\.json$/i.test(f.name || ''), b64 = async b => { const u = new Uint8Array(await b.arrayBuffer()); let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(t); }, unb64 = (t, type) => new Blob([Uint8Array.from(atob(t), c => c.charCodeAt(0))], { type });
async function copy(ids, tell) {
  await ready; const L0 = own().sort(by).filter(o => !ids || ids.includes(o.id)), used = new Set(L0.map(o => o.folder)), F = folders().filter(f => !ids || used.has(f.id)), out = [`{"kind":"unwell-designs","v":1,"folders":${JSON.stringify(F.map(f => ({ id: f.id, name: f.name })))},"designs":[`]; let n = 0, lost = 0;
  for (const o of L0) { try { const { up, rev, ...d } = o; const blob = await file(o.id); out.push((n++ ? ',' : '') + JSON.stringify({ ...d, ...(o.kind === 'svg' ? { svg: await blob.text() } : { type: blob.type || 'image/jpeg', data: await b64(blob) }) })); } catch (e) { lost++; } if (n % 20 === 0) { tell?.(`Getting ${n} of ${L0.length}…`); await new Promise(idle); } }
  out.push(']}'); return Object.assign(new Blob(out, { type: 'application/json' }), { count: n, lost });
}
async function uncopy(f, tell) {
  if (f.size > 400e6) throw Error('too big'); const o = JSON.parse(await f.text()); if (o?.kind !== 'unwell-designs' || !Array.isArray(o.designs)) throw Error('not a copy'); const into = new Map(), ids = []; let n = 0, same = 0, bad = 0, full = false;
  /* here already; and one in the Trash is wanted again */
  const had = id => { const d = L.get(id); if (!d) return false; if (d.out) { change(id, { out: 0 }); n++; } else same++; ids.push(id); return true; };
  for (const x of Array.isArray(o.folders) ? o.folders : []) if (x && typeof x.id === 'string' && /^[\w-]{1,64}$/.test(x.id)) into.set(x.id, text(x.name, 60));
  for (const [i, x] of o.designs.entries()) {
    if (own().length >= MOST) { full = true; break; } if (i % 10 === 0) tell?.(`Reading ${i + 1} of ${o.designs.length}…`);
    try { let r, name = text(x.name, 80); if (had(x.id)) continue;
      /* read again as any other file is: nothing in it is taken at its word */
      if (x.kind === 'svg') r = await svg(x.svg); else { const d = tidy(x), blob = unb64(x.data, /^image\/(jpeg|png|webp)$/.test(x.type) ? x.type : 'image/jpeg'); if (!d || d.kind === 'folder') throw Error('unknown'); const im = await createImageBitmap(blob); r = { ...d, blob, thumb: await small(im, d.film ? im.width / d.film.cols : im.width, d.film ? im.height / d.film.rows : im.height) }; im.close?.(); }
      if (had(r.id)) continue; const t = tick(), d = await put({ ...r, name: name || 'Design', folder: into.get(x.folder) ? folder(into.get(x.folder), x.folder) : '', at: +x.at > 0 && +x.at < t ? +x.at : t, rev: t }, r); ids.push(d.id); n++; if (n % 20 === 0) changed(false);
    } catch (e) { bad++; } if (i % 4 === 3) await new Promise(idle);
  }
  return { n, same, bad, full, ids };
}
/* one change to a design or a folder */
function change(ids, o) { const t = tick(); for (const id of [].concat(ids)) { const d = L.get(id); if (!d) continue; if (o.name !== undefined && text(o.name, 80)) d.name = text(o.name, 80); if (o.folder !== undefined && d.kind !== 'folder') d.folder = o.folder; if (o.out !== undefined && d.kind !== 'folder') { if (o.out) d.out = o.out; else delete d.out; } d.rev = t; save(d); push(id); } changed(); }
/* into the Trash, and how to have them back. A folder goes at once, and what was in it stays, in no folder */
async function remove(ids) { ids = [].concat(ids).filter(id => L.has(id)); const designs = ids.filter(id => L.get(id).kind !== 'folder' && !L.get(id).out), rest = ids.filter(id => L.get(id).kind === 'folder'); if (designs.length) change(designs, { out: now() }); const back = rest.length ? await unfold(rest) : null; return async () => { await back?.(); restore(designs); }; }
const restore = ids => change([].concat(ids).filter(id => L.get(id)?.out), { out: 0 });
/* for good, here and in the account. Only from the Trash */
async function wipe(ids) { ids = [].concat(ids).filter(id => L.get(id)?.out); if (!ids.length) return 0; for (const id of ids) { L.delete(id); todo.delete(id); flat.delete(id); flat.delete(id + '.t'); if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } gone.push(id); } bins(); await forget(ids); if (cloud) pull(ids); changed(); return ids.length; }
const sweep = ok => wipe(trash().filter(o => o.out < now() - KEPT && ok(o)).map(o => o.id));
async function unfold(ids) { const was = []; for (const id of ids) { const inside = own().filter(o => o.folder === id).map(o => o.id); was.push({ d: { ...L.get(id) }, inside }); if (inside.length) change(inside, { folder: '' }); }
  for (const id of ids) { L.delete(id); gone.push(id); } bins(); await forget(ids); if (cloud) pull(ids); changed();
  return async () => { const t = tick(); for (const { d, inside } of was) { const f = { ...d, rev: t, up: '' }; L.set(f.id, f); gone = gone.filter(x => x !== f.id); bins(); save(f); push(f.id); change(inside.filter(x => L.has(x)), { folder: f.id }); } changed(); };
}

/* ---------- getting them out ---------- */
const asked = new Map(); function bytes(id) { if (flat.has(id)) return Promise.resolve(flat.get(id)); if (!asked.has(id)) asked.set(id, (async () => { try { const o = await run(['files'], 'readonly', t => t.objectStore('files').get(id)).catch(() => null); if (o?.blob) { flat.set(id, o.blob); return o.blob; } if (!cloud) throw Error('not here'); const b = await cloud.get(id); hold(id, b); return b; } finally { asked.delete(id); } })()); return asked.get(id); }
const file = id => bytes(id), urls = new Map();
async function thumb(id) { if (urls.has(id)) return urls.get(id); let b = await bytes(id + '.t').catch(() => null); if (!b) { const d = L.get(id), f = await file(id), c = d.kind === 'svg' ? await self.Svg.draw(await f.text(), 440) : await createImageBitmap(f); b = d.film ? await small(c, c.width / d.film.cols, c.height / d.film.rows) : await small(c); hold(id + '.t', b); } const u = URL.createObjectURL(b); urls.set(id, u); return u; }
const is = t => /^own(:|$)/.test(t), sets = new Map(), part = t => { const id = String(t).slice(4); return id ? own().filter(o => o.folder === id) : own(); }, of = t => part(t).sort(by);
const sign = t => { let h = 7; for (const o of of(t)) for (let i = 0; i < o.id.length; i++) h = (h * 31 + o.id.charCodeAt(i)) | 0; return h; };
const options = ok => { const A = ok ? own().filter(ok) : own(); return A.length ? [['own', `Yours (${A.length})`], ...folders().map(f => ['own:' + f.id, f.name, A.filter(o => o.folder === f.id).length]).filter(x => x[2]).map(([k, t, n]) => [k, `${t} (${n})`])] : []; };

/* ---------- with the account ---------- */
const todo = new Set(); let busy = false, again = 0;
function push(id) { if (!cloud || !seen) return; todo.add(id); work(); }
async function work() {
  if (busy || !cloud) return; busy = true; const C = cloud; clearTimeout(again);
  try { const one = async id => { const d = L.get(id); if (d && (!d.up || d.up === C.who)) { const rev = d.rev; if (d.kind !== 'folder' && d.up !== C.who) { const t = await bytes(id + '.t').catch(() => null); await C.send(id, await bytes(id)); if (t) await C.send(id + '.t', t); } const { up, ...data } = d; await C.put(id, { ...data }); if (L.get(id) === d) { d.up = C.who; save(d); if (d.rev !== rev) return; } } todo.delete(id); };
    /* four at a time; if one can't be sent, the rest of its four still are */
    while (todo.size && cloud === C) { state.saving = todo.size; changed(false); const r = await Promise.allSettled([...todo].slice(0, 4).map(one)), no = r.find(x => x.status === 'rejected'); if (no) throw no.reason; } state.trouble = false; }
  catch (e) { state.trouble = true; again = setTimeout(work, 20000); } finally { busy = false; state.saving = todo.size; changed(false); }
}
async function pull(ids) { for (const id of ids) try { await cloud.drop(id); if (!/^f/.test(id)) await cloud.bin([id, id + '.t']); gone = gone.filter(x => x !== id); } catch (e) { state.trouble = true; } bins(); }
/* what the account holds, against what is here */
function meet(docs) {
  seen = true; state.joined = true; state.trouble = false; const me = cloud.who, there = new Map(docs.map(d => [d.id, tidy({ ...d.data, id: d.id })]).filter(x => x[1])); let any = false; const lost = [];
  for (const [id, r] of there) { if (gone.includes(id)) continue; const d = L.get(id); if (!d) { const n = Object.assign(r, { up: me }); L.set(id, n); save(n); any = true; } else if (r.rev > d.rev) { Object.assign(d, { name: r.name, rev: r.rev, up: me }); if (r.kind !== 'folder') { d.folder = r.folder; if (r.out) d.out = r.out; else delete d.out; } save(d); any = true; } else if (d.rev > r.rev) { d.up = me; todo.add(id); } else if (d.up !== me) { d.up = me; save(d); } }
  /* one the account had and has no longer was removed on another device */
  for (const d of [...L.values()]) if (!there.has(d.id)) { if (d.up === me && !todo.has(d.id)) { L.delete(d.id); lost.push(d.id); any = true; } else if (!d.up) todo.add(d.id); }
  if (lost.length) forget(lost); const bin = gone.filter(id => there.has(id)); gone = bin; bins(); if (bin.length) pull(bin); work(); changed(any); sweep(o => o.up === me);
}
/* with no account, this browser clears its own */
setTimeout(() => ready.then(() => { if (!cloud) sweep(o => !o.up); }), 30000);
async function join(c) { await ready; cloud = c; seen = false; state.trouble = false; c.list(docs => { if (cloud === c) meet(docs); }); }
function leave() { cloud = null; seen = false; state = { saving: 0, trouble: false, joined: false }; todo.clear(); changed(false); }
addEventListener('online', () => { if (todo.size) work(); });

/* ---------- what was added before there was one place for it: the Archive's pictures, photos and videos, and paper cuts ---------- */
async function gather() {
  await ready; const KEY = MOVED; try { if (!db || localStorage.getItem(KEY)) return; } catch (e) { return; }
  const from = async name => { const d = await open(name, 1, x => x.createObjectStore('own', { autoIncrement: true })); if (!d) return []; return new Promise(ok => { try { const r = d.transaction('own').objectStore('own').getAll(); r.onsuccess = () => { ok(r.result || []); d.close(); }; r.onerror = () => ok([]); } catch (e) { ok([]); } }); };
  const keep = async (r, name, into) => { const t = tick(); await put({ ...r, name: plain(name), folder: into, at: t, rev: t }, r); };
  for (const f of await from('unwell-archive')) try { await keep(isSvg(f) ? await svg(await f.text()) : await pic(f), f.name, ''); } catch (e) {}
  for (const o of await from('unwell-own-films')) try { const i = await createImageBitmap(o.blob), w = i.width / o.cols, h = i.height / o.rows, one = o.n === 1; await keep({ kind: one ? 'pic' : 'film', id: await mark(o.blob), blob: o.blob, w, h, clear: o.kind === 'cut', thumb: await small(i, w, h), ...(one ? {} : { film: { cols: o.cols, rows: o.rows, n: o.n, run: o.run, fps: o.fps } }) }, o.title, ''); } catch (e) {}
  try { const o = JSON.parse(localStorage.getItem('unwell-cuts')); if (o) await cuts(o.cuts || [], o.designs || []); } catch (e) {}
  try { localStorage.setItem(KEY, '1'); } catch (e) {} changed();
}
/* a paper cut, or a design made of them, as the quilt pattern generator keeps them: points, colors, and the size of the sheet */
const d = p => 'M' + p.map(([x, y]) => `${+(+x).toFixed(4)} ${+(+y).toFixed(4)}`).join('L') + 'Z', C6 = c => (/^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : '#222222'), good = l => l && Array.isArray(l.pts) && l.pts.length > 2 && l.pts.length < 4000 && l.pts.every(q => Array.isArray(q) && Number.isFinite(+q[0]) && Number.isFinite(+q[1]));
/* thinned the way they were when they were first brought in, so one that is here already is known for the same one */
const same = p => { const l = p.map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]); let q = l; for (let k = 2; q.length > 260; k++) q = l.filter((_, i) => i % k === 0); return q; };
async function cuts(C, D) {
  let n = 0; const into = { a: '', b: '' }, one = async (t, name, k, folderName, plainly) => { try { if (plainly && L.has(await mark(new Blob([self.Svg.clean(plainly)])))) return; const r = await svg(t); if (L.has(r.id)) return; /* one name for it on every device */ into[k] ||= folder(folderName, k === 'a' ? 'f-cuts' : 'f-cut-designs'); const at = tick(); await put({ ...r, name, folder: into[k], at, rev: at }, r); n++; if (n % 8 === 0) { changed(false); await new Promise(idle); } } catch (e) {} };
  for (const [i, c] of C.entries()) if (good(c)) { const P = same(c.pts), b = self.Svg.box(P), m = Math.max(b.w, b.h) * .02; await one(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x - m} ${b.y - m} ${b.w + 2 * m} ${b.h + 2 * m}"><path fill="${C6(c.color)}" d="${d(P)}"/></svg>`, text(c.name, 80) || `Paper cut ${i + 1}`, 'a', 'Paper cuts'); }
  for (const [i, g] of D.entries()) { const l = (g?.layers || []).filter(good), paper = /^#[0-9a-f]{6}$/i.test(g?.background?.color) && g.background.shape !== 'none' ? `<rect width="${+g.W}" height="${+g.H}" fill="${g.background.color}"/>` : ''; if (l.length && +g.W > 0 && +g.H > 0) { const all = (p, L) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${+g.W} ${+g.H}">${p}${L.map(x => `<path fill="${C6(x.color)}" d="${d(same(x.pts))}"/>`).join('')}</svg>`; await one(all(paper, l), text(g.name, 80) || `Design ${i + 1}`, 'b', 'Paper cut designs', paper || l.length > 40 ? all('', l.slice(0, 40)) : ''); } }
  changed(); return n;
}
return { ready, copy, on(f) { ears.add(f); return () => ears.delete(f); }, get state() { return { ...state }; }, get size() { return own().length; }, get: id => L.get(id), list: () => own().sort(by), folders, count: t => part(t).length, is, of, sign, options, add, folder, change, remove, file, thumb, trash, restore, wipe, cuts, gather, join, leave };
};
/* inside the studio every page shares the one the studio has */
{ let hub = null; try { hub = parent !== self && parent.hub || null; } catch (e) {} let who = ''; try { who = parent !== self && parent.studioHost?.designs?.who || ''; } catch (e) {} self.Designs = hub?.designs || self.DesignStore({ key: String(who).replace(/[^\w-]/g, '_').slice(0, 90) }); if (!hub?.designs) self.Designs.gather(); }
