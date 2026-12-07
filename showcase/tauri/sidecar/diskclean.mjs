// Disk cleanup: the biggest files in their folders, copies of the same file, and old leftovers in the temp folder,
// found here; anything removed goes to the Recycle Bin (so it can be brought back) after a yes, and only where
// write_file could write (safety.mjs checkWrite). Nothing is ever deleted outright; temp files are left to Windows' own cleanup.
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BLOCK, checkWrite } from './safety.mjs';

const SKIP = /^(AppData|node_modules|\.git|\$Recycle\.Bin|Windows|Program Files.*|ProgramData|Library|\.cache|\.npm|\.cargo|\.rustup|target)$/i;
/** Walks the folders: every file of at least minSize, with its size and age. */
export async function bigFiles(roots, { fs = fsp, minSize = 1 << 20, depth = 8, max = 150_000 } = {}) {
  const out = [];
  let seen = 0;
  async function walk(dir, d) {
    if (d > depth || seen > max) return;
    let ents;
    try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (++seen > max) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.test(e.name) && !e.name.startsWith('.')) await walk(p, d + 1); continue; }
      if (!e.isFile()) continue;
      try { const st = await fs.stat(p); if (st.size >= minSize) out.push({ path: p, size: st.size, mtime: st.mtimeMs }); } catch { /* gone */ }
    }
  }
  for (const r of roots) await walk(r, 0);
  return out;
}
/** Groups of identical files (same size, then the same contents), biggest waste first. */
export async function duplicates(files, { fs = fsp, hashLimit = 400 } = {}) {
  const bySize = new Map();
  for (const f of files) { if (!bySize.has(f.size)) bySize.set(f.size, []); bySize.get(f.size).push(f); }
  const groups = [];
  let hashed = 0;
  for (const same of bySize.values()) {
    if (same.length < 2 || hashed > hashLimit) continue;
    const byHash = new Map();
    for (const f of same) {
      if (++hashed > hashLimit) break;
      try { const h = createHash('sha1').update(await fs.readFile(f.path)).digest('hex'); if (!byHash.has(h)) byHash.set(h, []); byHash.get(h).push(f); } catch { /* unreadable */ }
    }
    for (const g of byHash.values()) if (g.length > 1) groups.push(g.sort((a, b) => a.mtime - b.mtime));
  }
  return groups.sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1));
}
const size = (n) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${Math.round(n / (1 << 20))} MB`);
/** The scan as lines for the model, with numbers to pick from (biggest files, then the extra copies). */
export function cleanupText({ big, dups, temp }, home) {
  const short = (p) => p.replace(home, '~');
  const top = big.slice(0, 12), lines = [];
  lines.push(`Biggest files:\n${top.map((f, i) => `${i + 1}. ${short(f.path)} · ${size(f.size)} · last changed ${new Date(f.mtime).toLocaleDateString()}`).join('\n') || '(none over 100 MB)'}`);
  if (dups.length) lines.push(`Copies of the same file (the oldest is kept; the others could go):\n${dups.slice(0, 8).map((g) => `- ${size(g[0].size * (g.length - 1))} wasted: ${g.map((f) => short(f.path)).join(' = ')}`).join('\n')}`);
  if (temp) lines.push(`Temp folder: ${size(temp.size)} in ${temp.count} old files (safe to clear).`);
  return lines.join('\n\n');
}
/** Paths that may be put in the Recycle Bin: their own files, nothing blocked. */
export function deletable(paths, home, readOnly = []) {
  return paths.filter((p) => checkWrite(p, home, { exists: true, readOnly }).level !== BLOCK);
}
/** The PowerShell that sends files to the Recycle Bin (each path passed as an argument, never in the script). */
export const RECYCLE_PS = 'Add-Type -AssemblyName Microsoft.VisualBasic; foreach ($p in $args) { try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, "OnlyErrorDialogs", "SendToRecycleBin"); "ok $p" } catch { "fail $p" } }';
