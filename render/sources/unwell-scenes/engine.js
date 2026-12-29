/* Unwell scenes: old film of a real place, with one thing in it the wrong size.

     const s = new Scenes(canvas, { seed: 7 });
     s.clips(await Scenes.load(Scenes.of(SCENE_CLIPS, 'any', 7)));  s.pictures(await Archive.load(...));  s.palette('Changing');  s.mix = 'all';
     each frame:  s.hear(left, right, sampleRate, seconds);  s.draw();

   A scene is a plate (a loop of film, clips.js), things cut out of museum
   pictures, and a small person to say how big they are. WORLDS is the list of
   ways to put them together; a new one is one entry: what it needs, what it
   picks when it is dealt, and how it is drawn. The film runs twelve pictures a
   second; everything laid over it drifts smoothly. People are drawn here, never
   lifted from the film. No clock and no random numbers but the seed's. */
{
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, ease = t => { t = clamp(t); return 1 - (1 - t) ** 3; };
const dice = seed => { let s = seed >>> 0; const f = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.pick = a => a[Math.floor(f() * a.length)]; f.in = (a, b) => a + f() * (b - a); f.int = n => Math.floor(f() * n); f.sign = () => (f() < .5 ? -1 : 1); f.deal = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = f.int(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; }; return f; };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), sheet = (w, h, how) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return [c, c.getContext('2d', how)]; };

/* the film's darks, middles and lights, then one bright color; Changing takes another of them for every scene */
const PALETTES = {
  Changing: ['#1d1a2b', '#d4537e', '#fff0c0', '#2fa7b8'],
  Faded: ['#211b2c', '#a18a78', '#f8e8c8', '#e2563b'],
  Lagoon: ['#0c1a38', '#2f9fb4', '#fff3d6', '#ff5a3c'],
  Rose: ['#260b2e', '#d4537e', '#ffe6d0', '#ffd23f'],
  Amber: ['#1e0e05', '#d5801c', '#fff0c0', '#17a398'],
  Midnight: ['#03050f', '#2f5196', '#e2ebff', '#ffcf4a'],
  Silver: ['#0b0b0d', '#88888a', '#f7f5ef', '#ff3d2e'],
  Moss: ['#0b1a12', '#7a9a4c', '#f7f4cf', '#ff7a59'],
  Dusk: ['#170c36', '#a3589c', '#ffcb94', '#5ce6d6'],
  Persimmon: ['#1a1a16', '#f2501e', '#dce8d8', '#1f4a7a'],
  Afterglow: ['#140329', '#b9ff2c', '#f4edff', '#8d45ff'],
  Glacier: ['#08202e', '#0b6db3', '#e4f0f4', '#ff6f4d'],
  Rust: ['#1a0f0a', '#dd5c2b', '#fbeedd', '#ebba74'],
  Candy: ['#2b0a2e', '#dd1068', '#ffd3e2', '#0097b8'],
};
/* old film is often all greys: its darkest and lightest are pulled most of the way out, once per loop so nothing flickers */
const levels = v => { const n = new Uint32Array(256); let all = 0; for (let i = 0; i < v.length; i += 16) { n[v[i] * 77 + v[i + 1] * 150 + v[i + 2] * 29 >> 8]++; all++; } const at = q => { let s = 0; for (let i = 0; i < 256; i++) if ((s += n[i]) >= all * q) return i; return 255; }, a = at(.02) * .8, b = 255 - (255 - at(.985)) * .8, o = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) o[i] = (i - a) / Math.max(40, b - a) * 255; return o; };
const TONES = Object.keys(PALETTES).slice(1);
const MIXES = { all: 'A bit of everything', giants: 'Giants', skies: 'Strange skies', doors: 'Doors and windows' };
const PLACES = { any: 'Anywhere', land: 'On land', sea: 'At sea' };
const FW = 576, FH = 432, FRAMES = 48;

/* ---------- small people ---------- */
/* x is the middle, y the ground, h how tall; `p` goes round once a stride */
const limb = (g, w, ...p) => { g.lineWidth = w; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
const person = (g, p, { walk = 0, arms = 0, hat = 0, skirt = 0, sit = 0 } = {}) => {
  const s = Math.sin(p * TAU) * walk, b = Math.abs(Math.cos(p * TAU)) * .012 * walk; g.save(); g.translate(0, -b); g.lineCap = g.lineJoin = 'round';
  if (sit) { limb(g, .075, 0, -.4, .2, -.38, .24, -.1); limb(g, .07, 0, -.4, .16, -.36, .19, -.08); } else { limb(g, .068, -.02, -.46, -.03 + s * .1, -.24, -.04 + s * .19, -.02 + b); limb(g, .068, .02, -.46, .03 - s * .1, -.24, .04 - s * .19, -.02 + b); limb(g, .05, -.04 + s * .19, -.02 + b, .02 + s * .19, -.018 + b); limb(g, .05, .04 - s * .19, -.02 + b, .1 - s * .19, -.018 + b); }
  g.beginPath(); g.moveTo(-.06, -.84); g.quadraticCurveTo(-.13, -.82, -.125, -.72); g.lineTo(skirt ? -.17 : -.115, skirt ? -.24 : -.4); g.lineTo(skirt ? .17 : .115, skirt ? -.24 : -.4); g.lineTo(.125, -.72); g.quadraticCurveTo(.13, -.82, .06, -.84); g.closePath(); g.fill();
  if (arms) { limb(g, .045, -.1, -.78, -.24, -.92, -.3, -1.08); limb(g, .045, .1, -.78, .24, -.92, .3, -1.08); } else { limb(g, .045, -.11, -.77, -.14 - s * .05, -.6, -.12 - s * .12, -.45); limb(g, .045, .11, -.77, .14 + s * .05, -.6, .12 + s * .12, -.45); }
  limb(g, .05, 0, -.84, 0, -.88); g.beginPath(); g.ellipse(0, -.93, .056, .068, 0, 0, TAU); g.fill(); if (hat) { g.fillRect(-.11, -.975, .22, .02); g.fillRect(-.055, -1.04, .11, .075); } g.restore();
};
const FIGURES = {
  stand: { say: 'Someone looking', draw(g) { person(g, 0, { hat: 1 }); } },
  coat: { say: 'Someone in a long coat', draw(g) { person(g, 0, { skirt: 1 }); } },
  walk: { say: 'Someone walking', goes: 1, draw(g, p) { person(g, p, { walk: 1, hat: 1 }); } },
  wave: { say: 'Someone with their arms up', draw(g, p) { g.save(); g.rotate(Math.sin(p * TAU) * .03); person(g, 0, { arms: 1 }); g.restore(); } },
  pair: { say: 'Two people', draw(g) { g.save(); g.translate(-.14, 0); person(g, 0, { hat: 1 }); g.restore(); g.save(); g.translate(.15, 0); g.scale(.92, .92); person(g, 0, { skirt: 1 }); g.restore(); } },
  dog: { say: 'Someone with a dog', goes: 1, draw(g, p) { person(g, p, { walk: .8 }); g.save(); g.translate(.52, 0); const s = Math.sin(p * TAU * 2) * .05; g.lineCap = 'round'; for (const [x, k] of [[-.13, 1], [-.1, -1], [.1, 1], [.13, -1]]) limb(g, .035, x, -.17, x + s * k, -.01); limb(g, .1, -.11, -.21, .11, -.22); limb(g, .06, .13, -.24, .2, -.33); limb(g, .065, .21, -.34, .27, -.32); limb(g, .025, -.15, -.24, -.24, -.33 + s); g.restore(); limb(g, .01, .13, -.5, .66, -.3); } },
  umbrella: { say: 'Someone under an umbrella', goes: 1, bright: 1, draw(g, p, hot) { person(g, p, { walk: .7, skirt: 1 }); limb(g, .016, .13, -.5, .1, -1.2); const f = g.fillStyle; g.fillStyle = hot; g.beginPath(); g.moveTo(-.3, -1.08); g.quadraticCurveTo(.1, -1.52, .5, -1.08); for (let i = 0; i < 4; i++) g.quadraticCurveTo(.4 - i * .2, -1.14, .3 - i * .2, -1.08); g.closePath(); g.fill(); g.fillStyle = f; } },
  bike: { say: 'Someone on a bicycle', goes: 2.2, draw(g, p) { g.lineCap = 'round'; g.lineWidth = .028; for (const x of [-.3, .32]) { g.beginPath(); g.arc(x, -.2, .19, 0, TAU); g.stroke(); limb(g, .01, x + Math.cos(p * TAU) * .18, -.2 + Math.sin(p * TAU) * .18, x - Math.cos(p * TAU) * .18, -.2 - Math.sin(p * TAU) * .18); } limb(g, .028, -.3, -.2, -.1, -.5, .24, -.5, .02, -.2, -.3, -.2); limb(g, .028, .32, -.2, .22, -.6, .15, -.62); const a = p * TAU, f = [.02 + Math.cos(a) * .08, -.17 + Math.sin(a) * .08]; limb(g, .065, -.1, -.6, .1, -.42, f[0], f[1]); limb(g, .12, -.09, -.64, .02, -.88); limb(g, .045, .02, -.88, .12, -.72, .2, -.64); g.beginPath(); g.arc(.07, -1.04, .062, 0, TAU); g.fill(); } },
  boat: { say: 'Someone in a rowing boat', wet: 1, goes: .6, draw(g, p) { const s = Math.sin(p * TAU); g.save(); g.rotate(s * .025); g.save(); g.translate(-.05, .02); g.scale(.75, .75); g.rotate(s * .12); person(g, 0, { sit: 1 }); g.restore(); g.beginPath(); g.moveTo(-.62, -.3); g.quadraticCurveTo(0, -.18, .66, -.34); g.quadraticCurveTo(.5, .02, .3, .03); g.lineTo(-.36, .03); g.quadraticCurveTo(-.56, .0, -.62, -.3); g.fill(); limb(g, .022, .05, -.42, .1 + s * .32, .06); g.restore(); } },
};

/* ---------- ways to put a scene together ---------- */
/* `of`: which mixes; `needs`: things (cut-outs), fill (a second loop); `deal(w, st, r)` picks; `draw(w, st, t, k)`: t seconds in, k how far through */
const WORLDS = {
  visitor: { name: 'Something over the hills', of: ['giants', 'skies'], things: 1, deal(w, st, r) { st.size = r.in(.6, .92); st.x = r.in(.38, .62); st.tilt = r.in(-.14, .14); st.sink = r.in(-.02, .3); st.way = r.sign(); },
    draw(w, st, t, k) { w.film(st); const L = st.lay, s = w.fits(st.things[0], st.size, .5), y = Math.max(s.h * .5 + w.h * .02, L.sky - s.h * (.5 - st.sink)) - w.u * .02 * Math.sin(t * .9) * w.move, x = w.w * st.x + st.way * (k - .5) * w.u * .1 * w.move; w.glow(x, y, s.w * .8, .5); w.thing(st.things[0], x, y, s.w * w.swell, st.tilt + Math.sin(t * .6) * .03 * w.move, .1); w.land(st); w.pool(x, L.sky + (w.h - L.sky) * .35, s.w * .5, .3); w.someone(st, t); } },
  rising: { name: 'Coming up like the moon', of: ['giants', 'skies'], things: 1, round: true, deal(w, st, r) { st.x = r.in(.4, .6); st.size = r.in(.85, 1.15); st.spin = r.in(-.05, .05); },
    draw(w, st, t, k) { w.film(st); const s = w.fits(st.things[0], st.size, .72), up = mix(.12, .5, ease(k * .9 + .1)), x = w.w * st.x, y = st.lay.sky + s.h * (.5 - up); w.glow(x, y, s.w * .95, .75); w.thing(st.things[0], x, y, s.w * w.swell, st.spin * t * w.move, .06); w.land(st); w.someone(st, t); } },
  standing: { name: 'Standing in a field', of: ['giants'], things: 1, dry: true, deal(w, st, r) { st.x = r.in(.36, .6); st.size = r.in(.68, .95); st.flip = r.sign(); st.deep = r.in(.3, .5); st.near = true; },
    draw(w, st, t) { w.film(st); w.land(st); const L = st.lay, foot = L.sky + (w.h - L.sky) * st.deep, s = w.fits(st.things[0], st.size, clamp(foot / w.h * .92, .3, .74)), x = w.w * st.x, tall = s.h * w.swell; w.cast(st.things[0], x, foot, s.w, s.h * .34, st.flip); w.thing(st.things[0], x, foot - tall / 2 + s.h * .015, s.w * w.swell, Math.sin(t * .7) * .008 * w.move, .02); w.someone(st, t, foot + (w.h - foot) * .42); } },
  parade: { name: 'One behind another', of: ['giants'], things: 3, dry: true, deal(w, st, r) { st.way = r.sign(); st.spots = [r.in(.12, .24), r.in(.42, .58), r.in(.78, .9)]; if (r() < .5) st.spots.reverse(); },
    draw(w, st, t, k) { w.film(st); w.land(st); const L = st.lay; st.things.forEach((p, i) => { const d = [0, .4, 1][i], foot = L.sky + (w.h - L.sky) * mix(.06, .62, d), s = w.fits(p, mix(.26, .62, d), mix(.17, .5, d)), step = Math.abs(Math.sin(t * 2.6 + i * 1.9)) * .02 * w.move, x = w.w * st.spots[i] + st.way * (k - .5) * w.u * mix(.05, .2, d) * w.move; w.cast(p, x, foot, s.w, s.h * .3, 1); w.thing(p, x, foot - s.h * (.49 + step), s.w * w.swell, Math.sin(t * 2.6 + i * 1.9) * .03 * w.move, mix(.3, .02, d)); }); w.someone(st, t); } },
  flock: { name: 'A whole flock', of: ['giants', 'skies'], things: 2, deal(w, st, r) { st.way = r.sign(); st.all = Array.from({ length: 15 }, (_, i) => ({ p: i % 5 === 0 ? 1 : 0, d: i / 14, x: r(), y: r(), a: r.in(-.35, .35), n: r.in(0, TAU) })); },
    draw(w, st, t) { w.film(st); const L = st.lay; for (const o of st.all) { const s = w.fits(st.things[o.p % st.things.length], mix(.09, .4, o.d ** 1.7), mix(.08, .26, o.d ** 1.7)), W = w.w + s.w * 1.3, x = ((o.x * W + st.way * t * w.u * mix(.02, .15, o.d) * w.move) % W + W) % W - s.w * .65, y = L.sky * mix(.04, .95, o.y) - Math.sin(t * 1.4 + o.n) * w.u * .014; w.thing(st.things[o.p % st.things.length], x, y, s.w * (1 + Math.sin(t * 5 + o.n) * .03 * w.move) * mix(1, w.swell, o.d), o.a + Math.sin(t + o.n) * .08 * w.move, mix(.4, .02, o.d)); } w.land(st); w.someone(st, t); } },
  othersky: { name: 'A different sky', of: ['skies'], fill: true, deal(w, st, r) { st.big = r.in(1.02, 1.3); st.turn = r() < .3; },
    draw(w, st, t, k) { w.film(st); w.cover(st.fill, 0, -w.h * .02, w.w, st.lay.sky + w.h * .3, st.big + k * .1 * w.move, st.turn); w.haze(st, .5); w.land(st); w.someone(st, t); } },
  othersea: { name: 'The ground is the sky', of: ['skies', 'doors'], fill: true, things: 1, deal(w, st, r) { st.x = r.in(.36, .64); },
    draw(w, st, t, k) { w.film(st, true); const g = w.g, y = st.lay.sky, s = w.fits(st.things[0], .62, .4); g.save(); g.beginPath(); g.rect(0, 0, w.w, y); g.clip(); w.cover(st.fill, 0, 0, w.w, y, 1.05 + k * .08 * w.move); g.restore(); w.thing(st.things[0], w.w * st.x, y - s.h * .42, s.w * w.swell, Math.sin(t * .7) * .04 * w.move, .04); g.save(); g.beginPath(); g.rect(0, y, w.w, w.h - y); g.clip(); g.translate(0, y * 2); g.scale(1, -1); w.cover(st.fill, 0, y * 2 - w.h, w.w, w.h - y, 1.05 + k * .08 * w.move); w.thing(st.things[0], w.w * st.x, y - s.h * .42, s.w * w.swell, Math.sin(t * .7) * .04 * w.move, .5); g.restore(); w.water(y); w.someone(st, t); } },
  door: { name: 'A door to somewhere else', of: ['doors'], fill: true, dry: true, deal(w, st, r) { st.x = r.in(.34, .66); st.kind = r.pick(['door', 'arch', 'round']); st.near = true; },
    draw(w, st, t, k) { w.film(st); w.land(st); const g = w.g, L = st.lay, foot = L.sky + (w.h - L.sky) * .4, H = Math.min(foot * .74, w.u * 1.15), W = st.kind === 'round' ? H * .92 : H * .5, x = w.w * st.x, z = 1 + k * .05 * w.move, way = () => { g.beginPath(); if (st.kind === 'door') g.rect(-W / 2, -H, W, H); else if (st.kind === 'arch') { g.moveTo(-W / 2, 0); g.lineTo(-W / 2, -H + W / 2); g.arc(0, -H + W / 2, W / 2, Math.PI, 0); g.lineTo(W / 2, 0); g.closePath(); } else g.arc(0, -W / 2, W / 2, 0, TAU); };
      g.save(); g.translate(x, foot); g.scale(z, z); const lit = g.createLinearGradient(0, 0, 0, H * .5); lit.addColorStop(0, w.c[2] + 'c8'); lit.addColorStop(1, w.c[2] + '00'); g.save(); g.globalCompositeOperation = 'screen'; g.fillStyle = lit; const b = st.kind === 'round' ? .12 : .5; g.beginPath(); g.moveTo(-W * b, 0); g.lineTo(W * b, 0); g.lineTo(W * (b + .55), H * .5); g.lineTo(-W * (b + .55), H * .5); g.fill(); g.restore();
      way(); g.lineWidth = w.u * .035; g.strokeStyle = w.c[0]; g.stroke(); g.lineWidth = w.u * .018; g.strokeStyle = w.c[3]; g.stroke(); g.save(); way(); g.clip(); w.cover(st.fill, -W / 2, -H, W, H, 1.08 + .04 * Math.sin(t * .5)); g.restore(); g.restore(); w.someone(st, t, foot + (w.h - foot) * .3, st.x * w.w); } },
  inside: { name: 'A place inside a thing', of: ['doors'], things: 1, fill: true, deal(w, st, r) { st.pale = r() < .7; st.tilt = r.in(-.1, .1); st.x = r.in(.46, .54); },
    draw(w, st, t, k) { const g = w.g, a = st.pale ? w.c[2] : w.c[3], y = w.h * .8; g.fillStyle = a; g.fillRect(0, 0, w.w, w.h); const lit = g.createLinearGradient(0, y, 0, w.h); lit.addColorStop(0, w.c[1] + '99'); lit.addColorStop(1, w.c[1] + '22'); g.fillStyle = lit; g.fillRect(0, y, w.w, w.h - y); const p = st.things[0], s = w.fits(p, .94, .66), x = w.w * st.x, m = y - s.h * .53 - w.u * .015 * Math.sin(t * .9) * w.move; w.pool(x, y + (w.h - y) * .3, s.w * .42, .35); g.save(); g.translate(x, m); g.rotate(st.tilt + Math.sin(t * .5) * .02 * w.move); const S = s.w * w.swell, H = S * s.h / s.w, [c, q] = w.board('in', S, H); q.globalCompositeOperation = 'source-over'; q.clearRect(0, 0, c.width, c.height); w.cover(st.fill, 0, 0, c.width, c.height, 1.05 + k * .12 * w.move, false, q); q.globalCompositeOperation = 'soft-light'; q.globalAlpha = .75; q.drawImage(w.cut(p), 0, 0, c.width, c.height); q.globalAlpha = 1; q.globalCompositeOperation = 'destination-in'; q.drawImage(w.cut(p), 0, 0, c.width, c.height); g.drawImage(c, -S / 2, -H / 2, S, H); g.restore(); w.someone(st, t, y + (w.h - y) * .34, w.w * (st.x < .5 ? .72 : .26)); } },
  portrait: { name: 'A thing for a head', of: ['giants', 'doors'], things: 1, round: true, deal(w, st, r) { st.x = r.in(.47, .53); st.alone = true; st.cloth = r() < .85; },
    draw(w, st, t) { w.film(st); w.haze(st, .25); w.land(st); const g = w.g, U = Math.min(w.w * .98, w.h * .62), x = w.w * st.x, neck = w.h - U * .5, s = w.fits(st.things[0], .74, Math.min(.5, neck / w.h * .8)), nod = Math.sin(t * .8) * .025 * w.move, body = q => { q.beginPath(); q.moveTo(-.085, -.02); q.lineTo(-.1, .05); q.quadraticCurveTo(-.36, .08, -.42, .2); q.quadraticCurveTo(-.47, .36, -.48, .56); q.lineTo(.48, .56); q.quadraticCurveTo(.47, .36, .42, .2); q.quadraticCurveTo(.36, .08, .1, .05); q.lineTo(.085, -.02); q.closePath(); };
      g.save(); g.translate(x, neck); g.scale(U, U); body(g); g.fillStyle = w.c[0]; g.fill(); const cloth = st.cloth && w.cloth(st); if (cloth) { g.save(); body(g); g.clip(); g.globalAlpha = .82; g.drawImage(cloth, -.5, -.05, 1, 1 * cloth.height / cloth.width); g.globalAlpha = 1; const d = g.createLinearGradient(-.5, 0, .5, 0); d.addColorStop(0, w.c[0] + 'e0'); d.addColorStop(.45, w.c[0] + '10'); d.addColorStop(1, w.c[0] + 'b0'); g.fillStyle = d; g.fillRect(-.6, -.1, 1.2, .8); g.restore(); } g.lineWidth = .008; g.strokeStyle = w.c[0]; g.beginPath(); g.moveTo(-.09, .04); g.lineTo(0, .3); g.lineTo(.09, .04); g.moveTo(0, .3); g.lineTo(0, .56); g.stroke(); g.fillStyle = w.c[2]; g.beginPath(); g.moveTo(-.085, .03); g.lineTo(0, .26); g.lineTo(.085, .03); g.closePath(); g.fill(); g.fillStyle = w.c[3]; g.beginPath(); g.moveTo(-.018, .06); g.lineTo(.018, .06); g.lineTo(.026, .22); g.lineTo(0, .26); g.lineTo(-.026, .22); g.closePath(); g.fill(); g.restore();
      w.thing(st.things[0], x + nod * U * .5, neck + U * .035 - s.h * .47, s.w * w.swell, nod, 0); } },
};

/* ---------- the engine ---------- */
self.Scenes = class Scenes {
  constructor(canvas, { seed = 1 } = {}) {
    this.canvas = canvas; this.g = canvas.getContext('2d', { alpha: false }); this.ear = new self.Ear(); this.time = this.dt = 0; this.react = 1; this.hold = 4; this.size = 1; this.move = 1; this.mix = 'all'; this.people = true; this.pics = []; this.loops = []; this.kept = new Map(); this.boards = new Map(); this.step = 0; this.seen = 0; this.scenes = 0; this.swell = 1; this.ears = [0, 0];
    this.plates = [0, 1].map(() => { const [a, q] = sheet(FW, FH), [b, l] = sheet(FW, FH); return { a, q, b, l, of: null }; });
    const [n, q] = sheet(256, 256), d = q.createImageData(256, 256), r = dice(99); for (let i = 0; i < d.data.length; i += 4) { const v = 128 + (r() + r() + r() - 1.5) * 120; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; } q.putImageData(d, 0, 0); this.noise = n;
    this.palette('Changing'); this.again(seed); this.resize(canvas.width || 2, canvas.height || 2);
  }
  resize(w, h) { if (this.w === w && this.h === h) return; this.w = this.canvas.width = w; this.h = this.canvas.height = h; this.u = Math.min(w, h); this.tall = h > w * 1.1; this.boards.clear(); this.edge = null; if (this.st?.plate) this.st.lay = this.lay(this.st.plate, this.st.lay.pan); }
  palette(n) { this.pal = PALETTES[n] ? n : 'Changing'; if (this.st) this.tone(this.st.tone = this.pal === 'Changing' ? this.st.tone : this.pal); else this.tone(this.pal === 'Changing' ? 'Faded' : this.pal); }
  /* how bright the film was says which color it becomes */
  tone(n) { if (this.toned === n) return; this.toned = n; this.c = PALETTES[n]; const [a, b, c] = this.c.map(rgb); this.lut = new Uint8ClampedArray(768); for (let i = 0; i < 256; i++) { const t = i / 255; for (let j = 0; j < 3; j++) this.lut[i * 3 + j] = t < .5 ? mix(a[j], b[j], t * 2) : mix(b[j], c[j], t * 2 - 1); } for (const p of this.plates) p.of = null; }
  pictures(list) { this.pics = list; this.kept.clear(); this.bags = {}; if (this.st) this.st.till = this.time + 1.2; }
  clips(list) { this.loops = list; this.bags = {}; if (this.st) this.st.till = this.time + 1.2; }
  again(seed) { if (seed) this.rnd = dice(seed); this.bags = {}; this.st = null; }
  bump() { this.want = true; }
  hear(L, R, sr, dt) { this.time += dt; this.dt = dt; this.ear.hear(L, R, sr, dt); }

  /* ---------- dealing ---------- */
  bagged(key, from) { const b = (this.bags[key] ||= []); if (!b.length) { b.push(...this.rnd.deal(from)); if (b.length > 1 && b.at(-1) === this.bags[key + '-']) b.unshift(b.pop()); } return (this.bags[key + '-'] = b.pop()); }
  next() {
    const r = this.rnd, flat = this.loops.filter(c => c.land), cuts = this.pics.filter(p => p.kind === 'cut'), dry = flat.filter(c => c.kind === 'land' && !c.wet), rest = this.loops.filter(c => !c.land); if (!flat.length || !cuts.length) return;
    const ok = Object.keys(WORLDS).filter(k => { const W = WORLDS[k]; return (this.mix === 'all' || W.of.includes(this.mix)) && (!W.dry || dry.length); }), name = this.bagged('world:' + this.mix + ok.length, ok), W = WORLDS[name], st = { name, at: this.time };
    st.tone = this.pal === 'Changing' ? this.bagged('tone', TONES) : this.pal; st.plate = W.dry ? this.bagged('dry', dry) : this.bagged('flat', flat); if (W.fill) st.fill = rest.length ? this.bagged('rest', rest) : r.pick(flat.filter(c => c !== st.plate).concat(flat).slice(0, 1));
    /* round things rise best, nothing too long and thin stands, and a playing card only when there is little else */
    const shape = p => p.image.width / p.image.height, loose = cuts.filter(p => p.theme !== 'cards'), some = loose.length > 2 ? loose : cuts, good = some.filter(p => W.round ? shape(p) > .7 && shape(p) < 1.45 : W.dry ? shape(p) > .35 && shape(p) < 1.9 : shape(p) > .3 && shape(p) < 2.6); st.things = Array.from({ length: W.things || 0 }, () => this.bagged('cut' + (W.round ? 'r' : W.dry ? 'd' : ''), good.length ? good : some));
    st.lay = this.lay(st.plate, r.in(.25, .75)); const wet = name === 'inside' ? false : name === 'othersea' || st.plate.kind === 'sea' || st.plate.wet; st.who = wet ? 'boat' : this.bagged('who', Object.keys(FIGURES).filter(k => !FIGURES[k].wet)); st.whox = r() < .5 ? r.in(.16, .34) : r.in(.66, .84); st.face = r.sign(); st.off = r();
    W.deal(this, st, r); st.long = this.hold * r.in(.85, 1.2); this.st = st; this.scenes++; this.tone(st.tone); for (const p of this.plates) p.of = null;
  }

  /* ---------- the film ---------- */
  /* where a loop sits: its skyline a good way down, its foot on the picture's foot, and the sky carried on up when it runs out */
  lay(c, pan) { const { w, h } = this, y = c.y ?? .5; let W, H; if (this.tall) { H = Math.max(h * clamp(.27 / (1 - y), .68, 1.08), w * FH / FW); W = H * FW / FH; } else { W = Math.max(w, h * FW / FH); H = W * FH / FW; } const top = this.tall ? h - H : clamp(h * .66 - y * H, h - H, 0); return { x: -(W - w) * pan, y: top, w: W, h: H, sky: clamp(top + y * H, h * .3, h * .86), pan }; }
  /** The loop's picture for this moment, in this scene's colors; `n` is which of the two plates it goes on. */
  plate(c, n) {
    const p = this.plates[n], f = Math.floor(this.time * 12 + (n ? 17 : 0)) % FRAMES; if (p.of === c && p.f === f) return p;
    const d = (p.d ||= p.q.createImageData(FW, FH)), v = d.data, l = this.lut, s = c.shade, rgb = c.rgb, own = rgb ? (this.pal === 'Changing' || this.pal === 'Faded' ? .82 : .3) : 0; let o = 0; for (let y = 0; y < FH; y++) { let i = (Math.floor(f / 8) * FH + y) * FW * 8 + (f % 8) * FW; for (let x = 0; x < FW; x++, i++, o += 4) { const k = s[i] * 3; v[o] = l[k]; v[o + 1] = l[k + 1]; v[o + 2] = l[k + 2]; if (own) for (let j = 0; j < 3; j++) v[o + j] += (rgb[i * 3 + j] - v[o + j]) * own; v[o + 3] = 255; } } p.q.putImageData(d, 0, 0);
    if (c.land) { const g = p.l; g.globalCompositeOperation = 'copy'; g.drawImage(p.a, 0, 0); g.globalCompositeOperation = 'destination-in'; g.drawImage(c.land, 0, 0, FW, FH); }
    p.of = c; p.f = f; return p;
  }
  near(st, k, draw) { const g = this.g, L = st.lay; g.save(); g.translate(this.w / 2, L.sky); g.scale(k, k); g.translate(-this.w / 2, -L.sky); draw(g, L); g.restore(); }
  film(st, plain) {
    if (plain) { this.g.fillStyle = this.c[0]; this.g.fillRect(0, 0, this.w, this.h); return; }
    const p = this.plate(st.plate, 0); this.near(st, 1.012 + this.through * .04 * this.move, (g, L) => { g.drawImage(p.a, L.x, L.y, L.w, L.h); if (L.y > 0) { const H = L.y * 1.1 + 2, from = Math.min(FH * (st.plate.y ?? .5) * .92, FH * H / L.h), tall = Math.max(H, from * L.h / FH); g.save(); g.translate(0, L.y); g.scale(1, -1); g.drawImage(p.a, 0, 1, FW, from, L.x, -1, L.w, tall); g.restore(); } }); this.top(st);
  }
  /* the sky darkens a little on its way up */
  top(st) { const g = this.g, a = g.createLinearGradient(0, 0, 0, st.lay.sky); a.addColorStop(0, this.c[0] + '80'); a.addColorStop(1, this.c[0] + '00'); g.fillStyle = a; g.fillRect(0, 0, this.w, st.lay.sky); }
  land(st) { const p = this.plate(st.plate, 0); this.near(st, 1.02 + this.through * .055 * this.move, (g, L) => g.drawImage(p.b, L.x, L.y, L.w, L.h)); }
  haze(st, k) { const g = this.g, y = st.lay.sky, top = y * .45, H = y * .55 + this.h * .3, a = g.createLinearGradient(0, top, 0, top + H); a.addColorStop(0, this.c[2] + '00'); a.addColorStop(y * .55 / H, this.c[2] + Math.round(clamp(k) * 255).toString(16).padStart(2, '0')); a.addColorStop(1, this.c[2] + '00'); g.fillStyle = a; g.fillRect(0, top, this.w, H); }
  water(y) { const g = this.g; g.fillStyle = this.c[0] + '66'; g.fillRect(0, y, this.w, this.h - y); g.fillStyle = this.c[2] + '55'; for (let i = 0; i < 26; i++) { const d = (i + 1) / 26, Y = y + (this.h - y) * d ** 1.8, W = this.w * mix(.05, .3, d), x = ((i * .377 + Math.sin(this.time * .5 + i) * .03) % 1) * this.w; g.fillRect(x - W / 2, Y, W, Math.max(1, this.u * .0022 * (1 + d))); } }
  /** Fills a box with a loop, cropped to it. */
  cover(c, x, y, w, h, zoom = 1, turn = false, g = this.g) { const p = this.plate(c, 1), k = Math.max(w / FW, h / FH) * zoom, W = w / k, H = h / k; g.save(); if (turn) { g.translate(0, y * 2 + h); g.scale(1, -1); } g.drawImage(p.a, (FW - W) / 2, (FH - H) / 2, W, H, x, y, w, h); g.restore(); }

  /* ---------- things ---------- */
  board(key, w, h) { w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); let b = this.boards.get(key); if (!b || Math.abs(b[0].width - w) > 2 + w * .12 || Math.abs(b[0].height - h) > 2 + h * .12) { b = sheet(w, h); this.boards.set(key, b); } return b; }
  /* a cut-out kept no bigger than it is ever shown, in its own colors or in one */
  cut(p, flat) { const key = (p.id || p.title) + (flat || ''); let c = this.kept.get(key); if (c) return c; const k = Math.min(1, 900 / Math.max(p.image.width, p.image.height)), [a, q] = sheet(p.image.width * k, p.image.height * k); q.drawImage(p.image, 0, 0, a.width, a.height); if (flat) { q.globalCompositeOperation = 'source-in'; q.fillStyle = flat; q.fillRect(0, 0, a.width, a.height); } if (this.kept.size > 40) this.kept.delete(this.kept.keys().next().value); this.kept.set(key, a); return a; }
  /** How big a thing is when it takes that share of the width, or of the height, whichever comes first. */
  fits(p, across, down) { const a = p.image.width / p.image.height, s = this.size, W = Math.min((this.tall ? this.w : Math.min(this.w, this.h * 1.25)) * across * s, this.h * down * s * a); return { w: W, h: W / a }; }
  thing(p, x, y, w, turn, far) { const g = this.g, c = this.cut(p), h = w * c.height / c.width; g.save(); g.translate(x, y); g.rotate(turn); g.drawImage(c, -w / 2, -h / 2, w, h); if (far > .03) { g.globalAlpha = far; g.drawImage(this.cut(p, this.c[1]), -w / 2, -h / 2, w, h); } g.restore(); }
  /* its shadow, laid along the ground */
  cast(p, x, foot, w, h, way) { const g = this.g, c = this.cut(p, this.c[0]); g.save(); g.globalAlpha = .42; g.transform(1, 0, way * .9, -1, x, foot); g.drawImage(c, -w / 2, -h, w, h); g.restore(); }
  round(x, y, r, color, a) { const g = this.g, f = g.createRadialGradient(x, y, 0, x, y, r), t = Math.round(clamp(a) * 255).toString(16).padStart(2, '0'); f.addColorStop(0, color + t); f.addColorStop(.45, color + Math.round(clamp(a) * 105).toString(16).padStart(2, '0')); f.addColorStop(1, color + '00'); g.fillStyle = f; g.fillRect(x - r, y - r, r * 2, r * 2); }
  glow(x, y, r, a) { this.g.globalCompositeOperation = 'screen'; this.round(x, y, r * (1 + .12 * this.ear.low * this.react), this.c[2], a * (.65 + .5 * this.ear.low * this.react)); this.g.globalCompositeOperation = 'source-over'; }
  pool(x, y, r, a) { const g = this.g; g.save(); g.translate(x, y); g.scale(1, .16); this.round(0, 0, r, this.c[0], a); g.restore(); }
  cloth(st) { if (st.cut === undefined) { const l = this.pics.filter(p => p.kind === 'pattern'); st.cut = l.length ? this.cut(this.bagged('cloth', l)) : null; } return st.cut; }
  someone(st, t, foot, x) {
    if (!this.people || st.alone) return; const F = FIGURES[st.who], L = st.lay, g = this.g, H = this.u * (st.near ? .15 : .125) * (F.wet ? 1.15 : 1), y = foot ?? L.sky + (this.h - L.sky) * .52, go = (F.goes || 0) * .055 * this.u * st.face * t * this.move, X = (x ?? st.whox * this.w) + go, p = st.off + t * (F.goes ? 1.15 : .4) * (.4 + .6 * this.move);
    /* dark on light ground, light on dark: looked at once, where they stand */
    if (st.seen !== this.w) { const [, q] = (this.look ||= sheet(1, 1, { willReadFrequently: true })); q.drawImage(this.canvas, clamp(X - H * .3, 0, this.w - 2), clamp(y - H, 0, this.h - 2), H * .6, H, 0, 0, 1, 1); const v = q.getImageData(0, 0, 1, 1).data, [a, , b] = this.c.map(rgb), lum = c => c[0] * .3 + c[1] * .59 + c[2] * .11; st.lit = lum(v) < mix(lum(a), lum(b), .3); st.seen = this.w; }
    const ink = st.lit ? this.c[2] : this.c[0], rim = st.lit ? this.c[0] : this.c[2], put = () => { g.scale(st.face * H, H); g.fillStyle = g.strokeStyle = ink; F.draw(g, p, this.c[3]); }; if (!F.wet) { g.save(); g.globalAlpha = .38; g.transform(1, 0, -.9, -.34, X, y); g.scale(st.face * H, H); g.fillStyle = g.strokeStyle = this.c[0]; F.draw(g, p, this.c[0]); g.restore(); } else this.pool(X, y, H * .8, .5);
    /* a thin edge of the other one, so they never sink in */
    g.save(); g.translate(X, y); g.save(); g.translate(H * .014, -H * .012); g.scale(st.face * H, H); g.fillStyle = g.strokeStyle = rim; F.draw(g, p, rim); g.restore(); put(); g.restore();
  }

  /* ---------- a frame ---------- */
  draw() {
    const g = this.g, e = this.ear, one = 1 - Math.exp(-(this.dt || .03) * 9); this.step = Math.floor(this.time * 12); this.ears[0] += (e.low - this.ears[0]) * one; this.swell = 1 + (.05 * this.ears[0] + .035 * e.hit) * this.react; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.imageSmoothingQuality = 'medium';
    /* a scene changes on a hit once it has been up a while, and never sooner than a second or so, however it is asked */
    const t = this.st ? this.time - this.st.at : 99, L = this.st?.long || 0, beat = e.count !== this.seen && e.power > .3; this.seen = e.count; if (t > 1.2 && (this.want || t > L * 1.2 || (beat && t > L * .8) || this.time > (this.st?.till ?? 1e9))) { this.want = false; this.next(); } const st = this.st; if (!st) { g.fillStyle = this.c[0]; g.fillRect(0, 0, this.w, this.h); return; }
    const now = this.time - st.at; this.through = clamp(now / (st.long * 1.2)); const shake = this.u * .004 * this.move, j = i => { const q = Math.sin((this.step + i * 57) * 127.1) * 43758.5; return q - Math.floor(q) - .5; };
    g.save(); g.translate(this.w / 2 + j(1) * shake, this.h / 2 + j(2) * shake); const z = 1.012 + .012 * e.hit * this.react; g.scale(z, z); g.translate(-this.w / 2, -this.h / 2); WORLDS[st.name].draw(this, st, now, this.through); g.restore(); this.finish(j);
  }
  /* grain, a darker edge and a little dust, a new lot twelve times a second */
  finish(j) {
    const { g, w, h, u } = this, k = Math.max(1, u / 620), S = 256 * k; g.globalCompositeOperation = 'overlay'; g.globalAlpha = .34; for (let y = (j(3) - .5) * S; y < h; y += S) for (let x = (j(4) - .5) * S; x < w; x += S) g.drawImage(this.noise, x, y, S, S); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    if (!this.edge) { this.edge = g.createRadialGradient(w / 2, h / 2, u * .35, w / 2, h / 2, Math.hypot(w, h) * .56); this.edge.addColorStop(0, '#00000000'); this.edge.addColorStop(1, '#00000085'); } g.fillStyle = this.edge; g.fillRect(0, 0, w, h);
    g.fillStyle = g.strokeStyle = this.c[2] + 'a0'; for (let i = 0; i < 3; i++) if (j(10 + i) > .1) g.fillRect((j(20 + i) + .5) * w, (j(30 + i) + .5) * h, u * .003 * (1.2 + j(40 + i)), u * .003); if (j(50) > .38) { const x = (j(51) + .5) * w, y = (j(52) + .5) * h; g.lineWidth = Math.max(1, u * .0014); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + j(53) * u * .1, y + u * .04, x + j(54) * u * .08, y + u * .08); g.stroke(); }
  }
};

/* ---------- the loops ---------- */
const Scenes = self.Scenes;
const picture = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error('no film: ' + src)); i.src = src; });
/** A hand of loops: `n` with a skyline, and about half as many to fill skies and doors with. */
Scenes.of = (list, place = 'any', seed = 1, n = 4) => { const r = dice(seed ^ 0x5ce5), flat = list.filter(c => c.y !== undefined && (place === 'any' || c.kind === place)); return [...r.deal(flat).slice(0, n), ...r.deal(list.filter(c => c.y === undefined)).slice(0, Math.max(1, Math.round(n / 2)))]; };
/* a loop is kept as how bright each spot is (and its color, for the few that have one), about a quarter of what the browser would hold */
const kept = new Map(), open = async c => { const [image, land] = await Promise.all([picture(`${Scenes.at}clips/${c.id}.webp`), c.y === undefined ? null : picture(`${Scenes.at}clips/${c.id}-land.webp`)]), n = FW * 8 * FH * FRAMES / 8, shade = new Uint8Array(n), rgb = c.color ? new Uint8Array(n * 3) : null, [s, q] = sheet(FW * 8, FH, { willReadFrequently: true }); let lv;
  for (let row = 0; row < FRAMES / 8; row++) { q.drawImage(image, 0, row * FH, FW * 8, FH, 0, 0, FW * 8, FH); const v = q.getImageData(0, 0, FW * 8, FH).data, at = row * FH * FW * 8; lv ||= levels(v); for (let i = 0, o = at; i < v.length; i += 4, o++) { shade[o] = lv[v[i] * 77 + v[i + 1] * 150 + v[i + 2] * 29 >> 8]; if (rgb) { rgb[o * 3] = v[i]; rgb[o * 3 + 1] = v[i + 1]; rgb[o * 3 + 2] = v[i + 2]; } } if (Scenes.rest) await new Promise(ok => setTimeout(ok)); } s.width = 1; return { ...c, land, shade, rgb }; };
Scenes.load = async list => { for (const id of kept.keys()) if (kept.size > 10 && !list.some(c => c.id === id)) kept.delete(id); const out = []; for (const c of list) { if (!kept.has(c.id)) kept.set(c.id, open(c)); try { out.push(await kept.get(c.id)); } catch (e) { kept.delete(c.id); throw e; } } return out; };
Object.assign(Scenes, { at: '', rest: false, PALETTES, MIXES, PLACES, WORLDS, FIGURES });
}
