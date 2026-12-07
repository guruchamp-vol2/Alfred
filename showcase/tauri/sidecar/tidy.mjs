// Tidying a folder (Downloads by default): loose files go into folders by kind (Pictures, Documents, Videos, ...).
// Nothing is deleted or overwritten: a name that's taken becomes "name (2).ext". Every move is written to a log file
// in the folder ("Alfred tidy log.json"), so undo puts each one back. Only files at the top of the folder move;
// folders, files still downloading, files changed in the last few minutes and Alfred's own inbox stay put.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SAFE, checkWrite } from './safety.mjs';

export const KINDS = {
  Pictures: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp', 'svg', 'tif', 'tiff', 'ico', 'avif', 'raw'],
  Documents: ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'xls', 'xlsx', 'ods', 'csv', 'numbers', 'ppt', 'pptx', 'odp', 'key', 'epub'],
  Videos: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'wmv', 'm4v', 'flv'],
  Music: ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'aiff'],
  Archives: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso'],
  Installers: ['exe', 'msi', 'msix', 'appx', 'dmg', 'pkg', 'deb', 'rpm', 'appimage'],
  Code: ['js', 'mjs', 'ts', 'py', 'json', 'html', 'css', 'java', 'c', 'cpp', 'cs', 'go', 'rs', 'rb', 'php', 'sh', 'ps1', 'bat', 'ipynb', 'xml', 'yaml', 'yml'],
};
export const LOG_NAME = 'Alfred tidy log.json';
const PARTIAL = /\.(crdownload|part|partial|download|tmp|opdownload)$/i;
const KEEP = new Set([LOG_NAME.toLowerCase(), 'desktop.ini', '.ds_store', 'thumbs.db']);
export const RECENT_MS = 5 * 60_000;

export const kindOf = (name) => {
  const ext = path.extname(name).slice(1).toLowerCase();
  return Object.keys(KINDS).find((k) => KINDS[k].includes(ext)) ?? 'Other';
};

/** The moves for a folder: [{ from, to, kind }] (to: a free name in the kind's folder). */
export async function planTidy(dir, { fs = fsp, now = Date.now() } = {}) {
  const ents = await fs.readdir(dir, { withFileTypes: true });
  const taken = new Map(); // folder → names already used by this plan
  const moves = [];
  for (const e of ents) {
    if (!e.isFile() || PARTIAL.test(e.name) || KEEP.has(e.name.toLowerCase()) || e.name.startsWith('.')) continue;
    const from = path.join(dir, e.name);
    const st = await fs.stat(from).catch(() => null);
    if (!st || now - st.mtimeMs < RECENT_MS) continue; // still being written, or just arrived
    const kind = kindOf(e.name);
    const folder = path.join(dir, kind);
    if (!taken.has(folder)) taken.set(folder, new Set((await fs.readdir(folder).catch(() => [])).map((n) => n.toLowerCase())));
    const used = taken.get(folder);
    const ext = path.extname(e.name), stem = e.name.slice(0, e.name.length - ext.length);
    let name = e.name;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    used.add(name.toLowerCase());
    moves.push({ from, to: path.join(folder, name), kind });
  }
  return moves;
}

/** Counts by kind, for the yes/no question: "12 files: 5 Pictures, 4 Documents, 3 Other". */
export function planText(moves) {
  if (!moves.length) return 'Nothing to tidy.';
  const by = {};
  for (const m of moves) by[m.kind] = (by[m.kind] ?? 0) + 1;
  return `${moves.length} file${moves.length === 1 ? '' : 's'}: ${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} to ${k}`).join(', ')}`;
}

/** Does the moves (each through the write check; never over a file), then logs them for undo. → { moved, skipped } */
export async function applyTidy(dir, moves, { home, readOnly = [], fs = fsp, now = Date.now() } = {}) {
  const done = [], skipped = [];
  for (const m of moves) {
    const v = checkWrite(m.to, home, { exists: false, readOnly });
    if (v.level !== SAFE) { skipped.push(`${path.basename(m.from)} (${v.reason})`); continue; }
    if (await fs.stat(m.to).then(() => true, () => false)) { skipped.push(`${path.basename(m.from)} (name taken)`); continue; }
    try {
      await fs.mkdir(path.dirname(m.to), { recursive: true });
      await fs.rename(m.from, m.to);
      done.push({ from: m.from, to: m.to });
    } catch (e) { skipped.push(`${path.basename(m.from)} (${e.code ?? e.message})`); }
  }
  if (done.length) {
    const logPath = path.join(dir, LOG_NAME);
    const old = await fs.readFile(logPath, 'utf8').then(JSON.parse, () => ({ runs: [] }));
    old.runs = [...(old.runs ?? []), { at: new Date(now).toISOString(), moves: done }].slice(-10);
    await fs.writeFile(logPath, JSON.stringify(old, null, 2));
  }
  return { moved: done.length, skipped };
}

/** Puts the last tidy back (only files still where it put them, and only where nothing else took the old name). */
export async function undoTidy(dir, { fs = fsp } = {}) {
  const logPath = path.join(dir, LOG_NAME);
  const log = await fs.readFile(logPath, 'utf8').then(JSON.parse, () => null);
  const run = log?.runs?.pop();
  if (!run) return { back: 0, skipped: [], none: true };
  let back = 0;
  const skipped = [];
  for (const m of [...run.moves].reverse()) {
    const there = await fs.stat(m.to).then(() => true, () => false), taken = await fs.stat(m.from).then(() => true, () => false);
    if (!there || taken) { skipped.push(path.basename(m.to)); continue; }
    try { await fs.rename(m.to, m.from); back++; } catch { skipped.push(path.basename(m.to)); }
  }
  await fs.writeFile(logPath, JSON.stringify(log, null, 2));
  return { back, skipped };
}
