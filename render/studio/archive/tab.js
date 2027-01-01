/* One engine on a page of its own, made from the same list of controls the stage uses.
   Everything here is what the other tabs have: listen to anything, frame, record, hide.

     Tab({ id: 'blocks', about: '…', calm: false });

   `calm`: the engine flashes, so what is shown is held back, and there is a button to stop that. */
self.Tab = ({ id, calm: held }) => {
  const $ = i => document.getElementById(i), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), N = 4096, L = new Float32Array(N), R = new Float32Array(N), slide = (to, x) => { const n = Math.min(x.length, N); to.copyWithin(0, n); to.set(x.subarray(x.length - n), N - n); };
  const el = (t, text, o = {}) => { const e = document.createElement(t); if (text !== undefined) e.textContent = text; return Object.assign(e, o); };
  const hub = (() => { try { return parent !== self && parent.hub || null; } catch (e) { return null; } })(), small = Math.min(screen.width, screen.height) < 700, KEY = 'unwell-' + id, FRAMES = { tall: 9 / 16, portrait: 4 / 5, square: 1, wide: 16 / 9 };
  let sayT; const say = (t, ms = 5000) => { $('say').textContent = t; $('say').hidden = !t; clearTimeout(sayT); if (t && ms) sayT = setTimeout(() => $('say').hidden = true, ms); };
  const cv = $('cv'), g = held ? cv.getContext('2d', { alpha: false }) : null; let p; Cast.at = '../'; try { p = Pictures[id](held ? document.createElement('canvas') : cv, small); } catch (e) { return say(NoPicture(e), 0); }
  let O = {}; try { O = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {} let s = p.fix(O.picture), frame = FRAMES[O.frame] ? O.frame : 'fill', q = 1, live = false; const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ picture: s, frame })); } catch (e) {} };
  let preview = Signals({ style: p.sound(s), seed: 5 }), busy = 0; const more = p.panel?.({ get: () => s, put: () => put(), live: () => { keep(); p.show(s).catch(() => {}); }, fits: () => snd.fits(p.sound(s)) });

  /* ---------- the sound: the same for every picture (sound.js) ---------- */
  const rec = Recorder({ canvas: cv, button: $('rec'), sound: () => snd.stream(), name: () => KEY, say, hub }), snd = Sounds({ from: $('from'), file: $('file'), panel: $('sound'), hub, say, stop: () => rec.stop(), started, first: p.sound(s) });
  function started() { if (live) return; live = true; $('gate').hidden = true; $('bar').hidden = false; preview = null; size(); }
  snd.gate($('go'), $('gb')); $('gate').hidden = false;

  /* ---------- controls ---------- */
  const show = async () => { const me = ++busy, slow = setTimeout(() => { if (me === busy) say('Getting the pictures…', 0); }, 700); try { await p.show(s); if (me === busy && /^Getting/.test($('say').textContent)) say(''); } catch (e) { if (me === busy) say('The pictures didn’t load. Check your connection, then pick them again.'); } finally { clearTimeout(slow); } }, put = () => { keep(); face(); return show(); };
  const pick = (k, v) => { const lead = p.groups(s)[0].key; p.set(s, k, v); put(); if (k === lead || k === 'form' || k === 'piece') snd.fits(p.sound(s)); };
  const lum = h => [1, 3, 5].reduce((t, i, n) => t + parseInt(h.slice(i, i + 2), 16) * [.3, .59, .11][n], 0);
  function face() {
    const c = p.sets[s.pal], bg = c[0], ink = [...c].sort((a, b) => Math.abs(lum(b) - lum(bg)) - Math.abs(lum(a) - lum(bg)))[0], st = document.documentElement.style; st.setProperty('--bg', bg); st.setProperty('--ink', ink); hub?.tint?.(id, [bg, ink, bg]);
    more?.face(); const G = p.groups(s).filter(x => !p.panel || x.swatch), sig = G.map(x => x.key + x.options.length + (x.now || '')).join(), box = $('groups'); if (box.dataset.k !== sig) {
      box.dataset.k = sig; $('spot').prepend($('addl'), $('none')); box.textContent = ''; const top = box.parentElement?.scrollTop;
      for (const x of G) { const h = el('h3', x.name), d = el('div', undefined, { className: 'rx' }); let c; if (x.options.length > 13) { c = el('select', undefined, { onchange: () => pick(x.key, c.value) }); for (const [k, t] of x.options) c.append(el('option', t, { value: k })); } else { c = el('div', undefined, { className: x.swatch ? 'sets' : 'chips' }); c.setAttribute('role', 'group'); for (const [k, t, sw] of x.options) { const b = el('button', sw ? undefined : t, { onclick: () => pick(x.key, k) }); b.dataset.v = k; if (sw) { b.title = t; b.setAttribute('aria-label', t); for (const q of sw) b.append(el('i', undefined, { style: `background:${q}` })); } c.append(b); } } c.setAttribute('aria-label', x.name); c.dataset.key = x.key; d.append(c); if (x.key === 'theme') d.append($('addl'), $('none')); box.append(h, d); }
      if (!G.some(x => x.key === 'theme')) $('spot').prepend($('addl'), $('none')); if (top) box.parentElement.scrollTop = top; }
    for (const c of box.querySelectorAll('[data-key]')) { const v = G.find(x => x.key === c.dataset.key)?.now ?? s[c.dataset.key]; if (c.tagName === 'SELECT') c.value = v; else for (const b of c.children) b.setAttribute('aria-pressed', b.dataset.v === v); }
    const K = p.knobs(s), kk = K.map(k => k.join()).join(); if ($('knobs').dataset.k !== kk) { $('knobs').dataset.k = kk; $('knobs').textContent = ''; for (const [k, t] of K) { const l = el('label', t), i = el('input', undefined, { type: 'range', min: 0, max: 100 }); i.dataset.k = k; i.oninput = () => { s[k] = +i.value; keep(); p.show(s).catch(() => {}); }; l.append(i); $('knobs').append(l); } }
    for (const i of $('knobs').querySelectorAll('input')) i.value = s[i.dataset.k];
    $('flips').textContent = ''; for (const [k, t] of p.toggles(s)) { const b = el('button', t, { onclick: () => { s[k] = !s[k]; put(); } }); b.setAttribute('aria-pressed', s[k]); $('flips').append(b); }
    if (held) { const b = el('button', 'Full flashing', { onclick: () => { p.full = !p.full; face(); say(p.full ? 'Full flashing is on, on screen and in what you record. It can set off seizures in some people, so say so if you post it.' : 'Flashing is held back again.', 9000); } }); b.setAttribute('aria-pressed', p.full); $('flips').append(b); }
    $('none').hidden = !hub?.openDesigns; $('frame').value = frame;
  }
  $('add').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; if (!f.length) return; say('Reading your files…', 0); const n = await p.add(f, t => say(t, 0), s.theme); if (n) { p.set(s, 'theme', Cast.lucky(s.theme)); await put(); } say(n < f.length ? `${f.length - n === 1 ? 'One file' : f.length - n + ' files'} couldn’t be read here.${f.some(x => /^video/.test(x.type) || /\.mov$/i.test(x.name)) ? ' Some videos only play on the phone that made them: an MP4 works best.' : ''}` : n === 1 ? 'Added.' : `Added ${n}.`, 7000); };
  $('none').onclick = () => hub?.openDesigns(Cast.is(s.theme) ? s.theme.slice(4) : '');
  $('new').onclick = () => { p.shuffle(s); put(); }; $('sur').onclick = () => { p.surprise(s); put(); snd.fits(p.sound(s)); }; $('frame').onchange = e => { rec.stop(); frame = e.target.value; keep(); q = 1; size(); };
  
  const bare = on => { document.body.classList.toggle('bare', on); $('bar').hidden = on; $('show').hidden = !on; size(); (on ? $('show') : $('hide')).focus({ preventScroll: true }); if (on) setTimeout(() => $('show').style.opacity = .25, 1500); else $('show').style.opacity = 1; }; $('hide').onclick = () => bare(true); $('show').onclick = () => bare(false);
  for (const x of [...self.SCENE_CLIPS, ...self.ARCHIVE_PICTURES]) { const li = el('li'), l = el('a', x.title, { target: '_blank', rel: 'noopener' }); if (/^https?:/.test(x.record)) l.href = x.record; li.append(l, el('br'), [x.by, x.date || x.year, x.museum || x.kept].filter(Boolean).join(', ')); $('cl').append(li); }
  $('cr').onclick = () => { $('credits').hidden = false; $('cx').focus(); }; $('cx').onclick = () => { $('credits').hidden = true; $('cr').focus(); };

  /* a tap changes it, a drag turns it, two fingers or the wheel bring it nearer */
  const pts = new Map(); let gone = 0, apart = 0, held1 = '', drags = 0; cv.style.touchAction = 'none'; const gap = () => { const [a, b] = [...pts.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); if (!pts.size) gone = 0; pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) apart = gap(); if (p.grab && pts.size === 1) { const r = cv.getBoundingClientRect(); held1 = p.grab((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); } };
  cv.onpointermove = e => { const o = pts.get(e.pointerId); if (!o) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { const d = gap(); if (apart && d) p.grow?.(d / apart); apart = d; gone = 99; } else { gone += Math.abs(dx) + Math.abs(dy); if (gone > 8) { if (held1) { if (!p.picked.has(held1)) p.pick(held1); const r = cv.getBoundingClientRect(); if (p.drag(s, dx / r.width, dy / r.height)) { drags = 1; keep(); p.show(s); } } else p.turn?.(dx, dy); } } };
  cv.onpointerup = cv.onpointercancel = e => { pts.delete(e.pointerId); if (drags) { drags = 0; put(); } else if (e.type === 'pointerup' && gone < 8 && live) { if (held1 && p.pick) { if (p.picked.has(held1)) p.pick(''); else p.pick(held1); } else p.bump(); } held1 = ''; }; cv.addEventListener('wheel', e => { e.preventDefault(); p.grow?.(Math.exp(-e.deltaY * .001)); }, { passive: false });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('credits').hidden) return $('cx').click(); if (!live || e.ctrlKey || e.metaKey || e.altKey || /SELECT|INPUT|BUTTON|TEXTAREA/.test(e.target.tagName)) return; if (e.key === ' ') { e.preventDefault(); p.bump(); } else if (e.key === 'Escape' || e.key === 'h') bare(!$('bar').hidden); });

  /* a tall or square picture keeps its own size whatever the window is, so a recording comes out ready to post */
  function size() { if (rec.on) return; const r = $('stage').getBoundingClientRect(); if (r.width < 4 || r.height < 4) return; const f = live && FRAMES[frame] || 0, w = f ? Math.min(r.width, r.height * f) : r.width, h = f ? w / f : r.height, k = f ? 1080 / Math.min(w, h) * q : Math.min(devicePixelRatio || 1, 2) * q, m = Math.min(1, Math.sqrt(2.6e6 / (w * h * k * k))), W = Math.round(w * k * m / 2) * 2, H = Math.round(h * k * m / 2) * 2; cv.style.width = w + 'px'; cv.style.height = h + 'px'; p.resize(W, H); if (g && (cv.width !== W || cv.height !== H)) { cv.width = W; cv.height = H; } }
  new ResizeObserver(size).observe($('stage')); size(); face(); show(); let had = ''; const own = () => { const k = Designs.options().join() + Cast.sign(s.theme); if (k === had) return; had = k; face(); if (Cast.is(s.theme)) show(); }; Designs.ready.then(own); Designs.on(own);

  let prev = 0, slow = .016; const loop = ms => {
    requestAnimationFrame(loop); const raw = (ms - prev) / 1000, dt = clamp(raw, .001, .05); prev = ms; if (raw < .4) slow += (raw - slow) * .03; snd.follow();
    if (slow > .03 && live && !rec.on && q > .5) { q -= .1; size(); slow = .018; }
    if (preview) { const [l, r] = preview.next(Math.round(dt * 44100)); slide(L, l); slide(R, r); p.hear(L, R, 44100, dt); } else { p.hear(L, R, snd.read(L, R), dt); snd.watch(dt, p.ear.quiet); }
    if (s.auto && live && p.due(s)) { p.next(s); put(); } p.draw(dt); if (g) g.drawImage(p.canvas, 0, 0, cv.width, cv.height);
  };
  const start = p.fix({}), begin = () => p.base?.(s) || start; Refine.dock({ sections: [['Adjustments', ['knobs'], {}], ['Options', ['flips', 'spot']], ['Sound', ['from', 'file', 'sound']], ['Output', ['frame', 'cr']]], foot: ['rec', 'sur', 'hide'], at: (i, n) => begin()[i.dataset.k] }); $('bar').querySelector('.rs').prepend(...(more ? [more.box] : []), $('groups')); $('flips').className = 'sws'; $('sur').after($('hide'));
  requestAnimationFrame(loop); self.tab = { p, get s() { return s; }, set(k, v) { p.set(s, k, v); return put(); }, snd, rec };
};
