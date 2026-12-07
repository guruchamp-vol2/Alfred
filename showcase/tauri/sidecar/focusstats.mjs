// Focus stats and pomodoro: every focus block that ends is counted (minutes, per day) in Data/focus-stats.json, for
// a streak (days in a row with some focus), this week's total and a small chart. Pomodoro: 25 minutes of focus, a
// 5-minute break (15 after every fourth), then the next round when they say go.
import fsp from 'node:fs/promises';
import path from 'node:path';

const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Days in a row, up to today (or yesterday, if today has none yet), with at least one block. */
export function streak(days, now = Date.now()) {
  let n = 0, t = now;
  if (!days[dayKey(t)]) t -= 864e5;
  while (days[dayKey(t)]) { n++; t -= 864e5; }
  return n;
}
/** The last 7 days, oldest first: [{ day: 'Mon', minutes }]. */
export function week(days, now = Date.now()) {
  return Array.from({ length: 7 }, (_, i) => { const t = now - (6 - i) * 864e5; return { day: new Date(t).toLocaleDateString('en-GB', { weekday: 'short' }), minutes: days[dayKey(t)]?.minutes ?? 0 }; });
}
/** A text bar chart of a week. */
export function chart(w) {
  const max = Math.max(1, ...w.map((d) => d.minutes));
  return w.map((d) => `${d.day} ${'█'.repeat(Math.round((d.minutes / max) * 12)).padEnd(12, '·')} ${d.minutes} min`).join('\n');
}
/** The break after pomodoro round n (1-based): 15 minutes after every fourth, else 5. */
export const breakAfter = (round) => (round % 4 === 0 ? 15 : 5);
export function createFocusStats({ file, fs = fsp, now = () => Date.now() }) {
  let data = null;
  const load = async () => { if (!data) data = await fs.readFile(file, 'utf8').then(JSON.parse, () => ({ days: {} })); data.days ??= {}; return data; };
  return {
    /** A finished block: minutes actually focused (at least 1 counts), and whether it ran to the end. */
    async add(minutes, done = true) {
      await load();
      const m = Math.round(minutes);
      if (m < 1) return;
      const d = (data.days[dayKey(now())] ??= { minutes: 0, blocks: 0, finished: 0 });
      d.minutes += m; d.blocks++; if (done) d.finished++;
      const cut = dayKey(now() - 120 * 864e5);
      for (const k of Object.keys(data.days)) if (k < cut) delete data.days[k];
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(data));
    },
    async summary() {
      await load();
      const w = week(data.days, now()), total = w.reduce((s, d) => s + d.minutes, 0), today = data.days[dayKey(now())] ?? { minutes: 0, blocks: 0 };
      return { today: today.minutes, blocksToday: today.blocks, week: total, streak: streak(data.days, now()), days: w };
    },
  };
}
