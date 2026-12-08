// Full control from the phone: the PIN (hashed, a few tries, then off), risky steps approved on the phone, power,
// the clipboard, keeping awake, alerts, voice messages, and agents that may use the screen only when it is on
// (phone.mjs, devices.mjs, agents.mjs). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PIN_TRIES, createPhone, fromTelegram, isAudio, phoneBrief, pinHash, pinMatches } from '../phone.mjs';
import {
  ALERT_KINDS, MAX_ALERTS, POWER_DELAY, POWER_VERBS, clipGet, clipSet, createAlerts, createKeepAwake, createWakeWatch, downloads, power, powerCommand, wakeCards, wakeText,
} from '../devices.mjs';
import { OPERATOR_TOOLS, agentSystem, toolsFor } from '../agents.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const OWNER = { user: '42', chat: 'dm-42', name: 'Dee' }, STRANGER = { user: '7', chat: 'dm-7', name: 'Eve' };
const msg = (who, text, extra = {}) => ({ chat: who.chat, user: who.user, name: who.name, text, private: true, bot: false, date: Date.now(), files: [], ...extra });

// ---------------------------------------------------------------- the PIN
{
  const h = pinHash('4821');
  assert.match(h, /^[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.ok(!h.includes('4821'), 'never the PIN itself');
  assert.notEqual(pinHash('4821'), h, 'salted');
  assert.equal(pinMatches('4821', h), true);
  assert.equal(pinMatches('4822', h), false);
  assert.equal(pinMatches('', h), false);
  assert.equal(pinMatches('4821', ''), false);
  assert.equal(pinMatches('4821', 'junk'), false);
  assert.throws(() => pinHash('12'), /4 to 8 digits/);
  assert.throws(() => pinHash('abcd'), /4 to 8 digits/);
}

function setup({ full = true, pinSet = true, transcribe, fileTypes } = {}) {
  const sent = [], answers = [], forgot = [], did = [];
  let isFull = full, locked = 0;
  const stored = pinSet ? pinHash('4821') : null;
  const tr = {
    name: 'fake', max: 4000,
    send: async (tok, chat, text) => { sent.push({ chat, text }); },
    sendFile: async () => {},
    download: async (tok, f) => Buffer.from(`audio ${f.name}`),
    forget: async (tok, chat, id) => { forgot.push(id); },
    open: () => ({ close() {} }),
  };
  let n = 0;
  const started = [];
  const phone = createPhone({
    transports: { discord: tr, telegram: tr }, app: () => 'discord', token: async () => 'tok',
    paired: () => ({ app: 'discord', ...OWNER }), setPaired: async () => {},
    start: async (text, saved) => { started.push({ text, saved }); return `ag${++n}`; },
    saveIncoming: async (name) => `C:\\in\\${name}`,
    full: () => isFull, pin: async () => stored, onPinLock: () => { isFull = false; locked++; },
    answer: (id, yes) => { answers.push([id, yes]); return true; },
    controls: {
      clipboard: { get: async () => { did.push('clip get'); return 'copied text'; }, set: async (t) => { did.push(`clip set ${t}`); return t.length; } },
      battery: async () => ({ percent: 57, charging: false }),
      awake: { on: () => false, set: (v) => { did.push(`awake ${v}`); return v; } },
      wakeInfo: () => 'WAKE INFO',
      power: async (v) => { did.push(`power ${v}`); return { ok: true }; },
      alerts: { add: async (k, v) => { did.push(`alert ${k} ${v ?? ''}`.trim()); return 'OK alert'; }, list: () => ['1. when battery below 20%'], clear: () => 1 },
      transcribe,
    },
  });
  return { phone, sent, answers, forgot, did, started, last: () => sent[sent.length - 1]?.text ?? '', get full() { return isFull; }, get locked() { return locked; } };
}

// ---------------------------------------------------------------- approvals on the phone
{
  const s = setup();
  await s.phone.start();
  await s.phone.handle(msg(OWNER, 'open spotify and play my liked songs'));
  assert.equal(s.started.length, 1);
  // A step from an agent that isn't the phone's: not sent there.
  assert.equal(await s.phone.askApproval('other', 'delete everything?'), false);
  assert.equal(await s.phone.askApproval('ag1', 'Click "Play" in Spotify?'), true);
  assert.match(s.last(), /^🔐 Alfred needs your OK: Click "Play" in Spotify\?\nReply yes <PIN> to allow, or no\.$/);
  assert.equal(s.phone.state().waiting, 1);
  // A stranger can't approve, even with the right PIN.
  await s.phone.handle(msg(STRANGER, 'yes 4821'));
  assert.deepEqual(s.answers, []);
  // yes without the PIN: asks for it; yes with it: allowed, and the message with the PIN is deleted.
  await s.phone.handle(msg(OWNER, 'yes'));
  assert.match(s.last(), /^Add your PIN/);
  assert.deepEqual(s.answers, []);
  await s.phone.handle(msg(OWNER, 'yes 4821', { id: 'm9' }));
  assert.deepEqual(s.answers, [['ag1', true]]);
  assert.deepEqual(s.forgot, ['m9'], 'the PIN does not stay in the chat');
  assert.equal(s.last(), 'Approved (#1). It carries on.');
  assert.equal(s.phone.state().waiting, 0);
  await s.phone.handle(msg(OWNER, 'yes 4821'));
  assert.equal(s.last(), 'Nothing is waiting for your OK.');

  // Two waiting: numbered; no needs no PIN.
  await s.phone.handle(msg(OWNER, 'tidy my downloads'));
  await s.phone.askApproval('ag1', 'first?');
  await s.phone.askApproval('ag2', 'second?');
  assert.match(s.last(), /#3: second\?\nReply yes #3 <PIN>/);
  await s.phone.handle(msg(OWNER, 'no 3'));
  assert.deepEqual(s.answers.at(-1), ['ag2', false]);
  await s.phone.handle(msg(OWNER, 'yes 9 4821'));
  assert.match(s.last(), /There's no #9/);
  await s.phone.handle(msg(OWNER, 'status'));
  assert.match(s.last(), /Waiting for your OK: #2/);
  // Answered at the computer: no longer waiting here.
  s.phone.approvalGone('ag1');
  assert.equal(s.phone.state().waiting, 0);
}
// Wrong PINs: a few tries, then full control turns off and the waiting step is refused.
{
  const s = setup();
  await s.phone.start();
  await s.phone.handle(msg(OWNER, 'do a thing'));
  await s.phone.askApproval('ag1', 'risky?');
  for (let i = 1; i < PIN_TRIES; i++) { await s.phone.handle(msg(OWNER, 'yes 0000')); assert.match(s.last(), /^Wrong PIN/); }
  assert.deepEqual(s.answers, []);
  await s.phone.handle(msg(OWNER, 'yes 1111'));
  assert.match(s.last(), /full control is now off/);
  assert.equal(s.full, false);
  assert.equal(s.locked, 1);
  assert.deepEqual(s.answers, [['ag1', false]], 'the waiting step is refused');
  // Now the right PIN does nothing until it's turned on at the computer.
  await s.phone.handle(msg(OWNER, 'restart 4821'));
  assert.match(s.last(), /Turn on Full control at the computer/);
  assert.ok(!s.did.includes('power restart'));
}
// Full control off: steps wait at the computer, and the phone hears so.
{
  const s = setup({ full: false });
  await s.phone.start();
  await s.phone.handle(msg(OWNER, 'do a thing'));
  assert.equal(await s.phone.askApproval('ag1', 'risky?'), true);
  assert.match(s.last(), /^⏸ Waiting for your yes at the computer: risky\?/);
  assert.equal(s.phone.state().waiting, 0);
  await s.phone.handle(msg(OWNER, 'help'));
  assert.match(s.last(), /not your screen/);
  assert.doesNotMatch(s.last(), /shutdown <PIN>/);
}
// No PIN set: nothing can be approved from the phone.
{
  const s = setup({ pinSet: false });
  await s.phone.start();
  await s.phone.handle(msg(OWNER, 'sleep 1234'));
  assert.match(s.last(), /There's no PIN yet/);
  assert.ok(!s.did.includes('power sleep'));
}

// ---------------------------------------------------------------- commands on the computer
{
  const s = setup();
  await s.phone.start();
  await s.phone.handle(msg(OWNER, 'help'));
  assert.match(s.last(), /Full control is on/);
  assert.match(s.last(), /shutdown <PIN>/);
  await s.phone.handle(msg(OWNER, 'clip'));
  assert.equal(s.last(), '📋 copied text');
  await s.phone.handle(msg(OWNER, 'copy: hello there'));
  assert.match(s.last(), /Copied to your computer's clipboard \(11 characters\)/);
  await s.phone.handle(msg(OWNER, 'battery'));
  assert.equal(s.last(), '🔋 57%, on battery.');
  await s.phone.handle(msg(OWNER, 'awake'));
  await s.phone.handle(msg(OWNER, 'awake off'));
  await s.phone.handle(msg(OWNER, 'wake'));
  assert.match(s.last(), /^✅ Your computer is on and awake[^]*For later: WAKE INFO$/);
  // Power needs the PIN, and says so before it acts (after sleep the message couldn't go).
  await s.phone.handle(msg(OWNER, 'shutdown'));
  assert.match(s.last(), /^Add your PIN: shutdown/);
  await s.phone.handle(msg(OWNER, 'shut down 4821', { id: 'p1' }));
  assert.match(s.sent.at(-1).text, /Shutting down in a minute/);
  await s.phone.handle(msg(OWNER, 'cancel'));
  assert.equal(s.last(), 'Cancelled.');
  await s.phone.handle(msg(OWNER, 'sleep 4821'));
  assert.equal(s.last(), '😴 Going to sleep now.');
  await s.phone.handle(msg(OWNER, 'alert battery 15%'));
  await s.phone.handle(msg(OWNER, 'alert closed chrome'));
  await s.phone.handle(msg(OWNER, 'alert download'));
  await s.phone.handle(msg(OWNER, 'alerts'));
  assert.match(s.last(), /^Alerts:\n1\. when battery below 20%/);
  await s.phone.handle(msg(OWNER, 'alerts off'));
  assert.deepEqual(s.did, ['clip get', 'clip set hello there', 'awake true', 'awake false', 'power shutdown', 'power cancel', 'power sleep', 'alert battery 15', 'alert app_closed chrome', 'alert download']);
  assert.ok(s.forgot.includes('p1'));
  assert.equal(s.started.length, 0, 'commands start no agent');
  // Sentences that start like a command are requests.
  await s.phone.handle(msg(OWNER, 'copy the report into my notes folder please'));
  await s.phone.handle(msg(OWNER, 'sleep well jarvis'));
  await s.phone.handle(msg(OWNER, 'what is my battery health'));
  assert.equal(s.started.length, 3, 'requests that start like a command go to an agent');
  // A stranger's commands do nothing.
  const before = s.did.length;
  for (const t of ['clip', 'copy: x', 'awake', 'restart 4821', 'alert download']) await s.phone.handle(msg(STRANGER, t));
  assert.equal(s.did.length, before);
}

// ---------------------------------------------------------------- voice messages
{
  const heard = [];
  const s = setup({ transcribe: async (p) => { heard.push(p); return /voice-1/.test(p) ? 'battery' : 'what is the weather tomorrow'; } });
  await s.phone.start();
  await s.phone.handle(msg(OWNER, '', { files: [{ name: 'voice-1.ogg', type: 'audio/ogg', size: 10, ref: 'v1' }] }));
  assert.deepEqual(heard, ['C:\\in\\voice-1.ogg']);
  assert.equal(s.sent.at(-2).text, '🎤 "battery"');
  assert.equal(s.last(), '🔋 57%, on battery.', 'a spoken command works like a typed one');
  await s.phone.handle(msg(OWNER, '', { files: [{ name: 'voice-2.ogg', type: 'audio/ogg', size: 10, ref: 'v2' }] }));
  assert.deepEqual(s.started.at(-1), { text: 'what is the weather tomorrow', saved: [] });
  const quiet = setup({ transcribe: async () => '' });
  await quiet.phone.start();
  await quiet.phone.handle(msg(OWNER, '', { files: [{ name: 'voice-3.ogg', type: 'audio/ogg', size: 10, ref: 'v3' }] }));
  assert.match(quiet.last(), /couldn't make out the voice message/);
  assert.equal(isAudio({ name: 'a.OGG' }), true);
  assert.equal(isAudio({ type: 'audio/mpeg', name: 'x' }), true);
  assert.equal(isAudio({ name: 'a.jpg', type: 'image/jpeg' }), false);
  const tg = fromTelegram({ message: { message_id: 5, chat: { id: 1, type: 'private' }, from: { id: 1 }, date: 1, voice: { file_id: 'vf', file_size: 99, mime_type: 'audio/ogg' } } });
  assert.deepEqual(tg.files, [{ name: 'voice-5.ogg', type: 'audio/ogg', size: 99, ref: 'vf' }]);
  assert.equal(tg.id, '5');
}

// ---------------------------------------------------------------- notifications
{
  const s = setup();
  assert.equal(await s.phone.notify('hi'), false, 'not running: nothing sent');
  await s.phone.start();
  assert.equal(await s.phone.notify('💻 on'), true);
  assert.deepEqual(s.sent.at(-1), { chat: OWNER.chat, text: '💻 on' });
}

// ---------------------------------------------------------------- agents with the screen
{
  const all = ['read_file', 'run_command', 'web_search', 'take_screenshot', 'act_in_app', 'open', 'read_window', 'list_windows', 'draw', 'remember_commitment'].map((name) => ({ name }));
  const names = (l) => l.map((t) => t.name);
  assert.ok(!names(toolsFor('researcher', all)).some((n) => OPERATOR_TOOLS.includes(n)), 'no screen without full control');
  const full = names(toolsFor('researcher', all, true));
  for (const n of OPERATOR_TOOLS) assert.ok(full.includes(n), `${n} with full control`);
  assert.ok(full.includes('run_command') && !full.includes('draw') && !full.includes('remember_commitment'), 'the chat\'s own tools stay the chat\'s');
  assert.match(agentSystem('researcher', { dir: 'x' }), /can't see the screen/);
  assert.doesNotMatch(agentSystem('researcher', { dir: 'x', screen: true }), /can't see the screen/);
  assert.match(agentSystem('researcher', { dir: 'x', screen: true }), /never submit, send, buy or delete unless the brief clearly asks for exactly that \(otherwise ask first\)/);
  assert.match(phoneBrief('x', 'Dee', true), /approve it there with their PIN/);
  assert.match(phoneBrief('x', 'Dee'), /can't see or use their screen/);
  const agents = read('../agents.mjs'), run = read('../agentrun.mjs'), side = read('../sidekick.mjs');
  assert.match(run, /toolsFor\(a\.type, all, !!a\.screen\)/);
  assert.match(agents, /type === 'operator' \|\| screen\) && running\(\)\.some\(\(x\) => x\.type === 'operator' \|\| x\.screen\)/, 'one agent on the screen at a time');
  assert.match(agents, /config\.onAsk\?\.\(a\.id, a\.ask\.question\)/);
  assert.match(side, /screen: phoneFull\(\)/);
  assert.match(side, /const phoneFull = \(\) => !!config\.phoneFull && !!config\.phonePinSet;/, 'never without a PIN');
  assert.match(side, /phoneFull: false,/, 'off by default');
  assert.match(side, /secrets\.set\(PIN_SECRET, pinHash\(pin\)\)/, 'the PIN is kept hashed, in the key store');
}

// ---------------------------------------------------------------- devices.mjs
{
  assert.deepEqual([...POWER_VERBS], ['sleep', 'restart', 'shutdown', 'cancel']);
  assert.equal(POWER_DELAY, 60);
  assert.deepEqual(powerCommand('restart', 'win32'), ['shutdown.exe', ['/r', '/t', '60', '/c', 'Alfred: restarting, as asked from your phone. Run "shutdown /a" to cancel.']]);
  assert.deepEqual(powerCommand('cancel', 'win32'), ['shutdown.exe', ['/a']]);
  assert.equal(powerCommand('format', 'win32'), null);
  assert.deepEqual(powerCommand('sleep', 'darwin'), ['pmset', ['sleepnow']]);
  assert.deepEqual(powerCommand('sleep', 'linux'), ['systemctl', ['suspend']]);
  const calls = [];
  const run = async (cmd, args, o = {}) => { calls.push({ cmd, args, input: o.input ?? null }); return { ok: true, out: 'line1\r\nline2\r\n' }; };
  assert.deepEqual(await power('rm -rf', { run }), { ok: false, error: 'unknown' });
  assert.equal(calls.length, 0);
  await power('sleep', { platform: 'win32', run });
  assert.equal(calls.pop().cmd, 'powershell.exe');
  // The clipboard: text only ever through stdin, never in the command.
  const evil = '"; Remove-Item C:\\ -Recurse; "';
  await clipSet(evil, { platform: 'win32', run });
  const c = calls.pop();
  assert.equal(c.input, evil);
  assert.ok(!c.args.join(' ').includes('Remove-Item'), 'no clipboard text on the command line');
  assert.equal((await clipSet('x'.repeat(9000), { platform: 'darwin', run })), 4000, 'kept short');
  assert.equal(await clipGet({ platform: 'win32', run }), 'line1\r\nline2');
  await assert.rejects(clipGet({ platform: 'win32', run: async () => ({ ok: false, out: '' }) }), /couldn't read/);

  // Keep awake: one helper process at a time, killed on off.
  const spawned = [];
  const ka = createKeepAwake({ platform: 'win32', spawnImpl: (cmd, args) => { const p = { cmd, killed: false, on() {}, kill() { p.killed = true; } }; spawned.push(p); return p; } });
  assert.equal(ka.set(true), true);
  ka.set(true);
  assert.equal(spawned.length, 1);
  assert.equal(ka.set(false), false);
  assert.equal(spawned[0].killed, true);

  // Wake info: real cards only, with their MAC addresses.
  const cards = wakeCards({
    Ethernet: [{ internal: false, mac: 'aa:bb:cc:dd:ee:ff', family: 'IPv4', address: '192.168.1.5' }],
    'vEthernet (WSL)': [{ internal: false, mac: '00:15:5d:00:00:01', family: 'IPv4', address: '172.20.0.1' }],
    'Loopback Pseudo-Interface 1': [{ internal: true, mac: '00:00:00:00:00:00', family: 'IPv4', address: '127.0.0.1' }],
  });
  assert.deepEqual(cards, [{ name: 'Ethernet', mac: 'AA:BB:CC:DD:EE:FF', ip: '192.168.1.5' }]);
  assert.match(wakeText(cards), /AA:BB:CC:DD:EE:FF/);
  assert.match(wakeText([]), /fully off can't be started by a message/);

  // Downloads: unfinished files don't count as finished.
  const d = await downloads('X', { readdir: async () => ['a.zip', 'b.zip.crdownload', 'c.part'], stat: async () => ({ isFile: () => true, size: 5 }) });
  assert.deepEqual([...d.files.keys()], ['a.zip']);
  assert.equal(d.busy, true);
}

// Alerts: each fires once, then ends.
{
  let bat = { percent: 50, charging: false }, apps = new Set(['chrome', 'code']), dl = { files: new Map([['old.zip', 1]]), busy: true };
  const told = [];
  const al = createAlerts({ sense: { battery: async () => bat, running: async () => apps, downloads: async () => dl }, notify: async (t) => { told.push(t); } });
  assert.deepEqual([...ALERT_KINDS], ['battery', 'charged', 'download', 'app_closed']);
  assert.match(await al.add('battery', '20'), /battery below 20%/);
  await al.add('charged', '90');
  await al.add('app_closed', 'Chrome.exe');
  await al.add('download');
  await assert.rejects(al.add('app_closed', 'notepad'), /isn't running/);
  await assert.rejects(al.add('battery', '0'), /1 to 100/);
  await assert.rejects(al.add('nuke'), /Alerts:/);
  assert.equal(al.list().length, 4);
  assert.deepEqual(await al.check(), []);
  bat = { percent: 19, charging: false };
  apps = new Set(['code']);
  dl = { files: new Map([['old.zip', 1], ['new.iso', 9]]), busy: false };
  const fired = await al.check();
  assert.equal(fired.length, 3);
  assert.ok(told.some((t) => /19%\. Plug it in/.test(t)));
  assert.ok(told.some((t) => /chrome has closed/.test(t)));
  assert.ok(told.some((t) => /Download finished: new\.iso/.test(t)));
  assert.deepEqual(await al.check(), [], 'each once');
  bat = { percent: 95, charging: true };
  assert.equal((await al.check()).length, 1);
  assert.equal(al.list().length, 0);
  for (let i = 0; i < MAX_ALERTS; i++) await al.add('download');
  await assert.rejects(al.add('download'), /already 10/);
  assert.equal(al.clear(), MAX_ALERTS);
  const none = createAlerts({ sense: { battery: async () => null, running: async () => apps, downloads: async () => dl }, notify: async () => {} });
  await assert.rejects(none.add('battery', '20'), /no battery/);
}
// Waking: a timer that finds a long gap.
{
  let t = 0, tick;
  const woke = [];
  createWakeWatch({ onWake: (gap) => woke.push(gap), every: 1000, now: () => t, setIntervalImpl: (f) => { tick = f; return {}; } });
  t = 1000; tick();
  t = 2100; tick();
  assert.deepEqual(woke, []);
  t = 600_000; tick();
  assert.deepEqual(woke, [597_900]);
}

// ---------------------------------------------------------------- the chat's phone_alert tool
{
  const calls = [];
  const base = { allowActions: () => true, ui: () => {}, ask: async () => true, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: () => '', commitmentsText: () => '', userName: 'Dee' };
  const { tools } = createTools({ ...base, phone: { alert: async (k, v) => { calls.push([k, v]); return 'OK'; }, notify: async (t) => { calls.push(['say', t]); return true; } } });
  const t = tools.find((x) => x.name === 'phone_alert');
  assert.equal(await t.execute({ kind: 'download' }), 'OK');
  assert.equal(await t.execute({ kind: 'message', value: 'done!' }), 'Sent to their phone.');
  assert.deepEqual(calls, [['download', undefined], ['say', 'done!']]);
  await assert.rejects(createTools(base).tools.find((x) => x.name === 'phone_alert').execute({ kind: 'download' }), /not set up/);
  assert.deepEqual(activityOf('phone_alert', { kind: 'battery' }), ['Setting a phone alert', 'Set a phone alert']);
}

// ---------------------------------------------------------------- the page and the panel
{
  const page = read('../../../desktop.html'), host = read('../../../jarvis/host.js'), dec = read('../../../jarvis/decode.js'), panel = read('../../../panel/panel.js');
  assert.match(page, /jarvis\/decode\.js/);
  assert.match(host, /m\.kind === 'decode_audio'/);
  assert.doesNotMatch(dec, /fetch\(|XMLHttpRequest|WebSocket/, 'voice messages are decoded here, never sent anywhere');
  assert.match(panel, /panel_phonepin/);
  assert.match(panel, /act\('phonefull'\)/);
  // The WAV writer makes a valid 16 kHz mono file.
  const window = {};
  (await import('node:vm')).runInNewContext(dec, { window, atob, btoa, Uint8Array, DataView, ArrayBuffer, Math, String });
  const w = window.Alfred.decodeAudio.wav(new Float32Array([0, 1, -1, 0.5]));
  const b = Buffer.from(w);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.readUInt32LE(24), 16000);
  assert.equal(b.readUInt16LE(22), 1);
  assert.equal(b.readInt16LE(46), 32767);
  assert.equal(b.readInt16LE(48), -32768);
}
console.log('remote control ok');
