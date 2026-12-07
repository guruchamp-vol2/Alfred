// Making Jarvis smarter, the parts that are plain logic (sidekick.mjs and agents.mjs wire them in):
// learning about them during a conversation (not only when it ends), a daily recap, choosing a model by how hard a
// request is, seeing the screen when they say "this", project memory, routine ideas from their screen time, and
// nudging a background agent that has gone quiet. No model calls here, so test/smarts.test.mjs checks it all.
import fsp from 'node:fs/promises';
import path from 'node:path';

// ---------------------------------------------------------------- memory that learns as it goes
/** Time for a memory pass on the conversation so far: every `every` requests, or after a quiet spell once a few
 *  have built up. lastAt: when the last pass ran; turns: requests since then. */
export function memoryDue({ turns = 0, lastAt = 0, lastTurnAt = 0, now = Date.now(), every = 8, quietMs = 6 * 60_000, minTurns = 3, gapMs = 3 * 60_000 } = {}) {
  if (now - lastAt < gapMs) return false;
  if (turns >= every) return true;
  return turns >= minTurns && lastTurnAt > 0 && now - lastTurnAt >= quietMs;
}

// ---------------------------------------------------------------- the daily recap
export const RECAP_TIMES = ['off', '18:00', '20:00', '21:30', '23:00'];
const pad = (n) => String(n).padStart(2, '0');
export const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** The recap is due: its time today has come (within two hours: a computer asleep at the time gets it later that
 *  evening, not the next morning), and it hasn't run today. */
export function recapDue({ at = 'off', now = Date.now(), lastDay = '' } = {}) {
  if (!RECAP_TIMES.includes(at) || at === 'off') return false;
  const d = new Date(now), [h, m] = at.split(':').map(Number);
  const mins = d.getHours() * 60 + d.getMinutes(), want = h * 60 + m;
  return dayOf(now) !== lastDay && mins >= want && mins < want + 120;
}
/** What the recap is made from, as lines for the model (and, short, for the phone). */
export function recapData({ asked = [], screen = '', done = [], open = [], tomorrow = [] } = {}) {
  const list = (xs, n = 8) => xs.slice(0, n).map((x) => `- ${String(x).replace(/\s+/g, ' ').slice(0, 120)}`).join('\n');
  return [
    asked.length ? `Asked me today (${asked.length}):\n${list(asked)}` : 'Asked me nothing today.',
    screen ? `Screen time: ${screen.replace(/\n/g, '; ').slice(0, 400)}` : '',
    done.length ? `Done today:\n${list(done)}` : '',
    open.length ? `Still open:\n${list(open)}` : 'Nothing left open.',
    tomorrow.length ? `Due tomorrow:\n${list(tomorrow)}` : '',
  ].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------- how hard a request is (choosing a model)
const HARD = [
  /\b(debug|refactor|architect|design (a|the|an)|optimi[sz]e|prove|derive|analy[sz]e|investigate|compare .+ (and|with|vs)|trade-?offs?|step[- ]by[- ]step|in depth|thorough(ly)?|research)\b/i,
  /\b(build|write|create|make) (me )?(a|an|the) (\w+ ){0,3}(app|website|site|program|script|game|tool|plugin|extension|bot|essay|report|plan|proposal|presentation)\b/i,
  /\b(fix|solve) (this|the|my) (\w+ ){0,2}(bug|error|problem|issue|code|crash)\b/i,
  /\b(why (does|is|did|won't|doesn't|isn't)|how (do|does|can|would) (i|you|we) .{25,})/i,
];
const EASY = /^(hi|hey|hello|yo|thanks?|thank you|ok(ay)?|cool|nice|great|lol|good (morning|night|evening)|what time is it|what'?s the time|what day is it|(play|pause|next|stop|mute|unmute)( (music|it|song|the song))?|volume (up|down)|open [\w .-]{1,30}|close [\w .-]{1,30}|set a timer.{0,30}|remind me .{0,60})[.!?]*$/i;
/** easy (chat, quick commands), hard (multi-step work, code, research, analysis) or normal. */
export function difficulty(text) {
  const t = String(text ?? '').trim();
  if (!t || t.startsWith('(')) return 'normal';
  if (EASY.test(t)) return 'easy';
  const steps = (t.match(/\b(then|after that|and also|next|finally)\b/gi) ?? []).length + (t.match(/\d\.\s|\n-\s/g) ?? []).length;
  if (HARD.some((re) => re.test(t)) || steps >= 2 || t.length > 400) return 'hard';
  return 'normal';
}

// ---------------------------------------------------------------- "this": what's on screen
/** They mean what's on their screen ("what's wrong with this?", "summarise this page", "on my screen"): a picture of
 *  it goes with the request, so the model sees it without being asked to look. */
export function wantsScreen(text) {
  const t = String(text ?? '').trim();
  if (!t || t.startsWith('(')) return false;
  if (/\b(on|of) (my|the) screen\b|\bwhat am i (looking at|seeing)\b|\bwhat'?s (this|that) (on|in) (here|my screen)\b/i.test(t)) return true;
  return /\b(this|these) (page|code|error|message|email|window|tab|document|doc|chart|graph|picture|image|bug|function|file|text|question|problem|form|slide|video|site|website|article|post)\b/i.test(t)
    || /^(what'?s|what is) (wrong with )?this\??$/i.test(t)
    || /\b(summari[sz]e|explain|translate|read|fix|check|proofread) (this|that|what'?s here)\b/i.test(t);
}

// ---------------------------------------------------------------- project memory
/** projects.json: { projects: [{ name, keys: [words in a window title], notes: [{ text, at }] }], current } */
export function createProjects({ file, fs = fsp, now = () => Date.now() }) {
  let data = null;
  const load = async () => { if (!data) data = await fs.readFile(file, 'utf8').then(JSON.parse, () => ({ projects: [], current: null })); data.projects ??= []; return data; };
  const save = async () => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data, null, 2)); };
  const find = (name) => data.projects.find((p) => p.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
  const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  return {
    async list() { await load(); return data.projects.map((p) => ({ name: p.name, notes: p.notes.length, keys: p.keys })); },
    async current() { await load(); return data.current ? find(data.current) ?? null : null; },
    /** A project by name, made if new (keys: words that show it's open, like its folder name). */
    async ensure(name, keys = []) {
      await load();
      const n = clean(name, 40);
      if (!n) throw new Error('Say the project\'s name.');
      let p = find(n);
      if (!p) { if (data.projects.length >= 30) throw new Error('That\'s 30 projects, the most. Forget one first.'); p = { name: n, keys: [], notes: [] }; data.projects.push(p); }
      for (const k of keys.map((x) => clean(x, 40).toLowerCase()).filter((x) => x.length >= 3)) if (!p.keys.includes(k)) p.keys.push(k);
      if (!p.keys.includes(n.toLowerCase()) && n.length >= 3) p.keys.push(n.toLowerCase());
      await save();
      return p;
    },
    async note(name, text) {
      const p = await this.ensure(name), t = clean(text, 300);
      if (!t) throw new Error('Say what to remember.');
      p.notes.push({ text: t, at: now() });
      if (p.notes.length > 40) p.notes.splice(0, p.notes.length - 40);
      await save();
      return p;
    },
    async forgetNote(name, match) {
      await load();
      const p = find(name); if (!p) return 0;
      const before = p.notes.length, m = String(match ?? '').toLowerCase();
      p.notes = p.notes.filter((x) => !x.text.toLowerCase().includes(m));
      await save();
      return before - p.notes.length;
    },
    async remove(name) { await load(); const before = data.projects.length; data.projects = data.projects.filter((p) => p !== find(name)); if (data.current && !find(data.current)) data.current = null; await save(); return before !== data.projects.length; },
    async switchTo(name) { await load(); const p = name ? find(name) : null; if (name && !p) return null; data.current = p?.name ?? null; await save(); return p; },
    /** The project whose words show in what's in front (a window title, an app), else the one they chose. */
    async detect(front) {
      await load();
      const f = String(front ?? '').toLowerCase();
      const hit = f ? data.projects.find((p) => p.keys.some((k) => f.includes(k))) : null;
      return hit ?? (data.current ? find(data.current) : null) ?? null;
    },
  };
}
/** The live-state line for the project in play. */
export function projectLine(p, { auto = false } = {}) {
  if (!p) return '';
  const notes = p.notes.slice(-12).map((n) => `  - ${n.text}`).join('\n');
  return `- Project in play: ${p.name}${auto ? ' (its window is in front)' : ''}. What you keep about it (project_memory adds to it):\n${notes || '  (nothing yet)'}\n`;
}

// ---------------------------------------------------------------- routine ideas from their mornings
/** From each day's first-opened times ({ app: minutes after midnight }), newest day first: apps they open in the
 *  first 45 minutes of their day on most of the last few days. → { apps } or null (fewer than 2 apps, or too few days). */
export function routineIdea(days, { need = 4, of = 5, within = 45 } = {}) {
  const recent = (days ?? []).filter((d) => d && Object.keys(d).length).slice(0, of);
  if (recent.length < need) return null;
  const count = {};
  for (const d of recent) {
    const start = Math.min(...Object.values(d));
    for (const [app, m] of Object.entries(d)) if (m - start <= within) count[app] = (count[app] ?? 0) + 1;
  }
  const apps = Object.entries(count).filter(([, n]) => n >= need).sort((a, b) => b[1] - a[1]).map(([a]) => a).slice(0, 6);
  return apps.length >= 2 ? { apps } : null;
}

// ---------------------------------------------------------------- a background agent that has gone quiet
/** What to do about a working agent: 'nudge' once when it has been quiet for half of the stuck limit, 'stop' at the
 *  limit, else null. */
export function agentQuiet({ quietMs, stuckMs, nudged = false }) {
  if (quietMs >= stuckMs) return 'stop';
  if (!nudged && quietMs >= stuckMs / 2) return 'nudge';
  return null;
}
export const NUDGE = 'You have gone quiet for a while. If something is in the way, try a different approach now (a different tool, a simpler step, or check what actually happened with a screenshot or by reading the file). If you truly can\'t do it, call finish with what you did and what is in the way in needs_you.';
/** The one check an agent makes before its first finish: does the result do every part of the brief? */
export const SELF_CHECK = 'Before you finish, check your work once: re-read the brief and confirm that what you made or did covers every part of it (open or read the files you made, or take a screenshot to see the result). If something is missing or wrong, fix it first. Then call finish again.';

// ---------------------------------------------------------------- battery saver
export const SAVER_MODES = ['off', 'auto', 'always'];
/** Saving power now: always, or on battery (not plugged in) when auto. */
export const saverOn = (mode, bat) => mode === 'always' || (mode === 'auto' && !!bat && !bat.charging);
