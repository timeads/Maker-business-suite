/* Shows a film (take.js): the right pictures, set the right way, at any moment, with
   the way from one to the next, a second layer, the words, the logo and the end card.
   The same code draws it to look at and to keep, so what is seen is what is made.

     const show = Show({ film, w, h, small, logo, patient, reels });   // reels: recording id -> its address
     await show.start(0, hear); await show.frame(ctx, t, dt, hear);  show.free();

   `hear(t)` answers what is playing just then: { L, R, rate }. A `patient` show waits
   for pictures still loading; the other keeps going and lets them arrive. */
{
const make = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }), clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), ease = x => x * x * (3 - 2 * x);
const dice = s => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/* ---------- from one picture to the next ---------- */
function between(g, a, b, k, kind, w, h, n) {
  g.globalAlpha = 1; if (kind === 'fade') { g.drawImage(a, 0, 0, w, h); g.globalAlpha = ease(k); g.drawImage(b, 0, 0, w, h); g.globalAlpha = 1; return; }
  if (kind === 'push') { const y = Math.round(h * ease(k)); g.drawImage(a, 0, -y, w, h); g.drawImage(b, 0, h - y, w, h); return; }
  if (kind === 'wipe') { const x = Math.round(w * ease(k)); g.drawImage(a, 0, 0, w, h); if (x > 0) g.drawImage(b, 0, 0, b.width * x / w, b.height, 0, 0, x, h); return; }
  /* glitch: strips that slip sideways, each going over to the new picture once and staying there */
  const r = dice(n * 97 + 5), N = 18, slip = Math.sin(Math.PI * k) * w * .16; g.drawImage(a, 0, 0, w, h); for (let i = 0; i < N; i++) { const when = .12 + .76 * r(), way = r() * 2 - 1, from = k > when ? b : a, y = Math.floor(h * i / N), H = Math.ceil(h / N) + 1, x = way * slip; g.drawImage(from, 0, from.height * i / N, from.width, from.height / N, x, y, w, H); g.drawImage(from, 0, from.height * i / N, from.width, from.height / N, x - Math.sign(way) * w, y, w, H); }
}
/* ---------- words on top ---------- */
const FACE = { bar: ['700', '"Familjen Grotesk",sans-serif', .056, 1.24], big: ['400', 'Anton,Impact,sans-serif', .125, 1.08], soft: ['italic 400', '"Instrument Serif",Georgia,serif', .1, 1.1], plain: ['600', '"Familjen Grotesk",sans-serif', .06, 1.22] };
function lines(g, text, wide) { const out = []; for (const part of text.split('\n')) { let l = ''; for (const word of part.split(/\s+/).filter(Boolean)) { const t = l ? l + ' ' + word : word; if (l && g.measureText(t).width > wide) { out.push(l); l = word; } else l = t; } out.push(l); } return out; }
function write(g, o, w, h, inn, y, big = 1) {
  const u = Math.min(w, h), [weight, face, size, gap] = FACE[o.look], text = o.look === 'big' ? o.text.toUpperCase() : o.text; let px = u * size * big; g.save(); g.textAlign = 'center'; g.textBaseline = 'middle'; let l; for (let i = 0; i < 12; i++) { g.font = `${weight} ${px}px ${face}`; l = lines(g, text, w * .84); if (l.length <= 4 && l.every(x => g.measureText(x).width <= w * .88)) break; px *= .9; }
  const H = px * gap, top = y - H * (l.length - 1) / 2; g.globalAlpha = inn; g.translate(0, (1 - inn) * px * .4); l.forEach((x, i) => { const Y = top + i * H; if (o.look === 'bar') { const W = g.measureText(x).width + px * .8; g.fillStyle = o.bar; g.fillRect((w - W) / 2, Y - H / 2 - .5, W, H + 1); } g.fillStyle = o.ink; g.fillText(x, w / 2, Y + px * .04); }); g.restore();
}
/* ---------- a recording, shown again ---------- */
function Footage(src) {
  const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto', src }); let gone = false;
  const once = (names, ms) => new Promise(ok => { const end = () => { for (const n of names) v.removeEventListener(n, end); clearTimeout(t); ok(); }, t = setTimeout(end, ms); for (const n of names) v.addEventListener(n, end); });
  const ready = v.readyState >= 2 ? Promise.resolve() : once(['loadeddata', 'error'], 8000), last = () => (Number.isFinite(v.duration) ? Math.max(0, v.duration - .04) : 1e9);
  return {
    v, ready, get on() { return v.readyState >= 2 && v.videoWidth > 0; }, hold() { if (!v.paused) v.pause(); },
    /** Exactly this moment, and still. */
    async seek(t) { await ready; if (gone || v.error) return; if (!v.paused) v.pause(); const to = Math.min(last(), Math.max(0, t)); if (Math.abs(v.currentTime - to) < .004 && !v.seeking) return; const there = once(['seeked', 'error'], 2500); v.currentTime = to; await there; },
    /** Running, and kept in time: a little faster or slower for a small slip, a jump for a big one. */
    run(t) { if (gone || t >= last()) return v.pause(); const off = t - v.currentTime; if (Math.abs(off) > .3 && !v.seeking) v.currentTime = t; else v.playbackRate = clamp(1 + off, .85, 1.15); if (v.paused) v.play().catch(() => {}); },
    free() { gone = true; v.pause(); v.removeAttribute('src'); v.load(); },
  };
}
const mark = (g, logo, x, y, W) => { const H = W * logo.height / logo.width; g.drawImage(logo, x - W / 2, y - H / 2, W, H); return H; };
/** Where the logo is: its middle and its size. One put somewhere by hand always stays whole and on the picture. */
function spot(f, w, h, logo) {
  const tall = h > w * 1.5, W = Math.min(w, h) * (.12 + .3 * f.logo.size / 100), H = W * logo.height / logo.width, m = Math.min(w, h) * .06, up = tall ? h * .09 : m, dn = tall ? h * .2 : m, p = f.logo.place;
  if (p === 'free') return { x: clamp(f.logo.x * w, W / 2, Math.max(W / 2, w - W / 2)), y: clamp(f.logo.y * h, H / 2, Math.max(H / 2, h - H / 2)), W, H };
  return { x: p === 'top' ? w / 2 : p[1] === 'l' ? m + W / 2 : w - m - W / 2, y: p[0] === 't' ? up + H / 2 : h - dn - H / 2, W, H };
}
/** Everything that sits on the picture at `t`. Kept clear of the edges, where apps put their own buttons. */
function over(g, f, t, w, h, logo, still) {
  const tall = h > w * 1.5, Y = { top: tall ? .16 : .13, middle: .5, low: tall ? .74 : .84 }; for (const o of f.words) { const x = t - o.at; if (x < 0 || x >= o.secs || !o.text.trim()) continue; write(g, o, w, h, still ? 1 : clamp(x / .22) * clamp((o.secs - x) / .18), h * Y[o.place]); }
  const end = f.end.on ? Takes.body(f) : Infinity; if (f.logo.on && logo && t < end + .4) { const s = spot(f, w, h, logo); mark(g, logo, s.x, s.y, s.W); }
  if (t >= end) { const k = ease(clamp((t - end) / .4)); g.globalAlpha = k; g.fillStyle = f.end.bar; g.fillRect(0, 0, w, h); const W = Math.min(w, h) * .46; let y = h / 2; if (logo) { const H = W * logo.height / logo.width; mark(g, logo, w / 2, y - (f.end.text ? H * .3 : 0), W); y += H * .5 + Math.min(w, h) * .08; } g.globalAlpha = 1; if (f.end.text.trim()) write(g, { ...f.end, look: 'plain' }, w, h, k, y, 1.35); }
}

self.Show = ({ film, w, h, small, logo, patient, reels }) => {
  const seen = c => Takes.shown(c) && reels?.get(c.seen.id), foots = new Map(), pool = new Map(), at = Takes.starts(film), tall = h > w * 1.5, steady = Steady({ blocks: film.clips.some(c => c.engine === 'flash' || c.over?.engine === 'flash') }), sheets = [make(w, h), make(w, h)], page = make(w, h), pg = page.getContext('2d', { alpha: false }), runs = []; let gone = false, turn = 0;
  /* two of the same engine in a row need one each, since both are up at once */
  const slot = key => { const l = []; film.clips.forEach((c, i) => { const e = key(c), was = i && key(film.clips[i - 1]); l.push(e && e === was ? 1 - l[i - 1] : 0); }); return l; }, S1 = slot(c => (seen(c) ? '' : c.engine)), S2 = slot(c => (seen(c) ? '' : c.over?.engine)), S3 = [], S4 = slot(c => (!seen(c) && c.tx ? 'text' : '')), S5 = slot(c => (!seen(c) && c.sx ? 'veil' : '')), S6 = slot(c => (!seen(c) && c.bx ? 'blocky' : '')), wets = [null, null], tears = [null, null], pens = [null, null]; let redraw = null; film.clips.forEach((c, i) => { const a = film.clips[i - 1]; S3.push(seen(c) && a && seen(a) && a.seen.id === c.seen.id ? (Takes.runsOn(a, c) ? S3[i - 1] : 1 - S3[i - 1]) : 0); });
  const foot = (c, i) => { const k = c.seen.id + S3[i]; if (!foots.has(k)) foots.set(k, Footage(reels.get(c.seen.id))); return foots.get(k); };
  function engine(id, key, i) { const k = id + key; let e = pool.get(k); if (!e) { if (pool.size >= 7) for (const [x, o] of pool) if (o.i < i - 1) { Show.free(o.p); pool.delete(x); break; } e = { p: Pictures[id](make(2, 2), small, 7) }; } pool.delete(k); pool.set(k, e); e.i = i; return e.p; }
  /* a picture and how it is set. `auto` is off: a film does only what is written in it */
  function part(id, key, i, picture) { const p = engine(id, key, i), s = p.fix(picture); s.auto = false; p.resize(w, h, tall); return { p, s, ready: Promise.resolve(p.show(s)).catch(() => {}) }; }
  function open(i, t = 0) { const c = film.clips[i]; if (seen(c)) { const x = foot(c, i); return (runs[i] = { c, foot: x, sheet: sheets[i % 2], ready: x.ready }); } const f = Takes.fold(c, t), r = { c, main: part(c.engine, 'm' + S1[i], i, f.picture), over: f.over && { ...part(f.over.engine, 'o' + S2[i], i, f.over.picture), blend: f.over.blend, amount: f.over.amount }, fx: f.fx ? Feedback.fix(f.fx) : null, gx: f.gx ? Glitch.fix(f.gx) : null, dx: f.dx ? Redraw.fix(f.dx) : null, text: f.tx && (f.tx.on || c.moves.some(m => m.k === 't' && m.key === 'on')) ? part('text', 't' + S4[i], i, f.tx) : null, veil: f.sx && (f.sx.on || c.moves.some(m => m.k === 's' && m.key === 'on')) ? part('veil', 's' + S5[i], i, f.sx) : null, bloc: f.bx && (f.bx.on || c.moves.some(m => m.k === 'b' && m.key === 'on')) ? part('blocky', 'b' + S6[i], i, f.bx) : null, next: c.moves.findIndex(m => m.t > t), sheet: sheets[i % 2] }; if (r.next < 0) r.next = c.moves.length; r.ready = Promise.all([r.main.ready, r.over?.ready, r.text?.ready, r.veil?.ready, r.bloc?.ready]); return (runs[i] = r); }
  const cover = (g, c, W = c.width, H = c.height) => { const k = Math.max(w / W, h / H); g.drawImage(c, (w - W * k) / 2, (h - H * k) / 2, W * k, H * k); };
  const film1 = r => { const g = r.sheet.getContext('2d', { alpha: false }), v = r.foot.v; g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; cover(g, v, v.videoWidth, v.videoHeight); };
  async function step(r, t, dt, now) {
    if (r.foot) { const want = r.c.seen.from + Math.max(0, t); if (patient || t < 0) { if (t >= 0 || r.at !== want) await r.foot.seek(want); r.at = want; } else r.foot.run(want); if (r.foot.on) film1(r); return; }
    let late = null; const ask = x => { x.s = x.p.fix(x.s); x.s.auto = false; late = Promise.all([late, Promise.resolve(x.p.show(x.s)).catch(() => {})]); };
    const did = new Set(); for (; r.next < r.c.moves.length && r.c.moves[r.next].t <= t + 1e-6; r.next++) { const m = r.c.moves[r.next]; if (m.k === 'p') { r.main.s[m.key] = m.v; did.add(r.main); } else if (m.k === 'o' && r.over) { r.over.s[m.key] = m.v; did.add(r.over); } else if (m.k === 'amount' && r.over) r.over.amount = m.v; else if (m.k === 'f' && r.fx) r.fx = Feedback.fix({ ...r.fx, [m.key]: m.v }); else if (m.k === 'x' && r.gx) r.gx = Glitch.fix({ ...r.gx, [m.key]: m.v }); else if (m.k === 'd' && r.dx) r.dx = Redraw.fix({ ...r.dx, [m.key]: m.v }); else if (m.k === 't' && r.text) { r.text.s[m.key] = m.v; did.add(r.text); } else if (m.k === 's' && r.veil) { r.veil.s[m.key] = m.v; did.add(r.veil); } else if (m.k === 'b' && r.bloc) { r.bloc.s[m.key] = m.v; did.add(r.bloc); } else if (m.k === 'bump') { r.main.p.bump(); r.text?.p.bump(); r.veil?.p.bump(); r.bloc?.p.bump(); } else if (m.k === 'turn') r.main.p.turn?.(m.x, m.y); else if (m.k === 'grow') r.main.p.grow?.(m.v); }
    for (const x of did) ask(x); if (late && patient) await late;
    /* the feedback over this clip: its trails begin with it. What is patched to the picture is moved before it is drawn */
    const n = r.sheet === sheets[0] ? 0 : 1, wet = r.fx?.on ? (wets[n] ||= Feedback({ small })) : null; if (wet && !r.wet) wet.clear(); if (wet) wet.hear(now.L, now.R, now.rate, dt); const torn = r.gx?.on ? (tears[n] ||= Glitch({ small })) : null; if (torn && !r.torn) torn.clear(); if (torn) torn.hear(now.L, now.R, now.rate, dt); r.torn = !!torn; /* one redraw serves both sheets, each with its own ears */ const pen = r.dx?.on ? (pens[n] ||= Feedback.Ears()) : null; if (pen) { redraw ||= Redraw({ small }); pen.hear(now.L, now.R, now.rate, dt); }
    let bent = r.main.s; if (wet) bent = Feedback.turned(bent, r.main.p.knobs(r.main.s), r.fx, wet.sig); if (torn) bent = Feedback.turned(bent, r.main.p.knobs(r.main.s), r.gx, torn.sig); if (pen) bent = Feedback.turned(bent, r.main.p.knobs(r.main.s), r.dx, pen.sig); if (bent !== r.main.s || r.bent) { r.bent = bent !== r.main.s; const x = Promise.resolve(r.main.p.show(bent)).catch(() => {}); if (patient) await x; } r.wet = !!wet;
    const g = r.sheet.getContext('2d', { alpha: false }); const text = r.text?.s.on ? r.text : null, lay = () => { if (!text) return; g.globalAlpha = text.s.amount / 100; g.globalCompositeOperation = text.s.blend; g.drawImage(text.p.canvas, 0, 0, w, h); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }; for (const x of [r.main, r.over, text]) if (x) { x.p.hear(now.L, now.R, now.rate, dt); x.p.draw(dt, { live: true, tall, screen: [w * .4, h * .4, 14], over: x === r.over }); }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; cover(g, r.main.p.canvas); if (r.over) { let thick = r.over.amount; if (wet) thick = Feedback.layer(thick, r.fx, wet.sig); if (torn) thick = Feedback.layer(thick, r.gx, torn.sig); if (pen) thick = Feedback.layer(thick, r.dx, pen.sig); g.globalAlpha = thick / 100; g.globalCompositeOperation = r.over.blend; cover(g, r.over.p.canvas); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; } const tear = () => { if (torn) g.drawImage(torn.draw(r.sheet, r.gx, dt), 0, 0, w, h); }, under = r.gx?.where === 'under', redo = () => { if (pen) g.drawImage(redraw.draw(r.sheet, r.dx, dt, pen.sig), 0, 0, w, h); }, late1 = r.dx?.where === 'last'; if (text?.s.under) lay(); if (r.bloc?.s.on) { r.bloc.p.hear(now.L, now.R, now.rate, dt); g.drawImage(r.bloc.p.over(r.sheet), 0, 0, w, h); } if (r.veil?.s.on) { r.veil.p.hear(now.L, now.R, now.rate, dt); g.drawImage(r.veil.p.over(r.sheet, r.veil.s), 0, 0, w, h); } if (!late1) redo(); if (under) tear(); if (wet) g.drawImage(wet.draw(r.sheet, r.fx, dt), 0, 0, w, h); if (!under) tear(); if (late1) redo(); if (text && !text.s.under) lay();
  }
  /** Where the picture is up to at `t`, every clip that is up moved on by `dt`, without the words. */
  async function picture(t, dt, hear) {
    const i = Takes.at(film, t), now = hear(t), r = runs[i] || open(i), wait = i ? Takes.into(film, i) : 0, x = t - at[i]; if (patient) await r.ready; const mix = x < wait && runs[i - 1];
    await step(r, x, dt, now); if (mix) await step(mix, mix.c.secs + x, dt, now);
    /* the next one is made ready early, and moves unseen for a second first, so it never arrives half drawn */
    if (i + 1 < film.clips.length && !mix) { const n = runs[i + 1] || open(i + 1); if (at[i + 1] - t < 1 && (!n.foot || n.foot !== r.foot)) { if (patient) await n.ready; const x = step(n, -1, dt, now); if (patient || !n.foot) await x; } }
    if (i && !mix && runs[i - 1]?.foot && runs[i - 1].foot !== r.foot) runs[i - 1].foot.hold();
    if (gone) return page; if (mix) between(pg, mix.sheet, r.sheet, x / wait, r.c.cut, w, h, i); else pg.drawImage(r.sheet, 0, 0); return steady.pass(page, dt);
  }
  return {
    w, h, picture, over: (g, t) => over(g, film, t, w, h, logo),
    /** Gets ready to go from `t`: loads the picture and lets it move for a second. `each` sees every one of those frames. */
    async start(t, hear, each, dt = 1 / 30) { runs.length = 0; const i = Takes.at(film, t), r = open(i, t - at[i]), me = ++turn; await r.ready; for (let n = 30; n > 0; n--) { if (gone || me !== turn) return false; const x = t - n * dt; await step(r, -1, dt, hear(x)); if (each) { pg.drawImage(r.sheet, 0, 0); await each(steady.pass(page, dt), n); } if (n % 6 === 0) await new Promise(ok => setTimeout(ok)); } return true; },
    /** One moment, held still: exact for a recording; for a drawn clip, how it was set just then. */
    async still(t, hear, n = 30, dt = 1 / 30) { runs.length = 0; const i = Takes.at(film, t), x = t - at[i], r = open(i, x), me = ++turn; await r.ready; if (gone || me !== turn) return null; if (r.foot) { await r.foot.seek(r.c.seen.from + x); if (r.foot.on) film1(r); } else for (; n > 0; n--) { await step(r, -1, dt, hear(t - n * dt)); if (n % 6 === 0) await new Promise(ok => setTimeout(ok)); if (gone || me !== turn) return null; } pg.globalAlpha = 1; pg.drawImage(r.sheet, 0, 0); return page; },
    async frame(g, t, dt, hear) { const c = await picture(t, dt, hear); if (gone) return; g.globalAlpha = 1; g.drawImage(c, 0, 0, g.canvas.width, g.canvas.height); g.save(); g.scale(g.canvas.width / w, g.canvas.height / h); over(g, film, t, w, h, logo); g.restore(); },
    free() { gone = true; for (const x of foots.values()) x.free(); foots.clear(); for (const { p } of pool.values()) Show.free(p); pool.clear(); for (const x of [...wets, ...tears, redraw]) x?.free(); },
  };
};
/* a browser holds only so many of these at once, so one that is finished with gives its place back */
Show.free = p => { try { p.free ? p.free() : p.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (e) {} };
Show.words = write; Show.over = over; Show.spot = spot;
}
