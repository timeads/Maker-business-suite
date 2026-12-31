/* What a picture hears: how much low, middle and high there is (0 to 1, against
   the loudest lately), hits, and the newest stretch of the wave. Shared by the
   archive and the systems. */
{
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/* ---------- what it hears ---------- */
self.Ear = class Ear {
  constructor() { this.low = this.mid = this.high = this.level = 0; this.hit = 0; this.count = 0; this.power = 0; this.since = 9; this.quiet = 0; this.top = [.02, .01, .006]; this.was = 0; this.wave = new Float32Array(512); this.re = new Float32Array(2048); this.im = new Float32Array(2048); }
  hear(L, R, sr, dt) {
    const n = 2048, o = L.length - n, re = this.re, im = this.im; let e = 0; for (let i = 0; i < n; i++) { const x = (L[o + i] + R[o + i]) / 2; e += x * x; re[i] = x * (.5 - .5 * Math.cos((TAU * i) / n)); im[i] = 0; }
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (let s = 2; s <= n; s <<= 1) { const a = -TAU / s, cr = Math.cos(a), ci = Math.sin(a); for (let i = 0; i < n; i += s) { let wr = 1, wi = 0; for (let k = 0; k < s / 2; k++) { const p = i + k, z = p + s / 2, xr = re[z] * wr - im[z] * wi, xi = re[z] * wi + im[z] * wr; re[z] = re[p] - xr; im[z] = im[p] - xi; re[p] += xr; im[p] += xi; const t = wr * cr - wi * ci; wi = wr * ci + wi * cr; wr = t; } } }
    const band = (a, b) => { let s = 0; for (let k = Math.max(1, Math.round((a * n) / sr)); k <= (b * n) / sr; k++) s += re[k] * re[k] + im[k] * im[k]; return Math.sqrt(s) / n; }, now = [band(25, 170), band(170, 1500), band(1500, 9000)];
    const v = now.map((x, i) => { this.top[i] = Math.max(x, this.top[i] * Math.exp(-dt * .12), .0015); return clamp(x / this.top[i]); }), go = (a, b) => a + (b - a) * (1 - Math.exp(-dt * (b > a ? 26 : 6)));
    this.low = go(this.low, v[0]); this.mid = go(this.mid, v[1]); this.high = go(this.high, v[2]); this.level = go(this.level, clamp(Math.sqrt(e / n) * 3.2)); this.quiet = e / n < 1e-7 ? this.quiet + dt : 0;
    const flux = v[0] * .6 + v[1] * .25 + v[2] * .35, rise = flux - this.was; this.was += (flux - this.was) * (1 - Math.exp(-dt * 14)); this.since += dt; if (rise > .16 && this.since > .11 && this.quiet === 0) { this.since = 0; this.count++; this.power = clamp(rise * 1.7); this.hit = this.power; } this.hit *= Math.exp(-dt * 7);
    const peak = Math.max(.06, ...[0, 300, 700, 1100, 1500, 1900].map(i => Math.abs(L[o + i]))); for (let i = 0; i < 512; i++) this.wave[i] = clamp(L[o + i * 4 + 1] / (peak * 1.6), -1, 1);
  }
};
}

/* why a picture didn't start, in words that help. A browser that has had its graphics crash turns them off for every page until it is started again */
self.NoPicture = (e, what = 'the picture') => {
  console.error(e); if (!/no WebGL/i.test(e?.message || '')) return `This device’s graphics couldn’t draw ${what}. Pick another one, or try a different browser.`;
  const c = document.createElement('canvas'); let why = ''; c.addEventListener('webglcontextcreationerror', x => (why = x.statusMessage || '')); const g = c.getContext('webgl2') || c.getContext('webgl'); if (g) { g.getExtension('WEBGL_lose_context')?.loseContext(); return `There are too many pictures open to start ${what}. Reload the page and pick it again.`; }
  return self.WebGL2RenderingContext ? 'Your browser has turned its graphics off, usually after a crash. Close all of its windows and open it again. If that doesn’t help, check that graphics acceleration is on in its settings.' : 'This browser can’t draw the picture. It needs WebGL 2: try a current Chrome, Edge, Firefox or Safari.';
};
