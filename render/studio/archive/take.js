/* A film, as plain data: pictures one after another, the moves a person made while
   each was up, the sound under them, and the words on top. Nothing here draws or
   plays, so any moment can be changed and the film made again.

     let f = Takes.fix({ clips: [Takes.clip(shot, 4)] });     // a shot: { engine, picture, over }
     Takes.length(f); Takes.at(f, 3.2); Takes.fold(clip, 1.5) // what is up, and how it was set just then
     f = Takes.split(f, 3.2);

   `Takes.notes()` writes a film down while somebody plays the stage. */
self.Takes = (() => {
  const CUTS = { cut: 'Straight cut', fade: 'Dissolve', glitch: 'Glitch', wipe: 'Wipe', push: 'Push' }, LONG = { cut: 0, fade: .8, glitch: .6, wipe: .6, push: .5 };
  const SHAPES = { tall: ['Tall, 9:16', 1080, 1920], portrait: ['Portrait, 4:5', 1080, 1350], square: ['Square', 1080, 1080], wide: ['Wide, 16:9', 1920, 1080] };
  const BLENDS = { screen: 'Light on top', multiply: 'Seen through it', overlay: 'Soaked in', difference: 'Clash', 'source-over': 'See-through' };
  const PLACES = { top: 'Top', middle: 'Middle', low: 'Low' }, LOOKS = { bar: 'On a bar', big: 'Tall capitals', soft: 'Italic', plain: 'Plain' }, CORNERS = { tl: 'Top left', tr: 'Top right', bl: 'Bottom left', br: 'Bottom right', top: 'Top middle', free: 'Where you put it' };
  const MOST = 180, LEAST = .5, KEYS = 400, id = () => Math.random().toString(36).slice(2, 9), num = (v, a, b, or) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : or), one = (v, of, or) => (Object.hasOwn(of, String(v)) ? v : or), cents = v => Math.round(v * 100) / 100;
  const line = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').slice(0, n) : ''), color = (v, or) => (/^#[0-9a-f]{6}$/i.test(v) ? v : or), plain = o => Object.fromEntries(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).filter(([, v]) => ['string', 'boolean'].includes(typeof v) || Number.isFinite(v)).slice(0, 60));
  const layer = o => (o && typeof o === 'object' && typeof o.engine === 'string' ? { engine: o.engine, picture: { ...plain(o.picture), auto: false }, blend: one(o.blend, BLENDS, 'screen'), amount: num(o.amount, 0, 100, 70) } : null);
  /* the feedback (feedback.js), the glitch (glitch.js), the redraw (redraw.js) the text (type/stage.js) and the shader (shaders/stage.js) over it, when there is any */
  const kept = (k, o) => (o && typeof o === 'object' && (o.on || o.kept) ? { [k]: { ...plain(o) } } : {}), wet = o => ({ ...kept('fx', o.fx), ...kept('gx', o.gx), ...kept('dx', o.dx), ...kept('tx', o.tx), ...kept('sx', o.sx), ...kept('bx', o.bx) });
  /* the recording a clip came from, and where in it the clip starts. `off`: drawn again from its moves instead */
  const footage = o => (o && typeof o === 'object' && typeof o.id === 'string' && /^[\w-]{1,24}$/.test(o.id) ? { id: o.id, from: cents(num(o.from, 0, 7200, 0)), ...(o.off ? { off: true } : {}) } : null), shown = c => !!c?.seen && !c.seen.off;
  const KIND = { p: 1, o: 1, f: 1, x: 1, d: 1, t: 1, s: 1, amount: 1, bump: 1, turn: 1, grow: 1 };
  const moves = l => (Array.isArray(l) ? l : []).filter(m => m && Object.hasOwn(KIND, m.k) && Number.isFinite(m.t) && m.t >= 0 && (!['p', 'o', 'f', 'x', 'd', 't', 's'].includes(m.k) || typeof m.key === 'string' && (['string', 'boolean'].includes(typeof m.v) || Number.isFinite(m.v)))).map(m => ({ t: cents(m.t), k: m.k, ...(m.key === undefined ? {} : { key: String(m.key).slice(0, 20) }), ...(m.v === undefined ? {} : { v: m.v }), ...(m.k === 'turn' ? { x: num(m.x, -999, 999, 0), y: num(m.y, -999, 999, 0) } : {}) })).sort((a, b) => a.t - b.t).slice(0, KEYS);
  const clip = (shot, secs = 3, cut = 'cut') => ({ id: id(), name: shot.name || '', pic: shot.pic || '', engine: shot.engine, picture: { ...shot.picture, auto: false }, over: layer(shot.over), ...wet(shot), secs, cut, moves: shot.moves || [], ...(shot.seen ? { seen: footage(shot.seen) } : {}) });

  /** Anything from outside is rebuilt field by field; what isn't a film comes back as an empty one. */
  function fix(o) {
    o = o && typeof o === 'object' ? o : {}; const used = new Set(), own = v => { let k = typeof v === 'string' && /^[\w-]{1,24}$/.test(v) && !used.has(v) ? v : id(); used.add(k); return k; };
    const clips = (Array.isArray(o.clips) ? o.clips : []).filter(c => c && typeof c.engine === 'string').slice(0, 60).map(c => ({ id: own(c.id), name: line(c.name, 80), pic: /^data:image\/(jpeg|webp|png);base64,[\w+/=]+$/.test(c.pic) && c.pic.length < 40000 ? c.pic : '', engine: c.engine, picture: { ...plain(c.picture), auto: false }, over: layer(c.over), ...wet(c), secs: cents(num(c.secs, LEAST, MOST, 3)), cut: one(c.cut, CUTS, 'cut'), moves: moves(c.moves), ...(footage(c.seen) ? { seen: footage(c.seen) } : {}) }));
    const s = o.sound || {}, l = o.logo || {}, e = o.end || {};
    return { v: 1, id: own(o.id), name: line(o.name, 60) || 'A film', at: num(o.at, 0, 1e15, 0), shape: one(o.shape, SHAPES, 'tall'), loop: !!o.loop, clips, sound: { ...plain(s), from: num(s.from, 0, 60, 0), tape: typeof s.tape === 'string' ? s.tape.slice(0, 24) : '' },
      words: (Array.isArray(o.words) ? o.words : []).filter(w => w && typeof w.text === 'string').slice(0, 40).map(w => ({ id: own(w.id), text: line(w.text, 140), at: cents(num(w.at, 0, 3600, 0)), secs: cents(num(w.secs, .4, 600, 3)), place: one(w.place, PLACES, 'low'), look: one(w.look, LOOKS, 'bar'), ink: color(w.ink, '#ffffff'), bar: color(w.bar, '#0b0a16') })),
      logo: { on: !!l.on, place: one(l.place, CORNERS, 'tr'), size: num(l.size, 0, 100, 40), ...(l.place === 'free' ? { x: num(l.x, 0, 1, .5), y: num(l.y, 0, 1, .5) } : {}) }, end: { on: !!e.on, text: line(e.text, 120), secs: cents(num(e.secs, 1, 10, 2.5)), ink: color(e.ink, '#ffffff'), bar: color(e.bar, '#0b0a16') } };
  }

  const body = f => cents(f.clips.reduce((s, c) => s + c.secs, 0)), length = f => cents(body(f) + (f.end.on && f.clips.length ? f.end.secs : 0)), starts = f => { let t = 0; return f.clips.map(c => { const s = t; t = cents(t + c.secs); return s; }); };
  /** Which clip is up at `t`. The last one stays up behind the end card. */
  const at = (f, t) => { const s = starts(f); let i = 0; while (i < s.length - 1 && t >= s[i + 1] - 1e-6) i++; return i; };
  /** How a clip is set `t` seconds in: where it started, with every move up to then made. */
  function fold(c, t) { const picture = { ...c.picture }, over = c.over && { ...c.over, picture: { ...c.over.picture } }, fx = c.fx && { ...c.fx }, gx = c.gx && { ...c.gx }, dx = c.dx && { ...c.dx }, tx = c.tx && { ...c.tx }, sx = c.sx && { ...c.sx }, bx = c.bx && { ...c.bx }; for (const m of c.moves) { if (m.t > t + 1e-6) break; if (m.k === 'p') picture[m.key] = m.v; else if (m.k === 'o' && over) over.picture[m.key] = m.v; else if (m.k === 'f' && fx) fx[m.key] = m.v; else if (m.k === 'x' && gx) gx[m.key] = m.v; else if (m.k === 'd' && dx) dx[m.key] = m.v; else if (m.k === 't' && tx) tx[m.key] = m.v; else if (m.k === 's' && sx) sx[m.key] = m.v; else if (m.k === 'b' && bx) bx[m.key] = m.v; else if (m.k === 'amount' && over) over.amount = num(m.v, 0, 100, over.amount); } return { engine: c.engine, picture, over, ...(fx ? { fx } : {}), ...(gx ? { gx } : {}), ...(dx ? { dx } : {}), ...(tx ? { tx } : {}), ...(sx ? { sx } : {}), ...(bx ? { bx } : {}) }; }
  /** One recording carrying straight on over a cut: there is nothing to go between. */
  const runsOn = (a, b) => shown(a) && shown(b) && a.seen.id === b.seen.id && Math.abs(a.seen.from + a.secs - b.seen.from) < .05;
  /** How long a clip's way in really takes: never more than half of either clip. */
  const into = (f, i) => (i < 1 || runsOn(f.clips[i - 1], f.clips[i]) ? 0 : Math.min(LONG[f.clips[i].cut], f.clips[i].secs / 2, f.clips[i - 1].secs / 2));

  const swap = (f, clips) => ({ ...f, clips });
  function split(f, t) { const i = at(f, t), c = f.clips[i], x = c && cents(t - starts(f)[i]); if (!c || x < LEAST || c.secs - x < LEAST) return f; const s = fold(c, x), a = { ...c, secs: x, moves: c.moves.filter(m => m.t < x) }, b = { ...c, id: id(), ...s, cut: 'cut', ...(c.seen ? { seen: { ...c.seen, from: cents(c.seen.from + x) } } : {}), secs: cents(c.secs - x), moves: c.moves.filter(m => m.t > x + 1e-6).map(m => ({ ...m, t: cents(m.t - x) })) }; return swap(f, [...f.clips.slice(0, i), a, b, ...f.clips.slice(i + 1)]); }
  const change = (f, cid, o) => swap(f, f.clips.map(c => (c.id === cid ? { ...c, ...o } : c))), drop = (f, cid) => swap(f, f.clips.filter(c => c.id !== cid));
  const shift = (f, cid, by) => { const l = [...f.clips], i = l.findIndex(c => c.id === cid), j = i + by; if (i < 0 || j < 0 || j >= l.length) return f; [l[i], l[j]] = [l[j], l[i]]; return swap(f, l); };
  const again = (f, cid) => { const i = f.clips.findIndex(c => c.id === cid); return i < 0 ? f : swap(f, [...f.clips.slice(0, i + 1), { ...f.clips[i], id: id() }, ...f.clips.slice(i + 1)]); };
  /** The film at exactly this length. One made of scenes is stretched all through; one that was played keeps its time, and only its end moves. */
  function fit(f, secs) {
    const want = secs - (f.end.on ? f.end.secs : 0), now = body(f), least = f.clips.length * LEAST; if (!f.clips.length || want < least) return f;
    if (f.sound.tape && want < now) { let left = want; const l = []; for (const c of f.clips) { if (left < LEAST) break; const n = Math.min(c.secs, left); l.push({ ...c, secs: cents(n) }); left = cents(left - n); } if (left > 0 && l.length) l[l.length - 1].secs = cents(l[l.length - 1].secs + left); return swap(f, l); }
    if (f.sound.tape) return swap(f, f.clips.map((c, i) => (i === f.clips.length - 1 ? { ...c, secs: cents(c.secs + want - now) } : c)));
    const k = want / now, l = f.clips.map(c => ({ ...c, secs: Math.max(LEAST, cents(c.secs * k)), moves: c.moves.map(m => ({ ...m, t: cents(m.t * k) })) })); let off = cents(want - l.reduce((s, c) => s + c.secs, 0));
    for (let i = l.length; i-- && off; ) { const n = Math.max(LEAST, cents(l[i].secs + off)); off = cents(off - (n - l[i].secs)); l[i].secs = n; } return swap(f, l);
  }
  /** Every cut moved to the strongest beat near it. `beats`: [{ t, power }]. The film stays as long as it was. */
  function onBeats(f, beats, reach = .6) {
    const s = starts(f), end = body(f), edge = [0]; for (let i = 1; i < s.length; i++) { const near = beats.filter(b => Math.abs(b.t - s[i]) <= reach && b.t - edge[i - 1] >= LEAST && end - b.t >= LEAST * (s.length - i)); edge.push(near.length ? cents(near.reduce((a, b) => (b.power - Math.abs(b.t - s[i]) * .5 > a.power - Math.abs(a.t - s[i]) * .5 ? b : a)).t) : Math.max(s[i], cents(edge[i - 1] + LEAST))); } edge.push(end);
    return swap(f, f.clips.map((c, i) => ({ ...c, secs: Math.max(LEAST, cents(edge[i + 1] - edge[i])) })));
  }

  /** Written down as it is played: `tick` with how the stage is set, `did` for a knock or a turn, `cut` when a whole new picture was asked for. */
  function notes() {
    const clips = []; let from = 0, last = null, next = false; const now = t => cents(t - from), put = (t, m) => { const c = clips[clips.length - 1]; if (!c || c.moves.length >= KEYS) return; const x = now(t), was = [...c.moves].reverse().find(o => o.k === m.k && o.key === m.key); if (m.k === 'turn' && was && x - was.t < .07) { was.x += m.x; was.y += m.y; return; } if ((m.k === 'p' || m.k === 'o' || m.k === 'f' || m.k === 'x' || m.k === 'd' || m.k === 't' || m.k === 's' || m.k === 'amount') && typeof m.v === 'number' && was && x - was.t < .07) { was.v = m.v; return; } c.moves.push({ t: x, ...m }); };
    const flat = s => JSON.stringify([s.engine, s.over && [s.over.engine, s.over.blend]]);
    return {
      get clips() { return clips; }, cut() { next = true; }, did(t, m) { if (last) put(t, m); },
      tick(t, shot) {
        const s = { engine: shot.engine, picture: { ...shot.picture }, over: shot.over && { ...shot.over, picture: { ...shot.over.picture } }, /* kept even while it is off, so turning it on in the middle of a take is one more move */ fx: shot.fx && { ...shot.fx, kept: true }, gx: shot.gx && { ...shot.gx, kept: true }, dx: shot.dx && { ...shot.dx, kept: true }, tx: shot.tx && { ...shot.tx, kept: true }, sx: shot.sx && { ...shot.sx, kept: true }, bx: shot.bx && { ...shot.bx, kept: true } };
        if (!last || next || flat(s) !== flat(last)) { if (last) { const c = clips[clips.length - 1], n = now(t); if (n < LEAST) clips.pop(); else { c.secs = n; from = cents(t); } } clips.push(clip(s, 1, clips.length ? 'fade' : 'cut')); last = s; next = false; return; }
        for (const k in s.picture) if (k !== 'auto' && s.picture[k] !== last.picture[k]) put(t, { k: 'p', key: k, v: s.picture[k] }); if (s.over) { for (const k in s.over.picture) if (k !== 'auto' && s.over.picture[k] !== last.over.picture[k]) put(t, { k: 'o', key: k, v: s.over.picture[k] }); if (s.over.amount !== last.over.amount) put(t, { k: 'amount', v: s.over.amount }); } if (s.fx && last.fx) for (const k in s.fx) if (s.fx[k] !== last.fx[k]) put(t, { k: 'f', key: k, v: s.fx[k] }); if (s.gx && last.gx) for (const k in s.gx) if (s.gx[k] !== last.gx[k]) put(t, { k: 'x', key: k, v: s.gx[k] }); if (s.dx && last.dx) for (const k in s.dx) if (s.dx[k] !== last.dx[k]) put(t, { k: 'd', key: k, v: s.dx[k] }); if (s.tx && last.tx) for (const k in s.tx) if (s.tx[k] !== last.tx[k]) put(t, { k: 't', key: k, v: s.tx[k] }); if (s.sx && last.sx) for (const k in s.sx) if (k !== 'auto' && s.sx[k] !== last.sx[k]) put(t, { k: 's', key: k, v: s.sx[k] }); if (s.bx && last.bx) for (const k in s.bx) if (s.bx[k] !== last.bx[k]) put(t, { k: 'b', key: k, v: s.bx[k] }); last = s;
      },
      /** How long this picture has been up. */
      up: t => (last ? t - from : 0), face(pic, name) { const c = clips[clips.length - 1]; if (c) { c.pic = pic; c.name = name; } },
      done(t) { const c = clips[clips.length - 1]; if (c) c.secs = Math.max(LEAST, now(t)); return clips; },
    };
  }
  return { CUTS, SHAPES, BLENDS, PLACES, LOOKS, CORNERS, LEAST, fix, clip, shown, runsOn, length, body, starts, at, fold, into, split, change, drop, shift, again, fit, onBeats, notes };
})();
