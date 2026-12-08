// Hand tracking: draw, move shapes, steer the mouse, type, play piano and drums and build 3D shapes with your hands in
// the air. Google's MediaPipe hand landmarker runs here in the overlay (WASM shipped in jarvis/vendor/mediapipe, copied
// from the sidecar's pinned npm package by build.sh), on frames from the camera, so no picture leaves the computer. Its
// model (8 MB) is downloaded once from Google's storage, checked against a pinned SHA-256 and kept in the page's cache.
// MediaPipe's usage metrics to Google are refused (the fetch guard below).
// The sidecar (air.mjs) starts and stops it, needs "Use the camera" and "Hand tracking" on, and asks for actions:
//   ui({kind:'air', on, mode?, device?, gestures?, feel?, standby?}) → start (or switch mode) / stop
//   ui({kind:'air_do', action, …})                     → tidy | clear | undo | make3d | add | describe | save | pose |
//                                                        style | label | fill | totext | type | page | pages | solids |
//                                                        physics | copy | point_look
//   ui({kind:'air_gestures', map})                     → what each held gesture does (custom gestures)
//   ui({kind:'air_feel', feel, standby?})              → how it feels (reach, pointer, speed, smoothing, holds, hand, …)
//   {type:'air_state', on, mode, error?, message?, standby?} ← started, stopped, waiting for a palm, or why it couldn't
//   {type:'air_shapes', id, shapes, png?, w?, h?, …}   ← answers to the sidecar's questions
//   {type:'air_feel', patch}                           ← calibration learnt something (reach box, pinch): saved there
//   {type:'air_write', png, w, h}                      ← air handwriting to read and type (write mode)
// The air mouse moves the real pointer through the shell (air_mouse), keys and typing go through air_key and air_type
// (Windows only for now). Gestures and the arithmetic live in airgesture.js; sounds for piano and drums in airmusic.js.
(() => {
  const R = window.Alfred;
  if (!R || typeof document === 'undefined' || !R.airGesture) return;
  const G = R.airGesture;
  const invoke = window.__TAURI__?.core?.invoke;
  const send = (msg) => invoke?.('sidecar_send', { msg }).catch(() => {});
  const MODEL = {
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1', size: 7819105,
  };
  const VENDOR = new URL('jarvis/vendor/mediapipe/', document.baseURI).href;
  // The modes on the bar, and the ones that come and go (practice, the tester, calibrating, waiting for a palm).
  const MODES = ['draw', 'mouse', '3d', 'gestures', 'windows', 'keys', 'write', 'spell', 'piano', 'drums', 'fruit'];
  const PASSING = ['practice', 'test', 'calibrate', 'pinchlearn', 'standby'];
  // Custom gestures: a held shape or a swipe → an action. The sidecar sends the user's own; these are the defaults.
  const GESTURE_DEFAULTS = { swipe_left: 'desktop_left', swipe_right: 'desktop_right', palm: 'stop_or_pause', peace: 'none', point_up: 'none', rock: 'none', thumbs_up: 'none', thumbs_down: 'none' };
  const KEY_ACTIONS = ['playpause', 'next', 'prev', 'volume_up', 'volume_down', 'mute', 'desktop_left', 'desktop_right', 'lock'];
  const ACTION_WORDS = { playpause: 'Play / pause', next: 'Next track ⏭', prev: '⏮ Previous track', volume_up: 'Volume up 🔊', volume_down: 'Volume down 🔉', mute: 'Mute 🔇', desktop_left: '← Previous desktop', desktop_right: 'Next desktop →', lock: 'Locking 🔒' };
  let gmap = { ...GESTURE_DEFAULTS };
  const SHAPE_ICONS = { pinch: '🤏 pinch', fist: '✊ fist', palm: '✋ open hand', peace: '✌️ peace', point_up: '☝️ point', rock: '🤘 rock', thumbs_up: '👍', thumbs_down: '👎' };
  // How it feels, fitted to them (the panel's "Hand feel"; saved by the sidecar).
  const FEEL0 = { box: null, aim: 'tips', pointer: 'absolute', speed: 1, smooth: 'normal', hold: 'normal', hand: 'any', pinch: null, rest: true, nearest: true, sounds: true, magnet: true, dwell: false, wake: false, keyboard: 'normal' };
  let feel = { ...FEEL0 }, standbyOk = false;
  const holdMs = (ms) => ms * (G.HOLDS[feel.hold] ?? 1);
  const sound = (name, arg) => { if (feel.sounds) R.sfx?.play?.(name, arg); };
  const IDLE_MS = 120_000; // no hand in view this long: it stops by itself
  const BYE_MS = 1500; // both open hands held still this long: stop
  const ACC = '#78ffe2', HOT = '#e6fffa', EDGE = 'rgba(3,39,34,0.6)', MONO = '"Martian Mono", ui-monospace, monospace';
  const HINTS = {
    draw: 'pinch to draw · fist to move · swipe for a new page · pick a pen on the right',
    mouse: 'pinch to click · hold the pinch to drag · thumb + middle finger to right-click · fist to pause',
    '3d': 'draw a square, triangle or circle to build it · pinch a shape to turn it · fist to move · ✌️ over one copies it',
    gestures: 'hold a palm to stop me or pause · swipe to switch desktops · pinch and move up or down for volume · fist and move to scroll',
    keys: 'point at a key and pinch to type it · or pinch and glide across the letters for a whole word',
    write: 'pinch and write words in the box · stop for a moment and I type what you wrote',
    spell: 'show a letter (A B C D F I L O U V W Y) and hold it · 👍 space · 👎 delete',
    piano: 'hold your hands over the keys and tap a finger down to play',
    drums: 'strike down at a drum, like holding sticks',
    windows: 'fist and swing: snap the window · open-hand swipe: other monitor · swipe up or down: maximise or minimise · ✌️: switch apps',
    fruit: 'swipe your finger fast through the fruit · miss three and it\'s over · never touch a bomb',
  };
  // The cheat sheet's lines, one gesture each, for the mode on screen.
  const SHEET = {
    draw: ['🤏 pinch: draw', '✊ fist on a shape: move it', '🤏🤏 both hands: resize', '👋 swipe: next / last page', '👋 wave: wipe the page', 'pens: point at one on the right'],
    mouse: ['☝️ move: pointer', '🤏 quick pinch: click', '🤏 hold: drag', 'thumb + middle: right-click', '✊ fist: pause (lift)'],
    '3d': ['draw ▢ △ ○: a solid', '🤏 pinch a solid: turn it', '✊ fist: move (drops onto others)', '✌️ hold over one: copy', '👋 wave: clear'],
    gestures: ['✋ hold: stop / pause', '👋 swipe: desktops', '🤏 + up/down: volume', '✊ + up/down: scroll'],
    keys: ['☝️ point at a key', '🤏 pinch: type it', '🤏 glide: a whole word', 'pinch a suggestion to use it'],
    write: ['🤏 pinch: write', 'pause: I read it and type it', '👋 wave: start again'],
    spell: ['hold a letter still', '👍 space · 👎 delete', 'A B C D F I L O U V W Y'],
    piano: ['hands over the keys', 'tap a finger down: a note', 'both hands play'],
    drums: ['strike down at a drum', 'harder: louder', 'both hands play'],
    windows: ['✊ swing left/right: snap', '✋ swipe left/right: other screen', '✋ swipe up/down: max / min', '✌️ hold, move: switch apps', '☝️ hold: all windows'],
    fruit: ['☝️ swipe fast through fruit', '💣 never slice a bomb', '3 misses and it\'s over', '🤏 pinch to play again'],
    practice: ['follow the steps'], test: ['what the camera sees'], calibrate: ['reach around'], pinchlearn: ['open, then pinch'],
  };
  // Pen colours and sizes by name (the hand_tracking tool's style action); teal is the house colour.
  const COLORS = { teal: ACC, red: '#ff6b6b', coral: '#ff8a7a', orange: '#ffa94d', amber: '#ffcf5c', yellow: '#ffe066', lime: '#b6f36b', green: '#69db7c', sky: '#7cc8ff', blue: '#4dabf7', lilac: '#b9a4ff', purple: '#b197fc', pink: '#f783ac', white: '#e8fffa' };
  const WIDTHS = { thin: 2, normal: 3, thick: 6, 'extra thick': 10 };
  const PENS = [['pen', '✏️', 'Pen'], ['highlighter', '🖍', 'Highlighter'], ['glow', '✨', 'Glow'], ['rainbow', '🌈', 'Rainbow'], ['eraser', '🧽', 'Eraser'], ['fill', '🪣', 'Fill']];
  const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
  let style = { color: ACC, width: 3, pen: 'pen' };
  const NAMES = { draw: 'Air drawing', mouse: 'Air mouse', '3d': '3D', gestures: 'Gesture shortcuts', keys: 'Air keyboard', write: 'Air writing', spell: 'Fingerspelling', piano: 'Air piano', drums: 'Air drums', fruit: 'Fruit slicer', windows: 'Window control', practice: 'Practice', test: 'Gesture tester', calibrate: 'Fitting your reach', pinchlearn: 'Learning your pinch', standby: 'Waiting for a palm' };
  const BAR = [['draw', '✏️ Draw'], ['mouse', '🖱 Mouse'], ['3d', '🧊 3D'], ['gestures', '👋 Gestures'], ['windows', '🪟 Windows'], ['keys', '⌨️ Keys'], ['write', '✍️ Write'], ['spell', '🤟 Spell'], ['piano', '🎹 Piano'], ['drums', '🥁 Drums'], ['fruit', '🍉 Fruit']];
  const DWELL_MS = 1200; // pointing at a mode on the bar this long picks it
  const CAMERA_ERRORS = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none', NotReadableError: 'busy', AbortError: 'busy' };
  const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
  const TIPS = [8, 12, 16, 20];

  // ---------------------------------------------------------------- Google's usage metrics: refused
  // MediaPipe posts usage counts to this address with fetch (its README says so), with no option to stop it.
  let guarded = false;
  function guardFetch() {
    if (guarded) return;
    guarded = true;
    const real = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const u = typeof input === 'string' ? input : input?.url ?? String(input);
      if (/^https?:\/\/odml\.pa\.googleapis\.com\//i.test(u)) return Promise.reject(new TypeError('blocked by Alfred'));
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

  // ---------------------------------------------------------------- what's drawn (pages of it), and undo
  let shapes = [];
  let pages = [shapes], page = 0; // whiteboard pages: shapes is always pages[page]
  let lastShapes = []; // what was on screen when it last stopped: "save my drawing" still works just after
  let lastPages = [];
  let physics = false; // solids fall and bounce (3D)
  const history = [];
  const clone = (list) => list.map((s) => ({ ...s, pts: s.pts?.map((p) => p.slice()), at: s.at?.slice(), rot: s.rot ? { ...s.rot } : undefined, v: s.v?.slice() }));
  const keep = () => { history.push({ page, list: clone(shapes) }); if (history.length > 40) history.shift(); };
  const setShapes = (list) => { shapes = list; pages[page] = list; };
  function goPage(n) {
    pages[page] = shapes;
    page = Math.max(0, n);
    while (pages.length <= page) pages.push([]);
    shapes = pages[page];
    history.length = 0;
    status(`Page ${page + 1} of ${pages.length}`, 2);
    sound('page');
  }

  // ---------------------------------------------------------------- a session
  let S = null, starting = null, lastMode = 'draw';
  let note = { text: '', until: 0 };
  function status(text, sec = 4) { note = { text, until: performance.now() + sec * 1000 }; paintSoon(); }

  function setGestures(map) {
    gmap = { ...GESTURE_DEFAULTS };
    for (const [k, v] of Object.entries(map ?? {})) if (k in GESTURE_DEFAULTS && typeof v === 'string') gmap[k] = v;
  }
  function setFeel(f, standby) {
    const smooth = feel.smooth;
    feel = { ...FEEL0 };
    for (const [k, v] of Object.entries(f ?? {})) if (k in FEEL0 && v !== undefined) feel[k] = v;
    if (S && smooth !== feel.smooth) for (const h of S.hands.values()) h.filter = G.oneEuro(G.SMOOTHING[feel.smooth] ?? G.SMOOTHING.normal);
    if (standby !== undefined) standbyOk = !!standby;
    // Waking with a palm: the camera waits (slowly) while hand tracking is otherwise off.
    if (standbyOk && feel.wake && !S && !starting) start('standby');
    else if ((!standbyOk || !feel.wake) && S?.mode === 'standby') stop('asked');
  }
  async function start(mode = 'draw', device = null) {
    mode = MODES.includes(mode) || PASSING.includes(mode) ? mode : 'draw';
    if (S) { setMode(mode); return; }
    if (starting) { starting.mode = mode; return; }
    const st = (starting = { mode, device });
    canvas();
    if (mode !== 'standby') status('Starting hand tracking…', 30);
    let stream = null, lm = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera support here'), { name: 'NotFoundError' });
      // A faster camera means less lag between the hand and the pointer (most webcams do 30, some 60).
      const video = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60, min: 15 }, ...(device ? { deviceId: { exact: String(device) } } : {}) };
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false }).catch((e) => (e?.name === 'OverconstrainedError' ? navigator.mediaDevices.getUserMedia({ video: device ? { deviceId: { exact: String(device) } } : true, audio: false }) : Promise.reject(e)));
      if (starting !== st) throw Object.assign(new Error('stopped'), { code: 'stopped' });
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.srcObject = stream;
      await v.play();
      lm = await landmarker();
      if (starting !== st) throw Object.assign(new Error('stopped'), { code: 'stopped' });
      S = fresh({ mode: st.mode, stream, video: v, lm, device: st.device, hands: new Map(), lastSeen: performance.now(), lastFrame: -1, lastDetect: 0, raf: 0, vfc: 0, fps: 0, frames: [] });
      starting = null;
      if (S.mode === 'standby') send({ type: 'air_state', on: false, standby: true });
      else { lastMode = MODES.includes(S.mode) ? S.mode : lastMode; status(`${NAMES[S.mode]} on. ${cap(HINTS[S.mode] ?? '')}. Hold up both open hands to stop.`, 9); send({ type: 'air_state', on: true, mode: S.mode }); }
      if (S.mode === 'piano' || S.mode === 'drums') R.airMusic?.wake();
      // New camera frames are read as they arrive (no waiting for the next screen refresh); painting runs on its own.
      const s = S;
      if (v.requestVideoFrameCallback) { const onFrame = () => { if (S !== s) return; detect(s, performance.now()); s.vfc = v.requestVideoFrameCallback(onFrame); }; s.vfc = v.requestVideoFrameCallback(onFrame); }
      loop();
    } catch (e) {
      if (S && S.stream === stream) { cancelAnimationFrame(S.raf); S = null; }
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
  /** A session's per-mode state, fresh, with what its mode needs (so starting straight into a mode, as "Fit my reach"
   *  does when hand tracking is off, sets up the same as switching to it). */
  function fresh(base) {
    const t = performance.now(), m = base.mode;
    return Object.assign(base, {
      since: performance.now(), stroke: null, grab: null, two: null, turn: null, bye: null, mouse: mouseState(), kb: kbState(),
      pad: G.trackpad([innerWidth / 2, innerHeight / 2]), padFilter: G.oneEuro(G.SMOOTHING.normal), dwell: G.dwellWatch(),
      prac: null, dots: m === 'practice' ? practiceDots() : [], calib: m === 'calibrate' ? { t0: t, pts: [] } : null,
      pinchL: m === 'pinchlearn' ? { t0: t, open: [], closed: [] } : null, write: { strokes: [], last: 0, sent: 0 }, spell: { letter: null, shown: 0 },
      fruit: null, blades: [], lit: new Map(), ringAt: null, hintAt: 0, lightAt: 0, luma: null, barOver: null, penOver: null, after: base.after ?? null,
    });
  }
  function stop(why = 'asked') {
    starting = null;
    if (!S) return;
    const s = S;
    S = null;
    cancelAnimationFrame(s.raf);
    try { if (s.vfc) s.video.cancelVideoFrameCallback?.(s.vfc); } catch {}
    if (s.mouse.down) mouse('up', s.mouse.last);
    letGoAlt(s);
    for (const t of s.stream.getTracks()) t.stop();
    try { s.lm.close(); } catch {}
    pages[page] = shapes;
    if (pages.some((p) => p.some((x) => !x.hidden))) { lastShapes = clone(shapes); lastPages = pages.map(clone); }
    shapes = []; pages = [shapes]; page = 0; history.length = 0; physics = false;
    const quiet = s.mode === 'standby';
    if (!quiet) status(why === 'idle' ? 'Hand tracking stopped: no hands for a while.' : 'Hand tracking off.', 3);
    else paintSoon();
    send({ type: 'air_state', on: false, mode: s.mode, ...(why !== 'asked' ? { why } : {}) });
    // Back to waiting for a palm, when that's on (a moment later, so the camera can settle).
    if (standbyOk && feel.wake && !quiet) setTimeout(() => { if (!S && !starting && standbyOk && feel.wake) start('standby', s.device); }, 2500);
  }
  function setMode(mode, after = null) {
    if (!S || S.mode === mode) return;
    letGoAlt(S);
    if (S.mouse.down) mouse('up', S.mouse.last);
    if (S.stroke) endStroke();
    const was = S.mode;
    S.mode = mode;
    fresh(S);
    S.after = after ?? (PASSING.includes(mode) ? (MODES.includes(was) ? was : lastMode) : null);
    if (MODES.includes(mode)) lastMode = mode;
    if (mode === 'piano' || mode === 'drums') R.airMusic?.wake();
    if (mode !== 'standby') {
      status(`${NAMES[mode]}${HINTS[mode] ? `: ${HINTS[mode]}` : ''}.`, 8);
      if (was !== 'standby') sound('expand');
    }
    send({ type: 'air_state', on: mode !== 'standby', mode, ...(mode === 'standby' ? { standby: true } : {}) });
  }
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

  // ---------------------------------------------------------------- each camera frame
  // A slip in one frame's work is logged (once each) and the camera keeps going, instead of the whole thing stopping.
  const slipped = new Set();
  function safely(what, fn) {
    try { fn(); } catch (e) { if (!slipped.has(what)) { slipped.add(what); console.error(`air ${what}`, e); } }
  }
  function detect(s, t) {
    if (s.video.readyState < 2 || s.video.currentTime === s.lastFrame) return;
    // Waiting for a palm needs only a few looks a second.
    if (s.mode === 'standby' && t - s.lastDetect < 200) return;
    // Battery saver: about 15 looks a second (still smooth enough to point with).
    if (R.saver && t - s.lastDetect < 64) return;
    s.lastFrame = s.video.currentTime; s.lastDetect = t;
    s.frames.push(t); while (s.frames.length && t - s.frames[0] > 1000) s.frames.shift();
    let res = null;
    try { res = s.lm.detectForVideo(s.video, t); } catch (e) { console.error('air', e); }
    if (res && S === s) safely('step', () => step(s, res, t));
  }
  function loop() {
    if (!S) return;
    const s = S;
    const t = performance.now();
    if (!s.video.requestVideoFrameCallback) detect(s, t);
    if (S !== s) return;
    if (s.mode !== 'standby' && t - s.lastSeen > IDLE_MS) { stop('idle'); return; }
    if (physics) safely('physics', () => fall(t));
    if (s.mode === 'fruit') safely('fruit', () => fruitTick(s, t));
    safely('paint', () => paint(t));
    s.raf = requestAnimationFrame(loop);
  }

  function step(s, res, t) {
    const W = innerWidth, H = innerHeight, seen = new Set();
    s.ringAt = null; // where a hold ring shows: set again below by whatever is being held
    // The reach: their own (calibrated) or the middle of the picture, narrower as the speed goes up. Calibrating
    // itself maps with the default, so the sweep isn't squeezed by the old one.
    const box = s.mode === 'calibrate' ? G.reachFor(null, 1) : G.reachFor(feel.box, feel.pointer === 'trackpad' ? 1 : feel.speed);
    s.box = box;
    (res.landmarks ?? []).forEach((lm, i) => {
      const label = res.handedness?.[i]?.[0]?.categoryName ?? null;
      let key = label ?? 'hand';
      if (seen.has(key)) key += i;
      seen.add(key);
      let h = s.hands.get(key);
      if (!h) s.hands.set(key, (h = { key, filter: G.oneEuro(G.SMOOTHING[feel.smooth] ?? G.SMOOTHING.normal), wave: G.waveWatch(), swipe: G.swipeWatch(), strike: G.strikeWatch(), pose: {}, presses: [false, false, false, false], born: t }));
      h.lm = lm;
      h.side = G.sideOf(label);
      h.size = G.handSize(lm);
      h.wasPinch = !!h.pose.pinch;
      h.pose = G.pose(lm, h.pose, feel.pinch);
      h.raw = G.toScreenBox(G.aimPoint(lm, feel.aim), W, H, box);
      h.pt = h.filter.at(h.raw[0], h.raw[1], t);
      h.rest = !!feel.rest && G.resting(lm, feel.box) && !['calibrate', 'test', 'pinchlearn'].includes(s.mode);
      h.waved = h.wave.push(t, 1 - G.palm(lm).x, h.pose.open);
      h.swiped = h.swipe.push(t, 1 - G.palm(lm).x, h.pose.open);
    });
    for (const [k, h] of s.hands) if (!seen.has(k)) { s.hands.delete(k); lost(s, h); }
    let list = [...s.hands.values()].sort((a, b) => a.born - b.born);
    // Only the person at the computer: hands far smaller than the biggest are someone behind them.
    if (feel.nearest && list.length > 1) { const ok = G.nearest(list.map((h) => h.size)); for (const [i, h] of list.entries()) h.far = !ok[i]; } else for (const h of list) h.far = false;
    for (const h of list) h.off = feel.hand !== 'any' && !!h.side && h.side !== feel.hand;
    const active = list.filter((h) => !h.rest && !h.far);
    const primary = active.filter((h) => !h.off);
    // Two-hand gestures may use the other hand, but only alongside theirs.
    const usable = primary.length ? [...primary, ...active.filter((h) => h.off)] : [];
    s.primary = primary[0] ?? null;
    if (list.length) s.lastSeen = t;
    hints(s, list, t);
    if (s.mode !== 'piano' && s.mode !== 'drums' && s.primary) {
      if (s.primary.pose.pinch && !s.primary.wasPinch) sound('pip');
      else if (!s.primary.pose.pinch && s.primary.wasPinch) sound('tick');
    }
    if (s.mode === 'standby') return standbyStep(s, active, t);
    if (s.mode === 'calibrate') return calibrateStep(s, list.filter((h) => !h.far), t);
    if (s.mode === 'pinchlearn') return pinchLearnStep(s, list.filter((h) => !h.far), t);
    if (s.mode === 'test') return;
    if (bye(s, active, t)) return;
    if (s.mode === 'practice') return practiceStep(s, primary, t);
    if (modeBar(s, primary, t)) return;
    if (s.mode === 'draw' && penBar(s, primary, t)) return;
    if (thumbs(s, primary, t)) return;
    if (s.mode === 'gestures') gestureStep(s, primary, t);
    else if (s.mode === 'mouse') mouseStep(s, primary, t);
    else if (s.mode === 'keys') keyStep(s, primary, t);
    else if (s.mode === 'write') writeStep(s, primary, t);
    else if (s.mode === 'spell') spellStep(s, primary, t);
    else if (s.mode === 'piano') pianoStep(s, usable, t);
    else if (s.mode === 'drums') drumStep(s, usable, t);
    else if (s.mode === 'fruit') fruitStep(s, usable, t);
    else if (s.mode === 'windows') windowStep(s, primary, t);
    else shapeStep(s, usable, t);
  }
  function lost(s, h) {
    if (s.stroke?.hand === h) endStroke();
    if (s.mouse.hand === h.key) { if (s.mouse.down) mouse('up', s.mouse.last); s.mouse = mouseState(); }
    if (s.grab?.hand === h) release(s);
  }
  // Tips now and then: distance from the camera and the light, when nothing else is being said.
  let lightCv = null;
  function hints(s, list, t) {
    if (t - s.lightAt > 2000) {
      s.lightAt = t;
      try {
        lightCv ??= Object.assign(document.createElement('canvas'), { width: 32, height: 24 });
        const c = lightCv.getContext('2d', { willReadFrequently: true });
        c.drawImage(s.video, 0, 0, 32, 24);
        const d = c.getImageData(0, 0, 32, 24).data;
        let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        s.luma = sum / (d.length / 4);
      } catch { s.luma = null; }
    }
    if (s.mode === 'standby' || note.until > t || t - s.hintAt < 7000 || t - s.since < 4000) return;
    const h = list.find((x) => !x.far);
    const tip = (s.luma != null ? G.lightHint(s.luma) : '') || (h ? G.distanceHint(h.size) : '');
    if (tip) { s.hintAt = t; status(tip, 3); }
  }
  // Both hands open and still for a moment: the way out that needs no keyboard.
  function bye(s, list, t) {
    const both = list.length >= 2 && list.slice(0, 2).every((h) => h.pose.open);
    if (!both) { s.bye = null; return false; }
    const at = list.slice(0, 2).map((h) => h.pt.slice());
    if (!s.bye || s.bye.at.some((p, i) => Math.hypot(p[0] - at[i][0], p[1] - at[i][1]) > 60)) { s.bye = { t0: t, at }; return false; }
    if (t - s.bye.t0 >= holdMs(BYE_MS)) { stop('bye'); return true; }
    return false;
  }

  // ---------------------------------------------------------------- waiting for a palm (wake gesture)
  function standbyStep(s, list, t) {
    const h = list[0];
    const still = h && h.lastPt && Math.hypot(h.pt[0] - h.lastPt[0], h.pt[1] - h.lastPt[1]) < 25;
    if (h) h.lastPt = h.pt.slice();
    s.ringAt = h?.pt ?? null;
    if (held('wake', !!h && h.pose.open && still && list.length === 1, t, holdMs(1500))) {
      sound('wake');
      setMode(lastMode);
      status(`${NAMES[lastMode]} on. Hold up both open hands to stop.`, 5);
    }
  }

  // ---------------------------------------------------------------- fitting it to them: reach, pinch, practice
  const CALIB_MS = 8000, LEARN_MS = 3200;
  function calibrateStep(s, list, t) {
    const h = list[0], c = s.calib;
    if (h) c.pts.push(G.aimPoint(h.lm, feel.aim)); // the same point it aims with, so the reach fits it
    if (t - c.t0 < CALIB_MS) return;
    const box = G.reachBox(c.pts);
    if (box) { feel.box = box; send({ type: 'air_feel', patch: { box } }); status('Fitted to your reach. Small moves now cross the whole screen.', 5); sound('done'); }
    else status("I didn't see your hand enough. Try again with your hand in view.", 5);
    setMode(s.after ?? lastMode);
  }
  function pinchLearnStep(s, list, t) {
    const h = list[0], L = s.pinchL, u = t - L.t0;
    if (h && u > 700 && u < LEARN_MS) L.open.push(h.pose.ratio);
    if (h && u > LEARN_MS + 700 && u < LEARN_MS * 2) L.closed.push(h.pose.ratio);
    if (u < LEARN_MS * 2) return;
    const th = G.pinchThresholds(L.open, L.closed);
    if (th) { feel.pinch = th; send({ type: 'air_feel', patch: { pinch: th } }); status('Got your pinch. It should catch every time now.', 5); sound('done'); }
    else status("Your open hand and pinch looked too alike. Try again: open wide, then pinch firmly.", 6);
    setMode(s.after ?? lastMode);
  }
  const practiceDots = () => [[0.25, 0.4], [0.5, 0.6], [0.75, 0.4]].map(([x, y]) => ({ x: x * innerWidth, y: y * innerHeight, hit: false }));
  function practiceStep(s, list, t) {
    const h = list[0];
    const still = h && h.lastPt && Math.hypot(h.pt[0] - h.lastPt[0], h.pt[1] - h.lastPt[1]) < 14;
    if (h) h.lastPt = h.pt.slice();
    const st = s.prac ?? { step: 0, since: null, done: false };
    if (G.PRACTICE[st.step]?.id === 'dots' && h?.pose.pinch && !h.wasPinch) {
      const d = s.dots.find((x) => !x.hit && Math.hypot(x.x - h.pt[0], x.y - h.pt[1]) < 70);
      if (d) { d.hit = true; sound('pop'); }
    }
    const input = { seen: !!h, pinch: !!h?.pose.pinch, open: !!h?.pose.open, fist: !!h?.pose.fist, still: !!still, dots: s.dots.filter((d) => d.hit).length };
    const next = G.practiceStep(st, input, t);
    if (next.step !== st.step) sound('ping');
    s.prac = next;
    if (next.done) { sound('done'); status("You're ready! Pick a mode on the bar along the top.", 6); setMode(s.after && s.after !== 'practice' ? s.after : 'draw'); }
  }

  // ---------------------------------------------------------------- drawing, moving, resizing, pens, and 3D
  function shapeStep(s, list, t) {
    const pinching = list.filter((h) => h.pose.pinch);
    // Two hands pinching: resize and turn the shape between them (or the newest one).
    if (pinching.length >= 2) {
      const [a, b] = pinching, mid = [(a.pt[0] + b.pt[0]) / 2, (a.pt[1] + b.pt[1]) / 2];
      const d = Math.hypot(b.pt[0] - a.pt[0], b.pt[1] - a.pt[1]), ang = Math.atan2(b.pt[1] - a.pt[1], b.pt[0] - a.pt[0]);
      if (s.stroke) endStroke();
      s.turn = null; if (s.grab) release(s);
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
      if (sh.solid) { sh.size = Math.max(24, base.size * k); sh.rot.roll = base.rot.roll - da; sh.at = [base.at[0] + dx, base.at[1] + dy]; sh.v = [0, 0]; }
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
        if (i >= 0) { keep(); sound('grab'); }
        s.grab = { i, hand: fist, from: fist.pt.slice(), base: i >= 0 ? clone([shapes[i]])[0] : null, hist: [] };
        if (i >= 0) shapes[i].held = true;
      } else if (s.grab.i >= 0 && s.grab.hand === fist && shapes[s.grab.i]) {
        const sh = shapes[s.grab.i], dx = fist.pt[0] - s.grab.from[0], dy = fist.pt[1] - s.grab.from[1];
        if (sh.solid) sh.at = [s.grab.base.at[0] + dx, s.grab.base.at[1] + dy];
        else sh.pts = s.grab.base.pts.map(([x, y]) => [x + dx, y + dy]);
        s.grab.hist.push([t, fist.pt[0], fist.pt[1]]); while (s.grab.hist.length && t - s.grab.hist[0][0] > 120) s.grab.hist.shift();
        sh.lit = t;
      }
      return;
    }
    if (s.grab) release(s);
    // A peace sign held over a solid copies it (3D).
    const peace = list.find((h) => h.pose.peace);
    if (s.mode === '3d' && peace) {
      const i = G.hit(shapes, peace.pt[0], peace.pt[1], 0);
      if (held('copy', i >= 0 && shapes[i].solid, t, holdMs(800))) { keep(); copySolid(shapes[i], t); sound('pop'); status('Copied ✌️', 1.5); }
      return;
    }
    // A swipe of an open hand turns the page (drawing).
    const sw = list.find((h) => h.swiped);
    if (s.mode === 'draw' && sw && !pinching.length) { goPage(page + (sw.swiped > 0 ? 1 : -1)); for (const h of list) h.wave.reset(); return; }
    // One hand pinching: draw with the pen (in 3D, a pinch on a solid turns it instead).
    const p = pinching[0];
    if (p) {
      if (s.mode === 'draw' && style.pen === 'eraser') { erase(s, p, t); return; }
      if (s.mode === 'draw' && style.pen === 'fill') { if (!p.wasPinch) fillAt(p.pt, t); return; }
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
        if (Math.hypot(p.pt[0] - last[0], p.pt[1] - last[1]) > 2) { s.stroke.pts.push(p.pt.slice()); if (s.stroke.pts.length % 6 === 0) sound('scribble'); }
      }
    } else {
      if (s.stroke) endStroke();
      s.turn = null; s.erasing = false;
    }
    // A wave of an open hand wipes the page (undo brings it back).
    if (!pinching.length && list.some((h) => h.waved) && shapes.some((x) => !x.hidden)) { keep(); setShapes([]); sound('poof'); status('Wiped. Say "undo" to bring it back.', 3); }
  }
  function release(s) {
    const g = s.grab;
    s.grab = null;
    const sh = g && g.i >= 0 ? shapes[g.i] : null;
    if (!sh) return;
    sh.held = false;
    if (!sh.solid) return;
    if (physics) {
      // Thrown: it keeps the hand's speed as it lets go.
      const a = g.hist[0], b = g.hist[g.hist.length - 1];
      sh.v = a && b && b[0] > a[0] ? [((b[1] - a[1]) / (b[0] - a[0])) * 1000, ((b[2] - a[2]) / (b[0] - a[0])) * 1000] : [0, 0];
      return;
    }
    const to = G.snapOnto(sh, shapes.filter((x) => x.solid && !x.hidden));
    if (to) { sh.at = to; sh.lit = performance.now(); sound('land'); }
  }
  function copySolid(sh, t) {
    const c = clone([sh])[0];
    Object.assign(c, { at: [sh.at[0] + sh.size * 0.35, sh.at[1] - sh.size * 0.35], born: t, lit: t, held: false, v: [0, 0] });
    shapes.push(c);
  }
  function erase(s, p, t) {
    const r = 14 + style.width * 2;
    const hit = shapes.filter((x) => !x.hidden && !x.solid && G.nearShape(x, p.pt[0], p.pt[1], r));
    if (!hit.length) return;
    if (!s.erasing) { keep(); s.erasing = true; }
    setShapes(shapes.filter((x) => !hit.includes(x)));
    sound('crunch');
  }
  function fillAt(pt, t) {
    for (let i = shapes.length - 1; i >= 0; i--) {
      const x = shapes[i];
      if (x.hidden || !G.fillable(x) || !G.inside(x.pts, pt[0], pt[1])) continue;
      keep(); x.fill = style.color; x.lit = t; sound('gulp');
      return true;
    }
    status('Pinch inside a closed shape to fill it.', 2);
    return false;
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
      if (kind) { shapes.push(solidFrom(neat, kind, t)); sound('expand'); return; }
      shapes.push({ ...neat, born: t, color: style.color, width: style.width });
      return;
    }
    shapes.push({ type: 'free', pts: st.pts, raw: true, born: t, color: style.color, width: style.width, pen: style.pen });
  }
  function solidFrom(neat, kind, t) {
    const [x, y, w, h] = G.bbox(neat.pts);
    const line = neat.type === 'line';
    const size = line ? Math.max(40, Math.hypot(w, h)) : Math.max(40, Math.max(w, h));
    const roll = line ? -Math.atan2(neat.pts[1][1] - neat.pts[0][1], neat.pts[1][0] - neat.pts[0][0]) + Math.PI / 2 : 0;
    return { solid: kind, at: [x + w / 2, y + h / 2], size, rot: { yaw: 0.6, pitch: 0.35, roll }, spin: true, born: t, pts: neat.pts, color: neat.color ?? style.color };
  }
  // Physics: solids fall to the bottom of the screen, bounce, and pile on each other.
  let lastFall = 0;
  function fall(t) {
    const dt = lastFall ? Math.min(50, t - lastFall) : 16;
    lastFall = t;
    const bodies = shapes.filter((x) => x.solid && !x.hidden);
    if (!bodies.length) return;
    const before = bodies.map((b) => b.v?.[1] ?? 0);
    G.physicsStep(bodies, dt, { w: innerWidth, h: innerHeight });
    if (bodies.some((b, i) => before[i] > 500 && (b.v?.[1] ?? 0) <= 0)) sound('land');
  }

  // ---------------------------------------------------------------- gesture shortcuts
  // In every mode: a thumbs up held a moment answers an Allow prompt on screen with Allow, a thumbs down with Don't
  // allow. Only when one is showing; otherwise they do nothing (in gestures mode, their own shortcut; in spelling,
  // a space and a delete).
  const held = G.holdWatch();
  function thumbs(s, list, t) {
    const h = list[0];
    if (!h) return false;
    const up = held('up', h.pose.thumbUp, t, holdMs(700)), down = held('down', h.pose.thumbDown, t, holdMs(700));
    if (up || down) {
      if (R.answerPrompt?.(up)) { status(up ? 'Allowed 👍' : 'Declined 👎', 2); sound('tick'); }
      else if (s.mode === 'gestures') doGesture(up ? 'thumbs_up' : 'thumbs_down');
      else if (s.mode === 'spell') { typeKey(up ? 'space' : 'backspace'); status(up ? 'space' : '⌫', 1); }
      return true;
    }
    return h.pose.thumbUp || h.pose.thumbDown;
  }
  // The mode bar along the top: point at a mode (not pinching) and hold still a moment to switch to it.
  function barBoxes() {
    const w = 96, h = 30, gap = 6, x0 = (innerWidth - (BAR.length * (w + gap) - gap)) / 2;
    return BAR.map(([id, label], i) => ({ id, label, x: x0 + i * (w + gap), y: 14, w, h }));
  }
  const aim = (pt, boxes) => (feel.magnet ? G.magnet(pt, boxes) : pt);
  function modeBar(s, list, t) {
    const h = list[0], boxes = barBoxes();
    const pt = h ? aim(h.pt, boxes) : null;
    const over = h && !h.pose.pinch && !h.pose.fist ? boxes.find((b) => pt[0] >= b.x && pt[0] <= b.x + b.w && pt[1] >= b.y - 6 && pt[1] <= b.y + b.h + 14) : null;
    s.barOver = over?.id ?? null;
    if (over) s.ringAt = [over.x + over.w / 2, over.y + over.h / 2];
    for (const [id] of BAR) if (held(`bar:${id}`, over?.id === id && id !== s.mode, t, holdMs(s.mode === 'mouse' ? DWELL_MS * 1.5 : DWELL_MS))) { modeOk(id) ? setMode(id) : status(`${NAMES[id]} works on Windows only for now.`, 3); return true; }
    return !!over;
  }
  const typingModes = ['mouse', 'gestures', 'windows', 'keys', 'write', 'spell'];
  const modeOk = (id) => !typingModes.includes(id) || /Windows/i.test(navigator.userAgent);
  // The pen bar down the right edge while drawing: point at a pen and hold a moment.
  function penBoxes() {
    const size = 46, gap = 8, x = innerWidth - size - 18, y0 = Math.max(120, (innerHeight - PENS.length * (size + gap)) / 2);
    return PENS.map(([id, icon, label], i) => ({ id, icon, label, x, y: y0 + i * (size + gap), w: size, h: size }));
  }
  function penBar(s, list, t) {
    const h = list[0], boxes = penBoxes();
    const pt = h ? aim(h.pt, boxes) : null;
    const over = h && !h.pose.pinch && !h.pose.fist ? boxes.find((b) => pt[0] >= b.x - 8 && pt[0] <= b.x + b.w + 8 && pt[1] >= b.y && pt[1] <= b.y + b.h) : null;
    s.penOver = over?.id ?? null;
    if (over) s.ringAt = [over.x + over.w / 2, over.y + over.h / 2];
    for (const b of boxes) if (held(`pen:${b.id}`, over?.id === b.id && b.id !== style.pen, t, holdMs(700))) { style.pen = b.id; sound('tick'); status(`${b.icon} ${b.label}`, 1.5); return true; }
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
  // Gestures mode: an open palm held still stops Alfred talking (or plays/pauses media); a swipe switches desktops.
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
    s.ringAt = h.pt;
    const shape = G.shapeOf(h.pose);
    for (const name of ['palm', 'peace', 'point_up', 'rock']) if (held(name, shape === name && still && list.length === 1, t, holdMs(800))) doGesture(name);
  }

  // ---------------------------------------------------------------- the air keyboard: taps, swipes and suggestions
  // Point at a key and pinch: typed into whatever app has the keyboard (the shell's air_type). Pinch and glide across
  // the letters: the word that path spells. Suggestions above it finish a word, or swap a swiped word for another.
  function kbState() { return { shift: false, typed: '', hot: null, flash: null, broken: false, path: null, startKey: null, sugg: [], swiped: null, suggHot: -1 }; }
  const keysNow = (kb) => G.keyboardFor(innerWidth, innerHeight, kb.shift, feel.keyboard === 'big');
  function suggBoxes(keys) {
    const top = Math.min(...keys.map((k) => k.y)) - 92, w = Math.min(200, innerWidth * 0.18), gap = 10, x0 = (innerWidth - (3 * w + 2 * gap)) / 2;
    return [0, 1, 2].map((i) => ({ i, x: x0 + i * (w + gap), y: top, w, h: 36 }));
  }
  const words = () => R.airWords?.list ?? [];
  function refreshSugg(kb) {
    if (kb.swiped) return;
    const prefix = kb.typed.split(/\s/).pop() ?? '';
    kb.sugg = prefix ? G.completions(prefix, words(), 3) : [];
  }
  function keyStep(s, list, t) {
    const kb = s.kb, h = list[0];
    if (!h) { kb.hot = null; kb.path = null; kb.suggHot = -1; return; }
    const keys = keysNow(kb), sb = suggBoxes(keys);
    const pt = aim(h.pt, [...keys, ...sb.filter((b) => kb.sugg[b.i])]);
    kb.at = pt;
    kb.hot = G.keyAt(keys, pt[0], pt[1]);
    kb.suggHot = sb.find((b) => kb.sugg[b.i] && pt[0] >= b.x && pt[0] <= b.x + b.w && pt[1] >= b.y && pt[1] <= b.y + b.h)?.i ?? -1;
    if (h.pose.pinch) {
      if (!h.wasPinch) { kb.path = [pt.slice()]; kb.startKey = kb.hot; kb.startSugg = kb.suggHot; }
      else if (kb.path) { const l = kb.path[kb.path.length - 1]; if (Math.hypot(pt[0] - l[0], pt[1] - l[1]) > 4) kb.path.push(pt.slice()); }
      return;
    }
    if (!h.wasPinch || !kb.path) return;
    const path = kb.path; kb.path = null;
    const kw = keys[0].w, moved = G.pathLen(path);
    if (moved < kw * 0.7) {
      // A tap: a suggestion, else the key it started on.
      if (kb.startSugg >= 0 && kb.sugg[kb.startSugg]) return useSuggestion(kb, kb.sugg[kb.startSugg], t);
      const k = kb.startKey?.key;
      if (!k) return;
      kb.flash = { key: k, t };
      if (k === 'shift') { kb.shift = !kb.shift; sound('tick'); return; }
      kb.swiped = null;
      typeKey(k);
      refreshSugg(kb);
      return;
    }
    // A glide: the word its path spells.
    const best = G.swipeWords(path, keys, words(), 4);
    if (!best.length) { status("I couldn't match that to a word. Try again a little slower.", 2); return; }
    const word = kb.shift ? cap(best[0]) : best[0];
    kb.shift = false;
    typeText(`${word} `);
    kb.swiped = word; kb.sugg = best.slice(1, 4);
    sound('done');
  }
  function useSuggestion(kb, w, t) {
    if (kb.swiped) {
      // Swap the swiped word for this one.
      typeText('\b'.repeat(kb.swiped.length + 1));
      typeText(`${w} `);
      kb.swiped = w; kb.sugg = kb.sugg.filter((x) => x !== w);
    } else {
      const prefix = kb.typed.split(/\s/).pop() ?? '';
      typeText(`${w.slice(prefix.length)} `);
      R.airWords?.learn(w);
      kb.sugg = [];
    }
    kb.flash = { key: `sugg:${w}`, t };
    sound('done');
  }
  /** Text typed key by key ("\b" deletes, " " is a space, "\n" Enter). */
  let typeChain = Promise.resolve();
  const KEY_GAP_MS = 12; // between keys, as hands-win's typing waits (act.rs type_text)
  function typeText(text) { for (const c of String(text)) typeKey(c === ' ' ? 'space' : c === '\b' ? 'backspace' : c === '\n' ? 'enter' : c === '\t' ? 'tab' : c); }
  function typeKey(k) {
    const kb = S?.kb;
    if (kb?.broken) return;
    if (kb) {
      if (k === 'backspace') kb.typed = kb.typed.slice(0, -1);
      else if (k === 'enter') kb.typed = '';
      else kb.typed = (kb.typed + (k === 'space' ? ' ' : k)).slice(-48);
      if (k.length === 1 && kb.shift) kb.shift = false; // one capital, like a phone
      if (k === 'space' || k === 'enter') R.airWords?.learn(kb.typed.trim().split(/\s/).pop());
    }
    sound('key', 0.9 + Math.random() * 0.2);
    // One key at a time, in order: calls fired together can reach the shell out of order, and apps garble keys
    // that land in one burst (text typed from the phone came out scrambled). The next key waits for this one.
    typeChain = typeChain.then(() => invoke?.('air_type', { key: k })).then(() => new Promise((r) => setTimeout(r, KEY_GAP_MS)), (e) => {
      if (!S || S.kb.broken) return;
      S.kb.broken = true;
      status(String(e).includes('not here') ? 'Typing from the air works on Windows only for now.' : "I couldn't type that.", 4);
    });
  }
  function key(name) {
    invoke?.('air_key', { key: name }).catch((e) => status(String(e).includes('not here') ? 'That shortcut works on Windows only for now.' : "That shortcut didn't work.", 3));
  }

  // ---------------------------------------------------------------- air writing: words written in the air, typed as text
  function padBox() { const w = Math.min(900, innerWidth * 0.7), h = Math.min(320, innerHeight * 0.36); return { x: (innerWidth - w) / 2, y: innerHeight * 0.3, w, h }; }
  function writeStep(s, list, t) {
    const h = list[0], wr = s.write;
    if (h?.pose.pinch) {
      if (!h.wasPinch || !wr.cur) { wr.cur = [h.pt.slice()]; wr.strokes.push(wr.cur); }
      else { const l = wr.cur[wr.cur.length - 1]; if (Math.hypot(h.pt[0] - l[0], h.pt[1] - l[1]) > 2) wr.cur.push(h.pt.slice()); }
      wr.last = t;
      return;
    }
    wr.cur = null;
    if (h?.waved && wr.strokes.length) { wr.strokes = []; sound('poof'); return; }
    // A pause after writing: read it.
    if (wr.strokes.length && t - wr.last > holdMs(1500) && t - wr.sent > 1000) {
      const strokes = wr.strokes.filter((st) => G.pathLen(st) > 6);
      wr.strokes = []; wr.sent = t;
      if (!strokes.length) return;
      const png = picture(strokes.map((pts) => ({ type: 'free', pts, raw: true, color: '#ffffff', width: 6 })), { ink: true });
      if (png) { send({ type: 'air_write', png: png.data, w: png.w, h: png.h }); status('Reading your writing…', 4); sound('scan'); }
    }
  }

  // ---------------------------------------------------------------- fingerspelling
  function spellStep(s, list, t) {
    const h = list[0], sp = s.spell;
    if (!h) { sp.letter = null; return; }
    const still = h.lastPt && Math.hypot(h.pt[0] - h.lastPt[0], h.pt[1] - h.lastPt[1]) < 16;
    h.lastPt = h.pt.slice();
    const letter = h.pose.thumbUp || h.pose.thumbDown ? null : G.fingerLetter(h.lm);
    sp.letter = letter;
    s.ringAt = h.pt;
    // The same letter twice needs the hand to change in between (held fires once per hold).
    if (letter && held(`spell:${letter}`, still, t, holdMs(800))) { typeKey(letter.toLowerCase()); sp.shown = t; sp.typed = letter; }
    for (const L of 'ABCDFILOUVWY') if (L !== letter) held(`spell:${L}`, false, t, 0);
  }

  // ---------------------------------------------------------------- air piano and air drums
  function pianoStep(s, list, t) {
    const keys = G.pianoKeys(innerWidth, innerHeight), top = keys[0].y, kh = keys[0].h;
    s.tips = [];
    for (const h of list) {
      const was = h.presses;
      h.presses = G.fingerPresses(h.lm, was);
      TIPS.forEach((tip, k) => {
        let [x, y] = G.toScreenBox(h.lm[tip], innerWidth, innerHeight, s.box);
        if (y < top) y = top + kh * 0.75; // hovering above: the white key under the finger
        s.tips.push({ x, y, down: h.presses[k] });
        if (h.presses[k] && !was[k]) {
          const key = G.pianoKeyAt(keys, x, y);
          if (key) { R.airMusic?.note(key.note, 0.75); s.lit.set(key.note, t); }
        }
      });
    }
  }
  function drumStep(s, list, t) {
    const pads = G.drumPads(innerWidth, innerHeight);
    s.sticks = [];
    for (const h of list) {
      const [x, y] = G.toScreenBox(h.lm[8], innerWidth, innerHeight, s.box);
      s.sticks.push([x, y]);
      const v = h.strike.push(t, y);
      if (!v) continue;
      const pad = G.padAt(pads, x, y);
      if (pad) { R.airMusic?.drum(pad.id, v); s.lit.set(pad.id, t); }
    }
  }

  // ---------------------------------------------------------------- window control
  // The window in front, by hand: Windows' own shortcuts (the shell's air_key), so it works with every app.
  const winX = G.dialWatch({ step: 170 }), winTab = G.dialWatch({ step: 90 });
  function letGoAlt(s) { if (s?.alt) { s.alt = false; key('alt_up'); } }
  function windowStep(s, list, t) {
    const h = list[0];
    if (!h) { winX.reset(); if (s.alt) { letGoAlt(s); status('Picked', 1); } return; }
    // ✌️ held: the app switcher, Alt held down; moving the hand steps through the apps; dropping the sign picks one.
    if (h.pose.peace) {
      if (!s.alt) { if (held('alt', true, t, holdMs(400))) { s.alt = true; key('alt_down'); key('tab'); winTab.reset(); winTab.push(h.pt[0]); sound('tick'); status('Switching apps: move your hand, drop ✌️ to pick', 3); } return; }
      const n = winTab.push(h.pt[0]);
      for (let i = 0; i < Math.abs(n); i++) key(n < 0 ? 'tab' : 'shift_tab'); // the hand moving right on screen: n < 0 (screen x grows as dial y would shrink)
      if (n) sound('tick');
      return;
    }
    held('alt', false, t, 0);
    if (s.alt) { letGoAlt(s); sound('pop'); status('Picked', 1); return; }
    // ✊ swung sideways: snap to that half.
    const x = winX.push(h.pose.fist ? h.pt[0] : null);
    if (x) { key(x < 0 ? 'snap_right' : 'snap_left'); sound('grab'); status(x < 0 ? 'Snapped right ▶' : '◀ Snapped left', 1.5); winX.reset(); return; }
    // ✋ swiped: sideways to the other monitor, up or down to maximise or minimise.
    if (h.swiped) { key(h.swiped > 0 ? 'monitor_right' : 'monitor_left'); sound('whoosh'); status(h.swiped > 0 ? 'To the screen on the right ▶' : '◀ To the screen on the left', 1.5); return; }
    h.ys = [...(h.ys ?? []).filter((p) => t - p[0] < 400), [t, G.palm(h.lm).y]];
    if (h.pose.open && t - (h.vAt ?? 0) > 1000 && h.ys.length > 2) {
      const dy = h.ys[h.ys.length - 1][1] - h.ys[0][1];
      if (Math.abs(dy) > 0.22) { h.vAt = t; h.ys = []; key(dy < 0 ? 'maximize' : 'minimize'); sound('whoosh'); status(dy < 0 ? 'Maximised ⬆' : 'Minimised ⬇', 1.5); return; }
    }
    // ☝️ held: every window at once (Task View).
    s.ringAt = h.pt;
    if (held('taskview', h.pose.point, t, holdMs(1000))) { key('task_view'); sound('expand'); status('All windows', 1.5); }
  }

  // ---------------------------------------------------------------- fruit slicer
  // Fruit is tossed up from the bottom; a fast swipe of an index fingertip through one slices it. Three missed and
  // the round ends; a bomb ends it at once. A pinch starts the next round. The best score is kept in this page.
  const FRUITS = ['🍉', '🍊', '🍎', '🍌', '🍍', '🥝', '🍓', '🍑', '🍋'];
  const fruitBest = () => Number(localStorage.getItem('jarvis-fruit-best') ?? 0) || 0;
  function fruitGame(t) { return { items: [], bits: [], score: 0, lives: 3, next: t + 800, over: false, combo: 0, last: t }; }
  function fruitStep(s, list, t) {
    const g = (s.fruit ??= fruitGame(t));
    if (g.over) { if (list.some((h) => h.pose.pinch && !h.wasPinch)) { s.fruit = fruitGame(t); sound('expand'); } return; }
    s.blades = [];
    for (const h of list) {
      const [x, y] = G.toScreenBox(h.lm[8], innerWidth, innerHeight, s.box);
      h.blade = [...(h.blade ?? []).filter((p) => t - p[2] < 160), [x, y, t]];
      s.blades.push(h.blade);
      if (h.blade.length < 2) continue;
      const a = h.blade[h.blade.length - 2], b = h.blade[h.blade.length - 1];
      const speed = Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1, b[2] - a[2]) * 1000;
      if (speed < 650) continue;
      for (const f of g.items) {
        if (f.cut) continue;
        // The segment a→b passes through the fruit.
        const vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy || 1, u = Math.max(0, Math.min(1, ((f.x - a[0]) * vx + (f.y - a[1]) * vy) / L));
        if (Math.hypot(a[0] + u * vx - f.x, a[1] + u * vy - f.y) > f.r) continue;
        f.cut = true;
        if (f.bomb) { g.over = true; g.lives = 0; sound('error'); status(`💥 Bomb! Score ${g.score}. Pinch to play again.`, 5); endFruit(g); return; }
        g.score++; g.combo = t - g.last < 400 ? g.combo + 1 : 1; g.last = t;
        sound(g.combo > 2 ? 'hype' : 'pop');
        const ang = Math.atan2(vy, vx) + Math.PI / 2;
        for (const side of [-1, 1]) g.bits.push({ x: f.x, y: f.y, vx: f.vx + Math.cos(ang) * side * 160, vy: f.vy * 0.4 - 80, k: f.k, half: side, t0: t, spin: side * 4 });
      }
    }
  }
  function endFruit(g) { if (g.score > fruitBest()) { localStorage.setItem('jarvis-fruit-best', String(g.score)); g.record = true; } }
  function fruitTick(s, t) {
    const g = s.fruit;
    if (!g) return;
    const dt = Math.min(0.05, (t - (g.tick ?? t)) / 1000); g.tick = t;
    const W = innerWidth, H = innerHeight, grav = H * 1.15;
    if (!g.over && t >= g.next) {
      const n = Math.random() < 0.25 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const bomb = g.score > 3 && Math.random() < 0.12;
        g.items.push({ x: W * (0.18 + Math.random() * 0.64), y: H + 40, vx: (Math.random() - 0.5) * 260, vy: -H * (1.15 + Math.random() * 0.3), r: Math.max(30, Math.min(W, H) * 0.045), k: bomb ? '💣' : FRUITS[(Math.random() * FRUITS.length) | 0], bomb });
      }
      g.next = t + Math.max(450, 1300 - g.score * 25);
    }
    for (const f of [...g.items, ...g.bits]) { f.vy += grav * dt; f.x += f.vx * dt; f.y += f.vy * dt; }
    for (const f of g.items) {
      if (f.gone || f.y < H + 60 || f.vy < 0) continue;
      f.gone = true;
      if (!f.cut && !f.bomb && !g.over) { g.lives--; sound('bonk'); if (g.lives <= 0) { g.over = true; status(`Game over: ${g.score} sliced. Pinch to play again.`, 5); endFruit(g); } }
    }
    g.items = g.items.filter((f) => !f.gone && !f.cut);
    g.bits = g.bits.filter((b) => b.y < H + 80 && t - b.t0 < 2500);
  }
  function drawFruit(s, t) {
    const g = s.fruit;
    if (!g) return;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of g.items) { ctx.font = `${f.r * 2}px system-ui, "Segoe UI Emoji", sans-serif`; ctx.fillText(f.k, f.x, f.y); }
    for (const b of g.bits) {
      // Each half: the fruit clipped to one side, turning as it falls.
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate((t - b.t0) / 1000 * b.spin);
      ctx.beginPath(); ctx.rect(b.half < 0 ? -60 : 0, -60, 60, 120); ctx.clip();
      ctx.font = '60px system-ui, "Segoe UI Emoji", sans-serif'; ctx.globalAlpha = Math.max(0, 1 - (t - b.t0) / 2500); ctx.fillText(b.k, 0, 0);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    for (const bl of s.blades ?? []) if (bl.length > 1) { ctx.strokeStyle = 'rgba(230,255,250,0.9)'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.shadowColor = ACC; ctx.shadowBlur = 14; line(bl.map((p) => [p[0], p[1]]), false); ctx.stroke(); ctx.shadowBlur = 0; }
    text(`🍉 ${g.score}`, innerWidth / 2, 70, { size: 28, weight: 700, color: HOT, align: 'center' });
    text(`${'❤️'.repeat(Math.max(0, g.lives))}${'🖤'.repeat(Math.max(0, 3 - g.lives))}   best ${Math.max(fruitBest(), g.score)}`, innerWidth / 2, 104, { size: 14, align: 'center' });
    if (g.over) text(g.record ? `New best: ${g.score}! 🤏 pinch to play again` : '🤏 pinch to play again', innerWidth / 2, innerHeight / 2, { size: 24, weight: 700, color: HOT, align: 'center' });
  }

  // ---------------------------------------------------------------- the air mouse
  function mouseState() { return { hand: null, pinchT: 0, at: null, dragging: false, down: false, rightT: 0, last: null, sent: null, hist: [], broken: false, lock: null }; }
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
    if (!h) { s.pad.step(null, t); return; }
    m.hand = h.key;
    // Where to point: the hand's place in its reach (follows the hand), or how far it moved (trackpad, with a fist
    // to lift it like a finger off a pad).
    let pt;
    if (feel.pointer === 'trackpad') { const [x, y] = s.pad.step(G.steadyPoint(h.lm), t, { clutch: h.pose.fist, speed: feel.speed, w: innerWidth, h: innerHeight }); pt = s.padFilter.at(x, y, t); }
    else pt = h.pt;
    m.hist.push([t, pt[0], pt[1]]);
    while (m.hist.length && t - m.hist[0][0] > 400) m.hist.shift();
    const before = (ms) => { const e = m.hist.find((q) => q[0] >= t - ms) ?? m.hist[m.hist.length - 1]; return [e[1], e[2]]; };
    const go = (p) => { if (!m.sent || Math.hypot(p[0] - m.sent[0], p[1] - m.sent[1]) > 1) { m.sent = p.slice(); mouse(null, p); } m.last = p.slice(); };
    s.ringAt = m.last;
    if (h.pose.fist) { s.dwell.reset(); return; } // a fist pauses the pointer, like lifting a mouse
    if (h.pose.pinch) {
      if (!m.pinchT) { m.pinchT = t; m.at = m.lock ?? before(120); m.lock = null; m.dragging = false; go(m.at); return; }
      if (!m.dragging && (t - m.pinchT > 450 || Math.hypot(pt[0] - m.at[0], pt[1] - m.at[1]) > 30)) { m.dragging = true; mouse('down', m.at); sound('grab'); }
      if (m.dragging) go(pt);
      return;
    }
    if (m.pinchT) {
      if (m.dragging) mouse('up', m.last ?? pt); else { mouse('click', m.at); sound('key'); }
      m.pinchT = 0; m.dragging = false; s.dwell.reset();
      return;
    }
    if (h.pose.pinch2) { if (!m.rightT) { m.rightT = t; const at = before(120); go(at); mouse('right', at); sound('pop'); } return; }
    m.rightT = 0;
    // Pinch lock: the fingers closing in, so the pointer holds where it was and the click lands there. Only while
    // they're closing (or a moment after), so a hand that just rests with its fingers near each other still moves.
    const r = h.pose.ratio, falling = m.prevR != null && m.prevR - r > 0.012;
    m.prevR = r;
    if (m.last && G.nearPinch(r, feel.pinch ?? undefined) && (falling || (m.lock && t - m.lockT < 400))) { if (!m.lock) { m.lock = m.last.slice(); m.lockT = t; } return; }
    m.lock = null;
    go(pt);
    // Dwell click: hold the pointer still a moment to click, no pinch needed.
    if (feel.dwell && s.dwell.push(pt, t, holdMs(1100))) { mouse('click', pt); sound('key'); status('Click', 0.8); }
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
  function pen(pts, closedPath, { glow = 0.5, width = 3, color = ACC, kind = 'pen', fill = null } = {}) {
    if (!pts?.length) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (fill) { line(pts, true); ctx.fillStyle = `rgba(${rgbOf(fill)},0.55)`; ctx.fill(); }
    if (kind === 'highlighter') {
      line(pts, closedPath); ctx.strokeStyle = `rgba(${rgbOf(color)},0.32)`; ctx.lineWidth = width * 5; ctx.shadowBlur = 0; ctx.stroke();
      return;
    }
    if (kind === 'rainbow') {
      ctx.lineWidth = width + 1;
      for (let i = 1; i < pts.length; i++) {
        ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]); ctx.lineTo(pts[i][0], pts[i][1]);
        const hue = (i * 7) % 360; ctx.strokeStyle = `hsl(${hue},95%,65%)`; ctx.shadowColor = `hsl(${hue},95%,60%)`; ctx.shadowBlur = 8 * glow; ctx.stroke();
      }
      ctx.shadowBlur = 0;
      return;
    }
    line(pts, closedPath);
    ctx.strokeStyle = EDGE; ctx.lineWidth = width + 3; ctx.shadowBlur = 0; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.shadowColor = color === ACC ? ACC : color; ctx.shadowBlur = (kind === 'glow' ? 34 : 14) * glow; ctx.stroke();
    if (kind === 'glow') { ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = Math.max(1, width / 3); ctx.stroke(); }
    ctx.shadowBlur = 0;
  }
  const straight = (s) => !s.raw && s.type !== 'free';
  function shapePath(s) {
    if (s.type === 'text') return label(s);
    const color = s.color ?? ACC, width = s.width ?? 3;
    if (!straight(s)) return pen(s.pts, G.closed(s), { glow: lit(s), color, width, kind: s.pen ?? 'pen', fill: s.fill });
    ctx.beginPath();
    s.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (G.closed(s)) ctx.closePath();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (G.closed(s)) { ctx.fillStyle = s.fill ? `rgba(${rgbOf(s.fill)},0.55)` : `rgba(${rgbOf(color)},0.06)`; ctx.fill(); }
    ctx.strokeStyle = EDGE; ctx.lineWidth = width + 3; ctx.shadowBlur = 0; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.shadowColor = color; ctx.shadowBlur = 14 * lit(s); ctx.stroke();
    ctx.shadowBlur = 0;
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
    if (s.spin && !still && !physics) s.rot.yaw += dt * 0.0005;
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
  function hand(s, h) {
    // The hand itself, faint, where it is on the screen: so you can see what the camera sees. Hands that are ignored
    // (resting, the other hand, someone behind) are fainter still and say why.
    const W = innerWidth, H = innerHeight, P = h.lm.map((p) => G.toScreenBox(p, W, H, s.box));
    const ignored = h.rest ? '💤 resting' : h.far ? 'too far: ignored' : h.off ? `${h.side} hand: ignored` : '';
    const a = ignored ? 0.35 : 1;
    ctx.strokeStyle = `rgba(120,255,226,${0.22 * a})`; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [i, j] of BONES) { ctx.moveTo(P[i][0], P[i][1]); ctx.lineTo(P[j][0], P[j][1]); }
    ctx.stroke();
    ctx.fillStyle = `rgba(120,255,226,${0.35 * a})`;
    for (const p of P) { ctx.beginPath(); ctx.arc(p[0], p[1], 2.2, 0, Math.PI * 2); ctx.fill(); }
    const shape = ignored || (h.pose.pinch ? SHAPE_ICONS.pinch : SHAPE_ICONS[G.shapeOf(h.pose)]);
    if (shape && s.mode !== 'piano' && s.mode !== 'drums') {
      // What the camera thinks the hand is doing, by the hand: so a gesture that isn't read is easy to spot.
      const [lx, ly] = P[9];
      ctx.font = `500 11px ${MONO}`; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(6,22,24,0.75)'; const tw = ctx.measureText(shape).width + 12;
      ctx.fillRect(lx - tw / 2, ly - 46, tw, 18);
      ctx.fillStyle = '#dcfff6'; ctx.textBaseline = 'middle'; ctx.fillText(shape, lx, ly - 37);
      ctx.textAlign = 'start';
    }
    if (ignored || ['mouse', 'gestures', 'piano', 'drums', 'standby', 'test', 'spell', 'fruit'].includes(s.mode)) return; // the real pointer is the cursor; others need none
    const [x, y] = s.mode === 'keys' && s.kb.at ? s.kb.at : h.pt;
    const eraser = s.mode === 'draw' && style.pen === 'eraser';
    ctx.lineWidth = 2; ctx.strokeStyle = h.pose.pinch ? HOT : ACC; ctx.shadowColor = ACC; ctx.shadowBlur = 10;
    ctx.beginPath();
    if (h.pose.fist) ctx.rect(x - 9, y - 9, 18, 18);
    else ctx.arc(x, y, eraser ? 14 + style.width * 2 : h.pose.pinch ? 5 : 11, 0, Math.PI * 2);
    if (h.pose.pinch && !eraser) { ctx.fillStyle = s.mode === 'draw' ? style.color : HOT; ctx.fill(); } else ctx.stroke();
    ctx.shadowBlur = 0;
  }
  function chip(t) {
    const show = note.until > t ? note.text : S && S.mode !== 'standby' && S.hands.size === 0 && t - S.lastSeen > 1500 ? 'Show me a hand…' : '';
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
  const panelBox = (x, y, w, h) => { ctx.fillStyle = 'rgba(6,22,24,0.88)'; ctx.strokeStyle = 'rgba(120,255,226,0.45)'; ctx.lineWidth = 1; box(x, y, w, h); ctx.fill(); ctx.stroke(); };
  const text = (str, x, y, { size = 12, weight = 400, color = '#dcfff6', align = 'start', max } = {}) => { ctx.font = `${weight} ${size}px ${MONO}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(str, x, y, max); ctx.textAlign = 'start'; };
  // A small mirrored camera picture in the corner, so it's plain whether the hand is in view. Never saved or sent.
  function preview(s, big = false) {
    const v = s.video, vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return;
    const w = big ? 360 : 168, h = Math.round((w * vh) / vw), x = innerWidth - w - 18, y = innerHeight - h - 18;
    ctx.save();
    box(x, y, w, h, 12); ctx.clip();
    ctx.globalAlpha = 0.85;
    ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(v, 0, 0, w, h);
    ctx.restore();
    // The reach box on the picture: where the hand has to be to cover the screen.
    const b = s.box;
    if (b) { ctx.strokeStyle = 'rgba(255,230,120,0.7)'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1; ctx.strokeRect(x + b.x0 * w, y + b.y0 * h, (b.x1 - b.x0) * w, (b.y1 - b.y0) * h); ctx.setLineDash([]); }
    const n = [...s.hands.values()].filter((q) => !q.far && !q.rest && !q.off).length;
    ctx.strokeStyle = n ? ACC : 'rgba(255,120,120,0.8)'; ctx.lineWidth = 2; box(x, y, w, h, 12); ctx.stroke();
    text(n ? `● ${n} hand${n > 1 ? 's' : ''}${s.frames.length ? ` · ${s.frames.length} fps` : ''}` : s.hands.size ? '● hand ignored' : '● no hand in view', x + 8, y - 10, { size: 10, color: n ? ACC : '#ffb3b3' });
  }
  // The cheat sheet: this mode's gestures, top left, fainter after a while.
  function sheet(s, t) {
    const lines = SHEET[s.mode] ?? [], a = t - s.since < 15000 ? 0.95 : 0.55;
    const extra = s.mode === 'draw' ? `page ${page + 1} of ${pages.length}` : s.mode === '3d' && physics ? 'physics on: solids fall' : '';
    const w = 252, h = 30 + (lines.length + (extra ? 1 : 0)) * 18 + 22, x = 18, y = 60;
    ctx.globalAlpha = a;
    panelBox(x, y, w, h);
    text(NAMES[s.mode], x + 12, y + 16, { weight: 600, color: ACC });
    lines.forEach((l, i) => text(l, x + 12, y + 36 + i * 18, { size: 11, max: w - 20 }));
    if (extra) text(extra, x + 12, y + 36 + lines.length * 18, { size: 11, color: '#ffe68a', max: w - 20 });
    text('🙌 both hands up: stop', x + 12, y + 36 + (lines.length + (extra ? 1 : 0)) * 18, { size: 11, color: 'rgba(220,255,246,0.6)', max: w - 20 });
    ctx.globalAlpha = 1;
  }
  // The mode bar: point at one and hold to switch.
  function bar(s) {
    for (const b of barBoxes()) {
      const on = b.id === s.mode, hot = b.id === s.barOver;
      ctx.fillStyle = on ? 'rgba(120,255,226,0.9)' : hot ? 'rgba(120,255,226,0.3)' : 'rgba(6,22,24,0.8)';
      ctx.strokeStyle = 'rgba(120,255,226,0.55)'; ctx.lineWidth = 1; box(b.x, b.y, b.w, b.h, 15); ctx.fill(); ctx.stroke();
      text(b.label, b.x + b.w / 2, b.y + b.h / 2, { size: 11, weight: 500, color: on ? '#032722' : '#dcfff6', align: 'center' });
    }
  }
  function penBarPaint(s) {
    for (const b of penBoxes()) {
      const on = b.id === style.pen, hot = b.id === s.penOver;
      ctx.fillStyle = on ? 'rgba(120,255,226,0.85)' : hot ? 'rgba(120,255,226,0.3)' : 'rgba(6,22,24,0.8)';
      ctx.strokeStyle = b.id === 'pen' || b.id === 'glow' || b.id === 'highlighter' || b.id === 'fill' ? style.color : 'rgba(120,255,226,0.55)';
      ctx.lineWidth = on ? 2.5 : 1; box(b.x, b.y, b.w, b.h, 12); ctx.fill(); ctx.stroke();
      text(b.icon, b.x + b.w / 2, b.y + b.h / 2 + 1, { size: 20, align: 'center' });
      if (hot) text(b.label, b.x - 8, b.y + b.h / 2, { size: 11, align: 'right' });
    }
  }
  // A ring that fills while a gesture is held (by the hand, or on what's being picked), so it's clear something is
  // about to happen.
  function holdRing(s, t) {
    const p = held.progress(t), dw = s.mode === 'mouse' && feel.dwell ? s.dwell.progress(t) : 0;
    const u = Math.max(p?.u ?? 0, dw);
    const at = s.ringAt ?? s.primary?.pt;
    if (!u || u < 0.08 || !at) return;
    const [x, y] = at;
    ctx.strokeStyle = 'rgba(120,255,226,0.25)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = HOT; ctx.shadowColor = ACC; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + u * Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0;
  }
  function drawKeyboard(s, t) {
    const kb = s.kb, keys = keysNow(kb);
    for (const k of keys) {
      const hot = kb.hot?.key === k.key, flash = kb.flash?.key === k.key && t - kb.flash.t < 220, on = k.key === 'shift' && kb.shift;
      ctx.fillStyle = flash ? HOT : hot ? 'rgba(120,255,226,0.45)' : on ? 'rgba(120,255,226,0.3)' : 'rgba(6,22,24,0.82)';
      ctx.strokeStyle = 'rgba(120,255,226,0.6)'; ctx.lineWidth = hot ? 2 : 1; box(k.x, k.y, k.w, k.h, 8); ctx.fill(); ctx.stroke();
      text(k.label, k.x + k.w / 2, k.y + k.h / 2, { size: (feel.keyboard === 'big' ? 1.3 : 1) * (k.label.length > 1 && k.label !== 'space' ? 18 : 16), weight: 600, color: flash ? '#032722' : '#dcfff6', align: 'center' });
    }
    // The glide so far.
    if (kb.path?.length > 1) { ctx.strokeStyle = 'rgba(255,230,120,0.85)'; ctx.lineWidth = 4; ctx.lineCap = 'round'; line(kb.path, false); ctx.stroke(); }
    const sb = suggBoxes(keys);
    for (const b of sb) {
      const w = kb.sugg[b.i];
      if (!w) continue;
      const hot = kb.suggHot === b.i;
      ctx.fillStyle = hot ? 'rgba(120,255,226,0.45)' : 'rgba(6,22,24,0.86)'; ctx.strokeStyle = 'rgba(255,230,120,0.7)'; ctx.lineWidth = hot ? 2 : 1;
      box(b.x, b.y, b.w, b.h, 18); ctx.fill(); ctx.stroke();
      text(w, b.x + b.w / 2, b.y + b.h / 2, { size: 14, weight: 500, align: 'center', max: b.w - 12 });
    }
    const top = sb[0].y + 44, w = Math.min(innerWidth * 0.6, 640), x = (innerWidth - w) / 2;
    ctx.fillStyle = 'rgba(6,22,24,0.86)'; box(x, top, w, 32, 8); ctx.fill();
    text(`${kb.typed}${Math.floor(t / 500) % 2 ? '▏' : ' '}`, innerWidth / 2, top + 16, { size: 14, weight: 500, align: 'center', max: w - 20 });
  }
  function drawWrite(s, t) {
    const b = padBox(), wr = s.write;
    ctx.fillStyle = 'rgba(6,22,24,0.55)'; ctx.strokeStyle = 'rgba(120,255,226,0.5)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; box(b.x, b.y, b.w, b.h, 16); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    if (!wr.strokes.length) text('Pinch and write here', b.x + b.w / 2, b.y + b.h / 2, { size: 16, color: 'rgba(220,255,246,0.45)', align: 'center' });
    for (const st of wr.strokes) pen(st, false, { glow: 0.8, width: 5, color: '#ffffff' });
    if (wr.strokes.length && !wr.cur) {
      const u = Math.min(1, (t - wr.last) / holdMs(1500));
      ctx.fillStyle = ACC; ctx.fillRect(b.x, b.y + b.h + 8, b.w * u, 3);
    }
  }
  function drawSpell(s, t) {
    const sp = s.spell, x = innerWidth / 2, y = innerHeight * 0.4;
    panelBox(x - 90, y - 90, 180, 180);
    text(sp.letter ?? '…', x, y - 6, { size: 96, weight: 700, color: sp.letter ? ACC : 'rgba(220,255,246,0.35)', align: 'center' });
    text(sp.letter ? 'hold it still' : 'show a letter', x, y + 66, { size: 11, align: 'center' });
    if (sp.typed && t - sp.shown < 700) text(`typed ${sp.typed}`, x, y - 110, { size: 13, color: HOT, align: 'center' });
  }
  function drawPiano(s, t) {
    const keys = G.pianoKeys(innerWidth, innerHeight);
    for (const k of keys) {
      const on = t - (s.lit.get(k.note) ?? -1e9) < 180;
      ctx.fillStyle = on ? HOT : k.black ? 'rgba(6,22,24,0.95)' : 'rgba(220,255,246,0.18)';
      ctx.strokeStyle = 'rgba(120,255,226,0.7)'; ctx.lineWidth = 1; box(k.x + 1, k.y, k.w - 2, k.h, 6); ctx.fill(); ctx.stroke();
      if (!k.black && /^C/.test(k.name)) text(k.name, k.x + k.w / 2, k.y + k.h - 14, { size: 10, color: 'rgba(220,255,246,0.7)', align: 'center' });
    }
    for (const tp of s.tips ?? []) { ctx.fillStyle = tp.down ? HOT : 'rgba(120,255,226,0.6)'; ctx.beginPath(); ctx.arc(tp.x, tp.y, tp.down ? 9 : 6, 0, Math.PI * 2); ctx.fill(); }
  }
  function drawDrums(s, t) {
    for (const p of G.drumPads(innerWidth, innerHeight)) {
      const u = Math.max(0, 1 - (t - (s.lit.get(p.id) ?? -1e9)) / 220);
      ctx.fillStyle = `rgba(120,255,226,${0.12 + u * 0.6})`; ctx.strokeStyle = ACC; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.cx, p.cy, p.r * (1 + u * 0.06), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      text(p.label, p.cx, p.cy, { size: 14, weight: 600, align: 'center' });
    }
    for (const [x, y] of s.sticks ?? []) { ctx.fillStyle = HOT; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill(); }
  }
  function drawPractice(s, t) {
    const st = s.prac ?? { step: 0 }, p = G.PRACTICE[st.step], x = innerWidth / 2, y = innerHeight * 0.22;
    panelBox(x - 260, y - 40, 520, 80);
    text(`Step ${st.step + 1} of ${G.PRACTICE.length}`, x, y - 16, { size: 11, color: ACC, align: 'center' });
    text(p.say, x, y + 10, { size: 17, weight: 600, align: 'center', max: 500 });
    if (p.id === 'dots') for (const d of s.dots) {
      ctx.fillStyle = d.hit ? 'rgba(120,255,226,0.25)' : 'rgba(255,230,120,0.85)'; ctx.strokeStyle = HOT; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.hit ? 20 : 28 + Math.sin(t / 200) * 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    if (st.since != null && p.ms) { const u = Math.min(1, (t - st.since) / p.ms); ctx.fillStyle = ACC; ctx.fillRect(x - 250, y + 36, 500 * u, 3); }
    // Their pointer, so the dots can be found.
    if (s.primary) { const [px, py] = s.primary.pt; ctx.strokeStyle = s.primary.pose.pinch ? HOT : ACC; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px, py, s.primary.pose.pinch ? 6 : 12, 0, Math.PI * 2); ctx.stroke(); }
  }
  function drawCalibrate(s, t) {
    const c = s.calib, x = innerWidth / 2, y = innerHeight * 0.22, left = Math.max(0, Math.ceil((CALIB_MS - (t - c.t0)) / 1000));
    panelBox(x - 300, y - 46, 600, 92);
    text('Move your hand slowly around the edges of where it feels comfy', x, y - 12, { size: 15, weight: 600, align: 'center', max: 580 });
    text(`(up, down, left and right, not stretching) · ${left}s`, x, y + 16, { size: 12, color: ACC, align: 'center' });
    // The reach so far, drawn as the box it will map to the screen.
    const b = G.reachBox(c.pts);
    if (b) { ctx.strokeStyle = 'rgba(255,230,120,0.9)'; ctx.setLineDash([8, 6]); ctx.lineWidth = 2; ctx.strokeRect(b.x0 * innerWidth, b.y0 * innerHeight, (b.x1 - b.x0) * innerWidth, (b.y1 - b.y0) * innerHeight); ctx.setLineDash([]); }
  }
  function drawPinchLearn(s, t) {
    const L = s.pinchL, u = t - L.t0, x = innerWidth / 2, y = innerHeight * 0.3, first = u < LEARN_MS;
    panelBox(x - 260, y - 50, 520, 100);
    text(first ? '✋ Hold your hand open, fingers apart' : '🤏 Now pinch thumb and first finger together', x, y - 14, { size: 16, weight: 600, align: 'center', max: 500 });
    const part = first ? u / LEARN_MS : (u - LEARN_MS) / LEARN_MS;
    ctx.fillStyle = ACC; ctx.fillRect(x - 240, y + 24, 480 * Math.min(1, part), 4);
    const h = s.primary ?? [...s.hands.values()][0];
    if (h) text(`gap: ${h.pose.ratio.toFixed(2)}`, x, y + 40, { size: 11, color: 'rgba(220,255,246,0.7)', align: 'center' });
  }
  // The gesture tester: everything the camera reads from each hand, live.
  function drawTester(s, t) {
    const hands = [...s.hands.values()], x = 18, y0 = 60, w = 330;
    const th = feel.pinch ?? { on: G.PINCH_ON, off: G.PINCH_OFF };
    const rowsPer = 8, h = 48 + Math.max(1, hands.length) * (rowsPer * 18 + 14);
    panelBox(x, y0, w, h);
    text('Gesture tester', x + 12, y0 + 16, { weight: 600, color: ACC });
    text(`${s.frames.length} fps · light ${s.luma != null ? Math.round(s.luma) : '?'}${s.luma != null && G.lightHint(s.luma) ? ' (poor)' : ''}`, x + 12, y0 + 34, { size: 11 });
    if (!hands.length) text('No hand in view', x + 12, y0 + 60, { size: 12, color: '#ffb3b3' });
    hands.forEach((hd, i) => {
      let y = y0 + 56 + i * (rowsPer * 18 + 14);
      const row = (str, color) => { text(str, x + 12, y, { size: 11, color, max: w - 24 }); y += 18; };
      const why = hd.rest ? ' · resting (ignored)' : hd.far ? ' · too far (ignored)' : hd.off ? ' · other hand (ignored)' : ' · active';
      row(`${hd.side ?? 'hand'}${why}`, ACC);
      const dist = G.distanceHint(hd.size);
      row(`size ${hd.size.toFixed(3)}${dist ? ` · ${dist.toLowerCase()}` : ' · good distance'}`);
      const up = G.fingersUp(hd.lm);
      row(`fingers up: ${['index', 'middle', 'ring', 'pinky'].map((f, k) => (up[k] ? f : '·')).join(' ')}`);
      row(`shape: ${hd.pose.pinch ? 'pinch' : G.shapeOf(hd.pose) ?? '—'}${G.fingerLetter(hd.lm) ? ` · letter ${G.fingerLetter(hd.lm)}` : ''}`);
      // The pinch gap with where it closes (on) and opens (off).
      const bx = x + 12, bw = w - 24, k = (v) => bx + Math.min(1, v / 1.2) * bw;
      ctx.fillStyle = 'rgba(120,255,226,0.15)'; ctx.fillRect(bx, y - 5, bw, 10);
      ctx.fillStyle = hd.pose.pinch ? HOT : ACC; ctx.fillRect(bx, y - 5, k(hd.pose.ratio) - bx, 10);
      ctx.fillStyle = '#ffe68a'; ctx.fillRect(k(th.on) - 1, y - 8, 2, 16); ctx.fillStyle = '#ff9a9a'; ctx.fillRect(k(th.off) - 1, y - 8, 2, 16);
      y += 16;
      row(`pinch gap ${hd.pose.ratio.toFixed(2)} (closes < ${th.on.toFixed(2)}, opens > ${th.off.toFixed(2)})`, 'rgba(220,255,246,0.75)');
      row(`piano taps: ${G.fingerPresses(hd.lm).map((b) => (b ? '▼' : '·')).join(' ')}`, 'rgba(220,255,246,0.75)');
    });
  }
  let lastPaint = 0;
  function paint(t) {
    if (!ctx) return;
    const dt = lastPaint ? Math.min(100, t - lastPaint) : 16;
    lastPaint = t;
    const d = devicePixelRatio || 1;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const m = S?.mode;
    if (m === 'standby') { holdRing(S, t); chip(t); return; }
    for (const s of shapes) { if (s.hidden) continue; if (s.solid) solid(s, t, dt); else shapePath(s); }
    if (S?.stroke) pen(S.stroke.pts, false, { glow: 1, color: style.color, width: style.width, kind: style.pen });
    if (m === 'keys') drawKeyboard(S, t);
    if (m === 'write') drawWrite(S, t);
    if (m === 'spell') drawSpell(S, t);
    if (m === 'piano') drawPiano(S, t);
    if (m === 'drums') drawDrums(S, t);
    if (m === 'fruit') drawFruit(S, t);
    if (m === 'practice') drawPractice(S, t);
    if (m === 'calibrate') drawCalibrate(S, t);
    if (m === 'pinchlearn') drawPinchLearn(S, t);
    if (S) for (const h of S.hands.values()) hand(S, h);
    if (S) {
      preview(S, m === 'test' || m === 'calibrate');
      if (m === 'test') drawTester(S, t); else if (!PASSING.includes(m)) { sheet(S, t); bar(S); }
      if (m === 'draw') penBarPaint(S);
      holdRing(S, t);
    }
    if (S?.bye) {
      // Holding both hands up: a ring fills until it stops.
      const u = Math.min(1, (t - S.bye.t0) / holdMs(BYE_MS)), cx = innerWidth / 2, cy = innerHeight / 2;
      ctx.strokeStyle = ACC; ctx.lineWidth = 4; ctx.shadowColor = ACC; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.arc(cx, cy, 34, -Math.PI / 2, -Math.PI / 2 + u * Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0;
    }
    chip(t);
  }

  // ---------------------------------------------------------------- saving: the drawing as a picture
  // Cropped to what's drawn (with a margin), on the overlay's dark glass so the teal lines show (or white ink on black
  // for handwriting to read), at twice the screen's size for crisp lines (capped at 4096 px a side). Solids are kept as
  // they're turned right now. type: image/png or image/jpeg (pages for a PDF).
  function picture(list, { ink = false, type = 'image/png' } = {}) {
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
      ctx.fillStyle = ink ? '#000000' : '#061618'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.setTransform(k, 0, 0, k, (pad - x0) * k, (pad - y0) * k);
      const t = performance.now() + 10_000; // long after they were born: no growing, no flash
      for (const s of vis) { if (s.solid) solid(s, t, 0, true); else shapePath(s); }
      return { data: c.toDataURL(type, 0.9).split(',')[1] ?? '', w: c.width, h: c.height };
    } finally { ctx = screen; }
  }
  // The camera's picture with where they point marked: a ring at the fingertip and a line on along the finger.
  function pointPicture() {
    const s = S, h = s?.primary ?? (s ? [...s.hands.values()][0] : null);
    if (!s || !h) return null;
    const v = s.video, vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return null;
    const c = document.createElement('canvas');
    c.width = vw; c.height = vh;
    const g = c.getContext('2d');
    g.drawImage(v, 0, 0, vw, vh);
    const tip = [h.lm[8].x * vw, h.lm[8].y * vh], base = [h.lm[5].x * vw, h.lm[5].y * vh];
    const dx = tip[0] - base[0], dy = tip[1] - base[1], L = Math.hypot(dx, dy) || 1;
    const end = [tip[0] + (dx / L) * vw * 0.5, tip[1] + (dy / L) * vw * 0.5];
    g.strokeStyle = '#ff2d55'; g.lineWidth = 4; g.setLineDash([10, 8]);
    g.beginPath(); g.moveTo(tip[0], tip[1]); g.lineTo(end[0], end[1]); g.stroke(); g.setLineDash([]);
    g.beginPath(); g.arc(tip[0], tip[1], 16, 0, Math.PI * 2); g.stroke();
    return { data: c.toDataURL('image/jpeg', 0.85).split(',')[1] ?? '', w: vw, h: vh, pointing: !!h.pose.point };
  }

  // ---------------------------------------------------------------- what the sidecar asks for
  function act(m) {
    const t = performance.now();
    const reply = (extra) => send({ type: 'air_shapes', id: m.id, on: !!S && S.mode !== 'standby', mode: S?.mode ?? null, shapes: [], ...extra });
    if (m.action === 'pose') {
      const h = S?.primary ?? (S ? [...S.hands.values()][0] : null);
      reply({ pose: h ? (h.pose.pinch ? 'pinch' : G.shapeOf(h.pose)) : null });
      return;
    }
    if (m.action === 'describe') { reply({ shapes: G.describe(shapes, R.origin) }); return; }
    if (m.action === 'save') {
      const list = shapes.some((s) => !s.hidden) ? shapes : lastShapes;
      const png = picture(list);
      reply({ shapes: G.describe(list, R.origin), ...(png ? { png: png.data, w: png.w, h: png.h } : {}) });
      return;
    }
    if (m.action === 'pages') {
      // Every page as a JPEG, for a PDF (the pages kept from just before it stopped, if it has).
      pages[page] = shapes;
      const all = pages.some((p) => p.some((x) => !x.hidden)) ? pages : lastPages;
      reply({ pages: all.map((p) => picture(p, { type: 'image/jpeg' })).filter(Boolean) });
      return;
    }
    if (m.action === 'solids') {
      const list = (shapes.some((s) => s.solid) ? shapes : lastShapes).filter((s) => s.solid && !s.hidden);
      reply({ solids: list.map((s) => ({ kind: s.solid, at: s.at.map((v) => Math.round(v)), size: Math.round(s.size), rot: { yaw: +s.rot.yaw.toFixed(3), pitch: +s.rot.pitch.toFixed(3), roll: +s.rot.roll.toFixed(3) } })) });
      return;
    }
    if (m.action === 'point_look') { const p = pointPicture(); reply(p ? { jpeg: p.data, w: p.w, h: p.h, pointing: p.pointing } : { none: true }); return; }
    if (m.action === 'type') { if (m.text) { typeText(String(m.text)); status(`Typed: ${String(m.text).slice(0, 40)}`, 2); } return; }
    if (m.action === 'feel_mode' && (PASSING.includes(m.mode) || MODES.includes(m.mode))) { if (S) setMode(m.mode); else start(m.mode, m.device); return; }
    if (m.action === 'undo') { const h = history.pop(); if (h) { if (h.page !== page) goPage(h.page); setShapes(h.list); } }
    else if (m.action === 'clear') { if (shapes.length) { keep(); setShapes([]); } }
    else if (m.action === 'tidy') {
      if (shapes.some((s) => s.raw)) { keep(); setShapes(shapes.map((s) => (s.raw ? { ...G.tidy(s.pts), born: t, color: s.color, width: s.width, fill: s.fill } : s))); }
    } else if (m.action === 'make3d') {
      keep();
      setShapes(shapes.map((s) => { if (s.solid) return s; const neat = s.raw ? { ...G.tidy(s.pts), color: s.color } : s, kind = G.solidFor(neat.type); return kind ? solidFrom(neat, kind, t) : s; }));
      setMode('3d');
    } else if (m.action === 'style') {
      const color = COLORS[String(m.color ?? '').toLowerCase()], width = WIDTHS[String(m.width ?? '').toLowerCase()];
      if (color) style.color = color;
      if (width) style.width = width;
      if (PENS.some(([id]) => id === m.pen)) style.pen = m.pen;
      const vis = shapes.filter((s) => !s.hidden);
      const targets = m.to === 'all' ? vis : m.to === 'last' ? vis.slice(-1) : [];
      if (targets.length) { keep(); for (const s of targets) { if (color) s.color = color; if (width && !s.solid && s.type !== 'text') s.width = width; if (m.pen && !s.solid && s.type !== 'text' && m.pen !== 'eraser' && m.pen !== 'fill') s.pen = m.pen; s.lit = t; } }
    } else if (m.action === 'fill') {
      const color = COLORS[String(m.color ?? '').toLowerCase()] ?? style.color;
      const can = shapes.filter((s) => !s.hidden && G.fillable(s));
      const targets = m.to === 'all' ? can : can.slice(-1);
      if (targets.length) { keep(); for (const s of targets) { s.fill = color; s.lit = t; } }
    } else if (m.action === 'totext' && m.text) {
      // Their handwriting replaced by the words it says, in the same place and size.
      const raw = shapes.filter((s) => s.raw && !s.hidden);
      if (raw.length) {
        keep();
        const [x, y, w, h] = G.bbox(raw.flatMap((s) => s.pts));
        const size = Math.max(18, Math.min(h * 0.8, (w / Math.max(1, String(m.text).length)) * 1.6));
        setShapes(shapes.filter((s) => !raw.includes(s)));
        canvas(); ctx.font = `600 ${size}px ${MONO}`;
        const tw = ctx.measureText(String(m.text)).width + 8, th = size * 1.3, cx = x + w / 2, cy = y + h / 2;
        shapes.push({ type: 'text', text: String(m.text).slice(0, 80), pts: [[cx - tw / 2, cy - th / 2], [cx + tw / 2, cy + th / 2]], color: raw[0].color ?? style.color, born: t });
      }
    } else if (m.action === 'page') {
      if (m.to === 'prev') goPage(page - 1); else if (m.to === 'new') goPage(pages.length); else goPage(page + 1);
    } else if (m.action === 'physics') {
      physics = !!m.on; lastFall = 0;
      for (const s of shapes) if (s.solid) { s.v = [0, 0]; if (physics) s.spin = false; }
      status(physics ? 'Physics on: solids fall. Grab and throw them.' : 'Physics off.', 3);
    } else if (m.action === 'copy') {
      const last = [...shapes].reverse().find((s) => s.solid && !s.hidden);
      if (last) { keep(); copySolid(last, t); }
    } else if (m.action === 'label' && m.text) {
      // Under the newest shape, else in the middle of the screen; in the pen's colour.
      keep();
      canvas();
      const label = String(m.text).slice(0, 80), size = 22;
      ctx.font = `600 ${size}px ${MONO}`;
      const w = ctx.measureText(label).width + 8, h = size * 1.3;
      const last = [...shapes].reverse().find((s) => !s.hidden);
      let cx = innerWidth / 2, cy = innerHeight / 2;
      if (last) { const [bx, by, bw, bh] = last.solid ? [last.at[0] - last.size / 2, last.at[1] - last.size / 2, last.size, last.size] : G.bbox(last.pts); cx = bx + bw / 2; cy = Math.min(innerHeight - h, by + bh + h * 0.9); }
      shapes.push({ type: 'text', text: label, pts: [[cx - w / 2, cy - h / 2], [cx + w / 2, cy + h / 2]], color: style.color, born: t });
    } else if (m.action === 'add' && G.SOLID_NAMES.includes(m.shape)) {
      keep();
      const size = Math.min(innerWidth, innerHeight) * 0.28, n = shapes.filter((s) => s.solid).length;
      shapes.push({ solid: m.shape, at: [innerWidth / 2 + ((n % 3) - 1) * size * 1.2, innerHeight / 2], size, rot: { yaw: 0.6, pitch: 0.35, roll: 0 }, spin: !physics, born: t, pts: [], color: style.color, v: [0, 0] });
      if (S && S.mode !== '3d') setMode('3d');
    }
    canvas();
    if (!S) paintSoon(); else paint(t);
  }

  R.air = {
    handle(m) {
      if (m.kind === 'air') {
        if (m.gestures) setGestures(m.gestures);
        if (m.feel) setFeel(m.feel, m.standby);
        else if (m.standby !== undefined) standbyOk = !!m.standby;
        if (m.on) start(m.mode, m.device);
        else if (S?.mode === 'standby' && standbyOk && feel.wake && m.why !== 'off') { /* already waiting for a palm */ }
        else stop(m.why ?? 'asked');
      } else if (m.kind === 'air_do') act(m);
      else if (m.kind === 'air_gestures') setGestures(m.map);
      else if (m.kind === 'air_feel') setFeel(m.feel, m.standby);
    },
    get active() { return !!S && S.mode !== 'standby'; },
    /** For tests: the state a session starts with in a mode. */
    freshFor: (mode) => fresh({ mode }),
    get mode() { return S && S.mode !== 'standby' ? S.mode : null; },
    // For presence.js: the same checked model download and MediaPipe loader.
    modelBytes: (spec) => modelBytes(spec, null), vision: loadVision, files: FILES,
  };
})();
