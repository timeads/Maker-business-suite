/* The sound side every picture page shares, so each one offers exactly the same
   sounds, knobs and effects. What a person picks here is kept once for all of
   them: the sound follows from one picture to the next.

     const snd = Sounds({ from, file, button, panel, hub, say, stop, started, first, faced });
     snd.listen(id);  snd.read(L, R);  snd.stream();  snd.fits('motor');  snd.watch(dt, quiet);

   `id` is `own:<style>` (signals.js), `file`, or `m:<id>` for a sound machine in
   the studio. `fits` is the sound a look goes best with: it plays until a person
   picks one themselves. */
{
const KEY = 'unwell-sound', START = { speed: 50, density: 70, drive: 30, dirt: 30, space: 25, tone: 80, chop: 0, volume: 85 }, NAMES = { speed: 'Speed', density: 'Busyness', drive: 'Drive', dirt: 'Dirt', space: 'Room', tone: 'Brightness', chop: 'Chopping', volume: 'Volume' }, seed = () => 1 + Math.floor(Math.random() * 1e9);
const el = (tag, text, more) => Object.assign(document.createElement(tag), text === undefined ? {} : { textContent: text }, more);

/* a club track can be cut up as it plays. The stutter ones already are */
const choppy = id => { const s = Signals.STYLES[id]; return !!s?.bus && s.in !== 'stutter'; };

self.Sounds = ({ from, file, button, panel, hub, say, stop, started, first, faced }) => {
  const { STYLES, FX, SHELVES } = Signals, onShelf = g => Object.keys(STYLES).filter(k => STYLES[k].in === g), P = Player(), S = { chosen: '', recipe: '', seed: 7, ...START }, machines = () => hub?.sounds || []; let src = 'own:' + first, live = false, tap = null, node = null, buf = null, name = '', still = 0, paused = false;
  /* a clip that was written for someone isn't on any shelf to begin with: it comes along as its recipe */
  const learn = r => (r && self.Recipe ? Recipe.learn(r) : ''), written = id => (STYLES[id]?.in === 'clips' ? STYLES[id].recipe : '');
  const recall = () => { try { const o = JSON.parse(localStorage.getItem(KEY)); if (o) for (const k in S) if (typeof o[k] === typeof S[k]) S[k] = o[k]; } catch (e) {} learn(S.recipe); if (S.chosen && !STYLES[S.chosen]) S.chosen = ''; if (S.chosen) src = 'own:' + S.chosen; }, keep = () => { S.recipe = written(S.chosen); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }; recall();
  const knobs = () => ({ speed: 2 ** ((S.speed - 50) / 50), density: S.density / 100, drive: S.drive / 100, dirt: S.dirt / 100, space: S.space / 100, tone: S.tone / 100, chop: S.chop / 100 }), turn = () => { if (P.engine) Object.assign(P.engine.knobs, knobs()); if (P.out) P.out.gain.value = S.volume / 100; if (src.startsWith('m:')) hub?.level?.(src.slice(2), S.volume / 100); }, own = () => src.startsWith('own:'), machine = () => machines().find(m => 'm:' + m.id === src);
  const hush = () => { P.stop(); if (node) { try { node.stop(); } catch (e) {} node = null; } hold(false); }, begin = () => { P.play(Signals({ style: src.slice(4), seed: S.seed, rate: P.ac.sampleRate, knobs: knobs() })); turn(); };

  /* ---------- the panel ---------- */
  const place = el('div', undefined, { className: 'desk', hidden: true }), desk = self.Desk && hub?.desk ? Desk({ box: place, hub, say }) : null;
  const about = el('p'), pads = el('div', undefined, { className: 'row' }), knob = el('div', undefined, { className: 'knobs' }), rest = el('div', undefined, { className: 'row' }), again = el('button', 'Write a new one'), other = el('button', 'Try another sound'), reset = el('button', 'Reset the knobs'), over = el('button'), stut = el('button', 'Stutter'); pads.setAttribute('role', 'group'); pads.setAttribute('aria-label', 'Effects');
  const hold = on => { on = !!(on && P.engine); stut.setAttribute('aria-pressed', on); P.engine?.hold(on); };
  for (const k in FX) pads.append(el('button', FX[k].name, { onclick: () => P.engine?.fx(k) })); stut.onclick = () => hold(stut.getAttribute('aria-pressed') !== 'true'); pads.append(stut);
  const slides = {}; for (const k in START) { const l = el('label'), i = el('input', undefined, { type: 'range', min: 0, max: 100 }); i.oninput = () => { S[k] = +i.value; turn(); keep(); }; l.append(NAMES[k], i); knob.append(l); slides[k] = [l, i]; }
  again.onclick = () => { S.seed = seed(); keep(); stop(src); hold(false); begin(); }; reset.onclick = () => { Object.assign(S, START); turn(); keep(); face(); }; setInterval(() => { if (desk?.on && !document.hidden && place.offsetParent) desk.tick(); }, 200); over.onclick = () => { const m = machine(); if (m) hub.go(m.id); }; other.onclick = () => { const l = Object.keys(STYLES).filter(k => 'own:' + k !== src); api.pick('own:' + l[Math.floor(Math.random() * l.length)]); }; rest.append(again, other, reset, over); panel.append(about, place, pads, knob, rest);
  if (button) button.setAttribute('aria-expanded', false), button.onclick = () => { panel.hidden = !panel.hidden; button.setAttribute('aria-expanded', !panel.hidden); };
  function face() {
    const m = machine(), o = own(); from.innerHTML = ''; const group = (t, l) => { if (!l.length) return; const g = el('optgroup', undefined, { label: t }); for (const [v, n] of l) g.append(el('option', n, { value: v })); from.append(g); };
    for (const g in SHELVES) group(SHELVES[g], onShelf(g).map(k => ['own:' + k, STYLES[k].name])); group('Sound machines', machines().map(m => ['m:' + m.id, m.name])); if (buf) group('Your file', [['file', name]]); from.value = src;
    about.textContent = o ? STYLES[src.slice(4)].about + '.' : m ? `${m.name} has its own knobs, on its own tab. It keeps playing while you are there.` : `Playing ${name}.`; pads.hidden = again.hidden = !o; over.hidden = !m; over.textContent = m ? 'Open ' + m.name : ''; reset.hidden = !!m; knob.hidden = !!m && !hub.level; if (desk) { about.hidden = !!m; desk.show(m ? m.id : null); } for (const k in slides) { slides[k][0].hidden = (!o && k !== 'volume') || (k === 'chop' && !(o && choppy(src.slice(4)))); slides[k][1].value = S[k]; } faced?.();
  }

  /* ---------- playing ---------- */
  const api = {
    P, get src() { return src; }, get name() { return machine()?.name || 'It'; }, get tapped() { return !!tap; },
    async listen(id, ask = true, tune = '') {
      stop(id); paused = false; src = id; tap = null; still = 0; live = true; started();
      if (id.startsWith('m:')) { hush(); face(); const m = machine(); say('Opening ' + m.name + '…', 0); try { const t = ask ? await hub.listen(m.id) : hub.earTap(); if (src === id) { tap = t; if (tune) hub.keep?.(m.id, tune); turn(); } say(''); } catch (e) { say('That one didn’t open. Try it from its own tab first.'); } }
      else { if (hub?.listen) hub.listen(null); P.wake(); hush(); if (own()) begin(); else if (buf) { node = P.ac.createBufferSource(); node.buffer = buf; node.loop = true; node.connect(P.out); node.start(); turn(); } }
      face();
    },
    /** The sound this look goes with, unless a person has picked one. */
    fits(style) { if (S.chosen || !own() || src === 'own:' + style) return; if (live) api.listen('own:' + style); else { src = 'own:' + style; face(); } },
    read(L, R) { const sr = (tap || P).read(L, R); if (tap || !own()) Signals.heard = null; else P.tell(); if (!sr) { L.fill(0); R.fill(0); } return sr || 44100; },
    stream: () => (tap ? tap.stream() : P.stream()),
    /** Holds everything where it is, and picks it up again. */
    get paused() { return paused; },
    pause(on) { if (!live || on === paused) return; if (!on && src.startsWith('m:')) return api.listen(src); paused = on; if (on) { hold(false); if (tap) { tap = null; hub.listen(null); } P.ac?.suspend(); } else P.ac?.resume(); },
    /** The whole sound as a few numbers, to keep with a picture and bring back. How loud it is stays the person's own; a file can't be kept. */
    get state() { const { chosen, volume, recipe, ...o } = S; const m = machine(), tune = m && tap && hub.kept ? hub.kept(m.id) : ''; return { ...o, src: src === 'file' ? 'own:' + (S.chosen || first) : src, ...(written(own() ? src.slice(4) : S.chosen) ? { recipe: written(own() ? src.slice(4) : S.chosen) } : {}), ...(tune && tune.length < 30000 ? { tune } : {}) }; },
    set state(o) { let id = String(o.src); const clip = learn(o.recipe); if (clip) id = 'own:' + clip; if (!(id.startsWith('own:') ? STYLES[id.slice(4)] : machines().some(m => 'm:' + m.id === id))) id = 'own:' + first; const same = id === src && o.seed === S.seed; if (!('chop' in o)) S.chop = 0; for (const k in S) if (k !== 'chosen' && k !== 'recipe' && k !== 'volume' && Number.isFinite(o[k])) S[k] = o[k]; if (id.startsWith('own:')) S.chosen = id.slice(4); keep(); const tune = id.startsWith('m:') && typeof o.tune === 'string' ? o.tune : ''; if (!live) { src = id; face(); if (tune) api.listen(id, true, tune); } else if (same && !paused) { if (tune) hub.keep?.(id.slice(2), tune); turn(); face(); } else api.listen(id, true, tune); },
    get kinds() { return [...Object.keys(SHELVES).flatMap(g => onShelf(g).map(k => ['own:' + k, STYLES[k].name, g])), ...machines().map(m => ['m:' + m.id, m.name]), ...(buf ? [['file', name]] : [])]; },
    pick(id) { from.value = id; if (from.value !== id) { face(); from.value = id; } from.onchange(); },
    /** Says so when a sound machine has gone quiet. */
    watch(dt, quiet) { if (!tap) return; still = quiet > 1 ? still + dt : 0; if (still > 3) { still = -12; say(`${api.name} is quiet right now. Open its tab and press play there.`); } },
    /** The studio may already be listening to a machine the person came from. */
    follow() { if (paused) return; const e = hub?.ear || null; if (e && src !== 'm:' + e) { hush(); api.listen('m:' + e, false); } },
    /** The buttons on the opening screen. */
    gate(go, box) { go.onclick = () => api.listen(src); if (machines().length) box.append(el('span', 'Or listen to')); for (const m of machines()) box.append(el('button', m.name, { onclick: () => api.listen('m:' + m.id) })); },
  };
  from.onchange = () => { const id = from.value; if (id.startsWith('own:')) { S.chosen = id.slice(4); keep(); } api.listen(id); };
  file.onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if (f.size > 150e6) return say('That file is too big. Try one under 150 MB.'); P.wake(); say('Reading ' + f.name + '…', 0); try { buf = await P.ac.decodeAudioData(await f.arrayBuffer()); name = f.name.replace(/\.\w+$/, '').slice(0, 40); say(''); api.listen('file'); } catch (x) { say('That file couldn’t be read as sound. Try an MP3, WAV or M4A.'); } };
  /* put aside, it stops; back on screen, it takes up what was picked on another picture meanwhile */
  document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(); P.ac?.suspend(); return; } const was = src, tune = S.seed; if (own()) recall(); turn(); face(); if (!P.ac) return; if (!paused) P.ac.resume(); if (live && own() && (was !== src || tune !== S.seed)) { hush(); begin(); } });
  face(); return api;
};
document.head.append(el('style', '.sound{border-top:2px solid var(--ink);max-height:46vh;overflow-y:auto}.sound>p{margin:0;padding:10px 14px 2px;font-weight:500}.sound .row{display:flex;flex-wrap:wrap;gap:8px;padding:8px 12px;overflow:visible}.sound .knobs{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:0 24px;padding:0 14px 4px;max-height:none}.sound .knobs label{display:grid;grid-template-columns:92px 1fr;align-items:center;gap:10px}.sound [hidden],.sound[hidden]{display:none!important}'));
}
