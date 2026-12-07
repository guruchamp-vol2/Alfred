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
  function pose(lm, prev = {}, th = null) {
    const ON = th?.on ?? PINCH_ON, OFF = th?.off ?? PINCH_OFF;
    const up = fingersUp(lm), n = up.filter(Boolean).length;
    const r1 = pinchRatio(lm, 8), r2 = pinchRatio(lm, 12), size = handSize(lm);
    // Thumbs up or down: the fingers curled and the thumb out, well above (or below) the knuckles.
    const thumbOut = n === 0 && d2(lm[4], lm[5]) > size * 0.8;
    const thumbUp = thumbOut && lm[4].y < Math.min(lm[5].y, lm[9].y) - size * 0.5;
    const thumbDown = thumbOut && lm[4].y > Math.max(lm[5].y, lm[17].y, lm[0].y) + size * 0.3;
    const fist = n === 0 && r1 > 0.25 && !thumbUp && !thumbDown;
    const pinch = !fist && (prev.pinch ? r1 < OFF : r1 < ON);
    // Thumb to middle finger, with the index finger straight: the air mouse's right click.
    const pinch2 = !fist && !pinch && up[0] && (prev.pinch2 ? r2 < OFF : r2 < ON);
    // Shapes for custom gestures: peace (index and middle up), pointing up (index alone), rock (index and pinky).
    // (A thumb resting on the curled middle finger is normal when pointing, so pinch2 doesn't stop point or rock.)
    const free = !pinch && !fist && r1 > Math.max(0.45, OFF);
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

  // ---------------------------------------------------------------- feel: fitted to the person (air.js "feel" settings)
  /** A steady point to steer by: the index and middle knuckles. They move with the hand but not with the fingers, so
   *  the pointer stays put while a pinch closes (the fingertips were the old way, and a pinch pulled it aside). */
  const steadyPoint = (lm) => ({ x: (lm[5].x + lm[9].x) / 2, y: (lm[5].y + lm[9].y) / 2 });
  /** Where the hand aims. tips (the default): the index fingertip while the hand is open, sliding smoothly to the point
   *  between thumb and fingertip as they close, so a pinch selects (or draws) right at the fingertips, with no jump.
   *  knuckles: the steady point above. */
  function aimPoint(lm, aim = 'tips') {
    if (aim === 'knuckles') return steadyPoint(lm);
    const w = clamp(1 - pinchRatio(lm) / 0.8, 0, 1), m = tipPoint(lm);
    return { x: lerp(lm[8].x, m.x, w), y: lerp(lm[8].y, m.y, w) };
  }
  /** The comfortable reach from a sweep of the hand (camera points, x as seen: 0..1): the 4th to 96th percentile with
   *  a little room, at least a fifth of the picture each way. Returned in mirrored x (as on screen), like toScreen. */
  function reachBox(pts) {
    if (!pts || pts.length < 12) return null;
    const xs = pts.map((p) => 1 - p.x).sort((a, b) => a - b), ys = pts.map((p) => p.y).sort((a, b) => a - b);
    const q = (a, f) => a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))];
    let x0 = q(xs, 0.04), x1 = q(xs, 0.96), y0 = q(ys, 0.04), y1 = q(ys, 0.96);
    const pad = (a, b) => (b - a) * 0.06;
    [x0, x1] = [x0 - pad(x0, x1), x1 + pad(x0, x1)]; [y0, y1] = [y0 - pad(y0, y1), y1 + pad(y0, y1)];
    const grow = (a, b) => { const m = (a + b) / 2, h = Math.max(0.1, (b - a) / 2); return [clamp(m - h, 0, 1), clamp(m + h, 0, 1)]; };
    [x0, x1] = grow(x0, x1); [y0, y1] = grow(y0, y1);
    return { x0: +x0.toFixed(4), y0: +y0.toFixed(4), x1: +x1.toFixed(4), y1: +y1.toFixed(4) };
  }
  /** The reach box to map from: the calibrated one (or the default middle of the picture), shrunk around its middle as
   *  the speed goes up (faster: less hand movement crosses the screen). */
  function reachFor(box, speed = 1, margin = 0.16) {
    const b = box ?? { x0: margin, y0: margin, x1: 1 - margin, y1: 1 - margin };
    const k = 1 / clamp(Number(speed) || 1, 0.4, 3), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    return { x0: cx - ((b.x1 - b.x0) / 2) * k, x1: cx + ((b.x1 - b.x0) / 2) * k, y0: cy - ((b.y1 - b.y0) / 2) * k, y1: cy + ((b.y1 - b.y0) / 2) * k };
  }
  /** Camera point → screen px through a reach box (mirrored x, like toScreen). */
  function toScreenBox(p, w, h, b) {
    const x = clamp((1 - p.x - b.x0) / Math.max(1e-3, b.x1 - b.x0), 0, 1), y = clamp((p.y - b.y0) / Math.max(1e-3, b.y1 - b.y0), 0, 1);
    return [x * w, y * h];
  }
  /** The 1€ filter's settings for each smoothing choice. */
  const SMOOTHING = { quick: { minCutoff: 2.4, beta: 0.03 }, normal: { minCutoff: 1.2, beta: 0.012 }, smooth: { minCutoff: 0.55, beta: 0.006 } };
  /** How long gestures are held, by choice: a factor on every hold. */
  const HOLDS = { fast: 0.6, normal: 1, careful: 1.5 };
  /** MediaPipe names hands as if the picture were mirrored (a selfie); a webcam's isn't, so its "Left" is their right. */
  const sideOf = (label) => (label === 'Left' ? 'right' : label === 'Right' ? 'left' : null);
  /** Learnt pinch thresholds from ratios seen with the hand open and pinched: where it closes and opens, between the
   *  two, or null when the two overlap (try again). */
  function pinchThresholds(open, closed) {
    if (!open?.length || !closed?.length) return null;
    const s = (a) => a.slice().sort((x, y) => x - y), o = s(open), c = s(closed);
    const lo = o[Math.floor(o.length * 0.1)], hi = c[Math.min(c.length - 1, Math.floor(c.length * 0.9))];
    if (!(lo - hi > 0.08)) return null;
    const on = clamp(hi + (lo - hi) * 0.35, 0.18, 0.55), off = clamp(hi + (lo - hi) * 0.6, on + 0.06, 0.8);
    return { on: +on.toFixed(3), off: +off.toFixed(3) };
  }
  /** Resting: the hand dropped below the reach box (or low in the picture), so it is ignored. */
  const resting = (lm, box) => palm(lm).y > (box ? box.y1 + 0.08 : 0.88);
  /** Only the person at the computer: hands much smaller than the biggest (farther from the camera) are left out. */
  const nearest = (sizes, k = 0.55) => { const top = Math.max(0, ...sizes); return sizes.map((s) => s >= top * k); };
  /** A tip about distance from the hand's size in the picture, or ''. */
  const distanceHint = (size) => (size < 0.06 ? 'Come a little closer to the camera' : size > 0.34 ? 'Move your hand back a little' : '');
  /** A tip about the light from the picture's mean brightness (0..255), or ''. */
  const lightHint = (luma) => (luma < 42 ? "It's quite dark: a light on your hands helps" : luma > 235 ? 'Too bright behind you: the camera struggles' : '');
  /** About to pinch: the fingers closing in, so the pointer holds still and the click lands where it pointed. */
  const nearPinch = (ratio, th = { on: PINCH_ON }) => ratio < th.on + 0.12;
  /** The trackpad pointer: moves by how far the hand moved (not where it is), faster for quick moves, slower for
   *  careful ones; a fist (clutch) lets the hand move without the pointer. step(pt camera, t, {clutch, speed, w, h}) →
   *  [x, y] on screen. */
  function trackpad(start = [0, 0]) {
    let pos = start.slice(), last = null;
    return {
      get pos() { return pos; },
      set(p) { pos = p.slice(); },
      step(pt, t, { clutch = false, speed = 1, w = 1920, h = 1080 } = {}) {
        if (clutch || !pt) { last = null; return pos; }
        if (!last) { last = { x: pt.x, y: pt.y, t }; return pos; }
        const dt = Math.max(1, t - last.t), dx = -(pt.x - last.x), dy = pt.y - last.y;
        const v = Math.hypot(dx, dy) / (dt / 1000); // picture-widths a second
        const gain = clamp(0.35 + v * 2.2, 0.35, 3.2) * clamp(Number(speed) || 1, 0.4, 3) * 1.6;
        pos = [clamp(pos[0] + dx * w * gain, 0, w - 1), clamp(pos[1] + dy * h * gain * 1.25, 0, h - 1)];
        last = { x: pt.x, y: pt.y, t };
        return pos;
      },
    };
  }
  /** A pointer near a target is drawn into it: within r px of a box, pulled most of the way to its middle. */
  function magnet(pt, boxes, r = 36, pull = 0.55) {
    let best = null, bd = Infinity;
    for (const b of boxes ?? []) {
      const dx = Math.max(b.x - pt[0], 0, pt[0] - (b.x + b.w)), dy = Math.max(b.y - pt[1], 0, pt[1] - (b.y + b.h)), d = Math.hypot(dx, dy);
      if (d < bd) { bd = d; best = b; }
    }
    if (!best || bd > r) return pt;
    const cx = best.x + best.w / 2, cy = best.y + best.h / 2, k = pull * (1 - bd / (r + 1));
    return [pt[0] + (cx - pt[0]) * k, pt[1] + (cy - pt[1]) * k];
  }
  /** Dwell click: the pointer held within `still` px for ms → true once; it needs to move away before the next. */
  function dwellWatch({ still = 14, ms = 1100, away = 40 } = {}) {
    let anchor = null, t0 = 0, armed = true;
    return {
      reset() { anchor = null; armed = true; },
      progress(t) { return anchor && armed ? Math.min(1, (t - t0) / ms) : 0; },
      push(pt, t, wait = ms) {
        ms = wait;
        if (!anchor || Math.hypot(pt[0] - anchor[0], pt[1] - anchor[1]) > (armed ? still : away)) { anchor = pt.slice(); t0 = t; armed = true; return false; }
        if (armed && t - t0 >= ms) { armed = false; return true; }
        return false;
      },
    };
  }

  // ---------------------------------------------------------------- practice: a minute to learn the gestures
  const PRACTICE = [
    { id: 'show', say: 'Hold a hand up in front of the camera', ok: (i) => i.seen, ms: 600 },
    { id: 'pinch', say: 'Pinch your thumb and first finger together', ok: (i) => i.pinch, ms: 350 },
    { id: 'open', say: 'Now open your hand wide', ok: (i) => i.open, ms: 400 },
    { id: 'fist', say: 'Make a fist', ok: (i) => i.fist, ms: 400 },
    { id: 'dots', say: 'Move over each dot and pinch it', ok: (i) => i.dots >= 3, ms: 0 },
    { id: 'palm', say: 'Hold your open palm still', ok: (i) => i.open && i.still, ms: 900 },
  ];
  /** The practice's next state from what the hand does now: { step, since, done }. */
  function practiceStep(st, input, t) {
    const s = st ?? { step: 0, since: null, done: false };
    if (s.done) return s;
    const p = PRACTICE[s.step];
    if (!p.ok(input)) return { ...s, since: null };
    const since = s.since ?? t;
    if (t - since < p.ms) return { ...s, since };
    const step = s.step + 1;
    return step >= PRACTICE.length ? { step: s.step, since: null, done: true } : { step, since: null, done: false };
  }

  // ---------------------------------------------------------------- the big curved keyboard and swipe paths
  /** The keyboard, big and curved (bigger keys, rows bent along the arm's arc) or as before. */
  function keyboardFor(w, h, shift = false, big = false) {
    if (!big) return keyboard(w, h, shift);
    const kw = Math.min(104, (w * 0.94) / 10), kh = Math.min(84, h * 0.105), gap = 8;
    const top = h - (kh + gap) * 5 - 70, out = [];
    const bend = (x, kwid) => { const u = (x + kwid / 2 - w / 2) / (w / 2); return u * u * kh * 0.7; };
    KEY_ROWS.forEach((row, r) => {
      const rw = row.length * (kw + gap) - gap, x0 = (w - rw) / 2;
      row.forEach((c, i) => { const ch = shift ? c.toUpperCase() : c, x = x0 + i * (kw + gap); out.push({ label: ch, key: ch, x, y: top + r * (kh + gap) + bend(x, kw), w: kw, h: kh }); });
    });
    const units = KEY_SPECIAL.reduce((n, k) => n + k[2], 0), rw = units * kw + (KEY_SPECIAL.length - 1) * gap;
    let x = (w - rw) / 2;
    for (const [label, key, u] of KEY_SPECIAL) { out.push({ label, key, x, y: top + 4 * (kh + gap) + bend(x, u * kw), w: u * kw, h: kh }); x += u * kw + gap; }
    return out;
  }
  /** A path resampled to n evenly spaced points. */
  function resample(pts, n = 32) {
    if (!pts.length) return [];
    if (pts.length === 1) return Array.from({ length: n }, () => pts[0].slice());
    const L = pathLen(pts), step = L / (n - 1), out = [pts[0].slice()];
    if (!L) return Array.from({ length: n }, () => pts[0].slice());
    let acc = 0;
    for (let i = 1; i < pts.length && out.length < n; i++) {
      let a = pts[i - 1]; const b = pts[i]; let d = dist(a, b);
      while (acc + d >= step && out.length < n) {
        const t = (step - acc) / d, q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        out.push(q); a = q; d = dist(a, b); acc = 0;
      }
      acc += d;
    }
    while (out.length < n) out.push(pts[pts.length - 1].slice());
    return out;
  }
  /** Swipe typing: the words whose key path best matches the hand's path over the keyboard, best first (up to n).
   *  words: in order of how common they are. Each must start near where the path starts and end near where it ends. */
  function swipeWords(path, keys, words, n = 3) {
    if (!path || path.length < 2 || !keys?.length) return [];
    const at = new Map(keys.filter((k) => k.key.length === 1).map((k) => [k.key.toLowerCase(), [k.x + k.w / 2, k.y + k.h / 2]]));
    const kw = keys[0].w, near = kw * 1.6, first = path[0], last = path[path.length - 1];
    // A hand wobbles: points closer than a quarter key to the last one kept are dropped, so a wobble doesn't add length.
    const thin = [first];
    for (const p of path) if (dist(p, thin[thin.length - 1]) > kw * 0.25) thin.push(p);
    if (thin[thin.length - 1] !== last) thin.push(last);
    const P = resample(thin, 32);
    const scored = [];
    words.forEach((word, rank) => {
      if (word.length < 2) return;
      const cs = [...word].map((c) => at.get(c));
      if (cs.some((c) => !c)) return;
      if (dist(cs[0], first) > near || dist(cs[cs.length - 1], last) > near) return;
      const ideal = cs.filter((c, i) => i === 0 || c !== cs[i - 1]);
      const Q = resample(ideal, 32);
      let d = 0; for (let i = 0; i < 32; i++) d += dist(P[i], Q[i]);
      // Where it starts and ends counts most (people aim at the first and last letters).
      const ends = (dist(cs[0], first) + dist(cs[cs.length - 1], last)) / kw;
      scored.push({ word, score: d / 32 / kw + ends * 0.6 + rank * 0.0009 });
    });
    return scored.sort((a, b) => a.score - b.score).slice(0, n).map((s) => s.word);
  }
  /** Word suggestions for what's being typed: common words starting with the prefix (not the prefix itself). */
  function completions(prefix, words, n = 3) {
    const p = String(prefix ?? '').toLowerCase();
    if (!p) return words.slice(0, n);
    const out = [];
    for (const w of words) { if (w.length > p.length && w.startsWith(p)) { out.push(w); if (out.length >= n) break; } }
    return out;
  }

  // ---------------------------------------------------------------- fingerspelling (a basic, static part of the alphabet)
  /** The letter a hand shows, or null: A B C D F I L O U V W Y (the ones a camera can tell apart without motion). */
  function fingerLetter(lm) {
    const up = fingersUp(lm), size = handSize(lm), n = up.filter(Boolean).length;
    const near = (a, b, k) => d2(lm[a], lm[b]) < size * k;
    const thumbOut = d2(lm[4], lm[9]) > size * 0.95 && d2(lm[4], lm[5]) > size * 0.6;
    const [i, m, r, p] = up;
    if (n === 4) return near(4, 9, 0.75) || near(4, 13, 0.75) ? 'B' : null;
    if (i && m && r && !p) return 'W';
    if (!i && m && r && p && near(4, 8, 0.4)) return 'F';
    if (i && m && !r && !p) return near(8, 12, 0.32) ? 'U' : 'V';
    if (i && !m && !r && !p) return thumbOut ? 'L' : near(4, 12, 0.5) ? 'D' : null;
    if (!i && !m && !r && p) return thumbOut ? 'Y' : 'I';
    if (n === 0) {
      if (near(4, 8, 0.38) && near(4, 12, 0.5)) return 'O';
      const tipsOut = TIPS.every((t) => d2(lm[t], lm[0]) > size * 1.05);
      if (tipsOut && d2(lm[4], lm[8]) > size * 0.45 && d2(lm[4], lm[8]) < size * 1.3) return 'C';
      if (lm[4].y < lm[5].y && near(4, 6, 0.6) && !thumbOut) return 'A';
    }
    return null;
  }

  // ---------------------------------------------------------------- air piano and air drums: hits from fingertips
  /** Which fingers (index, middle, ring, pinky) are pressing down: a tip well below the others' (a tap on a key), held
   *  until it comes back up (prev: last frame's answer). */
  function fingerPresses(lm, prev = [false, false, false, false]) {
    const size = handSize(lm);
    return TIPS.map((t, k) => {
      const others = TIPS.filter((_, j) => j !== k).map((j) => lm[j].y);
      const drop = (lm[t].y - others.reduce((a, b) => a + b, 0) / others.length) / size;
      return prev[k] ? drop > 0.12 : drop > 0.24;
    });
  }
  /** A strike: a fast downward move that stops (a drumstick hitting). push(t ms, y px) → strength 0..1 once, else 0;
   *  it rearms after the hand comes back up. */
  function strikeWatch({ fast = 900, rearm = 25 } = {}) {
    let hist = [], armed = true, low = null;
    return {
      push(t, y) {
        hist.push([t, y]); hist = hist.filter((p) => t - p[0] <= 100);
        if (hist.length < 3) return 0;
        const [t0, y0] = hist[0], [t1, y1] = hist[hist.length - 2];
        const v = ((y1 - y0) / Math.max(1, t1 - t0)) * 1000, vNow = ((y - y1) / Math.max(1, t - t1)) * 1000;
        if (!armed) { low = Math.max(low ?? y, y); if (low - y > rearm) { armed = true; low = null; } return 0; }
        if (v > fast && vNow < v * 0.3) { armed = false; low = y; hist = []; return clamp(v / (fast * 2), 0.5, 1); } // an ordinary strike plays near full; only a gentle tap is softer
        return 0;
      },
    };
  }
  /** Piano keys over the lower part of the screen: two octaves from C4, white keys then black ones (on top). */
  function pianoKeys(w, h, octaves = 2) {
    const whites = 7 * octaves, kw = Math.min(110, (w * 0.92) / whites), x0 = (w - kw * whites) / 2, kh = Math.min(320, h * 0.34), y = h - kh - 70;
    const out = [], names = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], semis = [0, 2, 4, 5, 7, 9, 11];
    for (let i = 0; i < whites; i++) {
      const o = Math.floor(i / 7), k = i % 7;
      out.push({ note: 60 + o * 12 + semis[k], name: `${names[k]}${4 + o}`, x: x0 + i * kw, y, w: kw, h: kh, black: false });
    }
    for (let i = 0; i < whites; i++) {
      const o = Math.floor(i / 7), k = i % 7;
      if (k === 2 || k === 6) continue;
      out.push({ note: 60 + o * 12 + semis[k] + 1, name: `${names[k]}#${4 + o}`, x: x0 + (i + 1) * kw - kw * 0.3, y, w: kw * 0.6, h: kh * 0.6, black: true });
    }
    return out;
  }
  /** The key a point is over, black keys first (they sit on top). */
  const pianoKeyAt = (keys, x, y) => keys.filter((k) => k.black).find((k) => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h)
    ?? keys.find((k) => !k.black && x >= k.x && x <= k.x + k.w && y >= k.y - k.h * 0.6 && y <= k.y + k.h) ?? null;
  /** The drum kit's pads on a screen of w×h. */
  function drumPads(w, h) {
    const r = Math.min(w, h) * 0.11;
    return [
      { id: 'hihat', label: 'Hi-hat', cx: w * 0.2, cy: h * 0.42, r },
      { id: 'snare', label: 'Snare', cx: w * 0.38, cy: h * 0.62, r: r * 1.1 },
      { id: 'tom', label: 'Tom', cx: w * 0.62, cy: h * 0.62, r: r * 1.1 },
      { id: 'crash', label: 'Crash', cx: w * 0.8, cy: h * 0.42, r },
      { id: 'kick', label: 'Kick', cx: w * 0.5, cy: h * 0.86, r: r * 1.2 },
    ];
  }
  const padAt = (pads, x, y) => pads.find((p) => Math.hypot(x - p.cx, y - p.cy) <= p.r * 1.15) ?? null;

  // ---------------------------------------------------------------- drawing: erasing, filling, physics
  /** Whether a shape's line passes within r px of (x, y). */
  function nearShape(s, x, y, r) {
    if (s.solid) return Math.hypot(x - s.at[0], y - s.at[1]) <= s.size * 0.6 + r;
    const pts = s.pts ?? [];
    if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]) <= r;
    for (let i = 1; i < pts.length; i++) if (segDist([x, y], pts[i - 1], pts[i]) <= r) return true;
    return closed(s) && pts.length > 2 && segDist([x, y], pts[pts.length - 1], pts[0]) <= r;
  }
  /** Inside a closed outline (even–odd rule). */
  function inside(pts, x, y) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  /** A shape that can be filled: a closed one, or a freehand loop whose ends nearly meet. */
  const fillable = (s) => !s.solid && s.type !== 'text' && (s.pts?.length ?? 0) > 2 && (closed(s) || dist(s.pts[0], s.pts[s.pts.length - 1]) < Math.max(30, pathLen(s.pts) * 0.2));
  /** One step of falling solids: gravity, the floor and walls, bouncing, and resting on each other (as balls).
   *  bodies: [{ at:[x,y], size, v:[vx,vy], held? }] changed in place. */
  function physicsStep(bodies, dt, { w, h, g = 2200, bounce = 0.35, floor = 40 } = {}) {
    const s = Math.min(0.05, dt / 1000);
    for (const b of bodies) {
      if (b.held) continue;
      b.v ??= [0, 0];
      b.v[1] += g * s;
      b.at = [b.at[0] + b.v[0] * s, b.at[1] + b.v[1] * s];
      const r = b.size * 0.5, bottom = h - floor;
      if (b.at[1] + r > bottom) { b.at[1] = bottom - r; b.v[1] = Math.abs(b.v[1]) > 60 ? -b.v[1] * bounce : 0; b.v[0] *= 0.9; }
      if (b.at[0] - r < 0) { b.at[0] = r; b.v[0] = Math.abs(b.v[0]) * bounce; }
      if (b.at[0] + r > w) { b.at[0] = w - r; b.v[0] = -Math.abs(b.v[0]) * bounce; }
    }
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], b = bodies[j], dx = b.at[0] - a.at[0], dy = b.at[1] - a.at[1], d = Math.hypot(dx, dy) || 1e-3, min = (a.size + b.size) * 0.5;
      if (d >= min) continue;
      const push = (min - d) / 2, nx = dx / d, ny = dy / d;
      if (!a.held) a.at = [a.at[0] - nx * push * (b.held ? 2 : 1), a.at[1] - ny * push * (b.held ? 2 : 1)];
      if (!b.held) b.at = [b.at[0] + nx * push * (a.held ? 2 : 1), b.at[1] + ny * push * (a.held ? 2 : 1)];
      for (const [x, k] of [[a, -1], [b, 1]]) if (!x.held && x.v) { const vn = x.v[0] * nx + x.v[1] * ny; if (vn * k < 0) { x.v[0] -= vn * nx * (1 + bounce); x.v[1] -= vn * ny * (1 + bounce); } }
    }
    return bodies;
  }
  /** Where a solid let go near another lands: on top of it, centred, when it's over it and close. */
  function snapOnto(sh, others) {
    for (const o of others) {
      if (o === sh) continue;
      const dx = Math.abs(sh.at[0] - o.at[0]), gap = o.at[1] - sh.at[1], stackAt = (o.size + sh.size) * 0.45;
      if (dx < Math.max(sh.size, o.size) * 0.5 && gap > 0 && gap < stackAt * 1.6) return [o.at[0], o.at[1] - stackAt];
    }
    return null;
  }

  R.airGesture = {
    steadyPoint, aimPoint, reachBox, reachFor, toScreenBox, SMOOTHING, HOLDS, sideOf, pinchThresholds, resting, nearest, distanceHint, lightHint, nearPinch, trackpad, magnet, dwellWatch,
    PRACTICE, practiceStep, keyboardFor, resample, swipeWords, completions, fingerLetter,
    fingerPresses, strikeWatch, pianoKeys, pianoKeyAt, drumPads, padAt, nearShape, inside, fillable, physicsStep, snapOnto,
    onlookerWatch,
    presenceWatch, mainFace, faceCount, shapeOf, dialWatch, keyboard, keyAt,
    PINCH_ON, PINCH_OFF, handSize, pinchRatio, fingersUp, pose, tipPoint, palm, toScreen, oneEuro, waveWatch, swipeWatch, holdWatch,
    pathLen, bbox, simplify, corners, tidy, smooth, closed, centre, hit, transform, describe,
    SOLIDS, SOLID_NAMES, solidFor, project,
  };
})();
