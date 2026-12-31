/* Unwell blooms: a particle engine that draws sound.
   It knows nothing about where the sound comes from. Hand it the latest stereo
   samples and it does the rest:

     const b = new Blooms(canvas, { points: 300000, seed: 7 });
     b.resize(1080, 1920);
     b.show('agapanthus');
     each frame:  b.hear(left, right, sampleRate, seconds);  b.draw();

   `left` and `right` are the newest 4096 samples (an AnalyserNode with
   fftSize 4096 per channel gives exactly that). No clock and no Math.random in
   here, so the same samples and seed always make the same picture. */
self.Blooms = (() => {
'use strict';
const WIDE = 512, ROWS = 256, BANDS = 64, FFT = 2048, RATE = 60;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const ease = x => { x = clamp(x); return x * x * (3 - 2 * x); };

/* ---------- what it can draw ----------
   Tones are drawn from the sound wave and the spectrum themselves. Flowers are
   grown from a few numbers each, so a new species is one more line:
   heads, how far out they sit, florets a head, stalk length,
   petals (0 draws a ball), petal length, half width, curl,
   how far they open, how wide a cap the florets cover, how uneven the stalks are, share of points in stalks,
   how lumpy the whole is, stamens */
const SHAPES = {
  bell:         { name: 'Bell',      id: 0, view: [0, .12], far: 3.5, swing: 1, about: 'left ear across, right ear up, time along' },
  orbit:        { name: 'Orbit',     id: 1, view: [.3, .5], far: 3.5, about: 'the wave, turned as it ages' },
  magnet:       { name: 'Magnet',    id: 2, view: [0, .12], far: 3.7, about: 'field lines, one per pitch' },
  galaxy:       { name: 'Galaxy',    id: 3, view: [.2, .85], far: 3.3, about: 'bass at the core, treble at the rim' },
  column:       { name: 'Column',    id: 4, view: [0, .32], far: 3.9, about: 'a standing wave over water' },
  shell:        { name: 'Shell',     id: 5, view: [.4, .25], far: 3.5, about: 'the spectrum, coiled as it ages' },
  plate:        { name: 'Plate',     id: 6, view: [.4, .95], far: 3.5, about: 'sand on a ringing plate' },
  cell:         { name: 'Cell',      id: 7, view: [0, .2], far: 3.6, about: 'a sphere bent by each pitch' },
  tufts:        { name: 'Tufts',     id: 8, view: [.35, .62], far: 3.5, about: 'a rug of loose yarn, every strand leaning with its own pitch' },
  terrain:      { name: 'Terrain',   id: 9, view: [0, .42], far: 3.5, about: 'the last four seconds as hills, low notes left, high notes right' },
  knot:         { name: 'Knot',      id: 10, view: [.2, .3], far: 3.6, about: 'a tube tied in a knot, swelling where the pitch is' },
  ribbon:       { name: 'One side',  id: 11, view: [.3, .45], far: 3.5, about: 'a band with one side only, the wave running round it' },
  helix:        { name: 'Helix',     id: 12, view: [0, .1], far: 3.7, about: 'two strands, a rung for each pitch' },
  medusa:       { name: 'Medusa',    id: 13, view: [0, .18], far: 3.6, about: 'a jellyfish that beats with the bass and trails the treble' },
  funnel:       { name: 'Funnel',    id: 14, view: [0, .25], far: 3.6, about: 'a storm, the bass at its foot' },
  wings:        { name: 'Wings',     id: 15, view: [0, 1.02], far: 3.4, about: 'left ear and right ear, beating' },
  lattice:      { name: 'Lattice',   id: 16, view: [.6, .42], far: 3.9, about: 'a cube of rooms, each lit by a pitch' },
  saturn:       { name: 'Saturn',    id: 17, view: [.2, .32], far: 3.5, about: 'a world of low notes with its rings in tune' },
  tree:         { name: 'Tree',      id: 18, view: [0, .1], far: 3.6, about: 'branches off branches, leaves on the high notes' },
  heart:        { name: 'Heart',     id: 19, view: [0, .08], far: 3.5, about: 'it beats' },
  agapanthus:   { name: 'Agapanthus',    flower: [14, .60, 44, .33,  6, .175, .027, 1.5,  1.05, 1.75, .25, .30,  .10, 1] },
  gypsophila:   { name: 'Gypsophila',    flower: [90, .66, 26, .30,  0, .0175, 0, 0,      1.0, 1.5, .75, .30,  .16, 0] },
  taraxacum:    { name: 'Taraxacum',     flower: [1, 0, 150, .80,   30, .165, .0013, .55,  1.75, 3.2, .20, .30,  .12, 0] },
  allium:       { name: 'Allium',        flower: [6, .56, 120, .34,  6, .078, .0125, .4,  1.75, 3.0, .14, .30,  .05, 1] },
  daucus:       { name: 'Daucus',        flower: [30, .72, 64, .23,  5, .030, .0125, .6,   1.8, 1.0, .12, .40,  .12, 0] },
  chrysanthemum:{ name: 'Chrysanthemum', flower: [1, 0, 520, .10,    1, .80, .034, -1.2,  .75, 3.2, .35, .05,  .05, 0] },
  hydrangea:    { name: 'Hydrangea',     flower: [8, .52, 74, .36,   4, .082, .042, .35,  2.0, 2.2, .06, .15,  .06, 1] },
  echinops:     { name: 'Echinops',      flower: [7, .60, 210, .20,  5, .16, .0085, 1.5,  .6, 3.2, .05, .15,  .03, 1] },
  lycoris:      { name: 'Lycoris',       flower: [5, .56, 5, .10,    6, .36, .016, 1.9,   1.9, 1.2, .20, .16,  .05, 1] },
  prunus:       { name: 'Prunus',        flower: [26, .72, 6, .13,   5, .115, .056, .5,   1.9, 1.9, .35, .22,  .12, 1] },
  dahlia:       { name: 'Dahlia',        flower: [1, 0, 300, .16,    1, .62, .062, .9,    .7, 3.2, .10, .05,  .04, 0] },
  nelumbo:      { name: 'Nelumbo',       flower: [1, 0, 62, .05,     1, .86, .17, -.9,    .55, 3.2, .20, .04,  .03, 0] },
  eryngium:     { name: 'Eryngium',      flower: [9, .58, 60, .13,   7, .21, .011, -.5,   1.5, 3.0, .10, .16,  .04, 0] },
  scabiosa:     { name: 'Scabiosa',      flower: [12, .64, 46, .15,  5, .105, .034, .9,   1.3, 1.45, .15, .24,  .06, 1] },
  acacia:       { name: 'Acacia',        flower: [54, .74, 90, .095, 0, .0085, 0, 0,      1.0, 3.2, .35, .16,  .05, 0] },
  leucanthemum: { name: 'Leucanthemum',  flower: [16, .70, 3, .05,   17, .22, .019, .35,  2.5, .7, .10, .26,  .04, 1] },
};
for (const [key, s] of Object.entries(SHAPES)) { s.key = key; if (s.flower) { s.id = 100; s.view = [0, .15]; s.far = 3.55; } }

/* ground, faint, main, brightest, accent */
const PALETTES = {
  Chalk: ['#070707', '#5d5d5d', '#d8d6d2', '#ffffff', '#ffffff'],
  Verdigris: ['#050807', '#1f5a50', '#6fd0bb', '#d9fff4', '#f4fffb'],
  Paper: ['#f5f2ec', '#b5b0a7', '#3d3a38', '#0b0a0a', '#8a1c10'],
  Marigold: ['#ffcf1f', '#c4791c', '#4a2a63', '#1b1230', '#c2185b'],
  Oxblood: ['#3a0716', '#9c2b45', '#ffb9a3', '#fff0ea', '#ffcf1f'],
  Ultraviolet: ['#1b1230', '#6a45b8', '#ff8fc7', '#ffe45c', '#ffffff'],
  Cobalt: ['#0b2bd6', '#4f74ff', '#dfe6ff', '#ffffff', '#ffcf1f'],
  Tomato: ['#e8371f', '#ff8a5c', '#ffe9cf', '#ffffff', '#2b0d08'],
  Persimmon: ['#dce8d8', '#7491a4', '#f2501e', '#916872', '#1a1a16'],
  Afterglow: ['#140329', '#57279f', '#b9ff2c', '#fa9fd2', '#f4edff'],
  Glacier: ['#e4f0f4', '#f3a998', '#0b6db3', '#4d7c89', '#08202e'],
  Rust: ['#1a0f0a', '#8d6d44', '#dd5c2b', '#9cbaaf', '#fbeedd'],
  Candy: ['#ffd3e2', '#73b2cb', '#dd1068', '#a07431', '#2b0a2e'],
};
const rgb = h => [1, 3, 5].map(i => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);

/* ---------- listening ---------- */
/* one sample, between samples, with the hiss taken off so figures stay legible */
const soft = (a, x) => { const i = Math.floor(x), t = x - i, at = k => (a[k - 2] || 0) + (a[k - 1] || 0) * 2 + a[k] * 3 + (a[k + 1] || 0) * 2 + (a[k + 2] || 0); return (at(i) * (1 - t) + at(i + 1) * t) / 9; };
class Ear {
  constructor() {
    this.wave = new Float32Array(WIDE * ROWS * 2); this.spec = new Float32Array(BANDS * ROWS);
    this.now = new Float32Array(BANDS); this.was = new Float32Array(BANDS); this.top = .02; this.loud = .05;
    this.level = this.bass = this.mid = this.high = 0; this.flux = 0; this.fluxAvg = .02; this.since = 9;
    this.head = 0; this.time = 0; this.hits = []; this.count = 0; this.peaks = []; this.energy = 0; this.quiet = 9;
    this.win = Float32Array.from({ length: FFT }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / FFT));
    this.cos = Float32Array.from({ length: FFT / 2 }, (_, i) => Math.cos(2 * Math.PI * i / FFT));
    this.sin = Float32Array.from({ length: FFT / 2 }, (_, i) => Math.sin(2 * Math.PI * i / FFT));
    this.re = new Float32Array(FFT); this.im = new Float32Array(FFT); this.mag = new Float32Array(FFT / 2); this.last = new Float32Array(128); this.last[0] = 1;
  }
  fft() {
    const { re, im, cos, sin } = this, n = FFT;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) { const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) { const c = cos[k * step], s = -sin[k * step], a = i + k, b = a + half, x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y; } }
  }
  hear(L, R, sr, dt) {
    const n = L.length, off = n - FFT; let ll = 0, rr = 0, lr = 0;
    for (let i = 0; i < FFT; i++) { const l = L[off + i] || 0, r = R[off + i] || 0; ll += l * l; rr += r * r; lr += l * r; this.re[i] = (l + r) * .5 * this.win[i]; this.im[i] = 0; }
    const rms = Math.sqrt((ll + rr) / 2 / FFT);
    this.quiet = rms < .0008 ? this.quiet + dt : 0;
    this.loud = rms > this.loud ? mix(this.loud, rms, 1 - Math.exp(-dt * 6)) : mix(this.loud, Math.max(rms, .012), 1 - Math.exp(-dt * .25));
    /* wide sound is drawn left against right. Sound that is the same in both ears would be a
       straight line, so there the second side is the same wave a quarter turn later */
    const same = ll * rr > 1e-12 ? lr / Math.sqrt(ll * rr) : 0, wide = ease((1 - same * same) * 1.6);
    /* the two sides are heard as energy, so opposite waves do not cancel to silence */
    if (same < -.3) { for (let i = 0; i < FFT; i++) { this.re[i] = L[off + i] * this.win[i]; this.im[i] = 0; } }
    this.fft();
    for (let i = 0; i < FFT / 2; i++) this.mag[i] = Math.hypot(this.re[i], this.im[i]) / FFT * 4;
    let flux = 0, most = 0; const lo = 45, hi = 9000;
    for (let b = 0; b < BANDS; b++) {
      const f0 = lo * (hi / lo) ** (b / BANDS), f1 = lo * (hi / lo) ** ((b + 1) / BANDS), a = f0 * FFT / sr, z = Math.max(a + 1, f1 * FFT / sr); let m = 0;
      for (let i = Math.floor(a); i < z && i < FFT / 2; i++) m = Math.max(m, this.mag[i]);
      m *= (f0 / 200) ** .35; most = Math.max(most, m);
      const v = clamp(Math.sqrt(m / this.top)); flux += Math.max(0, v - this.was[b]) * (b < 20 ? 1.6 : .7); this.was[b] = v;
      this.now[b] += (v - this.now[b]) * (1 - Math.exp(-dt * (v > this.now[b] ? 38 : 7)));
    }
    this.top = most > this.top ? mix(this.top, most, 1 - Math.exp(-dt * 9)) : mix(this.top, Math.max(most, .003), 1 - Math.exp(-dt * .3));
    const band = (a, z) => { let s = 0; for (let i = a; i < z; i++) s += this.now[i]; return s / (z - a); };
    this.bass = band(0, 15); this.mid = band(15, 40); this.high = band(40, 64); this.level = clamp(rms / this.loud / 1.3) * (this.quiet > .1 ? 0 : 1); this.energy += dt * this.level;
    flux /= BANDS; this.since += dt;
    if (flux > this.fluxAvg * 1.9 + .02 && this.since > .16 && rms > .002) { this.since = 0; this.count++; this.hits.unshift({ age: 0, power: clamp(.35 + (flux - this.fluxAvg) * 4, .35, 1), n: this.count }); this.hits.length = Math.min(6, this.hits.length); }
    this.fluxAvg = mix(this.fluxAvg, flux, 1 - Math.exp(-dt * 1.6)); for (const h of this.hits) h.age += dt;
    /* the loudest partials, for the words */
    const p = []; for (let i = 3; i < FFT / 2 - 1 && i * sr / FFT < 4000; i++) { const m = this.mag[i]; if (m > .004 && m > this.mag[i - 1] && m >= this.mag[i + 1]) { const a = this.mag[i - 1], c = this.mag[i + 1], d = (a - c) / (a - 2 * m + c) / 2 || 0; p.push([m, (i + d) * sr / FFT]); } }
    this.peaks = p.sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
    /* rows of wave and spectrum, laid down at a steady rate whatever the frame rate */
    const before = this.head; this.time += dt; const rows = Math.min(8, Math.floor(this.time * RATE) - this.head), g = .8 / Math.max(this.loud, rms * .55) / Math.SQRT2 * (this.quiet > .1 ? 0 : 1);
    /* a kick would drag every figure sideways: it shows as a ripple instead, so the figures are drawn without it */
    const low = Math.exp(-2 * Math.PI * 60 / sr), clean = (a, o) => { let u = a[0], v = 0; for (let i = 0; i < n; i++) { u = a[i] + (u - a[i]) * low; const y = a[i] - u; v = y + (v - y) * low; o[i] = y - v; } return o; };
    if (!this.hl || this.hl.length !== n) { this.hl = new Float32Array(n); this.hr = new Float32Array(n); } L = clean(L, this.hl); R = clean(R, this.hr);
    const quarter = clamp(Math.round(sr / clamp(this.peaks[0] || 220, 70, 900) / 4), 8, 160);
    if (rows > 0) this.head = Math.floor(this.time * RATE);
    for (let k = 0; k < rows; k++) {
      const row = (this.head - k) & (ROWS - 1), end = n - Math.min(Math.round(k * sr / RATE), n - WIDE - 900) - 2; let at = end - WIDE - 162;
      /* start each row where the wave best matches the row before, so rows line up into lines */
      const last = this.last, far = Math.min(700, at - 2); let best = -1e9, from = at; for (let i = 0; i < far; i += 2) { let s = 0; const q = at - i; for (let j = 0; j < 64; j++) s += L[q + j * 6] * last[j * 2] + R[q + j * 6] * last[j * 2 + 1]; if (s > best) { best = s; from = q; } } at = from;
      const fit = q => { let s = 0; for (let j = 0; j < 64; j++) s += L[q + j * 6] * last[j * 2] + R[q + j * 6] * last[j * 2 + 1]; return s; }, fa = fit(at - 2), fb = fit(at), fc = fit(at + 2), bend = fa - 2 * fb + fc, part = bend < 0 ? clamp((fa - fc) / bend, -1, 1) : 0;
      let size = 1e-9; for (let j = 0; j < 128; j++) size += last[j] * last[j]; size = Math.sqrt(size); for (let j = 0; j < 64; j++) { last[j * 2] = last[j * 2] / size * .7 + L[at + j * 6]; last[j * 2 + 1] = last[j * 2 + 1] / size * .7 + R[at + j * 6]; }
      for (let i = 0; i < WIDE; i++) {
        const j = at + i, l = soft(L, j + part), r = soft(R, j + part), later = (soft(L, j + quarter) + soft(R, j + quarter)) / 2, o = (row * WIDE + i) * 2;
        const x = mix((l + r) / 2, l, wide) * g, y = mix(later, r, wide) * g, s = 1 / (1 + .32 * Math.hypot(x, y));
        this.wave[o] = x * s || 0; this.wave[o + 1] = y * s || 0;
      }
      for (let b = 0; b < BANDS; b++) this.spec[row * BANDS + b] = this.now[b] * (this.quiet > .1 ? 0 : 1);
    }
    return this.head - before;
  }
}

/* ---------- drawing ---------- */
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
`;
const VS = HEAD + `
uniform sampler2D uWave, uSpec; uniform int uHead, uN, uPass, uKind[2]; uniform float uFrac, uT, uM, uGrow[2], uSeed, uPx, uReact, uScatter, uBass, uMid, uHigh, uSpin, uTune, uGain;
uniform float uF[28]; uniform vec4 uHit[4]; uniform float uHitAge[4]; uniform mat4 uView; uniform vec2 uLens; uniform vec2 uAt;
out vec3 vInk; out float vRound;
const float PI = 3.14159265, TAU = 6.2831853, GOLD = 2.39996323;
struct Dot { vec3 p; float ink; float size; float accent; float solid; };

uvec4 pcg(uvec4 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> 16u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; return v; }
vec4 rnd(float a, float b) { return vec4(pcg(uvec4(uint(a), uint(b), uint(uSeed), 17u)) >> 8u) / 16777216.; }
vec2 wav(int i, float k) { return texelFetch(uWave, ivec2(i & 511, (uHead - int(k)) & 255), 0).xy; }
float spec(float b, float k) { b = clamp(b, 0., 1.) * 62.9; int i = int(b), r = (uHead - int(clamp(k, 0., 254.))) & 255; return mix(texelFetch(uSpec, ivec2(i, r), 0).x, texelFetch(uSpec, ivec2(i + 1, r), 0).x, fract(b)); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float up(float x) { x = clamp(x, 0., 1.); return x * x * (3. - 2. * x); }
vec3 ball(vec2 h) { float z = h.x * 2. - 1., a = h.y * TAU; return vec3(sqrt(1. - z * z) * vec2(cos(a), sin(a)), z); }
vec3 fib(float i, float n) { float y = 1. - 2. * (i + .5) / n, a = mod(i * .38196601, 1.) * TAU; return vec3(sqrt(max(0., 1. - y * y)) * vec2(cos(a), sin(a)), y).xzy; }
vec3 swirl(vec3 p, float t) { vec3 a = p * 2.3 + vec3(t, -t * .7, t * .4), b = p.yzx * 5.1 + vec3(-t * .9, t, t * .6); return .7 * vec3(sin(a.y) - cos(a.z), sin(a.z) - cos(a.x), sin(a.x) - cos(a.y)) + .35 * vec3(sin(b.y) + cos(b.z), sin(b.z) + cos(b.x), sin(b.x) + cos(b.y)); }
void frame(vec3 n, out vec3 a, out vec3 b) { a = normalize(abs(n.y) < .9 ? cross(n, vec3(0, 1, 0)) : cross(n, vec3(1, 0, 0))); b = cross(n, a); }

const vec3 LAMP_ = vec3(-.28, .60, .75);
Dot tone(int kind, float id, float grow) {
  Dot d = Dot(vec3(0), 1., 1., 0., 0.); vec4 h = rnd(id, 1.), g = rnd(id, 2.); if (uPass == 2) h.y = .4;
  int i = int(id) & 511; float k = mod(floor(id / 512.), 256.), copy = floor(id / 131072.), age = (k + uFrac) / 60.; float g0 = up(grow * 1.4);
  if (copy > 0.) i = int(h.x * 512.);
  if (kind == 0) {                       /* bell: z = left + j right, drawn out along time */
    k = mod(k, 200.); age = (k + uFrac) / 60.; vec2 w = wav(i, k); float tip = 1. - exp(-age * 5.5), old = age / 3.33;
    vec2 q = w * tip * (.62 + .30 * old); d.p = vec3(1.02 - age * .68, q.y, -q.x);
    d.p += swirl(d.p * 1.4, uT * .3) * old * old * .06 * (.3 + h.y); if (copy > 0.) d.p += (h.yzw - .5) * .012;
    d.ink = (.35 + .9 * exp(-age * 2.4)) * (1. - up((old - .8) / .2)); d.p *= 1.12; d.p *= mix(.02, 1., g0); if (uPass != 2) d.ink *= mix(.45, 1.3, up(uM * 3.));
  } else if (kind == 1) {                /* orbit: each older ring is turned a little further */
    vec2 w = wav(i, k); vec3 q = vec3(w, 0) * (.62 + age * .19); q.xz *= rot(age * 1.55 + uSpin * .3); q.yz *= rot(age * .8); q += .30 * vec3(cos(age * 1.55), sin(age * 1.1), sin(age * 1.55)) * (.6 + uMid);
    d.p = q * g0; if (copy > 0.) d.p += (h.yzw - .5) * .012; d.ink = .16 + .84 * exp(-age * 1.3);
    d.ink *= 1. - up((k - 215.) / 40.); if (uPass != 2) d.ink *= mix(.45, 1.3, up(uM * 3.));
  } else if (kind == 2) {                /* magnet */
    float l = (floor(h.x * 13.) + .4) / 13., th = h.y * PI, ph = floor(h.z * 13.) / 13. * TAU + uSpin * .25, e = spec(l * .85, abs(th - PI * .5) * 26.);
    float r = (.16 + 1.05 * l * (1. + .10 * sin(uT * .6 + l * 9.))) * (1. + .55 * e * uReact) * sin(th) * sin(th); d.p = r * vec3(sin(th) * cos(ph), cos(th), sin(th) * sin(ph)) * 1.08; 
    d.p.xyz = d.p.xzy; d.p.yz *= rot(-1.05); d.p += (g.xyz - .5) * .004 * (1. + 7. * e); d.p *= g0; d.ink = (.42 + 1.2 * e) * (.35 + .65 * sin(th)); 
  } else if (kind == 3) {                /* galaxy */
    float r = pow(h.x, .85) * 1.12, arm = floor(h.y * 3.), e = spec(r * .9, r * 34.), spread = (g.x + g.y + g.z - 1.5) * mix(1.3, .5, r); float a = arm * TAU / 3. + 5.2 * log(r + .12) + spread - uSpin * .5 / (r + .35);
    d.p = vec3(cos(a) * r, (g.w - .5) * .16 * exp(-r * 3.) + (h.w - .5) * .03 + e * .20 * uReact * sin(r * 16. - uT * 3.), sin(a) * r) * mix(.02, 1., g0); d.ink = (.42 + 1. * e) * mix(1., .6, r);
    d.accent = step(.992, h.z); d.size = 1. + d.accent * 2.;
  } else if (kind == 4) {                /* column */
    if (h.w < .64) { float y = h.x, lobes = 3.5 + uTune * 2., e = spec(.1 + y * .5, y * 50.), r = (.05 + .30 * (1. - y * .45) * abs(sin(PI * lobes * y - uT * .9)) * (.45 + 1.0 * e * uReact)), a = h.y * TAU; if (h.z > .4) y = floor(y * 70.) / 70.; d.p = vec3(cos(a) * r, -.72 + y * 1.9 * g0, sin(a) * r); d.ink = .55 + .9 * e; }
    else { float r = sqrt(h.x) * 1.05, q = floor(r * 26.) / 26. + g.x * .009, a = h.y * TAU, e = spec(.05 + q * .35, q * 70.); d.p = vec3(cos(a) * q * 1.05, -.74 + .16 * e * uReact * cos(q * 34. - uT * 5.) * (1.1 - q), sin(a) * q * 1.05) * vec3(g0, 1, g0); d.ink = (.55 + 1. * e) * (1. - q * .5); }
  } else if (kind == 5) {                /* shell */
    float old = k / 255., c = floor(h.x * 90.) / 90., u = h.y * 2. - 1., e = spec(abs(u) * .8 + .02, old * 170.); float turn = -c * 11. + uSpin * .25, big = exp(-c * 2.5) * .95, a = u * PI, r = big * (.44 + .30 * e * uReact);
    vec3 mid = vec3(cos(turn), 0, sin(turn)) * big * .62, side = vec3(cos(turn), 0, sin(turn)); d.p = mid + side * cos(a) * r + vec3(0, 1, 0) * sin(a) * r + vec3(0, .55 * c - .18, 0); d.p.y *= .95; d.p = d.p.xzy; d.p *= g0 * 1.32; d.ink = .30 + 1. * e;
  } else if (kind == 6) {                /* plate: sand slides to where the plate is still */
    vec2 q = h.xy * 2. - 1.; float n = 2. + floor(uTune * 3.99), m = n + 1. + floor(fract(uTune * 7.) * 3.), mm = .5 * PI;
    for (int s = 0; s < 6; s++) { vec2 a = q * n * mm, b = q * m * mm; float f = cos(a.x) * cos(b.y) - cos(b.x) * cos(a.y); vec2 df = mm * vec2(-n * sin(a.x) * cos(b.y) + m * sin(b.x) * cos(a.y), -m * cos(a.x) * sin(b.y) + n * cos(b.x) * sin(a.y)); q -= f * df / (dot(df, df) + 1.5) * .8 * (.55 + .45 * h.z); }
    vec2 a = q * n * mm, b = q * m * mm; float f = cos(a.x) * cos(b.y) - cos(b.x) * cos(a.y), e = spec(.1 + .7 * h.w, length(q) * 24.);
    d.p = vec3(q.x, f * .22 * sin(uT * 8.) * uBass + g.x * g.x * g.x * (.10 + .7 * e * uReact), q.y) * .92 * g0; d.ink = .35 + .7 * e;
  } else if (kind == 8) {                /* tufts: strands of yarn on a round rug */
    float n = floor(h.x * 5200.), rr = sqrt((n + .5) / 5200.) * 1.12, a = n * GOLD; vec4 s = rnd(n, 11.); vec3 root = vec3(cos(a) * rr, 0, sin(a) * rr); float petal = cos(a * 6. + rr * 5.) * .5 + .5, e = spec(rr * .8 + .04, rr * 40.), tall = .15 + .10 * petal + .30 * e * uReact, u = h.y;
    vec2 lean = vec2(sin(root.x * 2.6 + uT * 1.1) + s.x - .5, cos(root.z * 2.3 - uT * .9) + s.y - .5) * (.05 + .13 * e); d.p = root + vec3(lean.x * u * u, tall * u - .22, lean.y * u * u) + (g.xyz - .5) * .012 * (.4 + u); d.p *= vec3(g0, mix(.2, 1., g0), g0);
    d.size = 1.15; d.ink = 1.7 * (.16 + .95 * u * u) * (.45 + .55 * step(.5, fract(rr * 4.5 + petal * .5))) * (.75 + .9 * e); d.accent = step(.93, u) * step(.86, s.z) * .8;
  } else if (kind == 9) {                /* terrain */
    float line = floor(h.y * 84.) + uFrac * 0., old = (line + .5) / 84., x = h.x, e = spec(x * .96 + .02, old * 235.); float edge = up(x * 7.) * up((1. - x) * 7.), hill = pow(e, 1.6) * .56 * uReact * edge;
    d.p = vec3((x * 2. - 1.) * 1.06, -.30 + hill * g0, .90 - old * 1.85) + vec3(0, (g.x - .5) * .006, (g.y - .5) * .006); d.p.xz *= mix(.3, 1., g0); d.ink = (.34 + 1.5 * hill) * (1. - .55 * old) * mix(.6, 1., edge); d.accent = step(.5, hill) * .6; d.size = .85;
  } else if (kind == 10) {               /* knot: three turns round the ring to two through it */
    float u = h.x * TAU, q = 1.5 * u + uSpin * .2; vec3 c = vec3(cos(2. * u) * (.66 + .27 * cos(3. * u)), .34 * sin(3. * u), sin(2. * u) * (.66 + .27 * cos(3. * u))), t = normalize(vec3(-2. * sin(2. * u) * (.66 + .27 * cos(3. * u)) - .81 * cos(2. * u) * sin(3. * u), 1.02 * cos(3. * u), 2. * cos(2. * u) * (.66 + .27 * cos(3. * u)) - .81 * sin(2. * u) * sin(3. * u))), x, y; frame(t, x, y);
    float e = spec(fract(h.x * 3.) * .85, abs(fract(h.x * 3.) - .5) * 40.), v = floor(h.y * 15.) / 15. * TAU + u * 4.5, r = .085 + .15 * e * uReact; if (h.z > .78) { v = h.y * TAU; r *= .97; } d.p = (c + (x * cos(v) + y * sin(v)) * r) * 1.1 * g0; d.ink = .34 + .9 * e + .3 * cos(v - u); d.p += (g.xyz - .5) * .005;
  } else if (kind == 11) {               /* one side: a Moebius band */
    float u = float(i) / 511. * TAU, v = (floor(h.y * 26.) + .5) / 13. - 1., tw = u * .5 + uSpin * .12; vec2 w = wav(int(mod(float(i), 512.)), floor(abs(v) * 60.)); float join = up(min(u, TAU - u) * 2.), e = spec(abs(v) * .8, 6.), wide = .40 * v;
    vec3 out1 = vec3(cos(u), 0, sin(u)); d.p = out1 * (.80 + wide * cos(tw)) + vec3(0, wide * sin(tw), 0); d.p += (out1 * -sin(tw) + vec3(0, cos(tw), 0)) * w.x * .30 * uReact * join; d.p *= 1.12 * g0; d.p += (g.xyz - .5) * .006; d.ink = (.40 + .8 * e) * (.65 + .35 * abs(v)) + .5 * abs(w.y) * join;
  } else if (kind == 12) {               /* helix */
    float y = h.x * 2. - 1., a = y * 7.5 + uSpin * .5 + uT * .35, e = spec(h.x * .9, abs(y) * 30.), r = .34 + .16 * e * uReact; if (h.w < .62) { float s = step(.5, h.y), v = h.z * TAU, k2 = .035 + .05 * e; a += s * PI; vec3 c = vec3(cos(a) * r, y * 1.15, sin(a) * r); d.p = c + ball(g.xy) * k2; d.ink = .45 + .8 * e; }
    else { float n = 46., q = (floor(h.x * n) + .5) / n * 2. - 1.; e = spec((q * .5 + .5) * .9, 0.); a = q * 7.5 + uSpin * .5 + uT * .35; r = .34 + .16 * e * uReact; d.p = vec3(cos(a) * r, 0, sin(a) * r) * (h.y * 2. - 1.) + vec3(0, q * 1.15, 0) + (g.xyz - .5) * .012; d.ink = .16 + 1.5 * e; d.accent = step(.5, e) * step(abs(h.y - .5), .12); }
    d.p *= vec3(g0, mix(.1, 1., g0), g0);
  } else if (kind == 13) {               /* medusa */
    float beat = .5 + .5 * sin(uT * 2.1), sq = 1. - .16 * beat - .20 * uBass * uReact; if (h.w < .56) { float th = h.x * 1.75, ribs = floor(h.y * 28.) / 28. * TAU, a = h.z < .55 ? ribs + g.x * .02 : h.y * TAU, r = .64 * sin(min(th, 1.62)) * sq * (1. + .05 * cos(a * 14.) * smoothstep(1., 1.7, th)); float e = spec(h.x * .5, h.x * 20.); d.p = vec3(cos(a) * r, .34 + .56 * cos(th) / sq * .9 + .04 * e, sin(a) * r); d.ink = (.22 + .55 * th / 1.75) * (h.z < .55 ? 1.25 : .6) + .5 * e; }
    else { float n = floor(h.x * 26.), a = n / 26. * TAU, inner = step(20., n), u = h.y, e = spec(n / 26. * .9, u * 60.); if (inner > .5) a = n * 2.4; float r = mix(.56, .16, inner) * sq * (1. - .35 * u); d.p = vec3(cos(a) * r, .22 - u * mix(1.35, .85, inner), sin(a) * r) + vec3(sin(u * 7. - uT * 2.2 + n), 0, cos(u * 6. - uT * 1.9 + n * 1.7)) * u * (.06 + .16 * e * uReact) + (g.xyz - .5) * mix(.012, .06, inner) * (1. - u * .5); d.ink = (.60 + .9 * e) * (1. - .75 * u); d.accent = step(.985, g.w) * .7; }
    d.p *= g0;
  } else if (kind == 14) {               /* funnel */
    float y = h.x, e = spec(y * .85, y * 45.), bow = .16 * sin(y * 3.2 + uT * .7), r = (.05 + .80 * pow(y, 1.7)) * (1. + .5 * e * uReact), turn = floor(h.y * 5.) / 5. * TAU + y * 9. - uT * (2.4 - 1.6 * y) - uSpin * .5; if (h.z > .6) { turn = h.y * TAU - uT * (2. - y); r *= .9 + .25 * g.y; } else turn += (g.y - .5) * .5;
    d.p = vec3(cos(turn) * r + bow, -.95 + 1.85 * y, sin(turn) * r + bow * .6) + (g.xyz - .5) * .02; if (h.w > .93) { float q = .1 + .9 * g.x; d.p = vec3(cos(g.y * TAU - uT) * q, -.96 + .10 * g.z * uBass * (1. - q), sin(g.y * TAU - uT) * q); } d.ink = (.34 + 1.1 * e) * mix(1.1, .7, y); d.p *= vec3(g0, mix(.1, 1., g0), g0);
  } else if (kind == 15) {               /* wings: the butterfly curve, filled in and flapping */
    float a = h.x * TAU, r = exp(sin(a)) - 2. * cos(4. * a) + pow(sin((2. * a - PI) / 24.), 5.), q = h.y < .30 ? 1. : h.y < .62 ? floor(h.z * 9.) / 9. : sqrt(h.z); vec2 w = vec2(cos(a) * r, sin(a) * r) * .285 * q; float s = sign(w.x), e = spec(q * .85 + .04, (1. - q) * 40.); vec2 o = wav(int(h.z * 511.), 0.);
    float flap = .55 * sin(uT * 2.3) * (.35 + .65 * uBass * uReact) + .20; float reach = abs(w.x); d.p = vec3(s * reach * cos(flap), reach * sin(flap) + .07 * e * uReact * sin(q * 22. - uT * 4.) + (s < 0. ? o.x : o.y) * .05 * reach, -w.y + .10) * 1.36 * g0; d.p += (g.xyz - .5) * .008; d.ink = (.30 + .9 * e) * (h.y < .62 ? 1.25 : .6); d.accent = step(.97, g.w) * step(.6, q) * .8;
  } else if (kind == 16) {               /* lattice */
    float N = 6.; vec3 cell = floor(h.xyz * N); vec4 s = rnd(cell.x + cell.y * 6. + cell.z * 36., 12.); float e = spec(s.x * .85, 0.), late = spec(s.x * .85, 12.); vec3 c = (cell + .5) / N * 2. - 1.; float grow1 = .35 + .75 * e * uReact; vec3 q;
    if (g.w < .72) { float ax = floor(g.x * 3.); vec2 cr = step(.5, vec2(fract(g.y * 7.), fract(g.y * 13.7))) * 2. - 1.; float l = g.z * 2. - 1.; q = ax < 1. ? vec3(l, cr) : ax < 2. ? vec3(cr.x, l, cr.y) : vec3(cr, l); } else q = g.xyz * 2. - 1.; d.p = (c + q / N * .8 * grow1) * .74; d.p *= mix(.05, 1., g0) * (1. + .08 * uBass); d.ink = .18 + 1.5 * e + .3 * late; d.accent = step(.62, e) * step(.8, h.w) * .7;
  } else if (kind == 17) {               /* saturn */
    if (h.w < .42) { vec3 n = fib(floor(h.x * 9000.), 9000.); float band = spec(abs(n.y) * .5, 0.), r = .46 * (1. + .10 * band * uReact); d.p = n * r; d.ink = (.20 + .80 * pow(max(0., dot(n, LAMP_)), 1.3)) * (.7 + .4 * sin(n.y * 26. + band * 3.)) + .25 * band; }
    else { float q = sqrt(mix(.36, 1.44, h.x)), lane = floor((q - .6) * 42.) / 42. + .6, e = spec((lane - .6) * 1.4, (lane - .6) * 60.), a = h.y * TAU + uT * .5 / (lane * lane); float gap = step(.03, abs(q - .92)); d.p = vec3(cos(a) * mix(lane, q, .3), e * .13 * uReact * sin(a * 5. + uT * 2.), sin(a) * mix(lane, q, .3)); d.ink = (.28 + 1.2 * e) * gap * (.6 + .4 * sin(lane * 90.)); d.accent = step(.994, h.z); d.size = 1. + d.accent * 1.5; }
    d.p.xy *= rot(.38); d.p *= g0 * 1.02;
  } else if (kind == 18) {               /* tree: each limb splits in three, five times over */
    vec3 at = vec3(0, -1.02, 0), up_ = vec3(0, 1, 0); float len = .56, wide = .030, dig = id, stop = h.x < .16 ? 0. : h.x < .32 ? 1. : h.x < .5 ? 2. : h.x < .72 ? 3. : 4., sway = 0.; float e = 0.;
    for (int j = 0; j < 5; j++) { float J = float(j); if (J >= stop) break; at += up_ * len; vec3 x, y; frame(up_, x, y); float n = mod(dig, 3.); dig = floor(dig / 3.); vec4 s = rnd(n + J * 7. + mod(id, 81.) * 0., 13.); float a = n / 3. * TAU + J * 1.1 + s.x * .9 + .05 * sin(uT + J), op = (.50 + .16 * s.y) * mix(.3, 1., g0) + .05 * sin(uT * 1.3 + n * 2. + J) + .10 * uBass * uReact; up_ = normalize(up_ * cos(op) + (x * cos(a) + y * sin(a)) * sin(op) + vec3(0, .10, 0)); len *= .72; wide *= .62; }
    e = spec(fract(dig * .137) * .5 + stop * .1, stop * 6.); if (stop > 3.5 && h.w > .45) { at += up_ * len * h.y; d.p = at + ball(g.xy) * (.02 + .10 * g.z * (.5 + e)); d.ink = .35 + 1.1 * e; d.accent = step(.9, g.w) * .9; d.size = 1.1; } else { d.p = at + up_ * len * h.y + ball(g.xy) * wide * (1. - .3 * h.y); d.ink = .30 + .10 * stop + .6 * e; } d.p *= mix(.1, 1., g0) * vec3(1.2, 1.12, 1.2); d.p.y += .12;
  } else if (kind == 19) {               /* heart */
    vec3 n = fib(floor(h.x * 26000.), 26000.); float a = atan(n.x, n.y), s1 = length(n.xy), e = spec(abs(n.y) * .7, abs(a) * 14.); vec2 c = vec2(16. * pow(sin(a), 3.), 13. * cos(a) - 5. * cos(2. * a) - 2. * cos(3. * a) - cos(4. * a)) / 17.; float thick = sqrt(max(0., 1. - s1 * s1)); float beat = 1. + .10 * uBass * uReact + .03 * sin(uT * 2.4); d.p = vec3(c * pow(s1, .8), sign(n.z) * thick * .42) * .86 * beat; d.p.y += .10; d.p += n * (.09 * e * uReact - .10 * h.y * h.y * h.z); d.p = d.p * g0; vec3 nn = normalize(vec3(c, n.z)); d.ink = .22 + .62 * pow(max(0., dot(nn, LAMP_)), 1.5) + .6 * e;
  } else {                               /* cell */
    vec3 n = fib(id, float(uN)); float a = atan(n.z, n.x), y = n.y, s = 0.;
    for (int j = 1; j < 7; j++) { float f = float(j); s += spec(f * .12 - .06, f * 3.) * sin(a * f + uT * (.25 + .1 * f) * (mod(f, 2.) * 2. - 1.)) * pow(1. - y * y, f * .4) * cos(y * f * 2.2 + uT * .3) / (.7 + f * .25); }
    float e = spec(abs(y), abs(y) * 40.), r = .74 + .40 * s * uReact; d.p = n * (r - .22 * h.x * h.x * h.y) * g0; d.ink = .30 + .8 * abs(s) + .4 * e;
  }
  d.ink *= .62; return d;
}

/* where one floret is, which way it faces and how far open it is: shared by its points and its petals */
struct Floret { vec3 c, at, dir, hd; float open, grown, beat, gh; vec4 fh; };
Floret floret(int o, float hi, float fi, float grow) {
  float H = uF[o], hr = uF[o + 1], F = uF[o + 2], cap = uF[o + 3], cone = uF[o + 9]; Floret f; vec4 hh = rnd(hi, 5.); f.fh = rnd(hi * 1024. + fi, 6.); vec4 fh = f.fh;
  f.hd = H < 1.5 ? vec3(0, 1, 0) : normalize(fib(hi, H) + (hh.xyz - .5) * .45); f.beat = spec(H < 1.5 ? fh.x * .8 : hh.w * .8, H < 1.5 ? 4. : 0.) * uReact;
  float dh = hh.x * .25; f.gh = 1. - pow(1. - clamp((grow - dh) / .45, 0., 1.), 3.); f.c = f.hd * hr * (.86 + .28 * hh.y) * f.gh * (1. + .13 * f.beat);
  if (H < 1.5) f.dir = normalize(fib(fi, F) + (fh.xyz - .5) * .12); else { vec3 a, b; frame(f.hd, a, b); float ct = 1. - (fi + .5) / F * (1. - cos(min(cone, PI))), az = fi * GOLD + hh.z * TAU; f.dir = normalize(f.hd * ct + sqrt(max(0., 1. - ct * ct)) * (a * cos(az) + b * sin(az)) + (fh.xyz - .5) * .16); }
  vec3 fd = f.dir; float lump = 1. + uF[o + 12] * (sin(fd.x * 3.1 + uT * .13 + hh.x * 6.) + sin(fd.y * 2.7 - uT * .1) + sin(fd.z * 3.7 + 1.)) * .6, df = dh * .8 + .22 + .22 * fh.x + (H < 1.5 ? .18 * (.5 - .5 * fd.y) : 0.);
  f.grown = 1. - pow(1. - clamp((grow - df) / .4, 0., 1.), 3.); f.open = up((grow - df - .12) / .42) * (.86 + .34 * f.beat);
  f.at = f.c + fd * cap * (1. - uF[o + 10] * fh.y) * f.grown * lump * (1. + .10 * f.beat) + .018 * vec3(sin(uT * .9 + fh.z * 9.), sin(uT * .7 + fh.w * 9.), cos(uT * .8 + fh.x * 9.)) * f.open; return f;
}
const vec3 LAMP = vec3(-.28, .60, .75);
/* a spot on a petal: s runs from base to tip, side from -1 to 1 */
Dot petal(int o, Floret f, float pk, float s, float side, vec3 eye, out vec3 n) {
  float P = uF[o + 4], len = uF[o + 5], wide = uF[o + 6], op = f.open; vec3 a, b; frame(f.dir, a, b); float az = (pk + .5 * (f.fh.z - .5)) / P * TAU + f.fh.x * TAU; vec3 rad = a * cos(az) + b * sin(az), tan_ = cross(f.dir, rad); Dot d = Dot(vec3(0), 1., 1., 0., 1.);
  float th0 = .12 + uF[o + 8] * .55 * op, bend = uF[o + 7] * (.2 + .8 * op) + .001, th = th0 + bend * s, grown = len * (.16 + .84 * op) * (P < 1.5 ? .5 + .55 * f.fh.w : .85 + .3 * f.fh.w), r = (cos(th0) - cos(th)) / bend, z = (sin(th) - sin(th0)) / bend, hair = step(wide, .003);
  float prof = mix(pow(sin(PI * pow(clamp(s, 0., 1.), .72)), .8) * .94 + .10 * (1. - s), 1., hair); d.p = f.at + (f.dir * z + rad * r) * grown; vec3 along = f.dir * cos(th) + rad * sin(th); if (hair > .5) tan_ = normalize(cross(along, eye - d.p));
  d.p += tan_ * side * wide * prof * (.3 + .7 * op) + f.dir * side * side * wide * prof * .45; n = normalize(f.dir * sin(th) - rad * cos(th) + tan_ * side * .6);
  float lit = abs(dot(n, LAMP)), deep = uF[o] < 1.5 ? 1. : .55 + .45 * dot(f.dir, f.hd); d.ink = (.14 + .60 * lit * lit + .20 * lit) * (.45 + .72 * s) * deep; if (hair > .5) d.ink = (.34 + .6 * s) * (.6 + .4 * lit); d.ink *= 1. + .5 * f.beat; return d;
}
Dot flower(int o, float id, float grow) {
  float H = uF[o], F = uF[o + 2], P = uF[o + 4], stalk = uF[o + 11]; Dot d = Dot(vec3(0), 1., 1., 0., 1.); vec4 h = rnd(id, 3.), g = rnd(id, 4.); float hi = floor(h.x * H), fi = floor(h.y * F); Floret f = floret(o, hi, fi, grow);
  if (H > 1.5 && g.w < stalk * .22) { vec3 sd = cross(f.hd, vec3(.3, .9, .2)); d.p = f.c * h.z + sd * sin(h.z * PI) * .05 + (g.xyz - .5) * .006; d.ink = .30 * f.gh; d.size = .8; return d; }
  if (g.w < stalk) { d.p = mix(f.c, f.at, h.z) + (g.xyz - .5) * .003; d.ink = (.20 + .22 * h.z) * f.grown; d.size = .7; return d; }
  if (uF[o + 13] > .5 && g.w > .955) { vec3 a, b; frame(f.dir, a, b); float az = floor(g.x * 6.) / 6. * TAU + f.fh.y * 6., th = .22 + .10 * g.y; d.p = f.at + (f.dir * cos(th) + (a * cos(az) + b * sin(az)) * sin(th)) * uF[o + 5] * .8 * h.w * f.open; d.accent = step(.86, h.w) * .7; d.ink = .45 + .4 * d.accent; d.size = .7 + .5 * d.accent; return d; }
  /* loose pollen on the petals: only there while a petal is opening, or has come apart */
  if (P < .5) { vec3 n = ball(g.xy); d.p = f.at + n * uF[o + 5] * (.6 + .8 * f.fh.w) * (.3 + f.open); d.ink = .5 + .5 * max(0., dot(n, LAMP)); } else { vec3 n; d = petal(o, f, floor(h.z * P), pow(g.x, .7), g.y * 2. - 1., vec3(0, 0, 9), n); d.ink += .15; }
  d.size = .62; float apart = clamp(uScatter * 2.5 - f.fh.y * .8, 0., 1.); d.accent = -1. + max(apart, (1. - clamp(f.open * 1.25, 0., 1.)) * f.grown); return d;
}
Dot dot_(int slot, float id) { if (uKind[slot] >= 100) return flower(slot * 14, id, uGrow[slot]); return tone(uKind[slot], id, uGrow[slot]); }

/* every hit sends a ripple out through the shape and a spur out one side */
float shove(inout vec3 p, float far) {
  float dist = length(p) + 1e-5; vec3 n = p / dist; float push = 0.;
  for (int j = 0; j < 4; j++) { float a = uHitAge[j], pw = uHit[j].w; if (pw <= 0. || a > 1.6) continue; float x = (dist - a * 2.) / .2, ring = exp(-x * x) * exp(-a * 2.4) * pw; push += ring; float s = pow(max(0., dot(n, uHit[j].xyz)), 14.) * pw * a * exp(-a * 5.) * 9.; p += uHit[j].xyz * s * far * far * .5 * uReact; }
  p += n * push * .085 * uReact; return push;
}
`;
const DOTS = VS + `
uniform int uSkip; uniform float uThin;
void main() {
  float id = float(gl_VertexID); if (uPass == 2) id += float(gl_InstanceID * uSkip) * 512.; vec4 h = uPass == 2 ? vec4(.5) : rnd(id, 7.); vRound = 1.; vInk = vec3(0); gl_Position = vec4(2, 2, 2, 1); gl_PointSize = 1.;
  Dot d; float air = 0.;
  if (uPass == 2) { d = dot_(0, id); if (d.solid > .5) return; d.ink *= 1. - up(uM * 3.); }  /* the wave itself, as one unbroken line a row */
  else if (gl_VertexID >= uN) {               /* dust around it all */
    vec4 q = rnd(id, 8.); float r = .75 + 1.5 * q.x * q.x; vec3 n = ball(q.yz); n.xz *= rot(uSpin * .12 * (1.5 - q.x)); float out_ = mix(uGrow[0], uGrow[1], uM), e = spec(q.w, r * 14.);
    d = Dot(n * r * up(out_) * (1. + .12 * e) + swirl(n * r, uT * .12) * .07, .25 + .8 * e, .8 + 2.6 * h.x * h.x * h.x * h.x, 0., 0.); d.ink *= .8; 
  } else {
    float p = clamp(uM * 1.7 - h.x * .7, 0., 1.); p = up(p);
    if (uM <= 0. || p <= 0.) d = dot_(0, id); else if (p >= 1.) d = dot_(1, id); else { Dot a = dot_(0, id), b = dot_(1, id); air = sin(p * PI); d = Dot(mix(a.p, b.p, p), mix(a.ink, b.ink, p) * (1. - .3 * air), mix(a.size, b.size, p), mix(a.accent, b.accent, p), step(.5, mix(a.solid, b.solid, p)) * step(air, .5)); }
  }
  if (d.accent < 0.) { if (h.y > d.accent + 1.02 && air < .05) return; d.accent = 0.; }
  if (uPass != 2 && (d.solid > .5) != (uPass == 0)) return;
  float push = shove(d.p, h.y); float loose = air * .30 + uScatter * h.z * h.z + push * .05 * uReact * h.w; if (loose > 0.) d.p += swirl(d.p * 1.2 + h.w * .25, uT * .35) * loose; d.ink *= 1. + push * .35;
  vec4 v = uView * vec4(d.p, 1.); float deep = -v.z; if (deep < .15) return; vec2 s = v.xy * uLens / deep;
  gl_Position = vec4(s + uAt, clamp((deep - .15) / 9., 0., 1.) * 2. - 1., 1.);
  float px = d.size * uPx * (d.solid > .5 ? 1.12 : .82) * 3.6 / deep, near = clamp((uView[3].z * -1. + 1.0 - deep) / 2.0, 0., 1.);
  float blur = gl_VertexID >= uN ? smoothstep(.55, 1.6, abs(deep - 3.6)) * 2. : 0.; px *= 1. + blur; float fade = min(1., px * px) / (1. + blur * 2.2); gl_PointSize = max(1., px); vRound = px;
  float shade = d.solid > .5 ? mix(.30, 1.12, near) : mix(.55, 1.15, near);
  vInk = vec3(d.ink * shade, d.accent, 1.) * (d.solid > .5 ? vec3(1) : vec3(fade * uGain * d.ink * shade, fade * uGain, fade * uGain));
  if (uPass == 2) { vRound = 1.; vInk = vec3(d.ink * shade * uGain * 1.5 * uThin * (1. - clamp(uScatter * 2., 0., .8)), 0., 0.); }
  if (d.solid <= .5) vInk.z = vInk.x;
}`;
/* petals are thin curved strips, and the balls of a flower without petals are small discs lit like spheres */
const LEAF = VS + `
uniform int uSlot, uSegs; out vec2 vAt; out float vLit;
void main() {
  int o = uSlot * 14; float H = uF[o], F = uF[o + 2], P = max(1., uF[o + 4]), n = float(gl_InstanceID), pk = mod(n, P), k = floor(n / P), fi = mod(k, F), hi = floor(k / F); vInk = vec3(0); vRound = 0.; vAt = vec2(0); vLit = 1.; gl_Position = vec4(2, 2, 2, 1);
  Floret f = floret(o, hi, fi, uGrow[uSlot]); vec4 q = rnd(n, 9.); float mine = clamp(uM * 1.7 - q.x * .7, 0., 1.), here = uM <= 0. ? 1. - float(uSlot) : uSlot == 0 ? up(1. - mine * 2.2) : up(mine * 2.2 - 1.2); here *= 1. - up(uScatter * 2.5 - f.fh.y * .8); if (here * f.grown < .02) return;
  float s = float(gl_VertexID >> 1) / float(uSegs), side = float(gl_VertexID & 1) * 2. - 1.; vec3 eye = (transpose(mat3(uView)) * -uView[3].xyz), nn; Dot d; bool isBall = uF[o + 4] < .5;
  if (isBall) { if (gl_VertexID > 3) return; d = Dot(f.at, .62 * (1. + .5 * f.beat), 1., 0., 1.); s = s * float(uSegs); }
  else { d = petal(o, f, pk, s, side, eye, nn); d.p = mix(f.at, d.p, here); }
  float push = shove(d.p, .25); if (uScatter > 0.) d.p += swirl(f.at * 1.2, uT * .35) * uScatter * .25; vec4 v = uView * vec4(d.p, 1.); if (isBall) v.xy += vec2(side, s * 2. - 1.) * uF[o + 5] * (.62 + .85 * f.fh.w) * (.25 + .85 * f.open) * here;
  float deep = -v.z; if (deep < .15) return; gl_Position = vec4(v.xy * uLens / deep + uAt, clamp((deep - .15) / 9., 0., 1.) * 2. - 1., 1.); float near = clamp((-uView[3].z + 1. - deep) / 2., 0., 1.);
  vAt = vec2(side, isBall ? s * 2. - 1. : s); vRound = isBall ? 1. : uF[o + 6] < .003 ? 2. : 0.; vInk = vec3(d.ink * (1. + push * .4) * mix(.34, 1.18, near * near * (3. - 2. * near)), .35 * up((s - .8) * 5.) * f.beat * (isBall ? 0. : 1.), 1.);
}`;
const LEAFS = HEAD + `in vec3 vInk; in float vRound; in vec2 vAt; out vec4 o;
void main() { float k = vInk.x; if (vRound > .5 && vRound < 1.5) { float r = dot(vAt, vAt); if (r > 1.) discard; vec3 n = vec3(vAt, sqrt(1. - r)); k *= .42 + 1.15 * pow(max(0., dot(n, vec3(-.36, .56, .75))), 1.5); }
  else if (vRound < .5) { float a = abs(vAt.x); k *= mix(.72, 1., smoothstep(.02, .22, a)) * (.90 + .14 * sin(a * 21.)) * (1. + .30 * smoothstep(.72, 1., a)); } o = vec4(k * 3., vInk.y * 3., 3., 1.); }`;
const FS = HEAD + `in vec3 vInk; in float vRound; out vec4 o; uniform int uPass;
void main() { vec2 q = gl_PointCoord * 2. - 1.; float r = dot(q, q); if (vRound > 2.5 && r > 1.) discard; if (uPass == 0) o = vec4(vInk.x * 3., vInk.y * 3., 3., 1.); else o = vec4(vInk * (vRound > 2.5 ? 1. - r * r : 1.), 0.); }`;
const QUAD = HEAD + `out vec2 uv; void main() { uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2. - 1., 0, 1); }`;
const BLUR = HEAD + `in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec2 uStep; uniform float uSoft;
void main() { vec4 s = vec4(0); float t = 0.; for (int i = -6; i <= 6; i++) { float w = exp(-float(i * i) / 14.); vec4 c = texture(uTex, uv + uStep * float(i)); s += (uSoft > 0. ? min(c, vec4(4)) : c) * w; t += w; } o = s / t; }`;
const LAST = HEAD + `in vec2 uv; out vec4 o; uniform sampler2D uTex, uHaze, uWords; uniform vec3 uPal[5]; uniform vec4 uBox; uniform float uT, uGlow, uWordsOn; uniform vec2 uAt, uSize;
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main() {
  vec4 c = texture(uTex, uv), z = texture(uHaze, uv); vec3 ground = uPal[0]; float light = step(.18, dot(ground, vec3(.3, .6, .1)));
  vec2 q = (uv * 2. - 1. - uAt) * vec2(uSize.x / uSize.y, 1.) / min(1., uSize.x / uSize.y * 1.2); ground = mix(ground, uPal[1], (light > .5 ? .05 : .085) * exp(-dot(q, q) * 1.7));
  float a = c.z + z.z * uGlow * (light > .5 ? .35 : 1.) * mix(1., .35, clamp(z.w * 1.5, 0., 1.)), cov = 1. - exp(-a * 1.25), k = clamp((c.x + z.x * uGlow * .5) / max(a, 1e-4), 0., 1.6);
  /* solid petals carry their own shade; loose points get brighter where they pile up */
  float solid = c.w, tone_ = mix(1. - exp(-c.z * .85), k * .92, solid);
  vec3 ink = tone_ < .5 ? mix(uPal[1], uPal[2], tone_ * 2.) : mix(uPal[2], uPal[3], min(1., tone_ * 2. - 1.)); if (solid > .5) ink = mix(ground * .5 + uPal[1] * .18, ink, smoothstep(.02, .42, tone_));
  ink = mix(ink, uPal[4], clamp(c.y / max(c.z, 1e-4), 0., 1.) * .85); vec3 col = mix(ground, ink, cov); if (light < .5) col += uPal[2] * z.x * uGlow * .16;
  if (uWordsOn > 0.) { vec2 w = (uv - uBox.xy) / uBox.zw; if (all(greaterThan(w, vec2(0))) && all(lessThan(w, vec2(1)))) { float t = texture(uWords, w).a * uWordsOn; col = mix(col, light > .5 ? uPal[3] : uPal[3], t); } }
  col = pow(max(col, 0.), vec3(1. / 2.2)); o = vec4(col + (grain(gl_FragCoord.xy + fract(uT) * 97.) - .5) * .014, 1.);
}`;

class Blooms {
  constructor(canvas, { points = 300000, seed = 1, palette = 'Chalk', glow = .55, size = 1, at = .14, keep = false } = {}) {
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: keep, powerPreference: 'high-performance' });
    if (!gl) throw Error('no WebGL 2');
    this.canvas = canvas; this.ear = new Ear(); Object.assign(this, { points, seed, glow, size, at });
    /* what a person can turn */
    this.react = 1; this.scatter = 0; this.speed = 1; this.zoom = 1; this.turn = [0, 0];
    this.a = SHAPES.bell; this.b = null; this.m = 0; this.grow = [0, 0]; this.want = 1.3; this.pace = .42; this.time = 0; this.spin = 0; this.tune = .3; this.swing = 0; this.words = null; this.yaw = 0; this.pitch = .1; this.far = 3.6;
    this.palNow = PALETTES.Chalk.map(rgb); this.palette(palette, true); this.build();
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; }); canvas.addEventListener('webglcontextrestored', () => { this.build(); this.resize(canvas.width, canvas.height, true); this.lost = false; });
  }
  build() {
    const gl = this.gl; if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw Error('no float pictures'); gl.getExtension('OES_texture_float_linear');
    const make = (v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i--;) { const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n); } return { p, u }; };
    this.dots = make(DOTS, FS); this.leaf = make(LEAF, LEAFS); this.blur = make(QUAD, BLUR); this.last = make(QUAD, LAST); this.vao = gl.createVertexArray();
    const data = (w, h, i) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, i, w, h); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); return t; };
    this.tWave = data(WIDE, ROWS, gl.RG32F); this.tSpec = data(BANDS, ROWS, gl.R32F); this.tWords = gl.createTexture(); this.fresh = true; this.wordsNew = !!this.words; this.targets = null;
  }
  resize(w, h, force) {
    const gl = this.gl; w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h)); if (!force && this.w === w && this.h === h) return; this.w = this.canvas.width = w; this.h = this.canvas.height = h;
    for (const t of this.targets || []) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); if (t.many) { gl.deleteRenderbuffer(t.depth); gl.deleteRenderbuffer(t.color); gl.deleteFramebuffer(t.many); } }
    this.targets = [[w, h, true], [w >> 2, h >> 2], [w >> 2, h >> 2]].map(([w, h, deep]) => { w = Math.max(1, w); h = Math.max(1, h); const tex = gl.createTexture(), fb = gl.createFramebuffer(); let depth; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); let many, color; if (deep) { const n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)); many = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, many); const part = (f, at) => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, f, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b); return b; }; color = part(gl.RGBA16F, gl.COLOR_ATTACHMENT0); depth = part(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT); } return { tex, fb, many, color, depth, w, h }; });
  }
  palette(name, now) { this.colors = name; this.palTo = PALETTES[name].map(rgb); if (now) this.palNow = this.palTo.map(c => [...c]); }
  get shape() { return (this.b || this.a).key; }
  /* a new shape: the points fly over to it. Straight away with `now`, grown from a seed */
  show(key, { now = false, grow = 0 } = {}) {
    const s = SHAPES[key]; if (!s) throw Error('no such shape: ' + key);
    if (now) { this.a = s; this.b = null; this.m = 0; this.grow = [grow, 0]; this.look(1); return; }
    if ((this.b || this.a) === s) return; if (this.b) { if (this.m > .5) { this.a = this.b; this.grow[0] = this.grow[1]; } } this.b = s; this.m = 0; this.grow[1] = .55;
  }
  fold() { this.want = 0; } open() { this.want = 1.3; }
  hit(power = 1) { this.ear.count++; this.ear.hits.unshift({ age: 0, power, n: this.ear.count }); this.ear.hits.length = Math.min(6, this.ear.hits.length); }
  look(f) { const s = this.b || this.a; this.pitch += (s.view[1] - this.pitch) * f; this.yaw += (s.view[0] - this.yaw) * f; this.far += (s.far - this.far) * f; }
  hear(L, R, sr, dt) {
    const e = this.ear, rows = e.hear(L, R, sr, dt); this.rows = Math.min(ROWS, (this.rows || 0) + rows); const go = dt * this.speed;
    this.time += go * (.7 + .6 * e.level); this.spin += go * (.35 + .5 * e.level + .35 * e.bass);
    const step = (g, d) => g < this.want ? Math.min(this.want, g + d) : Math.max(this.want, g - d * 1.7); this.grow[0] = step(this.grow[0], go * this.pace);
    if (this.b) { this.grow[1] = step(this.grow[1], go * this.pace * 1.3); this.m += go / 1.7; if (this.m >= 1) { this.a = this.b; this.b = null; this.grow[0] = this.grow[1]; this.m = 0; } }
    /* the plate and the column follow the main pitch, slowly enough to read */
    const f = e.peaks[0]; if (f) { const t = clamp(Math.log2(f / 60) / 5, 0, .999); this.tuneTo = t; if (this.a.id !== 6) this.tune += (t - this.tune) * (1 - Math.exp(-dt * 2)); else if (Math.abs(t - this.tune) > .09 && (this.held = (this.held || 0) + dt) > .5) { this.tune = t; this.held = 0; } }
    /* the bell turns to show its end, then its side */
    const s = this.b || this.a; this.swingT = (this.swingT || 0) + go; this.swing += ((s.swing ? (Math.floor(this.swingT / 4.2) % 2 ? 1.42 : .28) : 0) - this.swing) * (1 - Math.exp(-dt * 1.6)); this.look(1 - Math.exp(-dt * 1.8));
    const k = 1 - Math.exp(-dt * 5); this.palNow.forEach((c, i) => c.forEach((v, j) => c[j] = v + (this.palTo[i][j] - v) * k));
  }
  /* ink needs more of itself to show on a light ground */
  gain() { const [r, g, b] = this.palTo[0]; return r * .3 + g * .6 + b * .1 > .18 ? 1.05 : .72; }
  /* a strip of words, drawn by the page on its own small canvas: x, y, width, height as shares of the picture, from the bottom left */
  caption(canvas, box) { this.words = canvas; this.box = box; this.wordsNew = true; }
  draw() {
    const { gl, ear } = this; if (this.lost || !this.targets) return; const [main, h1, h2] = this.targets, { p, u } = this.dots;
    gl.bindVertexArray(this.vao); gl.activeTexture(gl.TEXTURE0); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    const rows = this.fresh ? ROWS : Math.min(ROWS, ear.head - (this.sent || 0)); for (let k = 0; k < rows; k++) { const r = this.fresh ? k : (ear.head - k) & (ROWS - 1); gl.bindTexture(gl.TEXTURE_2D, this.tWave); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r, WIDE, 1, gl.RG, gl.FLOAT, ear.wave, r * WIDE * 2); gl.bindTexture(gl.TEXTURE_2D, this.tSpec); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r, BANDS, 1, gl.RED, gl.FLOAT, ear.spec, r * BANDS); } this.fresh = false; this.sent = ear.head;
    gl.bindFramebuffer(gl.FRAMEBUFFER, main.many); gl.viewport(0, 0, main.w, main.h); gl.depthMask(true); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tSpec); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tWave);
    const a = this.a, b = this.b || this.a, short = Math.min(this.w, this.h * .8);
    const tell = u => { const f = (n, v) => gl.uniform1f(u[n], v); gl.uniform1i(u.uWave, 0); gl.uniform1i(u.uSpec, 1); gl.uniform1i(u.uHead, ear.head); gl.uniform1i(u.uN, this.points); gl.uniform1iv(u.uKind, [a.id, b.id]); gl.uniform1fv(u.uGrow, this.grow); gl.uniform1fv(u.uF, [...(a.flower || Array(14).fill(1)), ...(b.flower || Array(14).fill(1))]);
    f('uFrac', ear.time * RATE - ear.head); f('uT', this.time); f('uM', this.b ? this.m : 0); f('uSeed', this.seed); f('uReact', this.react); f('uScatter', this.scatter); f('uBass', ear.bass); f('uMid', ear.mid); f('uHigh', ear.high); f('uSpin', this.spin); f('uTune', this.tune);
    /* fewer points are drawn larger, so a phone and a computer show the same weight */
    const dense = Math.sqrt(300000 / this.points); f('uPx', this.size * short / 1080 * 1.95 * dense * Math.sqrt(this.zoom)); f('uGain', this.gain());
    const hits = [], ages = []; for (let i = 0; i < 4; i++) { const h = ear.hits[i]; if (!h) { hits.push(0, 0, 0, 0); ages.push(9); continue; } const x = h.n * 2.39996, y = Math.sin(h.n * 1.7) * .7, c = Math.sqrt(1 - y * y); hits.push(Math.cos(x) * c, y, Math.sin(x) * c, h.power); ages.push(h.age); } gl.uniform4fv(u.uHit, hits); gl.uniform1fv(u.uHitAge, ages);
    const s = this.b || this.a, turning = s.id >= 100 || s.id === 7 ? this.spin * .22 : Math.sin(this.spin * .16) * .35, yw = this.yaw + this.swing + this.turn[0] + turning, pt = clamp(this.pitch + this.turn[1] + Math.sin(this.time * .21) * .06, -1.5, 1.5), cy = Math.cos(yw), sy = Math.sin(yw), cp = Math.cos(pt), sp = Math.sin(pt);
    gl.uniformMatrix4fv(u.uView, false, [cy, sp * sy, -cp * sy, 0, 0, cp, sp, 0, sy, -sp * cy, cp * cy, 0, 0, 0, -this.far, 1]);
    const lens = 2.6 * this.zoom * (1 + .025 * ear.bass * this.react) * short; gl.uniform2f(u.uLens, lens / this.w, lens / this.h); gl.uniform2f(u.uAt, 0, this.at); };
    const solids = a.id >= 100 || b.id >= 100, loose = a.id < 100 || b.id < 100 || this.b, dust = Math.round(this.points * .012); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    if (solids) { const l = this.leaf; gl.useProgram(l.p); tell(l.u); [a, this.b].forEach((s, i) => { if (!s?.flower) return; const [H, , F, , P, , wide] = s.flower, segs = P < .5 ? 1 : wide < .003 ? 3 : P < 1.5 ? 12 : 7; gl.uniform1i(l.u.uSlot, i); gl.uniform1i(l.u.uSegs, segs); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (segs + 1) * 2, H * F * Math.max(1, P)); }); }
    gl.useProgram(p); tell(u); if (solids) { gl.uniform1i(u.uPass, 0); gl.drawArrays(gl.POINTS, 0, this.points); }
    gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1i(u.uPass, 1); if (loose) gl.drawArrays(gl.POINTS, 0, this.points + dust); else gl.drawArrays(gl.POINTS, this.points, dust);
    if (a.id < 2 && (!this.b || this.m < .34)) { const skip = 3; gl.uniform1i(u.uPass, 2); gl.uniform1i(u.uSkip, skip); gl.uniform1f(u.uThin, clamp(short / 1080, .4, 1)); gl.drawArraysInstanced(gl.LINE_STRIP, 0, WIDE, Math.floor((a.id ? 254 : 199) / skip)); }
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, main.many); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, main.fb); gl.blitFramebuffer(0, 0, main.w, main.h, 0, 0, main.w, main.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.useProgram(this.blur.p); gl.uniform1i(this.blur.u.uTex, 0); const soft = (from, to, x, y, z) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb); gl.viewport(0, 0, to.w, to.h); gl.bindTexture(gl.TEXTURE_2D, from.tex); gl.uniform2f(this.blur.u.uStep, x, y); gl.uniform1f(this.blur.u.uSoft, z); gl.drawArrays(gl.TRIANGLES, 0, 3); }; soft(main, h1, 1.1 / h1.w, 0, 1); soft(h1, h2, 0, 1.1 / h1.h, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h); const l = this.last; gl.useProgram(l.p); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.tWords); if (this.words && this.wordsNew) { gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.words); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); this.wordsNew = false; }
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, h2.tex); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, main.tex); gl.uniform1i(l.u.uTex, 0); gl.uniform1i(l.u.uHaze, 1); gl.uniform1i(l.u.uWords, 2); gl.uniform3fv(l.u.uPal, this.palNow.flat()); gl.uniform1f(l.u.uT, this.time); gl.uniform1f(l.u.uGlow, this.glow); gl.uniform2f(l.u.uAt, 0, this.at); gl.uniform2f(l.u.uSize, this.w, this.h); gl.uniform1f(l.u.uWordsOn, this.words ? 1 : 0); gl.uniform4fv(l.u.uBox, this.box || [0, 0, 1, 1]); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  /* what is true of the picture right now, for a page to put into words */
  facts() {
    const s = this.b || this.a, g = this.b ? this.grow[1] : this.grow[0], e = this.ear, all = s.flower ? s.flower[0] * s.flower[2] : 0;
    return { name: s.name, about: s.about, flower: !!s.flower, stage: this.b ? 'turning into' : this.want <= 0 ? 'folding' : g < 1.1 ? 'opening' : 'in bloom', florets: all, open: Math.round(all * ease((g - .45) / .55)), points: this.points, hertz: [...e.peaks], hits: e.count, level: e.level };
  }
}
Blooms.SHAPES = SHAPES; Blooms.PALETTES = PALETTES; Blooms.SAMPLES = 4096;
return Blooms;
})();
