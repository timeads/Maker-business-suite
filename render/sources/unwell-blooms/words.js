/* What both pages that show a bloom need beside the engine: its words, and what it does on a hit. */
self.BloomWords = (() => {
const { SHAPES } = Blooms, keys = Object.keys(SHAPES);
/* ---------- the words on the picture: only what the engine measured ---------- */
const strip = document.createElement('canvas'), ink = strip.getContext('2d');
const RATIOS = []; for (let q = 2; q < 9; q++) for (let p = 1; p < q; p++) if (!RATIOS.some(r => Math.abs(r[0] / r[1] - p / q) < 1e-9)) RATIOS.push([p, q]);
function ratio([a, b]) { if (!a || !b) return ''; const x = Math.min(a, b) / Math.max(a, b), r = RATIOS.reduce((m, r) => Math.abs(r[0] / r[1] - x) < Math.abs(m[0] / m[1] - x) ? r : m); return Math.abs(r[0] / r[1] - x) < .012 ? `, ${r[0]} to ${r[1]}` : ''; }
function caption(b, w) {
  const f = b.facts(), u = w / 1080, H = Math.round(132 * u), key = [f.name, f.stage, f.open, f.hertz.map(Math.round), w].join(); if (key === caption.was) return; caption.was = key;
  strip.width = w; strip.height = H; ink.clearRect(0, 0, w, H); ink.fillStyle = '#fff'; ink.textBaseline = 'alphabetic'; const font = (wt, s) => ink.font = `${wt} ${s * u}px "Familjen Grotesk","Liberation Sans",sans-serif`;
  font(700, 76); ink.fillText(f.name, 0, 92 * u); const x = Math.max(560 * u, ink.measureText(f.name).width + 36 * u); font(500, 25); const hz = f.hertz.slice(0, 2), n = v => Math.round(v).toLocaleString('en-US');
  const lines = [f.flower ? (f.stage === 'in bloom' ? 'In bloom' : f.stage === 'folding' ? 'Folding up' : 'Opening') : f.about, f.flower ? `${n(f.open)} of ${n(f.florets)} florets open` : `${n(f.points)} points`, hz.length ? `Loudest: ${hz.map(v => n(v) + ' Hz').join(' and ')}${f.flower ? '' : ratio(hz)}` : 'Listening'];
  lines.forEach((t, i) => ink.fillText(t[0].toUpperCase() + t.slice(1), x, (38 + i * 34) * u)); b.wordsNew = true;
}
/* bursts of looseness on the hits, for "Shatter on hits" */
let burst = 0, seen = 0; const shatter = (b, dt, on, base) => { const e = b.ear; if (on && e.count !== seen && e.hits[0]?.power > .4 && burst < .16) burst = .3 + .4 * e.hits[0].power; seen = e.count; burst *= Math.exp(-dt * 2.2); b.scatter = base + burst; };
const pairUp = (from, rnd) => { const kind = !!SHAPES[from].flower, other = keys.filter(k => k !== from && !!SHAPES[k].flower !== kind); return other[Math.floor(rnd() * other.length)]; };
return { strip, caption, shatter, pairUp };
})();
