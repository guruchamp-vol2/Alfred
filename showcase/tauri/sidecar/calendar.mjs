// The calendar: read from the private iCal link the person's calendar gives them (Google Calendar: Settings › the
// calendar › "Secret address in iCal format"; Outlook: Settings › Calendar › Shared calendars › Publish, the ICS
// link). No sign-in and no app registration: the link itself is the key, so it's kept in the secret store like one,
// and only read, never written. Events are worked out here: time zones, all-day events, repeats (daily, weekly with
// days, monthly, yearly, with an end or a count) and skipped dates. A meeting's join link is picked out of it.
import { checkFetch, BLOCK } from './safety.mjs';

// ---------------------------------------------------------------- reading the file
/** Lines unfolded (a line starting with a space or tab continues the one before). */
const unfold = (text) => String(text ?? '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
const unescape = (v) => String(v ?? '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
/** The offset (ms) of a time zone at a moment, from the system's time zone data. */
function zoneOffset(tz, utcMs) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs;
  } catch { return null; }
}
/** A wall-clock time in a time zone → ms since 1970 (twice round, for the hour clocks change). */
export function zoned(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo, d, h, mi, s);
  const o1 = zoneOffset(tz, guess);
  if (o1 == null) return new Date(y, mo, d, h, mi, s).getTime(); // an unknown zone: the computer's own
  const o2 = zoneOffset(tz, guess - o1);
  return guess - (o2 ?? o1);
}
/** A DTSTART/DTEND value with its parameters → { ms, allDay }. */
export function icsTime(value, params = {}) {
  const v = String(value ?? '').trim();
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (d || params.VALUE === 'DATE') {
    const m = d ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    return m ? { ms: new Date(+m[1], +m[2] - 1, +m[3]).getTime(), allDay: true } : null;
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!t) return null;
  const [y, mo, da, h, mi, s] = [+t[1], +t[2] - 1, +t[3], +t[4], +t[5], +t[6]];
  if (t[7] === 'Z') return { ms: Date.UTC(y, mo, da, h, mi, s), allDay: false };
  if (params.TZID) return { ms: zoned(y, mo, da, h, mi, s, params.TZID.replace(/^"|"$/g, '')), allDay: false };
  return { ms: new Date(y, mo, da, h, mi, s).getTime(), allDay: false };
}
/** NAME;PARAM=x;PARAM=y:value → { name, params, value } */
function prop(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const [name, ...ps] = line.slice(0, i).split(';');
  const params = Object.fromEntries(ps.map((p) => { const j = p.indexOf('='); return [p.slice(0, j).toUpperCase(), p.slice(j + 1)]; }));
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}
/** The events in an .ics file: { uid, summary, start, end, allDay, location, description, rrule, exdates, recurrenceId } */
export function parseIcs(text) {
  const out = [];
  let ev = null;
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') { ev = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') {
      if (ev?.start != null) { ev.end ??= ev.start + (ev.allDay ? 864e5 : 3600_000); out.push(ev); }
      ev = null; continue;
    }
    if (!ev) continue;
    const p = prop(line);
    if (!p) continue;
    if (p.name === 'UID') ev.uid = p.value;
    else if (p.name === 'SUMMARY') ev.summary = unescape(p.value).slice(0, 200);
    else if (p.name === 'LOCATION') ev.location = unescape(p.value).slice(0, 300);
    else if (p.name === 'DESCRIPTION') ev.description = unescape(p.value).slice(0, 2000);
    else if (p.name === 'DTSTART') { const t = icsTime(p.value, p.params); if (t) { ev.start = t.ms; ev.allDay = t.allDay; } }
    else if (p.name === 'DTEND') { const t = icsTime(p.value, p.params); if (t) ev.end = t.ms; }
    else if (p.name === 'RRULE') ev.rrule = Object.fromEntries(p.value.split(';').map((kv) => kv.split('=')));
    else if (p.name === 'EXDATE') for (const v of p.value.split(',')) { const t = icsTime(v, p.params); if (t) ev.exdates.push(t.ms); }
    else if (p.name === 'RECURRENCE-ID') { const t = icsTime(p.value, p.params); if (t) ev.recurrenceId = t.ms; }
    else if (p.name === 'STATUS' && /CANCELLED/i.test(p.value)) ev.cancelled = true;
  }
  return out;
}

// ---------------------------------------------------------------- repeats
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** Each start of a repeating event between from and to (at most 400 looked at). */
export function occurrences(ev, from, to) {
  if (!ev.rrule) return ev.start < to && ev.end > from ? [ev.start] : [];
  const r = ev.rrule, every = Math.max(1, Number(r.INTERVAL) || 1), count = Number(r.COUNT) || Infinity;
  const until = r.UNTIL ? icsTime(r.UNTIL, {})?.ms ?? Infinity : Infinity;
  const dur = ev.end - ev.start, out = [], first = new Date(ev.start);
  const byday = r.BYDAY ? r.BYDAY.split(',').map((d) => DAYS.indexOf(d.slice(-2))).filter((x) => x >= 0) : null;
  let made = 0;
  const take = (ms) => {
    if (ms < ev.start || ms > until || made >= count) return made < count && ms <= until;
    made++;
    if (ms + dur > from && ms < to && !ev.exdates.includes(ms)) out.push(ms);
    return true;
  };
  for (let i = 0; i < 400; i++) {
    const d = new Date(first);
    if (r.FREQ === 'DAILY') d.setDate(first.getDate() + i * every);
    else if (r.FREQ === 'WEEKLY') d.setDate(first.getDate() + i * 7 * every);
    else if (r.FREQ === 'MONTHLY') d.setMonth(first.getMonth() + i * every);
    else if (r.FREQ === 'YEARLY') d.setFullYear(first.getFullYear() + i * every);
    else break;
    if (d.getTime() > to + 7 * 864e5) break;
    if (r.FREQ === 'WEEKLY' && byday?.length) {
      // The week's chosen days, from its Sunday (keeping the first start's time of day).
      const sunday = new Date(d); sunday.setDate(d.getDate() - d.getDay());
      for (const wd of byday.sort((a, b) => a - b)) { const x = new Date(sunday); x.setDate(sunday.getDate() + wd); if (!take(x.getTime())) return out; }
    } else if (!take(d.getTime())) return out;
  }
  return out;
}
/** Events between from and to, each once per time it happens, earliest first; moved repeats and cancelled ones sorted out. */
export function eventsBetween(events, from, to) {
  const moved = new Map(); // uid → recurrence ids that have their own event
  for (const e of events) if (e.recurrenceId != null && e.uid) { if (!moved.has(e.uid)) moved.set(e.uid, new Set()); moved.get(e.uid).add(e.recurrenceId); }
  const out = [];
  for (const e of events) {
    if (e.cancelled) continue;
    for (const s of occurrences(e, from, to)) {
      if (e.rrule && e.recurrenceId == null && moved.get(e.uid)?.has(s)) continue;
      out.push({ ...e, start: s, end: s + (e.end - e.start) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
const LINK = /https:\/\/(?:[\w-]+\.)?(?:meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si)\/[^\s<>"')\]]+/i;
/** A meeting's join link (Meet, Zoom, Teams, Webex, Whereby, Jitsi), from where it is or its notes. */
export const meetingLink = (e) => (`${e.location ?? ''}\n${e.description ?? ''}`.match(LINK)?.[0] ?? null);
/** Events as lines for the model or the phone. */
export function calendarText(list, { fmt = (ms) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }), max = 25 } = {}) {
  if (!list.length) return 'Nothing on the calendar then.';
  return list.slice(0, max).map((e) => `- ${e.allDay ? `${new Date(e.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} (all day)` : `${fmt(e.start)}–${new Date(e.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}: ${e.summary || '(no title)'}${e.location && !meetingLink({ location: e.location }) ? ` · ${e.location.slice(0, 80)}` : ''}${meetingLink(e) ? ' · has a join link' : ''}`).join('\n') + (list.length > max ? `\n…and ${list.length - max} more` : '');
}
/** Meetings starting within `ahead` ms that haven't been mentioned yet (seen: a Set of "uid@start"). */
export function dueSoon(list, now, seen, ahead = 10 * 60_000) {
  return list.filter((e) => !e.allDay && e.start > now && e.start - now <= ahead && !seen.has(`${e.uid}@${e.start}`));
}

// ---------------------------------------------------------------- the link, fetched and kept a few minutes
/** link(): the iCal address (from the secret store). fetchText(url) → the file's text. */
export function createCalendar({ link, check = (u) => checkFetch(u), fetchText = async (u) => { const r = await fetch(u, { redirect: 'follow' }); if (!r.ok) throw new Error(`The calendar answered ${r.status}.`); return r.text(); }, now = () => Date.now(), keepMs = 10 * 60_000 }) {
  let cache = null;
  return {
    /** Every event in the calendar file (fetched at most every 10 minutes). */
    async events() {
      const u = await link();
      if (!u) throw new Error('No calendar is linked yet.');
      if (cache && cache.u === u && now() - cache.at < keepMs) return cache.events;
      const v = await check(u); // the same check as web_fetch: never the computer's own network
      if (v.level === BLOCK) throw new Error(`I can't read that calendar link: ${v.reason}`);
      const text = await fetchText(u);
      if (!/BEGIN:VCALENDAR/.test(text)) throw new Error("That link isn't a calendar (no iCal data came back). Copy the secret iCal (ICS) address again.");
      cache = { u, at: now(), events: parseIcs(text) };
      return cache.events;
    },
    async between(from, to) { return eventsBetween(await this.events(), from, to); },
    forget() { cache = null; },
  };
}
/** A pasted link, tidied and checked: an https (or webcal) address ending in an iCal file. */
export function cleanCalendarLink(raw) {
  let u = String(raw ?? '').trim().replace(/^webcals?:\/\//i, 'https://');
  try { u = new URL(u).href; } catch { return { why: 'That doesn\'t look like a web address.' }; }
  if (!/^https:\/\//i.test(u)) return { why: 'The calendar link has to start with https://.' };
  return { link: u };
}
