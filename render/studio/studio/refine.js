/* Turns a page's plain controls into the studio's panel, without the page knowing.
   The controls stay the same elements, so whatever a page has hung on them still works.

     Refine.dock({ sections: [['Look', ['looks']], …], foot: ['rec', 'new', 'hide'], at: { speed: 50 } });
     Refine.watch(root, at)      // sliders, icons and folding sections only, for a page with its own layout

   `at`: where each slider started, by its data-k, its id without "s-", or its words. */
self.Refine = (() => {
const el = (t, text, more) => { const e = document.createElement(t); if (text !== undefined) e.textContent = text; return Object.assign(e, more); }, $ = i => document.getElementById(i), art = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${Icons.art[n]}</svg>`;
const SOUND = { Speed: 50, Busyness: 70, Drive: 30, Dirt: 30, Room: 25, Brightness: 80, Volume: 85 }, KEY = 'unwell-folds'; let folds = {}; try { folds = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {} const page = location.pathname.split('/').slice(-2).join('/');
const remember = (k, v) => { folds[page + k] = v; try { localStorage.setItem(KEY, JSON.stringify(folds)); } catch (e) {} };

/* ---------- sliders ---------- */
const all = new Set(); let starts = () => undefined;
const name = i => i.closest('.sli')?.querySelector('.nm')?.textContent.trim() || '';
const start = i => { if (i.closest('.sound')) return SOUND[name(i)]; const v = starts(i, name(i)); return Number.isFinite(v) ? v : i.dataset.at === undefined ? undefined : +i.dataset.at; };
function slider(i) {
  const l = i.closest('label'); if (!l || l.classList.contains('sli') || i.dataset.rf || l.classList.contains('fld') || l.classList.contains('wide')) return; i.dataset.rf = 1; const words = [...l.childNodes].filter(n => n.nodeType === 3 || (n.nodeType === 1 && n.tagName === 'SPAN' && !n.contains(i))), nm = el('span', words.map(n => n.textContent).join('').trim(), { className: 'nm' }), va = el('output', '', { className: 'va' }), bk = el('button', undefined, { className: 'bk', type: 'button', innerHTML: art('rotate-ccw'), title: 'Put it back' }); bk.setAttribute('aria-label', `Put ${nm.textContent} back`);
  for (const n of words) n.remove(); l.classList.add('sli'); l.prepend(nm, va, bk); bk.onclick = e => { e.preventDefault(); e.stopPropagation(); back(i); }; all.add(i); read(i, true);
}
const back = i => { const s = start(i); if (s !== undefined && +i.value !== s) { i.value = s; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); } else if (s === undefined && i.ondblclick) i.ondblclick(); read(i, true); };
function read(i, force) {
  if (!force && i._v === i.value) return; i._v = i.value; const l = i.closest('.sli'), mid = l.classList.contains('mid'), v = mid ? (+i.value - 50) * 2 : +i.value, s = start(i) ?? (mid ? 50 : undefined); l.querySelector('.va').textContent = (mid && v > 0 ? '+' : '') + (Number.isInteger(v) ? v : +v.toFixed(1)); l.classList.toggle('moved', s !== undefined ? Math.abs(+i.value - s) > .01 : !!i.ondblclick); l.querySelector('.bk').style.visibility = s === undefined && !i.ondblclick ? 'hidden' : '';
}
/* a page moves its own sliders too, and says nothing about it */
setInterval(() => { if (document.hidden) return; for (const i of all) if (!i.isConnected) all.delete(i); else if (i.offsetParent) read(i); for (const f of eyes) f(); }, 160); const eyes = new Set();

/* ---------- a picture beside the words ---------- */
const drawn = {};
/* the kinds of isometric shape show one of themselves */
function small(type) { if (drawn[type]) return drawn[type]; const c = el('canvas', undefined, { width: 66, height: 66 }), g = c.getContext('2d'), seeds = { all: 4, notched: 12, steps: 3, profile: 9, stack: 6, terraces: 2, arch: 5, curved: 8, round: 1, caps: 7, parts: 15 }, { tris: T, lines: L, box } = Forms.mesh(Forms.make({ type, size: 3, ramps: 0, dice: Cast.dice(seeds[type] * 131) })), P = (x, y, z) => [(x - z) * .866, (x + z) * .5 - y], t = [], b = [9e9, 9e9, -9e9, -9e9]; for (let i = 0; i < T.length; i += 33) { const n = T.slice(i + 3, i + 6); if (n[0] + n[1] + n[2] < 1e-4) continue; const p = [0, 11, 22].map(k => P(T[i + k], T[i + k + 1], T[i + k + 2])); for (const [x, y] of p) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } t.push([[0, 11, 22].reduce((s, k) => s + T[i + k] + T[i + k + 1] + T[i + k + 2], 0), p, .34 + .5 * Math.max(0, n[1]) + .26 * Math.max(0, n[0])]); } const k = 60 / Math.max(b[2] - b[0], b[3] - b[1]), ox = 33 - (b[0] + b[2]) / 2 * k, oy = 33 - (b[1] + b[3]) / 2 * k; for (const [, p, v] of t.sort((a, b) => a[0] - b[0])) { g.fillStyle = g.strokeStyle = `rgb(${v * 255},${v * 255},${v * 262})`; g.lineWidth = .8; g.beginPath(); p.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * k + ox, y * k + oy)); g.closePath(); g.fill(); g.stroke(); } return (drawn[type] = c.toDataURL()); }
function icon(b) { if (b.dataset.ri || b.closest('h3,.sli,.rh,#scenes,#hist,.sc,.sets,.sws')) return; const w = b.firstChild; if (!w || w.nodeType !== 3) return; const t = w.textContent.trim(), form = self.Forms && Object.entries(Forms.TYPES).find(x => x[1] === t); b.dataset.ri = 1; if (form && self.Cast) { try { b.prepend(el('img', undefined, { className: 'pic', alt: '', src: small(form[0]) })); } catch (e) {} } else if (Icons.of[t]) b.insertAdjacentHTML('afterbegin', art(Icons.of[t])); }

/* ---------- sections that fold ---------- */
function fold(h) {
  if (!h.classList.contains('fd')) { const b = el('button', h.textContent, { type: 'button' }); b.insertAdjacentHTML('beforeend', art('chevron-down')); h.textContent = ''; h.append(b); h.classList.add('fd'); h.dataset.t = b.textContent; b.onclick = () => { remember('/' + h.dataset.t, b.getAttribute('aria-expanded') !== 'true'); shut(h); }; } shut(h);
}
function shut(h) { const on = folds[page + '/' + h.dataset.t] ?? h.dataset.open !== 'no'; h.firstChild.setAttribute('aria-expanded', on); for (let n = h.nextElementSibling; n && n.tagName !== 'H3' && n.firstElementChild?.tagName !== 'H3'; n = n.nextElementSibling) n.toggleAttribute('data-fd', !on); }

/** Looks after everything in `root`, now and whenever the page changes it. */
function watch(root, at, { folding = true } = {}) {
  if (at) starts = typeof at === 'function' ? at : (i, n) => at[i.dataset.k] ?? at[i.id.replace(/^s-/, '')] ?? at[n]; document.body.classList.add('rd');
  const go = () => { for (const i of root.querySelectorAll('input[type=range]')) slider(i); for (const b of root.querySelectorAll('button,label.b')) icon(b); if (folding) for (const h of root.querySelectorAll('h3')) fold(h); };
  let due = false; new MutationObserver(() => { if (due) return; due = true; queueMicrotask(() => { due = false; go(); }); }).observe(root, { childList: true, subtree: true }); go();
}

/** A list of color sets as swatches, in front of the page's own menu of them. */
function swatches(sel, sets) {
  const box = el('div', undefined, { className: 'sets' }), nm = el('p', '', { className: 'setn' }); nm.style.margin = 0; let had = ''; const l = sel.closest('label') || sel; l.before(box, nm); l.hidden = true; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Color');
  const face = () => { const k = [...sel.options].map(o => o.value).join(); if (k !== had) { had = k; box.textContent = ''; for (const o of sel.options) { const c = sets(o.value), b = el('button', undefined, { type: 'button', title: o.textContent, onclick: () => { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); face(); } }); b.setAttribute('aria-label', o.textContent); b.dataset.v = o.value; if (c) for (const x of c.slice(0, 5)) b.append(el('i', undefined, { style: `background:${x}` })); else { b.textContent = 'Mix'; b.style.cssText = 'align-items:center;justify-content:center;font-size:13px'; } box.append(b); } } for (const b of box.children) { const on = b.dataset.v === sel.value; if ((b.getAttribute('aria-pressed') === 'true') !== on || !b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', on); } nm.textContent = sel.selectedOptions[0]?.textContent || ''; }; eyes.add(face); face();
}

function dock({ sections, foot = ['rec', 'new', 'hide'], at, title = 'Edit' }) {
  const bar = $('bar'), head = el('header', undefined, { className: 'rh' }), body = el('div', undefined, { className: 'rs' }), end = el('footer', undefined, { className: 'rf' }), reset = el('button', 'Reset all', { className: 'rall', type: 'button' }), away = el('button', undefined, { className: 'rfold', type: 'button', innerHTML: art('panel-right') });
  head.append(el('h2', title), reset, away); document.body.classList.add('rd', 'dock'); const kept = [...bar.children];
  for (const [t, list, o = {}] of sections) { const got = list.map(x => (typeof x === 'string' ? $(x) : x)).filter(Boolean); if (!got.length) continue; const h = el('h3', t), x = el('div', undefined, { className: 'rx' }); if (o.shut) h.dataset.open = 'no'; for (const n of got) { const l = n.matches('select,input') ? n.closest('label') || n : n; x.append(l); } if (o.switches) { const s = el('div', undefined, { className: 'sws' }); for (const i of o.switches) { const b = $(i); if (b) s.append(b); } x.append(s); } body.append(h, x); }
  for (const i of foot) if ($(i)) end.append($(i)); const spare = el('div', undefined, { hidden: true }); for (const k of kept) if (k.isConnected && k.parentElement === bar) spare.append(k); bar.append(head, body, end, spare);
  for (const l of body.querySelectorAll('.rx')) { const t = l.previousElementSibling.textContent; for (const w of l.querySelectorAll('label>span')) if (w.textContent.trim() === t) w.hidden = true; }
  for (const i of ['sound', 'more']) if ($(i)) $(i).hidden = false; reset.onclick = () => { for (const i of [...all]) if (i.isConnected && bar.contains(i)) back(i); };
  const turn = on => { document.body.classList.toggle('away', on); away.setAttribute('aria-expanded', !on); away.setAttribute('aria-label', on ? 'Open the panel' : 'Fold the panel away'); away.title = on ? 'Open' : 'Fold away'; }; away.onclick = () => { const on = !document.body.classList.contains('away'); turn(on); remember('#away', on); }; turn(!!folds[page + '#away']); watch(bar, at);
}
return { dock, watch, swatches, art };
})();
