/* The live side both pages share: sound a little ahead of time, and recording. */
{
/** Plays a Signals engine through `out`. It keeps as little ready as this machine can manage, so a knob is heard at once. */
self.Player = () => {
  const p = { ac: null, out: null, engine: null, taps: [] }; let at = 0, ahead = .12, nodes = new Set();
  p.wake = () => { if (p.ac) return p.ac.resume(); const X = self.AudioContext || self.webkitAudioContext, ac = (p.ac = new X()); p.out = ac.createGain(); p.out.gain.value = .85; p.out.connect(ac.destination); const st = ac.createGain(), sp = ac.createChannelSplitter(2); st.channelCount = 2; st.channelCountMode = 'explicit'; p.out.connect(st); st.connect(sp); p.taps = [0, 1].map(c => { const a = ac.createAnalyser(); a.fftSize = 4096; a.smoothingTimeConstant = 0; sp.connect(a, c); return a; }); return ac.resume(); };
  p.play = engine => { p.stop(); p.engine = engine; at = p.ac.currentTime + .06; };
  p.stop = () => { p.engine = null; for (const n of nodes) try { n.stop(); } catch {} nodes = new Set(); };
  p.read = (l, r) => { if (!p.taps[0]) return 0; p.taps[0].getFloatTimeDomainData(l); p.taps[1].getFloatTimeDomainData(r); return p.ac.sampleRate; };
  p.stream = () => { if (!p.ac) return null; if (!p.send) { p.send = p.ac.createMediaStreamDestination(); p.out.connect(p.send); } return p.send.stream; };
  setInterval(() => { const ac = p.ac; if (!p.engine || !ac || ac.state !== 'running') return; if (at < ac.currentTime) { at = ac.currentTime + .03; ahead = Math.min(.7, ahead * 1.5); } for (let i = 0; i < 12 && at < ac.currentTime + ahead; i++) { const n = Math.round(ac.sampleRate * .04), [l, r] = p.engine.next(n), b = ac.createBuffer(2, n, ac.sampleRate), s = ac.createBufferSource(), own = nodes; b.copyToChannel(l, 0); b.copyToChannel(r, 1); s.buffer = b; s.connect(p.out); s.start(at); own.add(s); s.onended = () => own.delete(s); at += n / ac.sampleRate; } }, 25);
  return p;
};
/** The Record button: the canvas and whatever is playing, as one film. */
self.Recorder = ({ canvas, button, sound, name, say, hub }) => {
  const type = self.MediaRecorder && ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)); let mr = null;
  const face = on => { button.textContent = on ? 'Stop' : 'Record'; button.setAttribute('aria-pressed', on); }, stop = () => { if (mr && mr.state !== 'inactive') mr.stop(); mr = null; face(false); };
  button.onclick = () => {
    if (mr) return stop(); if (!type || !canvas.captureStream) return say('This browser can’t record. Try Chrome, Edge or Safari.');
    const bits = [], snd = sound()?.getAudioTracks() || []; mr = new MediaRecorder(new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...snd]), { mimeType: type, videoBitsPerSecond: 14e6 }); mr.ondataavailable = e => e.data.size && bits.push(e.data);
    mr.onstop = async () => { const blob = new Blob(bits, { type: type.split(';')[0] }), url = URL.createObjectURL(blob); if (blob.size < 2000) return say('Nothing was recorded. Try again for a little longer.'); if (hub) return say('Your recording is in Takes.'); const a = document.createElement('a'); a.href = url; a.download = `${name()}.${type.includes('mp4') ? 'mp4' : 'webm'}`; a.click(); };
    mr.start(1000); face(true);
  };
  return { stop, get on() { return !!mr; } };
};
}
