// Air piano and air drums' sounds (air.js plays them): made here with Web Audio, no sound files. Its own audio
// context, so it plays even with Jarvis's interface sounds off; about as loud as a music app, with a limiter on peaks.
(() => {
  const R = window.Jarvis || (window.Jarvis = {});
  let ac = null, out = null, noiseBuf = null;
  function ctx() {
    if (!ac) {
      ac = new AudioContext();
      // A gentle limiter (it only catches peaks, so hits stay punchy), then the level.
      out = ac.createDynamicsCompressor();
      out.threshold.value = -6; out.knee.value = 6; out.ratio.value = 4; out.attack.value = 0.002; out.release.value = 0.12;
      const g = ac.createGain(); g.gain.value = 1.4;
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
    const t = ac.currentTime + 0.003, f = hz(midi), v = 0.2 + vel * 0.3, decay = 1.6 - (midi - 60) / 60;
    osc('triangle', f, t, v, 0.004, decay);
    osc('sine', f * 2.002, t, v * 0.35, 0.004, decay * 0.6);
    osc('sine', f * 0.998, t, v * 0.5, 0.004, decay * 1.1);
    noise(t, v * 0.15, 0.03, 'highpass', 3000);
  }
  const DRUMS = {
    kick: (t, v) => { osc('sine', 150, t, 1.0 * v, 0.002, 0.4, out, 42); osc('triangle', 90, t, 0.5 * v, 0.002, 0.25, out, 40); noise(t, 0.35 * v, 0.025, 'lowpass', 1200); },
    snare: (t, v) => { osc('triangle', 220, t, 0.6 * v, 0.002, 0.14, out, 160); noise(t, 0.9 * v, 0.22, 'highpass', 1200); noise(t, 0.4 * v, 0.08, 'bandpass', 3500, 1); },
    tom: (t, v) => { osc('sine', 180, t, 1.0 * v, 0.002, 0.35, out, 90); noise(t, 0.2 * v, 0.03, 'lowpass', 1500); },
    hihat: (t, v) => { noise(t, 0.6 * v, 0.07, 'highpass', 7000, 0.8); noise(t, 0.25 * v, 0.04, 'bandpass', 10000, 2); },
    crash: (t, v) => { noise(t, 0.75 * v, 1.3, 'highpass', 4500, 0.5); noise(t, 0.4 * v, 0.6, 'bandpass', 8500, 1); },
  };
  /** One drum (kick, snare, tom, hihat, crash), harder for a stronger hit (0..1). */
  function drum(id, vel = 0.8) {
    if (!ctx() || !DRUMS[id]) return;
    DRUMS[id](ac.currentTime + 0.003, 0.65 + vel * 0.35);
  }
  R.airMusic = { note, drum, hz, wake: () => ctx() };
})();
