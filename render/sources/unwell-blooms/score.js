/* The engine's own music, for when nothing else is playing. Plain arithmetic, no
   Web Audio, so a film and the live page hear the same thing from the same seed.

   Two styles. "tones": pairs of pure tones in whole-number ratios, one turning
   each way round the two ears, so left drawn against right is a real rose with
   p + q petals. "garden": slow chords and plucked bells for the flowers.

     const s = Score({ style, seed, seconds });  s.next(n) -> [left, right] */
self.Score = ({ style = 'garden', seed = 1, seconds = 32, rate = 44100, bpm = 0 }) => {
  let r = seed >>> 0; const rnd = () => { r = r + 0x6d2b79f5 | 0; let t = Math.imul(r ^ r >>> 15, 1 | r); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, pick = a => a[Math.floor(rnd() * a.length)];
  const tones = style === 'tones', beat = 60 / (bpm || (tones ? 104 + Math.floor(rnd() * 5) * 4 : 72 + Math.floor(rnd() * 5) * 4)), root = 55 * 2 ** (pick([0, 2, 3, 5, 7, 9]) / 12), bars = Math.ceil(seconds / beat / 4) + 1, TAU = Math.PI * 2, voices = [];
  /* a voice: start, length, frequency, loudness, way round the ears (1, -1), and how it moves */
  const add = o => voices.push({ way: 1, attack: .005, fall: 3, slide: 0, over: 0, lean: 0, noise: 0, ph: 0, ...o, t0: Math.round(o.t * rate), t1: Math.round((o.t + o.len) * rate) });
  const euclid = (k, n, s) => Array.from({ length: n }, (_, i) => (i + s) * k % n < k);
  const kick = (t, a) => add({ t, len: .4, f: 46, slide: 130, fall: 9, a, over: .1 });
  if (tones) {
    const pairs = [[1, 2], [2, 3], [3, 4], [4, 5], [3, 5], [5, 6], [2, 5], [1, 3]], base = root * 2, hits = euclid(pick([5, 7]), 16, Math.floor(rnd() * 16)), low = euclid(pick([3, 4, 5]), 16, 0); let last;
    for (let b = 0; b < bars; b += 2) { let pr; do pr = pick(pairs); while (pr === last); last = pr; const t = b * beat * 4, len = beat * 8 + .25, a = .34; pr.forEach((k, i) => add({ t: t + i * beat * .5, len: len - i * beat * .5, f: base * k, a: a / Math.sqrt(1 + i), way: i ? -1 : 1, attack: .35, fall: 0, sway: .12 + rnd() * .2 }));
      for (let s = 0; s < 32; s++) { const at = t + s * beat / 4; if (low[s % 16]) kick(at, s % 16 ? .30 : .42); if (hits[s % 16] && s % 32 > 3) add({ t: at, len: .32, f: base * pick(pr) * pick([1, 2]), a: .06 + rnd() * .05, way: rnd() < .5 ? -1 : 1, fall: 13 }); if (s % 4 === 2) add({ t: at, len: .06, f: 1, a: .03, noise: 1, fall: 60, lean: rnd() - .5 }); } }
  } else {
    const chords = [[1, 5 / 4, 3 / 2, 15 / 8], [5 / 6, 1, 5 / 4, 3 / 2], [2 / 3, 1, 4 / 3, 5 / 3], [3 / 4, 9 / 8, 5 / 4, 3 / 2]], tune = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2], off = Math.floor(rnd() * 4), pat = euclid(pick([5, 7, 9]), 16, Math.floor(rnd() * 16)); let n = 3;
    for (let b = 0; b < bars; b++) { const t = b * beat * 4, c = chords[(b + off) % 4]; if (b % 2 === 0) { const d = chords[(b / 2 + off) % 4]; d.forEach((k, i) => { for (const way of [1, -1]) add({ t, len: beat * 8 + .7, f: root * 2 * k * (1 + way * .0012), a: .062, way, attack: .8, fall: 0, over: .12, sway: .1 + i * .03 }); }); add({ t, len: beat * 8, f: root * d[0], a: .15, attack: .1, fall: .25 }); }
      kick(t, .30); if (b % 2) kick(t + beat * 2.5, .20);
      for (let s = 0; s < 16; s++) if (pat[s] && rnd() < .86) { n = Math.max(0, Math.min(7, n + pick([-2, -1, -1, 1, 1, 2]))); add({ t: t + s * beat / 4, len: 1.6, f: root * 4 * tune[n], a: .10 + rnd() * .07, way: s % 2 ? -1 : 1, fall: 3.6, over: .5, lean: Math.sin(s * 1.3) * .6 }); } void c; }
  }
  voices.sort((a, b) => a.t0 - b.t0);
  const comb = (ms, fb) => ({ b: new Float32Array(Math.round(ms * rate / 1000)), i: 0, fb, l: 0 }), rooms = [[comb(37.3, .8), comb(43.7, .78), comb(53.9, .76)], [comb(39.1, .8), comb(45.7, .78), comb(51.1, .76)]], wet = tones ? .014 : .11; let at = 0, first = 0, nz = seed | 1; const live = [];
  return { beat, root, next(n) {
    const L = new Float32Array(n), R = new Float32Array(n), end = at + n; while (first < voices.length && voices[first].t0 < end) live.push(voices[first++]);
    for (let v = live.length; v--;) { const o = live[v], from = Math.max(0, o.t0 - at), to = Math.min(n, o.t1 - at), lg = 1 - Math.max(0, o.lean), rg = 1 + Math.min(0, o.lean);
      for (let i = from; i < to; i++) { const s = (at + i - o.t0) / rate, left = (o.t1 - at - i) / rate, env = Math.min(1, s / o.attack) * Math.exp(-s * o.fall) * Math.min(1, left / (o.fall ? .02 : .35)) * o.a * (o.sway ? .8 + .2 * Math.sin(s * TAU * o.sway) : 1);
        if (o.noise) { nz = Math.imul(nz, 1664525) + 1013904223 | 0; const x = nz / 2147483648 * env; L[i] += x * lg; R[i] += x * rg; continue; }
        o.ph += TAU * (o.f + o.slide * Math.exp(-s * 28)) / rate; const p = o.ph + (o.over ? o.over * Math.exp(-s * 2) * Math.sin(o.ph * 2) : 0); L[i] += Math.cos(p) * env * lg; R[i] += Math.sin(p) * env * o.way * rg; }
      if (o.t1 <= end) live.splice(v, 1); }
    for (const [x, room] of [[L, rooms[0]], [R, rooms[1]]]) for (let i = 0; i < n; i++) { let w = 0; for (const c of room) { const y = c.b[c.i]; c.l += (y - c.l) * .45; c.b[c.i] = x[i] + c.l * c.fb; c.i = (c.i + 1) % c.b.length; w += y; } const y = x[i] + w * wet; x[i] = Math.tanh(y * 1.15) * .85; }
    at = end; return [L, R];
  } };
};
