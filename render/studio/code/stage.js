/* Unwell live code: the track that is playing, written out, every part of it lighting up as
   it sounds. A picture like any other, or a layer over one.

     const a = new LiveCode(canvas); a.set({ layout, size, dim, … }); a.palette(name);
     each frame:  a.hear(L, R, rate, dt);  a.draw(dt, over);

   A track written as a recipe (archive/recipe.js) shows the recipe itself. Any other shows its
   drums and the notes it is playing, and a sound that isn't ours shows how low and high it is.
   What is heard and when comes from Signals.heard, so a film draws the same way every time. */
{
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, ease = t => { t = clamp(t); return t * t * (3 - 2 * t); }, rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), blend = (a, b, t) => { const p = rgb(a), q = rgb(b); return `rgb(${p.map((v, i) => Math.round(mix(v, q[i], clamp(t)))).join()})`; }, light = h => { const [r, g, b] = rgb(h); return r * .3 + g * .59 + b * .11; };
const FONT = '"Martian Mono",ui-monospace,Menlo,Consolas,monospace', here = document.currentScript.src, face = (() => { try { const f = new FontFace('Martian Mono', `url(${new URL('martian-mono-latin-500-normal.woff2', here).href})`); document.fonts.add(f); return f.load().catch(() => {}); } catch (e) { return Promise.resolve(); } })();
const PALETTES = { Terminal: ['#0c1210', '#6ef2a0', '#f4d35e', '#ff7a59', '#e6f5ec'], Blueprint: ['#10275c', '#ffd34d', '#7cc8ff', '#ff8f70', '#eef4ff'], Riso: ['#f6efe2', '#ff4f38', '#1b55d9', '#0f8a63', '#1a1713'], Plum: ['#1d0f26', '#ff6fb5', '#8f7bff', '#ffb454', '#f8ecff'], Marigold: ['#ffc12e', '#d72a1d', '#14379b', '#0f6b52', '#1c1204'], Chalk: ['#20312b', '#f6d58a', '#f2a3a0', '#9fd3e6', '#f4f2e8'], Carbon: ['#0b0b0c', '#ff5a1f', '#f1efe9', '#8d8d93', '#f6f4ee'], Mint: ['#dff3e6', '#e0431c', '#0b6b8a', '#6b3fa0', '#12251c'] };
const LAYOUTS = { page: 'Page', close: 'Close up', rings: 'Rings', wall: 'Wall' }, GROUNDS = { full: 'Solid', plate: 'Tags', clear: 'Clear, as a layer' };
const KIT = { k: 'kick', c: 'clap', s: 'snare', h: 'hat', o: 'open', y: 'shaker', r: 'rim', g: 'conga', G: 'conga', i: 'ride', w: 'bell', T: 'tom' }, PITCH = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'], letter = f => (f > 20 ? PITCH[((Math.round(12 * Math.log2(f / 55)) % 12) + 12) % 12] : 'x');

/* how lit something is, so long after it was heard. A long note stays up longer */
const glow = o => (.55 + .45 * clamp(o.v)) * Math.exp(-o.age * (o.n > 2 ? 1.6 : 4.5));
/* ---------- what there is to read ---------- */
const sheets = new Map();
/** A style as lines: { key, name, cells, ink }, or `live` when what it plays is written down as it goes. */
function sheet(id) {
  if (sheets.has(id)) return sheets.get(id); const S = self.Signals?.STYLES[id]; let o;
  if (!S) o = { name: 'listening', head: ['low, middle and high'], rows: [['low', 1], ['mid', 2], ['high', 3]].map(([k, ink]) => ({ key: k, name: k, ink, meter: 1 })) };
  else { const L = S.recipe && self.Recipe ? Recipe.lines(S.recipe) : null;
    if (L) o = { name: L[0][1].toLowerCase(), head: L.slice(1).filter(x => !x[0]).map(x => x[1]), rows: L.filter(x => x[0]).map(([key, name, p]) => ({ key, name, cells: [...p], ink: key[0] === 'd' ? 1 : Recipe.SOUNDS[name]?.low ? 2 : 3 })) };
    else { const live = [['low', 2], ['mid', 3], ['high', 3]].map(([k, ink]) => ({ key: k, name: k, ink, live: 1 })), kit = Object.entries(S.kit || {}).filter(([k, p]) => KIT[k] && typeof p === 'string' && p).map(([k, p]) => ({ key: 'd:' + k, name: KIT[k], cells: [...p], ink: 1 })); o = { name: S.name.toLowerCase(), head: [`tempo ${S.bpm}`, ...(S.form ? [S.form.map(x => x.join('')).join(' ')] : [])], rows: [...kit, ...live, ...(kit.length ? [] : [{ key: 'air', name: 'air', ink: 1, live: 1 }])] }; } }
  if (sheets.size > 60) sheets.clear(); sheets.set(id, o); return o;
}

self.LiveCode = class LiveCode {
  constructor(canvas, { seed = 7 } = {}) { this.canvas = canvas; this.g = canvas.getContext('2d'); this.ear = new self.Ear(); this.time = 0; this.seed = seed; this.react = 1; this.near = 1; this.s = { layout: 'page', ground: 'full', size: .5, dim: .5, lean: 0, head: true, seed }; this.hits = new Map(); this.trail = new Map(); this.knock = 0; this.palette('Terminal'); this.resize(canvas.width, canvas.height); }
  palette(k) { this.pal = k; const c = PALETTES[k] || (Array.isArray(k) ? k : PALETTES.Terminal); this.c = c; this.dark = light(c[0]) < 128; this.base = null; }
  set(o) { Object.assign(this.s, o); this.base = null; }
  resize(w, h) { this.w = w; this.h = h; this.canvas.width = w; this.canvas.height = h; this.base = null; }
  hear(L, R, rate, dt) { this.ear.hear(L, R, rate, dt); this.time += dt; this.listen(dt); }
  bump() { this.knock = 1; }
  /** Where the music is: the step that is sounding, how far into it, and how lately each part was heard. */
  listen(dt) {
    const N = self.Signals?.heard, hits = this.hits; hits.clear(); this.knock *= Math.exp(-dt * 5);
    if (!N) { this.id = ''; this.step = Math.floor(this.time * 8); this.part = this.time * 8 % 1; for (const [k, v] of [['low', this.ear.low], ['mid', this.ear.mid], ['high', this.ear.high]]) hits.set(k, { age: 0, v, n: 0 }); return; }
    this.id = N.style; const T = N.tape, at = N.at, far = at - N.rate * 2.2; let lo = 0, hi = T.length; while (lo < hi) { const m = (lo + hi) >> 1; if (T[m].t <= at) lo = m + 1; else hi = m; } let found = 0, last = 0, wait = [];
    for (let i = lo - 1; i >= 0 && T[i].t > far; i--) { const o = T[i]; if (o.k === '') { if (!found) { this.step = o.v; last = o.t; let next = 0; for (let j = lo; j < T.length && !next; j++) if (T[j].k === '') next = T[j].t; this.part = clamp((at - o.t) / Math.max(1, (next || o.t + N.rate * .09) - o.t)); found = 1; } wait = wait.filter(x => { if (x.t < o.t) return true; x.h.at.set(o.v, Math.max(x.h.at.get(o.v) || 0, glow(x))); return false; }); continue; } if (!hits.has(o.k)) hits.set(o.k, { age: (at - o.t) / N.rate, v: o.v, f: o.f, n: o.n, at: new Map() }); const h = hits.get(o.k); wait.push({ t: o.t, v: o.v, n: o.n, age: (at - o.t) / N.rate, h }); }
    /* what has no pattern of its own is written down as it comes: the last bar of it */
    if (!found) { this.step = Math.floor(this.time * 8); this.part = 0; } for (const k of ['low', 'mid', 'high', 'air']) { const h = hits.get(k); let c = this.trail.get(k); if (!c || c.id !== N.style) this.trail.set(k, c = { id: N.style, cells: Array(16).fill('.'), at: -1, t: -1 }); const s = ((this.step % 16) + 16) % 16; if (c.at !== this.step) { c.at = this.step; c.cells[s] = '.'; } if (h && h.age * N.rate <= at - last + N.rate * .03 && c.cells[s] === '.') c.cells[s] = k === 'air' ? 'x' : letter(h.f); }
  }
  /** How lit a part is, and the look of each of its sixteen places in this bar. */
  lit(r) { const h = this.hits.get(r.key); return h ? clamp(r.meter ? h.v : glow(h)) : 0; }
  /* each place in the bar stays lit where it was struck, and a held note fills up as it goes */
  spot(r, c, i) { if (r.meter) return c === '|' ? .9 : 0; const h = this.hits.get(r.key); if (!h) return 0; const back = ((this.step - i) % 16 + 16) % 16, at = this.step - back; return h.at.get(at) || (h.n > back && back < 15 ? glow(h) * .7 : 0); }
  cells(r) { if (r.meter) { const v = this.lit(r) * 16; return Array.from({ length: 16 }, (_, i) => (i < v ? '|' : '.')); } if (r.live) return this.trail.get(r.key)?.cells || Array(16).fill('.'); const n = r.cells.length, from = Math.floor(this.step / 16) * 16; return Array.from({ length: 16 }, (_, i) => r.cells[(((from + i) % n) + n) % n]); }
  /* one place of a pattern: a dot, a line for a note held on, or what is written, on a block of color while it sounds */
  cell(ch, x, y, w, h, ink, on, px, bare) {
    const g = this.g, C = this.c, quiet = Math.max(this.plate ? .5 : 0, mix(.16, .62, this.s.dim)); /* over a picture, each letter stands on a tag of its own, so what is under it still shows between them */ if (this.plate && !bare && ch !== '.') { g.fillStyle = C[0]; if (ch === '-') g.fillRect(x - w * .05, y + h * .5 - px * .24, w * 1.1, px * .48); else g.fillRect(x, y, w, h); } if (on > .04 && !bare) { const k = 1 - .06 * (1 - on) * this.react; g.globalAlpha = clamp(on * 1.15); g.fillStyle = C[ink]; g.fillRect(x + w * (1 - k) / 2, y + h * (1 - k) / 2, w * k, h * k); g.globalAlpha = 1; }
    if (ch === '.') { g.fillStyle = C[4]; g.globalAlpha = quiet * .55; const d = Math.max(1.5, px * .13); g.fillRect(x + w / 2 - d / 2, y + h / 2 - d / 2, d, d); g.globalAlpha = 1; return; }
    if (ch === '-' ) { g.fillStyle = on > .5 ? C[0] : C[ink]; g.globalAlpha = on > .5 ? 1 : quiet; g.fillRect(x + w * .08, y + h / 2 - Math.max(1, px * .06), w * .84, Math.max(2, px * .12)); g.globalAlpha = 1; return; }
    const size = ch.length > 1 ? px * (ch.length > 2 ? .5 : .68) : px; g.font = `500 ${size}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = on > .45 ? C[0] : blend(C[0], C[ink], quiet + .3); g.fillText(ch, x + w / 2, y + h / 2 + size * .04);
  }
  row(r, x, y, w, h, px, cols = 16, rows = 1) { const L = this.cells(r), cw = w / cols, ch = h / rows; L.forEach((c, i) => { const trail = this.spot(r, c, i); this.cell(r.meter && c === '|' ? '-' : c, x + (i % cols) * cw + cw * .04, y + Math.floor(i / cols) * ch + ch * .04, cw * .92, ch * .92, r.ink, trail, px); }); }
  words(t, x, y, px, color, align = 'left') { const g = this.g; g.font = `500 ${px}px ${FONT}`; g.textAlign = align; g.textBaseline = 'middle'; if (this.plate) { const W = g.measureText(t).width, p = px * .35; g.fillStyle = this.c[0]; g.fillRect((align === 'center' ? x - W / 2 : x) - p, y - px * .78, W + p * 2, px * 1.5); } g.fillStyle = color; g.fillText(t, x, y); }
  fit(t, px, wide) { this.g.font = `500 ${px}px ${FONT}`; const w = this.g.measureText(t).width; return w > wide ? px * wide / w : px; }

  draw(dt, over) {
    const { g, w, h, c: C, s } = this, S = sheet(this.id); if (S !== this.was) { this.was = S; this.base = null; } g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; const ground = over && s.ground === 'full' ? 'plate' : s.ground; g.clearRect(0, 0, w, h); if (ground === 'full') { g.fillStyle = C[0]; g.fillRect(0, 0, w, h); }
    this.plate = ground === 'plate'; const k = this.near * (1 + .012 * this.react * this.ear.hit + .05 * this.knock); g.translate(w / 2, h / 2); g.rotate(s.lean * .22); g.scale(k, k); g.translate(-w / 2, -h / 2); this[s.layout](S); g.setTransform(1, 0, 0, 1, 0, 0);
  }
  /* everything, top to bottom */
  page(S) {
    const { w, h, c: C, s } = this, u = Math.min(w, h), m = u * .07, tall = h > w * .95, big = .7 + s.size * .6, R = S.rows, W = (w - m * 2) * Math.min(1, big), x = (w - W) / 2, head = s.head ? (tall ? u * .29 : u * .245) * Math.min(1.1, big) : 0;
    const label = tall ? 0 : W * .17, lh = tall ? u * .034 * big : 0, room = h - m * 2 - head, per = clamp(room / R.length, 0, (tall ? u * .135 : u * .11) * big), H = head + per * R.length, slack = Math.max(0, H - (h - m * 2)), y0 = slack ? m - slack * (.5 - .5 * Math.cos((this.step + this.part) / 256 * TAU)) : (h - H) / 2;
    if (head) { const t = this.fit(S.name, u * .078 * big, W); this.words(S.name, x, y0 + t * .6, t, C[4]); S.head.forEach((l, i) => { const p = this.fit(l, u * (tall ? .03 : .026) * big, W); this.words(l, x, y0 + t * 1.45 + (i + .4) * u * (tall ? .05 : .036) * big, p, blend(C[0], C[4], .62)); }); }
    const top = y0 + head, ch = per - lh - per * .1, cw = (W - label) / 16, px = Math.min(cw * 1.05, ch * .66), now = ((this.step % 16) + 16) % 16; this.g.globalAlpha = .13; this.g.fillStyle = C[4]; this.g.fillRect(x + label + now * cw, top, cw, per * R.length); this.g.globalAlpha = 1;
    R.forEach((r, i) => { const y = top + per * i, on = this.lit(r), color = blend(C[0], C[r.ink], .55 + .45 * on); if (tall) this.words(r.name, x + cw * .04, y + lh * .6, lh * .72, color); else this.words(r.name, x, y + per * .5, Math.min(per * .42, label * .17), color); this.row(r, x + label, y + lh, W - label, ch, px); });
  }
  /* a few parts at a time, as big as they go, changing every two bars */
  close(S) {
    const { w, h, c: C, s } = this, tall = h > w * .95, R = S.rows, n = clamp(Math.round(mix(tall ? 6 : 5, tall ? 2 : 1.5, s.size)), 1, R.length), beat = this.step + this.part, turn = Math.floor(beat / 32), p = ease((beat / 32 % 1) * 32 / 2.5), order = [...R].map((r, i) => [((i * 7 + 3) % 11) + (i % 3) * .1, r]).sort((a, b) => a[0] - b[0]).map(x => x[1]), pick = t => Array.from({ length: n }, (_, i) => order[(((t * n + i) % R.length) + R.length) % R.length]), m = Math.min(w, h) * .05, each = (h - m * 2) / n, cols = tall ? 8 : 16, rows = tall ? 2 : 1;
    const show = (L, dy) => L.forEach((r, i) => { const y = m + each * i + dy; if (y > h || y + each < 0) return; const lh = Math.min(each * .2, Math.min(w, h) * .07), on = this.lit(r), H = each - lh - each * .1, cw = (w - m * 2) / cols; this.words(r.name, m, y + lh * .6, lh * .66, blend(C[0], C[r.ink], .55 + .45 * on)); this.row(r, m, y + lh, w - m * 2, H, Math.min(cw * 1.05, H / rows * .74), cols, rows); });
    if (p < 1 && turn > 0 && R.length > n) show(pick(turn - 1), -h * p); show(pick(turn), p < 1 && turn > 0 && R.length > n ? h * (1 - p) : 0);
  }
  /* each part a ring, and the bar goes round like a hand on a clock */
  rings(S) {
    const { g, w, h, c: C, s } = this, R = S.rows, u = Math.min(w, h), far = u * (.4 + .16 * s.size), near = u * .12, gap = (far - near) / R.length, cx = w / 2, cy = h / 2, now = ((this.step % 16) + 16) % 16, a0 = -Math.PI / 2, one = TAU / 16; if (this.plate) { g.globalAlpha = .82; g.fillStyle = C[0]; g.beginPath(); g.arc(cx, cy, far + gap * .6, 0, TAU); g.fill(); g.globalAlpha = 1; }
    g.fillStyle = C[4]; g.globalAlpha = .13; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, far + gap * .3, a0 + (now - .5) * one, a0 + (now + .5) * one); g.fill(); g.globalAlpha = 1;
    R.forEach((r, j) => { const rad = far - gap * (j + .5), L = this.cells(r), lit = this.lit(r), px = Math.min(gap * .74, rad * one * .8); g.strokeStyle = blend(C[0], C[r.ink], .2 + .8 * lit); g.lineWidth = Math.max(1, gap * .04); g.beginPath(); g.arc(cx, cy, rad - gap / 2, 0, TAU); g.stroke(); L.forEach((c, i) => { const on = this.spot(r, c, i), a = a0 + i * one; if (on > .04) { g.globalAlpha = clamp(on * 1.15); g.fillStyle = C[r.ink]; g.beginPath(); g.arc(cx, cy, rad + gap * .46, a - one * .46, a + one * .46); g.arc(cx, cy, rad - gap * .46, a + one * .46, a - one * .46, true); g.fill(); g.globalAlpha = 1; } g.save(); g.translate(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad); g.rotate(a + Math.PI / 2); this.cell(r.meter && c === '|' ? '-' : c, -px / 2, -px / 2, px, px, r.ink, on, px, 1); g.restore(); }); });
    if (s.head) { const t = this.fit(S.name, near * .34, near * 1.5); this.words(S.name, cx, cy, t, C[4], 'center'); }
  }
  /* the whole thing as wallpaper, line after line */
  wall(S) {
    const { g, w, h, c: C, s } = this, px = Math.round(Math.min(w, h) * mix(.018, .05, s.size)), R = S.rows; g.font = `500 ${px}px ${FONT}`; const cw = g.measureText('x').width, lh = px * 1.62, cols = Math.ceil(w / cw) + 1, n = Math.ceil(h / lh) + 1, LAB = 8, unit = LAB + 17; /* the line under the words that are lit is drawn once and kept */
    const key = `${this.pal}${px}${w}${h}${S.name}${s.dim}${this.plate}${Math.floor(this.step / 16) % 4}${S.rows.some(r => r.live || r.meter) ? this.step : ''}`; const all = R.map(r => this.cells(r)), quiet = mix(.12, .5, s.dim);
    if (!this.base || this.baseKey !== key) { const b = this.base || document.createElement('canvas'); if (b.width !== w || b.height !== h) { b.width = w; b.height = h; } const q = b.getContext('2d'); q.clearRect(0, 0, w, h); if (this.plate) { q.globalAlpha = .62; q.fillStyle = C[0]; q.fillRect(0, 0, w, h); q.globalAlpha = 1; } q.font = g.font; q.textBaseline = 'middle'; q.textAlign = 'left'; for (let y = 0; y < n; y++) { const r = R[y % R.length], L = all[y % R.length].map(c => c[0]).join(''), t = (r.name.slice(0, LAB - 1).padEnd(LAB) + L + ' ').repeat(Math.ceil(cols / unit) + 1).slice((y * 5) % unit); q.fillStyle = blend(C[0], C[r.ink], quiet); q.fillText(t, 0, (y + .5) * lh); } this.base = b; this.baseKey = key; } g.drawImage(this.base, 0, 0);
    g.textBaseline = 'middle'; g.textAlign = 'left'; for (let y = 0; y < n; y++) { const r = R[y % R.length], lit = this.lit(r); if (lit < .05) continue; const L = all[y % R.length], off = (y * 5) % unit, Y = (y + .5) * lh; for (let x = -off; x < cols; x += unit) { g.globalAlpha = lit; g.fillStyle = C[r.ink]; g.fillText(r.name.slice(0, LAB - 1), x * cw, Y); for (let i = 0; i < 16; i++) { const on = this.spot(r, L[i], i); if (on < .05) continue; const X = (x + LAB + i) * cw; g.globalAlpha = on; g.fillStyle = C[r.ink]; g.fillRect(X, Y - lh * .46, cw, lh * .9); g.fillStyle = C[0]; g.fillText(L[i][0], X, Y); } } } g.globalAlpha = 1;
  }
};
LiveCode.PALETTES = PALETTES; LiveCode.LAYOUTS = LAYOUTS; LiveCode.ready = face;

/* ---------- on the stage, in the same words as every picture there ---------- */
const roll = () => 1 + Math.floor(Math.random() * 1e9), any = l => l[Math.floor(Math.random() * l.length)], some = (a, b) => Math.round(a + Math.random() * (b - a)), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, of = Object.entries;
if (self.Pictures) Pictures.code = (canvas, small, seed = roll()) => {
  const a = new LiveCode(canvas, { seed }), START = { layout: 'page', ground: 'full', pal: 'Terminal', seed: 7, head: true, auto: false, react: calm ? 20 : 55, size: 50, dim: 45, lean: 50 }; let autoAt = 0;
  return {
    name: 'Live code', dye: 'archive', sets: PALETTES, canvas, ear: a.ear, base: () => START,
    fix(o) { const s = Object.fromEntries(of(START).map(([n, v]) => [n, o && typeof o[n] === typeof v && (typeof v !== 'number' || Number.isFinite(o[n])) ? o[n] : v])); if (!Object.hasOwn(LAYOUTS, s.layout)) s.layout = 'page'; if (!Object.hasOwn(GROUNDS, s.ground)) s.ground = 'full'; if (!Dyes.known(PALETTES, 'archive', s.pal)) s.pal = 'Terminal'; return s; },
    title: s => `Live code, ${LAYOUTS[s.layout].toLowerCase()}`, sound: () => 'pigeonloft',
    groups: () => [{ key: 'layout', name: 'Arrangement', options: of(LAYOUTS) }, { key: 'ground', name: 'Background', options: of(GROUNDS) }, { key: 'pal', name: 'Color', swatch: true, options: of(PALETTES).map(([k, v]) => [k, k, v]) }],
    toggles: () => [['head', 'Name and tempo'], ['auto', 'Change by itself']], knobs: () => [['size', 'Size'], ['dim', 'Resting brightness'], ['lean', 'Tilt'], ['react', 'Follows sound']],
    set(s, k, v) { s[k] = v; }, shuffle(s) { s.seed = roll(); s.layout = any(Object.keys(LAYOUTS).filter(k => k !== s.layout)); },
    surprise(s) { s.layout = any(Object.keys(LAYOUTS)); s.pal = any(Object.keys(PALETTES)); s.size = some(30, 80); s.dim = some(25, 65); s.lean = any([50, 50, some(20, 80)]); s.seed = roll(); },
    async show(s) { await face; if (a.pal !== s.pal) a.palette(s.pal); a.react = s.react / 55; a.set({ layout: s.layout, ground: s.ground, head: s.head, size: s.size / 100, dim: s.dim / 100, lean: (s.lean - 50) / 50 }); },
    resize(w, h) { a.resize(w, h); }, hear: (...x) => a.hear(...x), bump: () => a.bump(), again() {}, turn() {}, grow: k => { a.near = clamp(a.near * k, .4, 3); }, turns: false,
    draw(dt, { over } = {}) { a.draw(dt, over); }, due: () => a.time - autoAt > 16 && a.ear.since < .05, next(s) { autoAt = a.time; s.layout = any(Object.keys(LAYOUTS).filter(k => k !== s.layout)); }, free() {},
  };
};
}
