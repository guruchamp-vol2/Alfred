// What happens at the desk, kept on this computer: screen time (which app was in front, and for how long, per day)
// and reminders that wait for a moment instead of a time ("when I open Chrome", "when I'm back at my desk").
// Screen time keeps app names, seconds, and the time each app was first in front that day (no window titles, no web addresses), for 30 days.
import fsp from 'node:fs/promises';
import path from 'node:path';

export const SAMPLE_MS = 30_000;
export const KEEP_DAYS = 30;
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (ms = Date.now()) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** "Google Chrome" / "chrome.exe" / "Code" → a tidy name to add up under. */
export const appName = (a) => String(a ?? '').replace(/\.exe$/i, '').trim().slice(0, 60);
export const fmtSecs = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

/**
 * file: where it's kept (Data/screentime.json). add(app, seconds, now). report(range) → text. Idle time (no key or
 * mouse for 5 minutes) isn't counted: the caller passes idle seconds.
 */
export function createScreenTime({ file, fs = fsp, now = () => Date.now() }) {
  let data = null, dirty = false, saving = null;
  const load = async () => { if (!data) data = await fs.readFile(file, 'utf8').then(JSON.parse, () => ({})); return data; };
  async function save() {
    if (!dirty || saving) return saving;
    dirty = false;
    const cut = dayKey(now() - KEEP_DAYS * 864e5);
    for (const d of Object.keys(data)) if (d < cut) delete data[d];
    saving = fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, JSON.stringify(data))).catch(() => {}).finally(() => { saving = null; });
    return saving;
  }
  return {
    async add(app, seconds) {
      const a = appName(app);
      if (!a || /^(jarvis|alfred)$/i.test(a) || !(seconds > 0)) return;
      await load();
      const d = (data[dayKey(now())] ??= {});
      d[a] = Math.round((d[a] ?? 0) + seconds);
      // When it was first in front today (minutes after midnight): routine ideas (smarts.mjs routineIdea).
      const f = (d['@first'] ??= {});
      if (f[a] == null) { const t = new Date(now()); f[a] = t.getHours() * 60 + t.getMinutes(); }
      dirty = true;
    },
    save,
    /** Each of the last n whole days' first-opened times ({ app: minutes after midnight }), yesterday first. */
    async firsts(n = 5) {
      await load();
      return Array.from({ length: n }, (_, i) => data[dayKey(now() - (i + 1) * 864e5)]?.['@first'] ?? {});
    },
    /** range: today, yesterday, week. Top apps with their time. */
    async report(range = 'today') {
      await load();
      const days = range === 'week' ? Array.from({ length: 7 }, (_, i) => dayKey(now() - i * 864e5)) : [dayKey(now() - (range === 'yesterday' ? 864e5 : 0))];
      const sum = {};
      for (const d of days) for (const [a, s] of Object.entries(data[d] ?? {})) if (!a.startsWith('@')) sum[a] = (sum[a] ?? 0) + s;
      const top = Object.entries(sum).sort((x, y) => y[1] - x[1]);
      if (!top.length) return `No screen time recorded for ${range === 'week' ? 'the last 7 days' : range}.`;
      const total = top.reduce((t, [, s]) => t + s, 0);
      return `Screen time ${range === 'week' ? 'over the last 7 days' : range}: ${fmtSecs(total)} in all.\n${top.slice(0, 10).map(([a, s]) => `${a}: ${fmtSecs(s)}`).join('\n')}`;
    },
    async clear() { data = {}; dirty = true; await save(); },
  };
}

export const TRIGGER_KINDS = ['open_app', 'back_at_desk'];
export const MAX_TRIGGERS = 20;
export const AWAY_SECS = 300; // away from the keyboard this long, then back: "back at my desk"
/**
 * Reminders for a moment, not a time. file: Data/triggers.json. fire(trigger) says it. Each fires once.
 * front(app): the app now in front. idle(seconds): time since the last key or mouse (null if unknown).
 */
export function createTriggers({ file, fs = fsp, fire, now = () => Date.now() }) {
  let list = null, n = 0, wasAway = false, lastApp = '';
  const load = async () => { if (!list) { list = await fs.readFile(file, 'utf8').then(JSON.parse, () => []); n = Math.max(0, ...list.map((t) => t.id)); } return list; };
  const save = () => fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, JSON.stringify(list))).catch(() => {});
  const words = (t) => (t.kind === 'open_app' ? `when you open ${t.app}` : 'when you\'re back at your desk');
  async function fireAll(match) {
    const due = list.filter(match);
    if (!due.length) return [];
    list = list.filter((t) => !due.includes(t));
    await save();
    for (const t of due) await fire(t);
    return due;
  }
  return {
    async add({ text, kind, app }) {
      await load();
      const t = String(text ?? '').trim().slice(0, 200);
      if (!t) throw new Error('Say what to remind them of (text).');
      if (!TRIGGER_KINDS.includes(kind)) throw new Error(`when: ${TRIGGER_KINDS.join(' or ')}.`);
      if (list.length >= MAX_TRIGGERS) throw new Error(`There are already ${MAX_TRIGGERS} of these. Cancel some first.`);
      const a = kind === 'open_app' ? appName(app).toLowerCase() : '';
      if (kind === 'open_app' && !a) throw new Error('Say which app (app).');
      const item = { id: ++n, text: t, kind, ...(a ? { app: a } : {}), at: now() };
      list.push(item);
      await save();
      return `OK: I'll remind them "${t}" ${words(item)} (#${item.id}).`;
    },
    async list() { await load(); return list.map((t) => `#${t.id}: "${t.text}" ${words(t)}`); },
    async cancel(id) { await load(); const k = list.length; list = list.filter((t) => t.id !== Number(id)); await save(); return k !== list.length; },
    async needs() { await load(); return { app: list.some((t) => t.kind === 'open_app'), back: list.some((t) => t.kind === 'back_at_desk') }; },
    /** The app in front changed (or not): reminders for that app fire when it comes to the front. */
    async front(app) {
      await load();
      const a = appName(app).toLowerCase();
      const changed = a && a !== lastApp;
      lastApp = a || lastApp;
      if (!changed) return [];
      return fireAll((t) => t.kind === 'open_app' && (a.includes(t.app) || t.app.includes(a)));
    },
    /** Idle seconds now: away for AWAY_SECS, then active again, is "back at the desk". A presence "back" counts too. */
    async idle(secs) {
      await load();
      if (secs == null) return [];
      if (secs >= AWAY_SECS) { wasAway = true; return []; }
      if (wasAway && secs < 30) { wasAway = false; return fireAll((t) => t.kind === 'back_at_desk'); }
      return [];
    },
    async back() { await load(); wasAway = false; return fireAll((t) => t.kind === 'back_at_desk'); },
  };
}
