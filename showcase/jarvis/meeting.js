// Meeting notes: the microphone recorded here in 30-second pieces of 16 kHz mono WAV, each sent to the sidecar
// (voicekit.mjs), which has the voice helper write it out on this computer. Nothing is played or uploaded, and no
// sound is kept: each piece is dropped once it's written out. Quiet pieces are marked silent and skipped.
//   ui({kind:'meeting', on, id, seconds?})                     → page
//   {type:'meeting_chunk', id, n, wav?, silent?, last?}        ← page
//   {type:'meeting_error', id, error}                          ← page
(() => {
  const R = window.Alfred;
  if (!R || typeof document === 'undefined') return;
  const invoke = window.__TAURI__?.core?.invoke;
  const send = (msg) => invoke?.('sidecar_send', { msg }).catch(() => {});
  const RATE = 16000;
  let M = null;

  async function start(m) {
    stop(false);
    const me = { id: m.id, n: 0, buf: [], len: 0, per: Math.max(5, +m.seconds || 30) * RATE };
    M = me;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (M !== me) { for (const t of stream.getTracks()) t.stop(); return; }
      const ctx = new AudioContext({ sampleRate: RATE });
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (e) => {
        if (M !== me) return;
        const d = e.inputBuffer.getChannelData(0);
        me.buf.push(new Float32Array(d)); me.len += d.length;
        if (me.len >= me.per) flush(me, false);
      };
      src.connect(proc); proc.connect(ctx.destination); // (the processor outputs silence; it must be connected to run)
      Object.assign(me, { stream, ctx, src, proc });
    } catch (e) {
      if (M === me) M = null;
      send({ type: 'meeting_error', id: m.id, error: String(e?.name === 'NotAllowedError' ? 'denied' : e?.message ?? e).slice(0, 120) });
    }
  }
  function flush(me, last) {
    const all = new Float32Array(me.len);
    let o = 0;
    for (const b of me.buf) { all.set(b, o); o += b.length; }
    me.buf = []; me.len = 0;
    let sum = 0;
    for (let i = 0; i < all.length; i++) sum += all[i] * all[i];
    const rms = Math.sqrt(sum / Math.max(1, all.length));
    const silent = rms < 0.004;
    const msg = { type: 'meeting_chunk', id: me.id, n: me.n++, ...(last ? { last: true } : {}) };
    if (silent || !R.decodeAudio?.wav) send({ ...msg, silent: true });
    else send({ ...msg, wav: R.decodeAudio.b64(R.decodeAudio.wav(all, RATE)) });
  }
  function stop(sendLast = true) {
    const me = M;
    if (!me) return;
    M = null;
    if (sendLast) flush(me, true);
    try { me.proc?.disconnect(); me.src?.disconnect(); me.ctx?.close(); } catch {}
    for (const t of me.stream?.getTracks() ?? []) t.stop();
  }

  R.meeting = {
    handle(m) { if (m.on) start(m); else if (M && M.id === m.id) stop(true); else send({ type: 'meeting_chunk', id: m.id, n: 0, silent: true, last: true }); },
    get active() { return !!M; },
  };
})();
