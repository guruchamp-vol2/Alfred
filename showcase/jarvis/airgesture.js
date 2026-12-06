// Hand tracking's arithmetic (air.js runs the camera and draws): what a hand is doing from MediaPipe's 21 landmarks
// (pinch, fist, open, a wave), where it points on the screen, a jitter filter, "clean it up" (a sketch to a neat
// line, circle, rectangle or triangle), moving and resizing shapes, and the wireframe solids of the 3D mode.
// No DOM and no camera here, so test/air.test.mjs checks it all.
(() => {
  const R = window.Jarvis || (window.Jarvis = {});

  // ---------------------------------------------------------------- one hand
  // Landmarks: 0 wrist, 4 thumb tip, 5/9/13/17 knuckles, 6/10/14/18 middle joints, 8/12/16/20 fingertips.
  const TIPS = [8, 12, 16, 20], PIPS = [6, 10, 14, 18];
  const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  /** The hand's own size (wrist to the middle knuckle), so gestures read the same near the camera and far from it. */
  const handSize = (lm) => Math.max(1e-4, d2(lm[0], lm[9]));
  const pinchRatio = (lm, tip = 8) => d2(lm[4], lm[tip]) / handSize(lm);
  /** Which of index, middle, ring and pinky are straight: the tip is well beyond its middle joint, seen from the wrist. */
  const fingersUp = (lm) => TIPS.map((t, i) => d2(lm[t], lm[0]) > d2(lm[PIPS[i]], lm[0]) * 1.12);
  // Pinches close below ON and open above OFF, so one held near the edge doesn't flicker.
  const PINCH_ON = 0.34, PINCH_OFF = 0.48; // a little forgiving: a loose pinch still counts

  /** What one hand is doing, given what it was doing last frame (prev, for the pinch's two thresholds). */
  function pose(lm, prev = {}) {
    const up = fingersUp(lm), n = up.filter(Boolean).length;
    const r1 = pinchRatio(lm, 8), r2 = pinchRatio(lm, 12), size = handSize(lm);
    // Thumbs up or down: the fingers curled and the thumb out, well above (or below) the knuckles.
    const thumbOut = n === 0 && d2(lm[4], lm[5]) > size * 0.8;
    const thumbUp = thumbOut && lm[4].y < Math.min(lm[5].y, lm[9].y) - size * 0.5;
    const thumbDown = thumbOut && lm[4].y > Math.max(lm[5].y, lm[17].y, lm[0].y) + size * 0.3;
    const fist = n === 0 && r1 > 0.25 && !thumbUp && !thumbDown;
    const pinch = !fist && (prev.pinch ? r1 < PINCH_OFF : r1 < PINCH_ON);
    // Thumb to middle finger, with the index finger straight: the air mouse's right click.
    const pinch2 = !fist && !pinch && up[0] && (prev.pinch2 ? r2 < PINCH_OFF : r2 < PINCH_ON);
    // Shapes for custom gestures: peace (index and middle up), pointing up (index alone), rock (index and pinky).
    // (A thumb resting on the curled middle finger is normal when pointing, so pinch2 doesn't stop point or rock.)
    const free = !pinch && !fist && r1 > 0.45;
    const peace = free && !pinch2 && up[0] && up[1] && !up[2] && !up[3];
    const point = free && up[0] && !up[1] && !up[2] && !up[3] && lm[8].y < lm[5].y;
    const rock = free && up[0] && !up[1] && !up[2] && up[3];
    return { pinch, pinch2, fist, thumbUp, thumbDown, open: n >= 4 && !pinch && r1 > 0.5, up: n, ratio: r1, peace, point, rock };
  }
  /** The held shape a custom gesture can be bound to, or null. */
  const shapeOf = (p) => (p.thumbUp ? 'thumbs_up' : p.thumbDown ? 'thumbs_down' : p.peace ? 'peace' : p.point ? 'point_up' : p.rock ? 'rock' : p.open ? 'palm' : p.fist ? 'fist' : null);

  // ---------------------------------------------------------------- a dial: steps while a hand moves up or down
  /** push(y px or null when let go) → +n steps up, -n down, 0: one step each `step` px moved from where it began. */
  function dialWatch({ step = 40 } = {}) {
    let base = null;
    return {
      reset() { base = null; },
      push(y) {
        if (y == null) { base = null; return 0; }
        if (base == null) { base = y; return 0; }
        const n = Math.trunc((base - y) / step);
        if (n) base -= n * step;
        return n;
      },
    };
  }

  // ---------------------------------------------------------------- the air keyboard
  // Rows of keys across the lower part of the screen; each key is [label, what it types].
  const KEY_ROWS = [
    '1234567890'.split(''), 'qwertyuiop'.split(''), 'asdfghjkl'.split('').concat(["'"]), 'zxcvbnm'.split('').concat([',', '.', '?']),
  ];
  const KEY_SPECIAL = [['⇧', 'shift', 1.5], ['space', 'space', 5], ['⌫', 'backspace', 1.5], ['↵', 'enter', 1.5]];
  /** The keys' boxes for a screen of w×h px: [{ label, key, x, y, w, h }]. */
  function keyboard(w, h, shift = false) {
    const kw = Math.min(64, (w * 0.8) / 10), kh = Math.min(56, h * 0.07), gap = 6;
    const top = h - (kh + gap) * 5 - 110, out = [];
    KEY_ROWS.forEach((row, r) => {
      const rw = row.length * (kw + gap) - gap, x0 = (w - rw) / 2;
      row.forEach((c, i) => { const ch = shift ? c.toUpperCase() : c; out.push({ label: ch, key: ch, x: x0 + i * (kw + gap), y: top + r * (kh + gap), w: kw, h: kh }); });
    });
    const units = KEY_SPECIAL.reduce((n, k) => n + k[2], 0), rw = units * kw + (KEY_SPECIAL.length - 1) * gap;
    let x = (w - rw) / 2;
    for (const [label, key, u] of KEY_SPECIAL) { out.push({ label, key, x, y: top + 4 * (kh + gap), w: u * kw, h: kh }); x += u * kw + gap; }
    return out;
  }
  /** The key under (x, y), or null. */
  const keyAt = (keys, x, y) => keys.find((k) => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h) ?? null;
  /** Where the hand points: between thumb and index tips, so it doesn't jump when they pinch together. */
  const tipPoint = (lm) => ({ x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 });
  const palm = (lm) => ({ x: (lm[0].x + lm[5].x + lm[17].x) / 3, y: (lm[0].y + lm[5].y + lm[17].y) / 3 });

  /** Camera coordinates (0..1, as the camera sees it) to screen px: mirrored like a mirror, and the middle of the
   *  picture stretched over the whole screen, so the corners are in reach without leaning out of view. */
  function toScreen(p, w, h, margin = 0.16) {
    const x = clamp((1 - p.x - margin) / (1 - 2 * margin), 0, 1), y = clamp((p.y - margin) / (1 - 2 * margin), 0, 1);
    return [x * w, y * h];
  }

  // ---------------------------------------------------------------- the 1€ filter (Casiez et al.): smooth when still, quick when moving
  function oneEuro({ minCutoff = 1.2, beta = 0.012, dCutoff = 1 } = {}) {
    let last = null, dx = 0, dy = 0, t0 = 0;
    const alpha = (cut, dt) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
    return {
      reset() { last = null; },
      at(x, y, t) {
        if (!last) { last = [x, y]; dx = dy = 0; t0 = t; return [x, y]; }
        const dt = Math.max(1 / 240, (t - t0) / 1000); t0 = t;
        const ad = alpha(dCutoff, dt);
        dx = lerp(dx, (x - last[0]) / dt, ad); dy = lerp(dy, (y - last[1]) / dt, ad);
        const a = alpha(minCutoff + beta * Math.hypot(dx, dy), dt);
        last = [lerp(last[0], x, a), lerp(last[1], y, a)];
        return last;
      },
    };
  }

  // ---------------------------------------------------------------- a wave: an open hand going side to side
  /** push(t ms, x 0..1, open) → true once per wave: three turns, each a real swing, within 1.4 s. */
  function waveWatch({ swing = 0.05, turns = 3, within = 1400, rest = 1500 } = {}) {
    let pts = [], quiet = 0;
    return {
      reset() { pts = []; },
      push(t, x, open) {
        if (!open || t < quiet) { pts = []; return false; }
        pts.push([t, x]);
        pts = pts.filter((p) => t - p[0] <= within);
        let dir = 0, ext = pts[0][1], n = 0;
        for (const [, v] of pts) {
          const go = Math.sign(v - ext);
          if (!dir) { if (Math.abs(v - ext) >= swing) { dir = go; ext = v; } continue; }
          if (go === dir) ext = v;
          else if (Math.abs(v - ext) >= swing) { n++; dir = go; ext = v; }
        }
        if (n >= turns) { pts = []; quiet = t + rest; return true; }
        return false;
      },
    };
  }

  // ---------------------------------------------------------------- a swipe: an open hand thrown sideways
  /** push(t ms, x 0..1 as seen on screen, open) → 1 (to the right), -1 (to the left) or 0: a quarter of the picture
   *  within 0.4 s, once, then a second's rest. */
  function swipeWatch({ far = 0.25, within = 400, rest = 1000 } = {}) {
    let pts = [], quiet = 0;
    return {
      reset() { pts = []; },
      push(t, x, open) {
        if (!open || t < quiet) { pts = []; return 0; }
        pts.push([t, x]);
        pts = pts.filter((p) => t - p[0] <= within);
        const d = x - pts[0][1];
        if (Math.abs(d) >= far) { pts = []; quiet = t + rest; return Math.sign(d); }
        return 0;
      },
    };
  }
  /** held(key, on, t, ms) → true once when `on` has stayed true for ms: a pose held, not passed through. */
  function holdWatch() {
    const since = new Map(), fired = new Set(), need = new Map();
    const held = (key, on, t, ms) => {
      if (!on) { since.delete(key); fired.delete(key); return false; }
      if (!since.has(key)) since.set(key, t);
      need.set(key, ms);
      if (fired.has(key) || t - since.get(key) < ms) return false;
      fired.add(key);
      return true;
    };
    /** How far along the longest hold in progress is (0..1) and its key, for the ring drawn by the hand. */
    held.progress = (t) => {
      let best = null;
      for (const [k, t0] of since) {
        if (fired.has(k) || !need.get(k)) continue;
        const u = Math.min(1, (t - t0) / need.get(k));
        if (u > 0.08 && (!best || u > best.u)) best = { key: k, u };
      }
      return best;
    };
    return held;
  }

  // ---------------------------------------------------------------- shapes
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const pathLen = (pts) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);
  function bbox(pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    return [x0, y0, x1 - x0, y1 - y0];
  }
  function segDist(p, a, b) {
    const vx = b[0] - a[0], vy = b[1] - a[1], l = vx * vx + vy * vy;
    const t = l ? clamp(((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l, 0, 1) : 0;
    return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
  }
  /** Ramer–Douglas–Peucker: the corners of a line, within eps px. */
  function simplify(pts, eps) {
    if (pts.length < 3) return pts.slice();
    let k = 0, far = -1;
    for (let i = 1; i < pts.length - 1; i++) { const d = segDist(pts[i], pts[0], pts[pts.length - 1]); if (d > far) { far = d; k = i; } }
    if (far <= eps) return [pts[0], pts[pts.length - 1]];
    return [...simplify(pts.slice(0, k + 1), eps).slice(0, -1), ...simplify(pts.slice(k), eps)];
  }
  /** Corners of a closed loop: simplified from its point farthest from the start, so the start isn't a fake corner. */
  function corners(pts, eps) {
    let k = 0, far = -1;
    for (let i = 1; i < pts.length; i++) { const d = dist(pts[0], pts[i]); if (d > far) { far = d; k = i; } }
    const a = simplify(pts.slice(0, k + 1), eps), b = simplify([...pts.slice(k), pts[0]], eps);
    const out = [...a.slice(0, -1), ...b.slice(0, -1)];
    // A corner barely bent is no corner.
    return out.filter((p, i) => {
      const prev = out[(i + out.length - 1) % out.length], next = out[(i + 1) % out.length];
      const a1 = Math.atan2(p[1] - prev[1], p[0] - prev[0]), a2 = Math.atan2(next[1] - p[1], next[0] - p[0]);
      let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      return turn > 0.45;
    });
  }
  const angleOf = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const nearAxis = (a) => { const m = Math.abs(((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)); return Math.min(m, Math.PI / 2 - m) < 0.3; };

  /** "Clean it up": a hand-drawn stroke as the neat shape it was meant to be, or itself (smoothed) when it's none. */
  function tidy(pts) {
    if (!pts || pts.length < 2) return { type: 'free', pts: (pts || []).slice() };
    const L = pathLen(pts), [x, y, w, h] = bbox(pts), diag = Math.hypot(w, h);
    if (L < 12) return { type: 'free', pts: pts.slice() };
    const gap = dist(pts[0], pts[pts.length - 1]);
    if (gap > Math.max(24, 0.2 * L)) {
      // Open: a line when it's nearly straight, else the stroke itself, smoothed.
      if (gap / L > 0.9) return { type: 'line', pts: [pts[0], pts[pts.length - 1]] };
      return { type: 'free', pts: smooth(pts) };
    }
    // Closed: how far from the ellipse in its box, then how many corners.
    const cx = x + w / 2, cy = y + h / 2, rx = Math.max(1, w / 2), ry = Math.max(1, h / 2);
    const err = pts.reduce((s, [px, py]) => s + Math.abs(Math.hypot((px - cx) / rx, (py - cy) / ry) - 1), 0) / pts.length;
    const cs = corners(pts, Math.max(6, diag * 0.07));
    const roundish = (a, b) => Math.abs(a - b) / Math.max(a, b) < 0.18;
    if (cs.length === 3 && err > 0.08) return { type: 'triangle', pts: cs };
    if (cs.length === 4 && err > 0.08) {
      const axes = cs.every((p, i) => nearAxis(angleOf(p, cs[(i + 1) % 4])));
      if (axes) return roundish(w, h) && w < 1.15 * h && h < 1.15 * w ? rectPts('square', x, y, (w + h) / 2, (w + h) / 2) : rectPts('rect', x, y, w, h);
      return { type: 'quad', pts: cs };
    }
    if (err < 0.22) return roundish(rx, ry) ? ellipse('circle', cx, cy, (rx + ry) / 2, (rx + ry) / 2) : ellipse('ellipse', cx, cy, rx, ry);
    if (cs.length >= 3 && cs.length <= 8) return { type: 'poly', pts: cs };
    return { type: 'free', pts: smooth(pts), closed: true };
  }
  const rectPts = (type, x, y, w, h) => ({ type, pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] });
  function ellipse(type, cx, cy, rx, ry, n = 48) {
    return { type, pts: Array.from({ length: n }, (_, k) => { const a = (k / n) * 2 * Math.PI; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; }) };
  }
  /** A light smoothing (each point to the mean of its neighbours), the ends kept where they are. */
  function smooth(pts, k = 2) {
    return pts.map((p, i) => {
      if (i < k || i >= pts.length - k) return p.slice();
      let sx = 0, sy = 0; for (let j = -k; j <= k; j++) { sx += pts[i + j][0]; sy += pts[i + j][1]; }
      return [sx / (2 * k + 1), sy / (2 * k + 1)];
    });
  }
  const CLOSED = new Set(['triangle', 'rect', 'square', 'quad', 'circle', 'ellipse', 'poly']);
  const closed = (s) => CLOSED.has(s.type) || !!s.closed;
  const centre = (s) => { const [x, y, w, h] = bbox(s.pts); return [x + w / 2, y + h / 2]; };

  /** The topmost shape under (x, y) within pad px of its box, or -1. */
  function hit(shapes, x, y, pad = 18) {
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i];
      if (s.hidden) continue;
      if (s.solid) { const r = s.size * 0.62 + pad; if (Math.hypot(x - s.at[0], y - s.at[1]) <= r) return i; continue; }
      const [bx, by, bw, bh] = bbox(s.pts);
      if (x >= bx - pad && x <= bx + bw + pad && y >= by - pad && y <= by + bh + pad) return i;
    }
    return -1;
  }
  /** Points moved, scaled and turned about c: for dragging (k=1, a=0) and two-handed resizing. */
  const transform = (pts, c, k, a, dx = 0, dy = 0) => {
    const cos = Math.cos(a), sin = Math.sin(a);
    return pts.map(([px, py]) => { const vx = (px - c[0]) * k, vy = (py - c[1]) * k; return [c[0] + vx * cos - vy * sin + dx, c[1] + vx * sin + vy * cos + dy]; });
  };

  /** The shapes in words for the model: kind and box in global screen points, newest last. */
  function describe(shapes, origin = { x: 0, y: 0 }) {
    return shapes.filter((s) => !s.hidden).map((s) => {
      if (s.solid) return { kind: s.solid, x: Math.round(s.at[0] - s.size / 2 + origin.x), y: Math.round(s.at[1] - s.size / 2 + origin.y), w: Math.round(s.size), h: Math.round(s.size), solid: true };
      const [x, y, w, h] = bbox(s.pts);
      return { kind: s.type === 'free' ? (s.closed ? 'closed sketch' : 'sketch') : s.type, x: Math.round(x + origin.x), y: Math.round(y + origin.y), w: Math.round(w), h: Math.round(h), ...(s.text ? { text: String(s.text).slice(0, 80) } : {}) };
    });
  }

  // ---------------------------------------------------------------- 3D: wireframe solids, as lines through unit-sized space (y up)
  const ring = (r, y, n = 24, axis = 'y') => Array.from({ length: n + 1 }, (_, k) => {
    const a = (k / n) * 2 * Math.PI, c = Math.cos(a) * r, s = Math.sin(a) * r;
    return axis === 'y' ? [c, y, s] : axis === 'x' ? [y, c, s] : [c, s, y];
  });
  const SOLIDS = {
    cube: () => {
      const v = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((p) => p.map((c) => c * 0.5));
      return [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].map(([a, b]) => [v[a], v[b]]);
    },
    pyramid: () => {
      const b = [[-0.5, -0.45, -0.5], [0.5, -0.45, -0.5], [0.5, -0.45, 0.5], [-0.5, -0.45, 0.5]], top = [0, 0.55, 0];
      return [[...b, b[0]], ...b.map((p) => [p, top])];
    },
    sphere: () => [-0.35, 0, 0.35].map((y) => ring(Math.sqrt(0.25 - y * y), y)).concat([0, 1, 2, 3].map((k) => {
      const a = (k / 4) * Math.PI;
      return Array.from({ length: 25 }, (_, j) => { const t = (j / 24) * 2 * Math.PI; return [Math.cos(t) * Math.cos(a) * 0.5, Math.sin(t) * 0.5, Math.cos(t) * Math.sin(a) * 0.5]; });
    })),
    cylinder: () => [ring(0.4, -0.5), ring(0.4, 0.5), ...[0, 1, 2, 3, 4, 5].map((k) => { const a = (k / 6) * 2 * Math.PI; return [[Math.cos(a) * 0.4, -0.5, Math.sin(a) * 0.4], [Math.cos(a) * 0.4, 0.5, Math.sin(a) * 0.4]]; })],
    cone: () => [ring(0.45, -0.5), ...[0, 1, 2, 3, 4, 5].map((k) => { const a = (k / 6) * 2 * Math.PI; return [[Math.cos(a) * 0.45, -0.5, Math.sin(a) * 0.45], [0, 0.5, 0]]; })],
    torus: () => [ring(0.45, 0, 32), ring(0.25, 0, 32), ...Array.from({ length: 10 }, (_, k) => {
      const a = (k / 10) * 2 * Math.PI;
      return Array.from({ length: 17 }, (_, j) => { const t = (j / 16) * 2 * Math.PI, r = 0.35 + Math.cos(t) * 0.1; return [Math.cos(a) * r, Math.sin(t) * 0.1, Math.sin(a) * r]; });
    })],
  };
  const SOLID_NAMES = Object.keys(SOLIDS);
  /** The solid a flat shape becomes in 3D: a square box, a triangle pyramid, a circle ball, a line a rod. */
  const solidFor = (type) => ({ rect: 'cube', square: 'cube', quad: 'cube', triangle: 'pyramid', circle: 'sphere', ellipse: 'sphere', line: 'cylinder', poly: 'cylinder' })[type] ?? null;
  /** A 3D point turned (yaw about y, then pitch about x, then roll about z) and seen with a little perspective:
   *  [x px, y px, depth -1 near .. 1 far]. */
  function project(p, { yaw = 0, pitch = 0, roll = 0 }, size, at) {
    let [x, y, z] = p;
    [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)];
    [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)];
    [x, y] = [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)];
    const f = 2.6 / (2.6 + z);
    return [at[0] + x * f * size, at[1] - y * f * size, clamp(z * 2, -1, 1)];
  }

  // ---------------------------------------------------------------- watching while they work (presence.js)
  /** From a face (or none) every half second: when they step away and come back, when they've been leaning in or
   *  slumped for a while (against how they sat when it started), and when they've been at it too long without a break.
   *  push(t ms, face {cx, cy, w} 0..1 | null) → a list of events: {type:'away'} {type:'back', awayFor}
   *  {type:'slouch'} {type:'break', minutes}. */
  function presenceWatch({ awayMs = 60_000, backMs = 1500, slouchMs = 180_000, slouchRest = 1_200_000, breakMs = 3_600_000, breakResets = 300_000, posture = true } = {}) {
    let here = true, lastSeen = null, seenSince = null, awayAt = null, workingSince = null, base = null, slouchSince = null, slouchQuiet = 0, breakSaid = 0;
    const samples = [];
    return {
      push(t, face) {
        const out = [];
        if (workingSince == null) workingSince = t;
        if (face) {
          lastSeen = t;
          if (seenSince == null) seenSince = t;
          if (!here && t - seenSince >= backMs) {
            here = true;
            const awayFor = t - awayAt;
            out.push({ type: 'back', awayFor });
            // A real break (five minutes or more away) starts the work clock again.
            if (awayFor >= breakResets) { workingSince = t; breakSaid = 0; }
            slouchSince = null;
          }
        } else {
          seenSince = null;
          if (here && lastSeen != null && t - lastSeen >= awayMs) { here = false; awayAt = lastSeen; out.push({ type: 'away' }); }
          if (here && lastSeen == null && t - workingSince >= awayMs) { here = false; awayAt = t; out.push({ type: 'away' }); }
        }
        if (here && face) {
          // How they sit: the first 40 good readings (about 20 s) once they're here.
          if (!base) {
            samples.push(face);
            if (samples.length >= 40) { const mid = (k) => samples.map((f) => f[k]).sort((a, b) => a - b)[20]; base = { cy: mid('cy'), w: mid('w') }; }
          } else if (posture) {
            const bad = face.cy > base.cy + 0.09 || face.w > base.w * 1.3;
            if (!bad) slouchSince = null;
            else if (slouchSince == null) slouchSince = t;
            else if (t - slouchSince >= slouchMs && t >= slouchQuiet) { out.push({ type: 'slouch' }); slouchQuiet = t + slouchRest; slouchSince = null; }
          }
          if (breakMs > 0 && t - workingSince >= breakMs * (breakSaid + 1)) { breakSaid++; out.push({ type: 'break', minutes: Math.round((t - workingSince) / 60_000) }); }
        }
        return out;
      },
      get here() { return here; },
      get base() { return base; },
    };
  }
  /** The face to watch: the biggest one (the person at the keyboard, not someone behind them). */
  function mainFace(detections, w, h) {
    let best = null;
    for (const d of detections ?? []) {
      const b = d.boundingBox;
      if (!b || !w || !h) continue;
      const f = { cx: (b.originX + b.width / 2) / w, cy: (b.originY + b.height / 2) / h, w: b.width / w };
      if (!best || f.w > best.w) best = f;
    }
    return best;
  }

  /** Faces big enough to be someone looking at the screen (not a picture on the wall behind). */
  function faceCount(detections, w, minW = 0.07) {
    return (detections ?? []).filter((d) => d.boundingBox && w && d.boundingBox.width / w >= minW && (d.categories?.[0]?.score ?? 1) >= 0.6).length;
  }
  /** Someone else looking too: two or more faces for `ms`, then quiet for `rest`. push(t, n) → true once. */
  function onlookerWatch({ ms = 3000, rest = 60_000 } = {}) {
    let since = null, quiet = 0;
    return {
      push(t, n) {
        if (n < 2) { since = null; return false; }
        if (since == null) since = t;
        if (t - since >= ms && t >= quiet) { quiet = t + rest; since = null; return true; }
        return false;
      },
    };
  }

  R.airGesture = {
    onlookerWatch,
    presenceWatch, mainFace, faceCount, shapeOf, dialWatch, keyboard, keyAt,
    PINCH_ON, PINCH_OFF, handSize, pinchRatio, fingersUp, pose, tipPoint, palm, toScreen, oneEuro, waveWatch, swipeWatch, holdWatch,
    pathLen, bbox, simplify, corners, tidy, smooth, closed, centre, hit, transform, describe,
    SOLIDS, SOLID_NAMES, solidFor, project,
  };
})();
