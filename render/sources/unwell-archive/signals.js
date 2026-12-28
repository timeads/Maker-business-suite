/* Unwell signals: a sound engine for low pulses, clicks, tape and static.

   Plain arithmetic, no Web Audio, so a film and the live page hear the same
   thing from the same seed. It writes itself a step at a time, so every knob
   can be turned while it plays.

     const s = Signals({ style: 'rumble', seed: 7, rate: 44100 });
     const [left, right] = s.next(1024);     // the next 1,024 samples
     s.knobs.drive = .8;  s.style('ticks');  s.fx('boom');  s.hold(true);

   A new style is one entry in STYLES: its speed, what is always there (`bed`)
   and what a sixteenth note adds (`step`). `way` turns a voice round the two
   ears, one way or the other; a `clean` style stays pure until Drive is up. */
{
const TAU = Math.PI * 2;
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

/* sounds a person drops in */
const FX = {
  boom: { name: 'Boom', play(m, t, a) { m.add({ t, len: 1.9, f: 27, slide: 80, bend: 5, a: .95 * a, fall: 2.1, attack: .002 }); hiss(m, t, .3, .2 * a, { low: .12, fall: 12 }); } },
  swoop: { name: 'Swoop', play(m, t, a) { m.add({ t, len: .9, f: 1500, slide: -1430, bend: 2.6, a: .17 * a, fall: 0, attack: .5, over: [.3], pan: .3 }); hiss(m, t, .9, .1 * a, { low: .6, attack: .85 }); } },
  clicks: { name: 'Clicks', play(m, t, a) { let at = t; for (let k = 0; k < 18; k++) { click(m, at, .24 * a * (1 - k / 24), k % 2 ? .8 : -.8, 1500 + 170 * k); at += m.rate * .1 * .87 ** k + m.rate * .012; } } },
  static: { name: 'Static', play(m, t, a) { let at = t; while (at < t + m.rate * .8) { const len = .012 + .07 * m.rnd(); if (m.rnd() < .7) hiss(m, at, len, .24 * a, { pan: m.rnd() * 2 - 1, low: .1 + .9 * m.rnd() }); at += len * m.rate; } } },
  chirp: { name: 'Data', play(m, t, a) { for (let k = 0; k < 40; k++) m.add({ t: t + k * m.rate * .02, len: .02, f: [1200, 2200, 1800, 2400][m.int(4)], a: .085 * a, fall: 0, attack: .001, pan: k % 8 < 4 ? -.5 : .5 }); } },
  stop: { name: 'Tape stop', play(m, t) { m.stops.push(t); } },
};

self.Signals = ({ style = 'rumble', seed = 1, rate = 44100, knobs = {} } = {}) => {
  let r = seed >>> 0; const rnd = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const K = { speed: 1, density: .7, drive: .3, dirt: .3, space: .25, tone: .8, ...knobs }, live = []; let now = 0, i = 0, due = 0, S, nz = seed | 1, tape = 1, stopAt = -1, bedPh = [], hum = 0, hL = 0, hR = 0, lL = 0, lR = 0, held = null, crush = 0, cL = 0, cR = 0;
  const m = { rate, rnd, knobs: K, stops: [], sixteenth: 0, int: n => Math.floor(rnd() * n), pick: a => a[Math.floor(rnd() * a.length)], maybe: p => rnd() < p * K.density * 1.43,
    add(o) { if (live.length > 260) return; const t0 = Math.max(now, Math.round(o.t)); live.push({ attack: .003, fall: 0, pan: 0, slide: 0, bend: 0, noise: 0, ph: 0, lp: 0, shake: 0, now: o.f, k: 0, left: o.steps ? o.steps[0] : 0, ...o, t0, t1: t0 + Math.max(8, Math.round(o.len * rate)) }); },
    fx(id, a = 1, t = now) { FX[id]?.play(m, t, a); } };
  const start = id => { S = STYLES[id] || STYLES.rumble; S.start(m); i = 0; due = now; bedPh = []; for (const v of live) v.t1 = Math.min(v.t1, Math.max(v.t0, now) + Math.round(rate * .25)); };
  const comb = (ms, fb) => ({ b: new Float32Array(Math.round((ms * rate) / 1000)), i: 0, fb, l: 0 }), rooms = [[comb(37.3, .8), comb(43.7, .78), comb(53.9, .76), comb(61.3, .74)], [comb(39.1, .8), comb(45.7, .78), comb(51.1, .76), comb(63.7, .74)]];
  const KEEP = Math.round(rate * 2), ring = [new Float32Array(KEEP), new Float32Array(KEEP)]; start(style);
  return { knobs: K, get beat() { return i >> 2; }, get bpm() { return S.bpm * K.speed; }, style: start, fx: (id, a) => m.fx(id, a),
    /* hold: the last eighth note over and over */
    hold(on) { held = on ? { at: now, len: Math.min(KEEP - 1, Math.round(m.sixteenth * 2)) } : null; },
    next(n) {
      const L = new Float32Array(n), R = new Float32Array(n), end = now + n;
      while (due < end) { m.sixteenth = (rate * 60) / S.bpm / 4 / K.speed; S.step(m, i, Math.round(due)); i++; due += m.sixteenth; }
      /* the motor: down to nothing in half a second, and back */
      const motor = new Float32Array(n); for (let j = 0; j < n; j++) { const at = now + j; while (m.stops.length && m.stops[0] <= at) stopAt = m.stops.shift(); const s = stopAt < 0 ? 9 : (at - stopAt) / rate; tape = s < .6 ? Math.max(.02, 1 - (s / .6) ** 1.5) : s < .95 ? Math.min(1, .02 + ((s - .6) / .35) ** 2) : 1; motor[j] = tape; }
      for (let v = live.length; v--; ) { const o = live[v]; if (o.t0 >= end) continue; const from = Math.max(0, o.t0 - now), to = Math.min(n, o.t1 - now), lg = Math.min(1, 1 - o.pan) * o.a, rg = Math.min(1, 1 + o.pan) * o.a, tail = (o.tail || Math.min(.02, o.len * .3)) * rate;
        for (let j = from; j < to; j++) { const at = now + j, s = (at - o.t0) / rate, env = (o.attack ? Math.min(1, s / o.attack) : 1) * (o.fall ? Math.exp(-s * o.fall) : 1) * Math.min(1, (o.t1 - at) / tail) * (o.sway ? .8 + .2 * Math.sin(s * TAU * o.sway) : 1); let x, y;
          if (o.noise) { nz = (Math.imul(nz, 1664525) + 1013904223) | 0; o.lp += (nz / 2147483648 - o.lp) * o.noise; x = o.lp / Math.sqrt(o.noise); }
          else { if (o.path) { if (--o.left < 0 && o.k < o.path.length - 1) { o.k++; o.left = o.steps[o.k]; } o.now += (o.path[o.k] - o.now) * .0009; } const f = (o.path ? o.now : o.f + o.slide * Math.exp(-s * o.bend)) * (1 + o.shake * Math.sin(s * 33)); o.ph += (TAU * f * motor[j]) / rate; x = Math.sin(o.ph); if (o.over) for (let h = 0; h < o.over.length; h++) x += o.over[h] * Math.sin(o.ph * (h + 2)); if (o.way) { y = Math.cos(o.ph) * o.way; if (o.over) for (let h = 0; h < o.over.length; h++) y += o.over[h] * Math.cos(o.ph * (h + 2)) * o.way; } }
          const loud = env * (motor[j] < .99 ? .35 + .65 * motor[j] : 1); L[j] += x * loud * lg; R[j] += (y ?? x) * loud * rg; }
        if (o.t1 <= end) live.splice(v, 1); }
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
self.Signals.STYLES = STYLES; self.Signals.FX = FX;
}
