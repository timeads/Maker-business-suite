/* Unwell signals: a sound engine for low pulses, clicks, tape and static.

   Plain arithmetic, no Web Audio, so a film and the live page hear the same
   thing from the same seed. It writes itself a step at a time, so every knob
   can be turned while it plays.

     const s = Signals({ style: 'rumble', seed: 7, rate: 44100 });
     const [left, right] = s.next(1024);     // the next 1,024 samples
     s.knobs.drive = .8;  s.style('ticks');  s.fx('boom');  s.hold(true);

   A new style is one entry in STYLES: its speed, what is always there (`bed`)
   and what a sixteenth note adds (`step`). `way` turns a voice round the two
   ears, one way or the other; a `clean` style stays pure until Drive is up.
   `in` is the shelf it is listed on (SHELVES). Voices marked `syn` can also be a
   `wave` (saw, sq, tri), ring with `fm`, and go through a filter of their own
   (`cut`: from, to, how fast, how sharp; `pass`: low, band, high). A style with
   A `bus` style (club.js) has a second path for voices marked `bus`: slices of it
   can be played again (`m.cut`), and it is gated, filtered, echoed and given a hall
   (`m.move`). `send` puts some of any voice in the hall. `wave: 'super'` is many saws
   a little apart, across both ears; `push` bends a voice until it is rough.
   `ducks` dips every voice marked `duck` when it calls m.duck(); `gain` evens out a quiet one. */
{
const TAU = Math.PI * 2;
/* a sine looked up instead of worked out, given in turns; and a quick bend, near enough tanh */
const SINE = Float32Array.from({ length: 4097 }, (_, i) => Math.sin(i / 4096 * TAU)), sn = p => { p = (p - Math.floor(p)) * 4096; const a = p | 0; return SINE[a] + (SINE[a + 1] - SINE[a]) * (p - a); }, bent = x => (x > 3 ? 1 : x < -3 ? -1 : x * (27 + x * x) / (27 + 9 * x * x));
const euclid = (k, n, s = 0) => Array.from({ length: n }, (_, i) => ((i + s) * k) % n < k);

/* what the styles are made of; `m` is the machine, `t` when, in samples */
const kick = (m, t, a, { f = 32, from = 95, fall = 7, len = .3 } = {}) => m.add({ t, len, f, slide: from - f, bend: 20, a, fall });
const click = (m, t, a, pan = 0, f = 2400) => { m.add({ t, len: .02, f, a, fall: 260, pan, attack: 0 }); m.add({ t, len: .004, noise: 1, a: a * .8, fall: 500, pan, attack: 0 }); };
const hiss = (m, t, len, a, { pan = 0, low = .5, fall = 0, attack = .002 } = {}) => m.add({ t, len, noise: low, a, fall, pan, attack });

const STYLES = {
  /* a run of low falling thumps over a hum that never stops */
  rumble: { name: 'Rumble', about: 'Low falling thumps in a fast run, over a steady hum', bpm: 166,
    start(m) { m.run = m.pick([[1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 0], [1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 0], [1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 0]]); m.low = 29 + m.rnd() * 6; },
    bed: m => [[m.low * 1.9, .05], [m.low * 2.8, .06]],
    step(m, i, t) { const s = i % 16, bar = i >> 4, thin = bar % 8 === 7; if (m.run[s] && !(thin && s > 3 && s < 12)) kick(m, t, s % 4 ? .5 + m.rnd() * .16 : .82, { f: m.low * (bar % 4 === 3 && s > 7 ? 1.19 : 1), from: 86 + m.rnd() * 22, fall: s % 4 ? 9 : 6 }); if (m.maybe(.1)) click(m, t, .08, m.rnd() * 2 - 1, 1500); if (thin && s === 12) m.fx('swoop', .5, t); } },

  /* a low engine that never stops, with air passing slowly over it */
  motor: { name: 'Motor', about: 'A deep, even beat with a low line rolling under it, and air that slowly opens and closes', bpm: 137,
    start(m) { m.root = 41 * 2 ** (m.int(6) / 12); m.roll = m.pick([[1, 1, 1], [0, 1, 1], [1, 0, 1], [0, 1, .6]]); m.air = 5 + m.int(5); },
    bed: m => [[m.root, .035]], hiss: .006,
    step(m, i, t) { const s = i % 16, bar = i >> 4, q = s % 4, open = .5 - .5 * Math.cos((i / (16 * m.air)) * TAU), gap = bar % 8 === 7 && s > 11; if (!q && !gap) kick(m, t, .85, { f: m.root * 1.1, from: 150, fall: 7, len: .3 }); if (q && m.roll[q - 1]) m.add({ t, len: .1, f: m.root * (bar % 4 === 3 && s > 8 ? 2.38 : 2), a: .2 * m.roll[q - 1], fall: 14, attack: .004, over: [.5 + .3 * open, .2 + .4 * open, .3 * open] }); hiss(m, t, .018 + .05 * open, .07, { low: .25 + .7 * open, fall: 26, pan: s % 2 ? .5 : -.5 }); if (q === 2) hiss(m, t, .05, .05, { low: 1, fall: 45 }); if (gap && s === 12) m.fx('swoop', .4, t); } },

  /* long low tones that swell at different times in each ear, and dry clicks */
  ticks: { name: 'Ticks', about: 'Long low tones, a little apart in each ear, and dry clicks on a steady beat', bpm: 120,
    start(m) { m.root = 46.25 * 2 ** (m.pick([0, 0, 2, -2, 3, 5]) / 12); m.grid = euclid(m.pick([5, 7, 9]), 16, m.int(16)); m.two = euclid(m.pick([3, 5]), 16, m.int(16)); m.third = 5; },
    bed: () => [],
    step(m, i, t) { const s = i % 32, b = m.root; if (s === 0) m.add({ t, len: 4.4, f: b, a: .42, fall: .35, attack: .02 }); if (s === 0 && m.rnd() < .5) m.third = m.pick([5, 5, 4.8, 6, 7.5]);
      if (s % 16 === 5) m.add({ t, len: 2.4, f: b * 2, a: .3, fall: .8, pan: -.4, attack: .01 }); if (s % 16 === 11) m.add({ t, len: 2.2, f: b * 2.004, a: .24, fall: .9, pan: .5, attack: .01 });
      if (s === 7 || s === 26) m.add({ t, len: 3, f: b * m.third, a: .2, fall: .9, pan: s === 7 ? -.6 : .6, attack: .015 }); if (s % 16 === 0) kick(m, t, .34, { f: b, from: 120, len: .2, fall: 14 });
      if (m.grid[s % 16] && m.maybe(.9)) click(m, t, .16 + .1 * m.rnd(), s % 2 ? .7 : -.7, 1800 + 1400 * m.rnd()); if (m.two[s % 16] && m.maybe(.45)) click(m, t, .12, 0, 5200); if (m.maybe(.05)) for (let k = 0; k < 5; k++) click(m, t + k * m.sixteenth / 5, .1, k / 2 - 1, 3000 + k * 500); } },

  /* somebody left a recorder running: hiss, a tune that slides about, things being put down */
  room: { name: 'Room tape', about: 'Tape hiss, a sliding tune somewhere in the room, and small knocks', bpm: 84,
    start(m) { m.key = 262.5 * 2 ** (m.pick([-3, -1, 0, 2, 4]) / 12); m.at = 3; m.wait = 6; },
    bed: m => [[100, .012], [m.key / 2, .02], [m.key * .749, .012]], hiss: .034,
    step(m, i, t) { if (--m.wait < 0) { const TUNE = [1, 9 / 8, 4 / 3, 3 / 2, 5 / 3, 2, 9 / 4, 8 / 3, 3], n = 5 + m.int(5), path = [], len = []; for (let k = 0; k < n; k++) { m.at = Math.max(0, Math.min(8, m.at + m.pick([-2, -1, -1, 1, 1, 2]))); path.push(m.key * TUNE[m.at]); len.push(m.sixteenth * m.pick([1, 1, 2, 2, 3])); } const total = len.reduce((a, b) => a + b, 0) / m.rate + .5; m.add({ t, len: total, f: path[0], path, steps: len, a: .15, fall: .12, attack: .04, over: [.5, .28, .1], shake: .012, pan: m.rnd() - .5 }); m.wait = 14 + m.int(20); }
      if (m.maybe(.12)) { const p = m.rnd() * 1.6 - .8, k = 1 + m.int(4); for (let j = 0; j < k; j++) { const at = t + j * m.sixteenth * (.3 + m.rnd() * .5); click(m, at, .14 + .1 * m.rnd(), p, 700 + 900 * m.rnd()); m.add({ t: at, len: .14, f: 140 + 90 * m.rnd(), a: .16, fall: 38, pan: p, attack: .001 }); } } if (i % 32 === 0) m.add({ t, len: m.sixteenth * 32 / m.rate + .6, f: m.key / 4, a: .055, fall: 0, attack: .8 }); } },

  /* between two stations */
  static: { name: 'Static', about: 'Radio noise cut into a rhythm, data tones and a low pulse', bpm: 132,
    start(m) { m.bits = euclid(m.pick([5, 7, 11]), 16, m.int(16)); m.low = 41 * 2 ** (m.int(6) / 12); m.word = Array.from({ length: 16 }, () => m.rnd() < .5); },
    bed: m => [[m.low, .05]], hiss: .02,
    step(m, i, t) { const s = i % 16, six = m.sixteenth / m.rate; if (s % 8 === 0 || (s === 11 && m.maybe(.6))) kick(m, t, .6, { f: m.low, from: 140, fall: 8 }); if (m.bits[s] && m.maybe(.9)) hiss(m, t, six * m.pick([.25, .5, .9]), .11 + .08 * m.rnd(), { pan: s % 3 - 1, low: m.pick([.15, .4, .9]) });
      if (s % 16 === 4 && m.maybe(.7)) for (let k = 0; k < 12; k++) m.add({ t: t + k * m.sixteenth / 4, len: six / 4, f: m.word[(k + (i >> 4)) % 16] ? 1200 : 2200, a: .035, fall: 0, attack: .001, pan: .5 }); if (s === 14 && m.maybe(.35)) for (let k = 0; k < 6; k++) hiss(m, t + k * m.sixteenth / 3, six / 7, .13, { pan: k % 2 ? .8 : -.8, low: .8 });
      if (i % 64 === 48) m.add({ t, len: six * 15, f: 340, slide: 900, bend: 1.4, a: .045, fall: 0, attack: .7, pan: -.4, shake: .03 }); } },

  /* a slow loop on a machine whose motor keeps giving up */
  reel: { name: 'Slow reel', about: 'A soft chord loop on a tape machine that keeps slowing down', bpm: 88,
    start(m) { m.key = 110 * 2 ** (m.int(8) / 12); m.turn = m.int(4); },
    bed: () => [[50, .01]], hiss: .016,
    step(m, i, t) { const s = i % 16, bar = i >> 4, C = [[1, 1.2, 1.5, 1.8], [.8, 1, 1.2, 1.5], [.667, 1, 1.2, 1.333], [.75, .9, 1.125, 1.5]][(bar + m.turn) % 4]; if (s === 0 || s === 6 || s === 12) C.forEach((k, j) => m.add({ t: t + j * .012 * m.rate, len: 1.4, f: m.key * 2 * k, a: s ? .1 : .14, fall: s ? 3.4 : 2, over: [.4, .15], pan: j / 2 - .75, attack: .006 }));
      if (s === 0 || s === 10) kick(m, t, .4, { f: m.key * C[0] / 2 > 60 ? m.key * C[0] / 4 : m.key * C[0] / 2, from: 130, fall: 6, len: .5 }); if (s === 4 || s === 12) hiss(m, t, .16, .16, { low: .5, fall: 22 }); if (s % 2 === 0 && m.maybe(.7)) hiss(m, t, .03, .05, { low: 1, fall: 60, pan: s % 4 ? .5 : -.5 }); if (bar % 4 === 3 && s === 10) m.fx('stop', 1, t); } },

  /* hundreds of very small sounds */
  swarm: { name: 'Swarm', about: 'Clouds of very short tones that gather and thin out over a low note', bpm: 112,
    start(m) { m.key = 55 * 2 ** (m.int(7) / 12); m.set = m.pick([[1, 1.25, 1.5, 1.875, 2.25], [1, 1.2, 1.5, 1.8, 2.7], [1, 1.125, 1.5, 1.6875, 2.25]]); },
    bed: m => [[m.key, .055], [m.key * 1.5, .03]],
    step(m, i, t) { const s = i % 16, sea = .5 - .5 * Math.cos(i / 128 * TAU), n = 1 + Math.round((1 + 6 * sea) * m.knobs.density * 1.4); for (let k = 0; k < n; k++) m.add({ t: t + m.rnd() * m.sixteenth, len: .05 + .09 * m.rnd(), f: m.key * m.pick([4, 8, 8, 16]) * m.pick(m.set), a: .035 + .055 * m.rnd(), fall: 26, pan: m.rnd() * 2 - 1, attack: .003 }); if (s === 0 || (s === 7 && m.maybe(.5))) kick(m, t, .5, { f: m.key * .75, from: 110, fall: 5, len: .45 }); if (i % 64 === 0) m.set = m.pick([[1, 1.25, 1.5, 1.875, 2.25], [.889, 1.2, 1.333, 1.8, 2.667], [1, 1.125, 1.5, 1.6875, 2.25]]); } },

  /* a bright, rubbery line that keeps opening and closing */
  acid: { name: 'Rubber', about: 'A rubbery line that opens and closes over a steady kick', bpm: 126,
    start(m) { m.key = 55 * 2 ** ((m.int(8) - 3) / 12); m.line = Array.from({ length: 16 }, (_, i) => ({ on: i % 4 === 0 ? m.rnd() < .7 : m.rnd() < .68, n: m.pick([0, 0, 0, 0, 3, 5, 7, 10, 12, 12]), loud: m.rnd() < .3, slide: m.rnd() < .25 })); m.wide = 4 + m.int(5); },
    bed: () => [], hiss: .008,
    step(m, i, t) { const s = i % 16, bar = i >> 4, o = m.line[s], six = m.sixteenth / m.rate; if (s === 0 && bar % 4 === 3) { const at = m.int(16); m.line[at] = { ...m.line[at], on: true, n: m.pick([0, 3, 7, 10, 12]) }; }
      if (o.on) { const open = 2.2 + m.wide * (.5 - .5 * Math.cos((i / (16 * m.wide)) * TAU)) + (o.loud ? 2.5 : 0), f = m.key * 2 * 2 ** (o.n / 12), over = Array.from({ length: 11 }, (_, h) => { const k = h + 2; return ((1 / k) * (k < open ? 1 : (open / k) ** 3) + .42 * Math.exp(-((k - open) ** 2) * .9)) * (k & 1 ? -1 : 1); }); m.add({ t, len: six * (o.slide ? 1.5 : .85), f, slide: o.slide ? f * .5 : 0, bend: 30, a: o.loud ? .24 : .17, fall: o.slide ? 3 : 9, attack: .002, over, pan: s % 3 ? .15 : -.15 }); }
      if (s % 4 === 0 && !(bar % 8 === 7 && s > 7)) kick(m, t, .72, { f: 47, from: 190, fall: 11, len: .26 }); if (s % 4 === 2) hiss(m, t, .07, .13, { low: 1, fall: 34, pan: .2 }); if (m.maybe(.3)) hiss(m, t, .02, .05, { low: 1, fall: 90, pan: -.4 }); if (s === 4 || s === 12) hiss(m, t, .12, .17, { low: .55, fall: 24 }); } },

  /* an old machine counting out loud */
  chip: { name: 'Arcade', about: 'Square tones running up and down, a falling kick, and a drop every few bars', bpm: 135,
    start(m) { m.key = 220 * 2 ** (m.int(7) / 12); m.up = Array.from({ length: 8 }, () => m.pick([1, 1.2, 1.5, 1.8, 2, 2.4, 3])); m.low = euclid(m.pick([5, 7, 11]), 16, m.int(16)); },
    bed: () => [], hiss: .006,
    step(m, i, t) { const SQ = [0, .33, 0, .2, 0, .14], s = i % 16, bar = (i >> 4) % 4, six = m.sixteenth / m.rate, gone = bar === 3 && s > 7; if (s === 0 && bar === 0 && i) m.up[m.int(8)] = m.pick([1, 1.2, 1.5, 1.8, 2, 2.4, 3]);
      if (!gone && s % 4 === 0) kick(m, t, .74, { f: 44, from: 620, fall: 10, len: .28 }); if (!gone && m.low[s]) m.add({ t, len: six * .8, f: m.key / 4 * (bar === 2 ? .8 : 1), a: .2, fall: 4, over: SQ, attack: .002 });
      if (gone || m.maybe(.5)) m.add({ t, len: six * .9, f: m.key * m.up[s % 8] * (gone && s > 11 ? 2 : 1), a: gone ? .15 : .085, fall: gone ? 5 : 12, over: SQ, attack: .001, pan: s % 2 ? .45 : -.45 }); if (!gone && s % 4 === 2) hiss(m, t, .04, .11, { low: 1, fall: 50 }); if (bar === 1 && s > 7 && m.maybe(.8)) m.add({ t, len: six * .5, f: s % 3 ? 1400 : 2300, a: .03, fall: 0, attack: .001, over: SQ, pan: .3 });
      if (bar === 3 && s === 4) { m.add({ t, len: six * 5, f: 60, slide: 900, bend: 5, a: .26, fall: 1.2, over: SQ, attack: .002 }); hiss(m, t, six * 4, .1, { low: .7, fall: 3 }); } } },

  /* wide warm chords over a slow pulse */
  tide: { name: 'Tide', about: 'Wide warm chords that swell over a slow, deep pulse', bpm: 96,
    start(m) { m.key = 110 * 2 ** ((m.int(8) - 3) / 12); m.turn = m.int(4); m.pulse = m.pick([[0, 6, 11], [0, 5, 10], [0, 8, 14]]); },
    bed: m => [[m.key / 2, .05]], hiss: .012,
    step(m, i, t) { const s = i % 16, bar = i >> 4, six = m.sixteenth / m.rate, C = [[1, 1.2, 1.5, 1.8, 2.25], [.8, 1.2, 1.5, 2, 2.4], [.889, 1.333, 1.6, 2, 2.667], [.667, 1, 1.5, 1.8, 2.4]][((bar >> 1) + m.turn) % 4];
      if (bar % 2 === 0 && s === 0) C.forEach((k, j) => [0, 1].forEach(e => m.add({ t, len: six * 33, f: m.key * k * 2 * (e ? 1.004 : .997), a: .05, fall: .1, attack: .5, over: [.45, .2, .1], shake: .002, pan: (e ? .7 : -.7) * (j % 2 ? 1 : .6) })));
      if (m.pulse.includes(s)) kick(m, t, s ? .5 : .74, { f: m.key * C[0] / 2 > 58 ? m.key * C[0] / 4 : m.key * C[0] / 2, from: 88, fall: 4.5, len: .75 }); if (m.maybe(.42)) m.add({ t, len: .5, f: m.key * 4 * m.pick(C), a: .035, fall: 8, attack: .004, over: [.3], pan: m.rnd() * 1.6 - .8 }); if (s % 4 === 2) hiss(m, t, .06, .045, { low: 1, fall: 40, pan: .3 }); } },

  /* somebody looking for something, a ping at a time */
  sonar: { name: 'Sonar', about: 'Pings and small questions, air rushing up, then a deep drop', bpm: 116,
    start(m) { m.key = 466 * 2 ** (m.int(6) / 12); m.ask = Array.from({ length: 8 }, () => m.pick([1, 1, .75, 1.125, 1.5, .5])); m.at8 = euclid(m.pick([5, 7]), 16, m.int(16)); },
    bed: m => [[m.key * .75, .045], [m.key / 2, .05]], hiss: .006,
    step(m, i, t) { const s = i % 16, bar = (i >> 4) % 4, six = m.sixteenth / m.rate; if (s === 0) m.add({ t, len: 1.5, f: m.key * 2, a: .23, fall: 3.2, attack: .001, over: [.12], pan: bar % 2 ? .3 : -.3 }); if (m.at8[s] && s) m.add({ t, len: .22, f: m.key * m.ask[s % 8], a: .16, fall: 13, attack: .002, over: [.2, .1], pan: s % 3 - 1 });
      if (m.maybe(.35)) click(m, t, .07, m.rnd() * 2 - 1, 2600); if (bar % 2 === 1 && s === 8) hiss(m, t, six * 8, .17, { low: .75, attack: six * 7.6 }); if (bar % 2 === 0 && s === 0) { m.add({ t, len: 1.6, f: 38, slide: 60, bend: 9, a: .44, fall: 2.2, attack: .002 }); hiss(m, t, .1, .1, { low: .3, fall: 30 }); } if (bar === 1 && s % 2 === 0) m.add({ t, len: six * .8, f: m.key * 2, a: .08, fall: 9, attack: .001, pan: s % 4 ? .7 : -.7 }); if (bar === 3 && s === 4) m.fx('swoop', .55, t); } },

  /* slow chords and plucked bells, one turning each way round the two ears */
  garden: { name: 'Garden', about: 'Slow warm chords and plucked bells', bpm: 80, clean: true,
    start(m) { m.root = 55 * 2 ** (m.pick([0, 2, 3, 5, 7, 9]) / 12); m.off = m.int(4); m.pat = euclid(m.pick([5, 7, 9]), 16, m.int(16)); m.at = 3; },
    bed: () => [], hiss: .002,
    step(m, i, t) { const s = i % 16, bar = i >> 4, beat = (m.sixteenth * 4) / m.rate, TUNE = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2];
      if (s === 0 && bar % 2 === 0) { const C = [[1, 5 / 4, 3 / 2, 15 / 8], [5 / 6, 1, 5 / 4, 3 / 2], [2 / 3, 1, 4 / 3, 5 / 3], [3 / 4, 9 / 8, 5 / 4, 3 / 2]][((bar >> 1) + m.off) % 4]; C.forEach((k, j) => { for (const way of [1, -1]) m.add({ t, len: beat * 8 + .7, f: m.root * 2 * k * (1 + way * .0012), a: .062, way, attack: .8, tail: .7, over: [.06], sway: .1 + j * .03 }); }); m.add({ t, len: beat * 8, f: m.root * C[0], a: .15, attack: .1, fall: .25, way: 1 }); }
      if (s === 0) kick(m, t, .3, { f: 46, from: 176, fall: 9, len: .4 }); if (bar % 2 && s === 10) kick(m, t, .2, { f: 46, from: 176, fall: 9, len: .4 });
      if (m.pat[s] && m.maybe(.86)) { m.at = Math.max(0, Math.min(7, m.at + m.pick([-2, -1, -1, 1, 1, 2]))); m.add({ t, len: 1.6, f: m.root * 4 * TUNE[m.at], a: .1 + .07 * m.rnd(), way: s % 2 ? -1 : 1, fall: 3.6, over: [.22, .06], pan: Math.sin(s * 1.3) * .6, attack: .005 }); } } },

  /* two tones in a whole-number ratio, turning opposite ways, so left drawn against right is a rose */
  tones: { name: 'Pure tones', about: 'Pairs of pure tones that fit together, one in each direction round your ears', bpm: 112, clean: true,
    start(m) { m.base = 110 * 2 ** (m.pick([0, 2, 3, 5, 7, 9]) / 12); m.hits = euclid(m.pick([5, 7]), 16, m.int(16)); m.low = euclid(m.pick([3, 4, 5]), 16); m.two = [1, 2]; },
    bed: () => [], hiss: .001,
    step(m, i, t) { const s = i % 16, all = i % 32, beat = (m.sixteenth * 4) / m.rate;
      if (all === 0) { const was = m.two; do m.two = m.pick([[1, 2], [2, 3], [3, 4], [4, 5], [3, 5], [5, 6], [2, 5], [1, 3]]); while (m.two[0] === was[0] && m.two[1] === was[1]); m.two.forEach((k, j) => m.add({ t: t + j * 2 * m.sixteenth, len: beat * (8 - j * .5) + .25, f: m.base * k, a: .34 / Math.sqrt(1 + j), way: j ? -1 : 1, attack: .35, tail: .35, sway: .12 + m.rnd() * .2 })); }
      if (m.low[s]) kick(m, t, s ? .3 : .42, { f: 46, from: 176, fall: 9, len: .4 }); if (m.hits[s] && all > 3 && m.maybe(1)) m.add({ t, len: .32, f: m.base * m.pick(m.two) * m.pick([1, 2]), a: .06 + .05 * m.rnd(), way: m.rnd() < .5 ? -1 : 1, fall: 13 }); if (s % 4 === 2) hiss(m, t, .06, .03, { low: 1, fall: 60, pan: m.rnd() - .5 }); } },
};

/* ---------- the instruments the newer styles share ---------- */
const st = n => 2 ** (n / 12), note = (scale, n) => st(scale[((n % scale.length) + scale.length) % scale.length] + 12 * Math.floor(n / scale.length));
const MINOR = [0, 2, 3, 5, 7, 8, 10], DORIAN = [0, 2, 3, 5, 7, 9, 10], MAJOR = [0, 2, 4, 5, 7, 9, 11], FIVE = [0, 3, 5, 7, 10], BRIGHT = [0, 2, 4, 7, 9];
const swing = (m, i, t, a) => t + (i % 2 ? a * m.sixteenth : 0), secs = m => m.sixteenth / m.rate;
const snare = (m, t, a, { f = 185, fall = 19, pan = 0, high = 1500 } = {}) => { m.add({ syn: 1, t, len: .28, noise: 1, pass: 'high', cut: [high, high, 0, .8], a: a * .62, fall, pan, attack: .001 }); m.add({ t, len: .14, f, slide: 120, bend: 45, a: a * .75, fall: 24, pan, attack: .001 }); };
const clap = (m, t, a, pan = 0) => { for (const [k, v] of [[0, .6], [.011, .7], [.023, 1]]) m.add({ syn: 1, t: t + k * m.rate, len: k > .02 ? .22 : .012, noise: 1, pass: 'band', cut: [1500, 1300, 9, 1.4], a: a * v, fall: k > .02 ? 20 : 60, pan, attack: .001 }); };
const hat = (m, t, a, { open = 0, pan = 0, f = 7200 } = {}) => m.add({ syn: 1, t, len: open ? .26 : .05, noise: 1, pass: 'high', cut: [f, f, 0, .7], a, fall: open ? 13 : 70, pan, attack: .001 });
const shaker = (m, t, a, pan = 0) => m.add({ syn: 1, t, len: .09, noise: 1, pass: 'band', cut: [6200, 6200, 0, 1], a, fall: 34, attack: .012, pan });
const rim = (m, t, a, pan = 0) => { m.add({ syn: 1, t, len: .06, f: 480, fm: [1.7, 1.4, 60], a, fall: 60, pan, attack: .001 }); };
const pluck = (m, t, f, a, { len = .5, from = 2600, to = 500, close = 8, fall = 6, q = 1, pan = 0, wave = 'saw', duck = 0 } = {}) => m.add({ syn: 1, t, len, f, wave, cut: [from, to, close, q], a, fall, pan, duck, attack: .002 });
const bell = (m, t, f, a, { len = 2.6, fall = 2, pan = 0, ratio = 3.51, bright = 1.8 } = {}) => m.add({ syn: 1, t, len, f, fm: [ratio, bright, 3.2], a, fall, pan, attack: .001 });
const mallet = (m, t, f, a, { len = .8, fall = 7, pan = 0, knock = .7 } = {}) => { m.add({ syn: 1, t, len, f, fm: [3.93, knock, 26], a, fall, pan, attack: .001 }); };
const keys = (m, t, f, a, { len = 1.6, fall = 2.2, pan = 0, duck = 0 } = {}) => { m.add({ syn: 1, t, len, f, fm: [1, .9, 4], a, fall, pan, duck, attack: .003 }); m.add({ syn: 1, t, len: .3, f, fm: [13.9, .5, 18], a: a * .22, fall: 14, pan, duck, attack: .001 }); };
const piano = (m, t, f, a, { len = 3, pan = 0 } = {}) => { const fall = 1.1 + f / 420; m.add({ t, len, f, a, fall, pan, attack: .004, over: [.42, .2, .1, .05] }); m.add({ t, len: len * .8, f: f * 1.0013, a: a * .5, fall: fall * 1.5, pan, attack: .004, over: [.3, .22, .12] }); m.add({ t, len: .05, noise: .12, a: a * .5, fall: 60, pan, attack: .001 }); };
/* wide chords: two thin saws for every note, one in each ear */
const pad = (m, t, notes, len, a, { cut = [500, 1100, .5, .6], attack = 1, tail = 1, duck = 0, wave = 'saw' } = {}) => notes.forEach((f, j) => { for (const w of [-1, 1]) m.add({ syn: 1, t, len, f: f * (1 + w * .0035), wave, cut, a, fall: 0, attack, tail, duck, pan: w * (.75 - .12 * j) }); });
/* a singer: a saw through the three places a mouth rings */
const MOUTH = { a: [780, 1180, 2600], e: [450, 1950, 2600], i: [300, 2200, 3000], o: [460, 850, 2500], u: [330, 700, 2300] };
const sing = (m, t, f, len, a, { say = 'a', attack = .05, tail = .1, pan = 0, duck = 0, fall = 0 } = {}) => MOUTH[say].forEach((c, j) => m.add({ syn: 1, t, len, f, wave: 'saw', pass: 'band', cut: [c, c, 0, j ? 9 : 6], a: a * [1.5, .9, .4][j], shake: .008, attack, tail, pan, duck, fall }));
/* the same thing again and again, quieter and duller */
const echo = (m, t, gap, n, fade, play) => { for (let k = 0; k < n; k++) play(t + k * gap * m.sixteenth, fade ** k, k); };
const tune = (m, n, low, high) => { let at = low + m.int(high - low); return Array.from({ length: n }, () => (at = Math.max(low, Math.min(high, at + m.pick([-2, -1, -1, 0, 1, 1, 2, 3]))))); };

Object.assign(STYLES, {
  /* ---------- dance ---------- */
  house: { in: 'dance', name: 'Basement', about: 'A warm four-to-the-floor kick, chopped chords and a bass that ducks out of its way', bpm: 123, ducks: 8,
    start(m) { m.key = 55 * st(m.int(8) - 4); m.prog = m.pick([[0, 0, -4, -2], [0, -2, -4, -2], [0, 0, 5, 3], [0, 3, -2, -4]]); m.stab = euclid(m.pick([3, 5, 7]), 16, m.int(16)); m.line = Array.from({ length: 16 }, (_, s) => (s % 4 && m.rnd() < .5 ? m.pick([0, 0, 0, 12, 10, 7]) : null)); },
    bed: () => [], hiss: .006,
    step(m, i, t) { const s = i % 16, bar = i >> 4, r = m.key * st(m.prog[(bar >> 1) % 4]), open = .5 - .5 * Math.cos(i / 256 * TAU), gap = bar % 8 === 7 && s > 11; t = swing(m, i, t, .1);
      if (s % 4 === 0 && !gap) { kick(m, t, .8, { f: 48, from: 200, fall: 9, len: .3 }); m.duck(t); } if (s % 4 === 2) hat(m, t, .17, { open: 1, pan: .2 }); else if (m.maybe(.7)) hat(m, t, .08, { pan: -.25 }); if (s % 8 === 4) clap(m, t, .3);
      if (m.line[s] !== null) pluck(m, t, r * st(m.line[s]), .3, { len: .2, from: 900, to: 220, close: 16, fall: 7, duck: .8 }); if (m.stab[s]) [0, 3, 7, 10].forEach((n, j) => pluck(m, t, r * 4 * st(n), .085, { len: .3, from: 1200 + 3200 * open, to: 500, close: 9, fall: 8, pan: j / 2 - .75, duck: .6 })); if (gap && s === 12) m.fx('swoop', .4, t); } },

  garage: { in: 'dance', name: 'Two-step', about: 'Skipping, shuffled drums, a round bass and little cut-up voices', bpm: 132, ducks: 7,
    start(m) { m.key = 46 * st(m.int(8)); m.sings = tune(m, 8, 7, 14); m.when = euclid(m.pick([5, 7]), 16, m.int(16)); m.prog = m.pick([[0, -2], [0, 3], [0, -4]]); },
    bed: () => [], hiss: .005,
    step(m, i, t) { const s = i % 16, bar = i >> 4, r = m.key * st(m.prog[(bar >> 1) % 2]); t = swing(m, i, t, .28); if (s === 0 || s === 10 || (s === 7 && bar % 2 && m.maybe(.7))) { kick(m, t, .8, { f: 50, from: 190, fall: 10 }); m.duck(t); } if (s % 8 === 4) { snare(m, t, .42, { fall: 24, high: 2200 }); clap(m, t, .16); } if (s % 2 === 0 || m.maybe(.4)) hat(m, t, s % 4 === 2 ? .15 : .08, { open: s === 14, pan: s % 4 ? .3 : -.3 });
      if ([0, 3, 6, 11].includes(s) && (s || bar % 4 !== 3)) m.add({ syn: 1, t, len: secs(m) * (s === 6 ? 4 : 2.4), f: r * (s === 11 ? st(m.pick([7, 10, 12])) : 1), fm: [1, .7, 3], a: .42, fall: 2, attack: .006, duck: .7 }); if (s === 2 || s === 9) [0, 3, 7, 10].forEach((n, j) => m.add({ syn: 1, t, len: .22, f: r * 4 * st(n), fm: [2, .6, 9], a: .075, fall: 9, pan: j / 2 - .75, attack: .002 }));
      if (m.when[s] && bar % 4 > 0 && m.maybe(.8)) sing(m, t, r * 2 * note(FIVE, m.sings[(i >> 1) % 8] - 7), secs(m) * 1.3, .16, { say: m.pick(['a', 'o', 'e']), attack: .01, tail: .03, pan: s % 3 / 2 - .5 }); } },

  jungle: { in: 'dance', name: 'Jungle', about: 'A fast broken drum loop, cut up as it goes, over a very low bass', bpm: 168,
    start(m) { m.key = 41 * st(m.int(7)); m.order = [0, 1, 2, 3]; m.root = 0; m.chord = m.int(3); },
    bed: () => [], hiss: .009,
    step(m, i, t) { const s = i % 16, bar = i >> 4; if (s === 0) { m.order = bar % 4 === 0 ? [0, 1, 2, 3] : [0, 1, m.pick([0, 2, 1]), m.pick([3, 3, 1, 2])]; if (bar % 2 === 0) m.root = m.pick([0, 0, 3, -2, 5]); } const c = m.order[s >> 2] * 4 + s % 4, K = [1, 0, .9, 0, 0, 0, 0, 0, 0, 0, 1, .8, 0, 0, 0, 0][c], N = [0, 0, 0, 0, 1, 0, 0, .35, 0, .4, 0, 0, 1, 0, 0, .45][c]; t = swing(m, i, t, .1);
      if (K) kick(m, t, .72 * K, { f: 62, from: 170, fall: 14, len: .2 }); if (N) snare(m, t, .5 * N, { f: 215, fall: 22, high: 1100 }); hat(m, t, s % 2 ? .06 : .12, { pan: .15, f: 6200, open: s % 8 === 6 }); if (bar % 4 === 3 && s > 11 && m.maybe(.8)) for (let k = 0; k < 2; k++) snare(m, t + k * m.sixteenth / 2, .26, { f: 200 + 40 * (s - 12), fall: 30 });
      if (s === 0 || s === 6 || (s === 11 && m.maybe(.6))) m.add({ t, len: secs(m) * (s ? 4 : 5.5), f: m.key * st(m.root + (s === 11 ? 7 : 0)), slide: s === 6 ? 14 : 0, bend: 6, a: .5, fall: .8, attack: .005, over: [.22, .08] }); if (s === 0 && bar % 4 === 0) pad(m, t, [0, 3, 7, 10, 14].map(n => m.key * 4 * st(n + [0, -2, 3][m.chord])), secs(m) * 60, .028, { cut: [400, 1700, .35, .8] }); } },

  electro: { in: 'dance', name: 'Robot', about: 'Snapping machine drums, a square bass and a voice made of buzz', bpm: 126,
    start(m) { m.key = 55 * st(m.int(8) - 4); m.line = Array.from({ length: 16 }, () => m.pick([0, 0, 0, 12, 12, 3, 7, 10, null, null])); m.words = Array.from({ length: 4 }, () => m.pick(['a', 'e', 'i', 'o', 'u'])); m.kicks = m.pick([[0, 6, 10], [0, 3, 10], [0, 7, 10, 13]]); },
    bed: () => [], hiss: .005,
    step(m, i, t) { const s = i % 16, bar = i >> 4, r = m.key * st([0, 0, 3, -2][(bar >> 1) % 4]), six = secs(m); if (m.kicks.includes(s)) kick(m, t, .85, { f: 45, from: 160, fall: 5, len: .5 }); if (s % 8 === 4) { snare(m, t, .4, { fall: 26, high: 2400 }); clap(m, t, .24); } if (s % 2 === 0) hat(m, t, .1, { open: s === 14 }); else if (m.maybe(.45)) hat(m, t, .06, { pan: .4 });
      if (m.line[s] !== null) pluck(m, t, r * st(m.line[s]), .22, { wave: 'sq', len: six * .85, from: 1500, to: 350, close: 12, q: 3, fall: 5 }); if (bar % 4 > 1 && (s === 0 || s === 3 || s === 6 || s === 10)) [0, 7, 12].forEach(n => sing(m, t, r * 2 * st(n), six * 2.2, .085, { say: m.words[(s >> 2) % 4], attack: .004, tail: .02, pan: n / 12 - .5 })); if (m.maybe(.08)) rim(m, t, .16, m.rnd() * 2 - 1); if (bar % 8 === 7 && s === 8) for (let k = 0; k < 8; k++) m.add({ t: t + k * m.sixteenth, len: .1, f: 380 - 34 * k, slide: 200, bend: 40, a: .25, fall: 16, pan: k / 4 - 1 }); } },

  logdrum: { in: 'dance', name: 'Log drum', about: 'Shakers, soft chords and a bouncing wooden bass that answers back', bpm: 112,
    start(m) { m.key = 49 * st(m.int(7)); m.log = Array.from({ length: 32 }, (_, s) => (m.rnd() < [.75, .2, .35, .6][s % 4] * (s > 15 ? 1 : .55) ? m.pick([0, 0, 0, 3, 5, 7, 10, 12]) : null)); m.turn = m.int(2); },
    bed: () => [], hiss: .007,
    step(m, i, t) { const s = i % 16, a = i % 32, bar = i >> 4, C = [[0, 3, 7, 10, 14], [-4, 0, 3, 7, 10], [-2, 2, 5, 9, 12], [-5, -2, 2, 5, 9]][((bar >> 1) + m.turn * 2) % 4]; t = swing(m, i, t, .16); shaker(m, t, s % 4 === 2 ? .2 : .1, .35); if (s % 4 === 0) kick(m, t, .5, { f: 50, from: 130, fall: 12, len: .22 }); if (s === 3 || s === 6 || s === 11 || (s === 14 && m.maybe(.6))) rim(m, t, .2, -.4); if (s === 12) clap(m, t, .15);
      if (m.log[a] !== null && bar % 8 > 1) { m.add({ syn: 1, t, len: .42, f: m.key * st(m.log[a] + C[0]), fm: [2.02, 1.7, 22], slide: 55, bend: 32, a: .55, fall: 5.5, attack: .001 }); m.add({ t, len: .02, noise: .5, a: .12, fall: 200 }); } if (s === 2 || s === 10 || (s === 7 && m.maybe(.5))) C.forEach((n, j) => keys(m, t, m.key * 4 * st(n), .06, { len: .9, fall: 4, pan: j / 2.5 - .8 })); if (a === 31 && m.rnd() < .4) m.log[m.int(32)] = m.pick([0, 3, 5, 7, null]); } },

  footwork: { in: 'dance', name: 'Footwork', about: 'Tumbling kicks and toms, too fast to walk to, with one word repeated', bpm: 160,
    start(m) { m.key = 44 * st(m.int(7)); m.word = m.pick(['a', 'o', 'e']); m.say = euclid(m.pick([3, 5, 7]), 16, m.int(16)); m.n = tune(m, 4, 5, 9); m.toms = euclid(m.pick([5, 7, 9]), 16, m.int(16)); },
    bed: () => [], hiss: .006,
    step(m, i, t) { const s = i % 16, bar = i >> 4, six = secs(m), K = bar % 4 === 3 ? [0, 3, 6, 9, 12, 14] : [0, 3, 6, 8, 11, 14]; if (K.includes(s)) kick(m, t, s ? .6 : .8, { f: 47, from: 150, fall: 8, len: .22 }); if (s === 12) { clap(m, t, .32); snare(m, t, .22); } if (m.toms[s] && m.maybe(.85)) m.add({ t, len: .2, f: 95 * m.pick([1, 1.26, 1.5, 1.9]), slide: 80, bend: 30, a: .3, fall: 13, pan: m.rnd() * 1.4 - .7, attack: .001 }); hat(m, t, s % 4 === 2 ? .14 : .05, { pan: s % 2 ? .3 : -.3 }); if (m.maybe(.12)) for (let k = 0; k < 3; k++) hat(m, t + k * m.sixteenth / 3, .1, { pan: k - 1 });
      if (m.say[s] && bar % 8 > 1) sing(m, t, m.key * 2 * note(FIVE, m.n[bar % 4]), six * 1.1, .19, { say: m.word, attack: .006, tail: .02, pan: s % 3 / 3 - .3 }); if (s === 0) m.add({ t, len: six * 14, f: m.key * st([0, 0, 3, -2][bar % 4]), a: .42, fall: .7, attack: .01, over: [.18] }); if (s % 8 === 2 && bar % 2) [0, 3, 7].forEach((n, j) => keys(m, t, m.key * 4 * st(n), .06, { len: .7, fall: 5, pan: j - 1 })); } },

  stomp: { in: 'dance', name: 'Stomp', about: 'A hard distorted kick, metal clangs and a grinding bass', bpm: 142, ducks: 9,
    start(m) { m.key = 43 * st(m.int(5)); m.metal = euclid(m.pick([5, 7, 11]), 16, m.int(16)); m.hit = Array.from({ length: 4 }, () => 180 + 520 * m.rnd()); },
    bed: m => [[m.key, .04]], hiss: .016,
    step(m, i, t) { const s = i % 16, bar = i >> 4, open = .5 - .5 * Math.cos(i / 192 * TAU); if (s % 4 === 0 && !(bar % 8 === 7 && s > 7)) { kick(m, t, 1.3, { f: 46, from: 260, fall: 6.5, len: .32 }); m.add({ t, len: .05, noise: .5, a: .3, fall: 70 }); m.duck(t); } else if (s % 4) pluck(m, t, m.key * (s % 4 === 3 ? 2 : 1), .3, { len: secs(m) * .9, from: 500 + 1600 * open, to: 200, close: 10, q: 2.5, fall: 5, duck: .8 });
      if (m.metal[s] && m.maybe(.8)) m.add({ syn: 1, t, len: .3, f: m.hit[(s >> 1) % 4], fm: [2.63, 4, 9], a: .13, fall: 13, pan: s % 2 ? .6 : -.6, attack: .001 }); if (s % 4 === 2) hat(m, t, .2, { open: 1, f: 5200 }); if (s === 12 && bar % 2) { clap(m, t, .4); snare(m, t, .3, { fall: 9 }); } if (bar % 8 === 7 && s === 8) m.fx('swoop', .7, t); } },

  sequence: { in: 'dance', name: 'Satellites', about: 'One short line of notes going round and round while a filter slowly opens', bpm: 120,
    start(m) { m.key = 55 * st(m.int(8) - 3); m.line = Array.from({ length: 8 }, () => m.pick([0, 0, 2, 4, 4, 7, 9])); m.six = Array.from({ length: 6 }, () => m.pick([7, 9, 11, 14])); m.wide = 12 + m.int(12); },
    bed: () => [], hiss: .007,
    step(m, i, t) { const s = i % 16, bar = i >> 4, r = m.key * st([0, 0, -4, -2, 0, 3, -4, -5][(bar >> 2) % 8]), open = .5 - .5 * Math.cos(i / (16 * m.wide) * TAU), six = secs(m); if (s === 0 && bar % 4 === 3) m.line[m.int(8)] = m.pick([0, 2, 4, 7, 9]);
      pluck(m, t, r * 2 * note(MINOR, m.line[i % 8]), .2, { len: six * 1.4, from: 500 + 4200 * open, to: 260 + 500 * open, close: 11, q: 3.4, fall: 7, pan: i % 2 ? .3 : -.3 }); if (i % 2 === 0 && m.maybe(.9)) m.add({ syn: 1, t, len: .3, f: r * 4 * note(MINOR, m.six[(i >> 1) % 6] - 7), wave: 'tri', cut: [3000, 900, 6, 1], a: .11, fall: 9, attack: .002, pan: Math.sin(i * .2) * .8 });
      if (s % 4 === 0 && bar % 16 > 3) kick(m, t, .5, { f: 48, from: 120, fall: 12, len: .2 }); if (s === 0) m.add({ t, len: six * 15, f: r, a: .3, fall: .4, attack: .01, over: [.3, .1] }); if (s === 0 && bar % 4 === 0) pad(m, t, [0, 7, 12, 15].map(n => r * 2 * st(n)), six * 66, .026, { cut: [300, 900 + 900 * open, .3, .7], attack: 2, tail: 2 }); if (s % 4 === 2 && bar % 16 > 7) hat(m, t, .07); } },

  /* ---------- slow beats ---------- */
  headnod: { in: 'slow', name: 'Head nod', about: 'Dusty drums a little behind the beat, electric piano and record crackle', bpm: 86,
    start(m) { m.key = 55 * st(m.int(9) - 4); m.prog = m.pick([[[0, 3, 7, 10, 14], [5, 8, 12, 15, 19], [-2, 2, 5, 9, 12], [3, 7, 10, 14, 17]], [[0, 4, 7, 11, 14], [-3, 0, 4, 7, 11], [2, 5, 9, 12, 16], [-5, -1, 2, 5, 9]]]); m.kicks = m.pick([[0, 7, 10], [0, 3, 10], [0, 6, 7, 11]]); m.lick = tune(m, 8, 5, 12); },
    bed: () => [[60, .008]], hiss: .02,
    step(m, i, t) { const s = i % 16, bar = i >> 4, C = m.prog[bar % 4], r = m.key; t = swing(m, i, t, .26); if (m.kicks.includes(s)) kick(m, t, .75, { f: 54, from: 130, fall: 11, len: .26 }); if (s % 8 === 4) snare(m, t + .012 * m.rate, .42, { f: 170, fall: 17, high: 900 }); if (s % 2 === 0) hat(m, t, s % 4 ? .1 : .07, { pan: .25, f: 5600 }); else if (m.maybe(.22)) hat(m, t, .05, { pan: .25 });
      if (s === 0 || (s === 7 && bar % 2) || (s === 10 && m.maybe(.6))) C.forEach((n, j) => keys(m, t + j * .009 * m.rate, r * 2 * st(n + (j ? 12 : 0)), s ? .06 : .085, { len: s ? 1 : 2.2, fall: 1.7, pan: j / 2.5 - .8 })); if (s === 0 || s === 7 || s === 10 || (s === 14 && m.maybe(.5))) m.add({ t, len: secs(m) * 2.8, f: r * st(C[0] + (s === 14 ? 7 : 0)), a: .42, fall: 2.4, attack: .008, over: [.25, .06] });
      if (bar % 4 > 1 && m.maybe(.2)) bell(m, t, r * 8 * note(FIVE, m.lick[s >> 1] - 5), .045, { len: 1.2, fall: 5, bright: .8, pan: .5 }); if (m.rnd() < .3) m.add({ t: t + m.rnd() * m.sixteenth, len: .003, noise: 1, a: .05 + .09 * m.rnd(), fall: 300, attack: 0, pan: m.rnd() * 2 - 1 }); } },

  halftime: { in: 'slow', name: 'Half time', about: 'Long booming bass notes, rattling hats and a lonely bell', bpm: 140,
    start(m) { m.key = 41 * st(m.int(7)); m.low = m.pick([[0, 6, 10], [0, 3, 11], [0, 7, 14], [0, 10]]); m.bell = tune(m, 8, 0, 7); m.at = euclid(m.pick([3, 5]), 16, m.int(16)); },
    bed: () => [], hiss: .006,
    step(m, i, t) { const s = i % 16, bar = i >> 4, r = m.key * st([0, 0, -4, -2][(bar >> 1) % 4]), six = secs(m); if (m.low.includes(s)) { kick(m, t, .55, { f: 52, from: 190, fall: 15, len: .16 }); m.add({ t, len: six * (s ? 3.8 : 6), f: r * (s === 14 ? st(3) : 1), slide: s === 10 ? r * .5 : 14, bend: s === 10 ? 7 : 30, a: .62, fall: 1.3, attack: .003, over: [.34, .2, .08] }); } if (s === 8) { clap(m, t, .38); snare(m, t, .34); }
      if (s % 2 === 0) hat(m, t, .13, { pan: -.15 }); if (m.maybe(.16)) { const n = m.pick([3, 4, 6]); for (let k = 0; k < n; k++) hat(m, t + k * m.sixteenth * 2 / n, .06 + .07 * k / n, { pan: k / n * 1.4 - .7, f: 6400 + 300 * k }); } if (s === 14 && bar % 2) hat(m, t, .14, { open: 1 });
      if (m.at[s] && bar % 8 > 1) echo(m, t, 3, 3, .4, (at, g, k) => bell(m, at, r * 8 * note(MINOR, m.bell[(i >> 1) % 8]), .1 * g, { len: 1.6, fall: 3.4, ratio: 2, bright: 1.1, pan: k % 2 ? .6 : -.4 })); if (s === 0 && bar % 4 === 0) pad(m, t, [0, 3, 7].map(n => r * 4 * st(n)), six * 62, .02, { cut: [300, 800, .5, .7] }); } },

  dub: { in: 'slow', name: 'Echo chamber', about: 'One heavy drop per bar, chopped chords and a mouth organ lost in its own echoes', bpm: 144,
    start(m) { m.key = 55 * st(m.int(8) - 5); m.line = m.pick([[0, null, null, 0, null, 3, 5, null, 7, null, null, 5, null, 3, null, null], [0, null, 0, null, 7, null, null, 5, null, 3, null, 0, null, null, -2, null], [0, null, null, null, 0, null, 3, null, 0, null, 7, null, 5, null, 3, null]]); m.lick = tune(m, 6, 3, 10); m.wait = 20; },
    bed: () => [[50, .008]], hiss: .014,
    step(m, i, t) { const s = i % 16, bar = i >> 4, r = m.key * st([0, 0, 0, -2][(bar >> 1) % 4]), six = secs(m); if (s === 8) { kick(m, t, .85, { f: 46, from: 130, fall: 7, len: .4 }); rim(m, t, .24); if (bar % 4 === 3) echo(m, t, 3, 5, .6, (at, g, k) => snare(m, at, .3 * g, { fall: 20, pan: k % 2 ? .5 : -.5 })); } if (s % 2 === 0) hat(m, swing(m, i >> 1, t, .4), s % 4 === 2 ? .1 : .05, { pan: .3, f: 6000 });
      if (m.line[s] != null) m.add({ t, len: six * 2.2, f: r * st(m.line[s]), a: .58, fall: 2.2, attack: .008, over: [.18, .03] }); if (s % 8 === 4) { const wild = bar % 4 === 1 && s === 12; echo(m, t, 3, wild ? 6 : 2, wild ? .66 : .3, (at, g, k) => [0, 3, 7].forEach((n, j) => pluck(m, at, r * 4 * st(n), .14 * g, { len: .13, from: 1900 - 210 * k, to: 700, close: 20, fall: 15, pan: (k % 2 ? 1 : -1) * .5 * (k > 0) + (j - 1) * .15 }))); }
      if (--m.wait < 0) { const n = 2 + m.int(3); for (let q = 0; q < n; q++) echo(m, t + q * 3 * m.sixteenth, 6, 4, .5, (at, g, k) => m.add({ syn: 1, t: at, len: six * 2.6, f: r * 4 * note(FIVE, m.lick[(q + bar) % 6]), wave: 'sq', cut: [1500 / (1 + k * .4), 1200 / (1 + k * .4), 3, 1.3], a: .085 * g, shake: .007, attack: .03, tail: .06, pan: k ? (k % 2 ? .7 : -.7) : 0 })); m.wait = 24 + m.int(30); } } },

  deepdub: { in: 'slow', name: 'Deep dub', about: 'A soft pulse with one chord that echoes away into fog', bpm: 116,
    start(m) { m.key = 55 * st(m.int(8) - 4); m.when = m.pick([[3], [3, 11], [6], [2, 13]]); m.shape = m.pick([[0, 3, 7, 10], [0, 3, 7, 14], [0, 5, 7, 10]]); },
    bed: m => [[m.key, .03]], hiss: .022,
    step(m, i, t) { const s = i % 16, bar = i >> 4, open = .5 - .5 * Math.cos(i / 352 * TAU), r = m.key * st([0, 0, 0, 3][(bar >> 2) % 4]); if (s % 4 === 0) kick(m, t, .62, { f: 46, from: 110, fall: 8, len: .3 }); if (s % 4 === 2 && m.maybe(.9)) hat(m, t, .06, { open: 1, pan: .3 }); if (m.maybe(.25)) shaker(m, t, .05, -.5);
      if (m.when.includes(s)) echo(m, t, 3, 7, .7, (at, g, k) => m.shape.forEach((n, j) => pluck(m, at, r * 4 * st(n), .11 * g, { len: .34, from: (700 + 2600 * open) * .84 ** k, to: 300, close: 8, q: 1.6, fall: 9, pan: Math.sin(k * 1.9 + j) * .8 }))); if (s === 6 || s === 14 || (s === 0 && bar % 2)) m.add({ t, len: secs(m) * 3, f: r, a: .36, fall: 2.6, attack: .01, over: [.15] }); if (s === 8 && bar % 2) hiss(m, t, .3, .05, { low: .3, fall: 9, attack: .02, pan: -.4 }); } },

  nightdrive: { in: 'slow', name: 'Night drive', about: 'Pulsing synth bass, a big slow drum and lights going past', bpm: 100, ducks: 5,
    start(m) { m.key = 55 * st(m.int(7) - 3); m.prog = m.pick([[0, -4, 3, -2], [0, 3, -2, 5], [0, -4, -7, -2]]); m.arp = m.pick([[0, 7, 12, 15], [0, 3, 7, 12], [12, 7, 3, 7]]); m.lead = tune(m, 8, 7, 14); },
    bed: () => [], hiss: .007,
    step(m, i, t) { const s = i % 16, bar = i >> 4, n0 = m.prog[(bar >> 1) % 4], r = m.key * st(n0), six = secs(m), third = [0, 5, 7].includes(((n0 % 12) + 12) % 12) ? 3 : 4; if (s % 8 === 0) { kick(m, t, .85, { f: 48, from: 170, fall: 7 }); m.duck(t); } if (s % 8 === 4) { snare(m, t, .55, { f: 165, fall: 8, high: 1000 }); m.duck(t); } if (s % 2 === 0) hat(m, t, .07, { pan: .2 });
      if (s % 2 === 0) pluck(m, t, r * (s % 4 ? 2 : 1), .3, { len: six * 1.8, from: 1300, to: 260, close: 9, q: 1.5, fall: 4, duck: .5 }); pluck(m, t, r * 4 * st(m.arp[s % 4] === 15 ? 12 + third : m.arp[s % 4] === 3 ? third : m.arp[s % 4]), .06, { len: .22, wave: 'sq', from: 3200, to: 1000, close: 10, fall: 10, pan: Math.sin(i * .39) * .8 }); if (s === 0 && bar % 2 === 0) pad(m, t, [0, third, 7, 12].map(n => r * 4 * st(n)), six * 33, .032, { cut: [900, 1900, .5, .7], attack: .5, duck: .5 });
      if (bar % 8 > 3 && s % 4 === 0 && m.maybe(.62)) echo(m, t, 6, 2, .4, (at, g) => m.add({ syn: 1, t: at, len: six * 4, f: m.key * 8 * note(MINOR, m.lead[(i >> 2) % 8] - 7), wave: 'saw', cut: [2600, 1500, 3, 1], a: .06 * g, shake: .005, attack: .03, tail: .12, pan: g < 1 ? -.5 : .2 })); } },

  /* ---------- tunes ---------- */
  musicbox: { gain: 1.7, in: 'tunes', name: 'Music box', about: 'A small tune on a wind-up box, a little different each time round', bpm: 84, clean: true,
    start(m) { m.key = 262 * st(m.int(8) - 4); m.air = tune(m, 16, 0, 9); m.on = Array.from({ length: 16 }, (_, k) => k % 4 === 0 || m.rnd() < .6); m.turn = m.int(2); },
    bed: () => [], hiss: .003,
    step(m, i, t) { if (i % 2) return; const a = (i >> 1) % 16, half = i >> 5, C = [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]][(half + m.turn) % 4], hit = (f, v, pan) => { bell(m, t + m.rnd() * .012 * m.rate, f, v, { len: 1.9, fall: 3.2, ratio: 5.4, bright: .7, pan }); m.add({ t, len: .008, noise: 1, a: v * .25, fall: 300, attack: 0, pan }); };
      if (a === 0 && half && m.rnd() < .7) m.air[m.int(16)] = m.int(10); if (m.on[a] && m.maybe(.95)) hit(m.key * 2 * note(BRIGHT, m.air[a]), a % 4 ? .15 : .2, .25); if (a % 2 === 0) hit(m.key * st(C[(a >> 1) % 3]), .1, -.35); if (a === 0) hit(m.key / 2 * st(C[0]), .15, 0); } },

  thumbs: { in: 'tunes', name: 'Thumb piano', about: 'Two hands of short wooden notes that lock together in twelves', bpm: 104, clean: true,
    start(m) { m.key = 110 * st(m.int(8)); m.a = tune(m, 12, 3, 10); m.b = tune(m, 12, 0, 5); m.on = euclid(m.pick([7, 8]), 12, m.int(12)); m.off = euclid(5, 12, m.int(12)); },
    bed: () => [], hiss: .004,
    step(m, i, t) { const s = i % 12, turn = Math.floor(i / 12), up = [0, 0, 2, 1][(turn >> 1) % 4], tine = (f, a, pan) => { mallet(m, t, f, a, { len: 1, fall: 5.5, pan, knock: 1.1 }); m.add({ syn: 1, t, len: .22, f: f * 2, wave: 'sq', cut: [3800, 2000, 8, 1], a: a * .05, fall: 13, pan, attack: .001 }); }; if (s === 0 && turn % 4 === 3) { m.a[m.int(12)] = 3 + m.int(8); m.b[m.int(12)] = m.int(6); }
      if (m.on[s] && m.maybe(.95)) tine(m.key * 2 * note(BRIGHT, m.a[s] + up), .2, .45); if (m.off[s]) tine(m.key * note(BRIGHT, m.b[s] + up), .24, -.45); if (s % 6 === 0) mallet(m, t, m.key / 2 * note(BRIGHT, up), .32, { len: 1.2, fall: 3.6 }); if (s % 3 === 0 || m.maybe(.3)) shaker(m, t, s % 3 ? .04 : .09, .1); if (turn % 2 && s === 9) kick(m, t, .22, { f: 70, from: 120, fall: 12 }); } },

  bronze: { gain: 1.3, in: 'tunes', name: 'Bronze', about: 'Struck metal keys in an old island tuning, with a great gong underneath', bpm: 76, clean: true,
    start(m) { m.key = 131 * st(m.int(6)); m.core = tune(m, 8, 0, 5); m.fast = m.pick([[0, 1, 0, 2], [1, 0, 2, 0], [0, 2, 1, 2]]); },
    bed: () => [], hiss: .003,
    step(m, i, t) { const S5 = [0, 2.4, 4.85, 7.2, 9.7], s = i % 32, now = m.core[s >> 2], next = m.core[((s >> 2) + 1) % 8], met = (f, a, len, pan, up = 1) => { for (const w of [-1, 1]) { m.add({ syn: 1, t, len, f: f + w * 2.6, fm: [2.76, 1.1 * up, 5], a: a * .55, fall: 3.4 / len + .6, pan: pan + w * .25, attack: .001 }); } m.add({ t, len: len * .3, f: f * 5.4, a: a * .12, fall: 14, pan, attack: .001 }); };
      if (i % 128 === 0) { m.add({ syn: 1, t, len: 9, f: m.key / 4, fm: [1.41, 1.6, .5], a: .5, fall: .5, attack: .02, sway: .5 }); m.add({ t, len: 7, f: m.key / 4 * 2.02, a: .16, fall: .6, attack: .03 }); } else if (i % 32 === 0) met(m.key / 2 * note(S5, now), .24, 4, 0); if (i % 4 === 0) met(m.key * note(S5, now), .22, 2, -.3); met(m.key * 4 * note(S5, now + m.fast[i % 4]), i % 4 ? .07 : .1, .6, .45, 1.4); if (i % 4 === 2 && m.maybe(.8)) met(m.key * 2 * note(S5, next), .11, 1, .1); if (s === 31 && m.rnd() < .5) m.core[m.int(8)] = m.int(6); if (i % 8 === 4) kick(m, t, .22, { f: 85, from: 60, fall: 13, len: .2 }); } },

  feltpiano: { in: 'tunes', name: 'Felt piano', about: 'A quiet piano in the next room, with long gaps', bpm: 66, clean: true,
    start(m) { m.key = 55 * st(m.int(9) - 2); m.prog = m.pick([[[0, 7, 12, 16], [-3, 4, 9, 12], [-7, 0, 5, 9], [-5, 2, 7, 11]], [[0, 7, 12, 15], [-4, 3, 8, 12], [3, 10, 15, 19], [-2, 5, 10, 14]]]); m.up = m.prog[0][3] === 16 ? BRIGHT : FIVE; m.at = 5; },
    bed: () => [], hiss: .006,
    step(m, i, t) { const s = i % 16, bar = i >> 4, C = m.prog[(bar >> 1) % 4], late = () => t + m.rnd() * .03 * m.rate; if (s === 0 && bar % 2 === 0) piano(m, late(), m.key * st(C[0]), .3, { len: 5 }); if (s % 4 === 2 || (s % 4 === 0 && s && m.maybe(.5))) piano(m, late(), m.key * 2 * st(C[1 + (s >> 2) % 3]), .1 + .04 * m.rnd(), { len: 2.6, pan: -.25 });
      if (s % 2 === 0 && m.maybe(bar % 4 === 3 ? .12 : .34)) { m.at = Math.max(0, Math.min(10, m.at + m.pick([-2, -1, -1, 1, 1, 2]))); piano(m, late(), m.key * 4 * note(m.up, m.at), .13 + .08 * m.rnd(), { len: 3, pan: .3 }); } if (m.rnd() < .04) hiss(m, t, .2, .03, { low: .05, fall: 14, attack: .02 }); } },

  strings: { gain: 1.5, in: 'tunes', name: 'Slow strings', about: 'Bowed chords leaning into one another', bpm: 60, clean: true,
    start(m) { m.key = 55 * st(m.int(8) - 2); m.prog = m.pick([[[0, 7, 15, 19], [-4, 8, 12, 19], [-2, 10, 14, 17], [-5, 7, 14, 22]], [[0, 12, 16, 19], [-3, 9, 16, 24], [-7, 9, 12, 17], [-5, 11, 14, 17]]]); m.line = tune(m, 8, 7, 13); },
    bed: () => [], hiss: .003,
    step(m, i, t) { const s = i % 32, C = m.prog[(i >> 5) % 4], six = secs(m), bow = (f, len, a, pan, bright) => { for (const w of [-1, 1]) m.add({ syn: 1, t, len, f: f * (1 + w * .0028), wave: 'saw', cut: [bright * .5, bright, .9, .6], a, attack: Math.min(1.4, len * .35), tail: Math.min(1.6, len * .4), shake: .0032, pan: pan + w * .22, sway: .13 }); };
      if (s === 0) C.forEach((n, j) => bow(m.key * (j ? 1 : 1) * st(n), six * 35, j ? .058 : .1, [0, -.5, .1, .5][j], j ? 1300 : 700)); if (s % 8 === 4 && m.maybe(.85)) bow(m.key * 4 * note(m.prog[0][2] === 15 ? MINOR : MAJOR, m.line[(i >> 3) % 8] - 7), six * 9, .05, .35, 2400); if (s === 16) bow(m.key * 2 * st(C[2]), six * 17, .035, -.6, 1700); if (i % 64 === 63) m.line[m.int(8)] = 7 + m.int(7); } },

  choir: { gain: 1.6, in: 'tunes', name: 'Choir', about: 'A few voices holding vowels in a stone room', bpm: 60, clean: true,
    start(m) { m.key = 110 * st(m.int(7) - 3); m.prog = m.pick([[[0, 7, 12, 16], [-3, 4, 12, 16], [-7, 5, 9, 12], [-5, 2, 11, 14]], [[0, 7, 12, 15], [-2, 5, 10, 14], [-4, 3, 8, 12], [-5, 2, 7, 11]]]); },
    bed: () => [], hiss: .004,
    step(m, i, t) { const s = i % 32, turn = i >> 5, C = m.prog[turn % 4], six = secs(m); if (s === 0) { m.vowel = m.pick(['a', 'o', 'u', 'a']); C.forEach((n, j) => sing(m, t + j * .06 * m.rate, m.key * st(n), six * 33, .085, { say: m.vowel, attack: 1.3, tail: 1.6, pan: [-.6, -.15, .25, .65][j] })); m.add({ t, len: six * 33, f: m.key / 2 * st(C[0]), a: .12, attack: 1, tail: 1.4 }); } if (s % 8 === 6 && m.maybe(.5)) sing(m, t, m.key * 2 * st(m.pick(C.slice(1))), six * 9, .06, { say: m.pick(['a', 'e', 'u']), attack: .5, tail: .9, pan: m.rnd() - .5 }); } },

  drifting: { in: 'tunes', name: 'Drifting pair', about: 'Two players start together on the same pattern, and one is very slightly faster', bpm: 140, clean: true,
    start(m) { m.key = 220 * st(m.int(8) - 5); m.line = [0, 1, 4, 5, 6, 1, 0, 5, 4, 1, 6, 5].map(n => n + m.pick([0, 0, 0, 1])); m.two = 0; m.done = -1; m.set = m.pick([DORIAN, MAJOR, FIVE]); },
    bed: () => [], hiss: .003,
    step(m, i, t) { const n = m.line.length, turn = Math.floor(i / 192), rate = 1 + 1 / 144, was = m.two, play = (at, k, pan) => mallet(m, at, m.key * note(m.set, m.line[k % n] + [0, 0, -1, 1][turn % 4]), .2, { len: .6, fall: 8.5, pan, knock: .5 }); play(t, i, -.6); m.two += rate; for (let k = m.done + 1; k < m.two; k++) { play(t + (Math.max(k, was) - was) / rate * m.sixteenth, k, .6); m.done = k; }
      if (i % 24 === 0) m.add({ t, len: secs(m) * 26, f: m.key / 2 * note(m.set, [0, 0, -1, 1][turn % 4]), a: .09, attack: .8, tail: .8, over: [.2] }); if (i % 192 === 191) m.line[m.int(n)] = m.int(8); } },

  canon: { gain: 1.9, in: 'tunes', name: 'Canon', about: 'One plucked melody chasing itself, three times over', bpm: 92, clean: true,
    start(m) { m.key = 110 * st(m.int(8) - 1); m.line = []; m.at = 7; },
    bed: () => [], hiss: .003,
    step(m, i, t) { if (i % 2) return; const n = i >> 1, B = [0, 4, 5, 2, 3, 0, 3, 4], string = (f, a, pan, len = 1.1) => m.add({ syn: 1, t: t + m.rnd() * .006 * m.rate, len, f, wave: 'saw', cut: [5200, 900, 5, .7], a, fall: 3.6, pan, attack: .001 }); const root = B[(n >> 2) % 8], fit = [root, root + 2, root + 4, root + 7];
      m.at = Math.max(5, Math.min(14, m.at + m.pick([-1, -1, 1, 1, 2, -2]))); if (n % 4 === 0) m.at = fit.concat(root + 9).reduce((a, b) => (Math.abs(b - m.at) < Math.abs(a - m.at) ? b : a), 99); m.line.push(n % 2 === 0 || m.maybe(.6) ? m.at : null);
      const say = (k, a, pan, up) => { const v = m.line[k]; if (v != null) string(m.key * up * note(MAJOR, v), a, pan); }; say(n, .13, .5, 2); if (n >= 32) say(n - 32, .1, -.5, 2); if (n >= 64) say(n - 64, .11, 0, 1); if (n % 4 === 0) string(m.key / 2 * note(MAJOR, root), .2, -.1, 1.8); } },

  organ: { in: 'tunes', name: 'Chapel organ', about: 'Slow pipes, one hand after another, over a long pedal note', bpm: 64, clean: true,
    start(m) { m.key = 110 * st(m.int(7) - 3); m.prog = m.pick([[0, 3, 4, 0, 5, 3, 1, 4], [0, 5, 3, 4, 2, 5, 1, 4]]); m.at = 9; m.set = m.pick([MAJOR, MINOR]); },
    bed: () => [], hiss: .008,
    step(m, i, t) { const s = i % 16, d = m.prog[(i >> 4) % 8], six = secs(m), pipe = (f, len, a, pan, over = [.55, .12, .34, 0, .1, 0, .16]) => m.add({ t, len, f, a, attack: .05, tail: .16, over, pan, shake: .0008 }); if (s === 0) { pipe(m.key / 2 * note(m.set, d), six * 16.4, .13, 0, [.3, .06]); [0, 2, 4].forEach((n, j) => pipe(m.key * note(m.set, d + n), six * 16.3, .05, j / 2 - .5)); }
      if (s % 4 === 0 || (s % 2 === 0 && m.maybe(.42))) { m.at = Math.max(7, Math.min(16, m.at + m.pick([-2, -1, -1, 1, 1, 2]))); if (s === 0) { const f = [7, 9, 11, 14].map(n => n + d % 7); m.at = f.reduce((a, b) => (Math.abs(b - m.at) < Math.abs(a - m.at) ? b : a), 99); } pipe(m.key * note(m.set, m.at), six * 2.3, .075, .3, [.6, .2, .3, 0, .12]); } } },

  steelpan: { in: 'tunes', name: 'Steel pan', about: 'A sunny tune beaten out on tuned drums, with a rolling beat', bpm: 104,
    start(m) { m.key = 131 * st(m.int(7)); m.air = tune(m, 16, 2, 10); m.on = euclid(m.pick([7, 9]), 16, m.int(16)); },
    bed: () => [], hiss: .004,
    step(m, i, t) { const s = i % 16, bar = i >> 4, d = [0, 3, 4, 0][(bar >> 1) % 4], pan = (f, a, w, len = .55) => { m.add({ syn: 1, t, len, f, fm: [2, 1.5, 9], a, fall: 6, pan: w, attack: .002, shake: .003 }); m.add({ t, len: len * .7, f: f * 2.01, a: a * .3, fall: 7, pan: w, attack: .01 }); }; t = swing(m, i, t, .12); if (m.on[s] && m.maybe(.95)) pan(m.key * 2 * note(MAJOR, [0, 1, 2, 4, 5, 7, 8, 9, 11, 12, 14][m.air[s]] + d), .2, .25); if ([3, 6, 11, 14].includes(s)) [0, 2, 4].forEach((n, j) => pan(m.key * note(MAJOR, n + d), .09, j / 2 - .7, .3));
      if (s % 8 === 0 || s === 6) m.add({ t, len: .4, f: m.key / 2 * note(MAJOR, d + (s === 6 ? 4 : 0)), a: .4, fall: 5, attack: .005, over: [.2] }); if (s % 4 === 0) kick(m, t, .45, { f: 54, from: 110, fall: 13 }); if (s % 8 === 4) rim(m, t, .2, -.3); shaker(m, t, s % 4 === 2 ? .15 : .07, .4); if (s === 15 && bar % 4 === 3) m.air[m.int(16)] = 2 + m.int(8); if (bar % 8 === 7 && s > 11) for (let k = 0; k < 2; k++) m.add({ t: t + k * m.sixteenth / 2, len: .12, f: 210 + 40 * (s - 12), slide: 50, bend: 30, a: .16, fall: 20, pan: -.2 }); } },

  openroad: { gain: 1.6, in: 'tunes', name: 'Open road', about: 'A sliding steel guitar, a slow strum and a lot of sky', bpm: 72,
    start(m) { m.key = 82.4 * st(m.int(6)); m.wait = 8; m.at = 4; },
    bed: () => [], hiss: .008,
    step(m, i, t) { const s = i % 16, bar = i >> 4, d = [0, 0, 5, 0, 0, 7, 5, 0][bar % 8], six = secs(m); if (s === 0 || s === 6 || s === 10) [0, 7, 12, 16, 19].forEach((n, j) => pluck(m, t + (s === 6 ? 4 - j : j) * .018 * m.rate, m.key * st(n + d), s ? .06 : .1, { len: 2, from: 2600, to: 600, close: 4, fall: 2.2, pan: j / 4 - .5 })); if (s % 8 === 0) kick(m, t, .3, { f: 55, from: 60, fall: 9 }); if (s % 8 === 4) shaker(m, t, .08, .2);
      if (--m.wait < 0) { const n = 2 + m.int(3), path = [], steps = []; for (let k = 0; k < n; k++) { m.at = Math.max(1, Math.min(9, m.at + m.pick([-2, -1, 1, 2]))); path.push(m.key * 4 * note(BRIGHT, m.at) * st(d === 7 ? 0 : 0)); steps.push(m.sixteenth * m.pick([3, 4, 6])); } const len = steps.reduce((a, b) => a + b, 0) / m.rate + 1.2; echo(m, t, 6, 2, .35, (at, g) => m.add({ syn: 1, t: at, len, f: path[0] * .94, path: [path[0] * .94, ...path], steps: [m.sixteenth * .5, ...steps], wave: 'saw', cut: [2300, 1100, .8, .8], a: .13 * g, fall: .5, shake: .006, attack: .02, tail: .5, pan: g < 1 ? -.6 : .25 })); m.wait = Math.round(len / six) + 6 + m.int(14); } } },

  /* ---------- calm ---------- */
  rain: { gain: 3, in: 'calm', name: 'Rain', about: 'Rain on a window, far-off thunder and a slow warm chord', bpm: 60, clean: true,
    start(m) { m.key = 110 * st(m.int(8) - 4); m.turn = m.int(4); m.next = 60 + m.int(60); },
    bed: () => [], hiss: .03,
    step(m, i, t) { const sea = .6 + .4 * Math.sin(i / 90), n = 2 + Math.round(5 * m.knobs.density * sea * (.5 + m.rnd())); for (let k = 0; k < n; k++) { const at = t + m.rnd() * m.sixteenth, f = 1300 + 5200 * m.rnd() ** 2, pan = m.rnd() * 2 - 1; m.add({ syn: 1, t: at, len: .02, noise: 1, pass: 'band', cut: [f, f, 0, 3], a: .06 + .16 * m.rnd() ** 3, fall: 170, pan, attack: .0005 }); } if (m.maybe(.14)) m.add({ t: t + m.rnd() * m.sixteenth, len: .06, f: 620 + 900 * m.rnd(), slide: 500, bend: -9, a: .05, fall: 42, pan: m.rnd() * 1.6 - .8, attack: .001 });
      if (i % 32 === 0) { const C = [[0, 7, 14, 16], [-3, 4, 12, 19], [-7, 5, 12, 16], [-5, 7, 14, 17]][((i >> 5) + m.turn) % 4]; pad(m, t, C.map(k => m.key * st(k)), secs(m) * 36, .022, { cut: [350, 700, .4, .5], attack: 2, tail: 2.5 }); } if (--m.next < 0) { hiss(m, t, 5, .5, { low: .012, fall: .7, attack: .5, pan: m.rnd() - .5 }); m.add({ t, len: 3.5, f: 34, a: .16, fall: .9, attack: .4, shake: .1 }); m.next = 90 + m.int(140); } } },

  shore: { gain: 2.6, in: 'calm', name: 'Shoreline', about: 'Waves coming in and pulling back over the stones', bpm: 60, clean: true,
    start(m) { m.key = 82.4 * st(m.int(8)); m.next = 0; m.side = 1; },
    bed: m => [[m.key, .022], [m.key * 1.5, .016]], hiss: .012,
    step(m, i, t) { if (--m.next < 0) { const up = 2.4 + 1.4 * m.rnd(), len = up + 4.5 + 2 * m.rnd(), big = .5 + .5 * m.rnd(); m.side *= -1; m.add({ syn: 1, t, len, noise: 1, pass: 'low', cut: [260, 1500 + 1700 * big, .55, .4], a: .22 * big, attack: up, fall: 0, tail: len - up, pan: m.side * .45 }); m.add({ syn: 1, t: t + up * .85 * m.rate, len: len - up, noise: 1, pass: 'high', cut: [2600, 4600, .5, .5], a: .07 * big, attack: .4, tail: len - up - .5, pan: -m.side * .3 }); hiss(m, t + up * .7 * m.rate, 2.4, .32 * big, { low: .02, attack: .5, fall: 1.4 }); m.next = Math.round((up + 2.6 + 2.6 * m.rnd()) / secs(m)); }
      if (m.maybe(.12)) for (let k = 0; k < 3 + m.int(5); k++) m.add({ syn: 1, t: t + m.rnd() * .5 * m.rate, len: .03, noise: 1, pass: 'band', cut: [1800 + 1500 * m.rnd(), 1800, 0, 4], a: .045, fall: 110, pan: m.rnd() * 2 - 1, attack: .001 }); if (i % 48 === 0) m.add({ t, len: 11, f: m.key * m.pick([2, 3, 2.25, 4]), a: .035, attack: 4, tail: 5, over: [.15], pan: m.rnd() - .5, sway: .1 }); } },

  crickets: { gain: 3.4, in: 'calm', name: 'Summer night', about: 'Crickets in both ears, a frog, and now and then an owl', bpm: 96, clean: true,
    start(m) { m.bugs = [[4300, -.75, 5], [4720, .7, 7], [3900, .2, 9]].map(([f, p, n]) => [f * (.94 + .12 * m.rnd()), p, n, m.int(9)]); m.key = 98 * st(m.int(6)); m.owl = 50 + m.int(50); m.frog = m.int(20); },
    bed: m => [[m.key / 2, .014]], hiss: .012,
    step(m, i, t) { m.bugs.forEach(([f, pan, n, off], j) => { if ((i + off) % n === 0 && m.maybe(.92)) for (let k = 0; k < 3 + j; k++) m.add({ t: t + k * .024 * m.rate, len: .017, f, a: [.05, .045, .03][j], attack: .005, fall: 40, pan, over: [.2] }); }); if (--m.frog < 0) { for (let k = 0; k < 2 + m.int(3); k++) m.add({ syn: 1, t: t + k * .19 * m.rate, len: .13, f: 88 + 8 * m.rnd(), wave: 'saw', pass: 'band', cut: [420, 760, 14, 5], a: .15, attack: .02, fall: 9, pan: -.4 }); m.frog = 24 + m.int(50); }
      if (--m.owl < 0) { const f = 330 + 40 * m.rnd(); [[0, .22], [.42, .13], [.6, .13], [.95, .55]].forEach(([d, l]) => m.add({ t: t + d * m.rate, len: l, f: f * 1.05, slide: -f * .06, bend: 6, a: .09, attack: .05, tail: .09, fall: 0, over: [.12], pan: .5 })); m.owl = 110 + m.int(120); } if (i % 64 === 0) pad(m, t, [0, 7, 12].map(n => m.key * st(n)), secs(m) * 70, .012, { cut: [250, 480, .3, .5], attack: 3, tail: 3 }); } },

  bowls: { gain: 1.4, in: 'calm', name: 'Singing bowls', about: 'Bronze bowls struck one at a time and left to ring', bpm: 60, clean: true,
    start(m) { m.key = 110 * st(m.int(8)); m.next = 0; m.last = 0; },
    bed: () => [], hiss: .002,
    step(m, i, t) { if (--m.next < 0) { let n; do n = m.pick([0, 2, 4, 7, 9, 12]); while (n === m.last); m.last = n; const f = m.key * st(n), pan = m.rnd() * 1.2 - .6, a = .2 + .08 * m.rnd(); [[1, 1, .22], [2.71, .5, .45], [5.18, .2, .9], [8.3, .07, 1.8]].forEach(([k, v, fall]) => { for (const w of [-1, 1]) m.add({ t, len: k < 2 ? 12 : 7, f: f * k + w * (.35 + .25 * k), a: a * v * .5, fall, pan: pan + w * .3, attack: .006 }); }); hiss(m, t, .03, .04, { low: .2, fall: 90, pan }); m.next = Math.round((14 + m.int(14)) / (.6 + m.knobs.density * .57)); } if (i % 64 === 0) m.add({ t, len: secs(m) * 70, f: m.key / 2, a: .09, attack: 5, tail: 6, sway: .07 }); } },

  space: { gain: 1.6, in: 'calm', name: 'Deep space', about: 'Very long notes passing one another, and small glints far away', bpm: 60, clean: true,
    start(m) { m.key = 55 * st(m.int(8) - 4); m.next = [0, 10, 22]; },
    bed: m => [[m.key, .05], [m.key * 1.003, .04]], hiss: .006,
    step(m, i, t) { m.next.forEach((n, j) => { if (n > 0) return void m.next[j]--; const f = m.key * [2, 3, 4][j] * m.pick([1, 1.125, 1.2, 1.5, 1.333]), len = 11 + 7 * m.rnd(); for (const w of [-1, 1]) m.add({ syn: 1, t, len, f: f * (1 + w * .0022), wave: j ? 'tri' : 'saw', cut: [240, 500 + 700 * m.rnd(), .16, 1.2], a: .07 - .012 * j, attack: 4.5, tail: 5.5, pan: w * (.4 + .5 * m.rnd()), sway: .06 }); m.next[j] = Math.round((7 + 6 * m.rnd()) / secs(m)); }); if (m.maybe(.055)) { const f = m.key * 16 * note(BRIGHT, m.int(7)), p = m.rnd() * 1.6 - .8; echo(m, t, 5, 4, .5, (at, g, k) => bell(m, at, f, .05 * g, { len: 3, fall: 1.8, ratio: 2.01, bright: .5, pan: k % 2 ? p : -p })); } if (m.rnd() < .006) hiss(m, t, 7, .1, { low: .04, attack: 3.2, pan: m.rnd() - .5 }); } },

  heartbeat: { gain: 1.3, in: 'calm', name: 'Heartbeat', about: 'A slow double beat and a chord that breathes with it', bpm: 58, clean: true,
    start(m) { m.key = 110 * st(m.int(7) - 4); m.turn = m.int(4); },
    bed: () => [], hiss: .007,
    step(m, i, t) { const s = i % 32, turn = i >> 5, six = secs(m); if (i % 4 === 0) { kick(m, t, .55, { f: 42, from: 45, fall: 12, len: .3 }); kick(m, t + .29 * m.rate, .36, { f: 48, from: 45, fall: 14, len: .25 }); } if (s === 0 || s === 16) { const C = [[0, 7, 12, 16], [-3, 4, 9, 16], [-7, 5, 9, 12], [-5, 2, 7, 14]][(turn + m.turn) % 4]; pad(m, t, C.map(n => m.key * st(n)), six * 15.5, .034, { cut: [260, 1300, .5, .5], attack: 1.9, tail: 1.8 }); } if (s % 8 === 6 && m.maybe(.35)) bell(m, t, m.key * 4 * note(BRIGHT, m.int(6)), .05, { len: 3, fall: 1.6, ratio: 2, bright: .4, pan: m.rnd() - .5 }); } },

  chimes: { gain: 1.4, in: 'calm', name: 'Wind chimes', about: 'Metal tubes on a porch, stirred up whenever the wind comes', bpm: 72, clean: true,
    start(m) { m.key = 523 * st(m.int(7) - 3); m.gust = 0; m.next = 4; },
    bed: () => [], hiss: .008,
    step(m, i, t) { if (--m.next < 0) { m.gust = 1; const len = 5 + 3 * m.rnd(), pan = m.rnd() - .5; m.add({ syn: 1, t, len, noise: 1, pass: 'band', cut: [300, 900 + 500 * m.rnd(), .6, .9], a: .12, attack: len * .4, tail: len * .55, pan }); m.next = Math.round((6 + 7 * m.rnd()) / secs(m)); } m.gust *= .965; for (let k = 0; k < 2; k++) if (m.maybe(.04 + .5 * m.gust)) { const f = m.key * note(BRIGHT, m.int(8)), pan = m.rnd() * 1.6 - .8, at = t + m.rnd() * m.sixteenth, a = .05 + .07 * m.rnd(); m.add({ t: at, len: 4, f, a, fall: 1.1, pan, attack: .001 }); m.add({ t: at, len: 1.8, f: f * 2.756, a: a * .5, fall: 2.6, pan, attack: .001 }); m.add({ t: at, len: .5, f: f * 5.404, a: a * .22, fall: 9, pan, attack: .001 }); } if (i % 64 === 0) m.add({ t, len: secs(m) * 70, f: m.key / 8, a: .07, attack: 4, tail: 5, over: [.2] }); } },

  /* ---------- machines ---------- */
  clockwork: { gain: 1.9, in: 'machines', name: 'Clockwork', about: 'Gears of different sizes ticking against each other, and a chime on the hour', bpm: 120,
    start(m) { m.gears = m.pick([[4, 3, 7], [4, 5, 6], [4, 3, 5], [4, 6, 7]]); m.key = 220 * st(m.int(6)); m.tick = [2100, 3300, 1400].map(f => f * (.8 + .4 * m.rnd())); },
    bed: () => [], hiss: .005,
    step(m, i, t) { const [a, b, c] = m.gears, tock = (f, v, pan) => { m.add({ syn: 1, t, len: .05, noise: 1, pass: 'band', cut: [f, f, 0, 7], a: v * 1.6, fall: 90, pan, attack: .0005 }); m.add({ t, len: .025, f: f * .5, a: v * .5, fall: 150, pan, attack: .0005 }); }; if (i % a === 0) tock(m.tick[0] * ((i / a) % 2 ? .74 : 1), .28, 0); if (i % b === 0) tock(m.tick[1], .15, -.7); if (i % c === 0) tock(m.tick[2], .2, .7); if (i % 8 === 0) kick(m, t, .4, { f: 60, from: 80, fall: 16, len: .15 }); if (i % (b * c) === 0) m.add({ t, len: .5, f: m.key / 2, a: .16, fall: 5, over: [.3, .2] });
      if (i % 128 >= 96 && i % 8 === 0) { const f = m.key * [1, 1.26, 1.12, .75][(i >> 3) % 4]; bell(m, t, f * 2, .13, { len: 3, fall: 1.4, ratio: 2.76, bright: 1, pan: .2 }); m.add({ t, len: 2.5, f, a: .06, fall: 1.4 }); } if (i % 64 === 60) for (let k = 0; k < 12; k++) click(m, t + k * m.sixteenth / 3, .09, k / 6 - 1, 2600 + 60 * k); } },

  typewriter: { in: 'machines', name: 'Typewriter', about: 'Somebody typing in time with an upright bass, with a bell at the end of each line', bpm: 126,
    start(m) { m.key = 41 * st(m.int(7)); m.at = 0; m.busy = 1; },
    bed: () => [], hiss: .009,
    step(m, i, t) { const s = i % 16, bar = i >> 4, d = [0, 0, 5, 0, 7, 5, 0, 7][bar % 8], home = bar % 4 === 3 && s > 9; t = swing(m, i, t, .3); if (s === 0) m.busy = .45 + .5 * m.rnd(); if (!home && m.maybe(s % 2 ? m.busy * .6 : m.busy)) { const pan = m.rnd() - .5, f = 1500 + 900 * m.rnd(); m.add({ syn: 1, t, len: .045, noise: 1, pass: 'band', cut: [f, f * .7, 30, 2.5], a: .3 + .14 * m.rnd(), fall: 80, pan, attack: .0004 }); m.add({ t, len: .05, f: 190 + 60 * m.rnd(), a: .16, fall: 70, pan, attack: .0005 }); } if (home && s === 10) bell(m, t, 2100, .15, { len: 1.6, fall: 3.4, ratio: 1.51, bright: .5, pan: .5 }); if (home && s === 12) { m.add({ syn: 1, t, len: secs(m) * 3.4, noise: 1, pass: 'band', cut: [900, 3400, 2, 2], a: .13, attack: .05, tail: .05, path: 0 }); for (let k = 0; k < 14; k++) click(m, t + k * m.sixteenth * .24, .07, .8 - k * .12, 1700); }
      if (s % 4 === 0) { m.at = s === 0 ? 0 : m.pick([3, 5, 7, 7, 10, 12, 4]); m.add({ t, len: secs(m) * 3.7, f: m.key * st(d + m.at), slide: 5, bend: 30, a: .46, fall: 3.2, attack: .004, over: [.35, .12, .05] }); m.add({ t, len: .02, noise: .3, a: .1, fall: 150 }); } if (s % 8 === 4) hat(m, t, .08, { pan: .3 }); if (s % 8 === 6 || s % 4 === 0) hat(m, t, .05, { pan: .3, open: s % 8 === 4 }); } },

  train: { gain: 1.8, in: 'machines', name: 'Night train', about: 'Wheels over the joints, steam, and a horn a long way off', bpm: 108,
    start(m) { m.key = 311 * st(m.int(4) - 2); m.low = 49 * st(m.int(5)); },
    bed: m => [[m.low, .05], [m.low * 1.49, .028]], hiss: .022,
    step(m, i, t) { const s = i % 16, bar = i >> 4, clack = (at, a, pan) => { m.add({ t: at, len: .1, f: 115, slide: 60, bend: 40, a, fall: 30, pan, attack: .001 }); m.add({ syn: 1, t: at, len: .06, noise: 1, pass: 'band', cut: [1900, 900, 40, 2], a: a * .8, fall: 55, pan, attack: .0005 }); }; if (s % 8 === 0) { clack(t, .4, -.35); clack(t + m.sixteenth * .9, .3, -.2); } if (s % 8 === 4) { clack(t, .24, .4); clack(t + m.sixteenth * .9, .2, .5); } if (s % 2 === 0) m.add({ syn: 1, t, len: secs(m) * 1.7, noise: 1, pass: 'band', cut: [s % 4 ? 900 : 1500, 600, 6, .8], a: s % 4 ? .07 : .13, fall: 9, attack: .015 });
      if (bar % 8 === 6 && s === 0) for (const [d, l] of [[0, 1.5], [1.75, .4], [2.3, 2.4]]) [1, 1.19, 1.5, 1.78].forEach((k, j) => m.add({ syn: 1, t: t + d * m.rate, len: l + .3, f: m.key * k * .985, slide: m.key * k * -.02, bend: 1, wave: 'saw', cut: [1000, 1500, 3, .8], a: .032, attack: .09, tail: .28, pan: j / 5 - .7 })); if (bar % 8 === 3 && s % 2 === 0) bell(m, t, 740, .035 * (1 - Math.abs(s - 8) / 10), { len: .4, fall: 7, pan: s / 8 - 1 }); if (bar % 4 === 0 && s === 0) pad(m, t, [0, 3, 7, 10].map(n => m.low * 4 * st(n)), secs(m) * 64, .017, { cut: [300, 800, .4, .6], attack: 2, tail: 2 }); } },

  dialup: { in: 'machines', name: 'Dial-up', about: 'Phone keys, a handshake and two computers shouting down a wire, in time', bpm: 128,
    start(m) { m.num = Array.from({ length: 8 }, () => [m.int(4), m.int(3)]); m.low = 55 * st(m.int(6) - 3); m.on = euclid(m.pick([5, 7, 11]), 16, m.int(16)); },
    bed: m => [[m.low, .04]], hiss: .015,
    step(m, i, t) { const s = i % 16, part = (i >> 6) % 4, six = secs(m), R = [697, 770, 852, 941], C = [1209, 1336, 1477]; if (s % 4 === 0) kick(m, t, .7, { f: 47, from: 170, fall: 10 }); if (s % 8 === 4) snare(m, t, .24, { fall: 28, high: 2600 }); if (part < 2 && s % 2 === 0 && (part || m.on[s])) { const [a, b] = m.num[(s >> 1) % 8]; for (const f of [R[a], C[b]]) m.add({ t, len: six * 1.3, f, a: .085, attack: .002, tail: .005, pan: s % 4 ? .35 : -.35 }); } if (part === 1 && s === 14) m.num[m.int(8)] = [m.int(4), m.int(3)];
      if (part === 2) { if (s % 8 === 0) m.add({ t, len: six * 7, f: s ? 2250 : 2100, a: .07, attack: .01, shake: 0 }); if (m.on[s]) for (let k = 0; k < 4; k++) m.add({ t: t + k * m.sixteenth / 4, len: six / 4, f: m.rnd() < .5 ? 1200 : 2400, a: .06, attack: .001, tail: .002, pan: .6 }); } if (part === 3) { if (m.on[s] && m.maybe(.95)) m.add({ syn: 1, t, len: six * m.pick([.5, .9, 1.8]), noise: 1, pass: 'band', cut: [1800, 1800 + 900 * m.rnd(), 3, 1.4], a: .17, attack: .002, tail: .004, pan: s % 3 - 1 }); if (s % 4 === 2) m.add({ syn: 1, t, len: six, f: 980, fm: [1.27, 5, 0], a: .06, attack: .002 }); }
      if (s % 8 === 3 || s % 8 === 6) pluck(m, t, m.low * (s % 8 === 6 ? 2 : 1), .26, { wave: 'sq', len: .16, from: 700, to: 200, fall: 9 }); } },

  press: { in: 'machines', name: 'Factory', about: 'A press coming down, steam let off, and an arm swinging back', bpm: 88,
    start(m) { m.low = 46 * st(m.int(5)); m.clang = [410, 620, 930].map(f => f * (.85 + .3 * m.rnd())); m.belt = euclid(m.pick([7, 9, 11]), 16, m.int(16)); },
    bed: m => [[m.low, .06], [100, .014]], hiss: .02,
    step(m, i, t) { const s = i % 16, bar = i >> 4, six = secs(m); if (s === 0) { kick(m, t, 1, { f: 38, from: 110, fall: 5, len: .5 }); m.add({ syn: 1, t, len: .7, f: m.clang[bar % 3], fm: [1.83, 3.2, 6], a: .16, fall: 6, attack: .001 }); } if (s === 8) { kick(m, t, .7, { f: 44, from: 90, fall: 8 }); m.add({ syn: 1, t, len: .4, f: m.clang[(bar + 1) % 3] * 1.5, fm: [2.4, 2.6, 10], a: .1, fall: 10, pan: .5, attack: .001 }); } if (s === 4 || (s === 12 && bar % 2)) m.add({ syn: 1, t, len: six * 3.2, noise: 1, pass: 'high', cut: [2500, 4200, 2, .7], a: .15, attack: .006, fall: 4, pan: s === 4 ? -.5 : .5 });
      if (s === 10) m.add({ syn: 1, t, len: six * 4.4, f: 130, slide: -70, bend: 3, wave: 'saw', cut: [500, 1300, 2, 3], a: .09, attack: .1, tail: .08, pan: -.3 }); if (m.belt[s]) m.add({ syn: 1, t, len: .05, noise: 1, pass: 'band', cut: [800 + 300 * (s % 3), 700, 20, 4], a: .22, fall: 60, pan: s / 8 - 1, attack: .001 }); if (bar % 4 === 3 && s > 11) rim(m, t, .2, .7); if (m.maybe(.05)) for (let k = 0; k < 7; k++) click(m, t + k * m.sixteenth / 5, .08, .6, 3400 - 200 * k); } },

  skipping: { in: 'machines', name: 'Broken disc', about: 'A pretty loop on a disc that sticks, jumps and catches again', bpm: 120,
    start(m) { m.key = 220 * st(m.int(8) - 4); m.chord = m.pick([[0, 4, 7, 11, 14], [0, 3, 7, 10, 14], [0, 5, 7, 12, 16]]); m.line = tune(m, 8, 0, 9); m.stuck = 0; m.pos = 0; },
    bed: () => [], hiss: .007,
    step(m, i, t) { const s = i % 16, bar = i >> 4, six = secs(m); if (s % 4 === 0 && m.maybe(.3)) { m.stuck = 4; m.size = m.pick([3, 4, 6, 8]); m.pos = m.int(8); } const say = (at, len, n, a) => { m.add({ syn: 1, t: at, len, f: m.key * 2 * note(BRIGHT, n), fm: [2, .8, 12], a, fall: 3, attack: .0008, tail: .002, pan: (n % 3 - 1) * .5 }); }; if (m.stuck > 0) { m.stuck--; const n = m.size / 2; for (let k = 0; k < n; k++) { const at = t + k * m.sixteenth / n; say(at, six / n * .8, m.line[m.pos], .13); m.add({ t: at, len: .002, noise: 1, a: .16, fall: 0, attack: 0, pan: k % 2 ? .8 : -.8 }); } } else if (s % 2 === 0) { say(t, .5, m.line[(i >> 1) % 8], .15); }
      if (s === 0) m.chord.forEach((n, j) => keys(m, t, m.key / 2 * st(n + [0, -4, -2, 3][bar % 4]), .055, { len: six * (m.stuck ? 3 : 14), fall: 1, pan: j / 2 - 1 })); if (s % 8 === 0) kick(m, t, .55, { f: 50, from: 90, fall: 14, len: .15 }); if (s % 8 === 4) m.add({ syn: 1, t, len: .03, noise: 1, pass: 'high', cut: [3000, 3000, 0, .7], a: .26, fall: 90 }); if (m.maybe(.3)) m.add({ t: t + m.rnd() * m.sixteenth, len: .006, f: 5200 + 3000 * m.rnd(), a: .1, fall: 200, attack: 0, pan: m.rnd() * 2 - 1 }); } },

  /* ---------- low and strange ---------- */
  bubbles: { gain: 1.8, in: 'odd', name: 'Fish tank', about: 'Bubbles rising, a pump humming and a slow glow', bpm: 92, clean: true,
    start(m) { m.key = 98 * st(m.int(7)); m.next = 0; },
    bed: m => [[m.key / 2, .05], [m.key * .749, .02]], hiss: .012,
    step(m, i, t) { const bub = (at, f, a, pan) => m.add({ t: at, len: .05 + 26 / f, f: f * .72, slide: f * .5, bend: -5, a, fall: 20, attack: .004, tail: .01, pan }); if (--m.next < 0) { const n = 4 + m.int(12), p = m.rnd() * 1.4 - .7; let at = t; for (let k = 0; k < n; k++) { bub(at, 380 + 700 * m.rnd() + 45 * k, .1 + .07 * m.rnd(), p + .25 * Math.sin(k)); at += m.rate * (.03 + .07 * m.rnd()); } m.next = 8 + m.int(18); } if (m.maybe(.3)) bub(t + m.rnd() * m.sixteenth, 900 + 1300 * m.rnd(), .06, m.rnd() * 2 - 1); if (i % 8 === 0) m.add({ t, len: .5, f: 110, slide: 90, bend: 14, a: .16, fall: 7, attack: .01 });
      if (i % 64 === 0) pad(m, t, m.pick([[0, 7, 12, 16], [-2, 5, 10, 14], [-4, 3, 8, 15]]).map(n => m.key * 2 * st(n)), secs(m) * 68, .022, { cut: [250, 900, .3, 1.2], attack: 2.5, tail: 2.5 }); if (i % 16 === 6 && m.maybe(.6)) mallet(m, t, m.key * 4 * note(BRIGHT, m.int(7)), .08, { len: 1.6, fall: 3, pan: m.rnd() - .5, knock: .3 }); } },

  haunted: { in: 'odd', name: 'Haunted', about: 'A wavering whistle, creaking wood and a bell that is slightly wrong', bpm: 66,
    start(m) { m.key = 220 * st(m.int(6) - 2); m.wait = 3; m.at = 4; m.creak = 20; },
    bed: m => [[m.key / 4, .04], [m.key / 4 * 1.06, .022]], hiss: .02,
    step(m, i, t) { if (--m.wait < 0) { const S6 = [0, 1, 3, 5, 6, 8, 11, 12, 13], n = 3 + m.int(4), path = [], steps = []; for (let k = 0; k < n; k++) { m.at = Math.max(0, Math.min(8, m.at + m.pick([-2, -1, 1, 1, 2, -3]))); path.push(m.key * 2 * st(S6[m.at])); steps.push(m.sixteenth * m.pick([3, 4, 6])); } const len = steps.reduce((a, b) => a + b, 0) / m.rate + .8; m.add({ t, len, f: path[0], path, steps, a: .12, shake: .018, attack: .3, tail: .6, over: [.16, .05], pan: .2 }); m.wait = Math.round(len / secs(m)) + 4 + m.int(12); } if (--m.creak < 0) { const f = 90 + 80 * m.rnd(), p = m.rnd() * 1.6 - .8, n = 14 + m.int(22); let at = t; for (let k = 0; k < n; k++) { m.add({ syn: 1, t: at, len: .02, noise: 1, pass: 'band', cut: [f * 6 + k * 16, f * 6, 0, 9], a: .3, fall: 90, pan: p, attack: .0005 }); at += m.rate * (.018 + .03 * Math.sin(k / n * Math.PI)); } m.creak = 26 + m.int(50); }
      if (i % 32 === 0) { bell(m, t, m.key / 2, .2, { len: 6, fall: .6, ratio: 1.43, bright: 2 }); bell(m, t, m.key * .53, .09, { len: 5, fall: .8, ratio: 2.09, pan: .4 }); } if (i % 32 === 18) for (let k = 0; k < 2; k++) kick(m, t + k * .24 * m.rate, .4, { f: 60, from: 40, fall: 14 }); if (m.rnd() < .012) hiss(m, t, 4, .16, { low: .06, attack: 1.8, pan: m.rnd() * 1.4 - .7 }); } },

  talkbox: { in: 'odd', name: 'Talking box', about: 'A box that is learning to speak and only has the vowels', bpm: 108,
    start(m) { m.key = 110 * st(m.int(7) - 4); m.words = Array.from({ length: 4 }, () => Array.from({ length: 2 + m.int(4) }, () => [m.pick(['a', 'e', 'i', 'o', 'u']), m.pick([1, 1, 2, 3]), m.pick([0, 0, 0, 3, 5, 7, -2])])); m.kicks = euclid(m.pick([3, 5]), 16); },
    bed: () => [], hiss: .008,
    step(m, i, t) { const s = i % 16, bar = i >> 4, six = secs(m), w = m.words[bar % 4]; if (s === 0) { let at = t; for (const [v, n, k] of w) { sing(m, at, m.key * st(k), six * n * .86, .22, { say: v, attack: .015, tail: .03, pan: -.2 }); if (bar % 8 > 3) sing(m, at + m.sixteenth * 8, m.key * 1.5 * st(k), six * n * .8, .13, { say: v, attack: .015, tail: .03, pan: .5 }); at += n * m.sixteenth; } } if (s === 15 && bar % 4 === 3) m.words[m.int(4)] = Array.from({ length: 2 + m.int(4) }, () => [m.pick(['a', 'e', 'i', 'o', 'u']), m.pick([1, 1, 2]), m.pick([0, 0, 3, 5, 7])]);
      if (m.kicks[s]) kick(m, t, .7, { f: 50, from: 150, fall: 9 }); if (s % 8 === 4) { clap(m, t, .22); } if (s % 4 === 2) hat(m, t, .1, { pan: .3 }); else if (m.maybe(.3)) hat(m, t, .05, { pan: -.3 }); if (s % 4 === 0 || s === 7) m.add({ t, len: six * 1.6, f: m.key / 2 * st([0, 0, 3, -2][bar % 4]), a: .36, fall: 4, attack: .004, over: [.3, .1] }); if (m.maybe(.07)) m.add({ t, len: .12, f: 700 + 900 * m.rnd(), slide: -500, bend: 9, a: .09, attack: .003, pan: m.rnd() * 2 - 1 }); } },

  waltz: { in: 'odd', name: 'Broken waltz', about: 'A fairground organ in three, badly out of tune and proud of it', bpm: 132,
    start(m) { m.key = 131 * st(m.int(6) - 2); m.air = tune(m, 12, 4, 13); m.bent = Array.from({ length: 14 }, () => 1 + (m.rnd() - .5) * .022); },
    bed: () => [], hiss: .012,
    step(m, i, t) { const beat = Math.floor(i / 4) % 3, s = i % 12, bar = Math.floor(i / 12), d = [0, 0, 3, 4, 0, 5, 4, 0][bar % 8], six = secs(m), SET = [0, 2, 3, 5, 7, 8, 11], pipe = (at, n, up, len, a, pan) => { const f = m.key * up * note(SET, n) * m.bent[((n % 14) + 14) % 14]; m.add({ t: at, len, f, a, attack: .012, tail: .03, over: [.5, .28, .3, .06, .16], shake: .004, pan }); m.add({ t: at, len, f: f * 1.012, a: a * .55, attack: .02, tail: .03, over: [.4], pan }); }; if (s === 0) { pipe(t, d, .5, six * 3, .2, 0); kick(m, t, .5, { f: 55, from: 60, fall: 12 }); } if (s === 4 || s === 8) { for (const n of [2, 4, 7]) pipe(t, d + n, 1, six * 1.7, .045, -.4); hat(m, t, .1, { f: 4800, pan: .4 }); }
      if (s % 2 === 0 && (s % 4 === 0 || m.maybe(.5))) pipe(t, m.air[(s >> 1) + 6 * (bar % 2)] + (d > 3 ? 1 : 0), 2, six * 1.8, .07, .35); if (bar % 8 === 7 && s === 8) echo(m, t, .5, 8, .9, (at, g, k) => pipe(at, 14 + k, 1, .07, .05 * g, k / 4 - 1)); if (bar % 8 === 3 && s === 0 && m.rnd() < .5) m.fx('stop', 1, t); if (s === 11 && bar % 4 === 3) m.air[m.int(12)] = 4 + m.int(9); } },
});
/* the first thirteen, told which shelf they sit on */
for (const [k, g] of Object.entries({ rumble: 'odd', motor: 'dance', ticks: 'odd', room: 'odd', static: 'machines', reel: 'slow', swarm: 'odd', acid: 'dance', chip: 'dance', tide: 'slow', sonar: 'machines', garden: 'calm', tones: 'calm' })) STYLES[k].in = g;
const SHELVES = { dance: 'Dance', slow: 'Slow beats', tunes: 'Tunes', calm: 'Calm', machines: 'Machines', odd: 'Low and strange' };

/* sounds a person drops in */
const FX = {
  boom: { name: 'Boom', play(m, t, a) { m.add({ t, len: 1.9, f: 27, slide: 80, bend: 5, a: .95 * a, fall: 2.1, attack: .002 }); hiss(m, t, .3, .2 * a, { low: .12, fall: 12 }); } },
  swoop: { name: 'Swoop', play(m, t, a) { m.add({ t, len: .9, f: 1500, slide: -1430, bend: 2.6, a: .17 * a, fall: 0, attack: .5, over: [.3], pan: .3 }); hiss(m, t, .9, .1 * a, { low: .6, attack: .85 }); } },
  clicks: { name: 'Clicks', play(m, t, a) { let at = t; for (let k = 0; k < 18; k++) { click(m, at, .24 * a * (1 - k / 24), k % 2 ? .8 : -.8, 1500 + 170 * k); at += m.rate * .1 * .87 ** k + m.rate * .012; } } },
  static: { name: 'Static', play(m, t, a) { let at = t; while (at < t + m.rate * .8) { const len = .012 + .07 * m.rnd(); if (m.rnd() < .7) hiss(m, at, len, .24 * a, { pan: m.rnd() * 2 - 1, low: .1 + .9 * m.rnd() }); at += len * m.rate; } } },
  chirp: { name: 'Data', play(m, t, a) { for (let k = 0; k < 40; k++) m.add({ t: t + k * m.rate * .02, len: .02, f: [1200, 2200, 1800, 2400][m.int(4)], a: .085 * a, fall: 0, attack: .001, pan: k % 8 < 4 ? -.5 : .5 }); } },
  stop: { name: 'Tape stop', play(m, t) { m.stops.push(t); } },
};

self.Signals = ({ style = 'rumble', seed = 1, rate = 44100, knobs = {}, bar = 0 } = {}) => {
  let r = seed >>> 0; const rnd = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const K = { speed: 1, density: .7, drive: .3, dirt: .3, space: .25, tone: .8, chop: 0, ...knobs }, live = []; let now = 0, i = 0, due = 0, S, nz = seed | 1, tape = 1, stopAt = -1, bedPh = [], hum = 0, hL = 0, hR = 0, lL = 0, lR = 0, held = null, marks = [], crush = 0, cL = 0, cR = 0, dipAt = -1, dip = 1, dropping = false, bus = null;
  const m = { rate, rnd, knobs: K, stops: [], dips: [], duck(t = now) { this.dips.push(t); }, sixteenth: 0, int: n => Math.floor(rnd() * n), pick: a => a[Math.floor(rnd() * a.length)], maybe: p => rnd() < p * K.density * 1.43,
    cuts: [], moves: [], pump: .8, gap: 3,
    /* play `len` samples from `from` over and over, between t and end; or change one thing about the bus: gate, lp, hp, echo, hall, vol */
    cut(t, end, from, len, o = {}) { this.cuts.push({ t: Math.round(t), end: Math.round(end), from: Math.round(from), len: Math.max(64, Math.round(len)), back: 0, pitch: 1, fade: 1, ...o }); }, move(t, k, v) { this.moves.push([t, k, v]); },
    add(o) { if (live.length > 340) return; if (o.a > .012) this.mark(o.noise ? 'air' : o.f < 130 ? 'low' : o.f < 700 ? 'mid' : 'high', o.t, o.a, o.noise ? 0 : o.f); if (S.gain && !dropping) o.a *= S.gain; const t0 = Math.max(now, Math.round(o.t)); live.push({ quick: S.bus && !o.way && !o.path, attack: .003, fall: 0, pan: 0, slide: 0, bend: 0, noise: 0, ph: 0, lp: 0, shake: 0, now: o.f, k: 0, left: o.steps ? o.steps[0] : 0, ...o, t0, t1: t0 + Math.max(8, Math.round(o.len * rate)) }); },
    /* writes down what is heard when, for whoever shows it: a drum, a part, or just how high a note is */
    mark(k, t, v = 1, f = 0, n = 1) { marks.push({ k, t: Math.round(t), v, f, n }); if (marks.length > 3000) marks.splice(0, 1500); },
    fx(id, a = 1, t = now) { dropping = true; FX[id]?.play(m, t, a); dropping = false; } };
  const start = id => { S = STYLES[id] || STYLES.rumble; m.dips = []; dipAt = -1; dip = 1; m.cuts = []; m.moves = []; m.pump = .8; m.gap = 3; if (bus) { bus.until = now + rate * 3; bus.reset(); } if (S.bus) bus ||= Bus(); S.start(m); i = 0; due = now; bedPh = []; for (const v of live) v.t1 = Math.min(v.t1, Math.max(v.t0, now) + Math.round(rate * .25)); };
  const comb = (ms, fb) => ({ b: new Float32Array(Math.round((ms * rate) / 1000)), i: 0, fb, l: 0 }), rooms = [[comb(37.3, .8), comb(43.7, .78), comb(53.9, .76), comb(61.3, .74)], [comb(39.1, .8), comb(45.7, .78), comb(51.1, .76), comb(63.7, .74)]];
  /* one sample of a `syn` voice */
  const soft = (p, d) => (p < d ? ((p /= d), p + p - p * p - 1) : p > 1 - d ? ((p = (p - 1) / d), p * p + p + p + 1) : 0);
  const synth = (o, s, slow, j) => { let x;
    if (o.noise) { nz = (Math.imul(nz, 1664525) + 1013904223) | 0; x = nz / 2147483648; }
    else { if (o.path) { if (--o.left < 0 && o.k < o.path.length - 1) { o.k++; o.left = o.steps[o.k]; } o.now += (o.path[o.k] - o.now) * .0009; } const f = (o.path ? o.now : o.f + (o.slide ? o.slide * Math.exp(-s * o.bend) : 0)) * (o.shake ? 1 + o.shake * Math.sin(s * 33) : 1) * slow, d = f / rate; o.ph += d; if (o.ph > 1e6) o.ph -= 1e6; const p = o.ph - Math.floor(o.ph);
      if (o.wave === 'saw') x = 2 * p - 1 - soft(p, d); else if (o.wave === 'sq') { const q = p + .5 - (p >= .5 ? 1 : 0); x = (p < .5 ? 1 : -1) + soft(p, d) - soft(q, d); x *= .7; } else if (o.wave === 'tri') x = 1 - 4 * Math.abs(p - .5); else x = o.fm ? Math.sin(TAU * o.ph + o.fm[1] * Math.exp(-s * o.fm[2]) * Math.sin(TAU * o.ph * o.fm[0])) : Math.sin(TAU * p); }
    if (o.cut) { if (o.g === undefined || !(j & 15)) { const c = Math.max(30, Math.min(rate * .45, o.cut[1] + (o.cut[0] - o.cut[1]) * Math.exp(-s * o.cut[2]))), g = Math.tan((Math.PI * c) / rate); o.kq = 1 / o.cut[3]; o.g = 1 / (1 + g * (g + o.kq)); o.g2 = g * o.g; o.g3 = g * o.g2; o.z1 ??= 0; o.z2 ??= 0; } const v3 = x - o.z2, v1 = o.g * o.z1 + o.g2 * v3, v2 = o.z2 + o.g2 * o.z1 + o.g3 * v3; o.z1 = 2 * v1 - o.z1; o.z2 = 2 * v2 - o.z2; x = o.pass === 'band' ? v1 * o.kq : o.pass === 'high' ? x - o.kq * v1 - v2 : v2; }
    return x; };
  /* a voice of a `bus` style, sixteen samples at a time: how loud, how high and how open it is are worked out
     at the ends of each sixteen and drawn straight between, which costs a fraction of the plain way below.
     The sixteens are counted from the beginning of time, so it comes out the same however it is asked for. */
  const brisk = (o, a0, a1, motor, low, L, R, BL, BR, SE) => {
    const lg = Math.min(1, 1 - o.pan) * o.a, rg = Math.min(1, 1 + o.pan) * o.a, tail = (o.tail || Math.min(.02, o.len * .3)) * rate, many = o.wave === 'super', TL = o.bus ? BL : L, TR = o.bus ? BR : R, plain = !o.syn && o.noise, shapes = o.wave;
    if (many && !o.ps) { const n = o.many || 7, sp = o.spread ?? .011; o.ps = new Float64Array(n); o.rs = new Float64Array(n); o.gl = new Float64Array(n); o.gr = new Float64Array(n); let ran = (o.t0 * 31 + Math.round(o.f * 977)) | 0; for (let k = 0; k < n; k++) { ran = (Math.imul(ran ^ (ran >>> 13), 1664525) + 1013904223) | 0; o.ps[k] = (ran >>> 0) / 4294967296; const e = n > 1 ? k / (n - 1) * 2 - 1 : 0, w = (k % 2 ? 1 : -1) * Math.abs(e) * (o.wide ?? .9); o.rs[k] = 1 + sp * e * (.6 + .4 * Math.abs(e)); o.gl[k] = Math.sqrt((1 - w) / 2) * 1.414 / Math.sqrt(n); o.gr[k] = Math.sqrt((1 + w) / 2) * 1.414 / Math.sqrt(n); } }
    o.z ||= new Float64Array(4); const z = o.z, env = at => { const s = Math.max(0, at - o.t0) / rate; return (o.attack ? Math.min(1, s / o.attack) : 1) * (o.fall ? Math.exp(-s * o.fall) : 1) * Math.max(0, Math.min(1, (o.t1 - at) / tail)) * (o.sway ? .8 + .2 * Math.sin(s * TAU * o.sway) : 1); };
    for (let at = a0; at < a1; ) { const c0 = at - (at & 15), stop = Math.min(a1, c0 + 16), s = Math.max(0, c0 - o.t0) / rate, mo = motor[at - now], e0 = env(c0), e1 = env(c0 + 16); if (e0 * o.a < 6e-5 && e1 < e0 && s > .02 && (!o.attack || s > o.attack)) { o.t1 = at; return; }
      const loud = (mo < .99 ? .35 + .65 * mo : 1) * (low && o.duck ? 1 - o.duck * low[at - now] : 1), d = o.noise ? 0 : (o.f + (o.slide ? o.slide * Math.exp(-s * o.bend) : 0)) * (o.shake ? 1 + o.shake * (many ? Math.min(1, s * 2.5) : 1) * Math.sin(s * (many ? 35 : 33)) : 1) * mo / rate; let A = 0, G2 = 0, G3 = 0, kq = 0;
      if (o.cut) { let c = o.cut[1] + (o.cut[0] - o.cut[1]) * Math.exp(-s * o.cut[2]); if (o.wob) c *= 2 ** (o.wob[1] * Math.sin(TAU * (o.wob[0] * s + (o.wob[2] || 0)))); c = Math.max(30, Math.min(rate * .45, c)); const g = Math.tan((Math.PI * c) / rate); kq = 1 / o.cut[3]; A = 1 / (1 + g * (g + kq)); G2 = g * A; G3 = g * G2; }
      const i0 = o.fm ? o.fm[1] * Math.exp(-s * o.fm[2]) / TAU : 0, i1 = o.fm ? o.fm[1] * Math.exp(-(s + 16 / rate) * o.fm[2]) / TAU : 0, pass = o.pass, rn = plain ? 1 / Math.sqrt(o.noise) : 0;
      for (; at < stop; at++) { const u = (at - c0) / 16, v = (e0 + (e1 - e0) * u) * loud, j = at - now; let x = 0, y = 0;
        if (many) { const { ps, rs, gl, gr } = o; for (let k = 0; k < ps.length; k++) { const w = d * rs[k]; let p = ps[k] + w; if (p >= 1) p -= 1; ps[k] = p; const q = 2 * p - 1 - soft(p, w); x += q * gl[k]; y += q * gr[k]; } }
        else if (o.noise) { nz = (Math.imul(nz, 1664525) + 1013904223) | 0; x = nz / 2147483648; if (plain) { o.lp += (x - o.lp) * o.noise; x = o.lp * rn; } }
        else { let p = o.ph + d; if (p >= 1) p -= p | 0; else if (p < 0) p -= Math.floor(p); o.ph = p;
          if (shapes === 'saw') x = 2 * p - 1 - soft(p, d); else if (shapes === 'sq') { const q = p + .5 - (p >= .5 ? 1 : 0); x = ((p < .5 ? 1 : -1) + soft(p, d) - soft(q, d)) * .7; } else if (shapes === 'tri') x = 1 - 4 * Math.abs(p - .5);
          else if (o.fm) { let q = (o.ph2 || 0) + d * o.fm[0]; q -= Math.floor(q); o.ph2 = q; x = sn(p + (i0 + (i1 - i0) * u) * sn(q)); } else { x = sn(p); if (o.over) for (let h = 0; h < o.over.length; h++) if (o.over[h]) x += o.over[h] * sn(p * (h + 2)); } }
        if (o.cut) { let a = z[0], b = z[1], v3 = x - b, v1 = A * a + G2 * v3, v2 = b + G2 * a + G3 * v3; z[0] = 2 * v1 - a; z[1] = 2 * v2 - b; x = pass === 'band' ? v1 * kq : pass === 'high' ? x - kq * v1 - v2 : v2; if (many) { a = z[2]; b = z[3]; v3 = y - b; v1 = A * a + G2 * v3; v2 = b + G2 * a + G3 * v3; z[2] = 2 * v1 - a; z[3] = 2 * v2 - b; y = pass === 'band' ? v1 * kq : pass === 'high' ? y - kq * v1 - v2 : v2; } }
        if (o.push) { x = bent(x * o.push); if (many) y = bent(y * o.push); } if (!many) y = x; x *= v; y *= v; TL[j] += x * lg; TR[j] += y * rg; if (o.send) SE[j] += x * o.a * o.send; } } };

  /* the second path of a `bus` style: chopped, gated, filtered, echoed, and put in a hall */
  const Bus = () => {
    const N = Math.round(rate * 9), rl = new Float32Array(N), rr = new Float32Array(N), E = Math.round(rate * 2), el = new Float32Array(E), er = new Float32Array(E), line = ms => ({ b: new Float32Array(Math.round(ms * rate / 1000)), i: 0, l: 0 }), pre = [line(11.3), line(7.1), line(3.7)], tank = [47.3, 53.9, 61.7, 71.3, 79.7, 89.9, 97.1, 107.3].map(line), v = new Float64Array(8), wait = line(18);
    let cut = null, was = 0, wasR = 0, cx = 0, cy = 0, from = -1, now_ = {}, to = {}, la = [0, 0, 0, 0], ha = [0, 0, 0, 0], G = null, H = null, fl = 0, fr = 0, hp = 0, al = 0, ar = 0; const START = { gate: 1, lp: 18000, hp: 20, echo: .2, hall: .22, vol: 1 };
    const svf = (c, q) => { const g = Math.tan(Math.PI * Math.min(rate * .45, c) / rate), k = 1 / q, a = 1 / (1 + g * (g + k)); return [a, g * a, g * g * a, k]; }, run = (z, o, F, x, high) => { const v3 = x - z[o + 1], v1 = F[0] * z[o] + F[1] * v3, v2 = z[o + 1] + F[1] * z[o] + F[2] * v3; z[o] = 2 * v1 - z[o]; z[o + 1] = 2 * v2 - z[o + 1]; return high ? x - F[3] * v1 - v2 : v2; };
    const me = { until: 0, reset() { to = { ...START }; cut = null; if (!now_.vol) now_ = { ...START }; },
      run(L, R, BL, BR, SE, low, motor, n) { const dl = Math.max(200, Math.min(E - 2, Math.round(m.gap * m.sixteenth))), room = .35 + m.knobs.space * 2.6, glide = 1 - Math.exp(-1 / (rate * .025)), snap = 1 - Math.exp(-1 / (rate * .0025));
        for (let j = 0; j < n; j++) { const at = now + j; while (m.moves.length && m.moves[0][0] <= at) { const [, k, x] = m.moves.shift(); to[k] = x; } const P = now_; P.gate += (to.gate - P.gate) * snap; P.lp += (to.lp - P.lp) * glide; P.hp += (to.hp - P.hp) * glide; P.echo += (to.echo - P.echo) * glide; P.hall += (to.hall - P.hall) * glide; P.vol += (to.vol - P.vol) * glide;
          let x = BL[j], y = BR[j]; rl[at % N] = x; rr[at % N] = y;
          while (m.cuts.length && m.cuts[0].t <= at) cut = m.cuts.shift(); if (cut && at >= cut.end) cut = null; let src = -1;
          if (cut) { const d = (at - cut.t) % cut.len, k = Math.floor((at - cut.t) / cut.len), pos = Math.min(at, cut.from + (cut.back ? cut.len - 1 - d : d * cut.pitch)), a = Math.floor(pos), u = pos - a, i0 = ((a % N) + N) % N, i1 = a + 1 > at ? i0 : (i0 + 1) % N, e = cut.fade ** k; x = (rl[i0] + (rl[i1] - rl[i0]) * u) * e; y = (rr[i0] + (rr[i1] - rr[i0]) * u) * e; src = cut.t + k; }
          /* where one slice meets another, the step between them is worn away instead of heard as a click */
          if (src !== from) { cx = was - x; cy = wasR - y; from = src; } cx *= .985; cy *= .985; x += cx; y += cy; was = x; wasR = y;
          const v0 = 2 * P.gate * P.vol * (low ? 1 - m.pump * low[j] : 1); x *= v0; y *= v0; al += (x - al) * .28; ar += (y - ar) * .28; x += (x - al) * .9; y += (y - ar) * .9; /* a little air */
          if (!(at & 15) || !G) { G = svf(P.lp, P.lp > 15000 ? .7 : 1.1); H = svf(P.hp, .7); } if (P.lp < 17000) { x = run(la, 0, G, x); y = run(la, 2, G, y); } if (P.hp > 26) { x = run(ha, 0, H, x, 1); y = run(ha, 2, H, y, 1); }
          const p = (((at - dl) % E) + E) % E, a = el[p], b = er[p]; fl += (b - fl) * .3; fr += (a - fr) * .3; el[at % E] = (x * .8 + y * .2) * P.echo * (.4 + m.knobs.space * 2.4) + fl * .46; er[at % E] = fr * .62; 
          /* the hall: smeared, then eight long loops that feed each other */
          let w = (x + y) * .5 * P.hall + (a + b) * .2 + SE[j]; hp += (w - hp) * .028; w -= hp; const q = wait.b[wait.i]; wait.b[wait.i] = w; if (++wait.i >= wait.b.length) wait.i = 0; w = q; for (const c of pre) { const z = c.b[c.i], o = z - w * .62; c.b[c.i] = w + o * .62; if (++c.i >= c.b.length) c.i = 0; w = o; }
          let sum = 0; for (let k = 0; k < 8; k++) { const c = tank[k]; v[k] = c.b[c.i]; sum += v[k]; } sum *= .25; for (let k = 0; k < 8; k++) { const c = tank[k]; c.l += (v[k] - sum - c.l) * .55; c.b[c.i] = c.l * .86 + (k & 1 ? w : -w) * .5; if (++c.i >= c.b.length) c.i = 0; } const hall = room * (low ? 1 - .45 * low[j] : 1);
          L[j] += x + a + (v[0] + v[2] - v[4] - v[6]) * hall * .5; R[j] += y + b + (v[1] + v[3] - v[5] - v[7]) * hall * .5; } } }; me.reset(); return me; };

  const KEEP = Math.round(rate * 2), ring = [new Float32Array(KEEP), new Float32Array(KEEP)]; start(style); i = Math.max(0, Math.round(bar)) * 16;
  return { knobs: K, get beat() { return i >> 2; }, get bpm() { return S.bpm * K.speed; }, style: start, fx: (id, a) => m.fx(id, a),
    /* hold: the last eighth note over and over */
    hold(on) { held = on ? { at: now, len: Math.min(KEEP - 1, Math.round(m.sixteenth * 2)) } : null; },
    /** Everything written down since this was last asked, and how far it has got. */
    get at() { return now; }, get name() { return Object.keys(STYLES).find(k => STYLES[k] === S); }, drain() { const l = marks; marks = []; return l; },
    next(n) {
      const L = new Float32Array(n), R = new Float32Array(n), end = now + n;
      while (due < end) { m.sixteenth = (rate * 60) / S.bpm / 4 / K.speed; m.mark('', due, i); S.step(m, i, Math.round(due)); i++; due += m.sixteenth; }
      /* the motor: down to nothing in half a second, and back */
      const motor = new Float32Array(n); for (let j = 0; j < n; j++) { const at = now + j; while (m.stops.length && m.stops[0] <= at) stopAt = m.stops.shift(); const s = stopAt < 0 ? 9 : (at - stopAt) / rate; tape = s < .6 ? Math.max(.02, 1 - (s / .6) ** 1.5) : s < .95 ? Math.min(1, .02 + ((s - .6) / .35) ** 2) : 1; motor[j] = tape; }
      const low = S.ducks ? new Float32Array(n) : null; if (low) for (let j = 0; j < n; j++) { const at = now + j; while (m.dips.length && m.dips[0] <= at) dipAt = m.dips.shift(); dip += ((dipAt < 0 ? 0 : Math.exp((-(at - dipAt) / rate) * S.ducks)) - dip) * .012; low[j] = dip; }
      const two = bus && (S.bus || now < bus.until), BL = two && new Float32Array(n), BR = two && new Float32Array(n), SE = two && new Float32Array(n);
      for (let v = live.length; v--; ) { const o = live[v]; if (o.t0 >= end) continue; const from = Math.max(0, o.t0 - now), to = Math.min(n, o.t1 - now), lg = Math.min(1, 1 - o.pan) * o.a, rg = Math.min(1, 1 + o.pan) * o.a, tail = (o.tail || Math.min(.02, o.len * .3)) * rate;
        if (o.quick) brisk(o, now + from, now + to, motor, low, L, R, BL, BR, SE); else
        for (let j = from; j < to; j++) { const at = now + j, s = (at - o.t0) / rate, env = (o.attack ? Math.min(1, s / o.attack) : 1) * (o.fall ? Math.exp(-s * o.fall) : 1) * Math.min(1, (o.t1 - at) / tail) * (o.sway ? .8 + .2 * Math.sin(s * TAU * o.sway) : 1); let x, y;
          if (o.syn) x = synth(o, s, motor[j], j); else
          if (o.noise) { nz = (Math.imul(nz, 1664525) + 1013904223) | 0; o.lp += (nz / 2147483648 - o.lp) * o.noise; x = o.lp / Math.sqrt(o.noise); }
          else { if (o.path) { if (--o.left < 0 && o.k < o.path.length - 1) { o.k++; o.left = o.steps[o.k]; } o.now += (o.path[o.k] - o.now) * .0009; } const f = (o.path ? o.now : o.f + o.slide * Math.exp(-s * o.bend)) * (1 + o.shake * Math.sin(s * 33)); o.ph += (TAU * f * motor[j]) / rate; x = Math.sin(o.ph); if (o.over) for (let h = 0; h < o.over.length; h++) x += o.over[h] * Math.sin(o.ph * (h + 2)); if (o.way) { y = Math.cos(o.ph) * o.way; if (o.over) for (let h = 0; h < o.over.length; h++) y += o.over[h] * Math.cos(o.ph * (h + 2)) * o.way; } }
          const loud = env * (motor[j] < .99 ? .35 + .65 * motor[j] : 1) * (low && o.duck ? 1 - o.duck * low[j] : 1); if (two && o.bus) { BL[j] += x * loud * lg; BR[j] += (y ?? x) * loud * rg; } else { L[j] += x * loud * lg; R[j] += (y ?? x) * loud * rg; } if (two && o.send) SE[j] += x * loud * o.a * o.send; }
        if (o.t1 <= end) live.splice(v, 1); }
      if (two) bus.run(L, R, BL, BR, SE, low, motor, n);
      const bed = S.bed(m), noise = (S.hiss || .006) * K.dirt * 3; bed.forEach(([f, a], b) => { let p = bedPh[b] || 0; for (let j = 0; j < n; j++) { p += (TAU * f * motor[j]) / rate; const s = Math.min(1, (now + j) / rate / .4) * a; L[j] += Math.sin(p) * s; R[j] += Math.sin(p + .7) * s; } bedPh[b] = p % TAU; });
      const drive = S.clean ? Math.max(0, K.drive - .3) / .7 : K.drive, push = 1 + drive * drive * 9, back = 1 / Math.tanh(.55 * push) * .55, wet = K.space * .2, cut = Math.min(1, .015 + K.tone * K.tone * .985), step = K.dirt > .6 ? 1 + Math.round((K.dirt - .6) * 22) : 1;
      for (let j = 0; j < n; j++) { const at = now + j; nz = (Math.imul(nz, 1664525) + 1013904223) | 0; const a = nz / 2147483648; nz = (Math.imul(nz, 1664525) + 1013904223) | 0; const b = nz / 2147483648; hum += TAU * .37 / rate; const sea = noise * (.8 + .2 * Math.sin(hum)); hL += (a - hL) * .42; hR += (b - hR) * .42;
        let x = Math.tanh((L[j] + hL * sea) * push) * back, y = Math.tanh((R[j] + hR * sea) * push) * back; if (step > 1) { if (crush-- <= 0) { crush = step; cL = Math.round(x * 24) / 24; cR = Math.round(y * 24) / 24; } x = cL; y = cR; }
        for (const [side, room] of rooms.entries()) { const dry = side ? y : x; let w = 0; for (const c of room) { const e = c.b[c.i]; c.l += (e - c.l) * .4; c.b[c.i] = dry * .5 + c.l * c.fb; if (++c.i >= c.b.length) c.i = 0; w += e; } if (side) y += w * wet; else x += w * wet; }
        lL += (x - lL) * cut; lR += (y - lR) * cut; x = Math.tanh(lL * 1.1) * .9; y = Math.tanh(lR * 1.1) * .9;
        if (held) { const p = (((held.at - held.len + ((at - held.at) % held.len)) % KEEP) + KEEP) % KEEP, d = (at - held.at) % held.len, e = Math.min(1, d / 60, (held.len - d) / 60); x = ring[0][p] * e; y = ring[1][p] * e; } else { ring[0][at % KEEP] = x; ring[1][at % KEEP] = y; } L[j] = x; R[j] = y; }
      now = end; return [L, R];
    } };
};
/* What is being heard just now, for a picture that shows the music itself (code/stage.js): `tape` is everything
   written down lately, in order, and `at` the sample that is sounding. Whoever plays an engine keeps one of these. */
self.Signals.Notes = (rate = 44100, keep = 30) => { const tape = []; return { rate, tape, style: '', at: 0,
  take(e, off = 0) { this.style = e.name || this.style; for (const o of e.drain()) { o.t += off; let i = tape.length; while (i && tape[i - 1].t > o.t) i--; tape.splice(i, 0, o); } if (keep) { const old = tape.length && tape[tape.length - 1].t - keep * rate; let n = 0; while (n < tape.length && tape[n].t < old) n++; if (n > 400) tape.splice(0, n); } },
  /** From here on, this is what is heard. */
  now(at) { this.at = at; self.Signals.heard = this; return this; }, clear() { tape.length = 0; this.at = 0; } }; };
self.Signals.heard = null;
self.Signals.STYLES = STYLES; self.Signals.SHELVES = SHELVES; self.Signals.FX = FX;
self.Signals.KIT = { st, note, MINOR, DORIAN, MAJOR, FIVE, BRIGHT, MOUTH, euclid, tune, hiss, snare, clap, hat, shaker, rim, pluck, bell, mallet, keys, pad, sing };
}
