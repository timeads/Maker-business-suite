/* The sound of a film, whole: every sample from a second before it starts to its end,
   so a picture can hear any moment of it and the same film always sounds the same.

     const s = await Track.make(film, { tape, step });    // { L, R, rate, secs, hear(t) }
     Track.beats(s)                                       // [{ t, power }], where cuts want to be

   A sound from signals.js is written straight from its seed. Anything else was taken
   down while it played (`Track.tape`), and is read back from that. */
self.Track = (() => {
  const RATE = 48000, LEAD = 1, WINDOW = 4096, knobs = s => { const v = (k, or) => (Number.isFinite(s[k]) ? s[k] : or); return { speed: 2 ** ((v('speed', 50) - 50) / 50), density: v('density', 70) / 100, drive: v('drive', 30) / 100, dirt: v('dirt', 30) / 100, space: v('space', 25) / 100, tone: v('tone', 80) / 100, chop: v('chop', 0) / 100 }; };
  const read = async blob => { const a = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await blob.arrayBuffer()); return [a.getChannelData(0), a.getChannelData(a.numberOfChannels > 1 ? 1 : 0)]; };
  async function make(film, { tape, step, stopped } = {}) {
    const secs = Takes.length(film), n = Math.round(secs * RATE), lead = LEAD * RATE, L = new Float32Array(lead + n), R = new Float32Array(lead + n), own = !tape && String(film.sound.src).startsWith('own:'), loops = film.loop && !film.end.on && own; let heard = null;
    if (own) {
      const notes = Signals.Notes(RATE, 0), e = Signals({ style: (film.sound.recipe && self.Recipe?.learn(film.sound.recipe)) || film.sound.src.slice(4), seed: film.sound.seed || 1, rate: RATE, knobs: knobs(film.sound) }), skip = Math.round((film.sound.from || 0) * RATE), CHUNK = 4800; let last = performance.now();
      for (let i = -skip; i < L.length; i += CHUNK) { if (stopped?.()) return null; const [l, r] = e.next(CHUNK); notes.take(e, -skip); const from = Math.max(0, -i); if (from < CHUNK) { const m = Math.min(CHUNK, L.length - i); L.set(l.subarray(from, m), i + from); R.set(r.subarray(from, m), i + from); } if (performance.now() - last > 30) { step?.((i + skip) / (L.length + skip)); await new Promise(ok => setTimeout(ok)); last = performance.now(); } }
      heard = notes;
    } else if (tape) { const [l, r] = await read(tape), k = l.length, from = Math.round((film.sound.from || 0) * RATE) % Math.max(1, k); if (k) for (let i = 0; i < L.length; i++) { const j = (from + (i < lead ? i : i - lead)) % k; L[i] = l[j]; R[i] = r[j]; } }
    /* in and out without a click, or round again without a seam */
    const end = lead + n; if (loops) { const m = Math.min(lead, Math.floor(n / 4)); for (let i = 0; i < m; i++) { const a = (i + 1) / m, x = Math.sqrt(1 - a), y = Math.sqrt(a); L[end - m + i] = L[end - m + i] * x + L[lead - m + i] * y; R[end - m + i] = R[end - m + i] * x + R[lead - m + i] * y; } }
    else { const m = Math.min(Math.round(RATE * .25), n >> 1); for (let i = 0; i < m; i++) { const a = i / m; L[end - 1 - i] *= a; R[end - 1 - i] *= a; } for (let i = 0; i < 480 && i < n; i++) { L[lead + i] *= i / 480; R[lead + i] *= i / 480; } }
    const l = new Float32Array(WINDOW), r = new Float32Array(WINDOW), now = { L: l, R: r, rate: RATE };
    return { L, R, rate: RATE, secs, lead, hear(t) { if (heard) heard.now((t + LEAD) * RATE); else Signals.heard = null; const to = Math.min(L.length, Math.max(0, Math.round((t + LEAD) * RATE))), from = to - WINDOW; l.fill(0); r.fill(0); l.set(L.subarray(Math.max(0, from), to), Math.max(0, -from)); r.set(R.subarray(Math.max(0, from), to), Math.max(0, -from)); return now; }, part: (a, n) => [L.subarray(lead + a, lead + a + n), R.subarray(lead + a, lead + a + n)] };
  }
  /** Where the sound hits, as the pictures hear it. */
  function beats(s) { const e = new Ear(), dt = 1 / 30, out = []; let seen = 0; for (let t = -.9; t < s.secs; t += dt) { const x = s.hear(t); e.hear(x.L, x.R, x.rate, dt); if (e.count !== seen) { seen = e.count; if (t > 0) out.push({ t: Math.max(0, t - .02), power: e.power }); } } return out; }
  /** Takes down whatever is playing. `stop()` answers with it, or null when there was nothing. */
  function tape(stream) {
    const tracks = stream?.getAudioTracks() || [], type = self.MediaRecorder && ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t)); if (!tracks.length || !type) return { stop: async () => null };
    const bits = [], m = new MediaRecorder(new MediaStream(tracks), { mimeType: type, audioBitsPerSecond: 256000 }), over = new Promise(ok => { m.onstop = () => { const b = new Blob(bits, { type: type.split(';')[0] }); ok(b.size > 600 ? b : null); }; m.onerror = () => ok(null); }); m.ondataavailable = e => e.data.size && bits.push(e.data); m.start(1000);
    return { stop() { if (m.state !== 'inactive') m.stop(); return over; } };
  }
  return { RATE, make, beats, tape, knobs };
})();
