// Voice messages from the phone (Discord and Telegram send Ogg Opus, which the voice helper can't read): the page's
// own audio decoder turns one into 16 kHz mono WAV on this computer, for the voice helper to write out. Nothing is
// played and nothing leaves the computer.
//   ui({kind:'decode_audio', id, data})   → page (data: the file, base64)
//   {type:'audio_wav', id, wav?, error?}  ← page (wav: base64)
(() => {
  const R = (window.Alfred = window.Alfred || {});
  const RATE = 16000, MAX_SECONDS = 600;
  const invoke = window.__TAURI__?.core?.invoke;
  const send = (msg) => invoke?.('sidecar_send', { msg }).catch(() => {});

  /** Float samples (-1..1) → a 16-bit mono WAV file. */
  function wav(samples, rate = RATE) {
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return new Uint8Array(buf);
  }
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  function toB64(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(out);
  }

  async function decode(m) {
    try {
      const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Ctx) throw new Error('no audio decoder');
      const probe = new Ctx(1, RATE, RATE);
      const buf = await probe.decodeAudioData(fromB64(String(m.data)).buffer);
      const seconds = Math.min(buf.duration, MAX_SECONDS);
      // Mixed to mono and resampled to 16 kHz by rendering it once.
      const off = new Ctx(1, Math.max(1, Math.ceil(seconds * RATE)), RATE);
      const src = off.createBufferSource();
      src.buffer = buf; src.connect(off.destination); src.start();
      const out = await off.startRendering();
      send({ type: 'audio_wav', id: m.id, wav: toB64(wav(out.getChannelData(0))) });
    } catch (e) {
      send({ type: 'audio_wav', id: m.id, error: String(e?.message ?? e).slice(0, 200) });
    }
  }
  R.decodeAudio = { handle: decode, wav, b64: toB64 };
})();
