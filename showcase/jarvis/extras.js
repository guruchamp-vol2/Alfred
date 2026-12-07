// Small things on screen, from the sidecar: live captions (a bar of what the speakers are saying, from voice-win),
// a QR code to scan with the phone, cooking timers counting down, and background sounds made here with Web Audio
// (rain, white, pink and brown noise, ocean, café, fire). None of it takes clicks: it sits over the screen and lets
// them through.
(() => {
  const R = window.Alfred;
  if (!R || typeof document === 'undefined') return;
  const css = (el, s) => Object.assign(el.style, window.AlfredTheme?.styles(s) ?? s); // theme.js: noir or classic
  const layer = () => { const d = document.createElement('div'); css(d, { position: 'fixed', pointerEvents: 'none', zIndex: '2147482950' }); document.body.appendChild(d); return d; };

  // ---------------------------------------------------------------- live captions
  let capBox = null, capLines = [], capOn = false, capTimer = 0;
  function captions(on) {
    capOn = !!on;
    if (!capOn) { capBox?.remove(); capBox = null; capLines = []; return; }
    if (!capBox) { capBox = layer(); css(capBox, { left: '50%', bottom: '64px', transform: 'translateX(-50%)', maxWidth: 'min(1100px, 86vw)', padding: '10px 18px', borderRadius: '10px', background: 'rgba(0,0,0,0.78)', color: '#fff', font: '500 22px/1.35 system-ui, sans-serif', textAlign: 'center', textShadow: '0 1px 2px #000', display: 'none' }); }
  }
  function caption(text) {
    if (!capOn || !capBox) return;
    capLines = [...capLines, String(text)].slice(-2);
    capBox.textContent = capLines.join(' ');
    capBox.style.display = 'block';
    clearTimeout(capTimer);
    capTimer = setTimeout(() => { if (capBox) capBox.style.display = 'none'; capLines = []; }, 8000);
  }

  // ---------------------------------------------------------------- a QR code
  let qrBox = null, qrTimer = 0;
  function showQr(m) {
    qrBox?.remove(); qrBox = null; clearTimeout(qrTimer);
    if (!m.on) return;
    let code;
    try { code = R.qr(m.text); } catch (e) { return; }
    const scale = Math.max(4, Math.floor(Math.min(innerWidth, innerHeight) * 0.5 / (code.size + 8)));
    const c = document.createElement('canvas'); c.width = c.height = (code.size + 8) * scale;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
    for (let y = 0; y < code.size; y++) for (let x = 0; x < code.size; x++) if (code.dark[y][x]) g.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
    qrBox = layer();
    css(qrBox, { left: '50%', top: '50%', transform: 'translate(-50%, -50%)', padding: '18px', borderRadius: '16px', background: 'rgba(6,22,24,0.94)', border: '1px solid rgba(120,255,226,0.6)', color: '#dcfff6', font: '500 15px system-ui, sans-serif', textAlign: 'center' });
    const label = document.createElement('div'); label.textContent = m.label || 'Scan with your phone\'s camera'; css(label, { marginTop: '10px', maxWidth: `${c.width}px`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    qrBox.append(c, label);
    qrTimer = setTimeout(() => { qrBox?.remove(); qrBox = null; }, (m.seconds ?? 60) * 1000);
  }

  // ---------------------------------------------------------------- timers
  let timerBox = null, timers = [], tick = 0;
  const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return h ? `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`; };
  function drawTimers() {
    if (!timers.length) { timerBox?.remove(); timerBox = null; clearInterval(tick); tick = 0; return; }
    if (!timerBox) { timerBox = layer(); css(timerBox, { right: '18px', top: '64px', display: 'flex', flexDirection: 'column', gap: '6px', font: '600 15px ui-monospace, monospace' }); }
    timerBox.replaceChildren(...timers.map((t) => {
      const left = t.until - Date.now(), d = document.createElement('div');
      d.textContent = `⏲ ${t.name}  ${left > 0 ? fmt(left) : 'done!'}`;
      css(d, { padding: '6px 12px', borderRadius: '8px', background: left > 0 ? 'rgba(6,22,24,0.88)' : 'rgba(255,90,90,0.9)', color: '#e6fffa', border: '1px solid rgba(120,255,226,0.5)' });
      return d;
    }));
    if (!tick) tick = setInterval(drawTimers, 500);
  }
  function setTimers(list) { timers = (list ?? []).filter((t) => t && t.until).slice(0, 8); drawTimers(); }

  // ---------------------------------------------------------------- background sounds
  let amb = null;
  const SOUNDS = ['rain', 'white', 'pink', 'brown', 'ocean', 'cafe', 'fire'];
  function noiseBuffer(ac, kind) {
    const len = ac.sampleRate * 4, buf = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
        else if (kind === 'pink') { b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.11; }
        else d[i] = w * 0.5;
      }
    }
    return buf;
  }
  function ambience(m) {
    if (amb) { const a = amb; amb = null; a.g.gain.setTargetAtTime(0, a.ac.currentTime, 0.4); setTimeout(() => { clearInterval(a.drip); a.ac.close().catch(() => {}); }, 1600); }
    if (!m.on || !SOUNDS.includes(m.sound)) return;
    const ac = new AudioContext(), g = ac.createGain();
    g.gain.value = 0; g.connect(ac.destination);
    g.gain.setTargetAtTime(Math.max(0.02, Math.min(1, m.volume ?? 0.35)), ac.currentTime, 0.8);
    const loop = (kind, filter, freq, q = 0.7, level = 1) => {
      const s = ac.createBufferSource(); s.buffer = noiseBuffer(ac, kind); s.loop = true;
      const f = ac.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
      const l = ac.createGain(); l.gain.value = level;
      s.connect(f); f.connect(l); l.connect(g); s.start();
      return { f, l };
    };
    let drip = 0;
    if (m.sound === 'white') loop('white', 'lowpass', 16000);
    else if (m.sound === 'pink') loop('pink', 'lowpass', 14000);
    else if (m.sound === 'brown') loop('brown', 'lowpass', 1200, 0.7, 1.2);
    else if (m.sound === 'rain') {
      loop('pink', 'bandpass', 1800, 0.4, 1.1); loop('brown', 'lowpass', 400, 0.7, 0.6);
      // Single drops now and then.
      drip = setInterval(() => { const o = ac.createOscillator(), e = ac.createGain(), t = ac.currentTime; o.frequency.value = 2200 + Math.random() * 1800; e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(0.03, t + 0.003); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.05); o.connect(e); e.connect(g); o.start(t); o.stop(t + 0.06); }, 140);
    } else if (m.sound === 'ocean') {
      const w = loop('brown', 'lowpass', 600, 0.5, 1.4);
      // Waves: the level rising and falling every few seconds.
      const lfo = ac.createOscillator(), depth = ac.createGain(); lfo.frequency.value = 0.09; depth.gain.value = 0.9; lfo.connect(depth); depth.connect(w.l.gain); lfo.start();
    } else if (m.sound === 'cafe') {
      loop('pink', 'bandpass', 500, 0.6, 1.3); loop('brown', 'lowpass', 300, 0.7, 0.5);
      drip = setInterval(() => { if (Math.random() < 0.5) return; const o = ac.createOscillator(), e = ac.createGain(), t = ac.currentTime; o.type = 'triangle'; o.frequency.value = 3000 + Math.random() * 2500; e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(0.02, t + 0.002); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.12); o.connect(e); e.connect(g); o.start(t); o.stop(t + 0.15); }, 700);
    } else if (m.sound === 'fire') {
      loop('brown', 'lowpass', 500, 0.7, 1.2);
      drip = setInterval(() => { const n = 1 + (Math.random() * 3) | 0; for (let i = 0; i < n; i++) { const s = ac.createBufferSource(), e = ac.createGain(), t = ac.currentTime + Math.random() * 0.2; s.buffer = noiseBuffer(ac, 'white'); e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(0.15, t + 0.002); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.03); s.connect(e); e.connect(g); s.start(t); s.stop(t + 0.04); } }, 260);
    }
    ac.resume().catch(() => {});
    amb = { ac, g, drip };
  }

  R.extras = {
    handle(m) {
      if (m.kind === 'captions') captions(m.on);
      else if (m.kind === 'qr') showQr(m);
      else if (m.kind === 'timers') setTimers(m.list);
      else if (m.kind === 'ambience') ambience(m);
    },
    caption,
    get ambience() { return amb ? true : false; },
  };
})();
