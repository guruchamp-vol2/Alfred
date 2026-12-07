// The desk features: the health check, screen time, reminders for a moment (open an app, back at the desk),
// clipboard history (in memory, secrets skipped), tidying a folder (with undo) and strict focus.
// (health.mjs, habits.mjs, tidy.mjs, devices.mjs, tools.mjs, sidekick.mjs). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { HEALTH_TIMEOUT, healthSay, healthText, runHealth } from '../health.mjs';
import { AWAY_SECS, MAX_TRIGGERS, TRIGGER_KINDS, appName, createScreenTime, createTriggers, dayKey, fmtSecs } from '../habits.mjs';
import { LOG_NAME, RECENT_MS, applyTidy, kindOf, planText, planTidy, undoTidy } from '../tidy.mjs';
import { CLIP_KEEP, createClipHistory, idleSeconds, looksSecret, minimizeFront, watchClipboard } from '../devices.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';
import { briefNote } from '../brief.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

// ---------------------------------------------------------------- the health check
{
  assert.ok(HEALTH_TIMEOUT >= 3000);
  const r = await runHealth([
    { name: 'A', run: () => ({ ok: true, detail: 'fine' }) },
    { name: 'B', run: async () => ({ ok: false, detail: 'broken', fix: 'Turn it on.' }) },
    { name: 'C', run: () => { throw new Error('boom'); } },
    { name: 'D', run: () => new Promise(() => {}) },
    { name: 'E', run: () => ({ ok: null, detail: 'off' }) },
  ], { timeout: 50 });
  assert.deepEqual(r.map((x) => x.name), ['A', 'B', 'C', 'D', 'E'], 'same order');
  assert.deepEqual(r.map((x) => x.ok), [true, false, false, false, null]);
  assert.equal(r[2].detail, 'boom');
  assert.match(r[3].detail, /no answer in time/);
  const t = healthText(r);
  assert.match(t, /^3 problems found\./);
  assert.ok(t.indexOf('✗ B') < t.indexOf('✓ A') && t.indexOf('✓ A') < t.indexOf('· E'), 'problems first, then working, then off');
  assert.match(t, /✗ B: broken Fix: Turn it on\./);
  assert.match(healthSay(r), /^3 things need a look: B \(Turn it on\); C; D\.$/);
  const good = [{ name: 'A', ok: true, detail: '' }, { name: 'E', ok: null, detail: '' }];
  assert.match(healthText(good), /^Everything is working\./);
  assert.equal(healthSay(good), "All 1 checks passed. Everything's working.");
  assert.match(healthSay([{ name: 'Mic', ok: false, fix: 'Pick a mic.' }]), /^One thing needs a look: Mic \(Pick a mic\)\.$/);
}

// ---------------------------------------------------------------- screen time
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-desk-'));
{
  assert.equal(appName('chrome.exe'), 'chrome');
  assert.equal(appName('  Code  '), 'Code');
  assert.equal(fmtSecs(90), '2 min');
  assert.equal(fmtSecs(3 * 3600 + 600), '3 h 10 min');
  assert.equal(dayKey(new Date(2026, 0, 5, 10).getTime()), '2026-01-05');

  let now = new Date(2026, 5, 10, 12).getTime();
  const file = path.join(tmp, 'Data', 'screentime.json');
  const st = createScreenTime({ file, now: () => now });
  assert.match(await st.report(), /No screen time recorded for today/);
  await st.add('chrome.exe', 1800);
  await st.add('Code', 3600);
  await st.add('chrome', 600);
  await st.add('Jarvis', 999); // Jarvis itself isn't counted
  await st.add('', 30);
  await st.add('Notepad', 0);
  let rep = await st.report('today');
  assert.match(rep, /^Screen time today: 1 h 40 min in all\./);
  assert.ok(rep.indexOf('Code: 1 h 0 min') < rep.indexOf('chrome: 40 min'), 'most used first');
  assert.doesNotMatch(rep, /Jarvis|Notepad/);
  await st.save();
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved, { '2026-06-10': { chrome: 2400, Code: 3600, '@first': { chrome: 720, Code: 720 } } }, 'app names, seconds, and when each was first in front (for routine ideas): nothing else');
  // The next day: yesterday and the week add up; a new instance reads the file.
  now += 864e5;
  const st2 = createScreenTime({ file, now: () => now });
  await st2.add('Code', 120);
  assert.match(await st2.report('yesterday'), /1 h 40 min/);
  assert.match(await st2.report('today'), /^Screen time today: 2 min/);
  assert.match(await st2.report('week'), /over the last 7 days: 1 h 42 min/);
  // Older than 30 days is dropped on save.
  now += 40 * 864e5;
  await st2.add('Code', 60);
  await st2.save();
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), [dayKey(now)]);
  await st2.clear();
  assert.match(await st2.report('week'), /No screen time/);
}

// ---------------------------------------------------------------- reminders for a moment
{
  assert.deepEqual(TRIGGER_KINDS, ['open_app', 'back_at_desk']);
  const fired = [];
  const file = path.join(tmp, 'Data', 'triggers.json');
  const tr = createTriggers({ file, fire: async (t) => { fired.push(t.text); } });
  assert.deepEqual(await tr.needs(), { app: false, back: false });
  assert.match(await tr.add({ text: 'log my hours', kind: 'open_app', app: 'Chrome' }), /when you open chrome \(#1\)/);
  assert.match(await tr.add({ text: 'drink water', kind: 'back_at_desk' }), /when you're back at your desk \(#2\)/);
  await assert.rejects(tr.add({ text: '', kind: 'open_app', app: 'x' }), /text/);
  await assert.rejects(tr.add({ text: 'x', kind: 'tuesday' }), /open_app or back_at_desk/);
  await assert.rejects(tr.add({ text: 'x', kind: 'open_app' }), /which app/);
  assert.deepEqual(await tr.needs(), { app: true, back: true });
  assert.equal((await tr.list()).length, 2);
  // Kept in a file: a new instance (after a restart) still has them.
  assert.equal((await createTriggers({ file, fire: () => {} }).list()).length, 2);

  await tr.front('Code');
  assert.deepEqual(fired, []);
  await tr.front('chrome.exe');
  assert.deepEqual(fired, ['log my hours']);
  await tr.front('Code');
  await tr.front('chrome');
  assert.deepEqual(fired, ['log my hours'], 'fires once');

  await tr.idle(10);
  assert.equal(fired.length, 1, 'not away yet');
  await tr.idle(AWAY_SECS + 5);
  await tr.idle(AWAY_SECS + 50);
  assert.equal(fired.length, 1, 'still away');
  await tr.idle(2);
  assert.deepEqual(fired, ['log my hours', 'drink water'], 'back at the desk');
  assert.deepEqual(await tr.list(), []);

  await tr.add({ text: 'stand up', kind: 'back_at_desk' });
  await tr.back(); // the camera saw them come back
  assert.equal(fired.at(-1), 'stand up');
  await tr.add({ text: 'a', kind: 'back_at_desk' });
  const id = Number(/#(\d+)/.exec((await tr.list())[0])[1]);
  assert.equal(await tr.cancel(id), true);
  assert.equal(await tr.cancel(id), false);
  for (let i = 0; i < MAX_TRIGGERS; i++) await tr.add({ text: `r${i}`, kind: 'back_at_desk' });
  await assert.rejects(tr.add({ text: 'one more', kind: 'back_at_desk' }), /already 20/);
}

// ---------------------------------------------------------------- tidying a folder
{
  const dir = path.join(tmp, 'Downloads');
  fs.mkdirSync(path.join(dir, 'Pictures'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'a folder'));
  const old = Date.now() - RECENT_MS - 60_000;
  const put = (name, ms = old) => { const p = path.join(dir, name); fs.writeFileSync(p, name); fs.utimesSync(p, ms / 1000, ms / 1000); };
  put('cat.jpg'); put('report.PDF'); put('setup.exe'); put('song.mp3'); put('mystery.xyz'); put('Pictures/cat.jpg');
  put('fresh.png', Date.now()); put('big.zip.crdownload'); put('.hidden.txt'); put('desktop.ini');
  assert.equal(kindOf('x.JPG'), 'Pictures');
  assert.equal(kindOf('x.tar.gz'), 'Archives');
  assert.equal(kindOf('noext'), 'Other');

  const moves = await planTidy(dir);
  const by = Object.fromEntries(moves.map((m) => [path.basename(m.from), path.relative(dir, m.to)]));
  assert.deepEqual(by, {
    'cat.jpg': path.join('Pictures', 'cat (2).jpg'), // the name was taken
    'mystery.xyz': path.join('Other', 'mystery.xyz'),
    'report.PDF': path.join('Documents', 'report.PDF'),
    'setup.exe': path.join('Installers', 'setup.exe'),
    'song.mp3': path.join('Music', 'song.mp3'),
  }, 'folders, fresh files, downloads in progress, hidden files and desktop.ini stay');
  assert.match(planText(moves), /^5 files: /);
  assert.equal(planText([]), 'Nothing to tidy.');

  const r = await applyTidy(dir, moves, { home: tmp });
  assert.equal(r.moved, 5, JSON.stringify(r.skipped));
  assert.equal(fs.readFileSync(path.join(dir, 'Pictures', 'cat.jpg'), 'utf8'), 'Pictures/cat.jpg', 'never overwritten');
  assert.equal(fs.readFileSync(path.join(dir, 'Pictures', 'cat (2).jpg'), 'utf8'), 'cat.jpg');
  assert.ok(fs.existsSync(path.join(dir, LOG_NAME)));
  assert.deepEqual((await planTidy(dir)).map((m) => path.basename(m.from)), [], 'the log itself stays; nothing left to tidy');

  // Something else took one of the old names meanwhile: that one stays where it is.
  put('song.mp3', Date.now());
  const u = await undoTidy(dir);
  assert.equal(u.back, 4);
  assert.deepEqual(u.skipped, ['song.mp3']);
  for (const n of ['cat.jpg', 'report.PDF', 'setup.exe', 'mystery.xyz']) assert.ok(fs.existsSync(path.join(dir, n)), n);
  assert.equal(fs.readFileSync(path.join(dir, 'Pictures', 'cat.jpg'), 'utf8'), 'Pictures/cat.jpg');
  assert.equal((await undoTidy(dir)).none, true, 'one tidy, one undo');

  // A move into a place the write check refuses is skipped.
  const bad = await applyTidy(dir, [{ from: path.join(dir, 'cat.jpg'), to: path.join(dir, '.ssh', 'cat.jpg'), kind: 'Pictures' }], { home: tmp });
  assert.equal(bad.moved, 0);
  assert.equal(bad.skipped.length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'cat.jpg')));
}

// ---------------------------------------------------------------- clipboard history
{
  for (const s of ['sk-ant-api03-abcdefghijklmnop', 'ghp_abcdefghijklmnopqrstuv', 'AKIAABCDEFGHIJKLMNOP', 'eyJhbGciOi.eyJzdWIiOi.SflKxwRJSM', 'Tr0ub4dor&3xyz', '-----BEGIN RSA PRIVATE KEY-----\nabc', '', 'x'.repeat(5000)]) {
    assert.equal(looksSecret(s), true, s.slice(0, 30));
  }
  for (const s of ['hello world', 'https://example.com/Some-Path_123', 'dee@example.com', 'meeting at 3pm', 'C:\\Users\\Dee\\file.txt', 'abcdefghijklmnop', '12345']) {
    assert.equal(looksSecret(s), false, s);
  }

  let tick = null, stopped = false, n = 0;
  const clip = createClipHistory({ read: async () => `copy ${n}`, now: () => 1000 + n, setIntervalImpl: (f) => { tick = f; return 7; }, clearIntervalImpl: (t) => { stopped = t === 7; } });
  assert.equal(clip.on(), false);
  clip.start();
  assert.equal(clip.on(), true);
  await tick(); n = 1; await tick(); await tick(); // the same text twice counts once
  assert.deepEqual(clip.list().map((x) => x.text), ['copy 1', 'copy 0'], 'newest first');
  clip.take('Sup3r$ecretPass!'); // a password is never kept
  clip.take('copy 0'); // copied again: moves to the top, once
  assert.deepEqual(clip.list().map((x) => x.text), ['copy 0', 'copy 1']);
  assert.deepEqual(clip.list('1').map((x) => x.text), ['copy 1']);
  for (let i = 0; i < CLIP_KEEP + 10; i++) clip.take(`item ${i}`);
  assert.equal(clip.list('', 999).length, CLIP_KEEP);
  assert.equal(clip.list('', 3).length, 3);
  clip.stop();
  assert.equal(stopped, true);
  assert.equal(clip.on(), false);
  assert.deepEqual(clip.list(), [], 'off forgets everything');
  assert.doesNotMatch(read('../devices.mjs').match(/export function createClipHistory[\s\S]*?\n}\n/)[0], /writeFile|appendFile/, 'in memory only');

  // Windows: one PowerShell loop prints each new text as base64.
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  let killed = false, spawned = null;
  child.kill = () => { killed = true; };
  const got = [];
  const w = watchClipboard((t) => got.push(t), { spawnImpl: (cmd, args) => { spawned = [cmd, args.at(-1)]; return child; } });
  assert.equal(spawned[0], 'powershell.exe');
  assert.match(spawned[1], /Get-Clipboard -Raw/);
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  const second = b64('second');
  child.stdout.emit('data', `${b64('héllo\nworld')}\n${second.slice(0, 4)}`);
  child.stdout.emit('data', `${second.slice(4)}\n`);
  assert.deepEqual(got, ['héllo\nworld', 'second'], 'lines split across chunks');
  w.stop();
  assert.equal(killed, true);
}

// ---------------------------------------------------------------- strict focus and idle time (Windows calls)
{
  const calls = [];
  const run = async (cmd, args) => { calls.push([cmd, args.at(-1)]); return { ok: true, out: '42\r\n' }; };
  await minimizeFront({ platform: 'win32', run });
  assert.match(calls[0][1], /ShowWindow\(\[W\.U\]::GetForegroundWindow\(\), 6\)/);
  assert.equal(await idleSeconds({ platform: 'win32', run }), 42);
  assert.match(calls[1][1], /GetLastInputInfo/);
  assert.equal(await idleSeconds({ platform: 'win32', run: async () => ({ ok: false, out: '' }) }), null);
  assert.equal(await idleSeconds({ platform: 'linux', run }), null);
  assert.equal((await minimizeFront({ platform: 'linux', run })).ok, false);
}

// ---------------------------------------------------------------- the chat's tools
{
  const base = { allowActions: () => true, ui: () => {}, ask: async () => 'Allow', openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: () => '', commitmentsText: () => '', userName: 'Dee' };
  const tool = (tools, name) => tools.find((x) => x.name === name);
  const none = createTools(base).tools;
  for (const n of ['health_check', 'screen_time', 'remind_when', 'clipboard_history', 'tidy_folder']) {
    assert.ok(tool(none, n), n);
    assert.ok(activityOf(n, {}), `${n} has an activity line`);
  }
  assert.match(await tool(none, 'health_check').execute({}), /not available/);
  assert.match(await tool(none, 'screen_time').execute({}), /not available/);

  let stOn = false, clipOn = true;
  const copied = [], added = [];
  const dl = path.join(tmp, 'Downloads');
  const plans = [];
  const desk = {
    health: async () => 'Everything is working.',
    screenTime: { on: () => stOn, report: async (r) => `report ${r}` },
    triggers: { add: async (t) => { added.push(t); return 'OK'; }, list: async () => ['#1: "x" when you open chrome'], cancel: async (id) => id === 1 },
    clip: { on: () => clipOn, list: (q, n) => [{ text: 'first' }, { text: 'second' }].filter((x) => x.text.includes(q)).slice(0, n), copy: async (t) => { copied.push(t); } },
    tidy: { downloads: () => dl, plan: async (d) => { plans.push(d); return [{ from: 'a', to: 'b', kind: 'Pictures' }]; }, text: () => '1 file: 1 to Pictures', apply: async () => ({ moved: 1, skipped: [] }), undo: async () => ({ back: 1, skipped: [] }) },
  };
  const { tools } = createTools({ ...base, desk });
  assert.equal(await tool(tools, 'health_check').execute({}), 'Everything is working.');
  assert.match(await tool(tools, 'screen_time').execute({}), /Screen time is off/);
  stOn = true;
  assert.equal(await tool(tools, 'screen_time').execute({ range: 'week' }), 'report week');
  assert.equal(await tool(tools, 'screen_time').execute({}), 'report today');

  assert.equal(await tool(tools, 'remind_when').execute({ action: 'add', text: 'log hours', when: 'open_app', app: 'Chrome' }), 'OK');
  assert.deepEqual(added, [{ text: 'log hours', kind: 'open_app', app: 'Chrome' }]);
  assert.match(await tool(tools, 'remind_when').execute({ action: 'list' }), /#1/);
  assert.equal(await tool(tools, 'remind_when').execute({ action: 'cancel', id: 1 }), 'Cancelled #1.');
  assert.match(await tool(tools, 'remind_when').execute({ action: 'cancel', id: 9 }), /no #9/);

  assert.equal(await tool(tools, 'clipboard_history').execute({ action: 'list' }), '1. first\n2. second');
  assert.match(await tool(tools, 'clipboard_history').execute({ action: 'list', query: 'zzz' }), /Nothing copied lately matches/);
  assert.match(await tool(tools, 'clipboard_history').execute({ action: 'copy', index: 2 }), /item 2 back on the clipboard: "second"/);
  assert.deepEqual(copied, ['second']);
  assert.match(await tool(tools, 'clipboard_history').execute({ action: 'copy', index: 5 }), /no item 5/);
  clipOn = false;
  assert.match(await tool(tools, 'clipboard_history').execute({ action: 'list' }), /Clipboard history is off/);

  // Tidy asks first; no means nothing moves. Off when actions are off.
  const asked = [];
  let answer = 'Allow';
  const t2 = createTools({ ...base, ask: async (q) => { asked.push(q.placeholder); return answer; }, desk }).tools;
  assert.match(await tool(t2, 'tidy_folder').execute({ action: 'tidy' }, {}), /Tidied .*moved 1/);
  assert.match(asked[0], /^Tidy Downloads\? 1 file: 1 to Pictures\. Nothing is deleted, and it can be undone\.$/);
  answer = "Don't allow";
  await assert.rejects(tool(t2, 'tidy_folder').execute({}, {}), /said no, so nothing moved/);
  assert.match(await tool(t2, 'tidy_folder').execute({ action: 'undo' }, {}), /Put 1 file back/);
  await assert.rejects(createTools({ ...base, allowActions: () => false, desk }).tools.find((x) => x.name === 'tidy_folder').execute({}, {}), /./);
  await assert.rejects(tool(t2, 'tidy_folder').execute({ folder: '~/.ssh' }, {}), /./, 'the read check refuses secret folders');
}

// ---------------------------------------------------------------- the briefing's weather
{
  assert.match(briefNote({ on: true, byVoice: true, city: 'Toronto' }).note, /weather in Toronto: one web_search/);
  assert.doesNotMatch(briefNote({ on: true, byVoice: true }).note, /weather/);
}

// ---------------------------------------------------------------- wiring
{
  const sk = read('../sidekick.mjs');
  assert.match(sk, /screenTime: false/);
  assert.match(sk, /clipHistory: false/);
  assert.match(sk, /focusStrict: false/);
  assert.match(sk, /r\.nudge && config\.focusStrict/, 'strict focus minimises the distraction');
  assert.match(sk, /minimizeFront\(\)/);
  assert.match(sk, /triggers\.back\(\)/, 'the camera seeing them come back counts');
  assert.match(sk, /'panel_briefcity'/);
  for (const id of ['screentime', 'screentimeclear', 'cliphistory', 'focusstrict', 'healthcheck']) assert.ok(sk.includes(`'${id}'`), id);
  assert.match(sk, /desk: \{ health:/, 'the tools get the desk kit');
  assert.match(read('../../../jarvis/host.js'), /health_page/);
  const panel = read('../../../panel/panel.js');
  for (const id of ['screentime', 'screentimeclear', 'cliphistory', 'focusstrict', 'healthcheck']) assert.ok(panel.includes(`'${id}'`), `panel ${id}`);
  assert.match(panel, /panel_briefcity/);
}

await fsp.rm(tmp, { recursive: true, force: true });
console.log('desk ok');
