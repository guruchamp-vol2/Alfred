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

export const PHONE_APPS = ['discord', 'telegram'];
export const APP_NAMES = { discord: 'Discord', telegram: 'Telegram' };
export const phoneSecret = (app) => `phone-${PHONE_APPS.includes(app) ? app : 'discord'}`;
export const PAIR_MS = 10 * 60_000;
export const PAIR_TRIES = 5;
export const MAX_RUNNING = 3;
export const PER_HOUR = 20;
export const MAX_TEXT = 2000;
export const TOKEN_GONE = 'The bot token stopped working. Remove the bot and add its token again.';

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
    return [r.outcome, r.report, r.needs_you ? `Needs you: ${r.needs_you}` : '', files.length ? `Files (on the computer, in Jarvis' Agents folder): ${files.slice(0, 8).join(', ')}` : '']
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
            onMessage({ chat: String(d.channel_id), user: String(d.author?.id), name: String(d.author?.global_name || d.author?.username || ''), text: String(d.content ?? ''), private: !d.guild_id, bot: !!d.author?.bot, date: Date.parse(d.timestamp) || Date.now() });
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
  if (!m || typeof m.text !== 'string') return null;
  return { chat: String(m.chat?.id), user: String(m.from?.id), name: String(m.from?.first_name ?? ''), text: m.text, private: m.chat?.type === 'private', bot: !!m.from?.is_bot, date: Number(m.date) * 1000 };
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
 * paired(): { app, chat, user, name } or null; setPaired(p|null). start(text) → the id of the agent it started.
 * onChange(): the panel should redraw.
 */
export function createPhone({ transports, app, token, paired, setPaired, start, onChange = () => {}, log = () => {}, now = () => Date.now(), code6 = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0') }) {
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
    + 'status: what\'s still going\nunpair: stop listening to this chat';
  const command = (text, word) => new RegExp(`^/?${word}$`, 'i').test(text); // the whole message, so "status of my build" is a request

  async function fromOwner(text, chat) {
    if (command(text, 'start') || command(text, 'help')) return reply(chat, HELP);
    if (command(text, 'status')) return reply(chat, mine.size ? `Still going: ${mine.size}.` : 'Nothing from your phone is running.');
    if (command(text, 'unpair')) { await setPaired(null); onChange(); log('phone_unpaired', { via: 'phone' }); return reply(chat, 'Unpaired. Pair again from the Jarvis panel (General page).'); }
    sent = sent.filter((t) => now() - t < 3600_000);
    if (sent.length >= PER_HOUR) return reply(chat, `That's ${PER_HOUR} in the last hour, the most I take. Try again a little later.`);
    if (mine.size >= MAX_RUNNING) return reply(chat, `${MAX_RUNNING} are still going. Wait for one to finish (status).`);
    sent.push(now());
    let id;
    try { id = await start(text.slice(0, MAX_TEXT)); }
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
      return fromOwner(text, m.chat);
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
    /** Whether this agent came from the phone (checked as it ends, before the chat would be told). */
    owns: (id) => mine.has(String(id)),
    /** An agent ended: its answer goes to the phone that asked. */
    async ended(a) {
      const chat = mine.get(String(a?.id));
      if (chat == null) return false;
      mine.delete(String(a.id));
      await reply(chat, phoneAnswer(a));
      return true;
    },
    state() {
      const p = pairedNow(), live = code && now() <= code.until ? code : null;
      return { on, paired: !!p, pairedName: p?.name ?? '', code: live?.value ?? null, codeMinutes: live ? Math.max(1, Math.ceil((live.until - now()) / 60_000)) : 0, error, running: mine.size };
    },
    handle, // for tests
  };
}
