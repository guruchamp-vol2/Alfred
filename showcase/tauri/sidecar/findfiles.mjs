// Finding a file by its name, from the phone ("files essay last week"): the usual folders (Desktop, Documents,
// Downloads, Pictures, Videos, Music, OneDrive) walked to a few levels, names matched against every word asked, newest
// first. Every hit passes the same read check as read_file, so nothing secret or system is ever offered.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BLOCK, checkRead } from './safety.mjs';

/** "essay last week" → { words: ['essay'], since: ms or null }. */
export function parseQuery(q, now = Date.now()) {
  let t = ` ${String(q ?? '').toLowerCase()} `, since = null;
  const when = [[/\b(today)\b/, 1], [/\b(yesterday)\b/, 2], [/\b(this|last|past) week\b/, 8], [/\b(this|last|past) month\b/, 32], [/\b(this|last|past) year\b/, 366]];
  for (const [re, days] of when) if (re.test(t)) { since = now - days * 864e5; t = t.replace(re, ' '); }
  const STOP = new Set(['my', 'the', 'a', 'an', 'from', 'file', 'files', 'find', 'called', 'named', 'of', 'for', 'about', 'with', 'in', 'on', 'me', 'that', 'doc', 'document']);
  const words = t.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w));
  return { words, since };
}
/** How well a file name matches: every word must be in it; whole words and the name's start count more. */
export function score(name, words) {
  const n = name.toLowerCase();
  let s = 0;
  for (const w of words) {
    if (!n.includes(w)) return 0;
    s += new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}\\p{N}]|$)`, 'u').test(n) ? 3 : 1;
    if (n.startsWith(w)) s += 1;
  }
  return s;
}
const SKIP = /^(node_modules|\.git|\.cache|AppData|\$Recycle\.Bin|Library|venv|\.venv|__pycache__|target|dist|build)$/i;
/** Files matching the query under roots: [{ path, name, size, mtime }], best and newest first. */
export async function findFiles(query, { roots, home, fs = fsp, now = Date.now(), depth = 5, max = 20000, limit = 10 } = {}) {
  const { words, since } = parseQuery(query, now);
  if (!words.length) return { words, hits: [] };
  const hits = [], seen = new Set();
  let looked = 0;
  async function walk(dir, d) {
    if (looked > max || d > depth) return;
    let ents;
    try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (++looked > max) return;
      if (e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.test(e.name)) await walk(p, d + 1); continue; }
      if (!e.isFile()) continue;
      const sc = score(e.name, words);
      if (!sc || seen.has(p.toLowerCase())) continue;
      if (checkRead(p, home).level === BLOCK) continue;
      let st;
      try { st = await fs.stat(p); } catch { continue; }
      if (since && st.mtimeMs < since) continue;
      seen.add(p.toLowerCase());
      hits.push({ path: p, name: e.name, size: st.size, mtime: st.mtimeMs, score: sc });
    }
  }
  for (const r of roots) await walk(r, 0);
  hits.sort((a, b) => b.score - a.score || b.mtime - a.mtime);
  return { words, hits: hits.slice(0, limit) };
}
const kb = (n) => (n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** Hits as a numbered list for the phone. */
export function hitsText(hits, home, fmt = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })) {
  return hits.map((h, i) => `${i + 1}. ${h.name} · ${kb(h.size)} · ${fmt(h.mtime)}\n   ${path.dirname(h.path).replace(home, '~')}`).join('\n');
}
