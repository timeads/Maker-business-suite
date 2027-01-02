/* A track written down as plain words and numbers, and the player for it.

   A recipe is data, never code: whoever writes it (breaks.js, or Claude from a
   description) can only pick from what is listed here, and everything is checked and
   kept within bounds before a note is heard.

     const r = Recipe.read(x);          // text or an object: a clean recipe, or null
     const id = Recipe.learn(r);        // from then on a style like any other: 'own:' + id
     Recipe.text(r);                    // the one way it is written, to keep with a scene or a film
     Recipe.lines(r);                   // the same, laid out to be read (code/stage.js)
     Recipe.even(r);                    // the same recipe, as loud as the others

   Drums are patterns of sixteenths, sixteen to a bar: x loud, o softer, - quiet, r twice
   in the time of one, . nothing. A part's notes are written with a space between, one to a
   sixteenth: 1 to 7 are steps of the scale (1 is where the chord or the key starts), ' after
   one is an octave up and , an octave down, x is the whole chord, * any note of it, - holds
   the last one on and . is nothing. ! after a note is loud and ? is now and then. Bars may
   be set apart with |. */
self.Recipe = (() => {
const { st, MINOR, DORIAN, MAJOR, pluck, bell, mallet, keys, hat, shaker, rim } = Signals.KIT, { track, stack, tone, low, saws, vox, grand, organ, sub, bass, reese, squelch, crash, tom, conga, thump, slap } = Signals.CLUB;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const SCALES = { minor: MINOR, dorian: DORIAN, major: MAJOR, phrygian: [0, 1, 3, 5, 7, 8, 10], harmonic: [0, 2, 3, 5, 7, 8, 11] }, KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FLAT = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' }, SECTIONS = ['in', 'groove', 'drop', 'break', 'build'];

/* ---------- drums ---------- */
/* a drummer in a room, taken off an old record: every piece can be played higher or lower, which is what cutting a break up sounds like */
const KITS = {
  break: { name: 'an old break', push: 2, f: 56, snare: 196, bright: 1, room: .1, ring: 1 },
  dusty: { name: 'a worn record', push: 2.6, f: 60, snare: 178, bright: .62, room: .14, ring: 1.2 },
  soft: { name: 'brushed and round', push: 1.3, f: 52, snare: 205, bright: .9, room: .12, ring: .7 },
  steel: { name: 'hard and metal', push: 4.2, f: 50, snare: 226, bright: 1.25, room: .06, ring: .8 },
  club: { name: 'a club machine', club: 1 }, box: { name: 'a drum machine', push: 1.4, f: 44, snare: 188, bright: 1.15, room: .05, ring: .6, long: 1 },
};
const HIT = {
  kick(m, t, v, k, up) { m.add({ syn: 1, t, len: k.long ? .7 : .26, f: k.f * up, slide: 118 * up, bend: 40, a: .5 * v, fall: k.long ? 4.2 : 10.5, attack: .001, push: k.push }); m.add({ t, len: .05, f: 390 * up, slide: 900, bend: 120, a: .12 * v, fall: 75, attack: 0 }); m.add({ syn: 1, t, len: .03, noise: 1, pass: 'band', cut: [3000 * k.bright * up, 2200, 30, 1], a: .12 * v, fall: 110, attack: 0 }); m.add({ syn: 1, t, len: .16, noise: 1, pass: 'band', cut: [420 * up, 300, 6, .8], a: .05 * v * k.ring, fall: 20, attack: .004, send: k.room }); m.duck(t); },
  snare(m, t, v, k, up) { const f = k.snare * up, soft = v < .5; for (const [x, a, fall] of [[1, .3, 17], [1.69, .16, 23]]) m.add({ t, len: .2, f: f * x, slide: 70 * up, bend: 50, a: a * v * k.ring, fall, attack: .001 }); m.add({ syn: 1, t, len: soft ? .1 : .3, noise: 1, pass: 'high', cut: [1500 * k.bright * up, 2300 * k.bright * up, 9, .8], a: .3 * v, fall: soft ? 30 : 15.5, attack: .001, push: k.push * .6, send: k.room }); m.add({ syn: 1, t, len: .07, noise: 1, pass: 'band', cut: [2500 * k.bright * up, 1900 * k.bright * up, 20, 1.3], a: .42 * v, fall: 44, attack: 0, send: soft ? 0 : k.room * 1.6 }); },
  ghost(m, t, v, k, up) { HIT.snare(m, t, v * .3, k, up * .97); },
  hat(m, t, v, k, up) { m.add({ syn: 1, t, len: .06, noise: 1, pass: 'high', cut: [6400 * k.bright * up, 7000 * k.bright * up, 0, .8], a: .17 * v, fall: 62, pan: .14, attack: .001 }); m.add({ syn: 1, t, len: .05, f: 4130 * k.bright * up, fm: [1.47, 2.1, 20], a: .035 * v, fall: 70, pan: .14, attack: .001 }); },
  open(m, t, v, k, up) { m.add({ syn: 1, t, len: .3, noise: 1, pass: 'high', cut: [5600 * k.bright * up, 6200 * k.bright * up, 0, .8], a: .2 * v, fall: 12, pan: .16, attack: .001, send: k.room * .5 }); },
  ride(m, t, v, k, up) { m.add({ syn: 1, t, len: .5, f: 4310 * up, fm: [1.483, 2.2, 1.4], a: .055 * v, fall: 7.5, pan: -.28, attack: .001 }); m.add({ syn: 1, t, len: .3, noise: 1, pass: 'high', cut: [7600 * k.bright, 7600 * k.bright, 0, .7], a: .1 * v, fall: 15, pan: -.2, attack: .001 }); },
  clap: (m, t, v, k) => slap(m, t, .36 * v, { send: .16 + k.room, f: 1400 * k.bright }), shaker: (m, t, v) => shaker(m, t, .2 * v, .35), rim: (m, t, v) => rim(m, t, .24 * v, -.35), tom: (m, t, v, k, up, s) => tom(m, t, .26 * v, [150, 120, 98, 82][s & 3] * up, s % 2 ? .4 : -.4), conga: (m, t, v, k, up, s) => conga(m, t, .2 * v, s % 3 === 0, s % 2 ? .45 : -.4), crash: (m, t, v) => crash(m, t, .2 * v),
};
const CLUB = { ...HIT, kick: (m, t, v) => thump(m, t, .56 * v), snare: (m, t, v) => Signals.KIT.snare(m, t, .5 * v, { fall: 22, high: 1900 }), clap: (m, t, v) => slap(m, t, .46 * v), hat: (m, t, v, k, up, s) => hat(m, t, .2 * v, { pan: s % 2 ? .22 : -.12, f: 8200 }), open: (m, t, v) => hat(m, t, .32 * v, { open: 1, pan: .12, f: 7000 }) };
const CUT = ['kick', 'snare', 'ghost', 'hat', 'open', 'ride'], LEVEL = { x: 1, o: .62, '-': .34, r: .8 };

/* ---------- what plays the notes ---------- */
/* `n` the pitches, `len` seconds, `a` how loud, `p` the part: open, send, glide (the pitch before), pan */
const each = (n, play) => n.forEach((f, j) => play(f, n.length > 1 ? (j / (n.length - 1) - .5) * 1.1 : 0, j));
const wide = (m, p) => ({ pan: p.pan, send: p.send });
const SOUNDS = {
  /* basses: one note at a time, kept low */
  sub: { name: 'Sub', low: 1, a: .34, play: (m, t, [f], len, a, p) => m.add({ t, len, f, slide: p.was ? p.was - f : 0, bend: 16, a, attack: .006, tail: .04, over: [.2 + .2 * p.open, .06 + .1 * p.open], duck: .7 }) },
  reese: { name: 'Reese', low: 1, a: .19, play: (m, t, [f], len, a, p) => { m.add({ syn: 1, wave: 'super', many: 4, spread: .02, wide: .55, t, len, f, slide: p.was ? p.was - f : 0, bend: 14, cut: [260 + 900 * p.open, 380 + 1700 * p.open, 1.5, 1.3], a, attack: .012, tail: .05, duck: .6, push: 1.7 }); m.add({ t, len, f, slide: p.was ? p.was - f : 0, bend: 14, a: a * 1.35, attack: .01, tail: .05, duck: .7 }); } },
  wobble: { name: 'Wobble', low: 1, a: .19, play: (m, t, [f], len, a, p) => { const hz = p.rate * m.rate / (m.sixteenth * 4); m.add({ syn: 1, wave: 'super', many: 4, spread: .012, wide: .5, t, len, f, cut: [320 + 900 * p.open, 320 + 900 * p.open, 0, 2.6], wob: [hz, 1.6, .75], a, attack: .003, tail: .03, push: 2.6, duck: .6 }); m.add({ t, len, f, a: a * 1.3, attack: .005, tail: .03, duck: .7 }); } },
  growl: { name: 'Growl', low: 1, a: .165, play: (m, t, [f], len, a, p) => { const hz = p.rate * m.rate / (m.sixteenth * 4); m.add({ syn: 1, t, len, f: f * 2, fm: [.5, 3 + 5 * p.open, 1.2], cut: [500 + 1900 * p.open, 700 + 1200 * p.open, 2, 2.2], wob: [hz, 1.2, .1], a, attack: .004, tail: .03, push: 4.5, duck: .6 }); m.add({ syn: 1, wave: 'saw', t, len, f, cut: [700, 300, 5, 1.4], a: a * .7, attack: .004, tail: .03, push: 2, duck: .6 }); m.add({ t, len, f, a: a * 1.5, attack: .004, tail: .03, duck: .7 }); } },
  round: { name: 'Round bass', low: 1, a: .44, play: (m, t, [f], len, a, p) => bass(m, t, f, len, a, { from: 500 + 1600 * p.open, to: 160 + 300 * p.open, fall: 2.2, q: 1.2 }) },
  acid: { name: 'Acid', low: 1, a: .3, play: (m, t, [f], len, a, p) => squelch(m, t, f * 2, p.was ? p.was * 2 : 0, len, a, p.open, p.loud) },
  log: { name: 'Log drum', low: 1, a: .4, play: (m, t, [f], len, a) => { m.add({ syn: 1, t, len, f, slide: f * .55, bend: 26, fm: [1, 2.6, 16], a: a * .8, fall: 3.4, attack: .001, tail: .03, push: 1.7, duck: .4 }); m.add({ t, len, f, a: a * .6, fall: 2.8, attack: .002, tail: .03, duck: .4 }); } },
  /* chords */
  pad: { name: 'Pad', chord: 1, a: .05, play: (m, t, n, len, a, p) => saws(m, t, n, len + .25, a, { cut: [300 + 700 * p.open, 600 + 3400 * p.open, .7, .7], attack: Math.min(.7, len * .3), tail: Math.min(.8, len * .3), send: p.send }) },
  strings: { name: 'Strings', chord: 1, a: .05, play: (m, t, n, len, a, p) => saws(m, t, n.map(f => f * 2), len + .1, a, { many: 5, spread: .009, shake: .005, cut: [1200 + 2600 * p.open, 1800 + 3600 * p.open, 1, .7], attack: Math.min(.18, len * .3), tail: .3, send: p.send }) },
  choir: { name: 'Choir', chord: 1, a: .085, play: (m, t, n, len, a, p) => each(n, (f, pan) => vox(m, t, f, len, a, { from: 'u', to: p.open > .5 ? 'a' : 'o', size: 1.05, attack: Math.min(.35, len * .3), tail: .4, scoop: 0, pan: pan * .8, send: p.send, air: .2 })) },
  keys: { name: 'Electric piano', chord: 1, a: .095, play: (m, t, n, len, a, p) => each(n, (f, pan, j) => { m.add({ syn: 1, t: t + j * .005 * m.rate, len: Math.max(.5, len), f, fm: [1, .5 + 1.2 * p.open, 4], a, fall: 2.3, pan, attack: .003, tail: .1, bus: 1, send: p.send }); m.add({ syn: 1, t: t + j * .005 * m.rate, len: .3, f, fm: [13.9, .5, 18], a: a * .2, fall: 14, pan, attack: .001, bus: 1 }); }) },
  piano: { name: 'Piano', chord: 1, a: .075, play: (m, t, n, len, a, p) => each(n, (f, pan, j) => grand(m, t + j * .006 * m.rate, f, a, { len: Math.max(.6, len * 1.15), fall: 1.7 + f / 500, bright: .45 + .9 * p.open, pan: pan * .6 })) },
  organ: { name: 'Organ', chord: 1, a: .1, play: (m, t, n, len, a, p) => each(n, (f, pan) => organ(m, t, f, len, a, { pan })) },
  stab: { name: 'Stab', chord: 1, a: .15, play: (m, t, n, len, a, p) => saws(m, t, n, len, a, { cut: [1400 + 6000 * p.open, 500 + 1500 * p.open, 12, 1.1], fall: 3.4, tail: .05, send: p.send }) },
  /* tunes */
  lead: { name: 'Lead', a: .12, play: (m, t, n, len, a, p) => each(n, f => saws(m, t, [f], len, a, { spread: .016, slide: p.was ? p.was - f : 0, bend: 20, cut: [1500 + 7000 * p.open, 1200 + 5000 * p.open, 3, .8], tail: .06, pan: p.pan, send: p.send })) },
  pluck: { name: 'Pluck', a: .13, play: (m, t, n, len, a, p) => each(n, (f, pan) => m.add({ syn: 1, wave: 'saw', t, len: Math.max(.3, len), f, cut: [900 + 5000 * p.open, 300 + 900 * p.open, 9, 1.3], a, fall: 6, attack: .002, pan: p.pan + pan * .5, bus: 1, send: p.send })) },
  bell: { name: 'Bell', a: .08, play: (m, t, n, len, a, p) => each(n, (f, pan) => m.add({ syn: 1, t, len: Math.max(1.4, len), f, fm: [3.51, .6 + 1.8 * p.open, 3.2], a, fall: 2.3, attack: .001, pan: p.pan + pan * .6, bus: 1, send: p.send })) },
  mallet: { name: 'Mallet', a: .12, play: (m, t, n, len, a, p) => each(n, (f, pan) => m.add({ syn: 1, t, len: Math.max(.6, len), f, fm: [3.93, .3 + .9 * p.open, 26], a, fall: 6.5, attack: .001, pan: p.pan + pan * .6, bus: 1, send: p.send })) },
  flute: { name: 'Flute', a: .08, play: (m, t, n, len, a, p) => each(n, f => { m.add({ t, len, f, slide: p.was ? p.was - f : -f * .04, bend: 24, a, over: [.22, .06], shake: .006, attack: .05, tail: .09, pan: p.pan, bus: 1, send: p.send }); m.add({ syn: 1, t, len, noise: 1, pass: 'band', cut: [f * 2, f * 2, 0, 4], a: a * (.15 + .35 * p.open), attack: .03, tail: .08, pan: p.pan, bus: 1 }); }) },
  horn: { name: 'Horn', a: .15, play: (m, t, n, len, a, p) => saws(m, t, n, len, a, { many: 4, spread: .006, cut: [600, 1300 + 3200 * p.open, 14, 1.1], attack: .022, tail: .08, shake: .004, send: p.send }) },
  voice: { name: 'Voice', a: .16, play: (m, t, n, len, a, p) => each(n, f => vox(m, t, f, len, a, { from: 'oaeu'[(m.sung = (m.sung || 0) + 1) % 4], to: 'aoei'[(m.sung * 3) % 4], size: 1.14, attack: .025, tail: .12, pan: p.pan, send: p.send })) },
  hoover: { name: 'Hoover', a: .11, play: (m, t, n, len, a, p) => each(n, f => { for (const k of [1, .5]) m.add({ syn: 1, wave: 'super', many: 7, spread: .03, t, len, f: f * k, slide: -f * k * .3, bend: 9, cut: [900 + 3800 * p.open, 1400 + 3800 * p.open, 2, 1], a, attack: .008, tail: .08, push: 1.6, bus: 1, send: p.send }); }) },
  siren: { name: 'Siren', a: .085, play: (m, t, n, len, a, p) => each(n, f => m.add({ syn: 1, wave: 'sq', t, len, f, slide: f * .5, bend: 3, shake: .05, cut: [1200 + 3000 * p.open, 900 + 2000 * p.open, 2, 1.2], a, attack: .01, tail: .1, pan: p.pan, bus: 1, send: Math.max(.3, p.send) })) },
};
const AIR = { none: 0, vinyl: 1, rain: 1, tape: 1 };

/* ---------- reading ---------- */
const num = (v, a, b, or) => (v === undefined || v === null || v === '' || !Number.isFinite(+v) ? or : Math.round(clamp(+v, a, b) * 100) / 100), words = (v, n, or = '') => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n).trim() : '') || or, one = (v, list, or) => (typeof v === 'string' && Object.hasOwn(list, v.toLowerCase()) ? v.toLowerCase() : or);
const hits = v => { const s = typeof v === 'string' ? v.replace(/[\s|]/g, '').replace(/X/g, 'x').replace(/O/g, 'o').replace(/[^xor.-]/g, '.').slice(0, 128) : ''; if (!/[xor-]/.test(s)) return ''; const n = Math.max(16, Math.ceil(s.length / 16) * 16); return s.length === n ? s : (s.length < 16 && 16 % s.length === 0 ? s.repeat(16 / s.length) : s.padEnd(n, '.')); };
const TOKEN = /^(?:\.|-|[x*][!?]?|[1-9][',]{0,2}[!?]?)$/;
const notes = v => { const l = (typeof v === 'string' ? v : '').replace(/\|/g, ' ').trim().split(/\s+/).slice(0, 128).map(x => (TOKEN.test(x) ? x : '.')); if (!l.some(x => x !== '.' && x !== '-')) return ''; while (l.length % 16) l.push('.'); const bars = []; for (let i = 0; i < l.length; i += 16) bars.push(l.slice(i, i + 16).join(' ')); return bars.join(' | '); };
const FORM = { full: 'in4 drop16 break8 build8 drop16 groove8', quick: 'in2 drop16 break8 build4 drop16', roll: 'in4 groove12 break8 build4 drop24 groove8', slow: 'in4 groove16 break8 drop16', calm: 'in4 groove16 break8 groove16' };
const form = v => { if (typeof v !== 'string') return FORM.full; if (Object.hasOwn(FORM, v)) return FORM[v]; const l = v.trim().split(/\s+/).map(x => x.match(/^(in|groove|drop|break|build)(\d{1,2})$/)).filter(Boolean).slice(0, 10).map(([, k, n]) => [k, clamp(+n, 1, 32)]); return l.some(([k]) => k === 'drop' || k === 'groove') ? l.map(x => x.join('')).join(' ') : FORM.full; };

/** A clean recipe from text or an object, or null when there is no track in it. */
function read(x) {
  if (typeof x === 'string') { if (x.length > 12000) return null; try { x = JSON.parse(x); } catch (e) { return null; } } if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const key = KEYS.includes(x.key) ? x.key : Object.hasOwn(FLAT, x.key) ? FLAT[x.key] : 'A', kit = one(x.kit, KITS, 'break'), drums = {}; for (const k in HIT) { const p = hits(x.drums?.[k]); if (p) drums[k] = p; }
  const parts = (Array.isArray(x.parts) ? x.parts : []).slice(0, 8).map(p => { const sound = one(p?.sound, SOUNDS, ''), n = notes(p?.notes); if (!sound || !n) return null; const S = SOUNDS[sound], plays = Array.isArray(p.in) ? p.in : String(p.in || '').split(/[\s,]+/), when = SECTIONS.filter(s => plays.includes(s)); return { sound, notes: n, in: (when.length ? when : S.low ? ['in', 'groove', 'drop'] : SECTIONS).join(' '), from: p.from === 'key' || p.from === 'chord' ? p.from : S.low || S.chord ? 'chord' : 'key', octave: num(p.octave, -2, 2, 0), level: num(p.level, 0, 100, 60), open: num(p.open, 0, 100, 45), hold: num(p.hold, 5, 150, 90), space: num(p.space, 0, 100, 25), ...(S.chord ? { voices: num(p.voices, 1, 5, 4) } : {}), ...(num(p.glide, 0, 1, 0) ? { glide: 1 } : {}), ...(/wobble|growl/.test(sound) ? { rate: num(p.rate, .25, 8, 2) } : {}), ...(num(p.pan, -100, 100, 0) ? { pan: num(p.pan, -100, 100, 0) } : {}), ...(p.late ? { late: 1 } : {}) }; }).filter(Boolean);
  if (!parts.length && !Object.keys(drums).length) return null;
  const chords = (Array.isArray(x.chords) ? x.chords : String(x.chords || '1').split(/[\s,]+/)).map(Number).filter(n => n >= 1 && n <= 7).map(Math.round).slice(0, 8);
  return { v: 1, name: words(x.name, 32, 'A clip'), about: words(x.about, 140, 'A track written for you'), bpm: Math.round(num(x.bpm, 60, 190, 165)), key, scale: one(x.scale, SCALES, 'minor'), chords: chords.length ? chords : [1], every: num(Math.round(x.every), 1, 8, 2), form: form(x.form), swing: num(x.swing, 0, 40, 0), pump: num(x.pump, 0, 100, 35), echo: num(x.echo, 0, 100, 30), hall: num(x.hall, 0, 100, 35), air: one(x.air, AIR, 'none'), kit, chop: num(x.chop, 0, 100, 0), drums, parts, gain: num(x.gain, .2, 3, 1), lift: num(x.lift, .5, 3, 1) };
}
const text = r => JSON.stringify(r), name = s => { let h = 0x811c9dc5, g = 5381; for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); g = (Math.imul(g, 33) + s.charCodeAt(i)) | 0; } return 'clip-' + (h >>> 0).toString(36) + (g >>> 0).toString(36); };

/* ---------- playing ---------- */
const parse = n => { const l = n.replace(/\| /g, '').split(' '), out = l.map(() => null); l.forEach((x, i) => { if (x === '.' || x === '-') return; let len = 1; while (len < l.length && l[(i + len) % l.length] === '-') len++; const up = (x.match(/'/g) || []).length - (x.match(/,/g) || []).length; out[i] = { all: x[0] === 'x', any: x[0] === '*', n: +x[0] || 1, up, loud: x.includes('!'), maybe: x.includes('?'), len }; }); return out; };
/* how this bar of the break is put back together: eight pieces, each taken from somewhere in the bar, and perhaps higher, or stuttered */
function slices(m, q, much) {
  const how = much * [.25, .7, .45, 1][q.bar % 4] * (q.up ? 1.3 : 1), one = { from: 0, up: 1, again: 0 }, out = Array.from({ length: 8 }, (_, j) => ({ ...one, from: j }));
  for (let j = 2; j < 8; j++) { if (m.rnd() > how) continue; const w = m.rnd(); if (w < .45) out[j].from = m.pick([0, 2, 2, 3, 5, 6, 7]); else if (w < .65) out[j] = { ...out[j - 1], again: 1 }; else if (w < .85) out[j] = { from: m.pick([2, 6, 3]), up: m.pick([1.12, 1.26, .84, 1.5]), again: m.pick([0, 1, 1]) }; else { const f = m.pick([2, 6]); for (let k = j; k < 8; k++) out[k] = { from: f, up: 1 + (k - j) * .09, again: 1 }; break; } }
  return out;
}
const KIND = { in: 'in', groove: 'groove', drop: 'drop', break: 'break', build: 'build' };

/** The recipe becomes a style. Learning one twice costs nothing. */
function learn(x, at = {}) {
  const r = read(x); if (!r) return ''; const key = at.id || name(text(r)), { STYLES, SHELVES } = Signals; if (STYLES[key]) return key;
  const kit = KITS[r.kit], play = kit.club ? CLUB : HIT, room = kit.club ? { ...KITS.break } : kit, scale = SCALES[r.scale], parts = r.parts.map(p => ({ ...p, S: SOUNDS[p.sound], when: p.in.split(' '), line: parse(p.notes) })), chop = kit.club ? 0 : r.chop / 100, loud = kit.club ? 1 : 1.4, hands = Object.entries(r.drums), six = (KEYS.indexOf(r.key) + 3) % 12;
  track(key, at.shelf || 'clips', r.name, r.about, r.bpm, { scale: 'MINOR', chords: [r.chords.map(n => n - 1)], every: r.every, form: r.form, ducks: kit.club ? 7.5 : 9, pump: r.pump / 100, echo: r.echo / 100 * .6, hall: r.hall / 100 * .75, roll: kit.club ? .28 : 0, even: r.gain, lift: r.lift, kit: {},
    start(m) { m.scale = scale; m.key = 55 * st(six > 6 ? six - 12 : six); m.was = []; m.cutup = null; },
    play(m, q, t0) { const t = t0 + (q.s % 2 ? r.swing / 100 * m.sixteenth : 0);
      if (r.air !== 'none' && q.s % 2 === 0) air(m, t0, q, r.air);
      /* the drums. Coming in, the light ones are first; at the end of a build they fall over themselves */
      if (q.s === 0) m.cutup = chop ? slices(m, q, chop) : null; const cut = m.cutup?.[q.s >> 1];
      if (!q.soft && !(q.fill && q.sec === 'in')) for (const [k, pat] of hands) {
        if (q.sec === 'in' && q.p < .5 && /kick|snare|clap|tom/.test(k)) continue; if (q.up && k === 'kick' && q.p > .5) continue;
        const c = CUT.includes(k) ? cut : null, bar = q.bar * 16, i = (bar + (c ? c.from * 2 + (c.again && q.s % 2 ? 0 : q.s % 2) : q.s)) % pat.length, ch = pat[i], v = LEVEL[ch]; if (!v) continue; if (v < .5 && !m.maybe(.95)) continue;
        const up = c ? c.up : 1, a = v * loud * (.92 + .16 * m.rnd()) * (q.up ? .5 + .4 * q.p : 1), loose = kit.club || q.s % 4 === 0 ? 0 : (m.rnd() - .4) * .0035 * m.rate; m.mark('d:' + k, t, v); play[k](m, t + loose, a, room, up, q.s); if (ch === 'r' || (c?.again && /snare|ghost/.test(k) && v > .5)) play[k](m, t + loose + m.sixteenth / 2, a * .72, room, up * 1.06, q.s);
      }
      /* a turn at the end of every eighth bar, for a break that has nothing of the kind written in it */
      if (q.full && !kit.club && q.b % 8 === 7 && q.s > 11 && r.drums.snare) { m.mark('d:snare', t, .7); play.snare(m, t, .5 + .14 * (q.s - 12), room, 1 + (q.s - 12) * .07); if (q.s > 13) play.snare(m, t + m.sixteenth / 2, .56, room, 1.1 + (q.s - 12) * .07); }
      parts.forEach((p, j) => { if (!p.when.includes(KIND[q.sec]) || (p.late && q.b < q.n / 2)) return; const o = p.line[q.i % p.line.length]; if (!o || (o.maybe && m.rnd() > .5)) return; const { S } = p, n = Math.max(.35, o.len * p.hold / 100) * q.six, a = S.a * (p.level / 60) ** 1.4 * (o.loud ? 1.35 : 1) * (S.chord && q.hot ? .9 : 1); let f;
        if (S.low) { const d = o.any ? m.pick([1, 1, 3, 5, 8]) : o.all ? 1 : o.n; f = [q.root * st(tone(m.scale, q.deg + d - 1) - tone(m.scale, q.deg)) * 2 ** (o.up + p.octave)]; while (f[0] < 32) f[0] *= 2; while (f[0] > 220) f[0] /= 2; }
        else { const c = stack(m.scale, q.deg, p.voices || 3, -5), base = m.key * 4 * 2 ** (p.octave + o.up); f = o.all ? c.map(k => base * st(k)) : o.any ? [base * st(m.pick(c) + m.pick([0, 0, 12]))] : [base * st(tone(m.scale, (p.from === 'chord' ? q.deg : 0) + o.n - 1))]; }
        m.mark('p:' + j, t, o.loud ? 1 : .8, f[0], o.len); S.play(m, t, f, n, a, { open: p.open / 100, send: p.space / 100 * .7, pan: (p.pan || 0) / 100, rate: p.rate || 2, loud: o.loud, was: p.glide && m.was[j] && m.was[j] !== f[0] ? m.was[j] : 0 }, q); m.was[j] = f[0]; });
    } });
  Object.assign(STYLES[key], { recipe: text(r), hiss: r.air === 'tape' ? .008 : .0015 }); if (!at.shelf) { const { clips, ...rest } = SHELVES; for (const k in SHELVES) delete SHELVES[k]; Object.assign(SHELVES, { clips: 'Your clips' }, rest); } return key;
}
/* what is round the music */
function air(m, t, q, kind) { const six = m.sixteenth; if (kind === 'vinyl') { if (q.s === 0) m.add({ syn: 1, t, len: q.six * 17, noise: 1, pass: 'band', cut: [2600, 2600, 0, .5], a: .007, attack: .03, tail: .05 }); if (m.rnd() < .5) m.add({ syn: 1, t: t + m.rnd() * six * 2, len: .008, noise: 1, pass: 'band', cut: [1800 + 3000 * m.rnd(), 1800, 0, 1.4], a: .03 + .06 * m.rnd() ** 3, fall: 300, pan: m.rnd() * 1.4 - .7, attack: 0 }); } if (kind === 'rain') { if (q.s === 0) for (const w of [-1, 1]) m.add({ syn: 1, t, len: q.six * 17, noise: 1, pass: 'high', cut: [3800, 3800, 0, .6], a: .011, attack: .05, tail: .06, pan: w * .8 }); for (let k = 0; k < 2; k++) m.add({ syn: 1, t: t + m.rnd() * six * 2, len: .03, f: 2200 + 3600 * m.rnd(), slide: 900, bend: 70, a: .008 + .012 * m.rnd(), fall: 120, pan: m.rnd() * 1.8 - .9, attack: .001 }); } }

/* ---------- how loud ---------- */
/* listens to a stretch of the first full section, and of the break, and says how far each is from where the others are */
async function even(x, rate = 22050, polite = 1) {
  /* a little at a time, so whatever is playing meanwhile never waits for it */
  let last = Date.now(); const rest = async () => { if (!polite || Date.now() - last < 7 || !self.setTimeout) return; await new Promise(ok => self.setTimeout(ok, 4)); last = Date.now(); };
  const r = read(x); if (!r) return null; const clean = { ...r, gain: 1, lift: 1 }, bar = 240 / r.bpm, at = k => { let b = 0; for (const s of r.form.split(' ')) { const [, n, l] = s.match(/^(\D+)(\d+)$/); if (k.includes(n)) return [b, +l]; b += +l; } return null; };
  const loud = async (g, where) => { if (!where) return 0; const id = learn({ ...clean, gain: g }, { id: 'measuring', shelf: 'clips' }), e = Signals({ style: id, seed: 7, rate, bar: where[0] + Math.max(0, where[1] - 4) + (where[1] > 2 ? 1 : 0) }); delete Signals.STYLES[id]; let sum = 0, c = 0; for (let k = Math.round(Math.min(2, where[1]) * bar * rate); k > 0; k -= 512) { await rest(); const [L, R] = e.next(Math.min(512, k)); for (let i = 0; i < L.length; i++) sum += L[i] * L[i] + R[i] * R[i]; c += L.length * 2; } return 10 * Math.log10(sum / c + 1e-9); };
  /* what comes out is bent near the top, so it goes there in a few steps */
  let g = 1; for (let k = 0; k < 2; k++) { const d = await loud(g, at(['drop', 'groove'])), by = 10 ** ((LOUD - d) / 20 * 1.25); g = clamp(g * by, .2, 3); if (Math.abs(LOUD - d) < .5) break; } const quiet = at(['break']), b = await loud(g, quiet); return { ...r, gain: Math.round(g * 100) / 100, lift: quiet ? Math.round(clamp(10 ** ((LOUD - 4 - b) / 20), .7, 2.4) * 100) / 100 : 1 };
}
const LOUD = -13.5;

/** The recipe as it is read on the screen: [what lights it, the words, the pattern]. */
function lines(x) { const r = read(x); if (!r) return []; return [['', `${r.name}`], ['', `tempo ${r.bpm}  key ${r.key} ${r.scale}`], ['', `chords ${r.chords.join(' ')}  every ${r.every}`], ['', `drums ${r.kit}${r.chop ? `  cut ${r.chop}` : ''}`], ...Object.entries(r.drums).map(([k, p]) => ['d:' + k, k, p]), ...r.parts.map((p, j) => ['p:' + j, p.sound, p.notes.replace(/\| /g, '').split(' ')])]; }
return { read, learn, text, lines, even, SOUNDS, KITS, SCALES, KEYS, HITS: Object.keys(HIT), FORMS: FORM, SECTIONS };
})();
