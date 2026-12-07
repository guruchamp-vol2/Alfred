// Watching while they work ("Watch while I work", General page; off by default, needs the camera): a small camera
// picture twice a second, read here by MediaPipe's face detector (the same engine and checked download as hand
// tracking, air.js), so no picture leaves the computer and none is kept. Only events go to the sidecar (air.mjs's
// neighbour presence handling in sidekick.mjs): away, back, slouch, break. The arithmetic is in airgesture.js.
//   ui({kind:'presence', on, posture?, breakMin?, awayMin?, guard?, device?})   → page (guard: say when someone else looks too)
//   {type:'presence', event, awayFor?, minutes?, error?}                ← page
(() => {
  const R = window.Jarvis;
  if (!R || typeof document === 'undefined' || !R.airGesture) return;
  const G = R.airGesture;
  const invoke = window.__TAURI__?.core?.invoke;
  const send = (msg) => invoke?.('sidecar_send', { msg }).catch(() => {});
  const MODEL = {
    url: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
    sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f', size: 229746,
  };
  const EVERY_MS = 500;
  const CAMERA_ERRORS = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none', NotReadableError: 'busy', AbortError: 'busy' };
  let W = null, gen = 0;

  async function start(m) {
    stop();
    const my = ++gen;
    let stream = null, det = null;
    try {
      if (!R.air?.modelBytes) throw Object.assign(new Error('hand tracking engine missing'), { code: 'load' });
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera support here'), { name: 'NotFoundError' });
      const video = { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 5 }, ...(m.device ? { deviceId: { exact: String(m.device) } } : {}) };
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.srcObject = stream;
      await v.play();
      const bytes = await R.air.modelBytes(MODEL);
      const vision = await R.air.vision();
      const opts = (delegate) => ({ baseOptions: { modelAssetBuffer: bytes, delegate }, runningMode: 'VIDEO', minDetectionConfidence: 0.5 });
      try { det = await vision.FaceDetector.createFromOptions(R.air.files, opts('GPU')); } catch { det = await vision.FaceDetector.createFromOptions(R.air.files, opts('CPU')); }
      if (my !== gen) throw Object.assign(new Error('stopped'), { code: 'stopped' });
      const watch = G.presenceWatch({
        awayMs: Math.max(0.5, +m.awayMin || 1) * 60_000, posture: m.posture !== false,
        breakMs: Math.max(0, +m.breakMin || 0) * 60_000,
      });
      const others = m.guard ? G.onlookerWatch() : null;
      W = { stream, video: v, det, watch, timer: 0 };
      W.timer = setInterval(() => {
        if (!W || v.readyState < 2) return;
        // Battery saver: a look every 1.5 s instead of every half second.
        if (window.Jarvis?.saver && (W.n = (W.n ?? 0) + 1) % 3) return;
        let res = null;
        try { res = det.detectForVideo(v, performance.now()); } catch (e) { console.error('presence', e); return; }
        const face = G.mainFace(res?.detections, v.videoWidth, v.videoHeight);
        if (others?.push(performance.now(), G.faceCount(res?.detections, v.videoWidth))) send({ type: 'presence', event: 'onlooker' });
        for (const e of W.watch.push(performance.now(), face)) send({ type: 'presence', event: e.type, ...(e.awayFor != null ? { awayFor: Math.round(e.awayFor) } : {}), ...(e.minutes != null ? { minutes: e.minutes } : {}) });
      }, EVERY_MS);
    } catch (e) {
      for (const t of stream?.getTracks() ?? []) t.stop();
      try { det?.close(); } catch {}
      if (e?.code === 'stopped') return;
      send({ type: 'presence', event: 'error', error: e?.code ?? CAMERA_ERRORS[e?.name] ?? 'other', message: String(e?.message ?? e).slice(0, 200) });
    }
  }
  function stop() {
    gen++;
    if (!W) return;
    clearInterval(W.timer);
    for (const t of W.stream.getTracks()) t.stop();
    try { W.det.close(); } catch {}
    W = null;
  }

  R.presence = {
    handle(m) { if (m.on) start(m); else stop(); },
    get active() { return !!W; },
  };
})();
