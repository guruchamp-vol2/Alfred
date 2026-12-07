// Your day: alarms (loud, snoozed by voice), cooking timers (several, named, on screen), habits (a daily goal, a
// reminder now and then, a streak), birthdays, and strong passwords. Kept in Data/alarms.json, habits.json and
// birthdays.json; timers live only while Alfred runs.
import { randomInt } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const store = (file, empty, fs) => {
  let data = null;
  return {
    async get() { if (!data) data = await fs.readFile(file, 'utf8').then(JSON.parse, () => empty()); return data; },
    async save() { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data, null, 1)); },
  };
};

// ---------------------------------------------------------------- alarms
/** "7", "7:30", "7am", "7.30 pm", "19:05" → { h, m } or null. */
export function parseClock(s) {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*$/i.exec(String(s ?? ''));
  if (!m) return null;
  let h = Number(m[1]); const mi = Number(m[2] ?? 0), ap = (m[3] ?? '').toLowerCase().replace(/\./g, '');
  if (mi > 59 || h > 23 || (ap && (h < 1 || h > 12))) return null;
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return { h, m: mi };
}
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** Days from words: "weekdays", "weekends", "every day", "mon,wed,fri" → [0..6] or null (once). */
export function parseDays(s) {
  const t = String(s ?? '').toLowerCase();
  if (!t.trim()) return null;
  if (/every ?day|daily/.test(t)) return [0, 1, 2, 3, 4, 5, 6];
  if (/weekday/.test(t)) return [1, 2, 3, 4, 5];
  if (/weekend/.test(t)) return [0, 6];
  const d = DAYS.map((x, i) => (t.includes(x) ? i : -1)).filter((x) => x >= 0);
  return d.length ? d : null;
}
/** The next time (ms) a clock time comes round, on one of `days` if given. */
export function nextAt({ h, m }, days, now = Date.now()) {
  for (let i = 0; i < 8; i++) {
    const d = new Date(now); d.setDate(d.getDate() + i); d.setHours(h, m, 0, 0);
    if (d.getTime() > now && (!days || days.includes(d.getDay()))) return d.getTime();
  }
  return null;
}
export function createAlarms({ file, fs = fsp, now = () => Date.now() }) {
  const s = store(file, () => ({ alarms: [], n: 0 }), fs);
  return {
    async add(time, label = '', days = null) {
      const c = parseClock(time);
      if (!c) throw new Error('Say a time, like 7:30am or 19:00.');
      const d = await s.get(), dd = typeof days === 'string' ? parseDays(days) : days;
      const a = { id: ++d.n, h: c.h, m: c.m, label: String(label).slice(0, 60), days: dd, at: nextAt(c, dd, now()) };
      d.alarms.push(a); await s.save();
      return a;
    },
    async list() { return (await s.get()).alarms.slice().sort((a, b) => a.at - b.at); },
    async cancel(which) {
      const d = await s.get(), before = d.alarms.length, w = String(which ?? '').toLowerCase();
      d.alarms = d.alarms.filter((a) => !(String(a.id) === w || (w && a.label.toLowerCase().includes(w)) || w === 'all'));
      await s.save(); return before - d.alarms.length;
    },
    /** Alarms whose time has come: repeats move on to their next day, one-offs go. */
    async due() {
      const d = await s.get(), t = now(), out = [];
      for (const a of d.alarms) if (a.at <= t) { out.push({ ...a }); a.at = a.days ? nextAt(a, a.days, t + 60_000) : null; }
      if (out.length) { d.alarms = d.alarms.filter((a) => a.at); await s.save(); }
      return out;
    },
    /** Rings again in `minutes`. */
    async snooze(alarm, minutes = 9) { const d = await s.get(); d.alarms.push({ id: ++d.n, h: alarm.h, m: alarm.m, label: alarm.label, days: null, at: now() + minutes * 60_000, snoozed: true }); await s.save(); },
  };
}
export const alarmText = (a) => `${pad(a.h)}:${pad(a.m)}${a.label ? ` ${a.label}` : ''}${a.days ? ` (${a.days.length === 7 ? 'every day' : a.days.map((d) => DAYS[d]).join(', ')})` : ''}`;

// ---------------------------------------------------------------- timers
/** "10 minutes", "1h 30m", "90 seconds", "1:30" (minutes:seconds), "25" (minutes) → ms or null. */
export function parseDuration(s) {
  const t = String(s ?? '').toLowerCase().trim();
  const mmss = /^(\d{1,3}):(\d{2})$/.exec(t);
  if (mmss) return (Number(mmss[1]) * 60 + Number(mmss[2])) * 1000;
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) * 60_000;
  let ms = 0, hit = false;
  for (const [, n, u] of t.matchAll(/(\d+(?:\.\d+)?)\s*(h|hours?|hrs?|m|mins?|minutes?|s|secs?|seconds?)\b/g)) { hit = true; ms += Number(n) * (u[0] === 'h' ? 3600_000 : u[0] === 'm' ? 60_000 : 1000); }
  return hit && ms > 0 ? ms : null;
}
export function createTimers({ now = () => Date.now() } = {}) {
  let list = [];
  return {
    add(name, ms) { const n = String(name || 'Timer').slice(0, 30); list = list.filter((t) => t.name.toLowerCase() !== n.toLowerCase()); const t = { name: n, until: now() + ms }; list.push(t); return t; },
    cancel(name) { const before = list.length, w = String(name ?? '').toLowerCase(); list = w === 'all' ? [] : list.filter((t) => !t.name.toLowerCase().includes(w)); return before - list.length; },
    list: () => list.slice().sort((a, b) => a.until - b.until),
    /** Timers that just finished (each once). */
    due() { const t = now(), done = list.filter((x) => x.until <= t); list = list.filter((x) => x.until > t); return done; },
  };
}
const left = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ''}`.trim() : `${s} s`; };
export const timersText = (list, now = Date.now()) => (list.length ? list.map((t) => `${t.name}: ${left(t.until - now)} left`).join('\n') : 'No timers running.');

// ---------------------------------------------------------------- habits
export function createHabits({ file, fs = fsp, now = () => Date.now() }) {
  const s = store(file, () => ({ habits: [] }), fs);
  const find = (d, n) => d.habits.find((h) => h.name.toLowerCase() === String(n ?? '').trim().toLowerCase());
  return {
    async add(name, target = 1, every = 0) {
      const d = await s.get(), n = String(name ?? '').trim().slice(0, 40);
      if (!n) throw new Error('Say the habit.');
      const h = find(d, n) ?? (d.habits.push({ name: n, log: {} }), d.habits[d.habits.length - 1]);
      h.target = Math.max(1, Math.min(50, Number(target) || 1)); h.every = Math.max(0, Math.min(600, Number(every) || 0));
      await s.save(); return h;
    },
    async log(name, n = 1) {
      const d = await s.get(), h = find(d, name);
      if (!h) throw new Error(`No habit called ${name}. Add it first.`);
      const k = dayKey(now()); h.log[k] = (h.log[k] ?? 0) + n; h.last = now();
      await s.save(); return this.one(h);
    },
    one(h) {
      const t = now(), today = h.log[dayKey(t)] ?? 0;
      let streak = 0, day = today >= h.target ? t : t - 864e5;
      while ((h.log[dayKey(day)] ?? 0) >= h.target) { streak++; day -= 864e5; }
      return { name: h.name, today, target: h.target, streak, every: h.every };
    },
    async status() { const d = await s.get(); return d.habits.map((h) => this.one(h)); },
    async remove(name) { const d = await s.get(), before = d.habits.length; d.habits = d.habits.filter((h) => h !== find(d, name)); await s.save(); return before !== d.habits.length; },
    /** Habits due a reminder: one with a reminder gap, not done for today, between 9:00 and 21:00, quiet that long. */
    async due() {
      const d = await s.get(), t = now(), hr = new Date(t).getHours(), out = [];
      if (hr < 9 || hr >= 21) return out;
      for (const h of d.habits) {
        if (!h.every || (h.log[dayKey(t)] ?? 0) >= h.target) continue;
        if (t - Math.max(h.last ?? 0, h.reminded ?? 0) < h.every * 60_000) continue;
        h.reminded = t; out.push(this.one(h));
      }
      if (out.length) await s.save();
      return out;
    },
  };
}

// ---------------------------------------------------------------- birthdays
/** "14 March", "March 14", "3/14", "2001-03-14", "14/3" (day first when it can't be a month) → "MM-DD" or null. */
export function parseBirthday(s) {
  const t = String(s ?? '').trim().toLowerCase();
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return `${iso[2]}-${iso[3]}`;
  const named = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)|([a-z]+)\s+(\d{1,2})/.exec(t);
  if (named) { const day = Number(named[1] ?? named[4]), mon = MON.indexOf((named[2] ?? named[3]).slice(0, 3)); if (mon >= 0 && day >= 1 && day <= 31) return `${pad(mon + 1)}-${pad(day)}`; }
  const num = /^(\d{1,2})[/.](\d{1,2})$/.exec(t);
  if (num) { let [a, b] = [Number(num[1]), Number(num[2])]; if (a > 12) [a, b] = [b, a]; if (a >= 1 && a <= 12 && b >= 1 && b <= 31) return `${pad(a)}-${pad(b)}`; }
  return null;
}
export function createBirthdays({ file, fs = fsp, now = () => Date.now() }) {
  const s = store(file, () => ({ people: [] }), fs);
  return {
    async add(name, when) { const md = parseBirthday(when); if (!md) throw new Error('Say the date, like 14 March.'); const d = await s.get(), n = String(name).trim().slice(0, 40); d.people = d.people.filter((p) => p.name.toLowerCase() !== n.toLowerCase()); d.people.push({ name: n, md }); await s.save(); return { name: n, md }; },
    async list() { return (await s.get()).people.slice().sort((a, b) => a.md.localeCompare(b.md)); },
    async remove(name) { const d = await s.get(), before = d.people.length; d.people = d.people.filter((p) => p.name.toLowerCase() !== String(name).toLowerCase()); await s.save(); return before !== d.people.length; },
    /** Today's and tomorrow's. */
    async soon() { const d = await s.get(), t = now(), md = (ms) => dayKey(ms).slice(5); return { today: d.people.filter((p) => p.md === md(t)), tomorrow: d.people.filter((p) => p.md === md(t + 864e5)) }; },
  };
}

// ---------------------------------------------------------------- passwords
const PASS_WORDS = ('apple river candle tiger orbit maple violet rocket harbor pencil cactus meadow silver thunder lantern ' +
  'pebble walnut comet falcon ginger hollow island jasmine kettle lemon marble nectar oyster pepper quartz raven saddle ' +
  'timber umbrella velvet willow yonder zebra anchor badger cobalt dragon ember forest glacier hazel igloo jungle koala ' +
  'lotus mango nimbus olive panda quiver ribbon sparrow tulip unicorn vortex wizard xylem yogurt zephyr bamboo crystal ' +
  'dolphin eclipse fossil garnet horizon indigo jigsaw kiwi lagoon magnet nova obsidian pixel quasar rhythm sapphire tundra').split(' ');
/** A strong password: random letters, digits and symbols (length), or random words (words: how many). */
export function makePassword({ length = 20, words = 0, symbols = true } = {}) {
  if (words > 0) return Array.from({ length: Math.min(12, Math.max(3, words)) }, () => PASS_WORDS[randomInt(PASS_WORDS.length)]).join('-') + '-' + randomInt(10, 100);
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', ...(symbols ? ['!@#$%^&*-_=+?'] : [])];
  const all = sets.join(''), n = Math.min(64, Math.max(12, length));
  const out = sets.map((s) => s[randomInt(s.length)]); // at least one of each kind
  while (out.length < n) out.push(all[randomInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) { const j = randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}
