/* Runs first inside each of the apps when they sit in the shared page.
   It lets the page pause an app completely, and passes its recordings and saves up to the page.
   Opened on its own, an app ignores this file and works as it always did. */
(() => {
  let hub; try { hub = parent !== self && parent.hub; } catch (e) {}
  const me = document.currentScript.dataset.app; if (!hub || !me) return;
  /* the studio's own look, over each instrument's (studio/skins.css) */
  document.documentElement.dataset.app = me; if (/^(equations|frequencies|critical|loom|visuals)$/.test(me)) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('studio/skins.css', document.currentScript.src).href; document.head.append(l); }
  let off = false, hush = false, slow = false, level = 1; const real = {};

  /* the sound: every context plays through one gain, so switching fades instead of clicking */
  const Base = self.AudioContext || self.webkitAudioContext, ctxs = new Set();
  if (Base) {
    const dest = Object.getOwnPropertyDescriptor((self.BaseAudioContext || Base).prototype, 'destination').get;
    self.AudioContext = self.webkitAudioContext = class AudioContext extends Base {
      constructor(...a) { super(...a); this._want = true; this._out = this.createGain(); this._out.connect(dest.call(this)); ctxs.add(this); }
      get destination() { return this._out || dest.call(this); }
      resume() { this._want = true; return off || hush ? Promise.resolve() : super.resume(); }
      suspend() { this._want = false; return super.suspend(); }
      close() { ctxs.delete(this); return super.close(); }
      _fade(v, s) { const g = this._out.gain, t = this.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(v, t + s); }
      _halt() { return super.suspend(); }
      _wake() { return super.resume(); }
    };
  }

  /* the picture: no frames are drawn while another app is on screen */
  const raf = self.requestAnimationFrame.bind(self); let held = [], hid = -1;
  self.requestAnimationFrame = f => { if (!off) return raf(f); held.push([--hid, f]); return hid; };
  const caf = self.cancelAnimationFrame.bind(self); self.cancelAnimationFrame = i => { if (i < 0) held = held.filter(h => h[0] !== i); else caf(i); };

  /* an app that is only being listened to keeps thinking, so its music goes on, but draws nothing */
  for (const G of [self.WebGL2RenderingContext, self.WebGLRenderingContext]) if (G) for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) { const was = G.prototype[k]; if (was) G.prototype[k] = function (...a) { if (!slow) return was.apply(this, a); }; }

  /* an app that is put aside believes its tab is hidden, which all four already handle */
  const hd = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get, vs = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState').get;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => off || hd.call(document) });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => off ? 'hidden' : vs.call(document) });
  document.addEventListener('play', e => { if (off) e.target.pause(); }, true);
  const locks = new Set(), wl = navigator.wakeLock;
  if (wl) { const ask = wl.request.bind(wl); try { wl.request = async t => { const l = await ask(t); if (off) { l.release(); throw Error('aside'); } locks.add(l); l.addEventListener('release', () => locks.delete(l)); return l; }; } catch (e) {} }

  /* finished recordings: each app makes a link to its film the moment it is ready */
  const link = URL.createObjectURL.bind(URL);
  URL.createObjectURL = b => { try { if (b instanceof Blob && /^video\//.test(b.type) && b.size > 2000) hub.take(me, b); } catch (e) {} return link(b); };

  /* how big the film being recorded is so far: { text, state }, or null when nothing is being recorded */
  const MR = self.MediaRecorder; let film = null;
  if (MR) self.MediaRecorder = class MediaRecorder extends MR {
    constructor(s, o) {
      /* a whole frame every two seconds: the film arrives in even pieces, so its size is known early, and it scrubs better */
      super(s, s.getVideoTracks().length ? { ...o, videoKeyFrameIntervalDuration: 2000 } : o); if (!s.getVideoTracks().length) return; let mine = null;
      this.addEventListener('start', () => { const t = performance.now(); film = mine = { bytes: 0, from: t, last: t }; });
      this.addEventListener('dataavailable', e => { if (mine && e.data.size) { mine.bytes += e.data.size; mine.last = performance.now(); } });
      this.addEventListener('stop', () => { if (film === mine) film = null; });
    }
  };
  self.filmSize = bytes => bytes !== undefined ? hub.film.words(bytes) : film && hub.film.words(hub.film.guess(film, performance.now()));

  /* saving, the account and its saved pieces belong to the page, so ask the page for them */
  const claude = { use: n => hub.use(n), hot: { snapshot: f => hub.snapshot(me, f), ready: f => { f(hub.kept(me)); } } };
  try { Object.defineProperty(self, 'claude', { configurable: true, get: () => claude, set() {} }); } catch (e) { try { self.claude = claude; } catch (_) {} }

  const recBtn = () => document.querySelector('#rec[aria-pressed=true],#recb[aria-pressed=true]');
  const tell = () => document.dispatchEvent(new Event('visibilitychange'));
  real.recording = () => !!recBtn();
  real.stop = () => { const b = recBtn(); if (b) { b.click(); b.setAttribute('aria-pressed', false); } };
  real.picture = p => { if (self.setPicture) self.setPicture(p); };
  let turn = 0;
  real.pause = () => {
    slow = false; if (off) return; off = true; const n = ++turn;
    for (const v of document.querySelectorAll('video')) v.pause();
    for (const c of ctxs) { c._was = c._want; if (c.state === 'running') c._fade(0, .09); }
    for (const l of locks) l.release().catch(() => {});
    setTimeout(() => { if (n !== turn) return; const was = [...ctxs].map(c => [c, c._was]); tell(); for (const [c, w] of was) { c._want = w; c._halt().catch(() => {}); } }, 120);
  };
  const wake = quiet => {
    const was = slow; slow = quiet; if (!off) { if (was !== quiet) for (const c of ctxs) c._fade(quiet ? level : 1, .15); if (was && !quiet) dispatchEvent(new Event('seen')); return; } off = hush = false; const n = ++turn;
    for (const c of ctxs) { if (c._want) c._wake().catch(() => {}); c._fade(quiet ? level : 1, .15); }
    tell(); const q = held; held = []; for (const [, f] of q) raf(f); if (!quiet) dispatchEvent(new Event('seen'));
  };
  real.play = () => wake(false);
  /* heard but not seen, for the Stage and the picture pages: the music plays on and the picture waits */
  real.hear = () => wake(true);
  /* how loud it is while another page listens to it. On its own tab it is always as loud as it was made */
  real.level = v => { level = Math.min(1, Math.max(0, v)); if (slow && !off) for (const c of ctxs) c._fade(level, .05); };
  /* the whole sound as a few words, to keep with a scene and bring back: each page says what that is */
  real.kept = () => { try { return self.kept?.get() || ''; } catch (e) { return ''; } }; real.keep = s => { try { self.kept?.set(s); } catch (e) {} };
  const newest = () => [...ctxs].filter(c => c._want && c.state !== 'closed').pop();
  real.started = () => !off && [...ctxs].some(c => c._want && c.state === 'running');
  real.start = () => { const g = document.querySelector('#gate'), b = document.querySelector('#go'); if (g && b && !g.hidden && g.getClientRects().length) b.click(); };
  /* the newest sound from this app, both ears, for another page to draw or record */
  const ears = c => { if (!c._ears) { const g = c.createGain(), s = c.createChannelSplitter(2); g.channelCount = 2; g.channelCountMode = 'explicit'; c._out.connect(g); g.connect(s); c._ears = [0, 1].map(i => { const a = c.createAnalyser(); a.fftSize = 4096; s.connect(a, i); return a; }); } return c._ears; };
  real.tap = () => ({
    read(l, r) { const c = newest(); if (!c || c.state !== 'running') return 0; const [a, b] = ears(c); a.getFloatTimeDomainData(l); b.getFloatTimeDomainData(r); return c.sampleRate; },
    stream() { const c = newest(); if (!c) return null; if (!c._send) { c._send = c.createMediaStreamDestination(); c._out.connect(c._send); } return c._send.stream; },
  });
  real.sound = on => { hush = !on; for (const c of ctxs) on ? c._want && !off && c._wake().catch(() => {}) : c._halt().catch(() => {}); };
  addEventListener('pointerdown', () => hub.touched(), true);
  addEventListener('keydown', () => hub.touched(), true);
  addEventListener('DOMContentLoaded', () => { hub.joined(me, real); new MutationObserver(() => hub.look()).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['hidden', 'class'] }); });
})();
