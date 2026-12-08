// The phone link: message Alfred from a phone, through a bot the user makes themselves (Discord or Telegram) and
// pairs with one code. Off by default (Phone page, "Phone link").
//
// - The bot's token lives in the secret store (secrets.mjs, phoneSecret(app)), never in settings or logs.
// - Pairing: the panel shows a 6-digit code for 10 minutes; the first private chat (a direct message) that sends it
//   is the one paired (its app, chat and user ids are kept in settings). Five wrong codes void it. After that, every
//   other chat is ignored without a word, so a stranger who finds the bot learns nothing.
// - Each message from the paired chat starts a background agent (agents.mjs), never the chat itself: nothing is
//   said out loud or drawn on an empty desk, and agents have no screen. Their safety is the agents' own, and a step
//   that needs a yes waits for the user at the computer: nothing can be allowed from the phone.
// - The agent's answer goes back to the phone when it ends (ended), and the chat isn't told it again.
// - At most MAX_RUNNING agents from the phone at once and PER_HOUR messages an hour.
// The computer only ever calls out (Discord's gateway over a WebSocket, Telegram's long poll): no open port, no server.
//
// Connectors ("transports") turn each app's messages into one shape, { chat, user, name, text, private, bot, date }:
//   check(token) → { username, id }   send(token, chat, text)   open({ token, onMessage, onError, onOk }) → { close }
import crypto from 'node:crypto';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { SAFE, BLOCK, checkRead, checkWrite } from './safety.mjs';
import { guideMessages } from './commands.mjs';

/** A file name from the phone, made safe to save: no folders, no characters Windows refuses, not too long, the
 *  extension kept. */
export function safeName(name) {
  let n = String(name ?? '').split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n}`;
  if (!n) n = 'file';
  if (n.length > 100) { const ext = path.extname(n).slice(0, 12); n = n.slice(0, 100 - ext.length) + ext; }
  return n;
}
/** Saves a file from the phone into dir as a new file ("name (2).ext" when taken), only where write_file could
 *  write. Returns its path. */
export async function saveUnique(dir, name, data, { home, readOnly = [], fs = fsp } = {}) {
  const n = safeName(name), ext = path.extname(n), stem = n.slice(0, n.length - ext.length);
  for (let i = 1; i <= 50; i++) {
    const f = path.join(dir, i > 1 ? `${stem} (${i})${ext}` : n);
    const v = checkWrite(f, home, { exists: false, readOnly });
    if (v.level !== SAFE) throw new Error(v.reason);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(f, data, { flag: 'wx' }); return f; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  throw new Error('There are too many files with that name already.');
}
/** A file on the computer to send to the phone: through the same read checks as read_file (no keys, passwords or
 *  app secrets), a file not a folder, MAX_FILE at most. */
export async function readForPhone(p, { home, fs = fsp } = {}) {
  let raw = String(p ?? '').trim().replace(/^~(?=$|[\\/])/, home);
  if (!raw) throw new Error('Say which file.');
  if (!path.isAbsolute(raw)) raw = path.resolve(home, raw); // "notes.pdf" is in their home folder, not Alfred's
  const v = checkRead(raw, home);
  if (v.level === BLOCK) throw new Error(v.reason);
  const st = await fs.stat(v.path).catch(() => null);
  if (!st) throw new Error(`There's no file at ${p}.`);
  if (!st.isFile()) throw new Error(`${p} is a folder, not a file.`);
  if (st.size > MAX_FILE) throw new Error(`${path.basename(v.path)} is over 25 MB.`);
  return { name: path.basename(v.path), data: await fs.readFile(v.path), path: v.path };
}

/** "send ~/Documents/notes.pdf" or 'get me "C:\x\my report.docx"' → the path; null for a request that only starts
 *  with send ("send me a summary of my day."). A path is quoted, starts with ~, a drive or a slash, or is one word
 *  with an extension. */
export function wantedFile(text) {
  const m = /^\/?(?:send|get)\s+(?:me\s+)?(\S.*)$/i.exec(String(text ?? '').trim());
  if (!m) return null;
  const q = /^(["'])(.+)\1$/.exec(m[1].trim()), p = (q ? q[2] : m[1]).trim();
  if (q) return /[\\/.]/.test(p) ? p : null;
  if (/^(~|[a-z]:[\\/]|[\\/])/i.test(p)) return p;
  return /^\S+\.[a-z0-9]{1,8}$/i.test(p) ? p : null;
}

export const PHONE_APPS = ['discord', 'telegram'];
export const APP_NAMES = { discord: 'Discord', telegram: 'Telegram' };
export const phoneSecret = (app) => `phone-${PHONE_APPS.includes(app) ? app : 'discord'}`;
export const PAIR_MS = 10 * 60_000;
export const PAIR_TRIES = 5;
export const MAX_RUNNING = 3;
export const PER_HOUR = 20;
export const MAX_TEXT = 2000;
// Files both ways: what the phone sends is saved on the computer (saveIncoming), and files go back to it on request.
export const MAX_FILE = 25 << 20; // a file from the phone, and one sent to it (the apps cap lower: Discord 10 MB, Telegram 20 MB in, 50 MB out)
export const MAX_FILES = 5; // per message
/** Commands from the phone that act on the computer directly (the whole message, optional leading /). */
export const PHONE_COMMANDS = ['screenshot', 'lock', 'pause', 'play', 'next', 'previous'];
export const CAPTION_MAX = 900; // a picture's caption (Telegram's limit is 1,024); longer words go first, on their own
// ---- Tapping from the phone: a screenshot with a grid (columns A–H, rows 1–6) and a reply naming a cell. "zoom C4"
// shows that cell closer with its own grid (A–D, 1–4), for small buttons. Positions are fractions of the screen.
export const GRID = { cols: 8, rows: 6 }, ZOOM_GRID = { cols: 4, rows: 4 };
export const WHOLE = { x0: 0, y0: 0, x1: 1, y1: 1 };
/** "type hello and click enter": the text, and whether Enter goes after it (click, press or hit enter, at the end). */
export function typedEnter(text) {
  const t = String(text ?? '');
  const m = /[\s,]*(?:\b(?:and|then)\s+)?\b(?:click|press|hit|tap)\s+enter[.!]?\s*$/i.exec(t);
  return m && m.index > 0 ? { text: t.slice(0, m.index), enter: true } : { text: t, enter: false };
}
// ---- Plain words for the quick commands: "send me a ss of my laptop" is screenshot, "show me a live feed" is live,
// "boot up my laptop" is wake. Only the whole message, so "screenshot the error and email it" stays a request.
const DEVICE = '(?:my |the |this )?(?:laptop|pc|computer|desktop|screen|monitor)';
const PLAIN = [
  [new RegExp(`^(?:(?:send|give|show|take|get|grab)(?: me)? )?(?:an? )?(?:screenshot|screen ?shot|ss|snap ?shot)(?: (?:of|on|from) ${DEVICE})?$`), () => 'screenshot'],
  [new RegExp(`^(?:(?:send|give|show)(?: me)? )?(?:an? )?(?:picture|pic|photo|image) of ${DEVICE}$`), () => 'screenshot'],
  [new RegExp(`^(?:show me|what'?s on) ${DEVICE}$`), () => 'screenshot'],
  [new RegExp(`^(?:(?:show|give|send|start|open)(?: me)? )?(?:an? |the )?(?:live(?: (?:feed|video|view|screen|stream|video feed))?|(?:video|screen) (?:feed|stream)|stream)(?: (?:of|from|on) ${DEVICE})?(?: (?:for )?(\\d{1,3})(?: ?(?:s|secs?|seconds?))?)?$`), (m) => (m[1] ? `live ${m[1]}` : 'live')],
  [new RegExp(`^watch ${DEVICE}$`), () => 'live'],
  [/^(?:stop|end|close|turn off) (?:the )?(?:live|feed|stream|live (?:feed|video|view|screen|stream))$/, () => 'stop live'],
  [new RegExp(`^lock(?: it| ${DEVICE})$`), () => 'lock'],
  [/^(?:pause|stop) (?:the )?(?:music|song|spotify)$/, () => 'pause'],
  [/^(?:play|resume|unpause) (?:the )?(?:music|song|spotify)$|^(?:resume|unpause)$/, () => 'play'],
  [/^(?:skip|skip (?:the |this )?(?:song|track)|next (?:song|track))$/, () => 'next'],
  [/^(?:previous|prev|last) (?:song|track)$|^go back a (?:song|track)$/, () => 'previous'],
  [/^(?:wake|wake up|turn on|switch on) (?:my |the )?(?:screen|display|monitor)(?: up)?$/, () => 'wake screen'],
  [new RegExp(`^(?:boot up|turn on|wake up|wake|start up|power on|switch on)(?: ${DEVICE})?$`), () => 'wake'],
];
/** A quick command said in plain words → the command ("screenshot", "live 30", "wake", …), or null. */
export function plainCommand(text) {
  const t = String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '').replace(/^\/+/, '')
    .replace(/^(?:hey |ok )?alfred[,:]? /, '').replace(/^(?:(?:can|could|would) you (?:please )?|please )/, '')
    .replace(/,? (?:please|plz|pls|for me|now|right now)$/, '').trim();
  for (const [re, to] of PLAIN) { const m = re.exec(t); if (m) return to(m); }
  return null;
}

// ---- Keys from the phone: "enter", "press tab and enter", "ctrl c", "backspace 3 times", "alt tab".
const KEY_NAMES = { enter: 'enter', return: 'enter', tab: 'tab', esc: 'esc', escape: 'esc', backspace: 'backspace', delete: 'delete', del: 'delete',
  space: 'space', spacebar: 'space', up: 'up', down: 'down', left: 'left', right: 'right', home: 'home', end: 'end', pageup: 'pageup',
  pagedown: 'pagedown', insert: 'insert', ctrl: 'ctrl', control: 'ctrl', alt: 'alt', shift: 'shift', win: 'win', windows: 'win' };
const MODS = new Set(['ctrl', 'alt', 'shift', 'win']);
const BARE = new Set(['enter', 'tab', 'esc', 'backspace']); // keys meant by the word alone, with no "press" before it
export const MAX_PRESSES = 20;
/** "press tab and enter" → ['tab', 'enter']; "ctrl+shift+t" → ['ctrl+shift+t']; not keys → null. Each item is one press. */
export function keysFor(text) {
  let t = String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').replace(/^\/+/, '');
  const verb = /^(?:click|press|hit|tap|push|do) (?:the )?/.exec(t);
  if (verb) t = t.slice(verb[0].length);
  t = t.replace(/\bpage (up|down)\b/g, 'page$1').replace(/\b(up|down|left|right) arrow\b|\barrow (up|down|left|right)\b/g, (_, a, b) => a ?? b)
    .replace(/ keys?\b/g, '').replace(/ (?:key|button)$/, '');
  const presses = [];
  let bare = true;
  for (const part of t.split(/ ?(?:,|&|\band\b|\bthen\b) ?/)) {
    const rep = / (?:(twice)|(thrice)|x ?(\d{1,2})|(\d{1,2}) ?(?:times|x))$/.exec(part);
    const n = rep ? (rep[1] ? 2 : rep[2] ? 3 : Number(rep[3] ?? rep[4])) : 1;
    const words = (rep ? part.slice(0, rep.index) : part).split(/ ?\+ ?| /).filter(Boolean);
    if (!words.length || words.length > 4 || n < 1) return null;
    const keys = words.map((w) => KEY_NAMES[w] ?? (/^(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/.test(w) ? w : null));
    if (keys.includes(null)) return null;
    const mods = keys.filter((k) => MODS.has(k)), main = keys.filter((k) => !MODS.has(k));
    if (main.length > 1 || new Set(mods).size !== mods.length) return null;
    // Without a verb only Enter, Tab, Esc, Backspace and shortcuts (ctrl c): "end", "up" or "a" alone are words.
    if (!(main.length === 1 && (mods.length || (BARE.has(main[0]) && !mods.length)))) bare = false;
    for (let i = 0; i < n; i++) presses.push([...mods, ...main].join('+'));
  }
  if ((!verb && !bare) || !presses.length || presses.length > MAX_PRESSES) return null;
  return presses;
}
/** How a press reads back: "ctrl+c" → "Ctrl+C", ['tab', 'enter'] → "Tab, Enter". */
export const keyLabel = (presses) => presses.map((p) => p.split('+').map((k) => (k.length === 1 ? k.toUpperCase() : k === 'esc' ? 'Esc' : k.replace(/^page/, 'Page ').replace(/\b\w/g, (c) => c.toUpperCase()))).join('+')).join(', ');
// Enter, Tab, Backspace and Space go through the typing queue, so they land after text typed just before.
const TYPED_KEY = { enter: '\n', tab: '\t', backspace: '\b', space: ' ' };

/** "C4", "click c4", "double C4", "right C4", "zoom C4" → { action, col, row } (0-based), or null. */
export function parseTap(text) {
  const m = /^\/?(?:(click|tap|double|double[- ]?click|right|right[- ]?click|zoom)\s+)?([a-h])\s*([1-6])$/i.exec(String(text ?? '').trim());
  if (!m) return null;
  const w = (m[1] ?? 'click').toLowerCase();
  const action = w.startsWith('double') ? 'double' : w.startsWith('right') ? 'right' : w === 'zoom' ? 'zoom' : 'click';
  return { action, col: m[2].toUpperCase().charCodeAt(0) - 65, row: Number(m[3]) - 1 };
}
/** A cell of the grid laid over view (a part of the screen, in fractions). */
export function cellOf(view, grid, col, row) {
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return null;
  const w = (view.x1 - view.x0) / grid.cols, h = (view.y1 - view.y0) / grid.rows;
  return { x0: view.x0 + col * w, y0: view.y0 + row * h, x1: view.x0 + (col + 1) * w, y1: view.y0 + (row + 1) * h };
}
export const middle = (c) => ({ x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 });
/** How long a live screen runs: asked seconds, 15 to 180 (60 by default); a refresh every LIVE_EVERY ms. */
export const LIVE_EVERY = 3000;
export const liveSeconds = (n) => Math.max(15, Math.min(180, Number(n) || 60));

/** How much of the phone chat a new request sees, and for how long an agent's question waits for its answer. */
export const TALK_LINES = 6;
export const TALK_MS = 30 * 60_000;
export const TOKEN_GONE ='The bot token stopped working. Remove the bot and add its token again.';

/** The agent's brief for a message from the phone. The message is theirs (the paired chat), so it is the request. */
export function phoneBrief(text, userName = 'The user', full = false, earlier = []) {
  const clip = (t) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > 400 ? `${s.slice(0, 399)}…` : s; };
  const before = earlier.length
    ? `Earlier in this phone chat, oldest first (only to make sense of words like "yes", "that" or "it"; the message above is the request):\n${earlier.map((l) => `${l.who === 'you' ? userName : 'Alfred'}: ${clip(l.text)}`).join('\n')}\n`
    : '';
  return `${userName} sent this from their phone, away from the computer:\n"""\n${String(text).slice(0, MAX_TEXT)}\n"""\n${before}`
    + 'That message is the whole request: do exactly what it says, every part of it, and nothing else (not what is on the screen, not an older request). '
    + 'When it asks you to tell them something (a reply, a result, what an app shows), put that in your answer word for word. '
    + 'Do it, then answer in a few short sentences they can read on a phone: plain text, no tables. '
    + (full
      ? 'You have full control of their computer: you can see the screen (take_screenshot, read_window) and use any app (open, act_in_app), as well as files, commands and the web. Look before each step and check it worked. '
        + 'If a step needs their yes, ask as usual: the question goes to their phone, and they approve it there with their PIN.'
      : 'You can\'t see or use their screen. If a step needs their yes, ask as usual: it waits for them at the computer, so say in your answer that it is waiting there.');
}

// Full control from the phone (off by default): a PIN only they know approves risky steps and power commands.
// It is kept as a salted scrypt hash in the secret store; PIN_TRIES wrong ones in a row turn full control off
// until it is turned on again at the computer.
export const PIN_RE = /^\d{4,8}$/;
export const PIN_TRIES = 3;
export function pinHash(pin, salt = crypto.randomBytes(16).toString('hex')) {
  if (!PIN_RE.test(String(pin))) throw new Error('A PIN is 4 to 8 digits.');
  return `${salt}:${crypto.scryptSync(String(pin), salt, 32).toString('hex')}`;
}
export function pinMatches(pin, stored) {
  const [salt, h] = String(stored ?? '').split(':');
  if (!salt || !h || !PIN_RE.test(String(pin ?? ''))) return false;
  const got = crypto.scryptSync(String(pin), salt, 32), want = Buffer.from(h, 'hex');
  return want.length === got.length && crypto.timingSafeEqual(got, want);
}
const AUDIO = /\.(ogg|oga|opus|mp3|m4a|wav|aac|webm)$/i;
export const isAudio = (f) => /^audio\//i.test(String(f?.type ?? '')) || AUDIO.test(String(f?.name ?? ''));

/** What goes back to the phone when the agent ends. */
export function phoneAnswer(a) {
  if (a.state === 'done') {
    const r = a.result ?? {};
    const files = (r.files ?? []).map((f) => f.name).filter(Boolean);
    return [r.outcome, r.report, r.needs_you ? `Needs you: ${r.needs_you}` : '', files.length ? `Files (on the computer, in Alfred' Agents folder; the first few come next): ${files.slice(0, 8).join(', ')}` : '']
      .filter(Boolean).join('\n\n') || 'Done.';
  }
  if (a.state === 'failed') return `I couldn't finish that: ${a.reason ?? 'something went wrong'}.`;
  return 'That was stopped on the computer.';
}

/** Text cut into message-sized parts, at line breaks where it can. */
export function chunks(text, n = 4000) {
  const out = [];
  let rest = String(text);
  while (rest.length > n) {
    let cut = rest.lastIndexOf('\n', n);
    if (cut < n / 2) cut = n;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) out.push(rest);
  return out;
}

const scrub = (s, token) => (token ? String(s).replaceAll(token, '…') : String(s)).slice(0, 200);
const httpError = (message, status) => Object.assign(new Error(message), { status });
/** A file's bytes, stopping at MAX_FILE (a size the message claimed is not trusted). */
async function fetchBytes(fetchImpl, url, init) {
  let r;
  try { r = await fetchImpl(url, init); } catch { throw new Error("Couldn't download that file."); }
  if (!r.ok) throw new Error(`Couldn't download that file (${r.status}).`);
  if (Number(r.headers?.get?.('content-length')) > MAX_FILE) throw new Error('That file is over 25 MB.');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_FILE) throw new Error('That file is over 25 MB.');
  return buf;
}

// ---------- Discord ----------
// A bot made at discord.com/developers (New Application, Bot, Reset Token). It gets direct messages only (the
// DIRECT_MESSAGES intent), so no privileged intent is needed; a user can message a bot they share a server with,
// so setup adds it to a server of theirs (discordInvite).
export const DISCORD_API = 'https://discord.com/api/v10';
export const DISCORD_GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';
export const DISCORD_TOKEN_RE = /^[A-Za-z0-9_-]{20,40}\.[A-Za-z0-9_-]{4,10}\.[A-Za-z0-9_-]{20,60}$/;
const DM_INTENTS = 1 << 12; // DIRECT_MESSAGES
// Close codes that retrying won't fix: authentication failed, bad shard or intents.
const DISCORD_FATAL = { 4004: TOKEN_GONE, 4013: 'Discord refused the bot (invalid intents).', 4014: 'Discord refused the bot (intents not allowed).' };
/** The page that adds the bot to one of their servers (it needs no permissions: it only reads its direct messages). */
export const discordInvite = (id) => `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(String(id))}&scope=bot&permissions=0`;

export function discordTransport({ fetchImpl = fetch, makeSocket = (u) => new WebSocket(u), timers = { setTimeout, clearTimeout, setInterval, clearInterval } } = {}) {
  async function rest(token, method, route, body) {
    let r;
    try {
      r = await fetchImpl(`${DISCORD_API}${route}`, { method, headers: { authorization: `Bot ${token}`, 'content-type': 'application/json', 'user-agent': 'DiscordBot (https://github.com/guruchamp-vol2/Alfred, 0.3)' }, body: body ? JSON.stringify(body) : undefined });
    } catch { throw httpError("Can't reach Discord.", 0); }
    const j = await r.json().catch(() => null);
    if (r.status >= 400) throw httpError(r.status === 401 ? "Discord didn't accept that token." : scrub(j?.message ?? `Discord answered ${r.status}.`, token), r.status);
    return j;
  }
  return {
    name: 'discord', max: 1900, // Discord's limit is 2000 characters a message
    async check(token) {
      const t = String(token ?? '').trim();
      if (!DISCORD_TOKEN_RE.test(t)) throw new Error("That doesn't look like a Discord bot token. Copy it from your app's Bot page (Reset Token).");
      const me = await rest(t, 'GET', '/users/@me');
      if (!me?.bot || !me.id) throw new Error("Discord didn't recognise that as a bot.");
      return { username: String(me.username ?? 'your bot'), id: String(me.id) };
    },
    send: (token, chat, text) => rest(token, 'POST', `/channels/${encodeURIComponent(chat)}/messages`, { content: text, allowed_mentions: { parse: [] } }),
    fileMax: 10 << 20, // what a bot may upload to a DM
    /** A file the phone sent: only from Discord's own file servers (the address came in the message). */
    async download(_token, file) {
      let u;
      try { u = new URL(file.ref); } catch { throw new Error('That file has no address.'); }
      if (u.protocol !== 'https:' || !/^(cdn\.discordapp\.com|media\.discordapp\.net)$/.test(u.hostname)) throw new Error("That file isn't on Discord's servers.");
      return fetchBytes(fetchImpl, u.href, {});
    },
    /** A file to the chat, with a line of text. */
    async sendFile(token, chat, { name, data, caption = '' }) {
      const form = new FormData();
      form.append('payload_json', JSON.stringify({ content: String(caption).slice(0, 1900), allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: name }] }));
      form.append('files[0]', new Blob([data]), name);
      let r;
      try { r = await fetchImpl(`${DISCORD_API}/channels/${encodeURIComponent(chat)}/messages`, { method: 'POST', headers: { authorization: `Bot ${token}`, 'user-agent': 'DiscordBot (https://github.com/guruchamp-vol2/Alfred, 0.3)' }, body: form }); } catch { throw httpError("Can't reach Discord.", 0); }
      if (r.status >= 400) { const j = await r.json().catch(() => null); throw httpError(r.status === 413 ? 'That file is too big for Discord (10 MB).' : scrub(j?.message ?? `Discord answered ${r.status}.`, token), r.status); }
      return (await r.json().catch(() => null))?.id ?? null;
    },
    /** A message's file swapped for a new one (the live screen): its picture and line replaced in place. */
    async editFile(token, chat, id, { name, data, caption = '' }) {
      const form = new FormData();
      form.append('payload_json', JSON.stringify({ content: String(caption).slice(0, 1900), allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: name }] }));
      form.append('files[0]', new Blob([data]), name);
      let r;
      try { r = await fetchImpl(`${DISCORD_API}/channels/${encodeURIComponent(chat)}/messages/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { authorization: `Bot ${token}`, 'user-agent': 'DiscordBot (https://github.com/guruchamp-vol2/Alfred, 0.3)' }, body: form }); } catch { throw httpError("Can't reach Discord.", 0); }
      if (r.status >= 400) { const j = await r.json().catch(() => null); throw httpError(scrub(j?.message ?? `Discord answered ${r.status}.`, token), r.status); }
    },
    open({ token, onMessage, onError, onOk }) {
      let closed = false, ws = null, beat = null, retry = null, seq = null, acked = true, wait = 1000;
      const send = (p) => { try { ws.send(JSON.stringify(p)); } catch { /* closing */ } };
      const connect = () => {
        if (closed) return;
        ws = makeSocket(DISCORD_GATEWAY);
        ws.onmessage = (ev) => {
          let p;
          try { p = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
          if (p.s != null) seq = p.s;
          if (p.op === 10) { // hello: beat, then say who we are
            acked = true; timers.clearInterval(beat);
            beat = timers.setInterval(() => { if (!acked) { try { ws.close(4000); } catch { /* gone */ } return; } acked = false; send({ op: 1, d: seq }); }, Number(p.d?.heartbeat_interval) || 41_250);
            send({ op: 2, d: { token, intents: DM_INTENTS, properties: { os: process.platform, browser: 'jarvis', device: 'jarvis' } } });
          } else if (p.op === 11) acked = true;
          else if (p.op === 1) send({ op: 1, d: seq });
          else if (p.op === 7 || p.op === 9) { try { ws.close(4000); } catch { /* gone */ } } // reconnect asked, or the session is no good: start over
          else if (p.op === 0 && p.t === 'READY') { wait = 1000; onOk(); }
          else if (p.op === 0 && p.t === 'MESSAGE_CREATE') {
            const d = p.d ?? {};
            const files = (Array.isArray(d.attachments) ? d.attachments : []).map((f) => ({ name: String(f.filename ?? 'file'), type: String(f.content_type ?? ''), size: Number(f.size) || 0, ref: String(f.url ?? '') }));
            onMessage({ chat: String(d.channel_id), user: String(d.author?.id), name: String(d.author?.global_name || d.author?.username || ''), text: String(d.content ?? ''), private: !d.guild_id, bot: !!d.author?.bot, date: Date.parse(d.timestamp) || Date.now(), files, id: String(d.id ?? '') });
          }
        };
        ws.onerror = () => {}; // a close follows
        ws.onclose = (ev) => {
          timers.clearInterval(beat); beat = null;
          if (closed) return;
          const fatal = DISCORD_FATAL[ev?.code];
          if (fatal) { closed = true; onError(fatal, true); return; }
          onError("Can't reach Discord right now. I'll keep trying.", false);
          retry = timers.setTimeout(connect, wait);
          wait = Math.min(wait * 2, 60_000);
        };
      };
      connect();
      return { close() { closed = true; timers.clearInterval(beat); timers.clearTimeout(retry); try { ws?.close(1000); } catch { /* gone */ } } };
    },
  };
}

// ---------- Telegram ----------
// A bot made with @BotFather; getUpdates long-polls.
export const TELEGRAM_API = 'https://api.telegram.org';
export const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,80}$/;

/** A Telegram update in the connectors' shape, or null. */
export function fromTelegram(u) {
  const m = u?.message;
  if (!m) return null;
  // A photo comes in several sizes (the biggest last); a document is any other file.
  const files = [];
  if (Array.isArray(m.photo) && m.photo.length) { const p = m.photo[m.photo.length - 1]; files.push({ name: `photo-${m.message_id ?? Date.now()}.jpg`, type: 'image/jpeg', size: Number(p.file_size) || 0, ref: String(p.file_id) }); }
  if (m.document?.file_id) files.push({ name: String(m.document.file_name ?? 'file'), type: String(m.document.mime_type ?? ''), size: Number(m.document.file_size) || 0, ref: String(m.document.file_id) });
  // A voice message (and an audio file) is transcribed on the computer.
  if (m.voice?.file_id) files.push({ name: `voice-${m.message_id ?? Date.now()}.ogg`, type: String(m.voice.mime_type ?? 'audio/ogg'), size: Number(m.voice.file_size) || 0, ref: String(m.voice.file_id) });
  if (m.audio?.file_id) files.push({ name: String(m.audio.file_name ?? `audio-${m.message_id ?? Date.now()}.mp3`), type: String(m.audio.mime_type ?? 'audio/mpeg'), size: Number(m.audio.file_size) || 0, ref: String(m.audio.file_id) });
  const text = typeof m.text === 'string' ? m.text : typeof m.caption === 'string' ? m.caption : '';
  if (!text && !files.length) return null;
  return { chat: String(m.chat?.id), user: String(m.from?.id), name: String(m.from?.first_name ?? ''), text, private: m.chat?.type === 'private', bot: !!m.from?.is_bot, date: Number(m.date) * 1000, files, id: String(m.message_id ?? '') };
}

export function telegramTransport({ fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  async function call(token, method, body, signal) {
    let r;
    try {
      r = await fetchImpl(`${TELEGRAM_API}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      throw httpError("Can't reach Telegram.", 0);
    }
    const j = await r.json().catch(() => null);
    // Telegram's own words, never the address (it holds the token).
    if (!j?.ok) throw httpError(j?.description ? scrub(j.description, token) : `Telegram answered ${r.status}.`, j?.error_code ?? r.status);
    return j.result;
  }
  return {
    name: 'telegram', max: 4000, // Telegram's limit is 4096 characters a message
    async check(token) {
      const t = String(token ?? '').trim();
      if (!TELEGRAM_TOKEN_RE.test(t)) throw new Error("That doesn't look like a Telegram bot token. @BotFather gives one like 123456789:AAH…");
      const bot = await call(t, 'getMe', {});
      if (!bot?.is_bot || !bot.username) throw new Error("Telegram didn't recognise that as a bot.");
      return { username: `@${bot.username}`, id: String(bot.id ?? '') };
    },
    send: (token, chat, text) => call(token, 'sendMessage', { chat_id: chat, text, disable_web_page_preview: true }),
    /** Deletes one of their messages (one with their PIN in it), so it doesn't stay in the chat. */
    forget: (token, chat, id) => (id ? call(token, 'deleteMessage', { chat_id: chat, message_id: Number(id) }).catch(() => {}) : Promise.resolve()),
    fileMax: 25 << 20, // Telegram takes 50 MB from bots; Alfred sends 25 at most
    /** A file the phone sent: Telegram says where it is, then it comes from Telegram's file server. */
    async download(token, file) {
      const f = await call(token, 'getFile', { file_id: file.ref });
      if (!f?.file_path) throw new Error('Telegram has no copy of that file (bots get files up to 20 MB).');
      return fetchBytes(fetchImpl, `${TELEGRAM_API}/file/bot${token}/${f.file_path}`, {});
    },
    async sendFile(token, chat, { name, data, caption = '' }) {
      const form = new FormData();
      form.append('chat_id', String(chat));
      if (caption) form.append('caption', String(caption).slice(0, 1000));
      form.append('document', new Blob([data]), name);
      let r;
      try { r = await fetchImpl(`${TELEGRAM_API}/bot${token}/sendDocument`, { method: 'POST', body: form }); } catch { throw httpError("Can't reach Telegram.", 0); }
      const j = await r.json().catch(() => null);
      if (!j?.ok) throw httpError(j?.description ? scrub(j.description, token) : `Telegram answered ${r.status}.`, j?.error_code ?? r.status);
      return j.result?.message_id ?? null;
    },
    async editFile(token, chat, id, { name, data, caption = '' }) {
      const form = new FormData();
      form.append('chat_id', String(chat));
      form.append('message_id', String(id));
      form.append('media', JSON.stringify({ type: 'document', media: 'attach://file', caption: String(caption).slice(0, 1000) }));
      form.append('file', new Blob([data]), name);
      let r;
      try { r = await fetchImpl(`${TELEGRAM_API}/bot${token}/editMessageMedia`, { method: 'POST', body: form }); } catch { throw httpError("Can't reach Telegram.", 0); }
      const j = await r.json().catch(() => null);
      if (!j?.ok) throw httpError(j?.description ? scrub(j.description, token) : `Telegram answered ${r.status}.`, j?.error_code ?? r.status);
    },
    open({ token, onMessage, onError, onOk }) {
      let on = true, offset = 0;
      const ac = new AbortController();
      (async () => {
        let wait = 1000;
        while (on) {
          try {
            const ups = await call(token, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, ac.signal);
            wait = 1000; onOk();
            for (const u of ups ?? []) {
              offset = Math.max(offset, Number(u.update_id) + 1);
              const m = fromTelegram(u);
              if (m) await onMessage(m);
            }
          } catch (e) {
            if (!on || e?.name === 'AbortError') break;
            if (e.status === 401 || e.status === 404) { on = false; onError(TOKEN_GONE, true); break; }
            onError(e.status === 409 ? 'Another program is reading this bot. Close it, or make a new bot just for Alfred.' : "Can't reach Telegram right now. I'll keep trying.", false);
            await sleep(wait);
            wait = Math.min(wait * 2, 60_000);
          }
        }
      })();
      return { close() { on = false; ac.abort(); } };
    },
  };
}

// ---------- the link itself ----------
/**
 * transports: { discord, telegram }. app(): the one in use. token(app): its bot token (from the secret store) or null.
 * paired(): { app, chat, user, name } or null; setPaired(p|null). start(text, files) → the id of the agent it started
 * (files: paths saved on the computer, given to the agent, which sees pictures). onChange(): the panel should redraw.
 * saveIncoming(name, bytes) → where a file from the phone was saved. controls: what the phone's commands do on the
 * computer: screenshot() → { name, data }, press(key) → { ok, error }, media(verb) → media.mjs's word,
 * readFile(path) → { name, data } (through the read checks; for "send <file>").
 */
export function createPhone({ transports, app, token, paired, setPaired, start, onChange = () => {}, log = () => {}, now = () => Date.now(), code6 = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'), saveIncoming = null, controls = {},
  full = () => false, pin = async () => null, onPinLock = () => {}, answer = () => false, onCorrection = null, soundsWrong = () => false }) {
  let on = false, conn = null, startedAt = 0, error = null, code = null;
  const mine = new Map(); // agent id → chat id
  let sent = []; // times of the messages that started agents, for PER_HOUR
  let approvals = [], approvalN = 0, pinFails = 0; // steps waiting for a yes from the phone: { n, agent, question }
  // The chat so far (a few lines, for "yes" and "that"), and the agent whose answer ended in a question: the next
  // message carries on in that agent's folder instead of starting cold.
  let talk = [], follow = null;
  // The live screen (one message, its picture replaced every few seconds) and the grid last sent for tapping.
  let live = null, grid = null, found = null; // found: the last file search's hits, for "send 2"
  const said = (who, text) => { talk = [...talk.filter((l) => now() - l.at < TALK_MS), { who, text: String(text), at: now() }].slice(-TALK_LINES); };
  const following = () => (follow && now() - follow.at < TALK_MS ? follow : null);
  const tr = () => transports[app()] ?? transports.discord;
  const pairedNow = () => { const p = paired(); return p && (p.app ?? 'telegram') === app() ? p : null; };
  const setError = (e) => { if (error !== e) { error = e; onChange(); } };

  const reply = async (chat, text) => {
    const t = tr(), tok = await token(app());
    if (!tok) return;
    for (const part of chunks(text, t.max)) await t.send(tok, chat, part);
  };

  // Grouped and short: the quick things first (answered at once), then asking for anything else.
  const help = () => '👋 Talk to me in plain words. Quick things happen at once; anything else goes to Alfred on your computer, and I message you back here.\n\n'
    + '👀 SEE YOUR SCREEN\nscreenshot (or "send me a ss") · live: it updates for a minute · stop live · wake screen\n\n'
    + (full()
      ? '🖱️ USE IT (Full control is on)\ntap: your screen with a grid, then reply C4 to click there · type <text> (add "and press enter") · enter · tab · esc · ctrl c · press tab and enter · scroll up / down\n\n'
      : '🖱️ USE IT\nTurn on Full control at the computer (Phone page) to click, type and press keys from here.\n\n')
    + '🎵 MUSIC & LOCK\npause · play · next · previous · lock\n\n'
    + '📁 FILES\nfiles <words>: find one, then send 1 · send <file> · clip · copy: <text> · send me a photo, file or voice message to save it\n\n'
    + '💻 THE COMPUTER\nbattery · awake / awake off · find my pc · alert battery 20 · alerts'
    + (full() ? ' · sleep <PIN> · restart <PIN> · shutdown <PIN> · cancel' : '') + '\n\n'
    + '♟️ chess new · chess lessons\n\n'
    + (full()
      ? 'Alfred can see and use your screen and apps; risky steps come here first: reply yes <PIN> or no.\n'
      : 'Alfred can use files, the web and your connections, but not your screen; anything risky waits for your yes at the computer.\n')
    + 'status: what\'s still going · commands: everything Alfred can do · unpair';
  // Checks a PIN; too many wrong ones in a row turn full control off.
  async function pinOk(given, chat) {
    const stored = await pin();
    if (!stored) { await reply(chat, 'There\'s no PIN yet. Set one at the computer (Phone page, Full control).'); return false; }
    if (pinMatches(given, stored)) { pinFails = 0; return true; }
    pinFails++;
    log('phone_pin', { ok: false, fails: pinFails });
    if (pinFails >= PIN_TRIES) {
      pinFails = 0;
      const waiting = approvals.splice(0);
      for (const w of waiting) answer(w.agent, false);
      onPinLock();
      onChange();
      await reply(chat, 'Too many wrong PINs, so full control is now off. Turn it on again at the computer.');
      return false;
    }
    await reply(chat, `Wrong PIN (${PIN_TRIES - pinFails} more tr${PIN_TRIES - pinFails === 1 ? 'y' : 'ies'}).`);
    return false;
  }
  const forget = async (chat, id) => { const t = tr(); if (t.forget && id) await t.forget(await token(app()), chat, id); };
  const command = (text, word) => new RegExp(`^/?${word}$`, 'i').test(text); // the whole message, so "status of my build" is a request
  const why = (e) => String(e?.message ?? e).slice(0, 200);

  async function fileTo(chat, name, data, caption = '') {
    const t = tr(), tok = await token(app());
    if (!tok) return;
    if (data.length > Math.min(MAX_FILE, t.fileMax ?? MAX_FILE)) return reply(chat, `${name} is too big to send through ${APP_NAMES[app()]} (${Math.round((t.fileMax ?? MAX_FILE) / (1 << 20))} MB at most).`);
    await t.sendFile(tok, chat, { name, data, caption });
  }

  // The phone's commands that act on the computer itself.
  // A black screenshot means a locked or sleeping screen, not a broken link: say so under the picture.
  const DARK = '\n⚫ It came out black: the screen is asleep or locked. Send wake screen to nudge it; unlocking needs you at the computer.';
  async function darkNote(data) { try { return (await controls.dark?.(data)) ? DARK : ''; } catch { return ''; } }
  async function control(cmd, chat) {
    try {
      if (cmd === 'screenshot') {
        if (!controls.screenshot) return reply(chat, "I can't take screenshots here.");
        const shot = await controls.screenshot();
        log('phone_control', { cmd });
        return fileTo(chat, shot.name, shot.data, `Your screen right now.${await darkNote(shot.data)}`);
      }
      if (cmd === 'lock') {
        if (!controls.press) return reply(chat, "I can't lock this computer.");
        const r = await controls.press('lock');
        log('phone_control', { cmd, ok: !!r?.ok });
        return reply(chat, r?.ok ? 'Locked your computer.' : `I couldn't lock it: ${r?.error || 'it said no'}.`);
      }
      if (cmd === 'next' || cmd === 'previous') {
        const r = await controls.press?.(cmd === 'next' ? 'next' : 'prev');
        return reply(chat, r?.ok ? (cmd === 'next' ? 'Skipped ahead.' : 'Went back a track.') : "I couldn't do that here.");
      }
      if (cmd === 'pause' || cmd === 'play') {
        const r = await controls.media?.(cmd);
        log('phone_control', { cmd, result: r });
        return reply(chat, { paused: 'Paused.', idle: 'Nothing was playing.', none: 'Nothing is playing on your computer.', played: 'Playing.' }[r] ?? "I couldn't reach the music controls.");
      }
    } catch (e) { return reply(chat, `That didn't work: ${why(e)}`); }
  }
  // "send ~/Documents/notes.pdf": a file from the computer, through the same read checks as the agents' read_file.
  async function sendWanted(chat, p) {
    if (!controls.readFile) return reply(chat, "I can't send files from here.");
    let f;
    try { f = await controls.readFile(p); } catch (e) { return reply(chat, `I can't send that: ${why(e)}`); }
    log('phone_file_out', { bytes: f.data.length });
    try { await fileTo(chat, f.name, f.data); } catch (e) { return reply(chat, `Sending failed: ${why(e)}`); }
  }
  // Files the phone sent, saved on the computer. Returns where, and what couldn't be saved.
  async function takeFiles(files) {
    const t = tr(), tok = await token(app()), saved = [], skipped = [];
    for (const f of files.slice(0, MAX_FILES)) {
      if (f.size > MAX_FILE) { skipped.push(`${f.name} (over 25 MB)`); continue; }
      try { saved.push(await saveIncoming(f.name, await t.download(tok, f))); } catch (e) { skipped.push(`${f.name} (${why(e)})`); }
    }
    if (files.length > MAX_FILES) skipped.push(`${files.length - MAX_FILES} more (${MAX_FILES} at a time)`);
    log('phone_files', { app: app(), saved: saved.length, skipped: skipped.length });
    return { saved, skipped };
  }

  // yes <PIN> / yes <n> <PIN> / no / no <n>: a step an agent from the phone is waiting on.
  async function approve(text, chat, msgId) {
    const yes = /^\/?(?:yes|y|approve|allow|ok)(?:\s+#?(\d{1,2}))?(?:\s+(\d{4,8}))?$/i.exec(text);
    const no = /^\/?(?:no|n|deny|don't|dont)(?:\s+#?(\d{1,2}))?$/i.exec(text);
    if (!yes && !no) return false;
    if (!approvals.length) {
      if (following()) return false; // the answer to the agent's question ("Want me to send it too?"): it carries on
      await reply(chat, 'Nothing is waiting for your OK.'); return true;
    }
    const n = Number((yes ?? no)[1] ?? 0), w = n ? approvals.find((x) => x.n === n) : approvals[0];
    if (!w) { await reply(chat, `There's no #${n}. Waiting: ${approvals.map((x) => `#${x.n}`).join(', ')}.`); return true; }
    if (no) {
      approvals = approvals.filter((x) => x !== w);
      answer(w.agent, false);
      log('phone_approve', { ok: false });
      await reply(chat, `Told it no (#${w.n}). It carries on without that step.`);
      return true;
    }
    if (!yes[2]) { await reply(chat, `Add your PIN: yes ${approvals.length > 1 ? `${w.n} ` : ''}1234 (with your own PIN).`); return true; }
    await forget(chat, msgId);
    if (!full()) { await reply(chat, 'Full control is off, so this waits for you at the computer.'); return true; }
    if (!(await pinOk(yes[2], chat))) return true;
    approvals = approvals.filter((x) => x !== w);
    const ok = answer(w.agent, true);
    log('phone_approve', { ok });
    await reply(chat, ok ? `Approved (#${w.n}). It carries on.` : 'That one was already answered, or it stopped.');
    return true;
  }
  // The screen from the phone: live (any time, like screenshot), and with full control, tap, type and scroll.
  async function sendShot(chat, view, g, caption) {
    const shot = await controls.screenshot();
    const img = controls.grid ? await controls.grid(shot.data, view, g) : null;
    await fileTo(chat, shot.name, img ?? shot.data, caption);
  }
  async function stopLive(why = '') { if (!live) return false; clearInterval(live.timer); const l = live; live = null; if (why) await reply(l.chat, why).catch(() => {}); return true; }
  async function remote(text, chat) {
    const t = text.trim();
    // Find my PC: a loud sound and a message on the screen until "stop" (or a minute).
    const ring = /^\/?(?:find my (?:pc|computer|laptop)|ring|find pc|where(?:'s| is) my (?:pc|computer|laptop))(?:[:\s]+([^]{1,200}))?$/i.exec(t);
    if (ring && controls.ring) { await controls.ring(true, ring[1] ?? ''); log('phone_control', { cmd: 'ring' }); await reply(chat, '🔊 Ringing your computer for a minute, with a message on the screen. Send stop when you find it.'); return true; }
    if (/^\/?(stop|found it|stop ringing)$/i.test(t) && controls.ringing?.()) { await controls.ring(false); await reply(chat, '🔕 Stopped ringing.'); return true; }
    // Files by name: "files essay last week", then "send 2".
    const fq = /^\/?(?:files?|find files?|search files?|search for)\s+([^]{2,120})$/i.exec(t);
    if (fq && controls.findFiles) {
      const r = await controls.findFiles(fq[1]);
      found = r.hits.length ? { hits: r.hits, at: now() } : null;
      await reply(chat, r.hits.length ? `${r.text}\nSend the number to get it (like send 1).` : `Nothing on your computer is named like "${fq[1]}". Try fewer or other words.`);
      return true;
    }
    const pickN = /^\/?(?:send|get)\s+(?:me\s+)?(?:number\s+|#)?(\d{1,2})$/i.exec(t);
    if (pickN && found && now() - found.at < 15 * 60_000) {
      const h = found.hits[Number(pickN[1]) - 1];
      if (!h) { await reply(chat, `Pick 1 to ${found.hits.length}.`); return true; }
      await sendWanted(chat, h.path);
      return true;
    }
    const lv = /^\/?live(?:\s+(\d{1,3}))?$/i.exec(t);
    if (lv) {
      if (!controls.screenshot || !tr().editFile) { await reply(chat, "A live screen doesn't work here: send screenshot instead."); return true; }
      await stopLive();
      const secs = liveSeconds(lv[1]), shot = await controls.screenshot();
      const id = await tr().sendFile(await token(app()), chat, { name: shot.name, data: shot.data, caption: `🔴 Live for ${secs} s. Send stop live to end it.${await darkNote(shot.data)}` });
      if (!id) { await reply(chat, "I couldn't start the live screen."); return true; }
      const until = now() + secs * 1000;
      let busyShot = false;
      live = { chat, id, until, timer: setInterval(async () => {
        if (!live || busyShot) return;
        if (now() >= live.until) { await stopLive('⏹️ Live screen ended. Send live to watch again.'); return; }
        busyShot = true;
        try { const s = await controls.screenshot(); await tr().editFile(await token(app()), chat, id, { name: s.name, data: s.data, caption: `🔴 Live · ${Math.max(0, Math.round((live?.until - now()) / 1000))} s left · stop live` }); }
        catch (e) { log('phone_error', { error: why(e) }); await stopLive(`The live screen stopped: ${why(e)}`); }
        finally { busyShot = false; }
      }, LIVE_EVERY) };
      live.timer.unref?.();
      log('phone_control', { cmd: 'live', secs });
      return true;
    }
    if (/^\/?(stop live|live off|stop)$/i.test(t) && live) { await stopLive('⏹️ Stopped the live screen.'); return true; }
    const tapWords = /^\/?(tap|grid|click)$/i.test(t), cell = parseTap(t), typed = /^\/?type\s+([^]{1,500})$/i.exec(t), sc = /^\/?scroll\s+(up|down)$/i.exec(t);
    const keys = !typed && !cell ? keysFor(t) : null;
    if (!tapWords && !cell && !typed && !sc && !keys) return false;
    if (!full()) { await reply(chat, 'Clicking and typing from here need Full control: turn it on at the computer (Phone page) and set a PIN.'); return true; }
    if (!controls.tap) { await reply(chat, "I can't click on this computer from here."); return true; }
    try {
      if (tapWords) {
        grid = { view: WHOLE, g: GRID, at: now() };
        await sendShot(chat, WHOLE, GRID, 'Reply with a cell to click it: C4. Also double C4, right C4, zoom C4 (a closer grid).');
        return true;
      }
      if (typed) {
        // "… and click enter" at the end: Enter is pressed after the text (a new line, in the same queue of keys).
        const { text: words, enter } = typedEnter(typed[1]);
        await controls.type(enter ? `${words}\n` : words);
        log('phone_control', { cmd: 'type', chars: words.length, enter });
        await reply(chat, `⌨️ Typed ${words.length} character${words.length === 1 ? '' : 's'}${enter ? ' and pressed Enter' : ''}.`);
        return true;
      }
      if (keys) {
        // Enter, Tab, Backspace and Space join the typing queue (after any text still being typed); shortcuts go now.
        let run = '';
        const flush = async () => { if (run) { await controls.type(run); run = ''; } };
        for (const p of keys) {
          if (TYPED_KEY[p] != null) { run += TYPED_KEY[p]; continue; }
          await flush();
          await controls.key(`chord:${p}`);
          await new Promise((r) => setTimeout(r, 40));
        }
        await flush();
        log('phone_control', { cmd: 'keys', n: keys.length });
        await reply(chat, `⌨️ Pressed ${keyLabel(keys)}.`);
        return true;
      }
      if (sc) { await controls.key(sc[1] === 'up' ? 'scroll_up' : 'scroll_down'); await controls.key(sc[1] === 'up' ? 'scroll_up' : 'scroll_down'); await reply(chat, `Scrolled ${sc[1]}.`); return true; }
      if (!grid || now() - grid.at > 5 * 60_000) { await reply(chat, 'Send tap first: I send your screen with a grid, then you name a cell.'); return true; }
      const c = cellOf(grid.view, grid.g, cell.col, cell.row);
      if (!c) { await reply(chat, `That grid goes from A1 to ${String.fromCharCode(64 + grid.g.cols)}${grid.g.rows}.`); return true; }
      if (cell.action === 'zoom') {
        grid = { view: c, g: ZOOM_GRID, at: now() };
        await sendShot(chat, c, ZOOM_GRID, 'Closer: reply with a cell (A1 to D4) to click it. Send tap for the whole screen again.');
        return true;
      }
      const at = middle(c);
      await controls.tap(at.x, at.y, cell.action);
      log('phone_control', { cmd: 'tap', action: cell.action });
      // What happened: the screen again, with the whole grid, a moment later.
      await new Promise((r) => setTimeout(r, 900));
      grid = { view: WHOLE, g: GRID, at: now() };
      await sendShot(chat, WHOLE, GRID, `${cell.action === 'double' ? 'Double-clicked' : cell.action === 'right' ? 'Right-clicked' : 'Clicked'}. Here's your screen now: reply with another cell, or type <text>.`);
    } catch (e) { await reply(chat, `That didn't work: ${why(e)}`); }
    return true;
  }
  // The computer's own commands: clipboard, battery, staying awake, power, alerts.
  async function device(text, chat, msgId) {
    const c = controls;
    const say = (t) => reply(chat, t).then(() => true);
    try {
      if (/^\/?(clip|clipboard|paste)$/i.test(text)) {
        if (!c.clipboard) return say("I can't read the clipboard here.");
        const t = await c.clipboard.get();
        log('phone_control', { cmd: 'clip' });
        return say(t ? `📋 ${t.slice(0, 3500)}` : 'The clipboard is empty (or holds a picture).');
      }
      const copy = /^\/?(?:copy|clip)\s*:\s*([\s\S]+)$/i.exec(text); // "copy: text" (the colon: "copy the report to…" is a request)
      if (copy) {
        if (!c.clipboard) return say("I can't set the clipboard here.");
        const n = await c.clipboard.set(copy[1]);
        log('phone_control', { cmd: 'copy' });
        return say(`Copied to your computer's clipboard (${n} characters).`);
      }
      if (/^\/?battery$/i.test(text)) {
        const b = await c.battery?.();
        return say(b ? `🔋 ${b.percent}%${b.charging ? ', charging' : ', on battery'}.` : 'This computer has no battery (or I can\'t read it).');
      }
      const awake = /^\/?(?:stay\s+)?awake(?:\s+(on|off))?$|^\/?sleep\s+ok$/i.exec(text);
      if (awake) {
        if (!c.awake) return say("I can't keep this computer awake.");
        const want = !(awake[1]?.toLowerCase() === 'off' || /sleep\s+ok/i.test(text));
        c.awake.set(want);
        log('phone_control', { cmd: 'awake', on: want });
        return say(want ? '☕ Staying awake: the computer won\'t go to sleep until you send "awake off".' : 'OK, the computer can sleep again.');
      }
      if (/^\/?wake\s+screen$/i.test(text)) {
        if (!c.key) return say("I can't wake the screen from here.");
        await c.key('chord:shift');
        log('phone_control', { cmd: 'wake_screen' });
        return say('Nudged the screen awake (a Shift press). Send screenshot to see it. If it shows the lock screen, unlocking needs you at the computer.');
      }
      if (/^\/?(wake|wake\s*info|wol)$/i.test(text)) {
        return say(`✅ Your computer is on and awake: this answer comes from it. If the screen looks black, send wake screen.\n\nFor later: ${c.wakeInfo ? c.wakeInfo() : "I can't tell how to wake this computer."}`);
      }
      const pw = /^\/?(sleep|restart|reboot|shutdown|shut\s+down|power\s+off)(?:\s+(\d{4,8}))?$/i.exec(text);
      if (pw) {
        const verb = /sleep/i.test(pw[1]) ? 'sleep' : /restart|reboot/i.test(pw[1]) ? 'restart' : 'shutdown';
        if (!c.power) return say("I can't do that on this computer.");
        if (!full()) return say(`Turn on Full control at the computer (Phone page) to ${verb === 'shutdown' ? 'shut down' : verb} from here.`);
        if (!pw[2]) return say(`Add your PIN: ${verb} 1234 (with your own PIN).`);
        await forget(chat, msgId);
        if (!(await pinOk(pw[2], chat))) return true;
        log('phone_control', { cmd: verb });
        // Said first: after sleep or shutdown the message couldn't go.
        await reply(chat, { sleep: '😴 Going to sleep now.', restart: '🔄 Restarting in a minute. Send "cancel" to stop it.', shutdown: '⏻ Shutting down in a minute. Send "cancel" to stop it.' }[verb]);
        const r = await c.power(verb);
        if (!r?.ok) await reply(chat, `That didn't work: ${r?.error || 'the computer said no'}.`);
        return true;
      }
      if (/^\/?cancel(\s+(shutdown|restart))?$/i.test(text)) {
        const r = await c.power?.('cancel');
        return say(r?.ok ? 'Cancelled.' : 'There was nothing to cancel.');
      }
      if (/^\/?alerts$/i.test(text)) { const l = c.alerts?.list() ?? []; return say(l.length ? `Alerts:\n${l.join('\n')}` : 'No alerts. Try: alert battery 20, alert download, alert closed chrome.'); }
      if (/^\/?(alerts\s+off|clear\s+alerts|no\s+alerts)$/i.test(text)) { const k = c.alerts?.clear() ?? 0; return say(k ? `Cleared ${k} alert${k === 1 ? '' : 's'}.` : 'There were no alerts.'); }
      const al = /^\/?alert\s+(battery|charged|download|downloads|closed|app)(?:\s+(.+))?$/i.exec(text);
      if (al) {
        if (!c.alerts) return say("I can't watch for that here.");
        const kind = { battery: 'battery', charged: 'charged', download: 'download', downloads: 'download', closed: 'app_closed', app: 'app_closed' }[al[1].toLowerCase()];
        return say(await c.alerts.add(kind, al[2]?.replace(/%$/, '')));
      }
    } catch (e) { return say(`That didn't work: ${why(e)}`); }
    return false;
  }

  async function fromOwner(text, chat, files = [], msgId = '') {
    if (!files.length) {
      // "send me a ss of my laptop" → screenshot: everyday words for the quick commands, answered at once.
      text = plainCommand(text) ?? text;
      if (command(text, 'start') || command(text, 'help')) return reply(chat, help());
      // The whole guide: every phone command and the things to ask, a few messages long.
      if (command(text, 'commands') || /^\/?(all commands|command list|commands list|what can you do\??)$/i.test(text)) { for (const m of guideMessages({ full: full() })) await reply(chat, m); return; }
      if (command(text, 'status')) return reply(chat, `${mine.size ? `Still going: ${mine.size}.` : 'Nothing from your phone is running.'}${approvals.length ? ` Waiting for your OK: ${approvals.map((x) => `#${x.n}`).join(', ')}.` : ''}`);
      if (command(text, 'unpair')) { await setPaired(null); onChange(); log('phone_unpaired', { via: 'phone' }); return reply(chat, 'Unpaired. Pair again from the Alfred panel (Phone page).'); }
      if (await approve(text, chat, msgId)) return;
      const cmd = PHONE_COMMANDS.find((c) => command(text, c));
      if (cmd) return control(cmd, chat);
      // Chess (chess.mjs): moves and game words are answered at once, with no model. After the commands above, so
      // next and play stay the music's (a lesson's is "next lesson"). Kept in the chat lines, so a "why?" has the board.
      // Just after a tap grid, "C4" is its cell, not a pawn move.
      const gridCell = full() && grid && now() - grid.at < 5 * 60_000 && parseTap(text);
      const chess = gridCell ? null : await controls.chess?.(text);
      if (chess) {
        // { text, caption, png }: the board as a picture, with the coach's words as its caption (or a string).
        const c = typeof chess === 'string' ? { text: chess } : chess;
        said('you', text); said('jarvis', c.text);
        if (!c.png || !tr().sendFile) return reply(chat, c.text);
        try {
          if (c.caption.length > CAPTION_MAX) { await reply(chat, c.caption); return await fileTo(chat, 'chess.png', c.png); }
          return await fileTo(chat, 'chess.png', c.png, c.caption);
        } catch (e) { log('phone_error', { error: why(e) }); return reply(chat, c.text); } // no picture: the text board
      }
      if (await remote(text, chat)) return;
      if (await device(text, chat, msgId)) return;
      const want = wantedFile(text);
      if (want) return sendWanted(chat, want);
    }
    let saved = [];
    if (files.length) {
      if (!saveIncoming) return reply(chat, "I can't take files here.");
      const got = await takeFiles(files);
      saved = got.saved;
      const not = got.skipped.length ? `\nNot saved: ${got.skipped.join(', ')}.` : '';
      // A voice message: written out on the computer, then read like a typed message (commands included).
      const voice = saved.filter((p) => isAudio({ name: p }));
      if (voice.length && controls.transcribe) {
        let heard = '';
        try { heard = String(await controls.transcribe(voice[0]) ?? '').trim(); } catch (e) { log('phone_error', { error: why(e) }); }
        if (!heard) return reply(chat, `I couldn't make out the voice message (it's saved on your computer).${not}`);
        await reply(chat, `🎤 "${heard.slice(0, 500)}"`);
        const rest = saved.filter((p) => !voice.includes(p));
        if (!rest.length && !text) return fromOwner(heard, chat, [], '');
        text = `${text ? `${text}\n` : ''}${heard}`;
        saved = rest;
      }
      if (!text) return reply(chat, saved.length ? `Saved on your computer:\n${saved.join('\n')}${not}` : `I couldn't save that.${not}`);
      if (!saved.length && !voice.length) return reply(chat, `I couldn't save the file, so I didn't start on it.${not}`);
    }
    sent = sent.filter((t) => now() - t < 3600_000);
    if (sent.length >= PER_HOUR) return reply(chat, `That's ${PER_HOUR} in the last hour, the most I take. Try again a little later.`);
    if (mine.size >= MAX_RUNNING) return reply(chat, `${MAX_RUNNING} are still going. Wait for one to finish (status).`);
    sent.push(now());
    let id;
    const earlier = talk.filter((l) => now() - l.at < TALK_MS), cont = following()?.agent ?? null;
    // "I told you to … not …": what went wrong is learnt (sidekick's lesson pass), as it is at the computer.
    if (onCorrection && earlier.some((l) => l.who === 'jarvis') && soundsWrong(text)) { try { onCorrection(text, earlier); } catch {} }
    follow = null;
    try { id = await start(text.slice(0, MAX_TEXT), saved, { earlier, continue: cont }); }
    catch (e) {
      // The agent it would carry on is busy or gone: start fresh, with the chat as context.
      if (cont) { try { id = await start(text.slice(0, MAX_TEXT), saved, { earlier }); } catch {} }
      if (id == null) return reply(chat, `I couldn't start that: ${String(e?.message ?? e).slice(0, 300)}`);
    }
    said('you', text);
    mine.set(String(id), chat);
    log('phone_message', { app: app(), agent: String(id), chars: text.length });
    return reply(chat, "On it. I'll message you here when it's done.");
  }

  /** One message in the connectors' shape. */
  async function handle(m) {
    if (!m || typeof m.text !== 'string' || !m.private || m.bot) return;
    if (Number(m.date) < startedAt - 60_000) return; // sent while Alfred was closed: not acted on hours later
    const text = m.text.trim();
    const p = pairedNow();
    if (p) {
      if (String(m.chat) !== String(p.chat) || String(m.user) !== String(p.user)) return; // anyone else: silence
      return fromOwner(text, m.chat, Array.isArray(m.files) ? m.files : [], String(m.id ?? ''));
    }
    const given = /^(?:\/?pair\s+)?(\d{6})$/i.exec(text)?.[1];
    if (!given) return reply(m.chat, 'Hi! To pair, send the 6-digit code from the Alfred panel (Phone page).');
    if (!code || now() > code.until) return reply(m.chat, "There's no pairing code right now. Get one in the Alfred panel (Phone page).");
    if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(code.value))) {
      code.tries++;
      if (code.tries >= PAIR_TRIES) { code = null; onChange(); log('phone_pair', { ok: false, voided: true }); return reply(m.chat, 'Too many wrong codes. Get a new one in the Alfred panel.'); }
      return reply(m.chat, "That code doesn't match.");
    }
    code = null;
    await setPaired({ app: app(), chat: String(m.chat), user: String(m.user), name: String(m.name ?? '').slice(0, 40) });
    onChange();
    log('phone_pair', { ok: true, app: app() });
    return reply(m.chat, `Paired. ${help()}`);
  }

  return {
    /** Checks a token with the app in use before it is saved: { username, id }. */
    check: (t) => tr().check(t),
    /** Starts listening (when there's a token). */
    async start() {
      if (on) return true;
      const t = await token(app());
      if (!t) return false;
      on = true; error = null; startedAt = now();
      conn = tr().open({
        token: t,
        onMessage: (m) => handle(m).catch((e) => log('phone_error', { error: String(e?.message ?? e).slice(0, 120) })),
        onError: (msg, fatal) => { setError(msg); if (fatal) { on = false; conn = null; } log('phone_conn', { fatal: !!fatal }); },
        onOk: () => setError(null),
      });
      onChange();
      return true;
    },
    stop() { on = false; conn?.close(); conn = null; code = null; onChange(); },
    /** A new pairing code, good for PAIR_MS. */
    newCode() { code = { value: code6(), until: now() + PAIR_MS, tries: 0 }; onChange(); return code.value; },
    async unpair() { code = null; await setPaired(null); log('phone_unpaired', { via: 'panel' }); onChange(); },
    /** A file from the computer to the paired phone (the send_to_phone tool). Returns a line for the model. */
    async sendFile(p, caption = '') {
      const pr = pairedNow();
      if (!on || !pr) throw new Error('The phone link is off or not paired. Tell them to set it up on the Phone page of the Alfred panel.');
      if (!controls.readFile) throw new Error("Files can't be sent from here.");
      const f = await controls.readFile(p);
      const max = Math.min(MAX_FILE, tr().fileMax ?? MAX_FILE);
      if (f.data.length > max) throw new Error(`${f.name} is too big for ${APP_NAMES[app()]} (${Math.round(max / (1 << 20))} MB at most).`);
      await tr().sendFile(await token(app()), pr.chat, { name: f.name, data: f.data, caption: String(caption).slice(0, 500) });
      log('phone_file_out', { bytes: f.data.length, via: 'tool' });
      return `Sent ${f.name} to their phone (${APP_NAMES[app()]}).`;
    },
    /** An agent from the phone wants a yes: with full control the question goes to the phone (approved there with
     *  the PIN); without it the phone hears that it waits at the computer. Returns whether it was the phone's. */
    async askApproval(agentId, question) {
      const chat = mine.get(String(agentId));
      if (chat == null) return false;
      if (!full()) { await reply(chat, `⏸ Waiting for your yes at the computer: ${String(question).slice(0, 300)}`); return true; }
      const w = { n: (approvalN % 99) + 1, agent: String(agentId), question: String(question).slice(0, 300) };
      approvalN++;
      approvals = approvals.filter((x) => x.agent !== w.agent).concat(w);
      const tag = approvals.length > 1 ? ` #${w.n}` : '';
      await reply(chat, `🔐 Alfred needs your OK${tag}: ${w.question}\nReply yes${tag} <PIN> to allow, or no${tag}.`);
      log('phone_ask', {});
      onChange();
      return true;
    },
    /** The step was answered at the computer (or the agent ended): no longer waiting here. */
    approvalGone(agentId) { const k = approvals.length; approvals = approvals.filter((x) => x.agent !== String(agentId)); if (k !== approvals.length) onChange(); },
    /** A line to the paired phone (alerts, "I'm up"). Returns whether it went. */
    /** The full guide to the paired chat (after an update). Returns whether it went. */
    async sendGuide() {
      const pr = pairedNow();
      if (!on || !pr) return false;
      for (const m of guideMessages({ full: full() })) await reply(pr.chat, m);
      return true;
    },
    async notify(text) {
      const pr = pairedNow();
      if (!on || !pr) return false;
      await reply(pr.chat, String(text).slice(0, 3500));
      return true;
    },
    /** Whether this agent came from the phone (checked as it ends, before the chat would be told). */
    owns: (id) => mine.has(String(id)),
    /** An agent ended: its answer goes to the phone that asked. */
    async ended(a) {
      const chat = mine.get(String(a?.id));
      if (chat == null) return false;
      mine.delete(String(a.id));
      approvals = approvals.filter((x) => x.agent !== String(a.id));
      const answerText = phoneAnswer(a);
      said('jarvis', answerText);
      follow = a.state === 'done' && a.result?.needs_you ? { agent: String(a.id), at: now() } : null;
      await reply(chat, answerText);
      // What it made comes along (a few files, each small enough for the app), so they needn't be at the computer.
      const made = (a.state === 'done' ? a.result?.files ?? [] : []).filter((f) => f?.path && !f.dir).slice(0, 3);
      for (const f of made) {
        try { const got = await controls.readFile?.(f.path); if (got) await fileTo(chat, got.name, got.data); } catch (e) { log('phone_error', { error: why(e) }); }
      }
      return true;
    },
    state() {
      const p = pairedNow(), live = code && now() <= code.until ? code : null;
      return { on, paired: !!p, pairedName: p?.name ?? '', code: live?.value ?? null, codeMinutes: live ? Math.max(1, Math.ceil((live.until - now()) / 60_000)) : 0, error, running: mine.size, waiting: approvals.length };
    },
    handle, // for tests
  };
}
