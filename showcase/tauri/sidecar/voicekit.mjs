// Voice extras: words the speech model keeps getting wrong (fixed before Alfred reads what was said), whisper mode
// (quieter, shorter replies, always or at night), a translation mode, and meeting notes (the overlay records the mic
// in 30-second pieces, the voice helper writes each one out on this computer, and the words go into a markdown file).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SAFE, checkWrite } from './safety.mjs';

// ---------------------------------------------------------------- words it mishears
export const MAX_FIXES = 100;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (s, n = 60) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** "Alfred keeps hearing Travis when I say Alfred": heard → meant, whole words, any case. Kept in Data/wordfixes.json. */
export function createWordFixes({ file, fs = fsp }) {
  let list = null;
  const load = async () => { if (!list) list = await fs.readFile(file, 'utf8').then(JSON.parse, () => []); if (!Array.isArray(list)) list = []; return list; };
  const save = () => fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, JSON.stringify(list, null, 1))).catch(() => {});
  return {
    async list() { return [...(await load())]; },
    async add(heard, meant) {
      await load();
      const h = clean(heard), m = clean(meant);
      if (!h || !m) throw new Error('Say what it hears and what you meant.');
      if (h.toLowerCase() === m.toLowerCase()) throw new Error('Those are the same.');
      list = list.filter((x) => x.heard.toLowerCase() !== h.toLowerCase());
      if (list.length >= MAX_FIXES) throw new Error(`There are already ${MAX_FIXES}. Remove some first.`);
      list.push({ heard: h, meant: m });
      await save();
      return `From now on, "${h}" becomes "${m}" when you talk to me.`;
    },
    async remove(heard) {
      await load();
      const n = list.length;
      list = list.filter((x) => x.heard.toLowerCase() !== clean(heard).toLowerCase());
      if (list.length !== n) await save();
      return list.length !== n;
    },
    async clear() { list = []; await save(); },
    /** The words fixed. Sync once loaded (the voice path can't wait): call ready() at start. */
    apply(text) { return applyFixes(text, list ?? []); },
    ready: load,
    size: () => list?.length ?? 0,
  };
}
/** Replaces each heard phrase (whole words, any case) with what was meant, longest first. */
export function applyFixes(text, fixes) {
  let out = String(text ?? '');
  for (const f of [...fixes].sort((a, b) => b.heard.length - a.heard.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(f.heard)}(?![\\p{L}\\p{N}])`, 'giu'), f.meant);
  }
  return out;
}

// ---------------------------------------------------------------- whisper mode
export const WHISPER_MODES = ['off', 'on', 'night'];
export const NIGHT = [22, 7]; // 10 pm to 7 am
export const WHISPER_LEVEL = 0.35;
/** Whether replies are whispered right now: always (on), or at night (night). */
export function whisperNow(mode, now = new Date()) {
  if (mode === 'on') return true;
  if (mode !== 'night') return false;
  const h = now.getHours();
  return h >= NIGHT[0] || h < NIGHT[1];
}
/** The volume (0–100) speech plays at: a third of it while whispering. */
export const speakVolume = (vol, whisper) => Math.round(whisper ? vol * WHISPER_LEVEL : vol);
export const whisperLine = (userName) => `- Whisper mode is on (quiet: someone may be asleep nearby): keep spoken replies to one or two calm sentences, no exclamations or jokes, and show longer answers as text instead of reading them out.`;

// ---------------------------------------------------------------- translation
/** A language name to keep: letters, spaces and dashes, 30 at most. '' for none. */
export function cleanLanguage(raw) {
  const t = String(raw ?? '').trim();
  if (!t || /^(off|none|stop|no)$/i.test(t)) return '';
  const w = t.replace(/[^\p{L} -]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);
  return w ? w[0].toUpperCase() + w.slice(1) : '';
}
export const translateLine = (to, userName) => `- Translation mode is on (${to}): when ${userName} says something, reply with only its translation into ${to}, spoken naturally, with no comments. If they speak ${to}, translate it into their own language instead. Keep doing this until they say "stop translating" (then call translate_mode with to "off"). Names, numbers and brand names stay as they are.`;

// ---------------------------------------------------------------- meeting notes
export const CHUNK_SECONDS = 30;
export const MEETING_MAX_MS = 3 * 3600_000;
const two = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; };

/**
 * ui(msg): to the overlay. transcribe(wavBuffer) → text (the voice helper). dir: where the notes go. One meeting at a
 * time. The page sends {type:'meeting_chunk', id, n, wav, last?, silent?}; chunk(m) takes each one.
 */
export function createMeeting({ ui, transcribe, dir, home, readOnly = () => [], fs = fsp, now = () => Date.now(), maxMs = MEETING_MAX_MS, onAutoStop = () => {}, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout }) {
  let m = null, n = 0;
  function stamp(ms) { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`; }
  async function write() {
    const body = `# ${m.title}\n\n${new Date(m.started).toLocaleString()}${m.ended ? ` to ${new Date(m.ended).toLocaleTimeString()}` : ' (recording)'}\n\n## Transcript\n\n${m.lines.length ? m.lines.join('\n\n') : '(nothing heard yet)'}\n`;
    await fs.mkdir(path.dirname(m.file), { recursive: true });
    await fs.writeFile(m.file, body);
  }
  return {
    get on() { return !!m && !m.ended; },
    state: () => (m ? { on: !m.ended, file: m.file, started: m.started, lines: m.lines.length } : { on: false }),
    async start(title = '') {
      if (m && !m.ended) return { already: true, file: m.file };
      const t = now(), name = clean(title, 60).replace(/[\\/:*?"<>|]/g, '') || 'Meeting';
      const file = path.join(typeof dir === 'function' ? dir() : dir, `${name} ${stamp(t)}.md`);
      const v = checkWrite(file, home, { exists: false, readOnly: readOnly() });
      if (v.level !== SAFE) throw new Error(v.reason);
      m = { id: `meet${++n}`, title: `${name}, ${new Date(t).toLocaleDateString()}`, file, started: t, ended: 0, lines: [], pending: 0, done: null, timer: null };
      await write();
      m.timer = setTimeoutImpl(() => { if (m && !m.ended) this.stop().then((r) => onAutoStop(r)).catch(() => {}); }, maxMs);
      m.timer?.unref?.();
      ui({ kind: 'meeting', on: true, id: m.id, seconds: CHUNK_SECONDS });
      return { file };
    },
    /** One piece from the page. Pieces are written out in the order they were recorded. */
    async chunk(c) {
      const cur = m;
      if (!cur || c?.id !== cur.id) return false;
      const at = cur.started + (Number(c.n) || 0) * CHUNK_SECONDS * 1000;
      cur.pending++;
      try {
        if (!c.silent && typeof c.wav === 'string' && c.wav.length > 100) {
          const text = clean(await transcribe(Buffer.from(c.wav, 'base64')), 5000);
          if (text) { cur.lines.push(`**[${clock(at - cur.started)}]** ${text}`); await write(); }
        }
      } catch (e) { cur.lines.push(`**[${clock(at - cur.started)}]** (couldn't write this part out: ${String(e?.message ?? e).slice(0, 80)})`); }
      finally {
        cur.pending--;
        if (c.last) cur.gotLast = true;
        if (cur.gotLast && !cur.pending) cur.done?.();
      }
      return true;
    },
    /** Puts a summary at the top of the last meeting's notes (above the transcript), replacing an older one. */
    async summary(text) {
      if (!m) throw new Error('There are no meeting notes yet.');
      const t = String(text ?? '').trim().slice(0, 20_000);
      if (!t) throw new Error('The summary is empty.');
      m.summary = t;
      const body = await fs.readFile(m.file, 'utf8');
      const at = body.indexOf('## Transcript');
      const head = (at >= 0 ? body.slice(0, at) : body).replace(/## Summary[\s\S]*$/, '').trimEnd();
      await fs.writeFile(m.file, `${head}\n\n## Summary\n\n${t}\n\n${at >= 0 ? body.slice(at) : ''}`);
      return m.file;
    },
    /** Stops recording, waits for the last piece (up to a minute), and returns { file, text }. */
    async stop() {
      if (!m || m.ended) return null;
      const cur = m;
      clearTimeoutImpl(cur.timer);
      const finished = new Promise((resolve) => { cur.done = resolve; });
      ui({ kind: 'meeting', on: false, id: cur.id });
      await Promise.race([finished, new Promise((r) => { const t = setTimeoutImpl(r, 60_000); t?.unref?.(); })]);
      cur.ended = now();
      await write();
      return { file: cur.file, text: cur.lines.join('\n'), minutes: Math.max(1, Math.round((cur.ended - cur.started) / 60_000)) };
    },
  };
}
