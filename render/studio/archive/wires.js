/* The Redraw, Feedback and Glitch parts of the Picture panel (`F` is which of them): ways to begin, the knobs, and the patches,
   where a sound is joined to whatever it should move.

     const w = Wires({ box, get, set, chips, knobs, fresh, F: Feedback, word: 'Feedback', id: 'fb' });
     w.face();          // the settings changed somewhere else: show them
     w.live(f);         // each frame, with the Feedback that is running, for the moving marks

   `get()` is the settings in use, `set(o, whole)` puts new ones in: `whole` when more than a
   knob changed. `knobs()` lists the knobs of the picture that is up, so a patch can move those. */
self.Wires = ({ box, get, set, chips, knobs, fresh, F, word, id: ID }) => {
  const el = (t, text, more) => Object.assign(document.createElement(t), text === undefined ? {} : { textContent: text }, more), div = (c, name) => { const d = el('div', undefined, { className: c }); if (name) { d.setAttribute('role', 'group'); d.setAttribute('aria-label', name); } return d; };
  const ready = div('chips', 'Ways to begin'), sliders = div('knobs'), rows = div('wires'), CHOICES = F.CHOICES || [['mode', 'What leaves a trail', F.MODES, true], ['sides', 'Mirrors', F.SIDES]], boxes = CHOICES.map(([, name]) => div('chips', name)), some = first => CHOICES.flatMap(([, name, , up], i) => (!!up === first ? [el('h3', name), boxes[i]] : [])), top = div('tools'), foot = div('tools'), rest = div('fbrest'), inputs = {}, marks = {};
  const onoff = el('button', word, { id: ID + 'on', className: 'fxon', onclick: () => set({ ...get(), on: !get().on }, true) }), dice = el('button', 'Surprise me', { onclick: () => set(F.surprise(), true) }); top.append(onoff, dice);
  for (const [k, K] of Object.entries(F.KNOBS)) { const l = el('label', K.name, { className: K.mid ? 'mid' : '' }), s = el('span', undefined, { className: 'track' }), i = el('input', undefined, { type: 'range', min: 0, max: 100, step: .5, id: ID + '-' + k }), m = el('i'); i.oninput = () => set({ ...get(), [k]: +i.value }, false); i.ondblclick = () => set({ ...get(), [k]: K.mid ? 50 : K.at }, true); s.append(i, m); l.append(s); if (K.group) sliders.append(el('h4', K.group)); sliders.append(l); inputs[k] = i; marks[k] = m; }
  const add = el('button', 'Add a patch', { onclick: () => { const s = get(), l = F.patches(s).map(p => [p.from, p.to, p.much]); if (l.length >= F.MOST) return; const free = Object.keys(F.KNOBS).filter(k => k !== 'strength' && !l.some(p => p[1] === k)), from = Object.keys(F.SOURCES).find(k => !l.some(p => p[0] === k)) || 'kick'; set(F.wired(s, [...l, [from, free.includes('zoom') ? 'zoom' : free[0], 50]]), true); rows.lastChild?.querySelector('select')?.focus(); } });
  if (fresh) foot.append(el('button', 'Clear the trails', { onclick: fresh }), el('button', 'Put the middle back', { onclick: () => set({ ...get(), cx: 50, cy: 50 }, true) }));
  rest.append(...some(true), el('h3', 'Patches'), el('p', 'Join a sound to what it moves. Left of the middle, it pulls the other way.', { className: 'fine' }), rows, add, el('h3', 'Adjust'), sliders, ...some(false), foot); if (fresh) rest.append(el('p', 'Drag on the picture to move the middle.', { className: 'fine' })); box.append(top, el('h3', 'Start from'), ready, rest);
  const change = (i, o) => { const l = F.patches(get()).map(p => [p.from, p.to, p.much]); Object.entries(o).forEach(([k, v]) => (l[i][k] = v)); return F.wired(get(), l); };
  let was = '', bars = [], picked = '';
  function targets() { const g = [[word, Object.entries(F.KNOBS).map(([k, v]) => [k, v.name])]]; for (const [name, l] of knobs()) if (l.length) g.push([name, l]); return g; }
  function wiring(s) {
    const l = F.patches(s), g = targets(), id = JSON.stringify([l.map(p => [p.from, p.to]), g]); if (id === was) { [...rows.querySelectorAll('input')].forEach((i, n) => { if (document.activeElement !== i) i.value = l[n].much; }); return; } was = id; rows.innerHTML = ''; bars = []; add.hidden = l.length >= F.MOST;
    l.forEach((p, n) => {
      const r = div('wire', `Patch ${n + 1}`), from = el('select', undefined, { onchange: () => set(change(n, { 0: from.value }), true) }), to = el('select', undefined, { onchange: () => set(change(n, { 1: to.value }), true) }), much = el('input', undefined, { type: 'range', min: -100, max: 100, step: 1, value: p.much }), bar = el('i'), x = el('button', '×', { onclick: () => { const all = F.patches(get()).map(q => [q.from, q.to, q.much]); all.splice(n, 1); set(F.wired(get(), all), true); add.focus(); } });
      from.setAttribute('aria-label', 'Sound'); to.setAttribute('aria-label', 'Moves'); much.setAttribute('aria-label', 'How much'); x.setAttribute('aria-label', 'Remove this patch'); for (const [k, v] of Object.entries(F.SOURCES)) from.append(el('option', v, { value: k })); from.value = p.from;
      for (const [name, o] of g) { const q = el('optgroup', undefined, { label: name }); for (const [k, v] of o) q.append(el('option', v, { value: k })); to.append(q); } if (![...to.options].some(o => o.value === p.to)) to.append(el('option', 'Not in this picture', { value: p.to })); to.value = p.to;
      much.oninput = () => set(change(n, { 2: +much.value }), false); const beat = el('span', undefined, { className: 'beat' }); beat.append(bar); bars.push([bar, p.from]); const a = el('span', 'moves', { className: 'to' }); r.append(from, a, to, x, beat, much); rows.append(r);
    });
  }
  function face() {
    const s = get(); onoff.textContent = s.on ? `${word} is on` : 'Turn on'; onoff.setAttribute('aria-pressed', s.on); rest.hidden = !s.on;
    if (picked && !same(s, F.PRESETS[picked].fx)) picked = ''; picked ||= Object.keys(F.PRESETS).find(k => s.on && same(s, F.PRESETS[k].fx)) || '';
    chips(ready, ID + 'ready', Object.entries(F.PRESETS).map(([k, p]) => [k, p.name]), picked, k => { picked = k; set({ ...F.PRESETS[k].fx, ...(fresh ? { cx: get().cx, cy: get().cy } : {}) }, true); }, 99); if (!s.on) return;
    CHOICES.forEach(([key, , of], i) => chips(boxes[i], ID + key, Object.entries(of), String(s[key]), k => set({ ...get(), [key]: typeof s[key] === 'number' ? +k : k }, true), 99));
    for (const k in inputs) inputs[k].value = s[k]; wiring(s);
  }
  const same = (a, b) => Object.keys(b).every(k => k === 'cx' || k === 'cy' || k === 'where' || a[k] === b[k]);
  /* where each patched knob is just now, and how strong each sound */
  function live(f) { for (const k in marks) { const v = f.at[k], on = v !== undefined && Math.abs(v - inputs[k].value) > .4; marks[k].style.opacity = on ? 1 : 0; if (on) marks[k].style.left = `calc(12px + (100% - 24px) * ${v / 100})`; } for (const [b, k] of bars) { const v = f.sig[k]; b.style.transform = `scaleX(${Math.abs(v)})`; } }
  return { face, live };
};
