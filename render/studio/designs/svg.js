/* Reads an SVG file: as a picture, and as the separate shapes it is made of.

     const text = Svg.clean(fileText);              // null when it isn't one; nothing in it can run or load anything
     const { W, H, parts } = Svg.shapes(text);      // longest side 1. A part: { pts: [[x, y], …], color, line }
     const canvas = await Svg.draw(text, 900);      // longest side 900

   Curves, circles, rectangles, lines, groups, `use`, and colors set by a style sheet inside
   the file all become plain outlines. A hole is joined to the shape round it by a seam, and
   a drawn line becomes a thin shape of its own. Words and photos inside a file show in the
   picture, but are not shapes. */
self.Svg = (() => {
const NS = 'http://www.w3.org/2000/svg', XL = 'http://www.w3.org/1999/xlink', MOST = 600, DOTS = 260, TAU = Math.PI * 2;
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; }, nums = s => (String(s || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || []).map(Number), name = e => e.localName;
const parse = t => { const d = new DOMParser().parseFromString(t, 'image/svg+xml'), s = d.documentElement; return s && name(s) === 'svg' && s.namespaceURI === NS && !d.querySelector('parsererror') ? s : null; };
const view = s => { const v = nums(s.getAttribute('viewBox')); if (v.length === 4 && v[2] > 0 && v[3] > 0) return v; const w = /%/.test(s.getAttribute('width') || '') ? 0 : num(s.getAttribute('width')), h = /%/.test(s.getAttribute('height') || '') ? 0 : num(s.getAttribute('height')); return w > 0 && h > 0 ? [0, 0, w, h] : null; };
const local = v => /^\s*(#|data:image\/(png|jpe?g|gif|webp))/i.test(v), calm = t => t.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!#|data:image\/(?:png|jpe?g|gif|webp)|data:font)[^)]*\)/gi, 'none');

function clean(text) {
  text = String(text); const at = text.search(/<svg[\s>]|<\w+:svg[\s>]/i); if (at < 0 || text.length > 12e6) return null;
  /* some programs leave words of their own in front, which another reader has no use for */
  const s = parse(text) || parse(text.slice(at)) || parse(text.slice(at).replace(/^<svg(?![^>]*xmlns=)/i, `<svg xmlns="${NS}"`).replace(/&(?!#|amp;|lt;|gt;|quot;|apos;)\w+;/g, '')); if (!s) return null;
  for (const e of [...s.querySelectorAll('*')]) if (/^(script|foreignObject|iframe|audio|video|animate\w*|set|handler)$/i.test(name(e))) e.remove();
  for (const e of [s, ...s.querySelectorAll('*')]) { for (const a of [...e.attributes]) if (/^on/i.test(a.name) || (/(^|:)(href|src)$/i.test(a.name) && !local(a.value))) e.removeAttributeNode(a); else if (/url\(|@import/i.test(a.value)) a.value = calm(a.value); if (name(e) === 'style') e.textContent = calm(e.textContent); }
  let v = view(s); if (!v) { const P = walk(s, [0, 0, 1, 1]).flatMap(p => p.pts); if (!P.length) return null; const b = box(P); v = [b.x, b.y, b.w || 1, b.h || 1]; }
  const k = 1600 / Math.max(v[2], v[3]); s.setAttribute('viewBox', v.map(n => +n.toFixed(5)).join(' ')); s.setAttribute('width', Math.max(1, Math.round(v[2] * k))); s.setAttribute('height', Math.max(1, Math.round(v[3] * k))); s.removeAttribute('preserveAspectRatio');
  return new XMLSerializer().serializeToString(s);
}

/* ---------- plain geometry ---------- */
const box = p => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [x, y] of p) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; } return { x: a, y: b, w: c - a, h: d - b }; };
const area = p => { let a = 0; for (let i = 0; i < p.length; i++) { const [x, y] = p[i], [u, v] = p[(i + 1) % p.length]; a += x * v - u * y; } return a / 2; };
const within = ([x, y], p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [a, b] = p[i], [u, v] = p[j]; if (b > y !== v > y && x < (u - a) * (y - b) / (v - b) + a) c = !c; } return c; };
const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]], at = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function matrix(t) { let m = [1, 0, 0, 1, 0, 0]; for (const [, k, a] of String(t || '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) { const n = nums(a), r = (n[0] || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); m = times(m, k === 'matrix' && n.length === 6 ? n : k === 'translate' ? [1, 0, 0, 1, n[0] || 0, n[1] || 0] : k === 'scale' ? [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0] : k === 'rotate' ? times(times([1, 0, 0, 1, n[1] || 0, n[2] || 0], [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -(n[1] || 0), -(n[2] || 0)]) : k === 'skewX' ? [1, 0, Math.tan(r), 1, 0, 0] : k === 'skewY' ? [1, Math.tan(r), 0, 1, 0, 0] : [1, 0, 0, 1, 0, 0]); } return m; }
/* fewer points, and the corners stay where they are */
function thin(p, eps) { if (p.length < 4) return p; const keep = new Uint8Array(p.length), todo = [[0, p.length - 1]]; keep[0] = keep[p.length - 1] = 1; while (todo.length) { const [i, j] = todo.pop(), [ax, ay] = p[i], [bx, by] = p[j], l = Math.hypot(bx - ax, by - ay); let far = 0, k = 0; for (let n = i + 1; n < j; n++) { const d = l ? Math.abs((p[n][0] - ax) * (by - ay) - (p[n][1] - ay) * (bx - ax)) / l : Math.hypot(p[n][0] - ax, p[n][1] - ay); if (d > far) { far = d; k = n; } } if (far > eps) { keep[k] = 1; todo.push([i, k], [k, j]); } } return p.filter((_, i) => keep[i]); }
const few = (p, size) => { let e = size * .0006, q = thin(p, e); while (q.length > DOTS) q = thin(q, (e *= 1.7)); return q; };

/* the `d` of a path, as lines: [{ p: points, shut }] */
function trace(d) {
  const T = String(d).match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [], out = []; let i = 0, c = '', x = 0, y = 0, sx = 0, sy = 0, px = 0, py = 0, was = '', now = null;
  /* an arc's two flags may be run together with what follows them */
  const more = () => i < T.length && !/^[a-zA-Z]$/.test(T[i]), n = () => (more() ? +T[i++] : NaN), flag = () => { const t = T[i]; if (t === undefined) return 0; if (t.length > 1 && /^[01]/.test(t)) { T[i] = t.slice(1); return +t[0]; } i++; return +t; };
  const open = () => { if (!now) { now = { p: [[x, y]], shut: false }; out.push(now); } return now.p; }, to = (u, v) => { open().push([u, v]); x = u; y = v; };
  const bend = (pts, steps) => { const [a, b, e, f] = pts; for (let k = 1; k <= steps; k++) { const t = k / steps, s = 1 - t; open().push(f ? [s * s * s * a[0] + 3 * s * s * t * b[0] + 3 * s * t * t * e[0] + t * t * t * f[0], s * s * s * a[1] + 3 * s * s * t * b[1] + 3 * s * t * t * e[1] + t * t * t * f[1]] : [s * s * a[0] + 2 * s * t * b[0] + t * t * e[0], s * s * a[1] + 2 * s * t * b[1] + t * t * e[1]]); } [x, y] = pts[pts.length - 1]; };
  while (i < T.length) {
    if (!more()) c = T[i++]; else if (c === 'M') c = 'L'; else if (c === 'm') c = 'l'; else if (/^z?$/i.test(c)) break;
    const C = c.toUpperCase(), r = c !== C, ox = r ? x : 0, oy = r ? y : 0;
    if (C === 'Z') { if (now) now.shut = true; now = null; x = sx; y = sy; was = C; continue; }
    if (!more()) { if (!/[MLHVCSQTA]/.test(C)) { c = ''; } continue; }
    if (C === 'M') { x = ox + n(); y = oy + n(); sx = x; sy = y; now = null; if (Number.isFinite(x + y)) open(); }
    else if (C === 'L') to(ox + n(), oy + n()); else if (C === 'H') to(ox + n(), y); else if (C === 'V') to(x, oy + n());
    else if (C === 'C' || C === 'S') { const a = [x, y], b = C === 'C' ? [ox + n(), oy + n()] : /[CS]/.test(was) ? [2 * x - px, 2 * y - py] : [x, y], e = [ox + n(), oy + n()], f = [ox + n(), oy + n()]; bend([a, b, e, f], 20); [px, py] = e; }
    else if (C === 'Q' || C === 'T') { const a = [x, y], b = C === 'Q' ? [ox + n(), oy + n()] : /[QT]/.test(was) ? [2 * x - px, 2 * y - py] : [x, y], e = [ox + n(), oy + n()]; bend([a, b, e], 16); [px, py] = b; }
    else if (C === 'A') {
      let rx = Math.abs(n()), ry = Math.abs(n()); const v = n() * Math.PI / 180, big = flag(), way = flag(), u = ox + n(), w = oy + n(); if (!rx || !ry) { to(u, w); was = C; continue; }
      const co = Math.cos(v), si = Math.sin(v), dx = (x - u) / 2, dy = (y - w) / 2, a = co * dx + si * dy, b = -si * dx + co * dy, l = a * a / (rx * rx) + b * b / (ry * ry); if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
      const q = (big === way ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * b * b - ry * ry * a * a) / (rx * rx * b * b + ry * ry * a * a || 1))), e = q * rx * b / ry, f = -q * ry * a / rx, cx = co * e - si * f + (x + u) / 2, cy = si * e + co * f + (y + w) / 2, t0 = Math.atan2((b - f) / ry, (a - e) / rx); let dt = Math.atan2((-b - f) / ry, (-a - e) / rx) - t0; if (way && dt < 0) dt += TAU; if (!way && dt > 0) dt -= TAU;
      const m = Math.max(2, Math.ceil(Math.abs(dt) / TAU * 64)); for (let k = 1; k <= m; k++) { const t = t0 + dt * k / m, X = rx * Math.cos(t), Y = ry * Math.sin(t); open().push([cx + co * X - si * Y, cy + si * X + co * Y]); } x = u; y = w;
    } else break;
    was = C;
  }
  return out.map(l => ({ p: l.p.filter(q => Number.isFinite(q[0] + q[1])), shut: l.shut })).filter(l => l.p.length > 1);
}
const round = (cx, cy, rx, ry) => [{ shut: true, p: Array.from({ length: 64 }, (_, i) => [cx + Math.cos(i / 64 * TAU) * rx, cy + Math.sin(i / 64 * TAU) * ry]) }];
function lines(e) {
  const g = (k, d = 0) => num(e.getAttribute(k), d);
  switch (name(e)) {
    case 'path': return trace(e.getAttribute('d') || '');
    case 'polygon': case 'polyline': { const n = nums(e.getAttribute('points')), p = []; for (let i = 0; i + 1 < n.length; i += 2) p.push([n[i], n[i + 1]]); return p.length > 1 ? [{ p, shut: name(e) === 'polygon' }] : []; }
    case 'line': return [{ p: [[g('x1'), g('y1')], [g('x2'), g('y2')]], shut: false }];
    case 'circle': return g('r') > 0 ? round(g('cx'), g('cy'), g('r'), g('r')) : [];
    case 'ellipse': return g('rx') > 0 && g('ry') > 0 ? round(g('cx'), g('cy'), g('rx'), g('ry')) : [];
    case 'rect': { const x = g('x'), y = g('y'), full = k => /%/.test(e.getAttribute(k) || ''), v = full('width') || full('height') ? view(e.ownerSVGElement || e) || [0, 0, 1, 1] : null, w = full('width') ? g('width') / 100 * v[2] : g('width'), h = full('height') ? g('height') / 100 * v[3] : g('height'), a = Math.min(w / 2, g('rx', g('ry'))), b = Math.min(h / 2, g('ry', g('rx'))); if (!(w > 0 && h > 0)) return [];
      if (!(a > 0 && b > 0)) return [{ shut: true, p: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] }]; const p = []; for (const [cx, cy, t] of [[x + w - a, y + b, -TAU / 4], [x + w - a, y + h - b, 0], [x + a, y + h - b, TAU / 4], [x + a, y + b, TAU / 2]]) for (let k = 0; k <= 8; k++) p.push([cx + Math.cos(t + k / 8 * TAU / 4) * a, cy + Math.sin(t + k / 8 * TAU / 4) * b]); return [{ shut: true, p }]; }
  }
  return [];
}
/* holes: each is joined to the shape round it, there and back along one line */
function joined(L, odd) {
  const R = L.filter(p => p.length > 2).map(p => ({ p, a: area(p), in: 0, up: null, holes: [] })).filter(r => r.a).sort((a, b) => Math.abs(b.a) - Math.abs(a.a)); if (R.length < 2 || R.length > 400) return R.map(r => r.p);
  R.forEach((r, i) => { for (let j = i; j--;) if (within(r.p[0], R[j].p) && within(r.p[r.p.length >> 1], R[j].p)) { r.up = R[j]; r.in = R[j].in + 1; break; } });
  const out = []; for (const r of R) { let host = r.up; const hole = host && (odd ? r.in % 2 === 1 : Math.sign(r.a) !== Math.sign(host.a) && !host.hole); if (hole) { r.hole = true; host.holes.push(r); } else { /* the same way round as what it lies in: nothing to see */ if (host && !odd && !host.hole) continue; out.push(r); } }
  return out.map(r => { let p = r.p; for (const h of r.holes) { const q = Math.sign(h.a) === Math.sign(r.a) ? [...h.p].reverse() : h.p; let I = 0, J = 0, least = Infinity; const si = Math.max(1, p.length >> 7), sj = Math.max(1, q.length >> 6); for (let i = 0; i < p.length; i += si) for (let j = 0; j < q.length; j += sj) { const d = (p[i][0] - q[j][0]) ** 2 + (p[i][1] - q[j][1]) ** 2; if (d < least) { least = d; I = i; J = j; } } p = [...p.slice(0, I + 1), ...q.slice(J), ...q.slice(0, J + 1), ...p.slice(I)]; } return p; });
}
/* a drawn line, as the thin shape it covers */
function band(p, shut, w) {
  p = p.filter((q, i) => !i || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > w * .02); if (shut && p.length > 2 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < w * .02) p.pop(); const n = p.length; if (n < 2) return null; if (n < 3) shut = false;
  const l = [], r = []; for (let i = 0; i < n; i++) { const a = p[i ? i - 1 : shut ? n - 1 : 0], b = p[i], c = p[i < n - 1 ? i + 1 : shut ? 0 : n - 1], u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], U = Math.hypot(...u), V = Math.hypot(...v), m = [U ? u[0] / U : v[0] / (V || 1), U ? u[1] / U : v[1] / (V || 1)], o = [V ? v[0] / V : m[0], V ? v[1] / V : m[1]], t = [m[0] + o[0], m[1] + o[1]], T = Math.hypot(...t) || 1, k = w / Math.max(.45, T / 2), x = -t[1] / T * k, y = t[0] / T * k; l.push([b[0] + x, b[1] + y]); r.push([b[0] - x, b[1] - y]); }
  return shut ? [...l, l[0], r[0], ...r.slice(1).reverse(), r[0]] : [...l, ...r.reverse()];
}

/* ---------- color ---------- */
let pen = null; const named = new Map();
const hex = c => { c = c.trim(); if (!named.has(c)) { pen ||= document.createElement('canvas').getContext('2d'); pen.fillStyle = '#010203'; pen.fillStyle = c; let v = pen.fillStyle; if (v === '#010203' && !/^#010203$/i.test(c)) v = ''; const m = /^rgba\(([^)]+)\)$/.exec(v); if (m) { const n = nums(m[1]); v = n[3] < .05 ? 'none' : '#' + n.slice(0, 3).map(x => Math.round(x).toString(16).padStart(2, '0')).join(''); } named.set(c, v); } return named.get(c); };

/* every shape in the file, in its own units */
const SHOWN = ['fill', 'stroke', 'stroke-width', 'fill-rule', 'color', 'visibility'], SKIP = /^(defs|clipPath|mask|symbol|pattern|marker|filter|style|title|desc|metadata|linearGradient|radialGradient|text|image)$/;
function walk(root, V) {
  const out = [], rules = []; for (const s of root.querySelectorAll('style')) for (const [, pick, body] of s.textContent.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const q of pick.split(',')) if (q.trim() && !/[@:]/.test(q)) rules.push([q.trim(), said(body)]);
  function said(t) { const o = {}; for (const b of String(t || '').split(';')) { const i = b.indexOf(':'); if (i > 0) o[b.slice(0, i).trim().toLowerCase()] = b.slice(i + 1).replace(/!important/i, '').trim(); } return o; }
  const find = h => { const id = /#([^)'"\s]+)/.exec(h || '')?.[1]; try { return id ? root.querySelector('#' + CSS.escape(id)) : null; } catch (e) { return null; } }, href = e => e.getAttribute('href') || e.getAttributeNS(XL, 'href');
  const style = e => { const o = {}; for (const k of [...SHOWN, 'display', 'opacity', 'fill-opacity', 'stroke-opacity', 'stop-color', 'transform']) { const v = k !== 'transform' && e.getAttribute(k); if (v) o[k] = v; } for (const [q, b] of rules) try { if (e.matches(q)) Object.assign(o, b); } catch (x) {} return Object.assign(o, said(e.getAttribute('style'))); };
  const paint = (v, s) => { if (!v || v === 'none' || v === 'transparent') return 'none'; if (/^currentcolor$/i.test(v)) return hex(s.color || '#000') || '#000000'; if (/^url\(/.test(v)) { let g = find(v), stop = null; for (let n = 0; g && n < 5; n++) { stop = g.querySelector('stop'); if (stop) break; const inner = [...g.querySelectorAll('[fill]')].map(x => hex(x.getAttribute('fill'))).find(x => x && x !== 'none'); if (inner) return inner; g = find(href(g)); } if (stop) { const S = [...stop.parentNode.querySelectorAll('stop')], t = style(S[S.length >> 1]); return hex(t['stop-color'] || '#000') || ''; } return ''; } return hex(v); };
  const size = Math.max(V[2], V[3]), seen = [];
  function go(e, m, up) {
    if (out.length > 6000 || e.nodeType !== 1 || SKIP.test(name(e))) return; const own = style(e); if (own.display === 'none' || num(own.opacity, 1) < .05) return; const s = { ...up }; for (const k of SHOWN) if (own[k] && own[k] !== 'inherit') s[k] = own[k];
    const t = e.getAttribute('transform'); if (t) m = times(m, matrix(t)); else if (own.transform && !/%/.test(own.transform)) m = times(m, matrix(own.transform.replace(/deg|px/g, '')));
    if (name(e) === 'use') { const o = find(href(e)); if (!o || seen.includes(o) || seen.length > 8) return; seen.push(o); const n = times(m, [1, 0, 0, 1, num(e.getAttribute('x')), num(e.getAttribute('y'))]); if (name(o) === 'symbol') for (const c of o.children) go(c, n, s); else go(o, n, s); seen.pop(); return; }
    if (name(e) === 'svg' && e !== root) { const v = view(e) || V, w = num(e.getAttribute('width'), v[2]), h = num(e.getAttribute('height'), v[3]); let a = w / v[2], b = h / v[3], x = num(e.getAttribute('x')), y = num(e.getAttribute('y')); if (!/none/.test(e.getAttribute('preserveAspectRatio') || '')) { const k = Math.min(a, b); x += (w - v[2] * k) / 2; y += (h - v[3] * k) / 2; a = b = k; } m = times(m, [a, 0, 0, b, x - v[0] * a, y - v[1] * b]); }
    if (/^(svg|g|a|switch)$/.test(name(e))) { for (const c of e.children) go(c, m, s); return; }
    const L = lines(e); if (!L.length || s.visibility === 'hidden') return; const P = L.map(l => ({ p: l.p.map(q => at(m, q)), shut: l.shut })), fill = num(own['fill-opacity'], 1) < .05 || name(e) === 'line' ? 'none' : paint(s.fill || '#000', s), ink = num(own['stroke-opacity'], 1) < .05 ? 'none' : paint(s.stroke, s);
    if (fill !== 'none') for (const p of joined(P.map(l => l.p), s['fill-rule'] === 'evenodd')) out.push({ pts: p, color: fill });
    const w = num(s['stroke-width'], 1) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) / 2; if (ink !== 'none' && w > 0 && (fill === 'none' || (w > size * .0015 && ink !== fill))) for (const l of P) { const p = band(thin(l.p, size * .0006), l.shut, Math.max(w, size * .0012)); if (p) out.push({ pts: p, color: ink, line: true }); }
  }
  go(root, [1, 0, 0, 1, 0, 0], {}); return out;
}
function shapes(text) {
  const s = parse(text); if (!s) return null; const v = view(s) || [0, 0, 1, 1], size = Math.max(v[2], v[3]), W = v[2] / size, H = v[3] / size; let L = walk(s, v).map(p => ({ ...p, pts: few(p.pts, size).map(([x, y]) => [Math.round((x - v[0]) / size * 1e4) / 1e4, Math.round((y - v[1]) / size * 1e4) / 1e4]) })).filter(p => p.pts.length > 2);
  /* what lies wholly off the sheet isn't in the picture, and specks are left out of a very busy one */
  L = L.map(p => ({ ...p, b: box(p.pts) })).filter(({ b }) => b.x < W && b.y < H && b.x + b.w > 0 && b.y + b.h > 0 && Math.max(b.w, b.h) > .002); if (L.length > MOST) { const big = [...L].sort((a, b) => b.b.w * b.b.h - a.b.w * a.b.h).slice(0, MOST), keep = new Set(big); L = L.filter(p => keep.has(p)); }
  return { W, H, parts: L.map(({ pts, color, line }) => ({ pts, color: color === 'none' ? '' : color, line: !!line })) };
}
async function draw(text, most = 900) {
  const s = parse(text), v = s && view(s); if (!v) throw Error('no picture'); const k = most / Math.max(v[2], v[3]), w = Math.max(1, Math.round(v[2] * k)), h = Math.max(1, Math.round(v[3] * k)); s.setAttribute('width', w); s.setAttribute('height', h);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(s)], { type: 'image/svg+xml' })), i = new Image(); try { i.src = url; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); c.getContext('2d').drawImage(i, 0, 0, w, h); return c; } finally { URL.revokeObjectURL(url); }
}
return { clean, shapes, draw, box, area };
})();
