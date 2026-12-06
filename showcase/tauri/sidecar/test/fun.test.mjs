// Batch 5, the fun side and the rest: fair games (and rock paper scissors against your hand), the quiz, the drawing
// game, avatar outfits, ambient mode, settings backups and music control, with Spotify links allowed narrowly.
// (fun.mjs, ambient.js, 10-dither.js, tools.mjs, sidekick.mjs). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DRAW_WORDS, GAMES, OUTFITS, RPS, RPS_FROM_HAND, backupOf, createDrawingGame, createQuiz, latestBackup, playGame, readBackup, rpsResult, saveBackup,
} from '../fun.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; }; // a fixed "random" for checking

// ---------------------------------------------------------------- games
{
  assert.deepEqual(GAMES, ['coin', 'dice', 'number', 'rps', 'pick']);
  assert.equal(playGame({ game: 'coin' }, seq(1)), 'Flipped a coin: heads.');
  assert.equal(playGame({ game: 'coin' }, seq(0)), 'Flipped a coin: tails.');
  assert.equal(playGame({ game: 'dice', count: 2 }, seq(5, 0)), 'Rolled 2 d6: 6, 1 (total 7).');
  assert.equal(playGame({ game: 'dice', sides: 20 }, seq(19)), 'Rolled 1 d20: 20.');
  assert.match(playGame({ game: 'dice', count: 99, sides: 1 }), /^Rolled 10 d2: /, 'kept sensible');
  assert.equal(playGame({ game: 'number', max: 10 }, seq(6)), 'Picked a number from 1 to 10: 7.');
  assert.equal(playGame({ game: 'pick', options: ['pizza', 'sushi'] }, seq(1)), 'Picked: sushi.');
  assert.match(playGame({ game: 'pick', options: ['one'] }), /at least two/);
  assert.equal(rpsResult('rock', 'scissors'), 'you');
  assert.equal(rpsResult('rock', 'paper'), 'me');
  assert.equal(rpsResult('paper', 'paper'), 'draw');
  assert.match(playGame({ game: 'rps', choice: 'rock' }, seq(2)), /you played scissors\. They win\./);
  assert.match(playGame({ game: 'rps' }), /Say rock, paper or scissors/);
  // Real randomness: lots of flips come out roughly even, every face of a die turns up.
  let heads = 0;
  for (let i = 0; i < 2000; i++) if (playGame({ game: 'coin' }).includes('heads')) heads++;
  assert.ok(heads > 850 && heads < 1150, `fair coin (${heads})`);
  const faces = new Set();
  for (let i = 0; i < 300; i++) faces.add(Number(/: (\d+)\./.exec(playGame({ game: 'dice' }))[1]));
  assert.deepEqual([...faces].sort(), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(RPS_FROM_HAND, { fist: 'rock', palm: 'paper', peace: 'scissors' });
}

// ---------------------------------------------------------------- the quiz and the drawing game
{
  const q = createQuiz();
  assert.match(q.answer(true), /No quiz/);
  assert.match(q.start('planets', 3), /Quiz on planets: 3 questions/);
  assert.match(q.answer(true), /Score: 1 of 1\. Ask question 2 of 3/);
  assert.match(q.answer(false), /Score: 1 of 2/);
  assert.match(q.score(), /1 to go/);
  assert.match(q.answer(true), /2 of 3\. That was the last question\. Quiz over: 2 of 3 on planets \(67%\)/);
  assert.equal(q.on, false);
  q.start('x', 1);
  assert.match(q.answer(true), /100%\)\. A perfect score/);

  let t = 1000;
  const g = createDrawingGame({ rnd: seq(0), now: () => t });
  assert.equal(g.judge(), null);
  assert.deepEqual(g.challenge(10), { word: DRAW_WORDS[0], seconds: 15 }, 'at least 15 seconds');
  t += 42_000;
  assert.deepEqual(g.judge(), { word: DRAW_WORDS[0], secs: 42 });
  assert.equal(g.judge(), null, 'one judge per challenge');
}

// ---------------------------------------------------------------- outfits: the same list on both sides
{
  const page = read('../../../jarvis/10-dither.js');
  const list = JSON.parse(/const OUTFITS = (\[[^\]]+\])/.exec(page)[1].replace(/'/g, '"'));
  assert.deepEqual(list, OUTFITS);
  for (const o of OUTFITS.filter((x) => x !== 'none')) assert.ok(page.includes(`case '${o}':`), `the page draws ${o}`);
  assert.match(page, /setOutfit\(o\) \{ outfit = OUTFITS\.includes\(o\) \? o : 'none'; \}/, 'unknown outfits are none');
  assert.match(read('../../../jarvis/host.js'), /m\.kind === 'outfit'/);
}

// ---------------------------------------------------------------- settings backups
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-fun-'));
{
  const config = { look: 'jarvis', volume: 70, wakeWord: true, phoneChat: { chat: '1' }, phoneBotId: '9', telegramToken: 'x', apiKey: 'y', syncDir: 'C:/x', skipAllow: true, note: 'sk-ant-123456', outfit: 'crown' };
  const b = backupOf(config);
  assert.deepEqual(b, { look: 'jarvis', volume: 70, wakeWord: true, outfit: 'crown' }, 'no pairing, tokens, keys, paths, or Skip Allow');
  const dir = path.join(tmp, 'Jarvis backups');
  assert.equal(await latestBackup(dir), null);
  const now = new Date(2026, 11, 6, 18, 30);
  const f1 = await saveBackup(config, { dir, home: tmp, now, version: '0.3.0' });
  const f2 = await saveBackup({ ...config, volume: 40 }, { dir, home: tmp, now: new Date(2026, 11, 7, 9, 0) });
  assert.equal(path.basename(f1), 'Jarvis settings 2026-12-06 18.30.json');
  const saved = JSON.parse(fs.readFileSync(f1, 'utf8'));
  assert.equal(saved.jarvisBackup, 1);
  assert.equal(saved.version, '0.3.0');
  assert.doesNotMatch(fs.readFileSync(f1, 'utf8'), /telegramToken|sk-ant|phoneChat/);
  assert.equal(await latestBackup(dir), f2, 'the newest');
  const current = { look: 'classic', volume: 100, wakeWord: false, outfit: 'none', phoneChat: null };
  assert.deepEqual(await readBackup(f2, current), { look: 'jarvis', volume: 40, wakeWord: true, outfit: 'crown' });
  // A hand-edited backup can't sneak in unknown settings, wrong types or a pairing.
  const evil = path.join(dir, 'evil.json');
  fs.writeFileSync(evil, JSON.stringify({ jarvisBackup: 1, settings: { volume: 'loud', unknown: 1, phoneChat: { chat: 'attacker' }, look: 'classic' } }));
  assert.deepEqual(await readBackup(evil, current), { look: 'classic' });
  fs.writeFileSync(evil, '{"settings":{}}');
  await assert.rejects(readBackup(evil, current), /isn't a Jarvis settings backup/);
  await assert.rejects(saveBackup(config, { dir: path.join(tmp, '.ssh'), home: tmp }), /./, 'the write check applies');
}

// ---------------------------------------------------------------- the chat's tools
{
  const base = { allowActions: () => true, ui: () => {}, ask: async () => 'Allow', openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: () => '', commitmentsText: () => '', userName: 'Dee' };
  const names = ['play_game', 'quiz', 'drawing_game', 'avatar_outfit', 'ambient_mode', 'settings_backup', 'music_control'];
  const plain = createTools(base).tools;
  for (const n of names) { assert.ok(plain.find((t) => t.name === n), n); assert.ok(activityOf(n, { game: 'coin', action: 'play', query: 'jazz', outfit: 'crown', on: true }), n); }
  assert.match(await plain.find((t) => t.name === 'play_game').execute({ game: 'coin' }), /^Flipped a coin: (heads|tails)\.$/);

  // Rock paper scissors with the hand.
  let pose = 'peace';
  const air = { on: () => true, pose: async () => pose, run: async (a) => (a.action === 'look' ? { content: [{ type: 'text', text: '' }, { type: 'image', mediaType: 'image/png', data: 'x' }] } : 'ok') };
  const opened = [], pressed = [], did = [];
  let outfit = 'none', ambient = false, restored = null;
  const kit = {
    quiz: createQuiz(), drawGame: createDrawingGame({ rnd: seq(3) }),
    outfit: { get: () => outfit, set: (o) => { outfit = o; } },
    ambient: { get: () => ambient, set: (on) => { ambient = on; } },
    backup: { save: async () => 'C:/Docs/Jarvis backups/Jarvis settings.json', latest: async () => 'C:/Docs/b.json', read: async () => ({ volume: 40 }), apply: (c) => { restored = c; } },
    music: { media: async (v) => { did.push(v); return { status: 'playing', pause: 'paused', play: 'played' }[v]; }, press: async (k) => { pressed.push(k); return { ok: true }; } },
  };
  const tools = createTools({ ...base, air, kit, openUrl: (u) => opened.push(u) }).tools;
  const t = (n) => tools.find((x) => x.name === n);
  assert.match(await t('play_game').execute({ game: 'rps', hand: true }), /they played scissors/);
  pose = 'point_up';
  assert.match(await t('play_game').execute({ game: 'rps', hand: true }), /isn't rock/);
  pose = null;
  assert.match(await t('play_game').execute({ game: 'rps', hand: true }), /no hand is in view/);

  assert.match(await t('quiz').execute({ action: 'start', topic: 'capitals', total: 2 }), /capitals: 2 questions/);
  assert.match(await t('quiz').execute({ action: 'answer', correct: true }), /1 of 1/);

  const ch = await t('drawing_game').execute({ action: 'challenge' });
  assert.match(ch, new RegExp(`"${DRAW_WORDS[3]}"`));
  const judged = await t('drawing_game').execute({ action: 'judge' });
  assert.match(judged.content[0].text, new RegExp(`The word was "${DRAW_WORDS[3]}"`));
  assert.equal(judged.content[1].type, 'image');
  assert.equal((await t('drawing_game').execute({ action: 'guess' })).content[1].type, 'image');
  assert.match(await createTools({ ...base, kit, air: { on: () => false } }).tools.find((x) => x.name === 'drawing_game').execute({ action: 'challenge' }), /need hand tracking/);

  assert.match(await t('avatar_outfit').execute({ outfit: 'crown' }), /wearing a crown/);
  assert.equal(outfit, 'crown');
  assert.match(await t('ambient_mode').execute({ on: true }), /on/);
  assert.equal(ambient, true);

  assert.match(await t('settings_backup').execute({ action: 'backup' }, {}), /Saved the settings/);
  assert.match(await t('settings_backup').execute({ action: 'restore' }, {}), /Restored 1 setting/);
  assert.deepEqual(restored, { volume: 40 });
  restored = null;
  await assert.rejects(createTools({ ...base, ask: async () => "Don't allow", kit }).tools.find((x) => x.name === 'settings_backup').execute({ action: 'restore' }, {}), /said no/);
  assert.equal(restored, null, 'a no changes nothing');

  assert.match(await t('music_control').execute({ action: 'play', query: 'lofi beats' }), /Spotify's search for "lofi beats"/);
  assert.deepEqual(opened, ['spotify:search:lofi%20beats']);
  await t('music_control').execute({ action: 'play', query: 'jazz', app: 'youtube' });
  assert.equal(opened[1], 'https://www.youtube.com/results?search_query=jazz');
  assert.equal(await t('music_control').execute({ action: 'pause' }), 'Paused.');
  assert.equal(await t('music_control').execute({ action: 'status' }), 'Something is playing.');
  assert.equal(await t('music_control').execute({ action: 'next' }), 'Skipped to the next one.');
  await t('music_control').execute({ action: 'volume_up' });
  assert.deepEqual(pressed, ['next', 'volume_up', 'volume_up', 'volume_up', 'volume_up', 'volume_up']);
}

// ---------------------------------------------------------------- wiring
{
  const sk = read('../sidekick.mjs');
  assert.match(sk, /ambientTick\(idle\)/, 'ambient mode follows the idle time');
  assert.match(sk, /ui\(\{ kind: 'outfit', outfit: config\.outfit \|\| 'none' \}\)/, 'the outfit is put back on at launch');
  for (const id of ["'ambient'", 'outfit_', "'backup'", "'restore'"]) assert.ok(sk.includes(id), id);
  assert.match(read('../../../jarvis/ambient.js'), /pointerEvents: 'none'/, 'clicks pass through the clock');
  assert.match(read('../../../desktop.html'), /jarvis\/ambient\.js/);
  const panel = read('../../../panel/panel.js');
  for (const id of ["act('ambient')", 'outfit_', "act('backup')", "'restore'"]) assert.ok(panel.includes(id), id);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('fun ok');
