// 3D shapes built in the air, saved as a 3D model file (Wavefront .obj, which Blender, Paint 3D, 3D Viewer and every
// slicer open): each solid as a real mesh (faces, not the wireframe drawn on screen), placed and turned as it was on
// screen. Screen y points down and 3D y up, so it's flipped; 100 screen points are one unit.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { SAFE, checkWrite } from './safety.mjs';

export const SOLID_KINDS = ['cube', 'pyramid', 'sphere', 'cylinder', 'cone', 'torus'];
const ring = (n, f) => Array.from({ length: n }, (_, k) => f((k / n) * 2 * Math.PI));

/** A solid's mesh in unit space (about -0.5..0.5, y up): { v: [[x,y,z]], f: [[i,j,k,…]] } (faces counter-clockwise). */
export function meshOf(kind) {
  if (kind === 'cube') {
    const v = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((p) => p.map((c) => c * 0.5));
    return { v, f: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]] };
  }
  if (kind === 'pyramid') {
    const v = [[-0.5, -0.45, -0.5], [0.5, -0.45, -0.5], [0.5, -0.45, 0.5], [-0.5, -0.45, 0.5], [0, 0.55, 0]];
    return { v, f: [[0, 1, 2, 3], [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0]] };
  }
  if (kind === 'sphere') {
    const rows = 12, cols = 24, v = [], f = [];
    for (let r = 0; r <= rows; r++) { const a = (r / rows) * Math.PI; for (let c = 0; c < cols; c++) { const b = (c / cols) * 2 * Math.PI; v.push([Math.sin(a) * Math.cos(b) * 0.5, Math.cos(a) * 0.5, Math.sin(a) * Math.sin(b) * 0.5]); } }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const i = r * cols + c, j = r * cols + ((c + 1) % cols); f.push([i, j, j + cols, i + cols]); }
    return { v, f };
  }
  if (kind === 'cylinder' || kind === 'cone') {
    const n = 32, rTop = kind === 'cone' ? 0 : 0.4, rBot = kind === 'cone' ? 0.45 : 0.4;
    const bot = ring(n, (a) => [Math.cos(a) * rBot, -0.5, Math.sin(a) * rBot]);
    if (kind === 'cone') {
      const v = [...bot, [0, 0.5, 0], [0, -0.5, 0]], tip = n, mid = n + 1;
      return { v, f: [...Array.from({ length: n }, (_, k) => [k, tip, (k + 1) % n]), ...Array.from({ length: n }, (_, k) => [k, (k + 1) % n, mid])] };
    }
    const top = ring(n, (a) => [Math.cos(a) * rTop, 0.5, Math.sin(a) * rTop]);
    const v = [...bot, ...top];
    return { v, f: [...Array.from({ length: n }, (_, k) => [k, n + k, n + ((k + 1) % n), (k + 1) % n]), Array.from({ length: n }, (_, k) => n + n - 1 - k), Array.from({ length: n }, (_, k) => k)] };
  }
  if (kind === 'torus') {
    const R = 0.35, r = 0.1, nu = 32, nv = 16, v = [], f = [];
    for (let i = 0; i < nu; i++) { const u = (i / nu) * 2 * Math.PI; for (let j = 0; j < nv; j++) { const w = (j / nv) * 2 * Math.PI; v.push([(R + r * Math.cos(w)) * Math.cos(u), r * Math.sin(w), (R + r * Math.cos(w)) * Math.sin(u)]); } }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * nv + j, b = ((i + 1) % nu) * nv + j, c = ((i + 1) % nu) * nv + ((j + 1) % nv), d = i * nv + ((j + 1) % nv); f.push([a, d, c, b]); }
    return { v, f };
  }
  throw new Error(`No solid called ${kind}.`);
}
/** Turned like on screen (yaw about y, pitch about x, roll about z: airgesture.js project). */
function turn([x, y, z], { yaw = 0, pitch = 0, roll = 0 } = {}) {
  [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)];
  [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)];
  [x, y] = [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)];
  return [x, y, z];
}
/** The solids (from the page: kind, at [x,y] px, size px, rot) as one .obj file's text, one object each. */
export function solidsToObj(solids) {
  const list = (solids ?? []).filter((s) => SOLID_KINDS.includes(s?.kind) && Array.isArray(s.at) && s.size > 0);
  if (!list.length) throw new Error('There are no 3D shapes to save. Build some in 3D mode first.');
  const cx = list.reduce((a, s) => a + s.at[0], 0) / list.length, cy = list.reduce((a, s) => a + s.at[1], 0) / list.length;
  const out = ['# 3D shapes made with Alfred hand tracking', 'o AlfredAir'];
  let base = 1;
  list.forEach((s, i) => {
    const m = meshOf(s.kind), k = s.size / 100;
    out.push(`g ${s.kind}_${i + 1}`);
    for (const p of m.v) { const [x, y, z] = turn(p, s.rot); out.push(`v ${(x * k + (s.at[0] - cx) / 100).toFixed(4)} ${(y * k - (s.at[1] - cy) / 100).toFixed(4)} ${(z * k).toFixed(4)}`); }
    for (const f of m.f) out.push(`f ${f.map((j) => j + base).join(' ')}`);
    base += m.v.length;
  });
  return `${out.join('\n')}\n`;
}
/** Saves the solids as "Model <date> <time>.obj" in dir (" (2)" and on when taken), where write_file could write. */
export async function saveModel(solids, { dir, home, now = new Date(), fs = fsp, readOnly = [] } = {}) {
  const text = solidsToObj(solids);
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
  for (let i = 1; i <= 50; i++) {
    const f = path.join(dir, `Model ${stamp}${i > 1 ? ` (${i})` : ''}.obj`);
    const v = checkWrite(f, home, { exists: false, readOnly });
    if (v.level !== SAFE) throw new Error(v.reason);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(f, text, { flag: 'wx' }); return f; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  throw new Error('There are too many models with that name already.');
}
