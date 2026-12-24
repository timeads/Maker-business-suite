/* The sound engine. This one file runs in three places:
   as an AudioWorklet (what you hear), in a Worker (rendering files faster than real time),
   and in the page itself (timeline maths, and a fallback where worklets are blocked). */
const TAU2 = Math.PI * 2;
const NUM = { tone: ['tone', 'beat', 'vol'], tex: ['vol', 'bright', 'pitch'] };

/* A lane is a list of sections. A held section sits at its own values.
   A gliding section travels from the previous section's values and arrives at its own. */
function sectionAt(lane, min, total) {
  const s = lane.secs; let i = s.length - 1;
  while (i > 0 && s[i].t > min) i--;
  const a = s[i].t, b = i + 1 < s.length ? s[i + 1].t : total;
  return { i, u: Math.min(1, Math.max(0, (min - a) / Math.max(1e-6, b - a))), a, b };
}
function valuesAt(lane, min, total, out) {
  const p = sectionAt(lane, min, total), s = lane.secs[p.i], q = lane.secs[p.i - 1], go = s.glide && q;
  for (const k of NUM[lane.type]) {
    const v = s[k], w = go ? q[k] : v;
    out[k] = !go ? v : (k === 'tone' || k === 'pitch') && w > 0 && v > 0 ? w * Math.pow(v / w, p.u) : w + (v - w) * p.u;
  }
  return out;
}

const WAVES = { soft: [1], warm: [1, .5, .22, .1, .05], hollow: [1, 0, .34, 0, .18, 0, .09], organ: [1, .7, .45, .5, 0, .3, 0, .28], strings: [1, .5, .34, .25, .2, .16, .14, .12] };
const TABLE = {};
for (const k in WAVES) {
  const t = TABLE[k] = new Float32Array(2049); let e = 0;
  for (const a of WAVES[k]) e += a * a;
  for (let i = 0; i < 2049; i++) { let v = 0; WAVES[k].forEach((a, h) => v += a * Math.sin(TAU2 * (h + 1) * i / 2048)); t[i] = v / Math.sqrt(e); }
}
const look = (t, p) => { const x = p * 2048, i = x | 0; return t[i] + (t[i + 1] - t[i]) * (x - i); };

/* Each texture writes a stereo block. Left and right get their own noise, so the beat is never blurred. */
class Texture {
  constructor(kind, sr, rnd) { this.kind = kind; this.sr = sr; this.r = rnd; this.n = 0; this.a = new Float64Array(24); this.v = []; this.next = 0; this.lp = new Float64Array(4); }
  pink(o, w) { const a = this.a; a[o] = .99765 * a[o] + w * .099046; a[o + 1] = .963 * a[o + 1] + w * .2965164; a[o + 2] = .57 * a[o + 2] + w * 1.0526913; return a[o] + a[o + 1] + a[o + 2] + w * .1848; }
  block(L, R, n, pitch) {
    const a = this.a, r = this.r, sr = this.sr, k = this.kind, t0 = this.n / sr;
    if (k === 'white') for (let i = 0; i < n; i++) { L[i] = r() * .4; R[i] = r() * .4; }
    else if (k === 'pink') for (let i = 0; i < n; i++) { L[i] = this.pink(0, r()) * .1; R[i] = this.pink(3, r()) * .1; }
    else if (k === 'brown') for (let i = 0; i < n; i++) { a[0] = (a[0] + r() * .02) / 1.02; a[1] = (a[1] + r() * .02) / 1.02; L[i] = a[0] * 2.6; R[i] = a[1] * 2.6; }
    else if (k === 'ocean') {
      const w = (o) => { const x = .5 - .5 * Math.cos(TAU2 * (t0 / 11 + o)), y = .5 - .5 * Math.cos(TAU2 * (t0 / 17.3 + o * 2)); return Math.pow(x, 1.8) * .75 + Math.pow(y, 1.5) * .35; };
      const l = w(0), q = w(.07), cl = .02 + l * .22, cr = .02 + q * .22;
      for (let i = 0; i < n; i++) { a[6] += (this.pink(0, r()) - a[6]) * cl; a[7] += (this.pink(3, r()) - a[7]) * cr; L[i] = a[6] * (.045 + l * .15); R[i] = a[7] * (.045 + q * .15); }
    } else if (k === 'wind') {
      const wob = o => .5 + .27 * Math.sin(t0 * .37 + o) + .23 * Math.sin(t0 * .91 + o * 2.3), l = wob(0), q = wob(1.1);
      for (const [c, x, B] of [[0, l, L], [8, q, R]]) { const f = 2 * Math.sin(Math.PI * (180 + 760 * x) / sr), g = .25 + 1.1 * x * x; for (let i = 0; i < n; i++) { const w = this.pink(c + 2, r()); a[c] += f * a[c + 1]; a[c + 1] += f * (w - a[c] - .28 * a[c + 1]); B[i] = a[c + 1] * g * .13; } }
    } else if (k === 'rain') {
      for (let i = 0; i < n; i++) { const p = this.pink(0, r()), q = this.pink(3, r()); a[6] += (p - a[6]) * .06; a[7] += (q - a[7]) * .06; L[i] = (p - a[6]) * .125; R[i] = (q - a[7]) * .125; }
      this.drops(L, R, n, 95, () => ({ f: 1400 + 4200 * Math.abs(r()), d: .004 + .012 * Math.abs(r()), g: .05 + .3 * Math.pow(Math.abs(r()), 3) }));
    } else if (k === 'fire') {
      for (let i = 0; i < n; i++) { a[0] = (a[0] + r() * .02) / 1.02; a[1] = (a[1] + r() * .02) / 1.02; const f = .7 + .3 * Math.sin((t0 + i / sr) * 5.1) * Math.sin(t0 * 1.7); L[i] = a[0] * 1.5 * f; R[i] = a[1] * 1.5 * f; }
      this.drops(L, R, n, 16, () => ({ f: 500 + 2600 * Math.abs(r()), d: .002 + .006 * Math.abs(r()), g: .1 + .75 * Math.pow(Math.abs(r()), 2.5) }));
    } else if (k === 'night') {
      for (let i = 0; i < n; i++) { L[i] = this.pink(0, r()) * .012; R[i] = this.pink(3, r()) * .012; }
      [[4310, .93, .8, .1], [4630, 1.21, .25, .45], [3870, 1.57, .5, .8]].forEach(([f, per, pan, o], j) => { for (let i = 0; i < n; i++) { const t = t0 + i / sr, c = ((t / per + o) % 1) * per; a[12 + j] = (a[12 + j] + f / sr) % 1; if (c < .16) { const e = Math.max(0, Math.sin(c * TAU2 * 18.75)) * Math.sin(Math.PI * c / .16), v = look(TABLE.soft, a[12 + j]) * e * .3; L[i] += v * (1 - pan); R[i] += v * pan; } } });
    } else if (k === 'bowls') {
      L.fill(0, 0, n); R.fill(0, 0, n);
      if (t0 >= this.next) { this.next = t0 + 6 + 4 * Math.abs(r()); const b = pitch * [1, 1.5, 2, 1, 1.333][Math.abs(r()) * 4.99 | 0]; for (const [m, g, d] of [[1, 1, 5], [2.71, .42, 2.6], [5.13, .16, 1.3], [8.3, .05, .6]]) if (b * m < 9000) this.v.push({ f: b * m, g: g * .19, d, p: 0, q: 0, t: 0 }); }
      for (const v of this.v) { const da = Math.exp(-1 / (sr * v.d)), x = v.f / sr, y = (v.f + .7) / sr; for (let i = 0; i < n; i++) { v.t++; const e = v.g * Math.min(1, v.t / (sr * .012)); v.g *= da; v.p += x; v.p -= v.p | 0; v.q += y; v.q -= v.q | 0; L[i] += look(TABLE.soft, v.p) * e; R[i] += look(TABLE.soft, v.q) * e; } }
      this.v = this.v.filter(v => v.g > 2e-5);
    } else if (k === 'drone') {
      L.fill(0, 0, n); R.fill(0, 0, n);
      [1, 1.5, 2, 3, 4].forEach((m, j) => { const s = .5 + .5 * Math.sin(t0 * (.11 + j * .037) + j * 1.9), g = .1 * s / (1 + j * .45), x = pitch * m / sr, y = pitch * m * 1.0016 / sr; for (let i = 0; i < n; i++) { a[j] += x; a[j] -= a[j] | 0; a[j + 8] += y; a[j + 8] -= a[j + 8] | 0; L[i] += look(TABLE.strings, a[j]) * g; R[i] += look(TABLE.strings, a[j + 8]) * g; } });
    }
    this.n += n;
  }
  drops(L, R, n, rate, mk) {
    const sr = this.sr, r = this.r;
    if (Math.abs(r()) < rate * n / sr) { const d = mk(); d.p = 0; d.pan = Math.abs(r()); d.at = Math.abs(r()) * (n - 1) | 0; this.v.push(d); if (this.v.length > 40) this.v.shift(); }
    for (const v of this.v) { const da = Math.exp(-1 / (sr * v.d)), x = v.f / sr; for (let i = v.at; i < n; i++) { v.g *= da; v.p += x; v.p -= v.p | 0; const s = look(TABLE.soft, v.p) * v.g; L[i] += s * (1 - v.pan); R[i] += s * v.pan; } v.at = 0; }
    this.v = this.v.filter(v => v.g > 2e-4);
  }
  bright(L, R, n, b) { if (b >= 99.5) return; const c = 1 - Math.exp(-TAU2 * 120 * Math.pow(150, b / 100) / this.sr), l = this.lp; for (let i = 0; i < n; i++) { l[0] += (L[i] - l[0]) * c; l[1] += (l[0] - l[1]) * c; L[i] = l[1]; l[2] += (R[i] - l[2]) * c; l[3] += (l[2] - l[3]) * c; R[i] = l[3]; } }
}

/* One small room per ear. They never mix, so the left and right tones stay apart. */
class Room {
  constructor(sr, off) { const s = sr / 44100; this.c = [1557, 1617, 1491, 1422, 1277, 1356].map(n => ({ b: new Float32Array((n + off) * s | 0), i: 0, l: 0 })); this.p = [225, 556].map(n => ({ b: new Float32Array((n + off) * s | 0), i: 0 })); }
  run(x, fb) { let o = 0; for (const c of this.c) { const y = c.b[c.i]; c.l += (y - c.l) * .72; c.b[c.i] = x + c.l * fb; if (++c.i >= c.b.length) c.i = 0; o += y; } for (const p of this.p) { const y = p.b[p.i]; p.b[p.i] = o + y * .5; o = y - o * .5; if (++p.i >= p.b.length) p.i = 0; } return o * .11; }
}

class Loom {
  constructor(sr, seed = 0x9E3779B9) {
    this.sr = sr; let s = seed | 0; this.rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s / 2147483648; };
    this.t = 0; this.on = false; this.env = 0; this.rise = 0; this.fall = 0; this.st = new Map(); this.P = null; this.loop = null; this.ended = false;
    this.rl = new Room(sr, 0); this.rr = new Room(sr, 23); this.m = new Float64Array(8); this.g = { vol: 0, room: 0 }; this.bp = 0; this.wt = 0;
    for (const k of ['a', 'b', 'x', 'y', 'c', 'd']) this[k] = new Float32Array(128); this.tmp = {};
  }
  set(P) { this.P = P; }
  play() { this.on = true; this.ended = false; if (this.t >= this.P.mins * 60 - .05) this.t = 0; this.rise = 1 / (this.sr * Math.max(.05, this.P.mix.fin)); }
  stop() { this.on = false; this.fall = 1 / (this.sr * .5); }
  seek(t) { this.t = Math.max(0, t); }
  process(OL, OR, N) { for (let o = 0; o < N; o += 128) this.chunk(OL, OR, o, Math.min(128, N - o)); }
  chunk(OL, OR, o, n) {
    const P = this.P, sr = this.sr;
    if (!P || (!this.on && this.env <= 0)) { OL.fill(0, o, o + n); OR.fill(0, o, o + n); return; }
    const M = P.mix, total = P.mins * 60, { a: A, b: B, x: X, y: Y, c: C, d: D } = this; A.fill(0); B.fill(0); C.fill(0); D.fill(0);
    if (this.on) {
      this.t += n / sr;
      if (this.loop && this.t >= this.loop[1]) this.t = this.loop[0];
      else if (this.t >= total) { if (P.end === 'loop') this.t -= total; else if (P.end === 'stop') { this.on = false; this.env = 0; this.t = 0; this.ended = true; } }
    }
    const min = Math.min(P.mins, this.t / 60), al = 1 - Math.exp(-n / (sr * .05)), solo = P.lanes.some(l => l.solo && l.on && l.type !== 'pic');
    this.wt += n / sr;
    for (const s of this.st.values()) s.live = false;
    let sum = 0; for (const l of P.lanes) if (l.type === 'tone' && l.on && (!solo || l.solo)) { valuesAt(l, min, P.mins, this.tmp); sum += (this.tmp.vol / 100) ** 2; }
    const norm = .34 / Math.sqrt(Math.max(1, sum));
    for (const l of P.lanes) { if (l.type === 'pic') continue; let s = this.st.get(l.id); if (!s || s.kind !== l.kind) { s = { kind: l.kind, v: 0, gl: 0, gr: 0, pl: 0, pr: 0, pb: 0, f: 0, b: 0, br: 60, p: 100, tx: l.type === 'tex' ? new Texture(l.kind, sr, this.rnd) : null }; this.st.set(l.id, s); } s.l = l; s.live = true; }
    // breathing: a slow swell over everything
    this.bp = (this.bp + M.brate / 60 * n / sr) % 1; const breath = 1 - M.breath / 100 * (.5 + .5 * Math.cos(TAU2 * this.bp));
    for (const [id, s] of this.st) {
      const l = s.l, v = valuesAt(l, min, P.mins, this.tmp), aud = s.live && l.on && (!solo || l.solo), vol = aud ? (v.vol / 100) ** 1.5 : 0;
      if (!vol && s.gl < 1e-5 && s.gr < 1e-5) { s.gl = s.gr = 0; s.f = 0; if (!s.live) this.st.delete(id); continue; }
      if (l.type === 'tone') {
        const wob = Math.sin(TAU2 * this.wt * l.wrate / 60) * .62 + Math.sin(TAU2 * this.wt * l.wrate / 97 + 1.3) * .38, bt = Math.max(0, v.beat + l.wander * wob);
        if (!s.f) { s.f = v.tone; s.b = bt; } s.f += (v.tone - s.f) * al; s.b += (bt - s.b) * al; s.beat = s.b;
        const tb = TABLE[l.wave] || TABLE.soft, bal = l.bal / 100, q = l.mode === 'binaural', G = vol * norm, tl = G * Math.min(1, 1 - bal), tr = G * Math.min(1, 1 + bal), dl = (tl - s.gl) * al / n, dr = (tr - s.gr) * al / n;
        const iso = l.mode === 'pulsed', fl = (iso ? s.f : s.f - s.b / 2) / sr, fr = (iso ? s.f : s.f + s.b / 2) / sr, fb = s.b / sr;
        for (let i = 0; i < n; i++) {
          s.gl += dl; s.gr += dr; s.pl += fl; s.pl -= s.pl | 0; s.pr += fr; s.pr -= s.pr | 0; s.pb += fb; s.pb -= s.pb | 0;
          if (q) { A[i] += look(tb, s.pl) * s.gl; B[i] += look(tb, s.pr) * s.gr; }
          else if (iso) { let e = .5 - .5 * Math.cos(TAU2 * s.pb); e = s.b < .05 ? 1 : e * e * (3 - 2 * e); const w = look(tb, s.pl) * e; A[i] += w * s.gl; B[i] += w * s.gr; }
          else { const w = (look(tb, s.pl) + look(tb, s.pr)) * .5; A[i] += w * s.gl; B[i] += w * s.gr; }
        }
      } else {
        s.br += (v.bright - s.br) * al; s.p += (v.pitch - s.p) * al; s.tx.block(X, Y, n, s.p); s.tx.bright(X, Y, n, s.br);
        const d = (vol * 1.1 - s.gl) * al / n; for (let i = 0; i < n; i++) { s.gl += d; C[i] += X[i] * s.gl; D[i] += Y[i] * s.gl; } s.gr = s.gl;
      }
    }
    const g = this.g, m = this.m, dv = ((M.vol / 100) ** 1.5 * 1.5 * breath - g.vol) * al / n, dw = (M.room / 100 - g.room) * al / n, fb = .72 + .26 * M.size / 100, tc = M.tone >= 99.5 ? 1 : 1 - Math.exp(-TAU2 * 150 * Math.pow(120, M.tone / 100) / sr);
    const left = total - this.t, endFade = P.end === 'stop' && this.on && !this.loop && M.fout > 0 ? Math.max(0, Math.min(1, left / M.fout)) : 1;
    const clip = x => { const y = x < 0 ? -x : x; if (y <= .75) return x; const z = .75 + .25 * Math.tanh((y - .75) / .25); return x < 0 ? -z : z; };
    const wet = g.room > 1e-4 || M.room > 0;
    for (let i = 0; i < n; i++) {
      if (this.on) this.env = Math.min(1, this.env + this.rise); else this.env = Math.max(0, this.env - this.fall);
      const e = this.env * this.env * (3 - 2 * this.env) * endFade * endFade; g.vol += dv; g.room += dw;
      let l = A[i] + C[i], r = B[i] + D[i];
      if (wet) { l += this.rl.run(A[i] * .5 + C[i], fb) * g.room * 1.6; r += this.rr.run(B[i] * .5 + D[i], fb) * g.room * 1.6; }
      if (tc < 1) { m[0] += (l - m[0]) * tc; m[1] += (m[0] - m[1]) * tc; l = m[1]; m[2] += (r - m[2]) * tc; m[3] += (m[2] - m[3]) * tc; r = m[3]; }
      l = clip(l * g.vol * e); r = clip(r * g.vol * e);
      if (M.swap) { OL[o + i] = r; OR[o + i] = l; } else { OL[o + i] = l; OR[o + i] = r; }
    }
  }
}

/* Render a stretch of the piece to a file, one second per step. */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
class Render {
  constructor(P, from, secs, fmt, name) {
    this.sr = 44100; this.total = Math.round(secs * this.sr); this.at = 0; this.fmt = fmt; this.name = name; this.from = from; this.secs = secs; this.k = new Loom(this.sr);
    this.k.set({ ...P, end: 'hold' }); this.k.seek(from); this.k.play(); this.fo = Math.max(.03, Math.min(P.mix.fout, secs / 3)); this.crc = 0xFFFFFFFF;
    this.k.rise = 1 / (this.sr * Math.max(.03, Math.min(P.mix.fin, secs / 3)));
    if (fmt === 'mp3') this.enc = new lamejs.Mp3Encoder(2, this.sr, 320);
    else { const n = this.total * 4, h = new DataView(new ArrayBuffer(44)), w = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0))); w(0, 'RIFF'); h.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 2, true); h.setUint32(24, this.sr, true); h.setUint32(28, this.sr * 4, true); h.setUint16(32, 4, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, n, true); this.wh = new Uint8Array(h.buffer); this.sum(this.wh); }
  }
  sum(b) { let c = this.crc; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); this.crc = c; }
  step() {
    const n = Math.min(this.sr, this.total - this.at), L = new Float32Array(n), R = new Float32Array(n); this.k.process(L, R, n);
    const i16 = (B, i) => { const left = (this.total - this.at - i) / this.sr, f = Math.min(1, left / this.fo), v = B[i] * f * f * 32767 + Math.random() - Math.random(); return v > 32767 ? 32767 : v < -32768 ? -32768 : Math.round(v); };
    let out;
    if (this.enc) { const l = new Int16Array(n), r = new Int16Array(n); for (let i = 0; i < n; i++) { l[i] = i16(L, i); r[i] = i16(R, i); } out = new Uint8Array(this.enc.encodeBuffer(l, r)); }
    else { const s = new Int16Array(n * 2); for (let i = 0; i < n; i++) { s[i * 2] = i16(L, i); s[i * 2 + 1] = i16(R, i); } out = new Uint8Array(s.buffer); this.sum(out); }
    this.at += n; const done = this.at >= this.total; let head, tail;
    if (done && this.enc) tail = new Uint8Array(this.enc.flush());
    if (done && !this.enc) {
      const nm = new TextEncoder().encode(this.name + '.wav'), size = 44 + this.total * 4, crc = (this.crc ^ 0xFFFFFFFF) >>> 0;
      const rec = (sig, len, off) => { const d = new DataView(new ArrayBuffer(len + nm.length)); d.setUint32(0, sig, true); let p = 4; if (off) { d.setUint16(p, 20, true); p += 2; } d.setUint16(p, 20, true); d.setUint16(p + 2, 0x800, true); d.setUint16(p + 4, 0, true); d.setUint16(p + 6, 0, true); d.setUint16(p + 8, 0x5C21, true); d.setUint32(p + 10, crc, true); d.setUint32(p + 14, size, true); d.setUint32(p + 18, size, true); d.setUint16(p + 22, nm.length, true); new Uint8Array(d.buffer).set(nm, len); return new Uint8Array(d.buffer); };
      const lh = rec(0x04034b50, 30), cd = rec(0x02014b50, 46, true), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, 1, true); e.setUint16(10, 1, true); e.setUint32(12, cd.length, true); e.setUint32(16, lh.length + size, true);
      head = new Uint8Array(lh.length + 44); head.set(lh); head.set(this.wh, lh.length); tail = new Uint8Array(cd.length + 22); tail.set(cd); tail.set(new Uint8Array(e.buffer), cd.length);
    }
    return { out, head, tail, done, p: this.at / this.total };
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('loom', class extends AudioWorkletProcessor {
    constructor() {
      super(); this.k = new Loom(sampleRate); this.c = 0;
      this.port.onmessage = e => { const d = e.data, k = this.k; if (d.P) k.set(d.P); if ('loop' in d) k.loop = d.loop; if (d.seek !== undefined) k.seek(d.seek); if (d.play) k.play(); if (d.stop) k.stop(); this.c = 99; };
    }
    process(_, o) { const L = o[0][0], R = o[0][1] || L; this.k.process(L, R, L.length); if (++this.c > 7) { this.c = 0; this.port.postMessage({ t: this.k.t, on: this.k.on, ended: this.k.ended }); this.k.ended = false; } return true; }
  });
} else if (typeof importScripts === 'function') {
  self.onmessage = e => { const d = e.data; try { if (d.fmt === 'mp3') importScripts(d.lame); const r = new Render(d.P, d.from, d.secs, d.fmt, d.name); for (;;) { const s = r.step(); self.postMessage(s, [s.out.buffer]); if (s.done) break; } } catch (x) { self.postMessage({ err: String(x && x.message || x) }); } };
}
