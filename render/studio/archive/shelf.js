/* The saved scenes. They are kept in this browser, and with the person's account
   when the page around this one offers it, so a phone and a computer show the
   same ones. Nothing here draws: `changed` is called when the list is different.

     const shelf = SceneShelf({ S, keep, changed, engines });   // S.mine, S.gone, S.drop
     shelf.add(scene); shelf.remove(scene); shelf.back(scene)    // back: undo a removal
     shelf.change(scene, { name, folder }); shelf.kept()          // kept: what `extra` holds (color sets, stars) has changed
     shelf.join(db, userId);                                     // from then on, in step

   A scene this browser has that the account hasn't seen is sent. One the account
   had and has no longer was removed on another device, and goes here too. */
self.SceneShelf = ({ S, keep, changed, engines, extra }) => {
  const STARTERS = 'starters', KEPT = 'kept', text = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : ''), small = o => o && typeof o === 'object' && !Array.isArray(o) && Object.values(o).every(v => ['string', 'number', 'boolean'].includes(typeof v)), born = s => (Number.isFinite(s.at) ? s.at : parseInt(String(s.id).slice(1), 36) || 0);
  const PIC = /^data:image\/(jpeg|webp|png);base64,[\w+/=]+$/; let cloud = null, seen = false, busy = new Set();
  S.mine = S.mine.filter(s => s && typeof s.id === 'string'); S.drop ||= []; S.goneAt ||= 0; S.keptAt ||= 0;
  /* anything from outside is rebuilt field by field, and left out if it isn't a scene */
  const layer = o => (o && Object.hasOwn(engines, o.engine) && small(o.picture) ? { engine: o.engine, picture: { ...o.picture }, blend: text(o.blend, 20), amount: Number.isFinite(o.amount) ? Math.min(100, Math.max(0, o.amount)) : 70 } : null);
  const read = (id, d) => { try { const o = JSON.parse(d.json); if (!Object.hasOwn(engines, o.engine) || !small(o.picture) || !small(o.sound)) return null; return { id, at: +d.at || 0, name: String(o.name || 'A scene').slice(0, 120), pic: PIC.test(d.pic) && d.pic.length < 40000 ? d.pic : '', engine: o.engine, picture: { ...o.picture }, sound: { ...o.sound }, ...(layer(o.over) ? { over: layer(o.over) } : {}), ...(small(o.fx) ? { fx: Feedback.fix(o.fx) } : {}), ...(small(o.gx) ? { gx: Glitch.fix(o.gx) } : {}), ...(small(o.dx) ? { dx: Redraw.fix(o.dx) } : {}), ...(small(o.tx) ? { tx: Lettering.fix(o.tx) } : {}), ...(small(o.sx) ? { sx: Veil.fix(o.sx) } : {}), ...(small(o.bx) ? { bx: Blocky.fix(o.bx) } : {}), ...(text(o.folder, 40) ? { folder: text(o.folder, 40) } : {}), rev: +d.rev || 0, up: 1 }; } catch (e) { return null; } };
  const write = (id, make) => { if (!cloud || busy.has(id)) return Promise.resolve(false); busy.add(id); return Promise.resolve().then(make).then(() => true, () => false).then(ok => { busy.delete(id); return ok; }); };
  const send = s => write(s.id, () => cloud.doc(s.id).set({ json: JSON.stringify({ name: s.name, engine: s.engine, picture: s.picture, sound: s.sound, ...(s.over ? { over: s.over } : {}), ...(s.fx ? { fx: s.fx } : {}), ...(s.gx ? { gx: s.gx } : {}), ...(s.dx ? { dx: s.dx } : {}), ...(s.tx ? { tx: s.tx } : {}), ...(s.sx ? { sx: s.sx } : {}), ...(s.bx ? { bx: s.bx } : {}), ...(s.folder ? { folder: s.folder } : {}) }), pic: s.pic, at: born(s), rev: s.rev || 0 })).then(ok => { if (!ok) return; if (S.mine.includes(s)) { s.up = 1; keep(); if (s.late) { s.late = 0; send(s); } } else if (S.drop.includes(s.id)) take(s.id); });
  const take = id => write(id, () => cloud.doc(id).delete());
  const starters = () => { const at = S.goneAt; return write(STARTERS, () => cloud.doc(STARTERS).set({ json: JSON.stringify(S.gone), at })).then(ok => { if (ok && S.goneAt !== at) starters(); }); };
  /* color sets, stars and the brand: one document, and the newest of it wins */
  const kept = () => { const at = S.keptAt; return write(KEPT, () => cloud.doc(KEPT).set({ json: JSON.stringify(extra.get()), at })).then(ok => { if (ok && S.keptAt !== at) kept(); }); };
  /* what the account holds, against what is here */
  function meet(docs) {
    const start = docs.find(d => d.id === STARTERS), own = docs.find(d => d.id === KEPT), rest = docs.filter(d => d.id !== STARTERS && d.id !== KEPT), there = new Set(rest.map(d => d.id)); seen = true;
    const got = rest.filter(d => !S.drop.includes(d.id)).map(d => S.mine.find(s => s.id === d.id && s.up && (s.rev || 0) >= (+d.data.rev || 0)) || read(d.id, d.data)).filter(Boolean), have = new Set(got.map(s => s.id));
    const mine = S.mine.filter(s => !have.has(s.id) && !s.up); for (const s of S.mine) if (there.has(s.id)) s.up = 1;
    S.mine = [...got, ...mine].sort((a, b) => born(b) - born(a)); S.drop = S.drop.filter(id => there.has(id)); for (const id of S.drop) take(id); for (const s of mine) if (!there.has(s.id)) send(s);
    if (start && +start.data.at > S.goneAt) { try { const l = JSON.parse(start.data.json); if (Array.isArray(l)) { S.gone = l.filter(x => typeof x === 'string').slice(0, 100); S.goneAt = +start.data.at; } } catch (e) {} } else if (S.goneAt && !(start && +start.data.at === S.goneAt)) starters();
    if (extra) { if (own && +own.data.at > S.keptAt) { try { extra.set(JSON.parse(own.data.json)); S.keptAt = +own.data.at; } catch (e) {} } else if (S.keptAt && !(own && +own.data.at === S.keptAt)) kept(); }
    keep(); changed();
  }
  return {
    get joined() { return !!cloud && seen; },
    add(s) { const was = S.mine; S.mine = [s, ...S.mine]; if (!keep()) { S.mine = was; return false; } send(s); return true; },
    remove(s) { S.mine = S.mine.filter(x => x !== s); if (s.up || busy.has(s.id)) { S.drop = [...S.drop, s.id]; take(s.id); } keep(); },
    back(s) { S.drop = S.drop.filter(id => id !== s.id); s.up = 0; S.mine = [...S.mine, s].sort((a, b) => born(b) - born(a)); keep(); const go = () => (busy.has(s.id) ? setTimeout(go, 150) : S.mine.includes(s) && send(s)); go(); },
    /** A new name or folder for a scene. */
    change(s, o) { Object.assign(s, o, { rev: Date.now() }); s.up = 0; keep(); if (busy.has(s.id)) s.late = 1; else send(s); },
    /** Something in `extra` is different now. */
    kept() { S.keptAt = Date.now(); keep(); if (cloud) kept(); },
    gone(list) { S.gone = list; S.goneAt = Date.now(); keep(); starters(); },
    join(db, id) { const at = `data/users/${id}/lists/scenes`; cloud = { doc: k => db.doc(`${at}/${k}`) }; return db.collection(at).onSnapshot(q => { if (!q.metadata?.fromCache) meet(q.docs.map(d => ({ id: d.id, data: d.data() || {} }))); }, () => {}); },
    /* back on the internet: whatever didn't get there goes now */
    again() { if (!cloud || !seen) return; for (const s of S.mine) if (!s.up) send(s); for (const id of S.drop) take(id); },
  };
};
