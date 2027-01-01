/* Isometric shapes built out of blocks, ramps, arches, cylinders and domes. This is the
   isometric engine from Tim's quilt pattern generator (src/iso: model.js, shapes.js),
   with the same kinds of shape and the same rules, made to give a mesh that can turn,
   come apart and be drawn on a graphics chip.

     const m = Forms.make({ type: 'steps', size: 4, ramps: .15, dice });   // { blocks, shapes }
     const { tris, lines, box } = Forms.mesh(m);

   Here y is up. In the shapes themselves z is, as in the generator. */
self.Forms = (() => {
const TYPES = { all: 'All kinds', notched: 'Notched', steps: 'Steps', profile: 'Letter forms', stack: 'Stacks', terraces: 'Terraces', arch: 'Block arches', curved: 'Round arches', round: 'Cylinders and holes', caps: 'Domes and cones', parts: 'Single shapes' };
const PARTS = { box: [2, 2, 1], cylinder: [2, 2, 2, 'zxy'], tube: [2, 2, 1, 'zxy'], holebox: [3, 3, 1, 'zxy'], arch: [3, 1, 3, 'xy'], halfcyl: [2, 2, 1, 'xyz'], quarter: [2, 2, 2, 'xyz'], cone: [2, 2, 2, 'zxy'], dome: [2, 2, 1, 'z'], sphere: [2, 2, 2], pyramid: [2, 2, 2, 'z'] };
const key = (x, y, z) => x + ',' + y + ',' + z, SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], SEG = 32, TAU = Math.PI * 2;
const part = (t, x, y, z, more) => { const [w, d, h, ax] = PARTS[t]; return { t, x, y, z, w, d, h, axis: ax?.[0] || 'z', turn: 0, ...more }; };
const rng = r => ({ next: r, int: (a, b) => a + Math.floor(r() * (Math.max(a, b) - a + 1)), pick: l => l[Math.floor(r() * l.length)], chance: p => r() < p });

/* ---------- the kinds ---------- */
class Vox {
  constructor() { this.m = new Map(); }
  box(x0, y0, z0, w, d, h, c) { for (let x = x0; x < x0 + w; x++) for (let y = y0; y < y0 + d; y++) for (let z = z0; z < z0 + h; z++) this.m.set(key(x, y, z), { x, y, z, k: 0, c }); }
  cut(x0, y0, z0, w, d, h) { for (let x = x0; x < x0 + w; x++) for (let y = y0; y < y0 + d; y++) for (let z = z0; z < z0 + h; z++) this.m.delete(key(x, y, z)); }
  list() { return [...this.m.values()]; }
}
const FROM_BLOCKS = {
  notched(R, N, ink) { const v = new Vox(), W = R.int(2, N), D = R.int(2, N), H = R.int(2, Math.max(2, N - 1)); v.box(0, 0, 0, W, D, H, ink()); for (let i = R.int(1, 3); i--;) { const w = R.int(1, Math.max(1, W - 1)), d = R.int(1, Math.max(1, D - 1)), h = R.int(1, Math.max(1, H - 1)); v.cut(R.pick([0, W - w]), R.chance(.5) ? R.pick([0, D - d]) : R.int(0, D - d), H - h, w, d, h); } return v.list(); },
  steps(R, N, ink) { const v = new Vox(), s = R.int(2, Math.max(2, N)), D = R.int(1, N), run = R.int(1, 2); for (let i = 0; i < s; i++) v.box(i * run, 0, 0, run, D, s - i, ink()); if (R.chance(.3)) v.box(-1, 0, 0, 1, D, s + 1, ink()); return v.list(); },
  profile(R, N, ink) { const v = new Vox(), W = R.int(3, Math.max(3, N + 1)), H = R.int(3, Math.max(3, N + 1)), D = R.int(1, Math.max(1, N - 1)), c = ink(), s = R.pick(['L', 'T', 'U', 'H', 'Z', 'F', 'C']), bar = (x, z, w, h) => v.box(x, 0, z, w, D, h, c), mid = Math.floor((W - 1) / 2), half = Math.floor(H / 2);
    if (s === 'L') { bar(0, 0, 1, H); bar(0, 0, W, 1); } if (s === 'T') { bar(0, H - 1, W, 1); bar(mid, 0, 1, H); } if (s === 'U') { bar(0, 0, 1, H); bar(W - 1, 0, 1, H); bar(0, 0, W, 1); } if (s === 'H') { bar(0, 0, 1, H); bar(W - 1, 0, 1, H); bar(0, half, W, 1); }
    if (s === 'Z') { bar(0, H - 1, W, 1); bar(0, 0, W, 1); bar(mid, 0, 1, H); } if (s === 'F') { bar(0, 0, 1, H); bar(0, H - 1, W, 1); bar(0, half, Math.max(2, W - 1), 1); } if (s === 'C') { bar(0, 0, 1, H); bar(0, 0, W, 1); bar(0, H - 1, W, 1); } return v.list(); },
  stack(R, N, ink) { const v = new Vox(), W = R.int(2, N + 1), D = R.int(2, N + 1), base = R.int(1, 2); v.box(0, 0, 0, W, D, base, ink()); let top = base; for (let i = 0, n = R.int(1, 2); i < n; i++) { const w = R.int(1, Math.max(1, W - 1)), d = R.int(1, Math.max(1, D - 1)), h = R.int(1, Math.max(1, N - 1)); v.box(R.int(0, W - w), R.int(0, D - d), i ? top : base, w, d, h, ink()); if (!i) top = base + h; } return v.list(); },
  terraces(R, N, ink) { const v = new Vox(), W = R.int(3, N + 1), D = R.int(2, N + 1), a = R.int(1, W - 1), b = R.int(1, Math.max(1, D - 1)); v.box(0, 0, 0, a, b, R.int(1, N), ink()); v.box(a, 0, 0, W - a, b, R.int(1, N), ink()); if (D > b) { v.box(0, b, 0, a, D - b, R.int(1, N), ink()); v.box(a, b, 0, W - a, D - b, R.int(1, N), ink()); } return v.list(); },
  arch(R, N, ink) { const v = new Vox(), W = R.int(3, N + 1), D = R.int(1, N), H = R.int(2, N), c = ink(); v.box(0, 0, 0, 1, D, H, c); v.box(W - 1, 0, 0, 1, D, H, c); v.box(0, 0, H, W, D, 1, c); if (R.chance(.4)) v.box(Math.floor(W / 2), 0, H + 1, 1, D, R.int(1, 2), ink()); return v.list(); },
};
const FROM_SHAPES = {
  curved(R, N, ink) { const v = new Vox(), shapes = [], axis = R.pick(['x', 'y']), len = (s, d) => (axis === 'x' ? { w: d, d: s } : { w: s, d }), style = R.next(), H = R.int(2, Math.max(2, N)), span = R.int(3, Math.max(3, N + 1)), depth = R.int(1, 2);
    if (style < .45) shapes.push(part('arch', 0, 0, 0, { axis, ...len(span, depth), h: H, c: ink() })); else if (style < .75) { const b = axis === 'x' ? [depth + 2, span + 2] : [span + 2, depth + 2]; v.box(0, 0, 0, b[0], b[1], 1, ink()); shapes.push(part('arch', 1, 1, 1, { axis, ...len(span, depth), h: H, c: ink() })); } else for (let i = 0, n = R.int(2, 3), c = ink(); i < n; i++) shapes.push(part('arch', axis === 'x' ? 0 : i * span, axis === 'x' ? i * span : 0, 0, { axis, ...len(span, depth), h: H, c })); return { blocks: v.list(), shapes }; },
  round(R, N, ink) { const v = new Vox(), shapes = [], kind = R.pick(['washer', 'plate', 'stack', 'lying', 'quarter']), big = () => R.int(3, Math.max(3, N + 1));
    if (kind === 'washer') { const S = big(), r = R.int(2, S - 1); v.box(0, 0, 0, S, S, 1, ink()); shapes.push(part('tube', (S - r) / 2, (S - r) / 2, 1, { w: r, d: r, h: R.int(1, 2), c: ink() })); }
    else if (kind === 'plate') { const S = big(), axis = R.pick(['z', 'x', 'y']), th = R.int(1, 2); shapes.push(part('holebox', 0, 0, 0, { axis, ...(axis === 'z' ? { w: S, d: S, h: th } : axis === 'x' ? { w: th, d: S, h: S } : { w: S, d: th, h: S }), c: ink() })); }
    else if (kind === 'stack') { const all = big(); let r = all, z = 0; for (let i = 0, n = R.int(2, 3); i < n && r >= 1; i++) { const h = R.int(1, 2), o = (all - r) / 2; shapes.push(part('cylinder', o, o, z, { w: r, d: r, h, c: ink() })); z += h; r -= R.int(1, 2); } if (R.chance(.4)) { const l = shapes[shapes.length - 1]; shapes.push(part('cone', l.x, l.y, z, { w: l.w, d: l.d, h: R.int(1, 2), c: ink() })); } }
    else if (kind === 'lying') { const L = big(); v.box(0, 0, 0, L, 2, 1, ink()); shapes.push(part('cylinder', 0, 0, 1, { axis: 'x', w: L, d: 2, h: 2, c: ink() })); }
    else { const W = R.int(2, Math.max(2, N)), D = R.int(1, Math.max(1, N - 1)); v.box(0, 0, 0, W, D, 2, ink()); shapes.push(part('quarter', W, 0, 0, { axis: 'y', w: 2, d: D, h: 2, c: ink() })); } return { blocks: v.list(), shapes }; },
  caps(R, N, ink) { const v = new Vox(), shapes = [], S = R.int(2, Math.max(2, N)), H = R.int(1, Math.max(1, N - 1)), c = ink(); if (R.chance(.5)) v.box(0, 0, 0, S, S, H, c); else shapes.push(part('cylinder', 0, 0, 0, { w: S, d: S, h: H, c })); const top = R.pick(['dome', 'cone', 'pyramid', 'sphere']); shapes.push(part(top, 0, 0, H, { w: S, d: S, h: top === 'sphere' ? S : R.int(1, S), c: ink() })); return { blocks: v.list(), shapes }; },
  parts(R, N, ink) { const t = R.pick(Object.keys(PARTS)), p = part(t, 0, 0, 0), axis = R.pick([...(PARTS[t][3] || 'z')]), k = Math.max(1, Math.round(N / 2.4)), [A, B, T] = [p.w * k, t === 'arch' || t === 'halfcyl' ? p.h * k : p.d * k, (t === 'arch' ? p.d : t === 'halfcyl' ? 2 : p.h) * (t === 'arch' ? Math.max(1, k - 1) : k)]; return { blocks: [], shapes: [{ ...p, axis, turn: R.int(0, 3), ...(axis === 'x' ? { w: T, d: A, h: B } : axis === 'y' ? { w: A, d: T, h: B } : { w: A, d: B, h: T }), c: ink() }] }; },
};
/* only the largest piece that holds together, with nothing left floating */
function whole(blocks) {
  const m = new Map(blocks.map(b => [key(b.x, b.y, b.z), b])), seen = new Set(); let best = [];
  for (const b of blocks) { if (seen.has(b)) continue; const some = [], todo = [b]; seen.add(b); while (todo.length) { const c = todo.pop(); some.push(c); for (const [x, y, z] of SIDES) { const n = m.get(key(c.x + x, c.y + y, c.z + z)); if (n && !seen.has(n)) { seen.add(n); todo.push(n); } } } if (some.length > best.length) best = some; } return best;
}
/* some of the open top edges become slopes, falling away from the rest */
function slopes(R, blocks, chance) {
  const m = new Map(blocks.map(b => [key(b.x, b.y, b.z), b])), D = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  for (const b of blocks) { if (m.has(key(b.x, b.y, b.z + 1)) || !R.chance(chance)) continue; const o = D.map(([x, y], d) => ({ d, ok: m.has(key(b.x + x, b.y + y, b.z)) && !m.has(key(b.x - x, b.y - y, b.z)) })).filter(q => q.ok); if (o.length) { b.k = 1; b.d = R.pick(o).d; } }
}
const spin = (blocks, n) => { for (; n--;) for (const b of blocks) { [b.x, b.y] = [-b.y - 1, b.x]; if (b.k) b.d = (b.d + 1) % 4; } };
function make({ type = 'all', size = 4, ramps = .15, dice }) {
  const R = rng(dice), kinds = Object.keys(TYPES).slice(1), from = Math.floor(dice() * 3);
  for (let n = 0; n < 40; n++) { const t = type === 'all' ? R.pick(kinds) : type; let c = from; const ink = () => c++ % 3; if (FROM_SHAPES[t]) return FROM_SHAPES[t](R, size, ink); const b = whole(FROM_BLOCKS[t](R, size, ink)); if (b.length < 3) continue; if (ramps > 0) slopes(R, b, ramps); if (R.chance(.5)) spin(b, R.int(1, 3)); return { blocks: b, shapes: [] }; }
  return { blocks: [{ x: 0, y: 0, z: 0, k: 0, c: 0 }], shapes: [] };
}

/* ---------- a shape as flat faces: { v: points round it, holes, n } ---------- */
const unit = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l); };
const ring = (cx, cy, rx, ry, a = 0, b = TAU, n = SEG, shut = true) => Array.from({ length: shut ? n : n + 1 }, (_, i) => { const t = a + (b - a) * i / n; return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]; });
const area = p => p.reduce((s, [x, y], i) => { const [X, Y] = p[(i + 1) % p.length]; return s + x * Y - X * y; }, 0), ccw = p => (area(p) < 0 ? [...p].reverse() : p), cw = p => (area(p) > 0 ? [...p].reverse() : p);
function push(F, outer, holes = []) {
  const faces = [], o = ccw(outer), hs = holes.map(cw), add = (v, n, h) => faces.push({ v: v.map(F.map), n: unit(F.turn(n)), holes: h?.map(r => r.map(F.map)) }), cap = t => [o.map(([u, v]) => [u, v, t]), hs.map(h => h.map(([u, v]) => [u, v, t]))]; add(cap(F.T)[0], [0, 0, 1], cap(F.T)[1]); add(cap(0)[0], [0, 0, -1], cap(0)[1]);
  for (const r of [o, ...hs]) for (let i = 0; i < r.length; i++) { const [a, b] = r[i], [c, d] = r[(i + 1) % r.length]; add([[a, b, 0], [c, d, 0], [c, d, F.T], [a, b, F.T]], [d - b, a - c, 0]); } return faces;
}
function lathe(F, prof) {
  const faces = [], at = k => Array.from({ length: SEG }, (_, i) => { const a = i / SEG * TAU; return [F.A / 2 + F.A / 2 * prof[k][0] * Math.cos(a), F.B / 2 + F.B / 2 * prof[k][0] * Math.sin(a), prof[k][1]]; }), add = (v, n) => faces.push({ v: v.map(F.map), n: unit(F.turn(n)) }); if (prof[0][0] > .01) add(at(0), [0, 0, -1]);
  for (let k = 0; k < prof.length - 1; k++) { const p = at(k), q = at(k + 1); for (let i = 0; i < SEG; i++) { const j = (i + 1) % SEG, a = (i + .5) / SEG * TAU, dr = prof[k + 1][0] - prof[k][0], dt = prof[k + 1][1] - prof[k][1], x = F.A / 2, y = F.B / 2, n = [y * Math.cos(a) * dt, x * Math.sin(a) * dt, -x * y * dr]; add(prof[k + 1][0] < 1e-4 ? [p[i], p[j], q[i]] : prof[k][0] < 1e-4 ? [p[i], q[j], q[i]] : [p[i], p[j], q[j], q[i]], n); } } return faces;
}
const archway = (A, B) => { const leg = Math.max(.25, Math.min(A * .22, .75)), gap = A - 2 * leg, top = Math.max(.25, Math.min(B * .25, .75)); let r = gap / 2, s = B - top - r; if (s < 0) { r = Math.max(.2, B - top); s = 0; } const c = A / 2, inn = c - r, arc = ring(c, s, r, r, Math.PI, 0, SEG / 2, false), step = inn > leg + 1e-6; return [[0, 0], [leg, 0], ...(step ? [[leg, s]] : []), ...(s > 0 || step ? [[inn, s]] : []), ...arc.slice(1, -1), ...(s > 0 || step ? [[A - inn, s]] : []), ...(step ? [[A - leg, s]] : []), [A - leg, 0], [A, 0], [A, B], [0, B]]; };
function faces(s) {
  const { x, y, z, w, d, h } = s, ax = s.axis || 'z', F = ax === 'x' ? { A: d, B: h, T: w, map: ([u, v, t]) => [x + t, y + u, z + v], turn: ([u, v, t]) => [t, u, v] } : ax === 'y' ? { A: w, B: h, T: d, map: ([u, v, t]) => [x + u, y + t, z + v], turn: ([u, v, t]) => [u, t, v] } : { A: w, B: d, T: h, map: ([u, v, t]) => [x + u, y + v, z + t], turn: n => n }, { A, B, T } = F, oval = k => ring(A / 2, B / 2, A / 2 * k, B / 2 * k), flip = (p, t) => p.map(([u, v]) => [t & 1 ? A - u : u, t & 2 ? B - v : v]);
  switch (s.t) {
    case 'cylinder': return push(F, oval(1)); case 'tube': return push(F, oval(1), [oval(.55)]); case 'holebox': { const r = Math.min(A, B) * .28; return push(F, [[0, 0], [A, 0], [A, B], [0, B]], [ring(A / 2, B / 2, r, r)]); }
    case 'arch': return push(F, archway(A, B)); case 'halfcyl': return push(F, flip(ring(A / 2, 0, A / 2, B, 0, Math.PI, SEG / 2, false), s.turn & 2)); case 'quarter': return push(F, flip([[0, 0], ...ring(0, 0, A, B, 0, Math.PI / 2, SEG / 4, false)], s.turn));
    case 'cone': return lathe(F, [[1, 0], [0, T]]); case 'dome': return lathe(F, Array.from({ length: 9 }, (_, i) => [i === 8 ? 0 : Math.cos(i / 16 * Math.PI), T * Math.sin(i / 16 * Math.PI)])); case 'sphere': return lathe(F, Array.from({ length: 17 }, (_, i) => [i % 16 ? Math.sin(i / 16 * Math.PI) : 0, T / 2 * (1 - Math.cos(i / 16 * Math.PI))]));
    /* three more for the pieces of blocks/rolling.js: a slope, a block with a round top, and one with a quarter round taken out */
    case 'wedge': return push(F, [[0, 0], [A, 0], [0, B]]); case 'tomb': return push(F, [[0, 0], [A, 0], ...ring(A / 2, B - A / 2, A / 2, A / 2, 0, Math.PI, SEG / 2, false)]); case 'cove': return push(F, [[0, 0], [A, 0], ...ring(A, B, A * .82, B * .82, -Math.PI / 2, -Math.PI, SEG / 4, false), [0, B]]);
    case 'pyramid': { const c = [[0, 0, 0], [A, 0, 0], [A, B, 0], [0, B, 0]], n = [[0, -T, B / 2], [T, 0, A / 2], [0, T, B / 2], [-T, 0, A / 2]]; return [{ v: c.map(F.map), n: [0, 0, -1] }, ...c.map((p, i) => ({ v: [p, c[(i + 1) % 4], [A / 2, B / 2, T]].map(F.map), n: unit(n[i]) }))]; }
    default: return push(F, [[0, 0], [A, 0], [A, B], [0, B]]);
  }
}
/* a flat outline with holes, cut into triangles by clipping its ears */
function cut(f) {
  const v = f.v; if (!f.holes?.length && v.length < 5) return Array.from({ length: v.length - 2 }, (_, i) => [v[0], v[i + 1], v[i + 2]]);
  const a = f.n.map(Math.abs), up = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2, two = p => (up === 0 ? [p[1], p[2]] : up === 1 ? [p[2], p[0]] : [p[0], p[1]]), wrap = r => r.map(p => ({ p, q: two(p) })), way = (r, s) => { const t = area(r.map(o => o.q)); return t * s < 0 ? [...r].reverse() : r; }; let o = way(wrap(v), 1);
  for (const h0 of f.holes || []) { const h = way(wrap(h0), -1); let best = [1e9, 0, 0]; o.forEach((a, i) => h.forEach((b, j) => { const d = (a.q[0] - b.q[0]) ** 2 + (a.q[1] - b.q[1]) ** 2; if (d < best[0]) best = [d, i, j]; })); const [, i, j] = best; o = [...o.slice(0, i + 1), ...h.slice(j), ...h.slice(0, j + 1), ...o.slice(i)]; }
  const out = [], side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), l = [...o]; let miss = 0, i = 0;
  while (l.length > 3 && miss < l.length) { const n = l.length, A = l[i % n], B = l[(i + 1) % n], C = l[(i + 2) % n]; let ok = side(A.q, B.q, C.q) > 1e-9; if (ok) for (const P of l) if (P.p !== A.p && P.p !== B.p && P.p !== C.p && side(A.q, B.q, P.q) >= -1e-9 && side(B.q, C.q, P.q) >= -1e-9 && side(C.q, A.q, P.q) >= -1e-9) { ok = false; break; } if (ok) { out.push([A.p, B.p, C.p]); l.splice((i + 1) % n, 1); miss = 0; } else { i++; miss++; } if (i >= l.length) i = 0; }
  if (l.length === 3) out.push(l.map(o => o.p)); return out;
}

/* ---------- the mesh ---------- */
const CUBE = SIDES.map(n => { const a = n.findIndex(Boolean), s = n[a] > 0 ? 1 : 0, b = (a + 1) % 3, c = (a + 2) % 3, at = (u, v) => { const p = [0, 0, 0]; p[a] = s; p[b] = u; p[c] = v; return p; }, e = (i, k) => { const p = [0, 0, 0]; p[i] = k; return p; }; return { n, v: [at(0, 0), at(1, 0), at(1, 1), at(0, 1)], e: [e(c, -1), e(b, 1), e(c, 1), e(b, -1)] }; });
const RAMP = [{ v: [[0, 0, 0], [0, 1, 0], [1, 1, 1], [1, 0, 1]], n: [-1, 0, 1] }, { v: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], n: [1, 0, 0] }, { v: [[0, 0, 0], [1, 0, 0], [1, 0, 1]], n: [0, -1, 0] }, { v: [[0, 1, 0], [1, 1, 0], [1, 1, 1]], n: [0, 1, 0] }, { v: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], n: [0, 0, -1] }];
const SHARP = Math.cos(22 * Math.PI / 180);
function mesh({ blocks, shapes }) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], see = (x, y, z, X, Y, Z) => [[x, X], [y, Y], [z, Z]].forEach(([a, b], i) => { lo[i] = Math.min(lo[i], a); hi[i] = Math.max(hi[i], b); }); for (const b of blocks) see(b.x, b.y, b.z, b.x + 1, b.y + 1, b.z + 1); for (const s of shapes) see(s.x, s.y, s.z, s.x + s.w, s.y + s.d, s.z + s.h);
  const T = [], L = [], up = p => [p[0], p[2], p[1]], n = blocks.length + shapes.length, high = hi[2] - lo[2] || 1, wide = hi[0] + hi[1] - lo[0] - lo[1] || 1, when = (x, y, z, i) => Math.min(1, (z - lo[2]) / high * .7 + (x + y - lo[0] - lo[1]) / wide * .2 + ((i * 7919) % 97) / 970), at = new Map(blocks.map(b => [key(b.x, b.y, b.z), b])), solid = (x, y, z) => at.get(key(x, y, z))?.k === 0;
  const tri = (ps, nn, c, o, ink) => { for (const p of ps) T.push(...up(p), ...up(nn), ...up(c), o, ink); }, line = (a, b, m, k, c, o, soft) => L.push(...up(a), ...up(b), ...up(m), ...up(k), ...up(c), o, soft);
  blocks.forEach((b, i) => { const { x, y, z } = b, c = [x + .5, y + .5, z + .5], o = when(x, y, z, i), add = p => [p[0] + x, p[1] + y, p[2] + z];
    if (!b.k) { for (const F of CUBE) { const [a, e, d] = F.n, hid = solid(x + a, y + e, z + d), v = F.v.map(add); if (hid && SIDES.every(([p, q, r]) => solid(x + p, y + q, z + r))) continue; tri([v[0], v[1], v[2], v[0], v[2], v[3]], F.n, c, o, b.c); F.e.forEach(([p, q, r], j) => line(v[j], v[(j + 1) % 4], F.n, F.n, c, o, hid || (solid(x + p, y + q, z + r) && !solid(x + p + a, y + q + e, z + r + d)) ? 2 : 0)); } return; }
    const go = ([u, v, w]) => { let p = u - .5, q = v - .5; for (let k = 0; k < b.d; k++) [p, q] = [-q, p]; return add([p + .5, q + .5, w]); }, gn = ([u, v, w]) => { for (let k = 0; k < b.d; k++) [u, v] = [-v, u]; return unit([u, v, w]); }; for (const F of RAMP) { const v = F.v.map(go), m = gn(F.n); for (const t of cut({ v, n: m })) tri(t, m, c, o, b.c); if (m[2] > -.5) v.forEach((p, j) => line(p, v[(j + 1) % v.length], m, m, c, o, 0)); } });
  shapes.forEach((s, i) => { const c = [s.x + s.w / 2, s.y + s.d / 2, s.z + s.h / 2], o = when(s.x, s.y, s.z, i + blocks.length), fs = faces(s), E = new Map(), ek = (a, b) => { const f = p => p.map(q => Math.round(q * 500)).join(), p = f(a), q = f(b); return p === q ? '' : p < q ? p + '|' + q : q + '|' + p; }; for (const f of fs) { for (const t of cut(f)) tri(t, f.n, c, o, s.c); for (const r of [f.v, ...(f.holes || [])]) r.forEach((p, j) => { const q = r[(j + 1) % r.length], k = ek(p, q); if (!k) return; const e = E.get(k); if (e) e.m = f.n; else E.set(k, { p, q, n: f.n }); }); }
    for (const { p, q, n: a, m } of E.values()) line(p, q, a, m || a, c, o, m && a[0] * m[0] + a[1] * m[1] + a[2] * m[2] > SHARP ? 1 : 0); });
  return { tris: new Float32Array(T), lines: new Float32Array(L), box: [hi[0] - lo[0], high, hi[1] - lo[1]], mid: [(lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2, (lo[1] + hi[1]) / 2], n };
}
return { TYPES, PARTS, make, mesh };
})();
