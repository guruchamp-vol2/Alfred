// The phone link: message Jarvis from a phone, through a bot the user makes themselves (Discord or Telegram) and
// pairs with one code. Off by default (General page, "Phone link").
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
  if (!path.isAbsolute(raw)) raw = path.resolve(home, raw); // "notes.pdf" is in their home folder, not Jarvis's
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
export const TOKEN_GONE ='The bot token stopped working. Remove the bot and add its token again.';

/** The agent's brief for a message from the phone. The message is theirs (the paired chat), so it is the request. */
export function phoneBrief(text, userName = 'The user') {
  return `${userName} sent this from their phone, away from the computer:\n"""\n${String(text).slice(0, MAX_TEXT)}\n"""\n`
    + 'Do it, then answer in a few short sentences they can read on a phone: plain text, no tables. You can\'t see or use their screen. '
    + 'If a step needs their yes, ask as usual: it waits for them at the computer, so say in your answer that it is waiting there.';
}

/** What goes back to the phone when the agent ends. */
export function phoneAnswer(a) {
  if (a.state === 'done') {
    const r = a.result ?? {};
    const files = (r.files ?? []).map((f) => f.name).filter(Boolean);
    return [r.outcome, r.report, r.needs_you ? `Needs you: ${r.needs_you}` : '', files.length ? `Files (on the computer, in Jarvis' Agents folder; the first few come next): ${files.slice(0, 8).join(', ')}` : '']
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
      r = await fetchImpl(`${DISCORD_API}${route}`, { method, headers: { authorization: `Bot ${token}`, 'content-type': 'application/json', 'user-agent': 'DiscordBot (https://github.com/EricTechPro/jarvis, 0.3)' }, body: body ? JSON.stringify(body) : undefined });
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
      try { r = await fetchImpl(`${DISCORD_API}/channels/${encodeURIComponent(chat)}/messages`, { method: 'POST', headers: { authorization: `Bot ${token}`, 'user-agent': 'DiscordBot (https://github.com/EricTechPro/jarvis, 0.3)' }, body: form }); } catch { throw httpError("Can't reach Discord.", 0); }
      if (r.status >= 400) { const j = await r.json().catch(() => null); throw httpError(r.status === 413 ? 'That file is too big for Discord (10 MB).' : scrub(j?.message ?? `Discord answered ${r.status}.`, token), r.status); }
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
            onMessage({ chat: String(d.channel_id), user: String(d.author?.id), name: String(d.author?.global_name || d.author?.username || ''), text: String(d.content ?? ''), private: !d.guild_id, bot: !!d.author?.bot, date: Date.parse(d.timestamp) || Date.now(), files });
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
  const text = typeof m.text === 'string' ? m.text : typeof m.caption === 'string' ? m.caption : '';
  if (!text && !files.length) return null;
  return { chat: String(m.chat?.id), user: String(m.from?.id), name: String(m.from?.first_name ?? ''), text, private: m.chat?.type === 'private', bot: !!m.from?.is_bot, date: Number(m.date) * 1000, files };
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
    fileMax: 25 << 20, // Telegram takes 50 MB from bots; Jarvis sends 25 at most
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
            onError(e.status === 409 ? 'Another program is reading this bot. Close it, or make a new bot just for Jarvis.' : "Can't reach Telegram right now. I'll keep trying.", false);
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
export function createPhone({ transports, app, token, paired, setPaired, start, onChange = () => {}, log = () => {}, now = () => Date.now(), code6 = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'), saveIncoming = null, controls = {} }) {
  let on = false, conn = null, startedAt = 0, error = null, code = null;
  const mine = new Map(); // agent id → chat id
  let sent = []; // times of the messages that started agents, for PER_HOUR
  const tr = () => transports[app()] ?? transports.discord;
  const pairedNow = () => { const p = paired(); return p && (p.app ?? 'telegram') === app() ? p : null; };
  const setError = (e) => { if (error !== e) { error = e; onChange(); } };

  const reply = async (chat, text) => {
    const t = tr(), tok = await token(app());
    if (!tok) return;
    for (const part of chunks(text, t.max)) await t.send(tok, chat, part);
  };

  const HELP = 'Send me anything you\'d ask Jarvis: I hand it to a background agent on your computer and message you here when it\'s done. '
    + 'It can use files, the web and your connections, but not your screen. Anything risky waits for your yes at the computer.\n'
    + 'Send a photo or file and it\'s saved on your computer; add a question to the photo ("what is this?") and I look at it.\n'
    + 'send <file>: get a file from your computer (like send ~/Documents/notes.pdf)\n'
    + 'screenshot: see your screen · lock: lock the computer · pause, play, next, previous: your music\n'
    + 'status: what\'s still going\nunpair: stop listening to this chat';
  const command = (text, word) => new RegExp(`^/?${word}$`, 'i').test(text); // the whole message, so "status of my build" is a request
  const why = (e) => String(e?.message ?? e).slice(0, 200);

  async function fileTo(chat, name, data, caption = '') {
    const t = tr(), tok = await token(app());
    if (!tok) return;
    if (data.length > Math.min(MAX_FILE, t.fileMax ?? MAX_FILE)) return reply(chat, `${name} is too big to send through ${APP_NAMES[app()]} (${Math.round((t.fileMax ?? MAX_FILE) / (1 << 20))} MB at most).`);
    await t.sendFile(tok, chat, { name, data, caption });
  }

  // The phone's commands that act on the computer itself.
  async function control(cmd, chat) {
    try {
      if (cmd === 'screenshot') {
        if (!controls.screenshot) return reply(chat, "I can't take screenshots here.");
        const shot = await controls.screenshot();
        log('phone_control', { cmd });
        return fileTo(chat, shot.name, shot.data, 'Your screen right now.');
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

  async function fromOwner(text, chat, files = []) {
    if (!files.length) {
      if (command(text, 'start') || command(text, 'help')) return reply(chat, HELP);
      if (command(text, 'status')) return reply(chat, mine.size ? `Still going: ${mine.size}.` : 'Nothing from your phone is running.');
      if (command(text, 'unpair')) { await setPaired(null); onChange(); log('phone_unpaired', { via: 'phone' }); return reply(chat, 'Unpaired. Pair again from the Jarvis panel (General page).'); }
      const cmd = PHONE_COMMANDS.find((c) => command(text, c));
      if (cmd) return control(cmd, chat);
      const want = wantedFile(text);
      if (want) return sendWanted(chat, want);
    }
    let saved = [];
    if (files.length) {
      if (!saveIncoming) return reply(chat, "I can't take files here.");
      const got = await takeFiles(files);
      saved = got.saved;
      const not = got.skipped.length ? `\nNot saved: ${got.skipped.join(', ')}.` : '';
      if (!text) return reply(chat, saved.length ? `Saved on your computer:\n${saved.join('\n')}${not}` : `I couldn't save that.${not}`);
      if (!saved.length) return reply(chat, `I couldn't save the file, so I didn't start on it.${not}`);
    }
    sent = sent.filter((t) => now() - t < 3600_000);
    if (sent.length >= PER_HOUR) return reply(chat, `That's ${PER_HOUR} in the last hour, the most I take. Try again a little later.`);
    if (mine.size >= MAX_RUNNING) return reply(chat, `${MAX_RUNNING} are still going. Wait for one to finish (status).`);
    sent.push(now());
    let id;
    try { id = await start(text.slice(0, MAX_TEXT), saved); }
    catch (e) { return reply(chat, `I couldn't start that: ${String(e?.message ?? e).slice(0, 300)}`); }
    mine.set(String(id), chat);
    log('phone_message', { app: app(), agent: String(id), chars: text.length });
    return reply(chat, "On it. I'll message you here when it's done.");
  }

  /** One message in the connectors' shape. */
  async function handle(m) {
    if (!m || typeof m.text !== 'string' || !m.private || m.bot) return;
    if (Number(m.date) < startedAt - 60_000) return; // sent while Jarvis was closed: not acted on hours later
    const text = m.text.trim();
    const p = pairedNow();
    if (p) {
      if (String(m.chat) !== String(p.chat) || String(m.user) !== String(p.user)) return; // anyone else: silence
      return fromOwner(text, m.chat, Array.isArray(m.files) ? m.files : []);
    }
    const given = /^(?:\/?pair\s+)?(\d{6})$/i.exec(text)?.[1];
    if (!given) return reply(m.chat, 'Hi! To pair, send the 6-digit code from the Jarvis panel (General page, Phone link).');
    if (!code || now() > code.until) return reply(m.chat, "There's no pairing code right now. Get one in the Jarvis panel (General page, Phone link).");
    if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(code.value))) {
      code.tries++;
      if (code.tries >= PAIR_TRIES) { code = null; onChange(); log('phone_pair', { ok: false, voided: true }); return reply(m.chat, 'Too many wrong codes. Get a new one in the Jarvis panel.'); }
      return reply(m.chat, "That code doesn't match.");
    }
    code = null;
    await setPaired({ app: app(), chat: String(m.chat), user: String(m.user), name: String(m.name ?? '').slice(0, 40) });
    onChange();
    log('phone_pair', { ok: true, app: app() });
    return reply(m.chat, `Paired. ${HELP}`);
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
      if (!on || !pr) throw new Error('The phone link is off or not paired. Tell them to set it up on the General page.');
      if (!controls.readFile) throw new Error("Files can't be sent from here.");
      const f = await controls.readFile(p);
      const max = Math.min(MAX_FILE, tr().fileMax ?? MAX_FILE);
      if (f.data.length > max) throw new Error(`${f.name} is too big for ${APP_NAMES[app()]} (${Math.round(max / (1 << 20))} MB at most).`);
      await tr().sendFile(await token(app()), pr.chat, { name: f.name, data: f.data, caption: String(caption).slice(0, 500) });
      log('phone_file_out', { bytes: f.data.length, via: 'tool' });
      return `Sent ${f.name} to their phone (${APP_NAMES[app()]}).`;
    },
    /** Whether this agent came from the phone (checked as it ends, before the chat would be told). */
    owns: (id) => mine.has(String(id)),
    /** An agent ended: its answer goes to the phone that asked. */
    async ended(a) {
      const chat = mine.get(String(a?.id));
      if (chat == null) return false;
      mine.delete(String(a.id));
      await reply(chat, phoneAnswer(a));
      // What it made comes along (a few files, each small enough for the app), so they needn't be at the computer.
      const made = (a.state === 'done' ? a.result?.files ?? [] : []).filter((f) => f?.path && !f.dir).slice(0, 3);
      for (const f of made) {
        try { const got = await controls.readFile?.(f.path); if (got) await fileTo(chat, got.name, got.data); } catch (e) { log('phone_error', { error: why(e) }); }
      }
      return true;
    },
    state() {
      const p = pairedNow(), live = code && now() <= code.until ? code : null;
      return { on, paired: !!p, pairedName: p?.name ?? '', code: live?.value ?? null, codeMinutes: live ? Math.max(1, Math.ceil((live.until - now()) / 60_000)) : 0, error, running: mine.size };
    },
    handle, // for tests
  };
}
