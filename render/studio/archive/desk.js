/* A sound machine's own controls, on the stage. The machine's page is open behind it
   and stays the only place anything is worked out: every button, slider and box here
   stands for the one there, works it, and shows what it shows.

     const desk = Desk({ box, hub, say });
     desk.show('loom');      // or show(null) to put it away
     desk.tick();            // now and then, while it can be seen

   `PLANS` says which parts of each page come over, in what order. The parts are named
   as the pages name them, which the tests hold them to. */
{
const PLANS = {
  equations: [
    { name: 'Equation', of: ['#worlds'] }, { of: ['#say'] }, { of: ['#poke', '#lose', '#mute'] },
    { pad: '#cv', name: 'Push it around', about: 'Drag here to grab whatever is making the sound.' },
    { fold: 'Mutations', about: 'Drunk tape bends the sound. The others bend Equations’ own picture. Each meltdown unlocks one more.', of: ['#muts'] },
  ],
  frequencies: [
    { name: 'Scene', of: ['#scenes'] }, { of: ['#break', '#freeze', '#mute'] },
    { pad: '#cv', name: 'Bend the sound', about: 'Drag here to bend it. While falling, hold to fall faster and drag to steer.' },
    { name: 'Patch', of: ['#patch'] }, { name: 'Key', of: ['#kroot', '#kmode'] },
    { fold: 'Voices', about: 'Each scene picks its own. Tap one to overrule it.', of: ['#vox', '#unvox'] },
    { fold: 'Constants', about: 'These feed all one hundred systems at once.', of: ['#sls', '#reset'] },
    { fold: 'Score', of: ['#code', '#msg', '#p-sco .ck:has(#auto)', '#p-sco details', '#eng'] },
  ],
  critical: [
    { of: ['#now'] }, { slide: '#d', shown: '#num', name: 'Chaos' }, { name: 'Hold a rhythm', of: ['#cs'] }, { of: ['#boom', '#new', '#mute'] },
    { pad: '#cv', name: 'Play over it', about: 'Drag here to play a lead. Use more than one finger.' },
  ],
  loom: [
    { of: ['#name', '#undo', '#redo', '#keep'] }, { cloth: 1 }, { of: ['#loop', '#add'] }, { of: ['#tabs', '#body'] }, { of: ['#out'] },
  ],
};
const el = (tag, text, more) => Object.assign(document.createElement(tag), text === undefined ? {} : { textContent: text }, more), own = n => [...n.childNodes].filter(x => x.nodeType === 3).map(x => x.textContent.trim()).filter(Boolean).join(' ');
const words = n => { const all = []; (function go(x) { for (const c of x.childNodes) if (c.nodeType === 3) { const t = c.textContent.trim(); if (t && t !== '–') all.push(t); } else if (c.nodeType === 1) go(c); })(n); return all; };
const LEAF = /^(BUTTON|INPUT|SELECT|TEXTAREA|P|H2|PROGRESS|VIDEO)$/, tell = (n, type) => n.dispatchEvent(new Event(type, { bubbles: true }));
/* the loom's tab for whole files also has its picture and its recorder, which the stage does itself */
const SKIP = { 'Video with sound': 1, Picture: 1 };

self.Desk = ({ box, hub, say }) => {
  let id = null, doc = null, made = [], seen = [], held = false, told = '', open = {};
  const $ = q => doc.querySelector(q), put = (at, n) => (at.append(n), n);

  /* ---------- one control there, one here ---------- */
  function twin(src, at) {
    const out = (dst, sync) => { made.push({ src, dst, sync }); sync(); return dst; }, busy = n => document.activeElement === n;
    switch (src.tagName) {
      case 'P': case 'H2': { const h = src.tagName === 'H2'; const n = put(at, el(h ? 'h3' : 'p')); return out(n, () => { const t = words(src).join(' '); if (n.textContent !== t) n.textContent = t; }); }
      case 'PROGRESS': { const n = put(at, el('progress', undefined, { max: 1 })); return out(n, () => { n.value = src.value; }); }
      case 'BUTTON': {
        const n = put(at, el('button', undefined, { onclick: () => { src.click(); tick(); } })); let last;
        return out(n, () => { const w = words(src), name = src.getAttribute('aria-label'), t = (w.length ? w : [name || '']).join('\n'); if (t !== last) { last = t; n.textContent = ''; const [first, ...rest] = t.split('\n'); n.append(first); if (rest.length) n.append(el('small', rest.join(', '))); } const on = src.getAttribute('aria-pressed') ?? src.getAttribute('aria-selected'); if (on === null) n.removeAttribute('aria-pressed'); else n.setAttribute('aria-pressed', on); n.classList.toggle('lit', src.classList.contains('lit')); n.disabled = src.disabled; });
      }
      case 'SELECT': {
        const n = put(at, el('select')); n.setAttribute('aria-label', src.getAttribute('aria-label') || own(src.closest('label') || src) || { patch: 'Patch', kroot: 'Key', kmode: 'Mode' }[src.id] || 'Choose'); let last; n.onchange = () => { src.value = n.value; tell(src, 'change'); tick(); };
        return out(n, () => { const k = src.innerHTML; if (k !== last) { last = k; n.innerHTML = ''; for (const c of src.children) { const o = x => el('option', x.textContent, { value: x.value }); if (c.tagName === 'OPTGROUP') { const g = put(n, el('optgroup', undefined, { label: c.label })); for (const x of c.children) g.append(o(x)); } else n.append(o(c)); } } if (!busy(n)) n.value = src.value; });
      }
      case 'TEXTAREA': { const n = put(at, el('textarea', undefined, { spellcheck: false, rows: 9 })); n.setAttribute('aria-label', src.getAttribute('aria-label') || 'The score'); n.placeholder = src.placeholder; n.oninput = () => { src.value = n.value; tell(src, 'input'); }; return out(n, () => { if (!busy(n) && n.value !== src.value) n.value = src.value; }); }
      case 'INPUT': {
        if (src.type === 'checkbox') { const n = put(at, el('button', own(src.closest('label')), { onclick: () => { src.click(); tick(); } })); return out(n, () => n.setAttribute('aria-pressed', src.checked)); }
        if (src.type === 'text') { const n = put(at, el('input', undefined, { type: 'text', maxLength: src.maxLength > 0 ? src.maxLength : 60, autocomplete: 'off' })); n.setAttribute('aria-label', src.getAttribute('aria-label') || 'Name'); n.onchange = () => { src.value = n.value; tell(src, 'input'); tell(src, 'change'); tick(); }; return out(n, () => { if (!busy(n)) n.value = src.value; }); }
        if (src.type === 'range') return slide(src, at, own(src.closest('label') || src) || src.getAttribute('aria-label'), () => src.closest('label')?.querySelector('span')?.textContent || '');
      }
    }
  }
  function slide(src, at, name, shown) {
    const l = put(at, el('label', name, { className: 'wide' })), v = put(l, el('output')), n = put(l, el('input', undefined, { type: 'range', min: src.min, max: src.max, step: src.step || 1 })); let down = false;
    n.oninput = () => { down = true; src.value = n.value; tell(src, 'input'); v.textContent = shown(); }; n.onchange = () => { down = false; tell(src, 'change'); };
    made.push({ src, dst: n, sync() { if (!down) n.value = src.value; v.textContent = shown(); } }); made.at(-1).sync();
  }
  /* the loom's sliders have a box to type an exact number in as well */
  function exact(src, at) {
    const [num, bar] = src.querySelectorAll('input'), name = src.querySelector('label').textContent, l = put(at, el('div', undefined, { className: 'exact' })), i = 'dk' + made.length, n = el('input', undefined, { type: 'number', id: i, min: num.min, max: num.max, step: 'any', inputMode: 'decimal' }), r = el('input', undefined, { type: 'range', min: 0, max: 1000 }); let down = false;
    r.setAttribute('aria-label', name); l.append(el('label', name, { htmlFor: i }), n, el('span', src.querySelector('em').textContent), r);
    r.oninput = () => { down = true; bar.value = r.value; tell(bar, 'input'); n.value = num.value; }; r.onchange = () => { down = false; tell(bar, 'change'); }; n.onchange = () => { num.value = n.value; tell(num, 'change'); tick(); };
    made.push({ src, dst: n, sync() { if (!down) r.value = bar.value; if (document.activeElement !== n) n.value = num.value; } }); made.at(-1).sync();
  }

  /* ---------- a part of the page, and everything in it ---------- */
  function walk(root, leaf, group) {
    if (root.hidden) return; if (LEAF.test(root.tagName)) return root.tagName !== 'VIDEO' && leaf(root); if (root.matches('.sl') && root.tagName === 'DIV') return leaf(root);
    if (root.tagName === 'DETAILS') { leaf(root); return group(root, () => { for (const c of root.children) if (c.tagName !== 'SUMMARY') walk(c, leaf, group); }); }
    let skip = false; const go = () => { for (const c of root.children) { if (root.id === 'body' && c.tagName === 'H2') skip = !!SKIP[c.textContent]; if (!skip) walk(c, leaf, group); } }; if (root.id !== 'body' && [...root.children].some(c => c.tagName === 'BUTTON')) group(root, go); else go();
  }
  const roots = p => (p.of || []).map($).filter(Boolean), scan = () => { const l = []; for (const p of PLANS[id]) for (const r of roots(p)) walk(r, n => l.push(n), (n, go) => go()); if ($('#lanes')) l.push(...$('#lanes').querySelectorAll('.row,.cut')); return l; };
  function part(p) {
    let at = box; if (p.fold) { const d = put(box, el('details')); d.open = !!open[id + p.fold]; d.ontoggle = () => { open[id + p.fold] = d.open; }; d.append(el('summary', p.fold)); at = put(d, el('div')); } else if (p.name) at.append(el('h3', p.name)); if (p.about && !p.pad) at.append(el('p', p.about));
    if (p.pad) return pad(p, at); if (p.cloth) return cloth(at); if (p.slide) { const src = $(p.slide); return src && slide(src, at, '', () => $(p.shown).textContent); }
    let row = null; const line = () => (row ||= put(at, el('div', undefined, { className: 'chips' })));
    for (const r of roots(p)) {
      const top = at; walk(r, n => { if (n.tagName === 'DETAILS') return; if (n.matches('.sl') && n.tagName === 'DIV') { row = null; return exact(n, at); } if (/^(P|H2|TEXTAREA|PROGRESS)$/.test(n.tagName) || n.type === 'range') { row = null; return n.type === 'range' || LEAF.test(n.tagName) ? twin(n, at) : 0; } twin(n, line()); },
        (n, go) => { const was = at; row = null; if (n.tagName === 'DETAILS') { const d = put(at, el('details')); d.open = n.open; d.ontoggle = () => { n.open = d.open; }; d.append(el('summary', n.querySelector('summary').textContent)); at = put(d, el('div')); } go(); row = null; at = was; }); at = top;
    }
  }

  /* ---------- a place to put a finger: what happens here happens to the machine's own picture ---------- */
  function pad(p, at) {
    const n = put(at, el('div', undefined, { className: 'pad' })), dots = new Map(); n.append(el('span', p.about)); n.setAttribute('role', 'img'); n.setAttribute('aria-label', p.about);
    const send = (type, e) => { const c = $(p.pad), r = n.getBoundingClientRect(), q = c.getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)); c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: e.pointerId, pointerType: 'touch', isPrimary: e.isPrimary, clientX: q.left + x * q.width, clientY: q.top + y * q.height })); const d = dots.get(e.pointerId); if (d) d.style.cssText = `left:${x * 100}%;top:${y * 100}%`; };
    n.onpointerdown = e => { n.setPointerCapture(e.pointerId); dots.set(e.pointerId, put(n, el('i'))); send('pointerdown', e); }; n.onpointermove = e => { if (dots.has(e.pointerId)) send('pointermove', e); }; n.onpointerup = n.onpointercancel = e => { const d = dots.get(e.pointerId); if (!d) return; send(e.type, e); d.remove(); dots.delete(e.pointerId); };
  }

  /* ---------- the loom's cloth: each sound is a lane across time ---------- */
  function cloth(at) {
    const rule = $('#rule'), l = put(at, el('label', 'Position', { className: 'wide' })), t = put(l, el('output')), n = put(l, el('input', undefined, { type: 'range', min: 0, max: 1000 })); let down = false;
    const across = (src, u, type, more) => { const q = src.getBoundingClientRect(); return new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, clientX: q.left + u * q.width, clientY: q.top + q.height / 2, ...more }); };
    n.oninput = () => { down = true; rule.dispatchEvent(across(rule, n.value / 1000, 'pointerdown')); rule.dispatchEvent(across(rule, 0, 'pointerup')); t.textContent = $('#clock').textContent; }; n.onchange = () => { down = false; };
    made.push({ src: rule, dst: n, sync() { t.textContent = $('#clock').textContent; if (!down) n.value = 1000 * (rule.getAttribute('aria-valuenow') || 0) / (rule.getAttribute('aria-valuemax') || 1); } }); made.at(-1).sync();
    for (const r of $('#lanes').querySelectorAll('.row')) {
      if (r.dataset.k === 'pic') continue; const b = r.querySelector('.band'), lab = r.querySelector('.lab'), pic = b.querySelector('canvas'), d = put(at, el('div', undefined, { className: 'lane' })), name = put(d, el('button', undefined, { className: 'lab', onclick: () => { lab.click(); tick(); } })), band = put(d, el('div', undefined, { className: 'band' })), c = put(band, el('canvas')), box1 = put(band, el('u')), now = put(band, el('i')), g = c.getContext('2d');
      c.onclick = e => { const q = c.getBoundingClientRect(); pic.dispatchEvent(across(b, (e.clientX - q.left) / q.width, 'click')); tick(); }; name.append(el('b'), el('small'));
      const cuts = [...b.querySelectorAll('.cut')].map(k => { const n = put(band, el('button', undefined, { className: 'cut' })), at1 = e => { const q = band.getBoundingClientRect(); return (e.clientX - q.left) / q.width; }, send = (type, e) => k.dispatchEvent(across(b, at1(e), type)); n.onpointerdown = e => { n.setPointerCapture(e.pointerId); send('pointerdown', e); n.onpointermove = x => { send('pointermove', x); setTimeout(show, 30); }; }; n.onpointerup = n.onpointercancel = e => { n.onpointermove = null; send('pointerup', e); }; n.onkeydown = e => { if (/^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); k.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, bubbles: true, cancelable: true })); setTimeout(show, 30); } }; return [k, n]; });
      const show = () => { name.children[0].textContent = lab.querySelector('b').textContent; name.children[1].textContent = lab.querySelector('small').textContent; name.setAttribute('aria-pressed', r.classList.contains('sel')); d.classList.toggle('off', r.classList.contains('off')); if (pic.width && pic.height) { if (c.width !== pic.width || c.height !== pic.height) { c.width = pic.width; c.height = pic.height; } g.drawImage(pic, 0, 0); } const u = b.querySelector('u'); box1.hidden = u.hidden; box1.style.left = u.style.left; box1.style.right = u.style.right; now.style.left = b.querySelector('i').style.left; for (const [k, n] of cuts) { n.style.left = k.style.left; n.setAttribute('aria-label', k.getAttribute('aria-label')); } };
      made.push({ src: r, dst: name, sync: show }); show();
    }
  }

  /* ---------- keeping up ---------- */
  function build() {
    const at = made.findIndex(m => m.dst === document.activeElement), kind = at >= 0 && made[at].dst.tagName, page = box.closest('.pan > div'), top = page?.scrollTop; made = []; box.textContent = ''; for (const p of PLANS[id]) part(p); seen = scan();
    if (at >= 0 && made[at]?.dst.tagName === kind) made[at].dst.focus({ preventScroll: true }); if (page) page.scrollTop = top;
  }
  function tick() {
    if (!id) return; if (!doc || doc !== hub.desk(id)) { doc = hub.desk(id); if (!doc?.querySelector(PLANS[id].find(p => p.of).of[0])) { doc = null; return; } seen = []; }
    const now = scan(); if (now.length !== seen.length || now.some((n, i) => n !== seen[i])) { if (held) return; build(); } else for (const m of made) m.sync();
    const t = $('#toast'), word = t && !t.hidden ? t.textContent : ''; if (word && word !== told) say(word); told = word;
  }
  addEventListener('pointerdown', e => { held = box.contains(e.target); }, true); for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { held = false; }, true);
  return { show(i) { if (i === id) return tick(); id = i && PLANS[i] ? i : null; doc = null; made = []; seen = []; box.textContent = ''; box.hidden = !id; if (id) { box.append(el('p', 'Bringing its controls over…')); tick(); } }, tick, get on() { return id; } };
};
self.Desk.PLANS = PLANS;
document.head.append(el('style', `.desk h3{margin:14px 0 7px;font-size:14px;font-weight:500;opacity:.75}.desk p{margin:8px 0;font-size:14px;line-height:1.35;opacity:.85;font-weight:400}.desk .chips{margin-top:8px}.desk .chips+.chips{margin-top:14px}.desk button small{display:block;font-size:12.5px;font-weight:400;opacity:.8}.desk .chips button.lit:not([aria-pressed=true]){border-color:var(--ink);box-shadow:inset 0 -3px var(--ink)}.desk button:disabled{opacity:.4}
.desk .chips select{min-height:38px;padding:0 8px;font-size:14.5px;max-width:100%}.desk .chips input[type=text]{flex:1 1 100%;min-width:0;min-height:40px;padding:0 11px}.desk input[type=text],.desk input[type=number],.desk textarea{font:inherit;font-size:16px;color:inherit;background:none;border:1.5px solid var(--line);border-radius:8px}.desk textarea{width:100%;padding:9px;font-size:13px;line-height:1.5;font-family:ui-monospace,Menlo,Consolas,monospace;resize:vertical;margin-top:8px}@media(pointer:coarse){.desk textarea{font-size:16px}}
.desk .wide{display:grid;grid-template-columns:1fr auto;align-items:baseline;gap:0 10px;font-size:14.5px;margin-top:9px}.desk .wide input{grid-column:1/-1;width:100%;height:34px}.desk output{font-variant-numeric:tabular-nums;opacity:.8}.desk .exact{display:grid;grid-template-columns:1fr 74px auto;align-items:center;gap:0 7px;font-size:14.5px;margin-top:10px}.desk .exact input[type=number]{width:100%;min-height:36px;padding:0 6px;text-align:right;appearance:textfield;-moz-appearance:textfield}.desk .exact span{min-width:22px;opacity:.8}.desk .exact input[type=range]{grid-column:1/-1;width:100%;height:34px}
.desk details{border-top:1.5px solid var(--line);margin-top:14px}.desk summary{min-height:44px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-weight:500}.desk summary::-webkit-details-marker{display:none}.desk summary::after{content:"+";font-size:21px}.desk details[open]>summary::after{content:"\\2013"}.desk details>div>:first-child{margin-top:0}.desk progress{width:100%}
.desk .pad{position:relative;height:132px;border:1.5px solid var(--line);border-radius:8px;touch-action:none;cursor:grab;overflow:hidden;background:linear-gradient(var(--line),var(--line)) center/100% 1px no-repeat,linear-gradient(var(--line),var(--line)) center/1px 100% no-repeat}.desk .pad:active{cursor:grabbing}.desk .pad span{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:0 22px;font-size:14px;line-height:1.35;pointer-events:none;background:radial-gradient(#0b0a16 45%,#0b0a1600)}.desk .pad:has(i) span{opacity:0}.desk .pad i{position:absolute;width:44px;height:44px;margin:-22px;border-radius:50%;background:var(--ink);opacity:.9;pointer-events:none}
.desk .lane{margin-top:8px}.desk .lane .lab{border:0;padding:0;min-height:34px;width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;text-align:left;background:none!important;color:inherit!important}.desk .lane .lab b{font-weight:500;border-bottom:2px solid transparent}.desk .lane .lab[aria-pressed=true] b{border-color:currentColor}.desk .lane.off{opacity:.45}.desk .band{position:relative;height:34px}.desk .band canvas{position:absolute;inset:0;width:100%;height:100%;border-radius:4px;cursor:pointer}.desk .band u{position:absolute;top:0;bottom:0;border:2.5px solid #fff;border-radius:4px;pointer-events:none}.desk .band>i{position:absolute;top:-3px;bottom:-3px;width:2px;background:#fff;pointer-events:none}.desk .cut{position:absolute;top:0;bottom:0;width:26px;min-height:0;margin-left:-13px;border:0;padding:0;cursor:ew-resize;touch-action:none}.desk .cut::before{content:"";position:absolute;left:10px;top:0;bottom:0;width:6px;background:#fff;border:1px solid #000;border-radius:2px}.desk [hidden]{display:none!important}`));
}
