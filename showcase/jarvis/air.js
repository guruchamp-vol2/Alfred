// Hand tracking: draw, move shapes, steer the mouse and build 3D shapes with your hands in the air. Google's
// MediaPipe hand landmarker runs here in the overlay (WASM shipped in jarvis/vendor/mediapipe, copied from the
// sidecar's pinned npm package by build.sh), on frames from the camera, so no picture leaves the computer. Its model
// (8 MB) is downloaded once from Google's storage, checked against a pinned SHA-256 and kept in the page's cache.
// MediaPipe's usage metrics to Google are refused (the fetch guard below).
// The sidecar (air.mjs) starts and stops it, needs "Use the camera" and "Hand tracking" on, and asks for actions:
//   ui({kind:'air', on, mode?, device?})              → start (or switch mode) / stop
//   ui({kind:'air_do', action, shape?, id?})          → tidy | clear | undo | make3d | add | describe | save | pose
//   ui({kind:'air_gestures', map})                    → what each held gesture does (custom gestures)
//   {type:'air_state', on, mode, error?, message?}    ← started, stopped, or why it couldn't
//   {type:'air_shapes', id, shapes, png?, w?, h?}     ← describe's and save's answer (kinds and boxes in global
//                                                       points; save adds the drawing as a base64 PNG)
// The air mouse moves the real pointer through the shell (air_mouse; Windows only for now).
// Gestures live in airgesture.js.
(() => {
  const R = window.Jarvis;
  if (!R || typeof document === 'undefined' || !R.airGesture) return;
  const G = R.airGesture;
  const invoke = window.__TAURI__?.core?.invoke;
  const send = (msg) => invoke?.('sidecar_send', { msg }).catch(() => {});
  const MODEL = {
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1', size: 7819105,
  };
  const VENDOR = new URL('jarvis/vendor/mediapipe/', document.baseURI).href;
  const MODES = ['draw', 'mouse', '3d', 'gestures', 'keys'];
  // Custom gestures: a held shape or a swipe → an action. The sidecar sends the user's own; these are the defaults.
  const GESTURE_DEFAULTS = { swipe_left: 'desktop_left', swipe_right: 'desktop_right', palm: 'stop_or_pause', peace: 'none', point_up: 'none', rock: 'none', thumbs_up: 'none', thumbs_down: 'none' };
  const KEY_ACTIONS = ['playpause', 'next', 'prev', 'volume_up', 'volume_down', 'mute', 'desktop_left', 'desktop_right', 'lock'];
  const ACTION_WORDS = { playpause: 'Play / pause', next: 'Next track ⏭', prev: '⏮ Previous track', volume_up: 'Volume up 🔊', volume_down: 'Volume down 🔉', mute: 'Mute 🔇', desktop_left: '← Previous desktop', desktop_right: 'Next desktop →', lock: 'Locking 🔒' };
  let gmap = { ...GESTURE_DEFAULTS };
  const SHAPE_ICONS = { pinch: '🤏 pinch', fist: '✊ fist', palm: '✋ open hand', peace: '✌️ peace', point_up: '☝️ point', rock: '🤘 rock', thumbs_up: '👍', thumbs_down: '👎' };
  const IDLE_MS = 120_000; // no hand in view this long: it stops by itself
  const BYE_MS = 1500; // both open hands held still this long: stop
  const ACC = '#78ffe2', HOT = '#e6fffa', EDGE = 'rgba(3,39,34,0.6)', MONO = '"Martian Mono", ui-monospace, monospace';
  const HINTS = {
    draw: 'pinch to draw · fist to move · pinch with both hands to resize · wave to erase',
    mouse: 'pinch to click · hold the pinch to drag · thumb + middle finger to right-click · fist to pause',
    '3d': 'draw a square, triangle or circle to build it · pinch a shape to turn it · fist to move · wave to clear',
    gestures: 'hold a palm to stop me or pause · swipe to switch desktops · pinch and move up or down for volume · fist and move to scroll · thumbs up or down answers a prompt',
    keys: 'point at a key and pinch to type it · ⇧ for capitals · ⌫ deletes · ↵ is Enter',
  };
  // The cheat sheet's lines, one gesture each, for the mode on screen.
  const SHEET = {
    draw: ['🤏 pinch: draw', '✊ fist on a shape: move it', '🤏🤏 both hands: resize', '👋 wave: wipe it all'],
    mouse: ['☝️ move: pointer', '🤏 quick pinch: click', '🤏 hold: drag', 'thumb + middle: right-click', '✊ fist: pause'],
    '3d': ['draw ▢ △ ○: a solid', '🤏 pinch a solid: turn it', '✊ fist: move', '👋 wave: clear'],
    gestures: ['✋ hold: stop / pause', '👋 swipe: desktops', '🤏 + up/down: volume', '✊ + up/down: scroll'],
    keys: ['☝️ point at a key', '🤏 pinch: type it', '⇧ capitals · ⌫ delete'],
  };
  // Pen colours and sizes by name (the hand_tracking tool's style action); teal is the house colour.
  const COLORS = { teal: ACC, red: '#ff6b6b', coral: '#ff8a7a', orange: '#ffa94d', amber: '#ffcf5c', yellow: '#ffe066', lime: '#b6f36b', green: '#69db7c', sky: '#7cc8ff', blue: '#4dabf7', lilac: '#b9a4ff', purple: '#b197fc', pink: '#f783ac', white: '#e8fffa' };
  const WIDTHS = { thin: 2, normal: 3, thick: 6, 'extra thick': 10 };
  const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
  let style = { color: ACC, width: 3 };
  const NAMES = { draw: 'Air drawing', mouse: 'Air mouse', '3d': '3D', gestures: 'Gesture shortcuts', keys: 'Air keyboard' };
  const BAR = [['draw', '✏️ Draw'], ['mouse', '🖱 Mouse'], ['3d', '🧊 3D'], ['gestures', '👋 Gestures'], ['keys', '⌨️ Keys']];
  const DWELL_MS = 1200; // pointing at a mode on the bar this long picks it
  const CAMERA_ERRORS = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none', NotReadableError: 'busy', AbortError: 'busy' };
  const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];

  // ---------------------------------------------------------------- Google's usage metrics: refused
  // MediaPipe posts usage counts to this address with fetch (its README says so), with no option to stop it.
  let guarded = false;
  function guardFetch() {
    if (guarded) return;
    guarded = true;
    const real = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const u = typeof input === 'string' ? input : input?.url ?? String(input);
      if (/^https?:\/\/odml\.pa\.googleapis\.com\//i.test(u)) return Promise.reject(new TypeError('blocked by Jarvis'));
      return real(input, init);
    };
  }

  // ---------------------------------------------------------------- the model: downloaded once, checked every time
  const hexOf = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const good = async (bytes, spec) => bytes.byteLength === spec.size && hexOf(await crypto.subtle.digest('SHA-256', bytes)) === spec.sha256;
  // A model file (spec: url, sha256, size): from the page's cache when it's there and still passes its check, else
  // downloaded once and checked. presence.js uses it too.
  async function modelBytes(spec, getting) {
    const cache = window.caches ? await caches.open('jarvis-hands').catch(() => null) : null;
    const kept = await cache?.match(spec.url).catch(() => null);
    if (kept) {
      const bytes = new Uint8Array(await kept.arrayBuffer());
      if (await good(bytes, spec)) return bytes;
      await cache.delete(spec.url).catch(() => {});
    }
    if (getting) status(getting);
    const r = await fetch(spec.url, { cache: 'no-store' }).catch(() => null);
    if (!r?.ok) throw Object.assign(new Error(`download failed${r ? ` (${r.status})` : ''}`), { code: 'model' });
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (!(await good(bytes, spec))) throw Object.assign(new Error('the model failed its check'), { code: 'model' });
    await cache?.put(spec.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {});
    return bytes;
  }
  const FILES = { wasmLoaderPath: VENDOR + 'vision_wasm_internal.js', wasmBinaryPath: VENDOR + 'vision_wasm_internal.wasm' };
  /** MediaPipe's vision tasks, loaded once (with its metrics refused). */
  let visionP = null;
  function loadVision() {
    guardFetch();
    visionP ??= import(VENDOR + 'vision_bundle.mjs').catch((e) => { visionP = null; throw Object.assign(e, { code: 'load' }); });
    return visionP;
  }
  async function landmarker() {
    const bytes = await modelBytes(MODEL, 'Getting the hand model (8 MB, just this once)…');
    const vision = await loadVision();
    const files = FILES;
    const opts = (delegate) => ({ baseOptions: { modelAssetBuffer: bytes, delegate }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5 });
    // The GPU is quicker; some machines can't give WebGL to it, and then the CPU does.
    try { return await vision.HandLandmarker.createFromOptions(files, opts('GPU')); } catch { /* fall through */ }
    try { return await vision.HandLandmarker.createFromOptions(files, opts('CPU')); } catch (e) { throw Object.assign(e, { code: 'load' }); }
  }

  // ---------------------------------------------------------------- the picture: one canvas over the screen, clicks pass through
  let cv = null, ctx = null;
  function canvas() {
    if (cv) return;
    cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    Object.assign(cv.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '2147482900' });
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    const fit = () => { const d = devicePixelRatio || 1; cv.width = Math.round(innerWidth * d); cv.height = Math.round(innerHeight * d); paint(performance.now()); };
    addEventListener('resize', fit);
    fit();
  }

  // ---------------------------------------------------------------- what's drawn, and undo
  let shapes = [];
  let lastShapes = []; // what was on screen when it last stopped: "save my drawing" still works just after
  const history = [];
  const clone = (list) => list.map((s) => ({ ...s, pts: s.pts?.map((p) => p.slice()), at: s.at?.slice(), rot: s.rot ? { ...s.rot } : undefined }));
  const keep = () => { history.push(clone(shapes)); if (history.length > 40) history.shift(); };

  // ---------------------------------------------------------------- a session
  let S = null, starting = null;
  let note = { text: '', until: 0 };
  function status(text, sec = 4) { note = { text, until: performance.now() + sec * 1000 }; paintSoon(); }

  function setGestures(map) {
    gmap = { ...GESTURE_DEFAULTS };
    for (const [k, v] of Object.entries(map ?? {})) if (k in GESTURE_DEFAULTS && typeof v === 'string') gmap[k] = v;
  }
  async function start(mode = 'draw', device = null) {
    mode = MODES.includes(mode) ? mode : 'draw';
    if (S) { setMode(mode); return; }
    if (starting) { starting.mode = mode; return; }
    const st = (starting = { mode });
    canvas();
    status('Starting hand tracking…', 30);
    let stream = null, lm = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera support here'), { name: 'NotFoundError' });
      const video = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, ...(device ? { deviceId: { exact: String(device) } } : {}) };
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      if (starting !== st) throw Object.assign(new Error('stopped'), { code: 'stopped' });
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.srcObject = stream;
      await v.play();
      lm = await landmarker();
      if (starting !== st) throw Object.assign(new Error('stopped'), { code: 'stopped' });
      S = { mode: st.mode, stream, video: v, lm, hands: new Map(), lastSeen: performance.now(), lastFrame: -1, stroke: null, grab: null, two: null, turn: null, bye: null, mouse: mouseState(), raf: 0, kb: kbState(), since: performance.now() };
      starting = null;
      status(`${NAMES[S.mode]} on. ${cap(HINTS[S.mode])}. Hold up both open hands to stop.`, 9);
      send({ type: 'air_state', on: true, mode: S.mode });
      loop();
    } catch (e) {
      for (const t of stream?.getTracks() ?? []) t.stop();
      try { lm?.close(); } catch {}
      if (starting === st) starting = null;
      if (e?.code === 'stopped') return;
      const error = e?.code ?? CAMERA_ERRORS[e?.name] ?? 'other';
      note = { text: '', until: 0 };
      paintSoon();
      send({ type: 'air_state', on: false, mode: st.mode, error, message: String(e?.message ?? e).slice(0, 200) });
    }
  }
  function stop(why = 'asked') {
    starting = null;
    if (!S) return;
    const s = S;
    S = null;
    cancelAnimationFrame(s.raf);
    if (s.mouse.down) mouse('up', s.mouse.last);
    for (const t of s.stream.getTracks()) t.stop();
    try { s.lm.close(); } catch {}
    if (shapes.some((x) => !x.hidden)) lastShapes = clone(shapes);
    shapes = []; history.length = 0;
    status(why === 'idle' ? 'Hand tracking stopped: no hands for a while.' : 'Hand tracking off.', 3);
    send({ type: 'air_state', on: false, mode: s.mode, ...(why !== 'asked' ? { why } : {}) });
  }
  function setMode(mode) {
    if (!S || S.mode === mode) return;
    if (S.mouse.down) mouse('up', S.mouse.last);
    if (S.stroke) endStroke();
    Object.assign(S, { mode, stroke: null, grab: null, two: null, turn: null, mouse: mouseState(), kb: kbState(), since: performance.now() });
    status(`${NAMES[mode]}: ${HINTS[mode]}.`, 8);
    send({ type: 'air_state', on: true, mode });
  }
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  // ---------------------------------------------------------------- each camera frame
  function loop() {
    if (!S) return;
    const s = S;
    const t = performance.now();
    if (s.video.readyState >= 2 && s.video.currentTime !== s.lastFrame) {
      s.lastFrame = s.video.currentTime;
      let res = null;
      try { res = s.lm.detectForVideo(s.video, t); } catch (e) { console.error('air', e); }
      if (res && S === s) step(s, res, t);
    }
    if (S !== s) return;
    if (t - s.lastSeen > IDLE_MS) { stop('idle'); return; }
    paint(t);
    s.raf = requestAnimationFrame(loop);
  }

  function step(s, res, t) {
    const W = innerWidth, H = innerHeight, seen = new Set();
    (res.landmarks ?? []).forEach((lm, i) => {
      let key = res.handedness?.[i]?.[0]?.categoryName ?? 'hand';
      if (seen.has(key)) key += i;
      seen.add(key);
      let h = s.hands.get(key);
      if (!h) s.hands.set(key, (h = { key, filter: G.oneEuro(), wave: G.waveWatch(), swipe: G.swipeWatch(), pose: {}, born: t }));
      h.lm = lm;
      h.pose = G.pose(lm, h.pose);
      const [sx, sy] = G.toScreen(G.tipPoint(lm), W, H);
      h.pt = h.filter.at(sx, sy, t);
      h.waved = h.wave.push(t, 1 - G.palm(lm).x, h.pose.open);
      h.swiped = h.swipe.push(t, 1 - G.palm(lm).x, h.pose.open);
    });
    for (const [k, h] of s.hands) if (!seen.has(k)) { s.hands.delete(k); lost(s, h); }
    const list = [...s.hands.values()].sort((a, b) => a.born - b.born);
    if (list.length) s.lastSeen = t;
    if (bye(s, list, t)) return;
    if (modeBar(s, list, t)) return;
    if (thumbs(s, list, t)) return;
    if (s.mode === 'gestures') gestureStep(s, list, t);
    else if (s.mode === 'mouse') mouseStep(s, list, t);
    else if (s.mode === 'keys') keyStep(s, list, t);
    else shapeStep(s, list, t);
  }
  function lost(s, h) {
    if (s.stroke?.hand === h) endStroke();
    if (s.mouse.hand === h.key) { if (s.mouse.down) mouse('up', s.mouse.last); s.mouse = mouseState(); }
  }
  // Both hands open and still for a moment: the way out that needs no keyboard.
  function bye(s, list, t) {
    const both = list.length >= 2 && list.slice(0, 2).every((h) => h.pose.open);
    if (!both) { s.bye = null; return false; }
    const at = list.slice(0, 2).map((h) => h.pt.slice());
    if (!s.bye || s.bye.at.some((p, i) => Math.hypot(p[0] - at[i][0], p[1] - at[i][1]) > 60)) { s.bye = { t0: t, at }; return false; }
    if (t - s.bye.t0 >= BYE_MS) { stop('bye'); return true; }
    return false;
  }

  // ---------------------------------------------------------------- drawing, moving, resizing, and 3D
  function shapeStep(s, list, t) {
    const pinching = list.filter((h) => h.pose.pinch);
    // Two hands pinching: resize and turn the shape between them (or the newest one).
    if (pinching.length >= 2) {
      const [a, b] = pinching, mid = [(a.pt[0] + b.pt[0]) / 2, (a.pt[1] + b.pt[1]) / 2];
      const d = Math.hypot(b.pt[0] - a.pt[0], b.pt[1] - a.pt[1]), ang = Math.atan2(b.pt[1] - a.pt[1], b.pt[0] - a.pt[0]);
      if (s.stroke) endStroke();
      s.turn = null; s.grab = null;
      if (!s.two) {
        let i = G.hit(shapes, mid[0], mid[1], 40);
        if (i < 0) for (let j = shapes.length - 1; j >= 0 && i < 0; j--) if (!shapes[j].hidden) i = j;
        if (i < 0) return;
        keep();
        s.two = { i, d0: Math.max(20, d), a0: ang, mid0: mid, base: clone([shapes[i]])[0] };
      }
      const sh = shapes[s.two.i], base = s.two.base;
      if (!sh) { s.two = null; return; }
      const k = Math.max(0.15, Math.min(8, d / s.two.d0)), da = ang - s.two.a0;
      const dx = mid[0] - s.two.mid0[0], dy = mid[1] - s.two.mid0[1];
      if (sh.solid) { sh.size = Math.max(24, base.size * k); sh.rot.roll = base.rot.roll - da; sh.at = [base.at[0] + dx, base.at[1] + dy]; }
      else sh.pts = G.transform(base.pts, G.centre(base), k, da, dx, dy);
      sh.lit = t;
      return;
    }
    s.two = null;
    // A fist: grab the shape under it and carry it.
    const fist = list.find((h) => h.pose.fist);
    if (fist) {
      if (s.stroke) endStroke();
      if (!s.grab) {
        const i = G.hit(shapes, fist.pt[0], fist.pt[1], 30);
        if (i >= 0) keep();
        s.grab = { i, hand: fist, from: fist.pt.slice(), base: i >= 0 ? clone([shapes[i]])[0] : null };
      } else if (s.grab.i >= 0 && s.grab.hand === fist && shapes[s.grab.i]) {
        const sh = shapes[s.grab.i], dx = fist.pt[0] - s.grab.from[0], dy = fist.pt[1] - s.grab.from[1];
        if (sh.solid) sh.at = [s.grab.base.at[0] + dx, s.grab.base.at[1] + dy];
        else sh.pts = s.grab.base.pts.map(([x, y]) => [x + dx, y + dy]);
        sh.lit = t;
      }
      return;
    }
    s.grab = null;
    // One hand pinching: draw (in 3D, a pinch on a solid turns it instead).
    const p = pinching[0];
    if (p) {
      if (!s.stroke && !s.turn) {
        if (s.mode === '3d') {
          const i = G.hit(shapes, p.pt[0], p.pt[1], 0);
          if (i >= 0 && shapes[i].solid) { keep(); s.turn = { i, hand: p, from: p.pt.slice(), base: { ...shapes[i].rot } }; shapes[i].spin = false; }
        }
        if (!s.turn) s.stroke = { hand: p, pts: [p.pt.slice()] };
      }
      if (s.turn && s.turn.hand === p && shapes[s.turn.i]) {
        const sh = shapes[s.turn.i];
        sh.rot.yaw = s.turn.base.yaw + (p.pt[0] - s.turn.from[0]) * 0.012;
        sh.rot.pitch = s.turn.base.pitch + (p.pt[1] - s.turn.from[1]) * 0.012;
        sh.lit = t;
      } else if (s.stroke?.hand === p) {
        const last = s.stroke.pts[s.stroke.pts.length - 1];
        if (Math.hypot(p.pt[0] - last[0], p.pt[1] - last[1]) > 2) s.stroke.pts.push(p.pt.slice());
      }
    } else {
      if (s.stroke) endStroke();
      s.turn = null;
    }
    // A wave of an open hand wipes everything (undo brings it back).
    if (!pinching.length && list.some((h) => h.waved) && shapes.some((x) => !x.hidden)) { keep(); shapes = []; status('Wiped. Say "undo" to bring it back.', 3); }
  }
  function endStroke() {
    const s = S, st = s?.stroke;
    if (!st) return;
    s.stroke = null;
    if (G.pathLen(st.pts) < 10) return;
    keep();
    const t = performance.now();
    if (s.mode === '3d') {
      const neat = G.tidy(st.pts), kind = G.solidFor(neat.type);
      if (kind) { shapes.push(solidFrom(neat, kind, t)); return; }
      shapes.push({ ...neat, born: t, color: style.color, width: style.width });
      return;
    }
    shapes.push({ type: 'free', pts: st.pts, raw: true, born: t, color: style.color, width: style.width });
  }
  function solidFrom(neat, kind, t) {
    const [x, y, w, h] = G.bbox(neat.pts);
    const line = neat.type === 'line';
    const size = line ? Math.max(40, Math.hypot(w, h)) : Math.max(40, Math.max(w, h));
    const roll = line ? -Math.atan2(neat.pts[1][1] - neat.pts[0][1], neat.pts[1][0] - neat.pts[0][0]) + Math.PI / 2 : 0;
    return { solid: kind, at: [x + w / 2, y + h / 2], size, rot: { yaw: 0.6, pitch: 0.35, roll }, spin: true, born: t, pts: neat.pts, color: neat.color ?? style.color };
  }

  // ---------------------------------------------------------------- the air mouse
  // ---------------------------------------------------------------- gesture shortcuts
  // In every mode: a thumbs up held a moment answers an Allow prompt on screen with Allow, a thumbs down with Don't
  // allow. Only when one is showing; otherwise they do nothing.
  const held = G.holdWatch();
  function thumbs(s, list, t) {
    const h = list[0];
    if (!h) return false;
    const up = held('up', h.pose.thumbUp, t, 700), down = held('down', h.pose.thumbDown, t, 700);
    if (up || down) {
      if (R.answerPrompt?.(up)) { status(up ? 'Allowed 👍' : 'Declined 👎', 2); R.sfx?.play?.('tick'); }
      else if (s.mode === 'gestures') doGesture(up ? 'thumbs_up' : 'thumbs_down');
      return true;
    }
    return h.pose.thumbUp || h.pose.thumbDown;
  }
  // The mode bar along the top: point at a mode (not pinching) and hold still a moment to switch to it.
  function barBoxes() {
    const w = 104, h = 30, gap = 8, x0 = (innerWidth - (BAR.length * (w + gap) - gap)) / 2;
    return BAR.map(([id, label], i) => ({ id, label, x: x0 + i * (w + gap), y: 14, w, h }));
  }
  function modeBar(s, list, t) {
    const h = list[0];
    const over = h && !h.pose.pinch && !h.pose.fist ? barBoxes().find((b) => h.pt[0] >= b.x && h.pt[0] <= b.x + b.w && h.pt[1] >= b.y - 6 && h.pt[1] <= b.y + b.h + 14) : null;
    s.barOver = over?.id ?? null;
    for (const [id] of BAR) if (held(`bar:${id}`, over?.id === id && id !== s.mode, t, s.mode === 'mouse' ? DWELL_MS * 1.5 : DWELL_MS)) { setMode(id); R.sfx?.play?.('tick'); return true; }
    return !!over;
  }
  // A custom gesture fired: do what it's set to.
  function doGesture(name) {
    const a = gmap[name] ?? 'none';
    if (a === 'none') { status(`${SHAPE_ICONS[name] ?? name}: nothing set. Ask me to set it ("make peace sign mute").`, 3); return; }
    if (a === 'stop_or_pause') { if (R.hush?.()) status('Stopped ✋', 1.5); else { key('playpause'); status('Play / pause', 1.5); } return; }
    if (a === 'stop_talking') { if (R.hush?.()) status('Stopped ✋', 1.5); return; }
    if (KEY_ACTIONS.includes(a)) { key(a); status(ACTION_WORDS[a] ?? a, 1.5); return; }
    send({ type: 'air_gesture', gesture: name, action: a }); // the sidecar's actions (open an app, take a screenshot, …)
    status(`${SHAPE_ICONS[name] ?? name} → ${a.replace(/_/g, ' ')}`, 2);
  }
  // Gestures mode: an open palm held still stops Jarvis talking (or plays/pauses media); a swipe switches desktops.
  const volDial = G.dialWatch({ step: 40 }), scrollDial = G.dialWatch({ step: 28 });
  function gestureStep(s, list, t) {
    const h = list[0];
    if (!h) { volDial.reset(); scrollDial.reset(); return; }
    if (h.swiped) { doGesture(h.swiped > 0 ? 'swipe_right' : 'swipe_left'); held('palm', false, t, 0); return; }
    // Pinch and move up or down: the volume, a step every 40 px. A fist and move: scroll, like dragging the page.
    const v = volDial.push(h.pose.pinch ? h.pt[1] : null);
    if (v) { for (let i = 0; i < Math.abs(v); i++) key(v > 0 ? 'volume_up' : 'volume_down'); status(v > 0 ? 'Volume 🔊 ▲' : 'Volume 🔉 ▼', 1); }
    const sc = scrollDial.push(h.pose.fist ? h.pt[1] : null);
    if (sc) { for (let i = 0; i < Math.abs(sc); i++) key(sc > 0 ? 'scroll_down' : 'scroll_up'); status('Scrolling ↕', 1); }
    if (h.pose.pinch || h.pose.fist) return;
    const still = h.lastPt && Math.hypot(h.pt[0] - h.lastPt[0], h.pt[1] - h.lastPt[1]) < 12;
    h.lastPt = h.pt.slice();
    const shape = G.shapeOf(h.pose);
    for (const name of ['palm', 'peace', 'point_up', 'rock']) if (held(name, shape === name && still && list.length === 1, t, 800)) doGesture(name);
  }

  // ---------------------------------------------------------------- the air keyboard
  // Point at a key and pinch: it's typed into whatever app has the keyboard, one key at a time (the shell's air_type).
  function kbState() { return { shift: false, typed: '', pinched: false, hot: null, flash: null, broken: false }; }
  function keyStep(s, list, t) {
    const kb = s.kb, h = list[0];
    if (!h) { kb.hot = null; kb.pinched = false; return; }
    const keys = G.keyboard(innerWidth, innerHeight, kb.shift);
    kb.hot = G.keyAt(keys, h.pt[0], h.pt[1]);
    if (h.pose.pinch && !kb.pinched && kb.hot) {
      const k = kb.hot.key;
      kb.flash = { key: k, t };
      if (k === 'shift') kb.shift = !kb.shift;
      else typeKey(k);
    }
    kb.pinched = h.pose.pinch;
  }
  function typeKey(k) {
    const kb = S?.kb;
    if (!kb || kb.broken) return;
    if (k === 'backspace') kb.typed = kb.typed.slice(0, -1);
    else if (k === 'enter') kb.typed = '';
    else kb.typed = (kb.typed + (k === 'space' ? ' ' : k)).slice(-48);
    if (k.length === 1 && kb.shift) kb.shift = false; // one capital, like a phone
    R.sfx?.play?.('tick');
    invoke?.('air_type', { key: k }).catch((e) => {
      if (!S || S.kb.broken) return;
      S.kb.broken = true;
      status(String(e).includes('not here') ? 'The air keyboard works on Windows only for now.' : "I couldn't type that.", 4);
    });
  }
  function key(name) {
    invoke?.('air_key', { key: name }).catch((e) => status(String(e).includes('not here') ? 'That shortcut works on Windows only for now.' : "That shortcut didn't work.", 3));
  }

  function mouseState() { return { hand: null, pinchT: 0, at: null, dragging: false, down: false, rightT: 0, last: null, sent: null, hist: [], broken: false }; }
  function mouse(button, pt) {
    if (!pt || !invoke) return;
    const m = S?.mouse;
    if (button === 'down' && m) m.down = true;
    if (button === 'up' && m) m.down = false;
    invoke('air_mouse', { x: pt[0], y: pt[1], button: button ?? null }).catch((e) => {
      if (!S || S.mouse.broken) return;
      S.mouse.broken = true;
      status(String(e).includes('not here') ? "The air mouse works on Windows only for now. Back to drawing." : "I couldn't move the mouse. Back to drawing.", 5);
      setMode('draw');
    });
  }
  function mouseStep(s, list, t) {
    const m = s.mouse;
    const h = list.find((x) => x.key === m.hand) ?? list[0];
    if (!h) return;
    m.hand = h.key;
    m.hist.push([t, h.pt[0], h.pt[1]]);
    while (m.hist.length && t - m.hist[0][0] > 400) m.hist.shift();
    // Where the hand was a moment ago: a pinch pulls the fingertips together, so a click lands where they pointed.
    const before = (ms) => { const e = m.hist.find((q) => q[0] >= t - ms) ?? m.hist[m.hist.length - 1]; return [e[1], e[2]]; };
    const go = (pt) => { if (!m.sent || Math.hypot(pt[0] - m.sent[0], pt[1] - m.sent[1]) > 1) { m.sent = pt.slice(); mouse(null, pt); } m.last = pt.slice(); };
    if (h.pose.fist) return; // a fist pauses the pointer, like lifting a mouse
    if (h.pose.pinch) {
      if (!m.pinchT) { m.pinchT = t; m.at = before(120); m.dragging = false; go(m.at); return; }
      if (!m.dragging && (t - m.pinchT > 450 || Math.hypot(h.pt[0] - m.at[0], h.pt[1] - m.at[1]) > 30)) { m.dragging = true; mouse('down', m.at); }
      if (m.dragging) go(h.pt);
      return;
    }
    if (m.pinchT) {
      if (m.dragging) mouse('up', m.last ?? h.pt); else mouse('click', m.at);
      m.pinchT = 0; m.dragging = false;
      return;
    }
    if (h.pose.pinch2) { if (!m.rightT) { m.rightT = t; const at = before(120); go(at); mouse('right', at); } return; }
    m.rightT = 0;
    go(h.pt);
  }

  // ---------------------------------------------------------------- painting
  let soon = 0;
  function paintSoon() {
    if (soon || S) return;
    soon = requestAnimationFrame(function fade() {
      soon = 0;
      const t = performance.now();
      paint(t);
      if (!S && note.until > t) soon = requestAnimationFrame(fade);
    });
  }
  function line(pts, closedPath) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) { ctx.lineTo(pts[0][0] + 0.01, pts[0][1]); return; }
    for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    if (closedPath) ctx.closePath();
  }
  function pen(pts, closedPath, { glow = 0.5, width = 3, color = ACC } = {}) {
    if (!pts?.length) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    line(pts, closedPath);
    ctx.strokeStyle = EDGE; ctx.lineWidth = width + 3; ctx.shadowBlur = 0; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.shadowColor = ACC; ctx.shadowBlur = 14 * glow; ctx.stroke();
    ctx.shadowBlur = 0;
  }
  const straight = (s) => !s.raw && s.type !== 'free';
  function shapePath(s) {
    if (s.type === 'text') return label(s);
    const color = s.color ?? ACC, width = s.width ?? 3;
    if (!straight(s)) return pen(s.pts, G.closed(s), { glow: lit(s), color, width });
    ctx.beginPath();
    s.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (G.closed(s)) ctx.closePath();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = EDGE; ctx.lineWidth = width + 3; ctx.shadowBlur = 0; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.shadowColor = color; ctx.shadowBlur = 14 * lit(s); ctx.stroke();
    ctx.shadowBlur = 0;
    if (G.closed(s)) { ctx.fillStyle = `rgba(${rgbOf(color)},0.06)`; ctx.fill(); }
  }
  // A label: its text fills its box (two corners in pts), so moving and resizing it work like any shape.
  function label(s) {
    const [x, y, w, h] = G.bbox(s.pts);
    ctx.font = `600 ${Math.max(8, h * 0.78).toFixed(1)}px ${MONO}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.strokeStyle = EDGE; ctx.strokeText(s.text, x + w / 2, y + h / 2, w);
    ctx.fillStyle = s.color ?? ACC; ctx.shadowColor = s.color ?? ACC; ctx.shadowBlur = 10 * lit(s);
    ctx.fillText(s.text, x + w / 2, y + h / 2, w);
    ctx.shadowBlur = 0; ctx.textAlign = 'start';
  }
  const lit = (s) => { const t = performance.now(), a = Math.max(0, 1 - (t - (s.born ?? 0)) / 600), b = Math.max(0, 1 - (t - (s.lit ?? 0)) / 300); return 0.5 + Math.max(a, b) * 1.2; };
  function solid(s, t, dt, still = false) {
    if (s.spin && !still) s.rot.yaw += dt * 0.0005;
    const grow = still ? 1 : Math.min(1, (t - (s.born ?? 0)) / 450), k = 1 - (1 - grow) ** 3;
    const at = s.at, size = s.size * (0.3 + 0.7 * k);
    ctx.lineCap = 'round';
    for (const poly of G.SOLIDS[s.solid]()) {
      const pts = poly.map((p) => G.project(p, s.rot, size, at));
      for (let i = 1; i < pts.length; i++) {
        const z = (pts[i - 1][2] + pts[i][2]) / 2, a = 0.95 - (z + 1) * 0.33;
        ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]); ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.strokeStyle = `rgba(${rgbOf(s.color ?? ACC)},${(a * k).toFixed(3)})`; ctx.lineWidth = z < 0 ? 2.6 : 1.6;
        ctx.shadowColor = s.color ?? ACC; ctx.shadowBlur = 10 * lit(s); ctx.stroke();
      }
    }
    ctx.shadowBlur = 0;
  }
  function hand(h, mode) {
    // The hand itself, faint, where it is on the screen: so you can see what the camera sees.
    const W = innerWidth, H = innerHeight, P = h.lm.map((p) => G.toScreen(p, W, H));
    ctx.strokeStyle = 'rgba(120,255,226,0.22)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [a, b] of BONES) { ctx.moveTo(P[a][0], P[a][1]); ctx.lineTo(P[b][0], P[b][1]); }
    ctx.stroke();
    ctx.fillStyle = 'rgba(120,255,226,0.35)';
    for (const p of P) { ctx.beginPath(); ctx.arc(p[0], p[1], 2.2, 0, Math.PI * 2); ctx.fill(); }
    const shape = h.pose.pinch ? 'pinch' : G.shapeOf(h.pose);
    if (shape) {
      // What the camera thinks the hand is doing, by the hand: so a gesture that isn't read is easy to spot.
      const [lx, ly] = P[9];
      ctx.font = `500 11px ${MONO}`; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(6,22,24,0.75)'; const tw = ctx.measureText(SHAPE_ICONS[shape] ?? shape).width + 12;
      ctx.fillRect(lx - tw / 2, ly - 46, tw, 18);
      ctx.fillStyle = '#dcfff6'; ctx.textBaseline = 'middle'; ctx.fillText(SHAPE_ICONS[shape] ?? shape, lx, ly - 37);
      ctx.textAlign = 'start';
    }
    if (mode === 'mouse' || mode === 'gestures') return; // the real pointer is the cursor; gestures need none
    const [x, y] = h.pt;
    ctx.lineWidth = 2; ctx.strokeStyle = h.pose.pinch ? HOT : ACC; ctx.shadowColor = ACC; ctx.shadowBlur = 10;
    ctx.beginPath();
    if (h.pose.fist) ctx.rect(x - 9, y - 9, 18, 18);
    else ctx.arc(x, y, h.pose.pinch ? 5 : 11, 0, Math.PI * 2);
    if (h.pose.pinch) { ctx.fillStyle = HOT; ctx.fill(); } else ctx.stroke();
    ctx.shadowBlur = 0;
  }
  function chip(t) {
    const show = note.until > t ? note.text : S && S.hands.size === 0 && t - S.lastSeen > 1500 ? 'Show me a hand…' : '';
    if (!show) return;
    const a = note.until > t ? Math.min(1, (note.until - t) / 500) : 0.8;
    ctx.font = `500 12px ${MONO}`;
    const w = Math.min(innerWidth - 40, ctx.measureText(show).width + 32), x = (innerWidth - w) / 2, y = innerHeight - 92;
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(6,22,24,0.9)'; ctx.strokeStyle = 'rgba(120,255,226,0.5)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, 30, 15) : ctx.rect(x, y, w, 30); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#dcfff6'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.fillText(show, innerWidth / 2, y + 15, w - 24);
    ctx.globalAlpha = 1; ctx.textAlign = 'start';
  }
  // ---------------------------------------------------------------- help on screen while it runs
  const box = (x, y, w, h, r = 10) => { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); };
  // A small mirrored camera picture in the corner, so it's plain whether the hand is in view. Never saved or sent.
  function preview(s) {
    const v = s.video, vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return;
    const w = 168, h = Math.round((w * vh) / vw), x = innerWidth - w - 18, y = innerHeight - h - 18;
    ctx.save();
    box(x, y, w, h, 12); ctx.clip();
    ctx.globalAlpha = 0.85;
    ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(v, 0, 0, w, h);
    ctx.restore();
    ctx.strokeStyle = s.hands.size ? ACC : 'rgba(255,120,120,0.8)'; ctx.lineWidth = 2; box(x, y, w, h, 12); ctx.stroke();
    ctx.font = `500 10px ${MONO}`; ctx.fillStyle = s.hands.size ? ACC : '#ffb3b3';
    ctx.fillText(s.hands.size ? `● ${s.hands.size} hand${s.hands.size > 1 ? 's' : ''}` : '● no hand in view', x + 8, y - 8);
  }
  // The cheat sheet: this mode's gestures, top left, fainter after a while.
  function sheet(s, t) {
    const lines = SHEET[s.mode] ?? [], a = t - s.since < 15000 ? 0.95 : 0.55;
    const w = 236, h = 30 + lines.length * 18 + 22, x = 18, y = 60;
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(6,22,24,0.86)'; ctx.strokeStyle = 'rgba(120,255,226,0.45)'; ctx.lineWidth = 1; box(x, y, w, h); ctx.fill(); ctx.stroke();
    ctx.textBaseline = 'middle'; ctx.textAlign = 'start';
    ctx.font = `600 12px ${MONO}`; ctx.fillStyle = ACC; ctx.fillText(NAMES[s.mode], x + 12, y + 16);
    ctx.font = `400 11px ${MONO}`; ctx.fillStyle = '#dcfff6';
    lines.forEach((l, i) => ctx.fillText(l, x + 12, y + 36 + i * 18, w - 20));
    ctx.fillStyle = 'rgba(220,255,246,0.6)'; ctx.fillText('🙌 both hands up: stop', x + 12, y + 36 + lines.length * 18, w - 20);
    ctx.globalAlpha = 1;
  }
  // The mode bar: point at one and hold to switch.
  function bar(s) {
    ctx.font = `500 11px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const b of barBoxes()) {
      const on = b.id === s.mode, hot = b.id === s.barOver;
      ctx.fillStyle = on ? 'rgba(120,255,226,0.9)' : hot ? 'rgba(120,255,226,0.3)' : 'rgba(6,22,24,0.8)';
      ctx.strokeStyle = 'rgba(120,255,226,0.55)'; ctx.lineWidth = 1; box(b.x, b.y, b.w, b.h, 15); ctx.fill(); ctx.stroke();
      ctx.fillStyle = on ? '#032722' : '#dcfff6'; ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2);
    }
    ctx.textAlign = 'start';
  }
  // A ring that fills by the hand while a gesture is held, so it's clear something is about to happen.
  function holdRing(s, t) {
    const p = held.progress(t), h = [...s.hands.values()][0];
    if (!p || !h) return;
    const [x, y] = h.pt;
    ctx.strokeStyle = 'rgba(120,255,226,0.25)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = HOT; ctx.shadowColor = ACC; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + p.u * Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0;
  }
  function drawKeyboard(s, t) {
    const kb = s.kb, keys = G.keyboard(innerWidth, innerHeight, kb.shift);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const k of keys) {
      const hot = kb.hot?.key === k.key, flash = kb.flash?.key === k.key && t - kb.flash.t < 220, on = k.key === 'shift' && kb.shift;
      ctx.fillStyle = flash ? HOT : hot ? 'rgba(120,255,226,0.45)' : on ? 'rgba(120,255,226,0.3)' : 'rgba(6,22,24,0.82)';
      ctx.strokeStyle = 'rgba(120,255,226,0.6)'; ctx.lineWidth = hot ? 2 : 1; box(k.x, k.y, k.w, k.h, 8); ctx.fill(); ctx.stroke();
      ctx.font = `600 ${k.label.length > 1 && k.label !== 'space' ? 18 : 16}px ${MONO}`; ctx.fillStyle = flash ? '#032722' : '#dcfff6';
      ctx.fillText(k.label, k.x + k.w / 2, k.y + k.h / 2);
    }
    const top = keys[0].y - 44, w = Math.min(innerWidth * 0.6, 640), x = (innerWidth - w) / 2;
    ctx.fillStyle = 'rgba(6,22,24,0.86)'; box(x, top, w, 32, 8); ctx.fill();
    ctx.font = `500 14px ${MONO}`; ctx.fillStyle = '#dcfff6';
    ctx.fillText(`${kb.typed}${Math.floor(t / 500) % 2 ? '▏' : ' '}`, innerWidth / 2, top + 16, w - 20);
    ctx.textAlign = 'start';
  }
  let lastPaint = 0;
  function paint(t) {
    if (!ctx) return;
    const dt = lastPaint ? Math.min(100, t - lastPaint) : 16;
    lastPaint = t;
    const d = devicePixelRatio || 1;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const s of shapes) { if (s.hidden) continue; if (s.solid) solid(s, t, dt); else shapePath(s); }
    if (S?.stroke) pen(S.stroke.pts, false, { glow: 1, color: style.color, width: style.width });
    if (S?.mode === 'keys') drawKeyboard(S, t);
    if (S) for (const h of S.hands.values()) hand(h, S.mode);
    if (S) { preview(S); sheet(S, t); bar(S); holdRing(S, t); }
    if (S?.bye) {
      // Holding both hands up: a ring fills until it stops.
      const u = Math.min(1, (t - S.bye.t0) / BYE_MS), cx = innerWidth / 2, cy = innerHeight / 2;
      ctx.strokeStyle = ACC; ctx.lineWidth = 4; ctx.shadowColor = ACC; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.arc(cx, cy, 34, -Math.PI / 2, -Math.PI / 2 + u * Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0;
    }
    chip(t);
  }

  // ---------------------------------------------------------------- saving: the drawing as a PNG
  // Cropped to what's drawn (with a margin), on the overlay's dark glass so the teal lines show, at twice the
  // screen's size for crisp lines (capped at 4096 px a side). Solids are kept as they're turned right now.
  function picture(list) {
    const vis = list.filter((s) => !s.hidden && (s.solid || s.pts?.length));
    if (!vis.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of vis) {
      const [x, y, w, h] = s.solid ? [s.at[0] - s.size * 0.65, s.at[1] - s.size * 0.65, s.size * 1.3, s.size * 1.3] : G.bbox(s.pts);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
    }
    const pad = 40, w = Math.max(64, x1 - x0 + pad * 2), h = Math.max(64, y1 - y0 + pad * 2);
    const k = Math.min(2, 4096 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const screen = ctx;
    ctx = c.getContext('2d');
    try {
      ctx.fillStyle = '#061618'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.setTransform(k, 0, 0, k, (pad - x0) * k, (pad - y0) * k);
      const t = performance.now() + 10_000; // long after they were born: no growing, no flash
      for (const s of vis) { if (s.solid) solid(s, t, 0, true); else shapePath(s); }
      return { data: c.toDataURL('image/png').split(',')[1] ?? '', w: c.width, h: c.height };
    } finally { ctx = screen; }
  }

  // ---------------------------------------------------------------- what the sidecar asks for
  function act(m) {
    const t = performance.now();
    if (m.action === 'pose') {
      const h = S ? [...S.hands.values()][0] : null;
      send({ type: 'air_shapes', id: m.id, on: !!S, mode: S?.mode ?? null, shapes: [], pose: h ? (h.pose.pinch ? 'pinch' : G.shapeOf(h.pose)) : null });
      return;
    }
    if (m.action === 'describe') { send({ type: 'air_shapes', id: m.id, on: !!S, mode: S?.mode ?? null, shapes: G.describe(shapes, R.origin) }); return; }
    if (m.action === 'save') {
      const list = shapes.some((s) => !s.hidden) ? shapes : lastShapes;
      const png = picture(list);
      send({ type: 'air_shapes', id: m.id, on: !!S, mode: S?.mode ?? null, shapes: G.describe(list, R.origin), ...(png ? { png: png.data, w: png.w, h: png.h } : {}) });
      return;
    }
    if (m.action === 'undo') { if (history.length) shapes = history.pop(); }
    else if (m.action === 'clear') { if (shapes.length) { keep(); shapes = []; } }
    else if (m.action === 'tidy') {
      if (shapes.some((s) => s.raw)) { keep(); shapes = shapes.map((s) => (s.raw ? { ...G.tidy(s.pts), born: t, color: s.color, width: s.width } : s)); }
    } else if (m.action === 'make3d') {
      keep();
      shapes = shapes.map((s) => { if (s.solid) return s; const neat = s.raw ? { ...G.tidy(s.pts), color: s.color } : s, kind = G.solidFor(neat.type); return kind ? solidFrom(neat, kind, t) : s; });
      setMode('3d');
    } else if (m.action === 'style') {
      const color = COLORS[String(m.color ?? '').toLowerCase()], width = WIDTHS[String(m.width ?? '').toLowerCase()];
      if (color) style.color = color;
      if (width) style.width = width;
      const vis = shapes.filter((s) => !s.hidden);
      const targets = m.to === 'all' ? vis : m.to === 'last' ? vis.slice(-1) : [];
      if (targets.length) { keep(); for (const s of targets) { if (color) s.color = color; if (width && !s.solid && s.type !== 'text') s.width = width; s.lit = t; } }
    } else if (m.action === 'label' && m.text) {
      // Under the newest shape, else in the middle of the screen; in the pen's colour.
      keep();
      canvas();
      const text = String(m.text).slice(0, 80), size = 22;
      ctx.font = `600 ${size}px ${MONO}`;
      const w = ctx.measureText(text).width + 8, h = size * 1.3;
      const last = [...shapes].reverse().find((s) => !s.hidden);
      let cx = innerWidth / 2, cy = innerHeight / 2;
      if (last) { const [bx, by, bw, bh] = last.solid ? [last.at[0] - last.size / 2, last.at[1] - last.size / 2, last.size, last.size] : G.bbox(last.pts); cx = bx + bw / 2; cy = Math.min(innerHeight - h, by + bh + h * 0.9); }
      shapes.push({ type: 'text', text, pts: [[cx - w / 2, cy - h / 2], [cx + w / 2, cy + h / 2]], color: style.color, born: t });
    } else if (m.action === 'add' && G.SOLID_NAMES.includes(m.shape)) {
      keep();
      const size = Math.min(innerWidth, innerHeight) * 0.28, n = shapes.filter((s) => s.solid).length;
      shapes.push({ solid: m.shape, at: [innerWidth / 2 + ((n % 3) - 1) * size * 1.2, innerHeight / 2], size, rot: { yaw: 0.6, pitch: 0.35, roll: 0 }, spin: true, born: t, pts: [], color: style.color });
      if (S && S.mode !== '3d') setMode('3d');
    }
    canvas();
    if (!S) paintSoon(); else paint(t);
  }

  R.air = {
    handle(m) {
      if (m.kind === 'air') { if (m.gestures) setGestures(m.gestures); if (m.on) start(m.mode, m.device); else stop(m.why ?? 'asked'); }
      else if (m.kind === 'air_do') act(m);
      else if (m.kind === 'air_gestures') setGestures(m.map);
    },
    get active() { return !!S; },
    get mode() { return S?.mode ?? null; },
    // For presence.js: the same checked model download and MediaPipe loader.
    modelBytes: (spec) => modelBytes(spec, null), vision: loadVision, files: FILES,
  };
})();
