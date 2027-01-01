/* A board of wooden pieces that never sits still: one tips over an edge, slides along,
   turns where it stands, or is lifted onto another, always in quarter turns and whole
   steps, so that the board is a proper arrangement again each time one comes to rest.
   Nothing here draws: blocks/engine.js asks where each piece is.

     const b = new Board({ N: 4, H: 3, fill: .8, dice });
     b.go(2);  b.step(dt);  for (const p of b.pieces) { const { R, c } = b.pose(p); … }

   y is up. A piece is `dims` [across, up, along] in its own space, turned by R (three rows
   of three) about its middle, c. Every rest has its corners on whole numbers. */
{
const turned = (ax, a) => { const s = Math.sin(a), c = Math.cos(a); return ax === 0 ? [1, 0, 0, 0, c, -s, 0, s, c] : ax === 1 ? [c, 0, s, 0, 1, 0, -s, 0, c] : [c, -s, 0, s, c, 0, 0, 0, 1]; };
const mul = (A, B) => A.map((_, i) => { const r = Math.floor(i / 3) * 3, c = i % 3; return A[r] * B[c] + A[r + 1] * B[c + 3] + A[r + 2] * B[c + 6]; }), app = (M, v) => [0, 3, 6].map(r => M[r] * v[0] + M[r + 1] * v[1] + M[r + 2] * v[2]), square = M => M.map(v => Math.round(v) + 0);
const clamp = x => Math.min(1, Math.max(0, x)), smooth = x => x * x * (3 - 2 * x), hit = (a, b) => a.every((v, i) => (i < 3 ? v < b[i + 3] - .01 : v > b[i - 3] + .01)), join = (a, b) => a.map((v, i) => (i < 3 ? Math.min(v, b[i]) : Math.max(v, b[i])));
/* the outline of each, [across, up], how long it may be, and which of its sides another can stand on: its ends always */
const KINDS = [
  ['box', 1, 1, 3, 'xXyY'], ['box', 2, 1, 3, 'xXyY'], ['box', 2, 2, 1, 'xXyY'], ['tomb', 2, 2, 2, 'y'], ['tomb', 1, 2, 2, 'y'], ['halfcyl', 2, 1, 3, 'y'], ['quarter', 2, 2, 2, 'xy'], ['quarter', 1, 1, 2, 'xy'],
  ['cylinder', 1, 1, 3, ''], ['cylinder', 2, 2, 2, ''], ['arch', 3, 2, 2, 'Y'], ['wedge', 2, 1, 2, 'xy'], ['wedge', 2, 2, 1, 'xy'], ['cove', 2, 2, 2, 'xy'], ['cove', 1, 1, 2, 'xy'],
];
self.Board = class Board {
  constructor({ N, H, fill = .8, dice, inside = null }) {
    this.N = N; this.H = H; this.dice = dice; this.inside = inside; this.pieces = []; this.time = 0; let full = 0; const want = fill * N * N * (inside ? .5 : 1);
    for (let n = 0; n < 900 && full < want && this.pieces.length < 90; n++) { const p = this.make(), s = p && this.drop(p, true); if (!s) continue; p.c = s.map((v, i) => v + p.e[i] / 2); p.box = this.around(p); p.last = -dice(); p.i = this.pieces.length; p.born = p.i * .09; p.ink = p.i % 3; this.pieces.push(p); full += p.dims[0] * p.dims[1] * p.dims[2]; }
  }
  make() { const r = this.dice, top = Math.min(3, this.N - 1), [t, w, h, long, flat] = KINDS[Math.floor(r() * KINDS.length)], d = 1 + Math.floor(r() * long); if (Math.max(w, h, d) > top || w * h * d > this.N * this.N * .5) return null; let R = [1, 0, 0, 0, 1, 0, 0, 0, 1]; for (let k = 0; k < 3; k++) R = square(mul(turned(Math.floor(r() * 3), Math.floor(r() * 4) * Math.PI / 2), R)); const p = { t, dims: [w, h, d], flat, R, key: [t, w, h, d].join() }; p.e = this.ext(p); return p; }
  /** How far a piece reaches each way, as it stands. */
  ext({ R, dims }, M = R) { return app(M.map(Math.abs), dims).map(Math.round); }
  around({ c, e }) { return [...c.map((v, i) => Math.round(v - e[i] / 2)), ...c.map((v, i) => Math.round(v + e[i] / 2))]; }
  /** Whether others can stand on it: its top is flat. */
  level(p) { const u = [p.R[3], p.R[4], p.R[5]].map(Math.round), k = u.findIndex(Boolean); return k === 2 || p.flat.includes('xy'[k][u[k] > 0 ? 'toUpperCase' : 'toLowerCase']()); }
  /** Whether a thing would be held up there: by the board, or by enough of the pieces under it. */
  held(b, me) { if (b[1] <= 0) return true; let a = 0; for (const q of this.pieces) if (q !== me && !q.go && Math.abs(q.box[4] - b[1]) < .01 && this.level(q)) a += Math.max(0, Math.min(b[3], q.box[3]) - Math.max(b[0], q.box[0])) * Math.max(0, Math.min(b[5], q.box[5]) - Math.max(b[2], q.box[2])); return a >= (b[3] - b[0]) * (b[5] - b[2]) * .6; }
  within(b) { return b[0] >= 0 && b[2] >= 0 && b[1] >= 0 && b[3] <= this.N && b[5] <= this.N && b[4] <= this.H && (!this.inside || this.inside((b[0] + b[3]) / 2 - this.N / 2, (b[2] + b[5]) / 2 - this.N / 2)); }
  free(b, me) { return !this.pieces.some(q => q !== me && hit(b, q.go ? q.go.swept : q.box)); }
  /** The height something comes down to there, or nothing if it can't rest. */
  drop(p, first) { const r = this.dice, e = p.e, x = Math.floor(r() * (this.N - e[0] + 1)), z = Math.floor(r() * (this.N - e[2] + 1)); let y = 0; for (const q of this.pieces) if (q !== p && hit([x, -9, z, x + e[0], 99, z + e[2]], q.box)) { if (q.go) return null; y = Math.max(y, q.box[4]); } if (first && y > 0 && r() < .45) return null; const b = [x, y, z, x + e[0], y + e[1], z + e[2]]; return this.within(b) && this.held(b, p) ? [x, y, z] : null; }
  /** Everything one piece could do next. */
  ways(p) {
    const b = p.box, out = [], over = this.pieces.some(q => { const o = q.go ? q.go.end : q.box; return q !== p && Math.abs(o[1] - b[4]) < .01 && hit([b[0], 0, b[2], b[3], 1, b[5]], [o[0], 0, o[2], o[3], 1, o[5]]); }); if (over) return out;
    const end = (c, R) => { const e = this.ext(p, R); return this.around({ c, e }); }, add = (kind, secs, w, c, R, swept, more) => { const to = end(c, R); if (!this.within(to) || !this.held(to, p)) return; swept ||= join(b, to); if (!this.free(swept, p)) return; if (p.was && p.was.every((v, i) => Math.abs(v - c[i]) < .01)) w *= .12; out.push({ kind, secs, w, c, R, swept, end: to, ...more }); };
    for (const [ax, s] of [[0, 1], [0, -1], [2, 1], [2, -1]]) {
      /* over the edge it would fall across */
      const at = [0, b[1], 0]; at[ax] = s > 0 ? b[ax + 3] : b[ax]; const spin = ax === 0 ? 2 : 0, a = (ax === 0 ? -s : s) * Math.PI / 2, M = square(turned(spin, a)), o = p.c.map((v, i) => (i === spin ? 0 : v - at[i])), c = app(M, o).map((v, i) => (i === spin ? p.c[i] : v + at[i])); add('tip', .62, 5, c, square(mul(M, p.R)), null, { at, spin, a });
      const d = [0, 0, 0]; d[ax] = s; add('slide', .5, 2, p.c.map((v, i) => v + d[i]), p.R);
    }
    if ((p.e[0] - p.e[2]) % 2 === 0) { const M = square(turned(1, Math.PI / 2)), c = [...p.c], m = Math.max(p.e[0], p.e[2]) / 2 + .2; add('turn', .6, 1.6, c, square(mul(M, p.R)), [c[0] - m, b[1], c[2] - m, c[0] + m, b[4], c[2] + m], { at: c, spin: 1, a: Math.PI / 2 }); }
    for (let k = 0; k < 3; k++) { const s = this.drop(p); if (!s) continue; const c = s.map((v, i) => v + p.e[i] / 2), to = end(c, p.R), way = join(b, to), tall = [way[0], -9, way[2], way[3], 99, way[5]]; if (Math.hypot(c[0] - p.c[0], c[2] - p.c[2]) < 1 || this.pieces.some(q => q !== p && q.go && hit(tall, q.go.swept))) continue; let y = Math.max(b[1], to[1]); for (const q of this.pieces) if (q !== p && hit(tall, q.box)) y = Math.max(y, q.box[4]); if (p.was && p.was.every((v, i) => Math.abs(v - c[i]) < .01)) continue; out.push({ kind: 'lift', secs: 1.05, w: 1.5, c, R: p.R, swept: tall, end: to, high: y + .12 - b[1] }); }
    return out;
  }
  /** Sets up to n pieces going, those that have waited longest first. Returns how many went. */
  go(n = 1) { const r = this.dice, L = this.pieces.filter(p => !p.go && this.time > p.born + .7).map(p => [p, p.last + r() * 1.6]).sort((a, b) => a[1] - b[1]); let did = 0; for (const [p] of L) { if (did >= n) break; const W = this.ways(p); if (!W.length) continue; let x = r() * W.reduce((s, w) => s + w.w, 0), w = W[0]; for (w of W) if ((x -= w.w) <= 0) break; p.go = { ...w, t: 0, from: p.c }; p.last = this.time; did++; } return did; }
  step(dt) { this.time += dt; for (const p of this.pieces) { const g = p.go; if (!g) continue; g.t += dt / g.secs; if (g.t >= 1) { p.was = p.c; p.c = g.c; p.R = g.R; p.e = this.ext(p); p.box = this.around(p); p.go = null; } } }
  /** Where a piece is now: in mid-air while it arrives, and part of the way through what it is doing. */
  pose(p) {
    const k = clamp((this.time - p.born) * 1.9), y = (1 - k) ** 3 * this.N * 1.3, g = p.go, rise = c => (y ? [c[0], c[1] + y, c[2]] : c); if (!g) return { R: p.R, c: rise(p.c), k }; const t = clamp(g.t);
    if (g.kind === 'slide') { const e = smooth(t); return { R: p.R, c: p.c.map((v, i) => v + (g.c[i] - v) * e), k }; }
    if (g.kind === 'lift') { const up = smooth(clamp(t / .36)), on = smooth(clamp((t - .26) / .48)), down = smooth(clamp((t - .64) / .36)) ** 1.2, top = p.c[1] + g.high; return { R: p.R, c: [p.c[0] + (g.c[0] - p.c[0]) * on, t < .64 ? p.c[1] + g.high * up : top + (g.c[1] - top) * down, p.c[2] + (g.c[2] - p.c[2]) * on], k }; }
    /* something heavy goes slowly to begin with, and lands */
    const e = g.kind === 'tip' ? smooth(t) * .62 + t ** 3.2 * .38 : smooth(t), M = turned(g.spin, g.a * e), o = app(M, p.c.map((v, i) => v - g.at[i])); return { R: mul(M, p.R), c: o.map((v, i) => v + g.at[i]), k };
  }
};
}
