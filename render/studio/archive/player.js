/* The live side both pages share: sound a little ahead of time, and recording. */
{
/** Plays a Signals engine through `out`. It keeps as little ready as this machine can manage, so a knob is heard at once. */
self.Player = () => {
  const p = { ac: null, out: null, engine: null, taps: [] }; let at = 0, ahead = .12, nodes = new Set(), notes = null;
  p.wake = () => { if (p.ac) return p.ac.resume(); const X = self.AudioContext || self.webkitAudioContext, ac = (p.ac = new X()); p.out = ac.createGain(); p.out.gain.value = .85; p.out.connect(ac.destination); const st = ac.createGain(), sp = ac.createChannelSplitter(2); st.channelCount = 2; st.channelCountMode = 'explicit'; p.out.connect(st); st.connect(sp); p.taps = [0, 1].map(c => { const a = ac.createAnalyser(); a.fftSize = 4096; a.smoothingTimeConstant = 0; sp.connect(a, c); return a; }); return ac.resume(); };
  p.play = engine => { p.stop(); p.engine = engine; at = p.ac.currentTime + .06; notes = self.Signals?.Notes ? Signals.Notes(p.ac.sampleRate) : null; };
  /* what is coming out of the speaker just now, for a picture of the music itself */
  p.tell = () => { if (p.engine && notes) notes.now(p.engine.at - (at - p.ac.currentTime) * p.ac.sampleRate); else if (self.Signals) Signals.heard = null; };
  p.stop = () => { p.engine = null; for (const n of nodes) try { n.stop(); } catch {} nodes = new Set(); };
  p.read = (l, r) => { if (!p.taps[0]) return 0; p.taps[0].getFloatTimeDomainData(l); p.taps[1].getFloatTimeDomainData(r); return p.ac.sampleRate; };
  p.stream = () => { if (!p.ac) return null; if (!p.send) { p.send = p.ac.createMediaStreamDestination(); p.out.connect(p.send); } return p.send.stream; };
  setInterval(() => { const ac = p.ac; if (!p.engine || !ac || ac.state !== 'running') return; if (at < ac.currentTime) { at = ac.currentTime + .03; ahead = Math.min(.7, ahead * 1.5); } for (let i = 0; i < 12 && at < ac.currentTime + ahead; i++) { const n = Math.round(ac.sampleRate * .04), [l, r] = p.engine.next(n); notes?.take(p.engine); const b = ac.createBuffer(2, n, ac.sampleRate), s = ac.createBufferSource(), own = nodes; b.copyToChannel(l, 0); b.copyToChannel(r, 1); s.buffer = b; s.connect(p.out); s.start(at); own.add(s); s.onended = () => own.delete(s); at += n / ac.sampleRate; } }, 25);
  return p;
};
/** How long a recording is so far: 0:07, 12:30, 1:02:05. */
self.clockWords = s => { const n = Math.max(0, Math.floor(s)), h = Math.floor(n / 3600), m = Math.floor(n / 60) % 60, two = x => String(x).padStart(2, '0'); return h ? `${h}:${two(m)}:${two(n % 60)}` : `${m}:${two(n % 60)}`; };
/** The Record button: the canvas and whatever is playing, as one film. The clock sits over the canvas, so it is seen and never filmed. */
self.Recorder = ({ canvas, button, sound, name, say, hub, started, ended }) => {
  const type = self.MediaRecorder && ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)); let mr = null, from = 0, tick = 0;
  const clock = Object.assign(document.createElement('div'), { className: 'recclock', hidden: true }), dot = document.createElement('i'), time = document.createElement('b'), size = document.createElement('span'); clock.setAttribute('role', 'timer'); clock.setAttribute('aria-label', 'Length of the recording'); clock.append(dot, time, size);
  clock.style.cssText = 'position:fixed;z-index:20;transform:translateX(-50%);align-items:center;gap:9px;padding:7px 14px 7px 12px;border-radius:99px;background:#0b0a16e6;color:#fff;font-size:20px;line-height:1.2;font-variant-numeric:tabular-nums;pointer-events:none'; dot.style.cssText = 'width:11px;height:11px;border-radius:50%;background:#ff4d5e'; time.style.fontWeight = 700; size.style.cssText = 'font-size:16px;white-space:nowrap'; document.body.append(clock);
  const long = () => (performance.now() - from) / 1000, count = () => { const r = canvas.getBoundingClientRect(); const z = self.filmSize?.(); time.textContent = clockWords(long()); size.textContent = z?.text || ''; size.hidden = !z?.text; clock.style.background = z?.state === 'over' ? '#a80f24' : z?.state === 'near' ? '#7a4a00' : '#0b0a16e6'; clock.style.left = `${r.left + r.width / 2}px`; clock.style.top = `${Math.max(0, r.top) + 12}px`; };
  const face = on => { button.textContent = on ? 'Stop' : 'Record'; button.setAttribute('aria-pressed', on); clearInterval(tick); clock.hidden = !on; clock.style.display = on ? 'flex' : 'none'; if (on) { from = performance.now(); count(); tick = setInterval(count, 200); } }, stop = () => { if (mr && mr.state !== 'inactive') { mr.ran = long(); mr.stop(); } mr = null; face(false); };
  button.onclick = () => {
    if (mr) return stop(); if (!type || !canvas.captureStream) return say('This browser can’t record. Try Chrome, Edge or Safari.');
    const bits = [], snd = sound()?.getAudioTracks() || []; mr = new MediaRecorder(new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...snd]), { mimeType: type, videoBitsPerSecond: 14e6 }); mr.ondataavailable = e => e.data.size && bits.push(e.data);
    const me = mr; let length = ''; me.addEventListener('stop', () => { length = clockWords(me.ran ?? long()); if (mr === me) { mr = null; face(false); } }); mr.onstop = async () => { const blob = new Blob(bits, { type: type.split(';')[0] }), url = URL.createObjectURL(blob); if (blob.size < 2000) return say('Nothing was recorded. Try again for a little longer.'); if (ended) ended(length, blob, me.ran); else if (hub) say(`Your recording is in Takes. It’s ${length} long.`); if (hub) return; const a = document.createElement('a'); a.href = url; a.download = `${name()}.${type.includes('mp4') ? 'mp4' : 'webm'}`; a.click(); };
    mr.start(1000); face(true); started?.();
  };
  return { stop, get on() { return !!mr; } };
};
}
