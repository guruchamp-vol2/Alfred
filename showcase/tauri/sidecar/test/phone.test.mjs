// The phone link (phone.mjs): pairing with one code, strangers ignored, messages become background agents with
// limits, answers go back, tokens never leak; the Discord gateway and Telegram long poll as fakes. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DISCORD_GATEWAY, MAX_RUNNING, PAIR_TRIES, PER_HOUR, TOKEN_GONE, chunks, createPhone, discordInvite, discordTransport,
  fromTelegram, phoneAnswer, phoneBrief, phoneSecret, telegramTransport, GRID, WHOLE, ZOOM_GRID, cellOf, liveSeconds, middle, parseTap, typedEnter,
  plainCommand, keysFor, keyLabel, MAX_PRESSES,
} from '../phone.mjs';
import { SCREEN_TOOLS } from '../agents.mjs';

const OWNER = { user: '42', chat: 'dm-42', name: 'Dee' }, STRANGER = { user: '7', chat: 'dm-7', name: 'Eve' };
const msg = (who, text, extra = {}) => ({ chat: who.chat, user: who.user, name: who.name, text, private: true, bot: false, date: Date.now(), ...extra });

// A fake connector: records what's sent; open() keeps the handlers so a test can push messages.
function fakeTransport() {
  const sent = [];
  const t = { name: 'fake', max: 4000, sent, opened: 0, closed: 0, handlers: null,
    check: async (tok) => { if (tok !== 'good') throw new Error('bad token'); return { username: 'My Alfred', id: '99' }; },
    send: async (tok, chat, text) => { sent.push({ tok, chat, text }); },
    open(h) { t.opened++; t.handlers = h; return { close: () => { t.closed++; } }; } };
  return t;
}
function setup(opts = {}) {
  const tr = fakeTransport();
  let pairedNow = opts.paired ?? null, n = 0, app = opts.app ?? 'discord';
  const started = [], startOpts = [];
  const phone = createPhone({
    transports: { discord: tr, telegram: tr }, app: () => app, token: async () => (opts.noToken ? null : 'tok'),
    paired: () => pairedNow, setPaired: async (p) => { pairedNow = p; },
    start: async (text, files, o = {}) => { if (opts.failStart || (opts.failContinue && o.continue)) throw new Error('no model'); started.push(text); startOpts.push(o); return `ag${++n}`; },
    code6: () => '123456', now: opts.now ?? (() => Date.now()),
  });
  return { phone, tr, started, startOpts, get paired() { return pairedNow; }, setApp: (a) => { app = a; } };
}
const last = (tr) => tr.sent[tr.sent.length - 1]?.text ?? '';

// Pairing: no code, wrong code, too many tries, then the right code pairs that chat and user only.
{
  const s = setup();
  await s.phone.handle(msg(OWNER, 'hello'));
  assert.match(last(s.tr), /send the 6-digit code/);
  await s.phone.handle(msg(OWNER, '123456'));
  assert.match(last(s.tr), /no pairing code right now/);
  s.phone.newCode();
  assert.equal(s.phone.state().code, '123456');
  for (let i = 1; i < PAIR_TRIES; i++) { await s.phone.handle(msg(STRANGER, 'pair 000000')); assert.match(last(s.tr), /doesn't match/); }
  await s.phone.handle(msg(STRANGER, '000000'));
  assert.match(last(s.tr), /Too many wrong codes/);
  assert.equal(s.phone.state().code, null, 'the code is voided');
  await s.phone.handle(msg(STRANGER, '123456'));
  assert.equal(s.paired, null, 'a voided code pairs nobody');
  s.phone.newCode();
  await s.phone.handle(msg(OWNER, '123456', { private: false }));
  assert.equal(s.paired, null, 'only a direct message can pair');
  await s.phone.handle(msg(OWNER, '123456', { bot: true }));
  assert.equal(s.paired, null, 'bots never pair');
  await s.phone.handle(msg(OWNER, '/pair 123456'));
  assert.deepEqual(s.paired, { app: 'discord', chat: 'dm-42', user: '42', name: 'Dee' });
  assert.match(last(s.tr), /^Paired\./);
  assert.equal(s.phone.state().code, null, 'a code works once');
  assert.equal(s.phone.state().paired, true);
  s.setApp('telegram');
  assert.equal(s.phone.state().paired, false, 'a pairing belongs to its app');
}
// Codes run out.
{
  let t = 1_000_000;
  const s = setup({ now: () => t });
  s.phone.newCode();
  t += 11 * 60_000;
  await s.phone.handle(msg(OWNER, '123456', { date: t }));
  assert.equal(s.paired, null);
  assert.match(last(s.tr), /no pairing code/);
}

// Paired: strangers get silence; the owner's messages start agents; limits; answers go back once.
{
  const s = setup({ paired: { app: 'discord', chat: 'dm-42', user: '42', name: 'Dee' } });
  await s.phone.handle(msg(STRANGER, 'read my files'));
  await s.phone.handle(msg(STRANGER, '123456'));
  await s.phone.handle(msg({ ...STRANGER, chat: 'dm-42' }, 'same chat, someone else'));
  assert.equal(s.tr.sent.length, 0, 'not a word to anyone else');
  assert.equal(s.started.length, 0);
  await s.phone.handle(msg(OWNER, 'help'));
  assert.match(last(s.tr), /not your screen[^]*waits for your yes at the computer/);
  await s.phone.handle(msg(OWNER, 'status of my build?'));
  assert.deepEqual(s.started, ['status of my build?'], 'a command is the whole message; anything longer is a request');
  await s.phone.handle(msg(OWNER, 'Find me a good ramen place near the office'));
  assert.match(last(s.tr), /On it/);
  assert.ok(s.phone.owns('ag2'));
  for (let i = 2; i < MAX_RUNNING; i++) await s.phone.handle(msg(OWNER, `task ${i}`));
  await s.phone.handle(msg(OWNER, 'one more'));
  assert.match(last(s.tr), /still going/);
  assert.equal(s.started.length, MAX_RUNNING);
  await s.phone.handle(msg(OWNER, '/status'));
  assert.match(last(s.tr), new RegExp(`Still going: ${MAX_RUNNING}`));
  assert.equal(await s.phone.ended({ id: 'ag2', state: 'done', result: { outcome: 'Found three places.', report: 'Ichiran, 5 min walk.' } }), true);
  assert.equal(last(s.tr), 'Found three places.\n\nIchiran, 5 min walk.');
  assert.equal(s.tr.sent.at(-1).chat, 'dm-42');
  assert.equal(await s.phone.ended({ id: 'ag2', state: 'done', result: {} }), false, 'answered once');
  assert.equal(await s.phone.ended({ id: 'other', state: 'done', result: {} }), false, "not the phone's");
  // Old messages (sent while Alfred was closed) aren't acted on.
  const before = s.started.length;
  await s.phone.start();
  await s.phone.handle(msg(OWNER, 'stale', { date: Date.now() - 3600_000 }));
  assert.equal(s.started.length, before);
  s.phone.stop();
  assert.equal(s.tr.closed, 1);
  await s.phone.handle(msg(OWNER, 'unpair'));
  assert.equal(s.paired, null);
}
// The hourly cap, a failing start, no token, and connection errors.
{
  const s = setup({ paired: { app: 'discord', chat: 'dm-42', user: '42' } });
  for (let i = 0; i < PER_HOUR; i++) { await s.phone.handle(msg(OWNER, `q${i}`)); await s.phone.ended({ id: `ag${i + 1}`, state: 'done', result: { outcome: 'ok' } }); }
  await s.phone.handle(msg(OWNER, 'too many'));
  assert.match(last(s.tr), /most I take/);
  assert.equal(s.started.length, PER_HOUR);
  const f = setup({ paired: { app: 'discord', chat: 'dm-42', user: '42' }, failStart: true });
  await f.phone.handle(msg(OWNER, 'hi'));
  assert.match(last(f.tr), /couldn't start that: no model/);
  assert.equal(await setup({ noToken: true }).phone.start(), false);
  const c = setup();
  await c.phone.start();
  c.tr.handlers.onError('Cannot reach', false);
  assert.equal(c.phone.state().error, 'Cannot reach');
  assert.equal(c.phone.state().on, true, 'not fatal: keeps trying');
  c.tr.handlers.onOk();
  assert.equal(c.phone.state().error, null);
  c.tr.handlers.onError(TOKEN_GONE, true);
  assert.equal(c.phone.state().on, false);
  assert.equal(await c.phone.check('good').then((r) => r.username), 'My Alfred');
}

// Discord: the token is checked, the gateway is told who we are with direct messages only, beats, reconnects,
// stops for good on a bad token, and messages arrive in the shared shape.
{
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, o });
    if (url.endsWith('/users/@me')) return o.headers.authorization === 'Bot aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbb.cccccccccccccccccccccccccccc'
      ? { status: 200, json: async () => ({ id: '555', username: 'My Alfred', bot: true }) } : { status: 401, json: async () => ({ message: '401: Unauthorized' }) };
    return { status: 200, json: async () => ({ id: 'm1' }) };
  };
  const sockets = [];
  const makeSocket = (u) => { const ws = { url: u, sent: [], closed: null, send(t) { this.sent.push(JSON.parse(t)); }, close(code) { this.closed = code; } }; sockets.push(ws); return ws; };
  const timers = { setTimeout: (f) => ({ f }), clearTimeout: () => {}, setInterval: (f, ms) => ({ f, ms }), clearInterval: () => {} };
  const d = discordTransport({ fetchImpl, makeSocket, timers });
  const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbb.cccccccccccccccccccccccccccc';
  await assert.rejects(d.check('nope'), /doesn't look like a Discord bot token/);
  await assert.rejects(d.check('zzzzzzzzzzzzzzzzzzzzzzzz.bbbbbb.cccccccccccccccccccccccccccc'), (e) => /didn't accept/.test(e.message) && !e.message.includes('zzzz'));
  assert.deepEqual(await d.check(TOKEN), { username: 'My Alfred', id: '555' });
  assert.equal(discordInvite('555'), 'https://discord.com/oauth2/authorize?client_id=555&scope=bot&permissions=0');
  const got = [], errors = [];
  let ok = 0;
  const conn = d.open({ token: TOKEN, onMessage: (m) => got.push(m), onError: (e, fatal) => errors.push([e, fatal]), onOk: () => ok++ });
  const ws = sockets[0];
  assert.equal(ws.url, DISCORD_GATEWAY);
  ws.onmessage({ data: JSON.stringify({ op: 10, d: { heartbeat_interval: 1000 } }) });
  const id = ws.sent.find((p) => p.op === 2);
  assert.equal(id.d.token, TOKEN);
  assert.equal(id.d.intents, 1 << 12, 'direct messages only: no privileged intent');
  ws.onmessage({ data: JSON.stringify({ op: 0, t: 'READY', s: 1, d: {} }) });
  assert.equal(ok, 1);
  ws.onmessage({ data: JSON.stringify({ op: 0, t: 'MESSAGE_CREATE', s: 2, d: { channel_id: 'c1', content: 'hi', timestamp: '2026-12-06T10:00:00Z', author: { id: '42', username: 'dee', global_name: 'Dee' } } }) });
  ws.onmessage({ data: JSON.stringify({ op: 0, t: 'MESSAGE_CREATE', s: 3, d: { channel_id: 'c2', guild_id: 'g1', content: 'in a server', author: { id: '42', username: 'dee' } } }) });
  assert.deepEqual(got[0], { chat: 'c1', user: '42', name: 'Dee', text: 'hi', private: true, bot: false, date: Date.parse('2026-12-06T10:00:00Z'), files: [], id: '' });
  assert.equal(got[1].private, false, 'server messages are marked, and the link ignores them');
  ws.onmessage({ data: JSON.stringify({ op: 1 }) });
  assert.deepEqual(ws.sent.at(-1), { op: 1, d: 3 }, 'a beat when asked, with the last sequence');
  ws.onclose({ code: 1006 });
  assert.deepEqual(errors.at(-1), ["Can't reach Discord right now. I'll keep trying.", false]);
  conn.close();
  // A bad token closes for good.
  const c2 = d.open({ token: TOKEN, onMessage: () => {}, onError: (e, fatal) => errors.push([e, fatal]), onOk: () => {} });
  sockets.at(-1).onclose({ code: 4004 });
  assert.deepEqual(errors.at(-1), [TOKEN_GONE, true]);
  c2.close();
  // Sending: no pings, to the channel.
  await d.send(TOKEN, 'c1', 'hello @everyone');
  const post = calls.at(-1);
  assert.match(post.url, /\/channels\/c1\/messages$/);
  assert.deepEqual(JSON.parse(post.o.body), { content: 'hello @everyone', allowed_mentions: { parse: [] } });
}

// Telegram: updates in the shared shape; the token is checked and scrubbed from errors.
{
  assert.deepEqual(fromTelegram({ update_id: 1, message: { text: 'hi', date: 100, from: { id: 42, first_name: 'Dee' }, chat: { id: 42, type: 'private' } } }),
    { chat: '42', user: '42', name: 'Dee', text: 'hi', private: true, bot: false, date: 100_000, files: [], id: '' });
  assert.equal(fromTelegram({ update_id: 1, message: { photo: [] } }), null);
  const TOKEN = '123456789:AAHfake_token_for_tests_only_abcdefghij';
  const t = telegramTransport({ fetchImpl: async (url) => (url.endsWith('/getMe')
    ? (url.includes(TOKEN) ? { status: 200, json: async () => ({ ok: true, result: { is_bot: true, username: 'my_bot', id: 9 } }) } : { status: 401, json: async () => ({ ok: false, error_code: 401, description: `Unauthorized ${url}` }) })
    : { status: 200, json: async () => ({ ok: true, result: [] }) }) });
  await assert.rejects(t.check('nope'), /doesn't look like a Telegram bot token/);
  assert.deepEqual(await t.check(TOKEN), { username: '@my_bot', id: '9' });
  const other = '987654321:AAHother_token_for_tests_only_abcdefgh';
  await assert.rejects(t.check(other), (e) => !e.message.includes(other) && /Unauthorized/.test(e.message), 'the token is scrubbed from errors');
}

// The words: the brief says it's from the phone and that yeses wait at the computer; answers for each ending.
{
  const b = phoneBrief('check the train times', 'Dee');
  assert.match(b, /Dee sent this from their phone/);
  assert.match(b, /waits for them at the computer/);
  assert.match(phoneAnswer({ state: 'failed', reason: 'no network' }), /couldn't finish that: no network/);
  assert.match(phoneAnswer({ state: 'stopped' }), /stopped on the computer/);
  assert.match(phoneAnswer({ state: 'done', result: { outcome: 'Made it.', files: [{ name: 'plan.md' }], needs_you: 'a yes' } }), /Needs you: a yes[^]*plan\.md/);
  const parts = chunks('a'.repeat(1500) + '\n' + 'b'.repeat(1500), 1900);
  assert.equal(parts.length, 2);
  assert.ok(parts.every((p) => p.length <= 1900));
  assert.equal(phoneSecret('discord'), 'phone-discord');
  assert.equal(phoneSecret('nope'), 'phone-discord');
}

// The wiring: off by default, tokens in the secret store, agents (not the chat), the panel rows.
{
  const src = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const side = src('../sidekick.mjs'), panel = src('../../../panel/panel.js');
  assert.match(side, /phone: false, \/\/ the phone link/);
  assert.match(side, /phoneApp: 'discord'/);
  assert.match(side, /secrets\.set\(phoneSecret\(app\)/);
  assert.doesNotMatch(side, /config\.phoneToken|phoneToken:/, 'the token never goes in settings');
  assert.match(side, /agents\.start\(\{ type: 'researcher', returns: 'answer'/);
  assert.match(side, /agents\.markTold\(\[a\.id\]\)/, "the chat doesn't announce what the phone already got");
  assert.match(panel, /toggle\('Phone link'/);
  assert.match(panel, /picks\('Phone app'/);
  assert.match(panel, /type: 'panel_phonekey'/);
  assert.ok(SCREEN_TOOLS.includes('take_screenshot'), 'agents (and so the phone) never get the screen');
}
// A conversation, not one-offs: an agent's question is answered with "yes", which carries on in that agent; later
// requests see the chat so far; the brief holds the phone message as the whole request.
{
  let t = 5_000_000;
  const s = setup({ paired: { app: 'discord', chat: 'dm-42', user: '42', name: 'Dee' }, now: () => t });
  await s.phone.handle(msg(OWNER, 'in vs code ask claude for 5 numbers', { date: t }));
  assert.deepEqual(s.startOpts[0], { earlier: [], continue: null });
  await s.phone.ended({ id: 'ag1', state: 'done', result: { outcome: 'Typed it.', needs_you: 'Want me to press Enter to send it?' } });
  await s.phone.handle(msg(OWNER, 'yes', { date: t }));
  assert.doesNotMatch(last(s.tr), /Nothing is waiting/, 'the answer to its question, not an approval');
  assert.equal(s.started[1], 'yes');
  assert.equal(s.startOpts[1].continue, 'ag1', 'carries on in the agent that asked');
  assert.deepEqual(s.startOpts[1].earlier.map((l) => l.who), ['you', 'jarvis']);
  assert.match(s.startOpts[1].earlier[1].text, /press Enter/);
  // No question pending: a bare yes is still "nothing waiting".
  await s.phone.ended({ id: 'ag2', state: 'done', result: { outcome: 'Sent. It replied 1 2 3 4 5.' } });
  await s.phone.handle(msg(OWNER, 'yes', { date: t }));
  assert.match(last(s.tr), /Nothing is waiting for your OK/);
  // A question goes stale after half an hour.
  await s.phone.handle(msg(OWNER, 'open notepad', { date: t }));
  await s.phone.ended({ id: 'ag3', state: 'done', result: { outcome: 'Opened.', needs_you: 'Type something?' } });
  t += 31 * 60_000;
  await s.phone.handle(msg(OWNER, 'yes', { date: t }));
  assert.match(last(s.tr), /Nothing is waiting/);
  await s.phone.handle(msg(OWNER, 'what time is it', { date: t }));
  assert.equal(s.startOpts.at(-1).continue, null);
  assert.deepEqual(s.startOpts.at(-1).earlier, [], 'old chat is dropped');
}
// The agent to carry on is busy or gone: it starts fresh instead of failing.
{
  const s = setup({ paired: { app: 'discord', chat: 'dm-42', user: '42', name: 'Dee' }, failContinue: true });
  await s.phone.handle(msg(OWNER, 'do a thing'));
  await s.phone.ended({ id: 'ag1', state: 'done', result: { outcome: 'Half done.', needs_you: 'Finish it?' } });
  await s.phone.handle(msg(OWNER, 'yes'));
  assert.match(last(s.tr), /On it/);
  assert.equal(s.startOpts.at(-1).continue, undefined);
  assert.equal(s.startOpts.at(-1).earlier.length, 2);
}
// The brief: the phone message is the whole request, with the chat after it for context.
{
  const b = phoneBrief('yes', 'Dee', true, [{ who: 'you', text: 'type hi in notepad' }, { who: 'jarvis', text: 'Typed. Save it?' }]);
  assert.match(b, /"""\nyes\n"""/);
  assert.match(b, /Dee: type hi in notepad\nAlfred: Typed\. Save it\?/);
  assert.match(b, /do exactly what it says/);
  assert.doesNotMatch(phoneBrief('hi'), /Earlier in this phone chat/);
}

// The screen from the phone: live (any time), and with full control, a grid to tap, zoom, type and scroll.
{
  assert.deepEqual(parseTap('C4'), { action: 'click', col: 2, row: 3 });
  assert.deepEqual(parseTap('double b2'), { action: 'double', col: 1, row: 1 });
  assert.deepEqual(parseTap('right-click H6'), { action: 'right', col: 7, row: 5 });
  assert.deepEqual(parseTap('zoom A1'), { action: 'zoom', col: 0, row: 0 });
  for (const x of ['C9', 'I1', 'hello', 'click', '']) assert.equal(parseTap(x), null, x);
  const c = cellOf(WHOLE, GRID, 2, 3);
  assert.deepEqual(c, { x0: 0.25, y0: 0.5, x1: 0.375, y1: 4 / 6 });
  assert.deepEqual(middle(c), { x: 0.3125, y: (0.5 + 4 / 6) / 2 });
  const z = cellOf(c, ZOOM_GRID, 0, 0);
  assert.ok(Math.abs(z.x1 - z.x0 - 0.125 / 4) < 1e-12, 'a zoomed cell is a quarter of its cell');
  assert.equal(cellOf(WHOLE, GRID, 8, 0), null);
  assert.equal(liveSeconds(), 60); assert.equal(liveSeconds(5), 15); assert.equal(liveSeconds(999), 180);

  let fullOn = false;
  const sent = [], files = [], edits = [], taps = [], keys = [], typed = [];
  const tr = { name: 'fake', max: 4000, check: async () => ({}), open: () => ({ close() {} }),
    send: async (tok, chat, text) => { sent.push(text); },
    sendFile: async (tok, chat, f) => { files.push(f); return 'm1'; },
    editFile: async (tok, chat, id, f) => { edits.push([id, f]); } };
  const shotBytes = Buffer.from([0xff, 0xd8, 1]);
  const phone = createPhone({ transports: { discord: tr }, app: () => 'discord', token: async () => 'tok', paired: () => ({ app: 'discord', chat: 'c', user: 'u' }), setPaired: async () => {},
    start: async () => 'ag1', full: () => fullOn,
    controls: { screenshot: async () => ({ name: 's.jpg', data: shotBytes }), grid: async (jpeg, view, g) => Buffer.from(`grid ${g.cols}x${g.rows} ${view.x0}`),
      tap: async (x, y, how) => taps.push([x, y, how]), key: async (k) => keys.push(k), type: async (s) => typed.push(s) } });
  const msg = (text) => ({ chat: 'c', user: 'u', text, private: true, bot: false, date: Date.now() });
  const last = () => sent[sent.length - 1];
  // Live: one picture, its caption says how to stop; stop live ends it.
  await phone.handle(msg('live 30'));
  assert.match(files.at(-1).caption, /Live for 30 s. Send stop live/);
  await phone.handle(msg('stop live'));
  assert.match(last(), /Stopped the live screen/);
  // Without full control: no clicking or typing.
  await phone.handle(msg('tap'));
  assert.match(last(), /need Full control/);
  fullOn = true;
  await phone.handle(msg('C4'));
  assert.match(last(), /Send tap first/, 'a cell means nothing before a grid');
  await phone.handle(msg('tap'));
  assert.equal(String(files.at(-1).data), 'grid 8x6 0', 'the screen with the whole grid');
  await phone.handle(msg('zoom C4'));
  assert.equal(String(files.at(-1).data), 'grid 4x4 0.25', 'C4, closer, with its own grid');
  await phone.handle(msg('double A1'));
  assert.deepEqual(taps.at(-1).map((v) => (typeof v === 'number' ? +v.toFixed(5) : v)), [+(0.25 + 0.125 / 8).toFixed(5), +(0.5 + (1 / 6) / 8).toFixed(5), 'double'], 'A1 of the zoomed C4');
  assert.match(files.at(-1).caption, /^Double-clicked. Here's your screen now/, 'then the screen again');
  await phone.handle(msg('type hello there'));
  assert.deepEqual(typed, ['hello there']);
  // "… and click enter" at the end: Enter after the text, in the same queue of keys (a new line), not typed out.
  await phone.handle(msg('type make it teach me chess and click enter'));
  assert.equal(typed.at(-1), 'make it teach me chess\n');
  assert.match(last(), /Typed 22 characters and pressed Enter/);
  for (const [t, want] of [['hi, press enter', ['hi', true]], ['hello then hit enter.', ['hello', true]], ['ok tap enter', ['ok', true]],
    ['enter the room', ['enter the room', false]], ['press enter', ['press enter', false]], ['click entertainment', ['click entertainment', false]]]) {
    const r = typedEnter(t);
    assert.deepEqual([r.text, r.enter], want, t);
  }
  await phone.handle(msg('scroll down'));
  assert.deepEqual(keys, ['scroll_down', 'scroll_down']);
  assert.ok(!files.some((f) => f.caption?.includes('tok')), 'no token in anything sent');
}

// Plain words for the quick commands, keys by name, and why a screenshot came out black. From the phone logs: these
// went to a slow background agent ("Click enter", "Send me a ss of my laptop", "Show me a live feed of my laptop").
{
  for (const [t, want] of [
    ['Send me a ss of my laptop', 'screenshot'], ['Give me a screenshot of my laptop', 'screenshot'], ['screenshot please', 'screenshot'],
    ['ss', 'screenshot'], ['take a screenshot', 'screenshot'], ['show me my screen', 'screenshot'], ['picture of my pc', 'screenshot'],
    ['Show me a live feed of my laptop', 'live'], ['live feed', 'live'], ['start a live stream of my screen for 90 seconds', 'live 90'],
    ['watch my screen', 'live'], ['stop the live feed', 'stop live'], ['lock my laptop', 'lock'], ['Lock it.', 'lock'],
    ['pause the music', 'pause'], ['resume', 'play'], ['skip this song', 'next'], ['previous track', 'previous'],
    ['Boot up laptop', 'wake'], ['turn on my computer', 'wake'], ['wake up the screen', 'wake screen'], ['can you please send me a screenshot?', 'screenshot'],
  ]) assert.equal(plainCommand(t), want, t);
  for (const t of ['screenshot the error and email it to me', 'send me the report', 'live music near me', 'lock in', 'play chess', 'what is on my calendar', 'ss of vs code'])
    assert.equal(plainCommand(t), null, t);

  for (const [t, want] of [
    ['Click enter', ['enter']], ['enter', ['enter']], ['Press tab and enter', ['tab', 'enter']], ['Click tab and enter', ['tab', 'enter']],
    ['esc', ['esc']], ['escape key', ['esc']], ['backspace 3 times', ['backspace', 'backspace', 'backspace']], ['press enter twice', ['enter', 'enter']],
    ['ctrl c', ['ctrl+c']], ['Ctrl+Shift+T', ['ctrl+shift+t']], ['alt tab', ['alt+tab']], ['press down arrow x3', ['down', 'down', 'down']],
    ['hit page down', ['pagedown']], ['press end', ['end']], ['press f5', ['f5']], ['ctrl a then backspace', ['ctrl+a', 'backspace']], ['press windows', ['win']],
  ]) assert.deepEqual(keysFor(t), want, t);
  // Words that only look like keys: "end" alone ends a chess game, "enter the room" is a request.
  for (const t of ['end', 'up', 'a', 'enter the room', 'click', 'tab c4', 'press', 'shift', 'ctrl ctrl c', 'ctrl c v', 'press f13', `press enter ${MAX_PRESSES + 1} times`, 'next', 'play'])
    assert.equal(keysFor(t), null, t);
  assert.equal(keyLabel(['ctrl+shift+t', 'enter', 'pagedown', 'esc']), 'Ctrl+Shift+T, Enter, Page Down, Esc');

  let fullOn = false, dark = false;
  const sent = [], files = [], keys = [], typed = [], started = [];
  const tr = { name: 'fake', max: 4000, check: async () => ({}), open: () => ({ close() {} }),
    send: async (tok, chat, text) => { sent.push(text); }, sendFile: async (tok, chat, f) => { files.push(f); return 'm1'; }, editFile: async () => {} };
  const phone = createPhone({ transports: { discord: tr }, app: () => 'discord', token: async () => 'tok', paired: () => ({ app: 'discord', chat: 'c', user: 'u' }), setPaired: async () => {},
    start: async (text) => { started.push(text); return `ag${started.length}`; }, full: () => fullOn,
    controls: { screenshot: async () => ({ name: 's.jpg', data: Buffer.from([0xff, 0xd8]) }), dark: async () => dark, wakeInfo: () => 'Wake-on-LAN: aa:bb',
      tap: async () => {}, key: async (k) => keys.push(k), type: async (t) => typed.push(t) } });
  const say = (text) => phone.handle({ chat: 'c', user: 'u', text, private: true, bot: false, date: Date.now() });
  const last = () => sent[sent.length - 1];

  await say('Click enter');
  assert.match(last(), /need Full control/, 'keys are full control, like typing');
  fullOn = true;
  await say('Click enter');
  assert.deepEqual(typed, ['\n'], 'Enter joins the typing queue');
  assert.equal(last(), '⌨️ Pressed Enter.');
  await say('Press tab and enter');
  assert.equal(typed.at(-1), '\t\n');
  await say('ctrl a then backspace');
  assert.deepEqual([keys.at(-1), typed.at(-1)], ['chord:ctrl+a', '\b'], 'a shortcut goes as a chord, then the typed key');
  await say('wake screen');
  assert.equal(keys.at(-1), 'chord:shift');
  assert.equal(started.length, 0, 'none of these started an agent');

  await say('Send me a ss of my laptop');
  assert.equal(files.at(-1).caption, 'Your screen right now.');
  dark = true;
  await say('screenshot');
  assert.match(files.at(-1).caption, /came out black: the screen is asleep or locked\. Send wake screen/);
  await say('Show me a live feed of my laptop');
  assert.match(files.at(-1).caption, /^🔴 Live for 60 s[^]*came out black/);
  await say('stop the live feed');
  assert.match(last(), /Stopped the live screen/);
  await say('Boot up laptop');
  assert.match(last(), /^✅ Your computer is on and awake[^]*For later: Wake-on-LAN: aa:bb/);
  assert.equal(started.length, 0);

  await say('end');
  assert.deepEqual(started, ['end'], 'with no chess game, "end" alone is a request');
  await say('help');
  assert.match(last(), /SEE YOUR SCREEN[^]*ctrl c[^]*Alfred can see and use your screen/);
  assert.ok(last().length < 1500, `help is short enough to read on a phone (${last().length})`);
}

// The command guide: "commands" sends everything, a few messages each under Discord's limit; full control adds its lines.
{
  const { guideMessages, GUIDE_VERSION } = await import('../commands.mjs');
  const plain = guideMessages({ full: false }), withFull = guideMessages({ full: true });
  assert.ok(plain.length >= 2 && plain.every((m) => m.length <= 1900), plain.map((m) => m.length).join(','));
  assert.match(plain[0], /^🤵 ALFRED: EVERYTHING YOU CAN ASK/);
  assert.ok(plain.join('\n').includes('live / live 120 / stop live'));
  assert.ok(plain.join('\n').includes('Turn on Full control'));
  assert.ok(withFull.join('\n').includes('tap: screen with a grid') && withFull.join('\n').includes('shutdown <PIN>'));
  assert.ok(GUIDE_VERSION);
  const sent = [];
  const tr = { max: 1900, check: async () => ({}), open: () => ({ close() {} }), send: async (tok, chat, text) => { sent.push(text); } };
  const phone = createPhone({ transports: { discord: tr }, app: () => 'discord', token: async () => 'tok', paired: () => ({ app: 'discord', chat: 'c', user: 'u' }), setPaired: async () => {}, start: async () => 'ag' });
  await phone.handle({ chat: 'c', user: 'u', text: 'commands', private: true, bot: false, date: Date.now() });
  assert.deepEqual(sent, plain, 'the whole guide, in order');
  sent.length = 0;
  await phone.handle({ chat: 'c', user: 'u', text: 'what can you do?', private: true, bot: false, date: Date.now() });
  assert.equal(sent.length, plain.length);
}
console.log('phone tests: passed');
