// The QR encoder (showcase/jarvis/qr.js), checked by reading its codes back the way a scanner does: the format bits
// (with their error check), unmasking, the zigzag, the blocks (each block's Reed-Solomon remainder must match), and
// the byte-mode text. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const sandbox = { window: {}, TextEncoder, Math, Array };
vm.runInNewContext(fs.readFileSync(new URL('../../../jarvis/qr.js', import.meta.url), 'utf8'), sandbox);
const qr = sandbox.window.Jarvis.qr;

// ---- an independent reader
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const raw = (v) => { let n = (16 * v + 128) * v + 64; if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; } return n; };
const gmul = (a, b) => { let p = 0; while (b) { if (b & 1) p ^= a; a <<= 1; if (a & 0x100) a ^= 0x11d; b >>= 1; } return p; };
function rsRemainder(data, degree) {
  // The generator (x - α^0)(x - α^1)…(x - α^(degree-1)), highest power first, then long division.
  let g = [1];
  for (let i = 0, a = 1; i < degree; i++, a = gmul(a, 2)) { const ng = new Array(g.length + 1).fill(0); g.forEach((c, j) => { ng[j] ^= c; ng[j + 1] ^= gmul(c, a); }); g = ng; }
  const msg = [...data, ...new Array(degree).fill(0)];
  for (let i = 0; i < data.length; i++) { const c = msg[i]; if (c) g.forEach((gc, j) => { msg[i + j] ^= gmul(gc, c); }); }
  return msg.slice(data.length);
}
function read(code) {
  const { size: n, dark, fixed } = code;
  const at = (x, y) => (dark[y][x] ? 1 : 0);
  // Format bits, top-left copy.
  let b = 0;
  const pos = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  pos.forEach(([x, y], i) => { b |= at(x, y) << i; });
  b ^= 0x5412;
  const d = b >>> 10;
  let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
  assert.equal(b & 0x3ff, r & 0x3ff, 'the format bits check out');
  const level = d >>> 3, mask = d & 7;
  assert.equal(level, 0, 'level M');
  const M = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0][mask];
  const bits = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
      if (!fixed[y][x]) bits.push(at(x, y) ^ (M(x, y) ? 1 : 0));
    }
  }
  const v = (n - 17) / 4, total = Math.floor(raw(v) / 8), cw = [];
  for (let i = 0; i < total; i++) cw.push(bits.slice(i * 8, i * 8 + 8).reduce((a, c) => (a << 1) | c, 0));
  // De-interleave: short blocks first, each data then error correction.
  const nb = BLOCKS[v], ecc = ECC[v], short = nb - (total % nb), shortLen = Math.floor(total / nb);
  const blocks = Array.from({ length: nb }, (_, i) => ({ data: [], ecc: [], len: shortLen - ecc + (i < short ? 0 : 1) }));
  let k = 0;
  for (let i = 0; i < shortLen - ecc + 1; i++) for (let j = 0; j < nb; j++) if (i < blocks[j].len) blocks[j].data.push(cw[k++]);
  for (let i = 0; i < ecc; i++) for (let j = 0; j < nb; j++) blocks[j].ecc.push(cw[k++]);
  for (const bl of blocks) assert.deepEqual(rsRemainder(bl.data, ecc), bl.ecc, 'each block\'s error correction matches its data');
  const data = blocks.flatMap((bl) => bl.data), dbits = data.flatMap((x) => Array.from({ length: 8 }, (_, i) => (x >>> (7 - i)) & 1));
  const num = (from, len) => dbits.slice(from, from + len).reduce((a, c) => (a << 1) | c, 0);
  assert.equal(num(0, 4), 0b0100, 'byte mode');
  const cl = v < 10 ? 8 : 16, len = num(4, cl);
  return new TextDecoder().decode(Uint8Array.from({ length: len }, (_, i) => num(4 + cl + i * 8, 8)));
}

// ---- read back what it writes, small to large, plain and not
for (const text of ['hi', 'https://github.com/guruchamp-vol2/Jarvis-V2', 'Café ☕ – ünïcödé', 'x'.repeat(100), `https://example.com/${'a'.repeat(180)}`]) {
  const code = qr(text);
  assert.equal(code.size, code.version * 4 + 17);
  assert.equal(read(code), text, `reads back: ${text.slice(0, 30)}`);
  // The three finders: a dark 7×7 ring around a dark 3×3 middle, in the corners.
  for (const [cx, cy] of [[3, 3], [code.size - 4, 3], [3, code.size - 4]]) {
    assert.equal(code.dark[cy][cx], true); assert.equal(code.dark[cy - 2][cx], false); assert.equal(code.dark[cy - 3][cx], true);
  }
}
assert.equal(qr('hi').version, 1);
assert.ok(qr('x'.repeat(100)).version >= 5);
assert.throws(() => qr('x'.repeat(300)), /too long/);
console.log('qr tests: passed');
