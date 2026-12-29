/* Makes a film for good: every frame drawn in its own time, however long that takes, so
   none is ever dropped and it is exactly as long as it says. It all happens in the
   browser, and the file always fits where films are sent.

     const blob = await Make({ film, sound, logo, reels, step, stopped });      // null if stopped */
self.Make = (() => {
  const FPS = 30, ROOM = 46 * 1024 * 1024 * 8; let lib;
  const muxer = () => (lib ||= new Promise((ok, no) => { const e = document.createElement('script'); e.src = '../apps/mp4-muxer.js'; e.onload = () => ok(self.Mp4Muxer); e.onerror = () => { lib = null; no(Error('packager')); }; document.head.append(e); }));
  const first = async (X, l) => { for (const o of l) try { if ((await X.isConfigSupported(o)).supported) return o; } catch (e) {} return null; };
  /** What this browser can make, or null. */
  async function kinds(w, h, secs) {
    if (!self.VideoEncoder || !self.AudioEncoder || !self.VideoFrame) return null; const bitrate = Math.round(Math.min(14e6, ROOM / Math.max(1, secs) - 200e3));
    const v = await first(VideoEncoder, ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'vp09.00.40.08'].map(codec => ({ codec, width: w, height: h, bitrate, framerate: FPS, ...(codec[0] === 'a' ? { avc: { format: 'avc' } } : {}) }))), a = await first(AudioEncoder, ['mp4a.40.2', 'opus'].map(codec => ({ codec, sampleRate: Track.RATE, numberOfChannels: 2, bitrate: 192e3 }))); return v && a ? { v, a, anywhere: v.codec[0] === 'a' && a.codec[0] === 'm' } : null;
  }
  async function make({ film, sound, logo, reels, step, stopped = () => false }) {
    const [, W, H] = Takes.SHAPES[film.shape], secs = Takes.length(film), N = Math.round(secs * FPS), K = await kinds(W, H, secs); if (!K) throw Error('browser'); const { Muxer, ArrayBufferTarget } = await muxer();
    const target = new ArrayBufferTarget(), mux = new Muxer({ target, video: { codec: K.v.codec[0] === 'a' ? 'avc' : 'vp9', width: W, height: H }, audio: { codec: K.a.codec === 'opus' ? 'opus' : 'aac', sampleRate: Track.RATE, numberOfChannels: 2 }, fastStart: 'in-memory' }); let bad = null;
    const ve = new VideoEncoder({ output: (c, m) => mux.addVideoChunk(c, m), error: e => (bad = e) }), ae = new AudioEncoder({ output: (c, m) => mux.addAudioChunk(c, m), error: e => (bad = e) }); ve.configure(K.v); ae.configure(K.a);
    const cv = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = cv.getContext('2d', { alpha: false }), show = Show({ film, w: W, h: H, small: false, logo, reels, patient: true });
    /* round again without a seam: the last second turns into the second before the first */
    const turn = film.loop && !film.end.on ? Math.min(FPS, N >> 2) : 0, lead = [], dt = 1 / FPS;
    try {
      const go = await show.start(0, t => sound.hear(t), async (c, n) => { if (stopped()) return; step?.(0, 'Getting ready'); if (n > turn) return; g.globalAlpha = 1; g.drawImage(c, 0, 0, W, H); lead[n] = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', .95)); }, dt); if (!go) return null;
      for (let i = 0; i < N; i++) {
        if (stopped()) return null; if (bad) throw bad; const t = i / FPS, c = await show.picture(t, dt, x => sound.hear(x)); g.globalAlpha = 1; g.drawImage(c, 0, 0, W, H);
        const left = N - i; if (left <= turn && lead[left]) { const b = await createImageBitmap(lead[left]), k = (turn - left + 1) / (turn + 1); g.globalAlpha = k * k * (3 - 2 * k); g.drawImage(b, 0, 0); g.globalAlpha = 1; b.close(); } show.over(g, t);
        const f = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) }); ve.encode(f, { keyFrame: i % 60 === 0 }); f.close(); while (ve.encodeQueueSize > 4 && !bad) await new Promise(ok => setTimeout(ok, 4)); if (i % 3 === 0) { step?.(i / N, 'Making it'); await new Promise(ok => setTimeout(ok)); }
      }
      const all = Math.round(secs * Track.RATE), CHUNK = 4800; for (let a = 0; a < all; a += CHUNK) { const n = Math.min(CHUNK, all - a), [l, r] = sound.part(a, n), data = new Float32Array(n * 2); data.set(l); data.set(r, n); const d = new AudioData({ format: 'f32-planar', sampleRate: Track.RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(a / Track.RATE * 1e6), data }); ae.encode(d); d.close(); }
      step?.(1, 'Finishing'); await ve.flush(); await ae.flush(); if (bad) throw bad; mux.finalize(); return Object.assign(new Blob([target.buffer], { type: 'video/mp4' }), { anywhere: K.anywhere });
    } finally { show.free(); for (const e of [ve, ae]) try { e.close(); } catch (e) {} }
  }
  return Object.assign(make, { kinds, FPS });
})();
