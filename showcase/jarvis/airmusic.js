// Air piano and air drums' sounds (air.js plays them): made here with Web Audio, no sound files. Its own audio
// context, so it plays even with Jarvis's interface sounds off; quiet enough to sit under music.
(() => {
  const R = window.Jarvis || (window.Jarvis = {});
  let ac = null, out = null, noiseBuf = null;
  function ctx() {
    if (!ac) {
      ac = new AudioContext();
      out = ac.createDynamicsCompressor();
      const g = ac.createGain(); g.gain.value = 0.55;
      out.connect(g); g.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state !== 'running') ac.resume().catch(() => {});
    return ac;
  }
  const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function osc(type, f, t, peak, attack, decay, dest = out, f1 = null) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    env(g, t, peak, attack, decay); o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + attack + decay + 0.05);
  }
  function noise(t, peak, decay, type, freq, q = 1) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
    env(g, t, peak, 0.002, decay); s.connect(f); f.connect(g); g.connect(out);
    s.start(t); s.stop(t + decay + 0.05);
  }
  /** A piano-ish note: two slightly detuned voices and a soft attack click, louder for a harder press (0..1). */
  function note(midi, vel = 0.7) {
    if (!ctx()) return;
    const t = ac.currentTime + 0.003, f = hz(midi), v = 0.12 + vel * 0.22, decay = 1.6 - (midi - 60) / 60;
    osc('triangle', f, t, v, 0.004, decay);
    osc('sine', f * 2.002, t, v * 0.35, 0.004, decay * 0.6);
    osc('sine', f * 0.998, t, v * 0.5, 0.004, decay * 1.1);
    noise(t, v * 0.15, 0.03, 'highpass', 3000);
  }
  const DRUMS = {
    kick: (t, v) => { osc('sine', 150, t, 0.9 * v, 0.002, 0.35, out, 45); noise(t, 0.2 * v, 0.02, 'lowpass', 800); },
    snare: (t, v) => { osc('triangle', 220, t, 0.35 * v, 0.002, 0.12, out, 160); noise(t, 0.55 * v, 0.18, 'highpass', 1500); },
    tom: (t, v) => osc('sine', 180, t, 0.7 * v, 0.002, 0.3, out, 95),
    hihat: (t, v) => noise(t, 0.3 * v, 0.06, 'highpass', 7000, 0.8),
    crash: (t, v) => { noise(t, 0.4 * v, 1.1, 'highpass', 5000, 0.5); noise(t, 0.2 * v, 0.5, 'bandpass', 9000, 1); },
  };
  /** One drum (kick, snare, tom, hihat, crash), harder for a stronger hit (0..1). */
  function drum(id, vel = 0.8) {
    if (!ctx() || !DRUMS[id]) return;
    DRUMS[id](ac.currentTime + 0.003, 0.4 + vel * 0.6);
  }
  R.airMusic = { note, drum, hz, wake: () => ctx() };
})();
