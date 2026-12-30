/* Keeps a picture from flashing. Two of the machines on the stage can go past
   three flashes a second, which is where flashing starts to be a risk to some
   people, so what they draw comes through here. It counts the flashes in what
   is shown, by the same rule finished videos are checked with (WCAG 2.3.1,
   countFlashes in render/check.mjs), and as they add up it lets less of each
   new frame through, until there is room again. A picture that doesn't flash
   is passed on untouched.

     const steady = Steady(); steady.pass(canvas, dt)   // the canvas to show

   With { blocks: true } it lets through whole squares of the new frame, picked at
   random, in place of a thinner frame: for a picture that is made of squares, and
   would turn gray. */
self.Steady = ({ blocks = false } = {}) => {
  const SIDE = 24, CELLS = SIDE * SIDE, make = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const out = make(2, 2), ink = out.getContext('2d', { alpha: false }), half = make(96, 96), hg = half.getContext('2d', { alpha: false }), tiny = make(SIDE, SIDE), tg = tiny.getContext('2d', { alpha: false, willReadFrequently: true });
  const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= .04045 ? i / 255 / 12.92 : ((i / 255 + .055) / 1.055) ** 2.4));
  const kinds = [.1, 20].map(need => ({ need, ends: new Float32Array(CELLS), red: new Uint8Array(CELLS), way: new Int8Array(CELLS), when: new Float32Array(CELLS).fill(-9), last: 0, turns: [] }));
  /* how much of a new frame gets through, by the changes of direction in the last second: two make a flash */
  const THROUGH = [1, 1, 1, .5, .2, .05, .02]; let now = 0, fresh = true;
  const mask = blocks && make(SIDE, SIDE), mg = mask && mask.getContext('2d'), dots = mask && mg.createImageData(SIDE, SIDE), cut = blocks && make(2, 2), cg = cut && cut.getContext('2d'); let roll = 7;
  function some(from, part) {
    for (let i = 3; i < dots.data.length; i += 4) { roll = (Math.imul(roll, 1664525) + 1013904223) >>> 0; dots.data[i] = roll / 4294967296 < part ? 255 : 0; } mg.putImageData(dots, 0, 0);
    if (cut.width !== from.width || cut.height !== from.height) { cut.width = from.width; cut.height = from.height; } cg.globalCompositeOperation = 'copy'; cg.imageSmoothingEnabled = false; cg.drawImage(mask, 0, 0, cut.width, cut.height); cg.globalCompositeOperation = 'source-in'; cg.drawImage(from, 0, 0); ink.drawImage(cut, 0, 0);
  }
  const small = from => { hg.drawImage(from, 0, 0, 96, 96); tg.drawImage(half, 0, 0, SIDE, SIDE); return tg.getImageData(0, 0, SIDE, SIDE).data; };
  function count(d) {
    kinds.forEach((k, index) => {
      let up = 0, down = 0;
      for (let c = 0; c < CELLS; c++) {
        const r = LINEAR[d[c * 4]], g = LINEAR[d[c * 4 + 1]], b = LINEAR[d[c * 4 + 2]], v = index ? Math.max(0, r - g - b) * 320 : .2126 * r + .7152 * g + .0722 * b, red = r > .02 && r / (r + g + b) >= .8 ? 1 : 0, from = k.ends[c];
        if (fresh) { k.ends[c] = v; k.red[c] = red; k.way[c] = 0; k.when[c] = -9; continue; }
        const change = v - from, way = Math.sign(change);
        if (way === k.way[c]) { k.ends[c] = v; k.red[c] = red; } else if (Math.abs(change) >= k.need && (index ? red || k.red[c] : Math.min(v, from) < .8)) { k.ends[c] = v; k.red[c] = red; k.way[c] = way; k.when[c] = now; }
        if (now - k.when[c] < .1) { if (k.way[c] > 0) up++; else if (k.way[c] < 0) down++; }
      }
      /* a little sooner than the rule's quarter of the picture, to be on the safe side */
      const way = up >= CELLS / 5 && up >= down ? 1 : down >= CELLS / 5 ? -1 : 0; if (way && way !== k.last) { k.last = way; k.turns.push(now); }
    });
    fresh = false;
  }
  return {
    get flashes() { return Math.max(...kinds.map(k => k.turns.length >> 1)); },
    pass(from, dt) {
      now += dt; if (now > 3600) { for (const k of kinds) { k.turns = k.turns.map(t => t - now); k.when = k.when.map(t => t - now); } now = 0; }
      for (const k of kinds) while (k.turns.length && now - k.turns[0] >= 1.05) k.turns.shift();
      const n = Math.max(...kinds.map(k => k.turns.length)), much = THROUGH[Math.min(n, THROUGH.length - 1)]; let part = 1 - (1 - much) ** (Math.min(dt, .1) * 30);
      if (out.width !== from.width || out.height !== from.height) { const was = make(out.width, out.height); was.getContext('2d').drawImage(out, 0, 0); out.width = from.width; out.height = from.height; ink.drawImage(was, 0, 0, out.width, out.height); if (fresh) part = 1; }
      if (blocks && part < 1) some(from, part); else { ink.globalAlpha = part; ink.drawImage(from, 0, 0); ink.globalAlpha = 1; } count(small(out)); return out;
    },
  };
};
