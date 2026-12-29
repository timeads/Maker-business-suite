/* The picture engine. A recipe (plain JSON) goes in; flat coloured shapes come out.
   The same shapes are drawn to a canvas, written as SVG, tapped to repaint, and sent to the sound apps. */
self.Pictures = (() => {
  const { PI, sin, cos, abs, floor, round, min, max, sqrt, hypot, atan2 } = Math, TAU = PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, u) => a + (b - a) * u;
  const mod = (a, n) => ((a % n) + n) % n;
  const RNG = s => { let t = s >>> 0; return () => { t = t + 1831565813 >>> 0; let e = Math.imul(t ^ t >>> 15, t | 1); e ^= e + Math.imul(e ^ e >>> 7, e | 61); return ((e ^ e >>> 14) >>> 0) / 4294967296; }; };
  const hash = (a, b, s) => RNG(Math.imul(a + 101, 73856093) ^ Math.imul(b + 577, 19349663) ^ Math.imul(s + 7, 83492791))();

  const PALETTES = {
    'Bauhaus': ['#f4ead5', '#d8261c', '#1d3f8f', '#f2b705', '#161616', '#e98a6b'],
    'Memphis': ['#ffffff', '#ff4f9a', '#00a7a0', '#ffd21f', '#1a1a1a', '#5b5bf0'],
    'Weaver': ['#e8dcc3', '#b4432a', '#2d2a26', '#c99a3b', '#7d8f86', '#6a2432'],
    'Black and white': ['#ffffff', '#111111', '#ffffff', '#111111', '#ffffff', '#111111'],
    'Amish': ['#1b1b2b', '#a3195b', '#1f6f8b', '#5a2a82', '#d1495b', '#2e8b6f'],
    'Desert': ['#f6dcc0', '#c4502a', '#6d1f2c', '#e8a33d', '#264653', '#7fb7a6'],
    'Sherbet': ['#fff1e0', '#ff8a70', '#ffc857', '#7ccfc0', '#f7a8c4', '#5c4b8a'],
    'Indigo': ['#eef0ea', '#1f2f6b', '#4666b0', '#9bb4dc', '#0e1535', '#d9c7a0'],
    'Acid': ['#101010', '#e8ff3c', '#ff3b00', '#3a5bff', '#ff4a9e', '#f7f7f0'],
    'Seventies': ['#f3e2c0', '#d9622b', '#8a3b12', '#e3a72f', '#5d6b2f', '#3b2417'],
    'Lagoon': ['#06343c', '#0f8a8c', '#ff6b4a', '#ffd9cc', '#ffb300', '#ffffff'],
    'Candy stripe': ['#ffdbe5', '#f0452f', '#231634', '#009aa0', '#ffd433', '#ffffff']
  };
  const KINDS = {
    quilt: { name: 'Quilt', set: ['Ohio star', 'Sawtooth star', 'Friendship star', 'Pinwheel', 'Nine patch', 'Churn dash', 'Hourglass', 'Flying geese', 'Log cabin', "Drunkard's path", 'Eight-point star', 'Hexagon garden', 'Wedding ring', 'Crazy patch', 'Sampler'], n: 4, sym: 1, arr: 1, mix: 'Variety', tile: 1 },
    iso: { name: 'Isometric', set: ['Tumbling blocks', 'City', 'Hills', 'Waves', 'Stairs', 'Pyramids', 'Open boxes', 'Hex stars'], n: 6, mix: 'Variety', wt: 'Height' },
    rug: { name: 'Rug', set: ['Medallion', 'Kilim bands', 'Diamond lattice', 'Color blocks', 'Stripes', 'Zigzag', 'Nested frames'], n: 5, mix: 'Variety', wt: 'Border' },
    weave: { name: 'Weave', set: ['Plain', 'Twill', 'Herringbone', 'Basket', 'Houndstooth', 'Overshot', 'Interlace'], n: 5, sym: 1, mix: 'Variety', wt: 'Thread width', tile: 1 },
    op: { name: 'Op art', set: ['Waves', 'Off-center rings', 'Bulge', 'Twist', 'Blaze', 'Folded stripes'], n: 8, mix: 'Distortion', wt: 'Line weight' },
    shapes: { name: 'Shapes', set: ['Quarter circles', 'Pipes', 'Scallops', 'Confetti', 'Terrazzo', 'Half moons', 'Beads'], n: 5, sym: 1, mix: 'Variety', wt: 'Size', tile: 1 },
    photo: { name: 'From a photo', set: ['As it is', 'Flat colors', 'Quilt patches', 'Isometric cubes', 'Tufted dots', 'Engraved lines'], n: 14, wt: 'Contrast' }
  };
  const SHAPES = { square: 1, tall: 9 / 16, wide: 16 / 9 };
  const FINISH = { flat: 'Flat', stitched: 'Stitched', tufted: 'Tufted', woven: 'Woven', print: 'Screen print' };
  const fresh = () => ({ v: 1, kind: 'quilt', set: 'Ohio star', shape: 'square', n: 4, mix: 35, wt: 50, sym: 'none', arr: 'straight', seed: 7, pal: [...PALETTES.Bauhaus], fin: 'flat', fa: 50, paint: {} });
  const HEX = /^#[0-9a-f]{6}$/i, num = (v, a, b, d) => Number.isFinite(+v) ? clamp(+v, a, b) : d, one = (v, l, d) => l.includes(v) ? v : d;
  function fix(r) { // whatever is loaded, hand back a recipe that can be drawn
    const d = fresh(); r = r && typeof r === 'object' ? r : {}; const kind = one(r.kind, Object.keys(KINDS), d.kind), K = KINDS[kind], paint = {};
    for (const k of Object.keys(r.paint || {}).slice(0, 4000)) if (/^[im]\w{1,14}$/.test(k)) paint[k] = round(num(r.paint[k], 0, 5, 0));
    return { v: 1, kind, set: one(r.set, K.set, K.set[0]), shape: one(r.shape, Object.keys(SHAPES), 'square'), n: round(num(r.n, 2, 24, K.n)), mix: num(r.mix, 0, 100, 35), wt: num(r.wt, 0, 100, 50), sym: one(r.sym, ['none', 'mirror', 'four', 'turn'], 'none'), arr: one(r.arr, ['straight', 'alternate', 'random', 'rings'], 'straight'), seed: round(num(r.seed, 0, 1e9, 7)), pal: d.pal.map((c, i) => r.pal && HEX.test(r.pal[i]) ? r.pal[i].toLowerCase() : c), fin: one(r.fin, Object.keys(FINISH), 'flat'), fa: num(r.fa, 0, 100, 50), paint, ...(typeof r.photo === 'string' ? { photo: r.photo.slice(0, 40) } : {}) };
  }

  /* ---------- quilt blocks. Each square of a block is one letter:
     0-3 plain; a b c d a corner triangle (top left, top right, bottom right, bottom left); x y four triangles; t u l r half strips ---------- */
  const BLOCK = {
    'Ohio star': ['0y0', 'x2x', '0y0'], 'Sawtooth star': ['0dc0', 'b22a', 'c22d', '0ab0'], 'Friendship star': ['0d0', 'c1a', '0b0'], 'Pinwheel': ['bc', 'ad'],
    'Nine patch': ['101', '020', '101'], 'Churn dash': ['cud', 'r0l', 'bta'], 'Hourglass': ['xy', 'yx']
  };
  const sq = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h];
  const arc = (cx, cy, r, a, b, k = 14, ry = r) => { const p = []; for (let i = 0; i <= k; i++) { const t = lerp(a, b, i / k); p.push(cx + cos(t) * r, cy + sin(t) * ry); } return p; };
  const disc = (x, y, r, k = 28, ry = r) => arc(x, y, r, 0, TAU * (1 - 1 / k), k - 1, ry);
  const back = p => { const o = []; for (let i = p.length - 2; i >= 0; i -= 2) o.push(p[i], p[i + 1]); return o; };
  const band = (cx, cy, r0, r1, a, b, k) => [...arc(cx, cy, r1, a, b, k), ...back(arc(cx, cy, r0, a, b, k))];

  /* one block in the unit square: [points, role] */
  function block(name, h, mixv) {
    const o = [], add = (p, c) => o.push([p, c]), B = BLOCK[name];
    if (B) { const g = B.length, s = 1 / g; B.forEach((row, j) => [...row].forEach((ch, i) => { const x = i * s, y = j * s, X = x + s, Y = y + s, mx = x + s / 2, my = y + s / 2;
      if (ch >= '0' && ch <= '3') return add(sq(x, y, s, s), +ch);
      const T = { a: [x, y, X, y, x, Y], b: [x, y, X, y, X, Y], c: [X, y, X, Y, x, Y], d: [x, y, X, Y, x, Y] }, opp = { a: 'c', b: 'd', c: 'a', d: 'b' };
      if (T[ch]) { add(T[opp[ch]], 0); return add(T[ch], 1); }
      if (ch === 'x' || ch === 'y') { const q = ch === 'x' ? 1 : 0; add([x, y, X, y, mx, my], q); add([X, y, X, Y, mx, my], q ? 0 : 1); add([X, Y, x, Y, mx, my], q); add([x, Y, x, y, mx, my], q ? 0 : 1); return; }
      const H = { t: [sq(x, y, s, s / 2), sq(x, my, s, s / 2)], u: [sq(x, my, s, s / 2), sq(x, y, s, s / 2)], l: [sq(x, y, s / 2, s), sq(mx, y, s / 2, s)], r: [sq(mx, y, s / 2, s), sq(x, y, s / 2, s)] }[ch]; add(H[0], 1); add(H[1], 0); })); return o; }
    if (name === 'Flying geese') { for (let j = 0; j < 4; j++) { const y = j / 4, Y = y + .25; add([0, Y, .5, y, 1, Y], 1 + j % 2); add([0, y, .5, y, 0, Y], 0); add([.5, y, 1, y, 1, Y], 0); } return o; }
    if (name === 'Log cabin') { const k = 4, w = 1 / (2 * k + 1); add(sq(k * w, k * w, w, w), 1); for (let i = 1; i <= k; i++) { const a = (k - i) * w, L = (2 * i) * w; add(sq(a, a, L, w), 2 + i % 2); add(sq(a + L, a, w, L), 2 + (i + 1) % 2); add(sq(a + w, a + L, L, w), i % 2 ? 0 : 4); add(sq(a, a + w, w, L), i % 2 ? 4 : 0); } return o; }
    if (name === "Drunkard's path") { const P = [[0, 1, 2, 3], [1, 0, 3, 2], [2, 3, 0, 1], [3, 2, 1, 0]], s = .25; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const x = i * s, y = j * s, q = P[j][i], f = (i + j) % 2, cx = x + (q === 1 || q === 2 ? s : 0), cy = y + (q > 1 ? s : 0), a = [0, PI / 2, PI, PI * 1.5][q]; add(sq(x, y, s, s), f); add([cx, cy, ...arc(cx, cy, s * .68, a, a + PI / 2, 10)], 1 - f); } return o; }
    if (name === 'Eight-point star') { const c = .5, R = .5, r = R / (1 + Math.SQRT1_2) , q = .5 * (Math.SQRT2 - 1) * Math.SQRT2; add(sq(0, 0, 1, 1), 0); for (let i = 0; i < 8; i++) { const a = i * PI / 4, b = a + PI / 4, m = (a + b) / 2, e = R * .98 * (i % 2 ? 1 : 1), k = e / (2 * cos(PI / 8)); add([c, c, c + cos(a) * k, c + sin(a) * k, c + cos(m) * e, c + sin(m) * e, c + cos(b) * k, c + sin(b) * k], 1 + i % 2); } return o; }
    return [[sq(0, 0, 1, 1), 0]];
  }

  /* ---------- makers: each fills a w by h area with cells about s across ---------- */
  const role = (r, h, m, i, j) => { // which palette colour a block's part gets in this square
    const v = h < m ? floor(h / max(m, 1e-6) * 5) : 0; if (r === 0) return (m > .55 && h * 7 % 1 < m - .5) ? 5 : 0; return 1 + (r - 1 + v) % 5; };
  const MAKE = {
    quilt(R, w, h, s, add) {
      const nx = max(1, round(w / s)), ny = max(1, round(h / s)), sx = w / nx, sy = h / ny, m = R.mix / 100;
      if (R.set === 'Hexagon garden') { const cols = max(2, round(w / s * 1.8)) * 1, a = w / cols / 1.5, H = sqrt(3) * a, rows = max(2, round(h / H)), hh = h / rows; const C = cols + (cols % 2);
        for (let i = -1; i <= C; i++) for (let j = -1; j <= rows; j++) { const X = i * w / C + w / C / 2, y = (j + (mod(i, 2) ? .5 : 0) + .5) * hh, aa = w / C / 1.5, p = []; for (let k = 0; k < 6; k++) p.push(X + cos(k * PI / 3) * aa, y + sin(k * PI / 3) * hh / sqrt(3)); const ii = mod(i, C), jj = mod(j, rows), q = jj - floor(ii / 2), g = mod(ii + 3 * mod(q, 7) , 7) , f = floor((ii + 1) / 3) * 13 + floor((jj + 1) / 3), t = hash(f, 3, R.seed); add(p, g === 0 ? 3 : g < 3 ? 0 : t < m ? 1 + floor(t / m * 4.99) : 1 + g % 2, 0, 'h' + g); } return; }
      if (R.set === 'Wedding ring') { const r = .5, wd = .17; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) add(sq(i * sx, j * sy, sx, sy), 0, 0, 'g');
        for (let j = -1; j <= ny; j++) for (let i = -1; i <= nx; i++) { const cx = (i + .5) * sx, cy = (j + .5) * sy, K = 24, ii = mod(i, nx), jj = mod(j, ny); for (let k = 0; k < K; k++) { const a = k / K * TAU, b = (k + 1) / K * TAU, q = band(0, 0, .5, .5 + wd, a, b, 2), p = q.map((v, z) => z % 2 ? cy + v * sy : cx + v * sx), e = hash(ii * 31 + k, jj, R.seed); if (cx + cos(a) * sx * .7 < -.2 * sx) continue; add(p, 1 + (e < m ? floor(e / m * 4.99) : k % 3), 0, 'r' + k % 6); } } return; }
      if (R.set === 'Crazy patch') { const rnd = RNG(R.seed * 7919 + 11); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let P = [sq(i * sx, j * sy, sx, sy)]; const cuts = 2 + round(m * 7); for (let k = 0; k < cuts; k++) { let b = 0, q = 0; P.forEach((p, z) => { const a = area(p); if (a > b) { b = a; q = z; } }); const p = P[q], c = centre(p), a = rnd() * PI, off = (rnd() - .5) * .25 * min(sx, sy), n = [-sin(a), cos(a)], L = z => (z[0] - c[0]) * n[0] + (z[1] - c[1]) * n[1] - off, A = [], B = []; for (let z = 0; z < p.length; z += 2) { const u = [p[z], p[z + 1]], v = [p[(z + 2) % p.length], p[(z + 3) % p.length]], lu = L(u), lv = L(v); (lu >= 0 ? A : B).push(...u); if (lu >= 0 !== lv >= 0) { const t = lu / (lu - lv), x = lerp(u[0], v[0], t), y = lerp(u[1], v[1], t); A.push(x, y); B.push(x, y); } } if (A.length > 5 && B.length > 5) P.splice(q, 1, A, B); } P.forEach((p, z) => add(p, floor(rnd() * 6), 0, 'z' + z)); } return; }
      const names = ['Ohio star', 'Sawtooth star', 'Friendship star', 'Pinwheel', 'Nine patch', 'Churn dash', 'Hourglass', 'Log cabin', "Drunkard's path", 'Eight-point star'];
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const e = hash(i, j, R.seed), e2 = hash(j + 50, i, R.seed + 3), alt = (i + j) % 2, d = floor(max(abs(i - (nx - 1) / 2), abs(j - (ny - 1) / 2)) + .01), name = R.set === 'Sampler' ? names[floor(e2 * names.length)] : R.set;
        const t = R.arr === 'alternate' ? alt + (j % 2) * 2 : R.arr === 'random' ? floor(e2 * 4) : R.arr === 'rings' ? (i < nx / 2 ? (j < ny / 2 ? 0 : 3) : j < ny / 2 ? 1 : 2) : 0;
        block(name, e, m).forEach(([p, r], k) => { const q = []; for (let z = 0; z < p.length; z += 2) { let x = p[z] - .5, y = p[z + 1] - .5; for (let u = 0; u < t; u++) [x, y] = [-y, x]; q.push((i + .5 + x) * sx, (j + .5 + y) * sy); }
          let c = R.arr === 'rings' && r ? 1 + (r - 1 + d) % 5 : role(r, e, m, i, j); if (R.arr === 'alternate' && alt && r) c = 1 + c % 5; add(q, c, 0, (alt ? 'b' : 'a') + k); });
      }
    },
    iso(R, w, h, s, add) {
      const m = R.mix / 100, k = R.wt / 100, cols = max(2, round(w / s)), a = w / cols, b = a / sqrt(3), rnd = (i, j, q = 0) => hash(i, j, R.seed + q);
      if (R.set === 'Tumbling blocks' || R.set === 'Hex stars' || R.set === 'Open boxes') {
        const rows = max(2, round(h / (b * 1.5) / 2) * 2), hy = h / rows / 1.5;
        for (let j = -1; j <= rows + 1; j++) for (let i = -1; i <= cols; i++) { const x = (i + (mod(j, 2) ? 1 : .5)) * a, y = j * 1.5 * hy + hy, I = mod(i, cols), J = mod(j, rows), e = rnd(I, J), base = e < m ? floor(e / m * 5.99) : R.set === 'Hex stars' ? 1 + mod(I + (J % 2 ? 2 : 0), 3) : 1 + J % 3, P = q => [x + sin(q * PI / 3) * a / sqrt(3), y - cos(q * PI / 3) * hy], C = [x, y];
          const v = [0, 1, 2, 3, 4, 5].map(P), face = (p, c, z, n) => add(p.flat(), c, z, n);
          if (R.set === 'Hex stars') { for (let q = 0; q < 6; q++) face([C, v[q], v[(q + 1) % 6]], q % 2 ? base : 1 + (base + 1) % 5, [.12, 0, -.12, -.24, -.12, 0][q], 'f' + q); continue; }
          face([C, v[5], v[0], v[1]], base, .16, 't'); face([C, v[3], v[4], v[5]], base, -.14, 'l'); face([C, v[1], v[2], v[3]], base, -.4, 'r');
          if (R.set === 'Open boxes') { const g = .3 + .35 * k, S = (o, p) => p.map(z => [lerp(o[0], z[0], g), lerp(o[1], z[1], g)]), mid = p => [p.reduce((z, q) => z + q[0], 0) / 4, p.reduce((z, q) => z + q[1], 0) / 4]; [[[C, v[5], v[0], v[1]], 'T'], [[C, v[3], v[4], v[5]], 'L'], [[C, v[1], v[2], v[3]], 'R']].forEach(([p, n], z) => face(S(mid(p), p), (base + 1) % 6, [-.3, .1, -.05][z], n)); } }
        return; }
      const u = a / 2, vv = b / 2 * 1, up = b * lerp(.15, 1.1, k), N = cols * 2 + ceil(h / vv) + 14, f = { City: (i, j) => floor(rnd(i, j) ** 2 * 9), Hills: (i, j) => round(3 + 3 * sin(i * .55 + R.seed) * cos(j * .5) + m * 3 * sin(i * .21 - j * .3)), Waves: (i, j) => round(3 + 3 * sin((i + j) * .45 + sin(i * .3 + R.seed) * m * 2)), Stairs: (i, j) => floor(j / 3) % 2 ? mod(i, 6) : 5 - mod(i, 6), Pyramids: (i, j) => 5 - max(abs(mod(i, 10) - 5), abs(mod(j, 10) - 5)) }[R.set] || (() => 0);
      add(sq(0, 0, w, h), 0, -.5, 'g'); const cx = w / 2, top = -h * .05;
      for (let d = 0; d < N * 2; d++) { const y0 = top + d * vv - 0; if (y0 - 10 * up > h + b) break; for (let i = 0; i <= d; i++) { const j = d - i, x = cx + (i - j) * u; if (x < -a || x > w + a) continue; const H = f(i, j), y = y0 - H * up; if (y > h + b) continue; const e = rnd(floor(i / 1), floor(j / 1), 5), c = e < m ? floor(e / m * 5.99) : 1 + mod(H, 5), low = min(f(i, j + 1), f(i + 1, j), H), deep = max(1, H - low) * up + (R.set === 'City' ? 0 : 0);
        const L = max(0, H - f(i, j + 1)) * up, Q = max(0, H - f(i + 1, j)) * up; add([x, y - vv, x + u, y, x, y + vv, x - u, y], c, .14, 't' + mod(H, 5)); if (L > 0) add([x - u, y, x, y + vv, x, y + vv + L, x - u, y + L], c, -.16, 'l' + mod(H, 5)); if (Q > 0) add([x + u, y, x, y + vv, x, y + vv + Q, x + u, y + Q], c, -.42, 'r' + mod(H, 5)); } }
    },
    rug(R, w, h, s, add) {
      const m = R.mix / 100, px = min(w, h) / 64, bw = R.wt < 4 ? 0 : px * round(2 + R.wt / 100 * 8), rnd = RNG(R.seed * 31 + 5), E = i => hash(i, 9, R.seed);
      const x0 = bw, y0 = bw, W = w - 2 * bw, H = h - 2 * bw; add(sq(0, 0, w, h), 0, 0, 'g');
      const grid = (nx, ny, f, X = x0, Y = y0, ww = W, hh = H) => { for (let j = 0; j < ny; j++) { let a = 0, c = f(0, j); for (let i = 1; i <= nx; i++) { const q = i < nx ? f(i, j) : -2; if (q !== c) { if (c >= 0) add(sq(X + a / nx * ww, Y + j / ny * hh, (i - a) / nx * ww, hh / ny), c, 0, 's' + c); a = i; c = q; } } } };
      const nx = 63, ny = round(63 * H / W) | 1;
      if (R.set === 'Medallion') { const cx = 31, cy = (ny - 1) / 2, reps = max(1, round(ny / nx)), st = max(2, round(17 - R.n * 1.2)); grid(nx, ny, (i, j) => { const J = reps > 1 ? abs(mod(j, ny / reps) - ny / reps / 2) : abs(j - cy), d = abs(i - cx) + round(J * (reps > 1 ? 1.05 : cx / cy * 1.02)), b = floor(d / st * 2), t = E(b); const tooth = (d % st) < 2 && (floor(i / 2) + floor(j / 2)) % 2; return d > cx * 1.15 ? ((abs(i - cx) + J) % 9 < 1 + m * 3 && (i + j) % 3 === 0 ? 3 : -1) : mod(b + (tooth ? 1 : 0) + (t < m ? floor(t / m * 4) : 0), 5) + 1; }); }
      else if (R.set === 'Kilim bands') { let y = 0, b = 0; const rows = []; while (y < ny) { const t = [3, 9, 5, 13, 3, 7][floor(rnd() * 6)] + round((8 - R.n) * .4); rows.push([y, max(2, t), floor(rnd() * 5), b++]); y += max(2, t); } const at = j => rows.findLast(r => r[0] <= j); grid(nx, ny, (i, j) => { const [y, t, k, b] = at(j), q = j - y, half = (t - 1) / 2, base = b % 2 ? 0 : 1 + b % 5, per = max(4, (t + 1 >> 1) * 2), c = 1 + (b * 2 + 2) % 5; if (t < 5 || E(b + 40) > .35 + m) return base; const d = abs(mod(i - 31 + per / 2, per) - per / 2) + abs(q - half); return k < 2 ? (d < half * .45 ? 1 + (c + 1) % 5 : d < half ? c : base) : k < 4 ? (mod(i - 31, per) + q < t ? c : base) : (abs(mod(i - 31, 6) - 3) > q - half + 2 ? c : base); }); }
      else if (R.set === 'Diamond lattice') { const k = max(1, round(R.n * .6)), q = W / k, r = max(1, round(H / q / 1.3)), hh = H / r, t = q * .05; for (let j = 0; j < r; j++) for (let i = 0; i < k; i++) { const cx = x0 + (i + .5) * q, cy = y0 + (j + .5) * hh, e = hash(i, j, R.seed), wob = z => (hash(i * 7 + z, j, R.seed + 2) - .5) * q * .12 * m; add(sq(x0 + i * q, y0 + j * hh, q, hh), 0, 0, 'q'); const D = (k, c, n) => add([cx + wob(1), cy - hh / 2 * k, cx + q / 2 * k, cy + wob(2) * k, cx + wob(3), cy + hh / 2 * k, cx - q / 2 * k, cy + wob(4) * k], c, 0, n); D(1, 4, 'e'); D(.86, 0, 'd'); if (e < .35 + m * .6) { D(.5, 1 + floor(e * 37) % 5, 'c'); D(.24, e * 91 % 1 < .5 ? 0 : 3, 'b'); } } }
      else if (R.set === 'Color blocks') { const split = (x, y, W, H, d) => { if (d <= 0 || (d < 3 && rnd() < .22) || min(W, H) < px * 5) { const c = floor(rnd() * 6); add(sq(x, y, W, H), c, 0, 'b' + d); if (rnd() < m * .7) { const n = 3 + floor(rnd() * 5), v = rnd() < .5, c2 = (c + 1 + floor(rnd() * 5)) % 6; for (let i = 0; i < n; i += 2) add(v ? sq(x + W * i / n, y, W / n, H) : sq(x, y + H * i / n, W, H / n), c2, 0, 's' + d); } return; } const k = .3 + rnd() * .4; if (W * (.7 + rnd() * .6) > H) { split(x, y, W * k, H, d - 1); split(x + W * k, y, W * (1 - k), H, d - 1); } else { split(x, y, W, H * k, d - 1); split(x, y + H * k, W, H * (1 - k), d - 1); } }; split(x0, y0, W, H, 2 + round(R.n * .7)); }
      else if (R.set === 'Stripes') { let y = 0, b = 0; while (y < H - 1e-6) { const t = min(H - y, H / (R.n * 4) * lerp(1, .25 + rnd() * 2.4, m)); add(sq(x0, y0 + y, W, t), b % 2 ? 0 : 1 + floor(rnd() * 5), 0, 'r' + b % 6); y += t; b++; } }
      else if (R.set === 'Zigzag') { const k = max(2, R.n), t = H / (R.n * 2), am = H / R.n * lerp(.3, 1.2, m); for (let j = -3; j * t < H + am; j++) { const A = [], B = []; for (let i = 0; i <= k * 2; i++) { const x = x0 + W * i / (k * 2), o = i % 2 ? am : 0; A.push(x, clamp(y0 + j * t + o - am / 2, y0, y0 + H)); B.push(x, clamp(y0 + (j + 1) * t + o - am / 2, y0, y0 + H)); } add([...A, ...back(B)], mod(j, 6), 0, 'z' + mod(j, 6)); } }
      else { const k = max(3, R.n + 2); for (let i = 0; i < k; i++) { const o = i / k / 2, dx = (hash(i, 1, R.seed) - .5) * m * W * .1 * (i > 0), dy = (hash(i, 2, R.seed) - .5) * m * H * .1 * (i > 0); add(sq(x0 + W * o + dx, y0 + H * o + dy, W * (1 - 2 * o), H * (1 - 2 * o)), (i * 1 + floor(E(i) * m * 4)) % 6, 0, 'n' + i); } }
      if (bw) { const c = [4, 1, 3], lay = [1, .72, .28]; lay.forEach((k, z) => { const t = bw * (z ? k : 1), o = z === 0 ? 0 : z === 1 ? bw * .14 : bw * .36; const tt = z === 0 ? bw : z === 1 ? bw * .72 : bw * .28; for (const p of [sq(o, o, w - 2 * o, tt), sq(o, h - o - tt, w - 2 * o, tt), sq(o, o + tt, tt, h - 2 * (o + tt)), sq(w - o - tt, o + tt, tt, h - 2 * (o + tt))]) add(p, c[z], 0, 'w' + z); });
        const d = bw * .72, na = round((w - bw) / d), nb = round((h - bw) / d), D = (x, y) => add([x, y - bw * .2, x + bw * .2, y, x, y + bw * .2, x - bw * .2, y], 0, 0, 'wd'); for (let i = 0; i <= na; i++) { const x = bw / 2 + (w - bw) * i / na; D(x, bw / 2); D(x, h - bw / 2); } for (let i = 1; i < nb; i++) { const y = bw / 2 + (h - bw) * i / nb; D(bw / 2, y); D(w - bw / 2, y); } }
    },
    weave(R, w, h, s, add) {
      const q = 8, nx = max(1, round(w / s)) * q, ny = max(1, round(h / s)) * q, sx = w / nx, sy = h / ny, m = R.mix / 100, g = lerp(.3, 0, R.wt / 100), S = R.set;
      const seq = (z, n) => { const b = floor(z / (S === 'Houndstooth' ? 4 : 2)), e = hash(mod(b, n / 2), n, R.seed); return S === 'Houndstooth' ? (floor(z / 4) % 2 ? 1 : 0) : e < m ? floor(e / m * 5.99) : n ? 0 : 1; };
      const over = (i, j) => S === 'Plain' ? (i + j) % 2 : S === 'Twill' || S === 'Houndstooth' ? mod(i + j, 4) < 2 : S === 'Herringbone' ? mod((mod(i, 16) < 8 ? i : -i - 1) + j, 4) < 2 : S === 'Basket' ? (floor(i / 2) + floor(j / 2)) % 2 : S === 'Overshot' ? (abs(mod(i, 16) - 7.5) + abs(mod(j, 16) - 7.5) + (i + j) % 2) % 8 < 4 : (abs(mod(i, 16) - 7.5) > abs(mod(j, 16) - 7.5)) !== ((i + j) % 4 < 2);
      const wc = i => S === 'Houndstooth' ? (floor(i / 4) % 2 ? 1 : 0) : (() => { const e = hash(floor(i / 4), 1, R.seed); return e < m ? floor(e / m * 5.99) : 1; })(), fc = j => S === 'Houndstooth' ? (floor(j / 4) % 2 ? 1 : 0) : (() => { const e = hash(floor(j / 4), 2, R.seed); return e < m ? floor(e / m * 5.99) : 2; })();
      add(sq(0, 0, w, h), g > .02 ? 4 : 0, g > .02 ? -.55 : 0, 'g');
      for (let j = 0; j < ny; j++) { let i = 0; while (i < nx) { if (over(i, j)) { add(sq((i + g / 2) * sx, (j ) * sy, (1 - g) * sx, sy), wc(i), 0, 'p' + wc(i)); i++; } else { let e = i + 1; while (e < nx && !over(e, j)) e++; add(sq(i * sx, (j + g / 2) * sy, (e - i) * sx, (1 - g) * sy), fc(j), -.05, 'f' + fc(j)); i = e; } } }
    },
    op(R, w, h, s, add) {
      const n = R.n, m = R.mix / 100, duty = lerp(.2, .8, R.wt / 100), ph = (R.seed % 100) / 100 * TAU; add(sq(0, 0, w, h), 0, 0, 'g'); const S = R.set, K = 70, col = i => 1 + mod(i, 5);
      if (S === 'Waves' || S === 'Folded stripes') { const c = n * 3; for (let i = -4; i < c + 4; i++) { const A = [], B = []; for (let k = 0; k <= K; k++) { const y = k / K, f = x => { const v = S === 'Waves' ? x + m * .13 * sin(y * TAU * 1.5 + ph + x * 2.4) + m * .05 * sin(y * TAU * 3 - x * 5 + ph) : x + m * .3 * (abs(mod(y * 3 + ph, 2) - 1) - .5) * (1 + .5 * sin(x * PI * 2)); return clamp(v, 0, 1) * w; }; A.push(f(i / c), y * h); B.push(f((i + duty) / c), y * h); } add([...A, ...back(B)], col(i), 0, 'o' + mod(i, 5)); } return; }
      if (S === 'Off-center rings') { const c = n * 2, R0 = hypot(w, h) * .72; for (let i = c; i >= 0; i--) for (const [z, o] of [[1, duty], [0, 0]]) { const r = (i + (z ? duty : 0)) / c * R0, a = ph + i * .22 * m, d = m * .16 * (1 - i / c) * min(w, h) * 1.5; if (r <= 0) continue; add(disc(w / 2 + cos(a) * d, h / 2 + sin(a) * d, r, 72), z ? col(i) : 0, 0, 'o' + (z ? mod(i, 5) : 'g')); } return; }
      if (S === 'Blaze') { const c = n * 2, k = 12; for (let i = c; i >= 0; i--) { const mk = z => { const p = []; for (let q = 0; q < k * 2; q++) { const a = q / (k * 2) * TAU + (z / c) * m * 1.6 + ph, r = z / c * hypot(w, h) * .75 * (q % 2 ? 1 + .45 * m : 1 - .1 * m); p.push(w / 2 + cos(a) * r, h / 2 + sin(a) * r); } return p; }; if (i + duty > 0) add(mk(i + duty), col(i), 0, 'o' + mod(i, 5)); if (i > 0) add(mk(i), 0, 0, 'og'); } return; }
      const nx = max(4, round(w / min(w, h) * n * 1.5) * 2), ny = max(4, round(h / min(w, h) * n * 1.5) * 2), f = (x, y) => { let X = x / nx - .5, Y = y / ny - .5; const ax = w / min(w, h), ay = h / min(w, h), r = hypot(X * ax, Y * ay); if (S === 'Bulge') { const k = r < .48 ? lerp(1, lerp(1.9, 1, sin(clamp(r / .48, 0, 1) * PI / 2)), m) : 1; X *= k; Y *= k; } else { const a = m * 2.6 * max(0, 1 - r / .6) ** 1.5, c = cos(a), q = sin(a), u = X * ax, v = Y * ay; X = (u * c - v * q) / ax; Y = (u * q + v * c) / ay; } return [(X + .5) * w, (Y + .5) * h]; };
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if ((i + j) % 2) { const L = 3, p = []; for (const [a, b, c, d] of [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]]) for (let k = 0; k < L; k++) p.push(...f(i + lerp(a, c, k / L), j + lerp(b, d, k / L))); add(p, 1 + floor(max(abs(i - nx / 2 + .5), abs(j - ny / 2 + .5)) / 2) % 5, 0, 'c' + (i % 2)); }
    },
    shapes(R, w, h, s, add) {
      const nx = max(1, round(w / s)), ny = max(1, round(h / s)), sx = w / nx, sy = h / ny, m = R.mix / 100, z = lerp(.55, 1, R.wt / 100), S = R.set, bg = (i, j, e) => add(sq(i * sx, j * sy, sx, sy), e < m * .6 ? floor(e / (m * .6) * 5.99) : 0, 0, 'g' + (i + j) % 2);
      const map = (p, i, j, t) => { const q = []; for (let k = 0; k < p.length; k += 2) { let x = p[k] - .5, y = p[k + 1] - .5; for (let u = 0; u < t; u++) [x, y] = [-y, x]; q.push((i + .5 + x) * sx, (j + .5 + y) * sy); } return q; };
      if (S === 'Confetti' || S === 'Terrazzo') { const rnd = RNG(R.seed * 97 + 3); add(sq(0, 0, w, h), 0, 0, 'g'); const N = round(nx * ny * (S === 'Terrazzo' ? 5 : 2.4)), put = []; for (let k = 0, tries = 0; k < N && tries < N * 30; tries++) { const x = rnd() * w, y = rnd() * h, r = s * z * (S === 'Terrazzo' ? .1 + rnd() ** 2 * .3 : .26); if (put.some(q => { let dx = abs(q[0] - x), dy = abs(q[1] - y); dx = min(dx, w - dx); dy = min(dy, h - dy); return hypot(dx, dy) < (q[2] + r) * .95; })) continue; put.push([x, y, r]); k++; const c = 1 + floor(rnd() * 5), a = rnd() * TAU, ty = S === 'Terrazzo' ? -1 : floor(rnd() * 6), out = []; const O = (px, py) => [px * cos(a) - py * sin(a), px * sin(a) + py * cos(a)];
          if (ty < 0) { const n = 4 + floor(rnd() * 4), p = []; for (let i = 0; i < n; i++) { const b = (i + rnd() * .7) / n * TAU, q = r * (.65 + rnd() * .45); p.push(cos(b) * q, sin(b) * q); } out.push([p, c]); }
          else if (ty === 0) { const A = [], B = [], t = r * .16; for (let i = 0; i <= 36; i++) { const u = i / 36 * 2 - 1, yy = sin(u * PI * 2.5) * r * .35, d = cos(u * PI * 2.5) * PI * 2.5 * .35, l = hypot(1, d); A.push(...O(u * r - d / l * -t * -1, yy - t / l)); B.push(...O(u * r + d / l * -t * -1, yy + t / l)); } out.push([[...A, ...back(B)], c]); }
          else if (ty === 1) out.push([[...O(-r * .8, r * .6), ...O(r * .8, r * .6), ...O(0, -r * .85)], c]); else if (ty === 2) { out.push([disc(0, 0, r * .8), c]); out.push([disc(0, 0, r * .42), 0]); } else if (ty === 3) for (let i = -1; i < 2; i++) out.push([[...O(-r, i * r * .5 - r * .13), ...O(r, i * r * .5 - r * .13), ...O(r, i * r * .5 + r * .13), ...O(-r, i * r * .5 + r * .13)], c]); else if (ty === 4) out.push([arc(0, 0, r * .9, a, a + PI, 18), c]); else for (let i = 0; i < 9; i++) out.push([disc((i % 3 - 1) * r * .6, (floor(i / 3) - 1) * r * .6, r * .15, 14), c]);
          for (const [p, c2] of out) for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { if (x + ox < -r * 1.2 || x + ox > w + r * 1.2 || y + oy < -r * 1.2 || y + oy > h + r * 1.2) continue; add(p.map((v, i) => i % 2 ? v + y + oy : v + x + ox), c2, 0, 'k' + c2, k); } } return; }
      if (S === 'Scallops') { const n2 = ny * 2, hh = h / n2; for (let j = -1; j <= n2 + 1; j++) for (let i = -1; i <= nx; i++) { const J = mod(j, n2), I = mod(i, nx), cx = (i + (mod(j, 2) ? 1 : .5)) * sx, cy = j * hh, e = hash(I, J, R.seed), c = e < m ? floor(e / m * 5.99) : 1 + J % 3, k = 4; for (let q = 0; q < k; q++) { const r = sx / 2 * (1 - q / k); add(disc(cx, cy, r, 40, r / sx * hh * 2 * .999), q % 2 ? 0 : (c + q) % 6, 0, 's' + q); } } return; }
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const e = hash(i, j, R.seed), e2 = hash(i + 90, j, R.seed), e3 = hash(i, j + 90, R.seed), t = m < .02 ? (i + j) % 2 * 2 : floor(e2 * 4), c = 1 + floor(e3 * 4.99); bg(i, j, e);
        if (S === 'Quarter circles') { const k = e * 13 % 1; if (k < .5 || m < .1) { add(map([0, 0, ...arc(0, 0, z, 0, PI / 2, 18)], i, j, t), c, 0, 'a'); if (e2 < .5) add(map([0, 0, ...arc(0, 0, z * .5, 0, PI / 2, 12)], i, j, t), 1 + c % 5, 0, 'b'); } else if (k < .72) { add(map(arc(0, .5, .5 * z, -PI / 2, PI / 2, 18), i, j, t), c, 0, 'c'); add(map(arc(1, .5, .5 * z, PI / 2, PI * 1.5, 18), i, j, t), 1 + c % 5, 0, 'd'); } else if (k < .88) add(map([0, 0, 1, 0, 0, 1], i, j, t), c, 0, 'e'); else add(map(disc(.5, .5, .42 * z), i, j, 0), c, 0, 'f'); }
        else if (S === 'Pipes') { const T = .11 + .16 * R.wt / 100, q = e2 < .5 ? 0 : 1; for (const [cx, cy, a] of [[0, 0, 0], [1, 1, PI]]) { add(map(band(cx, cy, .5 - T, .5 + T, a, a + PI / 2, 16), i, j, q), 1, 0, 'p'); add(map(band(cx, cy, .5 - T * .4, .5 + T * .4, a, a + PI / 2, 16), i, j, q), 3, 0, 'q'); } }
        else if (S === 'Half moons') { add(map(arc(.5, .5, .48 * z, 0, PI, 22), i, j, t), c, 0, 'a'); add(map(arc(.5, .5, .48 * z, PI, TAU, 22), i, j, t), 1 + (c + 1) % 5, 0, 'b'); }
        else { for (let k = 0; k < 3; k++) add(disc((i + .5) * sx, (j + .5) * sy, sx * .47 * z * (1 - k * .3), 36, sy * .47 * z * (1 - k * .3)), k === 1 ? 0 : (c + k) % 6, 0, 'a' + k); } }
    }
  };
  const ceil = Math.ceil, area = p => { let a = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; a += p[i] * p[j + 1] - p[j] * p[i + 1]; } return abs(a / 2); };
  const centre = p => { let x = 0, y = 0; for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; } return [x / p.length * 2, y / p.length * 2]; };

  /* ---------- a photo, cut into patches ---------- */
  const lab = ([r, g, b]) => { const f = v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }, q = v => v > .008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116; r = f(r); g = f(g); b = f(b); const x = q((r * .4124 + g * .3576 + b * .1805) / .95047), y = q(r * .2126 + g * .7152 + b * .0722), z = q((r * .0193 + g * .1192 + b * .9505) / 1.08883); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), hex = c => '#' + c.map(v => clamp(round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  const near = (c, L) => { let b = 0, d = 1e9; L.forEach((q, i) => { const e = (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2 + (q[2] - c[2]) ** 2; if (e < d) { d = e; b = i; } }); return b; };
  function sample(img, W, H, wt) { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true }), k = max(W / img.width, H / img.height); g.imageSmoothingQuality = 'high'; if (wt !== undefined) g.filter = `contrast(${lerp(.6, 1.7, wt / 100)})`; g.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k); return g.getImageData(0, 0, W, H).data; }
  function colours(img, n = 6) { // the six colours that say most about a picture
    const D = sample(img, 72, 72), P = []; for (let i = 0; i < D.length; i += 4) if (D[i + 3] > 128) P.push([D[i], D[i + 1], D[i + 2]]); if (!P.length) return null; const L = P.map(lab), rnd = RNG(42), C = [L[floor(rnd() * L.length)]];
    while (C.length < n) { let t = 0; const d = L.map(p => { const q = min(...C.map(c => (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2)); t += q; return q; }); if (t < 1) { C.push(C[0]); continue; } let r = rnd() * t, i = 0; while (i < d.length - 1 && (r -= d[i]) > 0) i++; C.push(L[i]); }
    let as; for (let k = 0; k < 10; k++) { as = L.map(p => near(p, C)); C.forEach((_, i) => { const q = L.filter((_, j) => as[j] === i); if (q.length) C[i] = [0, 1, 2].map(z => q.reduce((a, b) => a + b[z], 0) / q.length); }); }
    const out = C.map((_, i) => { const q = P.filter((_, j) => as[j] === i); return q.length ? [q.length, hex([0, 1, 2].map(z => q.reduce((a, b) => a + b[z], 0) / q.length))] : [0, '#ffffff']; }).sort((a, b) => b[0] - a[0]); return out.map(o => o[1]); }
  function photo(R, img, w, h, add) {
    const s = min(w, h) / (R.n * 2), nx = max(2, round(w / s)), ny = max(2, round(h / s)), L = R.pal.map(c => lab(rgb(c))), S = R.set;
    if (S === 'Flat colors') { const X = nx * 4, Y = ny * 4, D = sample(img, X, Y, R.wt); for (let j = 0; j < Y; j++) { let a = 0, c = -1; for (let i = 0; i <= X; i++) { const o = (j * X + i) * 4, q = i < X ? near(lab([D[o], D[o + 1], D[o + 2]]), L) : -2; if (q !== c) { if (c >= 0) add(sq(a / X * w, j / Y * h, (i - a) / X * w, h / Y * 1.02), c, 0, 'f' + c); a = i; c = q; } } } return; }
    const k = 6, X = nx * k, Y = ny * k, D = sample(img, X, Y, R.wt), sx = w / nx, sy = h / ny, avg = (i, j, f) => { let r = 0, g = 0, b = 0, n = 0; for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) if (f(x, y)) { const o = ((j * k + y) * X + i * k + x) * 4; r += D[o]; g += D[o + 1]; b += D[o + 2]; n++; } return [r / n, g / n, b / n]; }, lum = c => (c[0] * .3 + c[1] * .59 + c[2] * .11) / 255;
    if (S === 'Quilt patches') { for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = i * sx, y = j * sy, A = x + sx, B = y + sy, u = [avg(i, j, (a, b) => a + b < k - 1), avg(i, j, (a, b) => a + b > k - 1)], v = [avg(i, j, (a, b) => a > b), avg(i, j, (a, b) => a < b)], d = q => hypot(q[0][0] - q[1][0], q[0][1] - q[1][1], q[0][2] - q[1][2]), f = d(u) > d(v), q = (f ? u : v).map(c => near(lab(c), L)); if (q[0] === q[1]) add(sq(x, y, sx, sy), q[0], 0, 's' + q[0]); else if (f) { add([x, y, A, y, x, B], q[0], 0, 's' + q[0]); add([A, y, A, B, x, B], q[1], 0, 's' + q[1]); } else { add([x, y, A, y, A, B], q[0], 0, 's' + q[0]); add([x, y, A, B, x, B], q[1], 0, 's' + q[1]); } } return; }
    if (S === 'Tufted dots') { add(sq(0, 0, w, h), 0, -.35, 'g'); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const c = avg(i, j, () => 1), q = near(lab(c), L); add(disc((i + .5) * sx, (j + .5) * sy, sx * .5, 14, sy * .5), q, (hash(i, j, 1) - .5) * .12, 'd' + q); } return; }
    if (S === 'Engraved lines') { add(sq(0, 0, w, h), 0, 0, 'g'); for (let j = 0; j < ny; j++) { const A = [], B = []; for (let i = 0; i < nx; i++) { const t = (1 - lum(avg(i, j, () => 1))) * .5, y = (j + .5) * sy, x = (i + .5) * sx; if (!i) { A.push(0, y - t * sy); B.push(0, y + t * sy); } A.push(x, y - t * sy); B.push(x, y + t * sy); if (i === nx - 1) { A.push(w, y - t * sy); B.push(w, y + t * sy); } } add([...A, ...back(B)], 1 + j % 1, 0, 'e'); } return; }
    add(sq(0, 0, w, h), 0, -.5, 'g'); const a = sx, b = a / sqrt(3), rows = ceil(h / (b * 1.5)) + 1; for (let j = -1; j <= rows + 1; j++) for (let i = -1; i <= nx; i++) { const x = (i + (mod(j, 2) ? 1 : .5)) * a, y = j * 1.5 * b, I = clamp(floor(x / w * nx), 0, nx - 1), J = clamp(floor(y / h * ny), 0, ny - 1), q = near(lab(avg(I, J, () => 1)), L), v = [0, 1, 2, 3, 4, 5].map(z => [x + sin(z * PI / 3) * b, y - cos(z * PI / 3) * b]), C = [x, y]; add([C, v[5], v[0], v[1]].flat(), q, .16, 't' + q); add([C, v[3], v[4], v[5]].flat(), q, -.12, 'l' + q); add([C, v[1], v[2], v[3]].flat(), q, -.36, 'r' + q); }
  }

  /* ---------- from recipe to shapes ---------- */
  function make(R, img) {
    const ar = SHAPES[R.shape], W = ar >= 1 ? ar : 1, H = ar >= 1 ? 1 : 1 / ar, out = [], K = KINDS[R.kind], s = 1 / R.n, sym = K.sym ? R.sym : 'none'; let id = 0;
    const put = f => { id = 0; const g = (p, c, z = 0, m = '', same) => { const k = same === undefined ? id++ : 'c' + same; f(p, c, z, m, k); }; return g; };
    const store = (p, c, z, m, k) => { const q = R.paint['i' + k], r = R.paint['m' + m]; out.push({ p, c: q ?? r ?? c, z, m, k }); };
    if (R.kind === 'photo') { if (img && R.set !== 'As it is') photo(R, img, W, H, put(store)); return { w: W, h: H, shapes: out, tile: false }; }
    const cx = sym === 'mirror' || sym === 'four' || sym === 'turn', cy = sym === 'four' || sym === 'turn', w = cx ? W / 2 : W, h = cy ? H / 2 : H, T = [];
    if (sym === 'turn' && ar === 1) T.push(p => p, p => p.map((_, i) => i % 2 ? p[i - 1] : 1 - p[i + 1]), p => p.map((v, i) => 1 - v), p => p.map((_, i) => i % 2 ? 1 - p[i - 1] : p[i + 1]));
    else if (sym === 'turn') T.push(p => p, p => p.map((v, i) => i % 2 ? v : W - v), p => p.map((v, i) => (i % 2 ? H : W) - v), p => p.map((v, i) => i % 2 ? H - v : v));
    else { T.push(p => p); if (cx) T.push(p => p.map((v, i) => i % 2 ? v : W - v)); if (cy) T.push(p => p.map((v, i) => i % 2 ? H - v : v), p => p.map((v, i) => (i % 2 ? H : W) - v)); }
    const base = []; MAKE[R.kind](R, w, h, s, put((...a) => base.push(a))); T.forEach((t, z) => { out.part ??= []; for (const [p, ...r] of base) store(t(p), ...r); });
    return { w: W, h: H, shapes: out, tile: !!K.tile, parts: T.length > 1 ? { n: base.length, w, h, W, H, ar, sym, t: T } : null };
  }
  const shade = (h, z) => z ? hex(rgb(h).map(v => z > 0 ? lerp(v, 255, z) : v * (1 + z))) : h;
  const path = (g, p) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); };

  /* surfaces: small seamless tiles of light and shadow laid over the flat colour */
  const TX = new Map();
  function surface(kind, u) { const key = kind + u; if (TX.has(key)) return TX.get(key); const n = kind === 'print' ? 256 : u * 8, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), rnd = RNG(5); g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
    if (kind === 'tufted') { for (let j = -1; j < 9; j++) for (let i = -1; i < 9; i++) { const I = mod(i, 8), J = mod(j, 8), x = (i + .5 + (mod(j, 2) ? .5 : 0) + (hash(I, J, 1) - .5) * .3) * u, y = (j + .5 + (hash(I, J, 2) - .5) * .3) * u, q = g.createRadialGradient(x - u * .15, y - u * .18, u * .05, x, y, u * .66); q.addColorStop(0, '#d8d8d8'); q.addColorStop(.55, '#8c8c8c'); q.addColorStop(1, '#2e2e2e00'); g.fillStyle = '#303030'; g.beginPath(); g.arc(x, y, u * .6, 0, TAU); g.globalAlpha = .35; g.fill(); g.globalAlpha = 1; g.fillStyle = q; g.beginPath(); g.arc(x, y, u * .62, 0, TAU); g.fill(); } }
    else if (kind === 'woven') { for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const v = (i + j) % 2, x = i * u, y = j * u, q = v ? g.createLinearGradient(x, y, x + u, y) : g.createLinearGradient(x, y, x, y + u); q.addColorStop(0, '#3c3c3c'); q.addColorStop(.35, v ? '#a8a8a8' : '#949494'); q.addColorStop(1, '#4a4a4a'); g.fillStyle = q; g.fillRect(x, y, u, u); } }
    else { const im = g.getImageData(0, 0, n, n); for (let i = 0; i < im.data.length; i += 4) { const v = 128 + (rnd() - .5) * 60 + (rnd() < .025 ? 90 : 0); im.data[i] = im.data[i + 1] = im.data[i + 2] = v; } g.putImageData(im, 0, 0); }
    TX.set(key, c); return c; }

  /* draw at any size. sx, sy let a wide picture be squeezed into a square texture */
  function draw(cv, R, img, W, H, art = make(R, img)) {
    cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.fillStyle = R.pal[0]; g.fillRect(0, 0, W, H); const kx = W / art.w, ky = H / art.h, u = min(kx, ky);
    if (R.kind === 'photo' && R.set === 'As it is') { if (img) { const ar = art.w / art.h, ia = img.width / img.height, k = ar > ia ? 1 : ar / ia, q = ar > ia ? ia / ar : 1; g.filter = `contrast(${lerp(.6, 1.4, R.wt / 100)})`; g.imageSmoothingQuality = 'high'; g.drawImage(img, img.width * (1 - k) / 2, img.height * (1 - q) / 2, img.width * k, img.height * q, 0, 0, W, H); g.filter = 'none'; } }
    const f = R.fa / 100, off = R.fin === 'print' ? u * .006 * f : 0, cols = new Map(), C = (c, z) => { const k = c + '/' + z; let v = cols.get(k); if (!v) cols.set(k, v = shade(R.pal[c], z)); return v; };
    const run = (a, b) => { for (let i = a; i < b; i++) { const s = art.shapes[i]; path(g, s.p); g.fillStyle = g.strokeStyle = C(s.c, s.z); g.fill(); g.lineWidth = .7 / u; g.lineJoin = 'round'; g.stroke(); } };
    const P = art.parts, all = dx => { if (!P) return run(0, art.shapes.length); for (let q = 0; q < P.t.length; q++) { g.save(); path(g, P.t[q](sq(-dx, -dx, P.w + dx, P.h + dx))); g.clip(); run(q * P.n, (q + 1) * P.n); g.restore(); } };
    g.save(); g.scale(kx, ky); all(.4 / u);
    if (off) { g.globalCompositeOperation = 'multiply'; g.globalAlpha = .28; g.translate(off, off * .7); all(0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.translate(-off, -off * .7); }
    if (R.fin === 'stitched') { g.setLineDash([.011, .008]); g.lineWidth = .0028 + .003 * f; g.lineCap = 'round'; const inset = .008 + .012 * f; for (const s of art.shapes) { const [x, y] = centre(s.p), r = sqrt(area(s.p)); if (r < .035) continue; const k = 1 - inset / r * 2.2; path(g, s.p.map((v, i) => i % 2 ? y + (v - y) * k : x + (v - x) * k)); const L = lab(rgb(C(s.c, s.z)))[0]; g.strokeStyle = L > 55 ? 'rgba(0,0,0,.5)' : 'rgba(255,255,255,.7)'; g.stroke(); } g.setLineDash([]); }
    g.restore();
    if (R.fin === 'tufted' || R.fin === 'woven' || R.fin === 'print' || R.fin === 'stitched') { const q = R.fin === 'stitched' ? 'woven' : R.fin, t = surface(q, max(3, round(u / (R.fin === 'tufted' ? lerp(150, 60, f) : R.fin === 'stitched' ? 420 : lerp(260, 110, f))))); g.globalCompositeOperation = R.fin === 'tufted' ? 'hard-light' : 'overlay'; g.globalAlpha = R.fin === 'tufted' ? .62 : R.fin === 'stitched' ? .22 : .3 + .5 * f; g.fillStyle = g.createPattern(t, 'repeat'); g.fillRect(0, 0, W, H); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
    return art;
  }
  function hit(art, x, y) { for (let i = art.shapes.length - 1; i >= 0; i--) { const p = art.shapes[i].p; let c = false; for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2) if (p[a + 1] > y !== p[b + 1] > y && x < (p[b] - p[a]) * (y - p[a + 1]) / (p[b + 1] - p[a + 1]) + p[a]) c = !c; if (c) return art.shapes[i]; } return null; }
  function svg(R, img) { const a = make(R, img), k = 1000, f = v => +(v * k).toFixed(1); return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(a.w)} ${f(a.h)}" width="${f(a.w)}" height="${f(a.h)}"><rect width="100%" height="100%" fill="${R.pal[0]}"/>` + a.shapes.map(s => { let d = `M${f(s.p[0])} ${f(s.p[1])}`; for (let i = 2; i < s.p.length; i += 2) d += `L${f(s.p[i])} ${f(s.p[i + 1])}`; const c = shade(R.pal[s.c], s.z); return `<path d="${d}Z" fill="${c}" stroke="${c}" stroke-width=".6"/>`; }).join('') + '</svg>'; }
  return { PALETTES, KINDS, SHAPES, FINISH, fresh, fix, make, draw, hit, svg, colours, hash, RNG };
})();
