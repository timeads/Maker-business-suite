/* Unwell words: one word holds still in the middle while everything round it
   changes, on the beat.

     const w = new Words(canvas, { seed: 7 });
     w.pictures(await Archive.load(...));  w.word = 'bloom';  w.palette('Kiosk');  w.mix = 'all';
     each frame:  w.hear(left, right, sampleRate, seconds);  w.draw();

   Everything round the word is a card. A new one is one entry in CARDS: what it
   is made of, what it picks when it is dealt, and how it is drawn. It is drawn
   on an ordinary sheet, twelve steps a second, and what is shown goes through
   Steady, so quick changes never add up to flashing.
   No clock and no random numbers but the seed's. */
{
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, ease = t => { t = clamp(t); return 1 - (1 - t) ** 3; };
const dice = seed => { let s = seed >>> 0; const f = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.pick = a => a[Math.floor(f() * a.length)]; f.in = (a, b) => a + f() * (b - a); f.int = n => Math.floor(f() * n); f.sign = () => (f() < .5 ? -1 : 1); f.deal = a => { const b = [...a]; for (let i = b.length; i-- > 1; ) { const j = f.int(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; }; return f; };

/* paper, ink, then three colors */
const PALETTES = {
  Kiosk: ['#f4ecd8', '#10162b', '#2f57ff', '#ffc53d', '#ff7f9f'],
  Citrus: ['#fff5d2', '#1d1507', '#f28500', '#d3ea1a', '#1c7a60'],
  Bazaar: ['#f8e9e0', '#270b20', '#d81e70', '#ffb21a', '#0f6e78'],
  Transit: ['#eef1ea', '#0b1713', '#009a63', '#ffd60a', '#ff7a55'],
  Neon: ['#eaf0ff', '#080a1e', '#5a58ff', '#ff5fd6', '#16d3c3'],
  Clay: ['#f3e3cf', '#2a160d', '#b8562b', '#e8a765', '#5d7355'],
  Sherbet: ['#fff1f4', '#2b1238', '#ff7a8a', '#ffd08a', '#8a6be0'],
  Newsprint: ['#f1efe8', '#111111', '#77746c', '#cfcbc0', '#3c3a36'],
  Persimmon: ['#dce8d8', '#1a1a16', '#f2501e', '#1f4a7a', '#f2a7bd'],
  Afterglow: ['#f4edff', '#140329', '#b9ff2c', '#8d45ff', '#ff5fae'],
  Glacier: ['#e4f0f4', '#08202e', '#0b6db3', '#ff6f4d', '#86c7d3'],
  Rust: ['#fbeedd', '#1a0f0a', '#dd5c2b', '#ebba74', '#4f8f8a'],
  Candy: ['#ffd3e2', '#2b0a2e', '#dd1068', '#0097b8', '#ffcb33'],
};
const FACES = { heavy: '"Archivo Black"', tall: 'Anton', slant: 'italic "Instrument Serif"', brush: 'Shrikhand', plain: '700 "Familjen Grotesk"' }, face = (f, px) => { const m = /^(\d+ |italic )?(.*)$/.exec(FACES[f]); return `${m[1] || ''}${px}px ${m[2]},"Liberation Sans",sans-serif`; };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255), light = h => { const [r, g, b] = rgb(h).map(v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return r * .2126 + g * .7152 + b * .0722; }, against = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const RANDOM = 'bloom wander echo velvet static orbit tender mischief thunder honey signal drift pocket ember gather tangle quiet spark meadow riddle lantern copper hush tumble ribbon hollow linger glimmer thread murmur satellite puddle fever feather harbor pepper gravity moss jukebox tide kindling neon saunter midnight butter compass flutter howl velour mosaic rumor sundry whistle crumb magnet shimmer patience stumble confetti pulse almost everywhere again louder softer look wait listen make mend fold weave stitch grow dream play'.split(' ');
const MIXES = { all: 'A bit of everything', letters: 'Letters', pictures: 'Pictures', print: 'Print and paper' };

/* `of`: which mixes it is in; `ground`: which color it stands on, by its place in the palette; `deal`: what it picks; `draw(w, st, t)`: t is seconds since it came */
const CARDS = {
  /* ---------- letters ---------- */
  stack: { name: 'Stack', of: ['letters', 'print'], ground: [0, 1], deal(w, st, r) { st.rows = [0, 1].map(() => r.deal(['heavy', 'tall', 'plain', 'heavy', 'brush']).slice(0, 4).map(f => ({ f, k: r.in(.6, 1), n: r.int(9) }))); st.inks = r.deal([st.ink, w.c[2], st.ink, w.c[4]]); },
    draw(w, st) { w.zones.forEach(([y0, y1], z) => { const list = st.rows[z], H = (y1 - y0) / list.length; list.forEach((o, i) => { const k = clamp(o.k + .16 * Math.sin(w.step * .8 + o.n) * w.move, .4, 1); w.fit(w.caps, o.f, w.m, y0 + H * (i + .06), (w.w - w.m * 2) * k, H * .86, st.inks[i % 4]); }); }); } },
  stretch: { name: 'Stretch', of: ['letters'], ground: [1, 2, 0], deal(w, st, r) { st.n = r.int(99); st.f = r.pick(['tall', 'heavy']); st.inks = r.deal(w.over(st.ground)); },
    draw(w, st) { const L = [...w.caps]; w.zones.forEach(([y0, y1], z) => { const k = L.map((_, i) => .35 + Math.max(0, Math.sin(w.step * .55 + i * 1.7 + z * 2.4 + st.n)) ** 2 * 1.9), all = k.reduce((a, b) => a + b, 0), W = w.w - w.m * 2; let x = w.m; L.forEach((c, i) => { const cw = W * k[i] / all; if (c !== ' ') w.fit(c, st.f, x + cw * .04, y0, cw * .92, y1 - y0, st.inks[(i + z) % st.inks.length]); x += cw; }); }); } },
  slip: { name: 'Slipped rows', of: ['letters', 'print'], ground: [2, 3, 4, 0], deal(w, st, r) { st.n = r.int(999); st.f = r.pick(['heavy', 'brush', 'tall']); st.rows = r.pick([7, 9, 12]); },
    draw(w, st) { for (const [z, [y0, y1]] of w.zones.entries()) { const H = y1 - y0, tile = w.block(`${st.f}|${w.caps}|${st.ink}|${z}`, Math.round(w.w * .94), Math.round(H), g => w.fit(w.caps, st.f, 0, 0, w.w * .94, H, st.ink, g)), h = H / st.rows; for (let i = 0; i < st.rows; i++) { const o = Math.round(Math.sin(i * .9 + w.step * .5 + z * 2) * 3 * w.move + (w.rnd2(i + z * 40, st.n + Math.floor(w.step / 3)) - .5) * 4 * w.move) * w.w * .016; w.g.drawImage(tile, 0, i * tile.height / st.rows, tile.width, tile.height / st.rows, w.w * .03 + o, y0 + i * h, w.w * .94, h + .7); } } } },
  rows: { name: 'Running rows', of: ['letters', 'print'], ground: [1, 0], deal(w, st, r) { st.n = r.int(99); st.hot = r.int(3); },
    draw(w, st) { const n = w.tall ? 11 : 6, faces = ['plain', 'heavy', 'plain', 'tall']; w.zones.forEach(([y0, y1], z) => { const H = (y1 - y0) / n; for (let i = 0; i < n; i++) { const f = faces[(i + z + st.n) % 4], px = H * (f === 'tall' ? .86 : 1.02), way = (i + z) % 2 ? 1 : -1; w.run(w.word, f, px, y0 + H * (i + .82), way * w.step * w.u * .012 * (1 + i % 3) * w.move + i * w.u * .31, (i + z + st.hot) % 4 ? st.ink : w.c[(i & 4) && against(w.c[4], st.ground) > 2 ? 4 : 2]); } }); } },
  tiles: { name: 'Tiles', of: ['letters', 'print'], ground: [1, 0], deal(w, st, r) { st.n = r.int(999); },
    draw(w, st) { const L = [...w.word.replace(/ /g, '')], cols = Math.max(4, Math.min(L.length, w.tall ? 7 : 14)), cw = w.w / cols; w.zones.forEach(([y0, y1], z) => { const rows = Math.max(1, Math.round((y1 - y0) / cw / 1.15)), ch = (y1 - y0) / rows; for (let i = 0; i < rows * cols; i++) { const at = Math.floor(w.step / 4 + w.rnd2(i, 5) * 3), q = w.rnd2(i + z * 90, st.n + at), a = Math.floor(q * 5), b = w.best(w.c[a], q * 97 % 1), x = (i % cols) * cw, y = y0 + Math.floor(i / cols) * ch; w.g.fillStyle = w.c[a]; w.g.fillRect(x, y, cw + .6, ch + .6); w.glyph(L[(i % cols) % L.length], ['heavy', 'slant', 'brush', 'tall', 'plain'][Math.floor(q * 41) % 5], x + cw / 2, y + ch / 2, Math.min(cw, ch) * .8, b); } }); } },
  rings: { name: 'Rings', of: ['letters'], ground: [4, 2, 1], deal(w, st, r) { st.n = r.sign(); st.f = r.pick(['plain', 'heavy']); st.inks = w.over(st.ground); },
    draw(w, st) { const px = w.u * .066, far = Math.hypot(w.w, w.h) / 2, from = Math.max(w.wide * .62, w.u * .25); for (let i = 0; from + i * px * 1.35 < far + px; i++) w.round(w.word, st.f, px, from + i * px * 1.35, (i % 2 ? 1 : -1) * st.n * w.step * .022 * w.move + i, st.inks[i % st.inks.length]); } },
  giant: { name: 'One letter', of: ['letters', 'print'], ground: [0, 3, 2], deal(w, st, r) { const L = [...w.word.replace(/ /g, '')]; st.L = r.deal(L); st.f = r.pick(['slant', 'brush', 'heavy']); st.a = r.in(-.12, .12); st.hot = r.pick(w.over(st.ground)); },
    draw(w, st) { w.glyph(st.L[Math.floor(w.step / 5) % st.L.length], st.f, w.w / 2, w.cy, Math.min(w.h * .86, w.w * 1.25) * (1 + .02 * (w.step % 5)), st.hot, st.a); st.say = w.best(st.hot, 0, [w.c[0], w.c[1]]); } },
  tunnel: { name: 'Tunnel', of: ['letters'], ground: [1, 2, 4], deal(w, st, r) { st.way = r.sign(); st.inks = w.over(st.ground); },
    draw(w, st) { for (let i = 7; i > 0; i--) { const k = 1.55 ** (i - 1 + (w.step % 11) / 11), px = w.px * k; w.g.save(); w.g.translate(w.w / 2, w.cy); w.g.globalAlpha = i === 7 ? (w.step % 11) / 11 : 1; for (const s of [-1, 1]) w.line(w.word, 'heavy', px, 0, s * (w.px * 1.02 * (k - 1) * 1.55 + px * .02) + px * .35, st.inks[(i + Math.floor(w.step / 11) * -1 + 700) % st.inks.length]); w.g.restore(); } w.g.fillStyle = st.ground; w.g.fillRect(0, w.cy - w.band * .82, w.w, w.band * 1.64); } },
  /* ---------- pictures ---------- */
  photo: { name: 'Two inks', of: ['pictures'], pics: 1, ground: [2, 4, 3], deal(w, st, r) { st.dark = w.c[1]; st.lit = r() < .3 ? w.c[0] : st.ground; st.z = r.in(1, 1.25); st.x = r.in(.3, .7); st.ground = st.lit; }, draw(w, st, t) { w.photo(st.pics[0], 0, 0, w.w, w.h, st.dark, st.lit, st.z + t * .05, st.x); st.plate = true; } },
  quilt: { name: 'Four at once', of: ['pictures'], pics: 4, ground: [1], deal(w, st, r) { st.cut = [r.in(.36, .64), r.in(.34, .46), r.in(.54, .66)]; st.duos = r.deal([[1, 2], [1, 0], [1, 4], [1, 3]]); }, draw(w, st, t) { const x = w.w * st.cut[0], a = w.h * st.cut[1], b = w.h * st.cut[2], s = .02 * Math.floor(t * 8); [[0, 0, x, a], [x, 0, w.w - x, b], [0, a, x, w.h - a], [x, b, w.w - x, w.h - b]].forEach((q, i) => w.photo(st.pics[i], ...q, w.c[st.duos[i][0]], w.c[st.duos[i][1]], 1.02 + s, .5)); st.plate = true; } },
  behind: { name: 'In front of the word', of: ['pictures', 'print'], pics: 1, cut: true, ground: [4, 3, 2, 0], deal(w, st, r) { st.f = r.pick(['heavy', 'tall']); st.hot = r.pick(w.over(st.ground)); st.tilt = r.in(-.08, .08); st.own = r() < .45; }, draw(w, st, t) { const [y0, y1] = w.zones[0]; w.fit(w.caps, st.f, w.m, y0, w.w - w.m * 2, (y1 - y0) * .9, st.hot); w.stand(st.pics[0], w.w / 2, w.h * .56, w.h * .84, w.w * .92, st.tilt + Math.sin(w.step * .5) * .012 * w.move, st.own ? null : [w.c[1], w.c[0]]); st.plate = true; } },
  disc: { name: 'Disc', of: ['pictures', 'print'], pics: 1, cut: true, ground: [0, 3, 4], deal(w, st, r) { st.hot = r.pick(w.over(st.ground)); st.x = r.in(.42, .58); st.tilt = r.in(-.15, .15); }, draw(w, st, t) { const g = w.g; g.fillStyle = st.hot; g.beginPath(); g.arc(w.w * st.x, w.cy, w.u * .46 * (.9 + .1 * ease(t * 5)) * (1 + .05 * w.kick), 0, TAU); g.fill(); w.stand(st.pics[0], w.w / 2, w.h * .53, w.h * .78, w.w * .95, st.tilt, [w.c[1], w.c[0]]); st.plate = true; } },
  echo: { name: 'Echo', of: ['pictures'], pics: 1, cut: true, ground: [4, 1, 2, 0], deal(w, st, r) { st.way = r.sign(); st.hots = w.over(st.ground); }, draw(w, st, t) { const go = ease(t * 3), n = 4; for (let i = n; i >= 0; i--) { const x = w.w * (.5 - st.way * .1 + st.way * i * .115 * go); if (i) w.shape(st.pics[0], x, w.h * .53, w.h * .74, w.w * .8, st.hots[i % st.hots.length]); else w.stand(st.pics[0], x, w.h * .53, w.h * .74, w.w * .8, 0, [w.c[1], w.c[0]]); } st.plate = true; } },
  sheet: { name: 'Contact sheet', of: ['pictures', 'print'], pics: 1, ground: [1], deal(w, st, r) { st.n = r.int(99); }, draw(w, st) { const cols = w.tall ? 3 : 5, cw = w.w / cols, rows = Math.max(2, Math.round(w.h / cw)), ch = w.h / rows, duos = [[1, 2], [4, 0], [1, 3], [2, 0], [1, 4], [1, 0], [2, 3]]; for (let i = 0; i < rows * cols; i++) { const [a, b] = duos[(i * 3 + st.n + Math.floor(w.step / 4)) % 7]; w.photo(st.pics[0], (i % cols) * cw, Math.floor(i / cols) * ch, cw + .6, ch + .6, w.c[a], w.c[b], 1.05, .5); } st.plate = true; } },
  dots: { name: 'Big dots', of: ['pictures', 'print'], pics: 1, cut: true, ground: [0, 3], deal(w, st, r) { st.hot = r.pick([2, 4].map(i => w.c[i])); st.tilt = r.in(-.05, .05); st.n = r.pick([34, 46, 60]); }, draw(w, st, t) { w.dots(st.pics[0], st.n, w.c[1], 1 + .1 * w.kick); const g = w.g; g.save(); g.translate(w.w / 2, w.cy); g.rotate(st.tilt); g.fillStyle = st.hot; const W = w.w * 1.2 * ease(t * 7 + .2); g.fillRect(-w.w * .6, -w.band * .8, W, w.band * 1.6); g.restore(); st.say = w.best(st.hot, 0, [w.c[0], w.c[1]]); } },
  window: { name: 'Windows', of: ['pictures', 'letters'], pics: 2, ground: [0, 1], deal(w, st, r) { st.f = r.pick(['heavy', 'tall', 'brush']); st.duos = r.deal([[1, 2], [4, 3], [2, 3]]); }, draw(w, st, t) { w.zones.forEach(([y0, y1], z) => { const c = w.block(null, Math.round(w.w), Math.round(y1 - y0)), g = c.getContext('2d'); w.photo(st.pics[z % st.pics.length], 0, 0, c.width, c.height, w.c[st.duos[z][0]], w.c[st.duos[z][1]], 1.1 + Math.floor(t * 8) * .03, .5, g); g.globalCompositeOperation = 'destination-in'; w.fit(w.caps, st.f, w.m, 0, w.w - w.m * 2, c.height, '#000', g); g.globalCompositeOperation = 'source-over'; w.g.drawImage(c, 0, y0); }); } },
  blinds: { name: 'Blinds', of: ['pictures'], pics: 2, ground: [1], deal(w, st, r) { st.n = r.pick([6, 8, 12]); st.up = r() < .5; st.duos = r.deal([[1, 2], [1, 0], [1, 4], [4, 3]]); }, draw(w, st, t) { const g = w.g, a = w.block('a', w.w, w.h, null), b = w.block('b', w.w, w.h, null); for (const [c, i] of [[a, 0], [b, 1]]) if (c.of !== st) { c.of = st; w.photo(st.pics[i % st.pics.length], 0, 0, w.w, w.h, w.c[st.duos[i][0]], w.c[st.duos[i][1]], 1.1, .5, c.getContext('2d')); } const long = st.up ? w.w : w.h, s = long / st.n; for (let i = 0; i < st.n; i++) { const o = Math.round(Math.sin(w.step * .45 + i * .8) * 4 * w.move) * w.u * .02, c = i % 2 ? b : a; if (st.up) g.drawImage(c, i * s, 0, s, w.h, i * s, o, s + .6, w.h); else g.drawImage(c, 0, i * s, w.w, s, o, i * s, w.w, s + .6); } st.plate = true; } },
  /* ---------- paper ---------- */
  torn: { name: 'Torn posters', of: ['print', 'pictures'], pics: 1, ground: [3, 0, 2], deal(w, st, r) { st.rip = [0, 1, 2].map(i => ({ y: .2 + i * .27, a: r.in(-.12, .12), n: r.int(999), h: r.in(.16, .26), c: r.pick([0, 2, 4, 3].map(j => w.c[j]).filter(c => c !== st.ground)) })); }, draw(w, st, t) { const g = w.g; w.photo(st.pics[0], 0, 0, w.w, w.h, w.c[1], st.ground, 1.1, .5); st.rip.forEach((p, i) => { const y = p.y * w.h, H = p.h * w.h, off = (1 - ease(t * 6 - i * .5)) * w.w * (i % 2 ? 1 : -1); g.save(); g.translate(w.w / 2 + off, y); g.rotate(p.a); g.beginPath(); const n = 40, W = w.w * 1.3; for (let j = 0; j <= n; j++) g.lineTo(-W / 2 + W * j / n, -H / 2 + (w.rnd2(j, p.n) - .5) * w.u * .035); for (let j = n; j >= 0; j--) g.lineTo(-W / 2 + W * j / n, H / 2 + (w.rnd2(j, p.n + 7) - .5) * w.u * .035); g.closePath(); g.fillStyle = p.c; g.fill(); w.fit(w.caps, i === 1 ? 'heavy' : 'tall', -w.w * .44, -H * .36, w.w * .88, H * .72, w.best(p.c, .3)); g.restore(); }); st.plate = true; } },
  stickers: { name: 'Stickers', of: ['print', 'letters'], ground: [2, 4, 1, 3], deal(w, st, r) { const n = 20, across = w.tall ? 2 : 5, spots = r.deal(Array.from({ length: n }, (_, i) => i)); st.all = spots.map(i => ({ x: (i % across + r.in(.2, .8)) / across, y: (Math.floor(i / across) + r.in(.2, .8)) / (n / across), a: r.in(-.45, .45), s: r.in(.1, .19) * Math.min(1, 3.4 / w.measure(w.word, 'heavy').w), c: r.pick(w.c.filter(c => c !== st.ground)), f: r.pick(['heavy', 'brush', 'slant', 'plain']) })); }, draw(w, st, t) { const n = Math.min(st.all.length, 9 + Math.floor(t * 40)); st.all.slice(0, n).forEach((p, i) => { const g = w.g, px = p.s * w.u, W = w.long(w.word, p.f, px) + px * .9, H = px * 1.55; g.save(); g.translate(p.x * w.w, p.y * w.h); g.rotate(p.a + Math.sin(w.step * .7 + i) * .03 * w.move); g.fillStyle = p.c; g.beginPath(); g.roundRect(-W / 2, -H / 2, W, H, i % 3 ? H / 2 : H * .16); g.fill(); w.line(w.word, p.f, px, 0, px * .34, w.best(p.c, .2)); g.restore(); }); st.plate = true; } },
};

self.Words = class Words {
  constructor(canvas, { seed = 1 } = {}) {
    this.canvas = canvas; this.out = canvas.getContext('2d', { alpha: false }); this.art = document.createElement('canvas'); this.g = this.art.getContext('2d', { alpha: false }); this.steady = self.Steady(); this.ear = new self.Ear(); this.time = this.dt = 0; this.react = 1; this.pace = 3.2; this.size = 1; this.move = 1; this.word = 'words'; this.said = ''; this.mix = 'all'; this.pics = []; this.kept = new Map(); this.sizes = new Map(); this.blocks = new Map(); this.step = 0; this.seen = 0; this.cards = 0; this.palette('Kiosk'); this.again(seed); this.resize(canvas.width || 2, canvas.height || 2);
  }
  /** What a word may be: one line, not too long to read in a glance. */
  static tidy(t) { return [...String(t ?? '').normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, 24).join('').trim(); }
  static any(random) { return RANDOM[Math.floor(random() * RANDOM.length)]; }
  resize(w, h) { if (this.w === w && this.h === h) return; this.w = this.art.width = this.canvas.width = w; this.h = this.art.height = this.canvas.height = h; this.blocks.clear(); this.lay(); }
  /* where things go: the word in the middle, and the room above and below it */
  lay() { const w = this.w, h = this.h; this.u = Math.min(w, h); this.tall = h > w * 1.15; this.m = w * .035; this.cy = h / 2; const one = this.long(this.word, 'heavy', 100) / 100; this.px = Math.min(w * .52 * this.size / one, h * .115 * this.size, w * .9 / one); this.wide = one * this.px; this.band = Math.max(this.px * .78, h * .055); const p = w * .035; this.zones = [[p, this.cy - this.band], [this.cy + this.band, h - p]]; this.caps = this.word.toUpperCase(); }
  palette(n) { this.c = PALETTES[n] || PALETTES.Kiosk; this.pal = n; this.blocks.clear(); this.kept.clear(); this.st = null; }
  write(t) { const s = Words.tidy(t); if (!s || s === this.word) return; this.word = s; this.blocks.clear(); this.lay(); this.st = null; }
  bigger(k) { if (this.size !== k) { this.size = k; this.lay(); } }
  pictures(list) { this.pics = list; this.kept.clear(); this.bags = {}; this.st = null; }
  again(seed) { if (seed) this.rnd = dice(seed); this.bags = {}; this.bag = []; this.st = null; }
  bump() { this.want = true; }
  hear(L, R, sr, dt) { this.time += dt; this.dt = dt; this.ear.hear(L, R, sr, dt); }

  /* ---------- dealing ---------- */
  bagged(key, from) { const b = (this.bags[key] ||= []); if (!b.length) b.push(...this.rnd.deal(from)); return b.pop(); }
  next() {
    const r = this.rnd, ok = Object.keys(CARDS).filter(k => (this.mix === 'all' || CARDS[k].of.includes(this.mix)) && (!CARDS[k].pics || this.pics.length)); this.bag = this.bag.filter(k => ok.includes(k)); if (!this.bag.length) { this.bag = r.deal(ok); if (this.bag.at(-1) === this.st?.card) this.bag.unshift(this.bag.pop()); }
    const card = this.bag.pop(), C = CARDS[card], was = this.st?.first, grounds = C.ground.map(i => this.c[i]), st = { card, at: this.time, ground: r.pick(grounds.filter(c => c !== was).length ? grounds.filter(c => c !== was) : grounds) }; st.first = st.ground; st.ink = this.best(st.ground, 0, [this.c[0], this.c[1]]);
    const cuts = this.pics.filter(p => p.kind === 'cut'), wholes = this.pics.filter(p => p.kind !== 'cut'); st.pics = Array.from({ length: C.pics || 0 }, () => C.cut && cuts.length ? this.bagged('cut', cuts) : r() < .55 && wholes.length ? this.bagged('whole', wholes) : this.bagged('any', this.pics));
    C.deal(this, st, r); st.hold = r() < .12 ? 1.8 : 1; this.cards++; this.st = st;
  }
  /* the colors that show on a ground, and the one that shows best, or another good one */
  over(c) { const l = this.c.filter(x => x !== c && against(x, c) > 2); return l.length ? l : [this.best(c, 0)]; }
  best(c, other = 0, from = this.c) { const l = from.filter(x => x !== c).sort((a, b) => against(b, c) - against(a, c)); return other > .55 && l[1] && against(l[1], c) > 3 ? l[1] : l[0]; }
  rnd2(a, b) { let n = Math.imul(a + 1 | 0, 374761393) + Math.imul(b + 1 | 0, 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }

  /* ---------- lettering ---------- */
  measure(t, f) { const k = f + '|' + t; let m = this.sizes.get(k); if (!m) { const g = this.g; g.save(); g.font = face(f, 200); g.textAlign = 'left'; const x = g.measureText(t); g.restore(); m = { w: x.width / 200, l: x.actualBoundingBoxLeft / 200, r: x.actualBoundingBoxRight / 200, a: x.actualBoundingBoxAscent / 200, d: x.actualBoundingBoxDescent / 200 }; if (this.sizes.size > 400) this.sizes.clear(); this.sizes.set(k, m); } return m; }
  long(t, f, px) { return this.measure(t, f).w * px; }
  /** Letters pulled to fill a box exactly. */
  fit(t, f, x, y, w, h, color, g = this.g) { const m = this.measure(t, f), W = m.l + m.r, H = m.a + m.d; if (!(W > 0 && H > 0)) return; g.save(); g.translate(x, y); g.scale(w / (W * 200), h / (H * 200)); g.font = face(f, 200); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = color; g.fillText(t, m.l * 200, m.a * 200); g.restore(); }
  line(t, f, px, x, y, color, g = this.g) { g.font = face(f, px); g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = color; g.fillText(t, x, y); }
  /** One letter, its middle at x and y, its longer side `size`. */
  glyph(t, f, x, y, size, color, a = 0) { const m = this.measure(t, f), W = m.l + m.r, H = m.a + m.d, k = size / Math.max(W, H, .2), g = this.g; g.save(); g.translate(x, y); if (a) g.rotate(a); g.font = face(f, k); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = color; g.fillText(t, (m.l - W / 2) * k, (m.a - H / 2) * k); g.restore(); }
  run(t, f, px, y, off, color) { const W = this.long(t + ' ', f, px); if (W < 2) return; const g = this.g; g.font = face(f, px); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = color; for (let x = ((off % W) + W) % W - W; x < this.w; x += W) g.fillText(t, x, y); }
  round(t, f, px, rad, a, color) { const L = [...(t + '  ')], g = this.g, all = L.reduce((s, c) => s + this.long(c, f, px), 0), n = Math.max(1, Math.round(rad * TAU / (all * 1.08))), gap = TAU / n / all; g.font = face(f, px); g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = color; for (let i = 0; i < n; i++) { let at = a + i * TAU / n; for (const c of L) { const w = this.long(c, f, px) * gap; at += w / 2; const x = Math.sin(at) * rad, y = -Math.cos(at) * rad; if (c !== ' ' && Math.abs(x) < this.w / 2 + px && Math.abs(y) < this.h / 2 + px) { g.save(); g.translate(this.w / 2 + x, this.cy + y); g.rotate(at); g.fillText(c, 0, 0); g.restore(); } at += w / 2; } } }
  /* a sheet to work on: kept under a name, or a fresh one */
  block(key, w, h, make) { w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); const k = key === null ? '-' : key; let c = this.blocks.get(k); if (c && key !== null && c.width === w && c.height === h) return c; if (!c) { c = document.createElement('canvas'); if (this.blocks.size > 12) this.blocks.clear(); this.blocks.set(k, c); } c.width = w; c.height = h; c.of = null; make?.(c.getContext('2d')); return c; }

  /* ---------- pictures ---------- */
  /** A picture in two inks: its darks one color, its lights another. */
  duo(p, dark, lit) {
    const key = `${p.id || p.title || ''}|${this.pics.indexOf(p)}|${dark}|${lit}`; let c = this.kept.get(key); if (c) { this.kept.delete(key); this.kept.set(key, c); return c; }
    const k = Math.min(1, 760 / Math.max(p.image.width, p.image.height)); c = document.createElement('canvas'); c.width = Math.max(1, Math.round(p.image.width * k)); c.height = Math.max(1, Math.round(p.image.height * k)); const g = c.getContext('2d'), all = (how, fill) => { g.globalCompositeOperation = how; g.fillStyle = fill; g.fillRect(0, 0, c.width, c.height); };
    g.drawImage(p.image, 0, 0, c.width, c.height); all('saturation', '#000'); g.globalCompositeOperation = 'overlay'; g.drawImage(c, 0, 0); all('multiply', lit); all('screen', dark); g.globalCompositeOperation = 'destination-in'; g.drawImage(p.image, 0, 0, c.width, c.height);
    while (this.kept.size > 31) this.kept.delete(this.kept.keys().next().value); this.kept.set(key, c); return c;
  }
  /** Fills a box: a whole picture is cropped to it, a cut-out stands on the light color. */
  photo(p, x, y, w, h, dark, lit, zoom = 1, at = .5, g = this.g) { const c = this.duo(p, dark, lit), a = c.width / c.height; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); if (p.kind === 'cut') { g.fillStyle = lit; g.fillRect(x, y, w, h); const H = Math.min(h * 1.02, w * 1.5 / a) * zoom, W = H * a; g.drawImage(c, x + (w - W) / 2, y + (h - H) / 2, W, H); } else { const k = Math.max(w / c.width, h / c.height) * zoom, W = c.width * k, H = c.height * k; g.drawImage(c, x + (w - W) * at, y + (h - H) / 2, W, H); } g.restore(); }
  place(c, x, y, h, w, a) { const k = Math.min(h / c.height, w * 1.25 / c.width), W = c.width * k, H = c.height * k, g = this.g; g.save(); g.translate(x, y); g.rotate(a); g.drawImage(c, -W / 2, -H / 2, W, H); g.restore(); }
  stand(p, x, y, h, w, a, duo) { this.place(duo ? this.duo(p, ...duo) : p.image, x, y, h, w, a); }
  /** Only a cut-out's outline, in one color. */
  shape(p, x, y, h, w, color) { const key = `shape|${this.pics.indexOf(p)}|${color}`; let c = this.kept.get(key); if (!c) { const from = this.duo(p, this.c[1], this.c[0]); c = document.createElement('canvas'); c.width = from.width; c.height = from.height; const g = c.getContext('2d'); g.drawImage(from, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height); this.kept.set(key, c); } this.place(c, x, y, h, w, 0); }
  dots(p, n, color, k) { const g = this.g, cols = this.tall ? n : Math.round(n * 1.6), s = this.w / cols, rows = Math.ceil(this.h / s), key = `dots|${this.pics.indexOf(p)}|${cols}|${rows}`; let d = this.kept.get(key); if (!d) { const c = document.createElement('canvas'); c.width = cols; c.height = rows; const x = c.getContext('2d', { willReadFrequently: true }), a = p.image.width / p.image.height, H = Math.min(rows * .94, cols * 1.2 / a); x.imageSmoothingQuality = 'high'; x.drawImage(p.image, (cols - H * a) / 2, (rows - H) / 2, H * a, H); const v = x.getImageData(0, 0, cols, rows).data; d = new Float32Array(cols * rows); let lo = 1, hi = 0; for (let i = 0; i < d.length; i++) if (v[i * 4 + 3] > 40) { const l = (v[i * 4] * .3 + v[i * 4 + 1] * .59 + v[i * 4 + 2] * .11) / 255; d[i] = l; lo = Math.min(lo, l); hi = Math.max(hi, l); } else d[i] = -1; for (let i = 0; i < d.length; i++) d[i] = d[i] < 0 ? 0 : mix(.64, .1, (d[i] - lo) / Math.max(.05, hi - lo)); this.kept.set(key, d); }
    g.fillStyle = color; g.beginPath(); for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const r = d[j * cols + i] * s * k; if (r > .4) { const x = (i + .5) * s, y = (j + .5) * s; g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); } } g.fill(); }

  /* ---------- a frame ---------- */
  draw() {
    const e = this.ear, g = this.g; this.step = Math.floor(this.time * 12); this.kick = clamp(e.hit * this.react); const long = this.st ? this.time - this.st.at : 99, one = 1 / this.pace * (this.st?.hold || 1), beat = e.count !== this.seen && e.power * this.react > .22; this.seen = e.count;
    /* a hit brings the next one a little early; without one it comes a little late */
    if (long > .21 && (this.want || (beat && long > one * .62) || long > one * 1.25)) { this.want = false; this.next(); } if (!this.st) this.next();
    const st = this.st, C = CARDS[st.card]; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.fillStyle = st.ground; g.fillRect(0, 0, this.w, this.h); C.draw(this, st, this.time - st.at);
    /* the word itself: always the same place and the same letters */
    let ink = st.say || st.ink; if (st.plate) { const H = this.px * 1.34, W = Math.min(this.w, this.wide + this.px * .8), back = st.back ||= this.rnd.pick([this.c[1], this.c[0], this.c[2]]); g.fillStyle = back; g.fillRect((this.w - W) / 2, this.cy - H / 2, W, H); ink = this.best(back, 0, [this.c[0], this.c[1]]); }
    const m = this.measure('x', 'heavy'); this.line(this.word, 'heavy', this.px, this.w / 2, this.cy + m.a * this.px / 2, ink);
    this.out.drawImage(this.steady.pass(this.art, this.dt || 1 / 30), 0, 0);
  }
};
Object.assign(self.Words, { PALETTES, CARDS, MIXES, RANDOM, FACES, ready: () => Promise.all(Object.keys(FACES).map(async f => { if (!(await document.fonts.load(face(f, 40))).length) throw Error('no letters: ' + f); })) });
}
