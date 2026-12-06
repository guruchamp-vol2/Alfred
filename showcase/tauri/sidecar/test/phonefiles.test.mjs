// The phone link's files and commands (phone.mjs): photos and files from the phone saved on the computer, files
// sent back only to the paired chat and through the read checks, the fixed list of commands (screenshot, lock,
// music), the send_to_phone tool, and each app's download and upload against a fake fetch. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_FILE, MAX_FILES, PHONE_COMMANDS, createPhone, discordTransport, fromTelegram, readForPhone, safeName, saveUnique,
  telegramTransport, wantedFile,
} from '../phone.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';

const OWNER = { user: '42', chat: 'dm-42', name: 'Dee' }, STRANGER = { user: '7', chat: 'dm-7', name: 'Eve' };
const msg = (who, text, files = []) => ({ chat: who.chat, user: who.user, name: who.name, text, private: true, bot: false, date: Date.now(), files });

function setup({ controls = {}, saveIncoming, fileMax } = {}) {
  const sent = [], files = [], downloads = [], started = [], saves = [];
  const tr = {
    name: 'fake', max: 4000, fileMax,
    send: async (tok, chat, text) => { sent.push({ chat, text }); },
    sendFile: async (tok, chat, f) => { files.push({ chat, ...f }); },
    download: async (tok, f) => { downloads.push(f.ref); if (f.ref === 'broken') throw new Error('gone'); return Buffer.from(`bytes of ${f.name}`); },
    open: () => ({ close() {} }),
  };
  let n = 0;
  const phone = createPhone({
    transports: { discord: tr, telegram: tr }, app: () => 'discord', token: async () => 'tok',
    paired: () => ({ app: 'discord', ...OWNER }), setPaired: async () => {},
    start: async (text, saved) => { started.push({ text, saved }); return `ag${++n}`; },
    saveIncoming: saveIncoming === undefined ? async (name, data) => { saves.push({ name, data: String(data) }); return `C:\\in\\${name}`; } : saveIncoming,
    controls,
  });
  return { phone, sent, files, downloads, started, saves, last: () => sent[sent.length - 1]?.text ?? '' };
}

// The commands are a fixed list.
assert.deepEqual([...PHONE_COMMANDS], ['screenshot', 'lock', 'pause', 'play', 'next', 'previous']);

// Which messages are asking for a file: a path, not a request that happens to start with "send".
for (const [t, want] of [
  ['send ~/Documents/notes.pdf', '~/Documents/notes.pdf'], ['get me notes.pdf', 'notes.pdf'], ['/send C:\\x\\a.txt', 'C:\\x\\a.txt'],
  ['send "C:\\my files\\report final.docx"', 'C:\\my files\\report final.docx'], ['send /etc/hosts', '/etc/hosts'],
  ['send me a summary of my day.', null], ['send me the report', null], ['get the weather', null], ['what is in notes.pdf', null],
  ['send "hello there"', null],
]) assert.equal(wantedFile(t), want, t);

// Names from the phone are made safe: no folders, no characters Windows refuses, no device names.
assert.equal(safeName('../../evil.exe'), 'evil.exe');
assert.equal(safeName('C:\\Windows\\a<b>.txt'), 'a_b_.txt');
assert.equal(safeName('CON.txt'), '_CON.txt');
assert.equal(safeName('...'), 'file');
assert.equal(safeName('x'.repeat(300) + '.jpeg').length, 100);
assert.ok(safeName('x'.repeat(300) + '.jpeg').endsWith('.jpeg'));

// Saving: a new file each time, never over one that's there, only where write_file could write.
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jv-phone-'));
  try {
    const dir = path.join(home, 'Downloads', 'Jarvis inbox');
    const a = await saveUnique(dir, 'photo.jpg', Buffer.from('one'), { home });
    const b = await saveUnique(dir, 'photo.jpg', Buffer.from('two'), { home });
    assert.equal(path.basename(a), 'photo.jpg');
    assert.equal(path.basename(b), 'photo (2).jpg');
    assert.equal(fs.readFileSync(a, 'utf8'), 'one', 'the first is kept');
    await assert.rejects(saveUnique(path.join(home, '.ssh'), 'authorized_keys', Buffer.from('x'), { home }), 'no writing into key folders');
    await assert.rejects(saveUnique(dir, 'x.txt', Buffer.from('x'), { home, readOnly: [dir] }), 'read-only folders stay read-only');

    // Sending: a file, through the read checks, 25 MB at most; a bare name is in their home folder.
    fs.writeFileSync(path.join(home, 'notes.txt'), 'hello');
    assert.equal(String((await readForPhone('notes.txt', { home })).data), 'hello');
    assert.equal((await readForPhone('~/notes.txt', { home })).name, 'notes.txt');
    await assert.rejects(readForPhone('', { home }), /Say which file/);
    await assert.rejects(readForPhone('~/missing.txt', { home }), /no file/);
    await assert.rejects(readForPhone('~/Downloads', { home }), /folder/);
    fs.mkdirSync(path.join(home, '.ssh'));
    fs.writeFileSync(path.join(home, '.ssh', 'id_ed25519'), 'secret');
    await assert.rejects(readForPhone('~/.ssh/id_ed25519', { home }), 'keys never go to the phone');
    fs.writeFileSync(path.join(home, '.env'), 'KEY=1');
    await assert.rejects(readForPhone('~/.env', { home }));
    const big = { stat: async () => ({ isFile: () => true, size: MAX_FILE + 1 }), readFile: async () => Buffer.alloc(0) };
    await assert.rejects(readForPhone('~/notes.txt', { home, fs: big }), /over 25 MB/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

// A photo with no words is saved and the phone told where; with a question an agent starts and sees it.
{
  const s = setup();
  await s.phone.handle(msg(OWNER, '', [{ name: 'photo-1.jpg', type: 'image/jpeg', size: 10, ref: 'r1' }]));
  assert.deepEqual(s.saves, [{ name: 'photo-1.jpg', data: 'bytes of photo-1.jpg' }]);
  assert.match(s.last(), /^Saved on your computer:\nC:\\in\\photo-1\.jpg$/);
  assert.equal(s.started.length, 0, 'a file alone starts nothing');

  await s.phone.handle(msg(OWNER, 'what is this?', [{ name: 'p.jpg', size: 10, ref: 'r2' }]));
  assert.deepEqual(s.started, [{ text: 'what is this?', saved: ['C:\\in\\p.jpg'] }]);

  // Too many, too big, or broken: the rest are still saved and the phone hears what wasn't.
  s.saves.length = 0;
  const many = Array.from({ length: MAX_FILES + 2 }, (_, i) => ({ name: `f${i}.txt`, size: 1, ref: `m${i}` }));
  many[0] = { name: 'huge.mov', size: MAX_FILE + 1, ref: 'h' };
  many[1] = { name: 'bad.txt', size: 1, ref: 'broken' };
  await s.phone.handle(msg(OWNER, '', many));
  assert.equal(s.saves.length, MAX_FILES - 2);
  assert.ok(!s.downloads.includes('h'), 'a file that says it is too big is not downloaded');
  assert.match(s.last(), /Not saved: huge\.mov \(over 25 MB\), bad\.txt \(gone\), 2 more \(5 at a time\)\./);

  // A stranger's file is never downloaded.
  s.downloads.length = 0;
  await s.phone.handle(msg(STRANGER, '', [{ name: 'x.exe', size: 1, ref: 'x' }]));
  assert.deepEqual(s.downloads, []);
}
{
  const s = setup({ saveIncoming: null });
  await s.phone.handle(msg(OWNER, '', [{ name: 'a.jpg', size: 1, ref: 'a' }]));
  assert.equal(s.last(), "I can't take files here.");
}

// The commands: each does only its own thing on the computer.
{
  const did = [];
  const s = setup({ controls: {
    screenshot: async () => { did.push('shot'); return { name: 'screen.jpg', data: Buffer.from('jpg') }; },
    press: async (k) => { did.push(`press ${k}`); return { ok: true }; },
    media: async (v) => { did.push(`media ${v}`); return v === 'pause' ? 'paused' : 'played'; },
    readFile: async (p) => { did.push(`read ${p}`); if (/secret/.test(p)) throw new Error('That file is off limits.'); return { name: path.basename(p), data: Buffer.from('doc') }; },
  } });
  await s.phone.handle(msg(OWNER, 'screenshot'));
  assert.deepEqual(s.files.pop(), { chat: OWNER.chat, name: 'screen.jpg', data: Buffer.from('jpg'), caption: 'Your screen right now.' });
  await s.phone.handle(msg(OWNER, '/lock'));
  assert.equal(s.last(), 'Locked your computer.');
  await s.phone.handle(msg(OWNER, 'Pause'));
  assert.equal(s.last(), 'Paused.');
  await s.phone.handle(msg(OWNER, 'play'));
  assert.equal(s.last(), 'Playing.');
  await s.phone.handle(msg(OWNER, 'next'));
  await s.phone.handle(msg(OWNER, 'previous'));
  await s.phone.handle(msg(OWNER, 'send ~/Documents/plan.pdf'));
  assert.equal(s.files.pop().name, 'plan.pdf');
  await s.phone.handle(msg(OWNER, 'send ~/secret.key'));
  assert.equal(s.last(), "I can't send that: That file is off limits.");
  assert.deepEqual(did, ['shot', 'press lock', 'media pause', 'media play', 'press next', 'press prev', 'read ~/Documents/plan.pdf', 'read ~/secret.key']);
  assert.equal(s.started.length, 0, 'commands start no agent');

  // "lock the door and..." is a request, not the command; so is a sentence that starts with send.
  await s.phone.handle(msg(OWNER, 'lock in a reminder for 5pm'));
  await s.phone.handle(msg(OWNER, 'send me a summary of my day.'));
  assert.equal(s.started.length, 2);
  assert.equal(did.length, 8);

  // A stranger's commands do nothing at all.
  await s.phone.handle(msg(STRANGER, 'lock'));
  await s.phone.handle(msg(STRANGER, 'screenshot'));
  await s.phone.handle(msg(STRANGER, 'send ~/Documents/plan.pdf'));
  assert.equal(did.length, 8);
}
{
  const s = setup({ controls: { press: async () => ({ ok: false, error: 'no lock here' }) } });
  await s.phone.handle(msg(OWNER, 'lock'));
  assert.equal(s.last(), "I couldn't lock it: no lock here.");
  await s.phone.handle(msg(OWNER, 'screenshot'));
  assert.equal(s.last(), "I can't take screenshots here.");
  await s.phone.handle(msg(OWNER, 'pause'));
  assert.equal(s.last(), "I couldn't reach the music controls.");
}
// A file over the app's limit is not uploaded.
{
  const s = setup({ fileMax: 4, controls: { readFile: async () => ({ name: 'big.zip', data: Buffer.alloc(10) }) } });
  await s.phone.handle(msg(OWNER, 'send big.zip'));
  assert.equal(s.files.length, 0);
  assert.match(s.last(), /too big/);
}

// What an agent from the phone made goes back with its answer (a few files, through the read checks).
{
  const reads = [];
  const s = setup({ controls: { readFile: async (p) => { reads.push(p); return { name: path.basename(p), data: Buffer.from('x') }; } } });
  await s.phone.handle(msg(OWNER, 'make me a chart'));
  const made = ['C:\\o\\a.png', 'C:\\o\\b.png', 'C:\\o\\c.png', 'C:\\o\\d.png'].map((p) => ({ path: p }));
  assert.equal(await s.phone.ended({ id: 'ag1', state: 'done', result: { text: 'Done.', files: [...made, { path: 'C:\\o', dir: true }] } }), true);
  assert.deepEqual(reads, ['C:\\o\\a.png', 'C:\\o\\b.png', 'C:\\o\\c.png'], 'three at most, no folders');
  assert.equal(s.files.length, 3);
  assert.ok(s.files.every((f) => f.chat === OWNER.chat));
}

// send_to_phone (the tool): only when the link is on and paired, to the paired chat.
{
  const s = setup({ controls: { readFile: async (p) => ({ name: path.basename(p), data: Buffer.from('pdf') }) } });
  await assert.rejects(s.phone.sendFile('~/a.pdf'), /off or not paired/, 'not running yet');
  await s.phone.start();
  assert.equal(await s.phone.sendFile('~/a.pdf', 'here you go'), 'Sent a.pdf to their phone (Discord).');
  assert.deepEqual(s.files.pop(), { chat: OWNER.chat, name: 'a.pdf', data: Buffer.from('pdf'), caption: 'here you go' });

  const calls = [];
  const { tools } = createTools({ allowActions: () => true, ui: () => {}, ask: async () => true, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: () => '', commitmentsText: () => '', userName: 'Dee',
    phone: { sendFile: async (p, c) => { calls.push([p, c]); return 'Sent.'; } } });
  const tool = tools.find((t) => t.name === 'send_to_phone');
  assert.ok(tool, 'the tool is there');
  assert.equal(await tool.execute({ path: '/x/report.pdf', caption: 'the report' }, {}), 'Sent.');
  assert.deepEqual(calls, [['/x/report.pdf', 'the report']]);
  const off = createTools({ allowActions: () => false, ui: () => {}, ask: async () => true, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: () => '', commitmentsText: () => '', userName: 'Dee', phone: { sendFile: async () => 'Sent.' } });
  await assert.rejects(off.tools.find((t) => t.name === 'send_to_phone').execute({ path: '/x/a.pdf' }, {}), 'actions off: nothing leaves');
  const none = createTools({ allowActions: () => true, ui: () => {}, ask: async () => true, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: () => '', commitmentsText: () => '', userName: 'Dee' });
  await assert.rejects(none.tools.find((t) => t.name === 'send_to_phone').execute({ path: '/x/a.pdf' }, {}), /not set up/);
  assert.deepEqual(activityOf('send_to_phone', { path: '/x/report.pdf' }), ['Sending report.pdf to your phone', 'Sent report.pdf to your phone']);
}

// Discord: files only from Discord's own servers; uploads as one multipart message; the token never in errors.
{
  const asked = [];
  const fetchImpl = async (u, init = {}) => {
    asked.push({ u: String(u), init });
    if (String(u).includes('/messages')) return { status: 200, ok: true, json: async () => ({}) };
    return { ok: true, status: 200, headers: { get: () => '3' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  };
  const d = discordTransport({ fetchImpl });
  assert.equal(d.fileMax, 10 << 20);
  assert.deepEqual([...await d.download('tok', { ref: 'https://cdn.discordapp.com/attachments/1/2/a.png' })], [1, 2, 3]);
  await assert.rejects(d.download('tok', { ref: 'https://evil.example/a.png' }), /isn't on Discord's servers/);
  await assert.rejects(d.download('tok', { ref: 'http://cdn.discordapp.com/a.png' }), /isn't on Discord's servers/, 'https only');
  await assert.rejects(d.download('tok', { ref: 'not a url' }), /no address/);
  await d.sendFile('tok', 'dm-42', { name: 'a.pdf', data: Buffer.from('pdf'), caption: 'hi' });
  const up = asked.pop();
  assert.equal(up.u, 'https://discord.com/api/v10/channels/dm-42/messages');
  assert.equal(up.init.headers.authorization, 'Bot tok');
  assert.equal(JSON.parse(up.init.body.get('payload_json')).content, 'hi');
  assert.equal(up.init.body.get('files[0]').name, 'a.pdf');

  const fail = discordTransport({ fetchImpl: async () => ({ status: 403, json: async () => ({ message: 'Missing Access for tok' }) }) });
  await assert.rejects(fail.sendFile('tok', 'c', { name: 'a', data: Buffer.from('x') }), (e) => !e.message.includes('tok') || /…/.test(e.message));
  const huge = discordTransport({ fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => String(MAX_FILE + 1) }, arrayBuffer: async () => new ArrayBuffer(0) }) });
  await assert.rejects(huge.download('tok', { ref: 'https://cdn.discordapp.com/a' }), /over 25 MB/, 'a claimed size over the cap is refused before reading');
}

// Telegram: photos (the biggest size) and documents become files, the caption the text; downloads go through getFile.
{
  const m = fromTelegram({ message: { message_id: 9, chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Dee' }, date: 1, caption: 'what is this?',
    photo: [{ file_id: 'small', file_size: 10 }, { file_id: 'big', file_size: 900 }], document: { file_id: 'doc', file_name: 'a.pdf', mime_type: 'application/pdf', file_size: 50 } } });
  assert.equal(m.text, 'what is this?');
  assert.deepEqual(m.files, [{ name: 'photo-9.jpg', type: 'image/jpeg', size: 900, ref: 'big' }, { name: 'a.pdf', type: 'application/pdf', size: 50, ref: 'doc' }]);
  assert.equal(fromTelegram({ message: { chat: { id: 1 }, from: { id: 1 } } }), null, 'nothing to act on');

  const asked = [];
  const fetchImpl = async (u, init = {}) => {
    asked.push(String(u));
    if (String(u).endsWith('/getFile')) return { status: 200, json: async () => ({ ok: true, result: { file_path: 'photos/f.jpg' } }) };
    if (String(u).endsWith('/sendDocument')) { asked.push(init.body.get('chat_id'), init.body.get('caption'), init.body.get('document').name); return { status: 200, json: async () => ({ ok: true, result: {} }) }; }
    return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => new Uint8Array([7]).buffer };
  };
  const t = telegramTransport({ fetchImpl });
  assert.deepEqual([...await t.download('123:abc', { ref: 'big' })], [7]);
  assert.deepEqual(asked.splice(0), ['https://api.telegram.org/bot123:abc/getFile', 'https://api.telegram.org/file/bot123:abc/photos/f.jpg']);
  await t.sendFile('123:abc', 5, { name: 'a.pdf', data: Buffer.from('x'), caption: 'here' });
  assert.deepEqual(asked, ['https://api.telegram.org/bot123:abc/sendDocument', '5', 'here', 'a.pdf']);
  const gone = telegramTransport({ fetchImpl: async () => ({ status: 200, json: async () => ({ ok: true, result: {} }) }) });
  await assert.rejects(gone.download('123:abc', { ref: 'x' }), /20 MB/);
  const err = telegramTransport({ fetchImpl: async (u) => (String(u).endsWith('/getFile') ? { status: 200, json: async () => ({ ok: true, result: { file_path: 'f' } }) } : { ok: false, status: 404 }) });
  await assert.rejects(err.download('123:abc', { ref: 'x' }), (e) => !e.message.includes('123:abc'), 'the token is never in the error');
}

// The sidecar saves phone files in Downloads/Jarvis inbox and sends through the read checks.
{
  const src = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(src, /PHONE_INBOX = path\.join\(downloadsDir\(HOME\), 'Jarvis inbox'\)/);
  assert.match(src, /readFile: \(p\) => readForPhone\(p, \{ home: HOME \}\)/);
  assert.match(src, /phone: \{ sendFile: \(p, c\) => phone\.sendFile\(p, c\) \}/);
}
console.log('phone files ok');
