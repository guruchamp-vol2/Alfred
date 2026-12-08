// Dictation anywhere, homework mode and flashcards, focus stats and pomodoro, app updates (winget), find my PC and
// files from the phone, window control by hand, and battery saver. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dictationChunk, dictationText, stopsDictation } from '../dictate.mjs';
import { BOX_DAYS, createDecks, homeworkLine, nextCard, review } from '../study.mjs';
import { breakAfter, chart, createFocusStats, dayKey, streak, week } from '../focusstats.mjs';
import { parseUpgrades, upgradeArgs, upgradesText } from '../winget.mjs';
import { findFiles, hitsText, parseQuery, score } from '../findfiles.mjs';
import { saverOn } from '../smarts.mjs';
import { createPhone } from '../phone.mjs';
import { menuItems } from '../traymenu.mjs';
import { AIR_MODES, AIR_HELP, TYPING_MODES } from '../air.mjs';
import { createTools } from '../tools.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const DAY = 864e5;

// ---------------------------------------------------------------- dictation
{
  assert.equal(dictationText('hello comma how are you question mark'), 'hello, how are you?');
  assert.equal(dictationText('dear Sam new line thanks for lunch full stop see you soon'), 'dear Sam\nthanks for lunch. See you soon');
  assert.equal(dictationText('it costs open bracket roughly close bracket ten pounds'), 'it costs (roughly) ten pounds');
  assert.equal(dictationText('Hello. Comma world.'), 'Hello, world.', "the recogniser's own full stop before a spoken mark goes");
  assert.equal(dictationChunk('first line new line'), 'first line\n');
  assert.equal(dictationChunk('yes'), 'yes ');
  assert.equal(dictationChunk('   '), '');
  for (const t of ['stop dictation', 'End dictation.', 'stop typing', 'dictation off']) assert.equal(stopsDictation(t), true, t);
  assert.equal(stopsDictation('I want to stop smoking'), false);
}

// ---------------------------------------------------------------- flashcards and homework
{
  const now = 1_000 * DAY;
  assert.deepEqual([review({ box: 0 }, true, now).box, review({ box: 2 }, true, now).box, review({ box: 5 }, false, now).box], [1, 3, 1]);
  assert.equal(review({ box: 1 }, true, now).due, now + BOX_DAYS[2] * DAY);
  assert.equal(review({ box: BOX_DAYS.length - 1 }, true, now).box, BOX_DAYS.length - 1, 'the top box is the top');
  const cards = [{ id: 1, box: 0, due: now }, { id: 2, box: 3, due: now - DAY }, { id: 3, box: 1, due: now + DAY }];
  assert.equal(nextCard(cards, now).id, 2, 'due ones before new ones');
  assert.equal(nextCard([{ id: 3, box: 1, due: now + DAY }], now), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-decks-'));
  try {
    let t = now;
    const D = createDecks({ file: path.join(dir, 'f.json'), now: () => t });
    assert.deepEqual(await D.add('Biology', [{ q: 'Powerhouse of the cell?', a: 'Mitochondria' }, { q: 'Powerhouse of the cell?', a: 'dup' }, { q: '', a: 'x' }, { q: 'DNA stands for?', a: 'Deoxyribonucleic acid' }]), { deck: 'Biology', added: 2, total: 2 });
    const c = await D.next('biology');
    assert.equal(c.deck, 'Biology'); assert.equal(c.left, 2);
    await D.answer('Biology', c.id, true);
    const c2 = await D.next('Biology');
    assert.notEqual(c2.id, c.id);
    await D.answer('Biology', c2.id, false);
    t += 2 * DAY;
    assert.equal((await D.list())[0].due, 2, 'both back after two days');
    await assert.rejects(D.answer('Biology', 99, true), /No card #99/);
    assert.equal(await D.remove('biology'), true);
    assert.equal(await D.next('Biology'), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.match(homeworkLine('Dee'), /teach rather than tell/);
}

// ---------------------------------------------------------------- focus stats and pomodoro
{
  const now = new Date(2026, 11, 10, 15).getTime();
  const days = { [dayKey(now)]: { minutes: 50 }, [dayKey(now - DAY)]: { minutes: 25 }, [dayKey(now - 2 * DAY)]: { minutes: 75 }, [dayKey(now - 4 * DAY)]: { minutes: 25 } };
  assert.equal(streak(days, now), 3);
  assert.equal(streak({ [dayKey(now - DAY)]: { minutes: 5 } }, now), 1, 'nothing yet today keeps yesterday\'s streak');
  const w = week(days, now);
  assert.equal(w.length, 7); assert.equal(w[6].minutes, 50); assert.equal(w[5].minutes, 25);
  assert.match(chart(w), /75 min/);
  assert.deepEqual([1, 2, 3, 4, 8].map(breakAfter), [5, 5, 5, 15, 15]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-focus-'));
  try {
    const F = createFocusStats({ file: path.join(dir, 's.json'), now: () => now });
    await F.add(25); await F.add(10, false); await F.add(0.2);
    const s = await F.summary();
    assert.deepEqual([s.today, s.blocksToday, s.streak], [35, 2, 1], 'under a minute isn\'t counted');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- app updates
{
  const out = '\r   - \r   \\ \rName              Id                   Version   Available  Source\r\n-------------------------------------------------------------------\r\nGoogle Chrome     Google.Chrome        120.0.1   121.0.2    winget\r\nVLC media player  VideoLAN.VLC         3.0.18    3.0.20     winget\r\n2 upgrades available.\r\n';
  const list = parseUpgrades(out);
  assert.deepEqual(list.map((a) => [a.name, a.id, a.version, a.available]), [['Google Chrome', 'Google.Chrome', '120.0.1', '121.0.2'], ['VLC media player', 'VideoLAN.VLC', '3.0.18', '3.0.20']]);
  assert.deepEqual(parseUpgrades('No installed package found matching input criteria.'), []);
  assert.deepEqual(upgradeArgs('Google.Chrome').slice(0, 4), ['upgrade', '--id', 'Google.Chrome', '--exact']);
  assert.throws(() => upgradeArgs('x & del C:\\'), /isn't an app id/, 'only ids from the list, nothing that could be a command');
  assert.match(upgradesText(list), /^2 apps can be updated:\n1\. Google Chrome \(Google\.Chrome\): 120\.0\.1 → 121\.0\.2/);
  // The tool: asks first; a no updates nothing.
  const noop = async () => {};
  const ran = [];
  let answer = "Don't allow";
  const { tools } = createTools({ allowActions: () => true, ui: () => {}, ask: async () => answer, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Dee',
    apps: { list: async () => list, upgrade: async (id) => { ran.push(id); return { ok: true }; } } });
  const t = tools.find((x) => x.name === 'app_updates');
  assert.match(await t.execute({ action: 'update', all: true }, {}), /said no/);
  assert.deepEqual(ran, []);
  answer = 'Allow';
  assert.match(await t.execute({ action: 'update', ids: ['VideoLAN.VLC'] }, {}), /Updated: VLC media player/);
  assert.deepEqual(ran, ['VideoLAN.VLC']);
}

// ---------------------------------------------------------------- files by name, find my PC, from the phone
{
  const now = Date.UTC(2026, 11, 10);
  assert.deepEqual(parseQuery('my essay from last week', now), { words: ['essay'], since: now - 8 * DAY });
  assert.ok(score('History Essay final.docx', ['essay']) > score('essays-old.txt', ['essay']), 'a whole word beats part of one');
  assert.equal(score('notes.txt', ['essay']), 0);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-find-'));
  try {
    const docs = path.join(home, 'Documents'), deep = path.join(docs, 'School', 'History');
    fs.mkdirSync(deep, { recursive: true }); fs.mkdirSync(path.join(home, 'Documents', 'node_modules'), { recursive: true }); fs.mkdirSync(path.join(home, '.ssh'), { recursive: true });
    fs.writeFileSync(path.join(deep, 'History Essay.docx'), 'x');
    fs.writeFileSync(path.join(docs, 'essay plan.txt'), 'y');
    fs.writeFileSync(path.join(docs, 'node_modules', 'essay.js'), 'z');
    fs.writeFileSync(path.join(home, '.ssh', 'essay_key'), 'secret');
    const old = path.join(docs, 'old essay.txt'); fs.writeFileSync(old, 'o'); fs.utimesSync(old, new Date(2020, 0, 1), new Date(2020, 0, 1));
    const r = await findFiles('essay', { roots: [docs, home], home });
    const names = r.hits.map((h) => h.name);
    assert.ok(names.includes('History Essay.docx') && names.includes('essay plan.txt') && names.includes('old essay.txt'));
    assert.ok(!names.includes('essay.js') && !names.includes('essay_key'), 'no node_modules, no hidden or secret folders');
    assert.equal(new Set(r.hits.map((h) => h.path.toLowerCase())).size, r.hits.length, 'each once, though roots overlap');
    assert.ok(!(await findFiles('essay this week', { roots: [docs], home, now: Date.now() })).hits.some((h) => h.name === 'old essay.txt'), 'this week leaves old ones out');
    assert.match(hitsText(r.hits.slice(0, 1), home), /^1\. .+ · \d+ KB · /);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }

  const sent = [], rings = [], files = [];
  const tr = { sent, max: 4000, check: async () => ({}), open: () => ({ close() {} }), send: async (tok, chat, text) => { sent.push(text); }, sendFile: async (tok, chat, f) => { files.push(f.name); return 'm'; } };
  let ringing = false;
  const phone = createPhone({ transports: { discord: tr }, app: () => 'discord', token: async () => 'tok', paired: () => ({ app: 'discord', chat: 'c', user: 'u' }), setPaired: async () => {}, start: async () => 'ag',
    controls: { ring: async (on, text) => { ringing = on; rings.push([on, text]); }, ringing: () => ringing,
      findFiles: async () => ({ hits: [{ path: path.join(os.tmpdir(), 'nope', 'Essay.docx'), name: 'Essay.docx' }], text: '1. Essay.docx' }), readFile: async (p) => ({ name: path.basename(p), data: Buffer.from('x') }) } });
  const msg = (text) => ({ chat: 'c', user: 'u', text, private: true, bot: false, date: Date.now() });
  await phone.handle(msg('find my pc: it is in the kitchen?'));
  assert.deepEqual(rings[0], [true, 'it is in the kitchen?']);
  assert.match(sent.at(-1), /Ringing your computer/);
  await phone.handle(msg('found it'));
  assert.deepEqual(rings[1], [false, undefined]);
  await phone.handle(msg('files essay last week'));
  assert.match(sent.at(-1), /1\. Essay\.docx\nSend the number/);
  await phone.handle(msg('send 3'));
  assert.match(sent.at(-1), /Pick 1 to 1/);
}

// ---------------------------------------------------------------- window control, battery saver, the tray, the wiring
{
  assert.ok(AIR_MODES.includes('windows') && TYPING_MODES.includes('windows') && /snap/.test(AIR_HELP.windows));
  const air = read('../../../jarvis/air.js');
  assert.match(air, /function windowStep\(s, list, t\)/);
  assert.match(air, /letGoAlt\(S\);/, 'Alt is let go when the mode changes');
  assert.match(air, /letGoAlt\(s\);\n {4}for \(const t of s\.stream\.getTracks\(\)\) t\.stop\(\);/, 'and when tracking stops');
  const rs = read('../../src-tauri/src/air.rs');
  for (const k of ['snap_left', 'snap_right', 'maximize', 'minimize', 'monitor_left', 'monitor_right', 'alt_down', 'alt_up', 'shift_tab', 'task_view']) assert.ok(rs.includes(`"${k}" => Key::`), k);
  assert.match(rs, /let flag = \|k: u8\| if matches!\(k, 0x21\.\.=0x28 \| 0x2D \| 0x2E \| 0x5B \| 0xAD\.\.=0xB3\) \{ EXTENDED \} else \{ 0 \};/, 'Alt is the left Alt, not AltGr (arrows and the navigation keys are extended)');
  assert.equal(saverOn('off', { charging: false }), false);
  assert.equal(saverOn('always', null), true);
  assert.equal(saverOn('auto', { charging: false }), true);
  assert.equal(saverOn('auto', { charging: true }), false);
  assert.equal(saverOn('auto', null), false, 'a desktop with no battery');
  assert.match(read('../../../jarvis/core.js'), /if \(R\.saver && !gone && now - last < 31\)/);
  const q = (o) => menuItems({ look: 'J', ...o }).find((i) => i.id === 'quick').items.map((i) => i.id).filter(Boolean);
  assert.ok(q({ dictating: false }).includes('dictate') && !q({}).includes('dictate'));
  assert.equal(menuItems({ look: 'J', dictating: true }).find((i) => i.id === 'quick').items.find((i) => i.id === 'dictate').label, 'Stop Dictation');
  assert.ok(menuItems({ look: 'J', ringing: true }).some((i) => i.id === 'ringstop'));
  const side = read('../sidekick.mjs');
  assert.match(side, /if \(dictating\) \{\n {6}if \(stopsDictation\(said\)\)/, 'dictation takes the words before they become a request');
  assert.match(side, /focusStats\.add\(\(Date\.now\(\) - b\.startedAt\) \/ 60_000/);
  assert.match(read('../../../jarvis/host.js'), /function ringScreen\(m\)/);
}

console.log('batch 7 tests: passed');
