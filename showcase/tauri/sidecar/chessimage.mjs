// The chess board as a picture (PNG), for the phone: the text board is hard to read in a chat app.
// No dependencies: the pieces are shapes drawn with a little smoothing and an outline, the coordinates a tiny pixel
// font, and the PNG is written with Node's zlib. Tested in test/chess.test.mjs.
import zlib from 'node:zlib';

const SQ = 56, MARGIN = 20, SIZE = SQ * 8 + MARGIN * 2;
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const COLORS = {
  frame: rgb('#2a1d10'), light: rgb('#e3cfa3'), dark: rgb('#a57a4a'), lastLight: rgb('#ecd77a'), lastDark: rgb('#c4a240'),
  check: rgb('#d9483b'), label: rgb('#e9dcc0'),
  white: { fill: rgb('#fbf6ea'), line: rgb('#24180c') }, black: { fill: rgb('#2b241d'), line: rgb('#0b0907') },
};

// ---------------------------------------------------------------- the pieces, as shapes on a unit square (y down)
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const ellipse = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const rect = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
// Points in order; even-odd rule.
const poly = (pts) => (x, y) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const trap = (y0, l0, r0, y1, l1, r1) => poly([[l0, y0], [r0, y0], [r1, y1], [l1, y1]]);
// A thick line from a to b (for the bishop's cut).
const bar = (ax, ay, bx, by, w) => (x, y) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= (w / 2) ** 2;
};
const BASE = [rect(0.22, 0.8, 0.78, 0.89), trap(0.71, 0.3, 0.7, 0.8, 0.25, 0.75)];
const SHAPES = {
  P: { add: [...BASE, circle(0.5, 0.33, 0.125), trap(0.43, 0.42, 0.58, 0.74, 0.33, 0.67), rect(0.37, 0.44, 0.63, 0.5)] },
  R: { add: [...BASE, rect(0.33, 0.34, 0.67, 0.74), rect(0.27, 0.18, 0.73, 0.36), rect(0.3, 0.64, 0.7, 0.7)], cut: [rect(0.38, 0.17, 0.45, 0.26), rect(0.55, 0.17, 0.62, 0.26)] },
  N: { add: [...BASE, poly([[0.3, 0.8], [0.37, 0.57], [0.23, 0.53], [0.19, 0.45], [0.33, 0.31], [0.43, 0.14], [0.5, 0.25], [0.64, 0.29], [0.75, 0.46], [0.73, 0.8]])], cut: [circle(0.41, 0.33, 0.028)] },
  B: { add: [...BASE, ellipse(0.5, 0.45, 0.17, 0.22), circle(0.5, 0.18, 0.055), rect(0.36, 0.63, 0.64, 0.7), trap(0.62, 0.42, 0.58, 0.72, 0.36, 0.64)], cut: [bar(0.45, 0.35, 0.58, 0.47, 0.035)] },
  Q: { add: [...BASE, poly([[0.22, 0.22], [0.35, 0.42], [0.36, 0.18], [0.5, 0.4], [0.64, 0.18], [0.65, 0.42], [0.78, 0.22], [0.7, 0.64], [0.3, 0.64]]),
    circle(0.22, 0.2, 0.05), circle(0.36, 0.16, 0.05), circle(0.5, 0.14, 0.05), circle(0.64, 0.16, 0.05), circle(0.78, 0.2, 0.05), rect(0.3, 0.62, 0.7, 0.72)] },
  K: { add: [...BASE, rect(0.465, 0.07, 0.535, 0.29), rect(0.4, 0.12, 0.6, 0.18), ellipse(0.5, 0.47, 0.22, 0.19), rect(0.3, 0.6, 0.7, 0.72), trap(0.47, 0.28, 0.72, 0.66, 0.3, 0.7)] },
};
const insideOf = (s) => (x, y) => s.add.some((f) => f(x, y)) && !(s.cut ?? []).some((f) => f(x, y));

// One piece's coverage (0 to 1 per pixel, smoothed with 4 by 4 samples) and its outline around it.
const tiles = new Map();
function tile(kind) {
  if (tiles.has(kind)) return tiles.get(kind);
  const inside = insideOf(SHAPES[kind]), N = 4, fill = new Float32Array(SQ * SQ);
  for (let py = 0; py < SQ; py++) {
    for (let px = 0; px < SQ; px++) {
      let n = 0;
      for (let sy = 0; sy < N; sy++) for (let sx = 0; sx < N; sx++) if (inside((px + (sx + 0.5) / N) / SQ, (py + (sy + 0.5) / N) / SQ)) n++;
      fill[py * SQ + px] = n / (N * N);
    }
  }
  // The outline: the fill grown by about 2 pixels.
  const line = new Float32Array(SQ * SQ), R = 2;
  for (let py = 0; py < SQ; py++) {
    for (let px = 0; px < SQ; px++) {
      let m = 0;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= SQ || y >= SQ || dx * dx + dy * dy > R * R + 1) continue;
        m = Math.max(m, fill[y * SQ + x]);
      }
      line[py * SQ + px] = m;
    }
  }
  const t = { fill, line };
  tiles.set(kind, t);
  return t;
}

// ---------------------------------------------------------------- a 5 by 7 pixel font for the coordinates
const FONT = {
  a: ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####'], b: ['#....', '#....', '####.', '#...#', '#...#', '#...#', '####.'],
  c: ['.....', '.....', '.###.', '#....', '#....', '#...#', '.###.'], d: ['....#', '....#', '.####', '#...#', '#...#', '#...#', '.####'],
  e: ['.....', '.....', '.###.', '#...#', '#####', '#....', '.###.'], f: ['..##.', '.#..#', '.#...', '###..', '.#...', '.#...', '.#...'],
  g: ['.....', '.####', '#...#', '#...#', '.####', '....#', '.###.'], h: ['#....', '#....', '#.##.', '##..#', '#...#', '#...#', '#...#'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'], 2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'], 4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'], 6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'], 8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
};

// ---------------------------------------------------------------- the PNG
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** RGB pixels (w × h × 3) → a PNG file. */
export function encodePng(w, h, px) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * The board as a PNG. view: chess.mjs's chessView (board, you, last, check); the board is turned for Black.
 * Returns a Buffer.
 */
export function boardPng(view) {
  const px = Buffer.alloc(SIZE * SIZE * 3);
  const put = (x, y, c, a = 1) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || a <= 0) return;
    const i = (y * SIZE + x) * 3;
    for (let k = 0; k < 3; k++) px[i + k] = Math.round(px[i + k] * (1 - a) + c[k] * a);
  };
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) put(x, y, COLORS.frame);
  const flip = view.you === 'b', files = 'abcdefgh', last = new Set(view.last ?? []);
  for (let k = 0; k < 64; k++) {
    const row = Math.floor(k / 8), col = k % 8, r = flip ? 7 - row : row, f = flip ? 7 - col : col;
    const sq = files[f] + (8 - r), dark = (r + f) % 2 === 1, x0 = MARGIN + col * SQ, y0 = MARGIN + row * SQ;
    const base = last.has(sq) ? (dark ? COLORS.lastDark : COLORS.lastLight) : dark ? COLORS.dark : COLORS.light;
    for (let y = 0; y < SQ; y++) for (let x = 0; x < SQ; x++) {
      let c = base;
      if (view.check === sq) { const d = Math.hypot(x - SQ / 2, y - SQ / 2) / (SQ / 2); if (d < 1) c = COLORS.check.map((v, i) => Math.round(v * (1 - d * 0.6) + base[i] * d * 0.6)); }
      put(x0 + x, y0 + y, c);
    }
    const p = view.board[r * 8 + f];
    if (!p) continue;
    const t = tile(p.toUpperCase()), ink = p === p.toUpperCase() ? COLORS.white : COLORS.black;
    for (let y = 0; y < SQ; y++) for (let x = 0; x < SQ; x++) {
      const i = y * SQ + x;
      put(x0 + x, y0 + y, ink.line, t.line[i]);
      put(x0 + x, y0 + y, ink.fill, t.fill[i]);
    }
  }
  // The coordinates, in the frame: files under the board, ranks down its left side.
  const text = (ch, x0, y0) => (FONT[ch] ?? []).forEach((row, y) => [...row].forEach((c, x) => c === '#' && put(x0 + x, y0 + y, COLORS.label)));
  for (let i = 0; i < 8; i++) {
    text(flip ? files[7 - i] : files[i], MARGIN + i * SQ + SQ / 2 - 2, SIZE - MARGIN + 6);
    text(String(flip ? i + 1 : 8 - i), 7, MARGIN + i * SQ + SQ / 2 - 3);
  }
  return encodePng(SIZE, SIZE, px);
}
export const BOARD_PX = SIZE;
