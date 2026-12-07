// The everyday batch: alarms, timers, habits, birthdays and passwords (daily.mjs), sports, rain and the network
// (infokit.mjs), disk cleanup (diskclean.mjs), receipts (expenses.mjs), the tools that drive them (extratools.mjs),
// and their wiring (captions in voice-win, the overlay's extras, the typing trainer). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlarms, createBirthdays, createHabits, createTimers, dayKey, makePassword, nextAt, parseBirthday, parseClock, parseDays, parseDuration, timersText } from '../daily.mjs';
import { gameText, gamesFor, netAdvice, parseScoreboard, parseWlan, rainSoon, scoreNews } from '../infokit.mjs';
import { bigFiles, cleanupText, deletable, duplicates } from '../diskclean.mjs';
import { createExpenses, expensesText } from '../expenses.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const DAY = 864e5;
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `jarvis-${n}-`));

// ---------------------------------------------------------------- alarms
{
  assert.deepEqual(parseClock('7'), { h: 7, m: 0 }); assert.deepEqual(parseClock('7:30am'), { h: 7, m: 30 });
  assert.deepEqual(parseClock('7.45 pm'), { h: 19, m: 45 }); assert.deepEqual(parseClock('12am'), { h: 0, m: 0 }); assert.deepEqual(parseClock('19:05'), { h: 19, m: 5 });
  for (const bad of ['25:00', '7:61', '13pm', 'soon']) assert.equal(parseClock(bad), null, bad);
  assert.deepEqual(parseDays('weekdays'), [1, 2, 3, 4, 5]); assert.deepEqual(parseDays('every day').length, 7); assert.deepEqual(parseDays('mon and fri'), [1, 5]); assert.equal(parseDays(''), null);
  const mon = new Date(2026, 11, 7, 8, 0).getTime(); // a Monday, 08:00
  assert.equal(new Date(nextAt({ h: 7, m: 30 }, null, mon)).getDate(), 8, 'already past today: tomorrow');
  assert.equal(new Date(nextAt({ h: 7, m: 30 }, [6], mon)).getDay(), 6, 'the next Saturday');
  const dir = tmp('alarms');
  try {
    let t = mon;
    const A = createAlarms({ file: path.join(dir, 'a.json'), now: () => t });
    await A.add('9am', 'Gym', 'weekdays'); await A.add('8:30', 'Meds');
    await assert.rejects(A.add('noon-ish'), /Say a time/);
    t = new Date(2026, 11, 7, 8, 31).getTime();
    assert.deepEqual((await A.due()).map((a) => a.label), ['Meds']);
    t = new Date(2026, 11, 7, 9, 0, 30).getTime();
    const gym = (await A.due())[0];
    assert.equal(gym.label, 'Gym');
    assert.equal(new Date((await A.list())[0].at).getDate(), 8, 'a repeat moves on to its next day; the one-off is gone');
    await A.snooze(gym, 9);
    t += 9 * 60_000 + 1;
    assert.equal((await A.due())[0].label, 'Gym', 'snoozed: rings again');
    assert.equal(await A.cancel('gym'), 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- timers
{
  assert.equal(parseDuration('10 minutes'), 600_000); assert.equal(parseDuration('1h 30m'), 5_400_000); assert.equal(parseDuration('90 seconds'), 90_000);
  assert.equal(parseDuration('1:30'), 90_000); assert.equal(parseDuration('25'), 1_500_000); assert.equal(parseDuration('a while'), null);
  let t = 0;
  const T = createTimers({ now: () => t });
  T.add('pasta', 600_000); T.add('oven', 1_500_000); T.add('Pasta', 660_000);
  assert.deepEqual(T.list().map((x) => x.name), ['Pasta', 'oven'], 'a new pasta replaces the old one');
  assert.match(timersText(T.list(), t), /Pasta: 11 min left\noven: 25 min left/);
  t = 700_000;
  assert.deepEqual(T.due().map((x) => x.name), ['Pasta']);
  assert.deepEqual(T.due(), [], 'each once');
  assert.equal(T.cancel('all'), 1);
}

// ---------------------------------------------------------------- habits, birthdays, passwords
{
  const dir = tmp('habits');
  try {
    let t = new Date(2026, 11, 7, 10, 0).getTime();
    const H = createHabits({ file: path.join(dir, 'h.json'), now: () => t });
    await H.add('Water', 3, 60);
    assert.deepEqual((await H.due()).map((h) => h.name), ['Water'], 'nothing logged yet: a reminder');
    assert.deepEqual(await H.due(), [], 'not again within the hour');
    await H.log('water'); await H.log('water', 2);
    t += 2 * 3600_000;
    assert.deepEqual(await H.due(), [], 'today\'s target met');
    assert.equal((await H.status())[0].streak, 1);
    t += DAY; await H.log('Water', 3);
    assert.equal((await H.status())[0].streak, 2);
    t = new Date(2026, 11, 9, 22, 0).getTime();
    assert.deepEqual(await H.due(), [], 'no reminders at night');
    await assert.rejects(H.log('Running'), /No habit called Running/);
    assert.equal(parseBirthday('14 March'), '03-14'); assert.equal(parseBirthday('March 14th'), '03-14'); assert.equal(parseBirthday('2001-03-14'), '03-14');
    assert.equal(parseBirthday('25/12'), '12-25', 'day first when it can only be the day'); assert.equal(parseBirthday('someday'), null);
    t = new Date(2026, 2, 13, 9, 0).getTime();
    const B = createBirthdays({ file: path.join(dir, 'b.json'), now: () => t });
    await B.add('Mum', '14 March'); await B.add('Sam', '13 March');
    const soon = await B.soon();
    assert.deepEqual([soon.today.map((p) => p.name), soon.tomorrow.map((p) => p.name)], [['Sam'], ['Mum']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const pw = makePassword({ length: 24 });
  assert.equal(pw.length, 24); assert.match(pw, /[a-z]/); assert.match(pw, /[A-Z]/); assert.match(pw, /[2-9]/); assert.match(pw, /[!@#$%^&*\-_=+?]/);
  assert.doesNotMatch(makePassword({ length: 30, symbols: false }), /[!@#$%^&*\-_=+?]/);
  assert.equal(makePassword({ length: 3 }).length, 12, 'never shorter than 12');
  assert.match(makePassword({ words: 4 }), /^[a-z]+-[a-z]+-[a-z]+-[a-z]+-\d{2}$/);
  assert.notEqual(makePassword(), makePassword());
}

// ---------------------------------------------------------------- sports, rain, the network
{
  const j = { events: [
    { id: '1', status: { type: { state: 'in', shortDetail: 'Q3 5:12' } }, competitions: [{ competitors: [{ homeAway: 'home', score: '70', team: { displayName: 'Los Angeles Lakers', abbreviation: 'LAL', name: 'Lakers' } }, { homeAway: 'away', score: '66', team: { displayName: 'Boston Celtics', abbreviation: 'BOS', name: 'Celtics' } }] }] },
    { id: '2', status: { type: { state: 'pre', shortDetail: '7:30 PM' } }, competitions: [{ competitors: [{ homeAway: 'home', score: '0', team: { displayName: 'Miami Heat', abbreviation: 'MIA' } }, { homeAway: 'away', score: '0', team: { displayName: 'Chicago Bulls', abbreviation: 'CHI' } }] }] },
  ] };
  const games = parseScoreboard(j);
  assert.equal(gameText(games[0]), 'Boston Celtics 66, Los Angeles Lakers 70 (Q3 5:12)');
  assert.equal(gameText(games[1]), 'Chicago Bulls at Miami Heat: 7:30 PM');
  assert.deepEqual(gamesFor(games, 'lakers').map((g) => g.id), ['1']); assert.deepEqual(gamesFor(games, 'chi').map((g) => g.id), ['2']);
  const later = parseScoreboard(JSON.parse(JSON.stringify(j).replace('"70"', '"72"').replace('"pre"', '"in"')));
  assert.deepEqual(scoreNews(games, later), ['Score: Boston Celtics 66, Los Angeles Lakers 72 (Q3 5:12).', 'Chicago Bulls at Miami Heat has started.']);
  const now = Date.parse('2026-12-07T10:00:00Z');
  const fc = { utc_offset_seconds: 0, current: { precipitation: 0 }, minutely_15: { time: ['2026-12-07T10:00', '2026-12-07T10:15', '2026-12-07T10:30'], precipitation: [0, 0.05, 0.8] } };
  assert.deepEqual(rainSoon(fc, now), { minutes: 30, mm: 0.8 });
  assert.equal(rainSoon({ ...fc, current: { precipitation: 1 } }, now), null, 'already raining');
  assert.equal(rainSoon({ ...fc, minutely_15: { ...fc.minutely_15, precipitation: [0, 0, 0] } }, now), null);
  const w = parseWlan('    Name                   : Wi-Fi\r\n    SSID                   : HomeNet\r\n    Radio type             : 802.11ax\r\n    Receive rate (Mbps)    : 573.5\r\n    Signal                 : 34%\r\n');
  assert.deepEqual(w, { ssid: 'HomeNet', signal: 34, rx: 573.5, tx: 0, radio: '802.11ax' });
  assert.equal(parseWlan('There is no wireless interface on the system.'), null);
  const adv = netAdvice({ mbps: 3.2, pingMs: 40, wifi: w });
  assert.deepEqual(adv.map((x) => x.level), ['bad', 'bad', 'ok']);
  assert.match(adv[0].text + adv[1].text, /slow \(3\.2 Mbps\)[^]*weak \(34% on HomeNet\)|weak \(34% on HomeNet\)[^]*slow \(3\.2 Mbps\)/);
  assert.equal(netAdvice({ online: false })[0].level, 'bad');
}

// ---------------------------------------------------------------- disk cleanup and receipts
{
  const home = tmp('disk');
  try {
    const docs = path.join(home, 'Documents'); fs.mkdirSync(path.join(docs, 'sub'), { recursive: true }); fs.mkdirSync(path.join(home, 'AppData'), { recursive: true });
    const big = Buffer.alloc(2 << 20, 7);
    fs.writeFileSync(path.join(docs, 'movie.mp4'), big); fs.writeFileSync(path.join(docs, 'sub', 'movie copy.mp4'), big);
    fs.writeFileSync(path.join(docs, 'other.bin'), Buffer.alloc(2 << 20, 9)); fs.writeFileSync(path.join(home, 'AppData', 'cache.bin'), big);
    const files = await bigFiles([home], { minSize: 1 << 20 });
    assert.equal(files.length, 3, 'AppData is left alone');
    const d = await duplicates(files);
    assert.equal(d.length, 1); assert.equal(d[0].length, 2, 'the two identical movies, not the other file of the same size');
    assert.match(cleanupText({ big: files.sort((a, b) => b.size - a.size), dups: d }, home), /Copies of the same file[^]*~/);
    assert.deepEqual(deletable([path.join(docs, 'movie.mp4'), path.join(home, '.ssh', 'id_rsa')], home), [path.join(docs, 'movie.mp4')], 'never a secret');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
  const dir = tmp('spend');
  try {
    const E = createExpenses({ file: path.join(dir, 'e.json'), now: () => Date.parse('2026-12-07T12:00:00Z') });
    await E.add({ shop: 'Tesco', total: '£23.40', category: 'groceries', currency: 'GBP' });
    await E.add({ shop: 'Pizza Hut', total: 18, category: 'food' });
    await E.add({ shop: 'Old', total: 5, date: '2026-11-02' });
    await assert.rejects(E.add({ shop: 'x', total: 'free' }), /total as a number/);
    const s = await E.summary();
    assert.deepEqual([s.month, s.total, s.by.groceries, s.items.length], ['2026-12', 41.4, 23.4, 2]);
    assert.match(expensesText(s), /2026-12: 41\.4 in 2 receipts\.\nBy category: groceries 23\.4, food 18/);
    assert.equal((await E.summary('2026-11')).total, 5);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- the tools
{
  const noop = async () => {};
  const copied = [], calls = [];
  const kit = new Proxy({}, { get: (_, k) => (k === 'forgetClip' ? (t) => calls.push(['forget', t]) : k === 'disk' ? { scan: async () => 'scan', recycle: async (p) => `recycled ${p.length}`, clearTemp: async () => 'opened' } : async (...a) => { calls.push([k, ...a]); return `${String(k)} ok`; }) });
  const handsCalls = [];
  const { tools } = createTools({ allowActions: () => true, ui: () => {}, ask: async () => 'Allow', openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Dee', extras: kit, askShell: async (m) => { copied.push(m.text); return { ok: true }; } });
  const T = (n) => tools.find((t) => t.name === n);
  for (const n of ['live_captions', 'screen_text', 'read_aloud', 'screen_record', 'alarm', 'timer', 'habit', 'sleep_timer', 'background_sound', 'birthdays', 'disk_cleanup', 'network_check', 'bluetooth', 'show_qr', 'make_password', 'news', 'sports', 'weather_alerts', 'expenses', 'language_practice', 'story_mode']) {
    assert.ok(T(n), n); assert.ok(activityOf(n, {})[0], `${n} has an activity line`);
  }
  assert.equal(await T('alarm').execute({ action: 'set', time: '7am' }), 'alarms ok');
  assert.deepEqual(calls.at(-1), ['alarms', { action: 'set', time: '7am' }]);
  assert.equal(await T('disk_cleanup').execute({ action: 'recycle', paths: ['a', 'b'] }, {}), 'recycled 2');
  const pwOut = await T('make_password').execute({ length: 20 });
  assert.match(pwOut, /20-character password and copied it/);
  const forgot = calls.find((c) => c[0] === 'forget')?.[1];
  assert.ok(forgot && forgot.length === 20 && !pwOut.includes(forgot), 'never shown to the model, and kept out of clipboard history');
  assert.ok(!T('show_qr').parameters.safeParse({ text: 'x'.repeat(201) }).success, 'QR text is capped');
  assert.ok(handsCalls.length === 0);
}

// ---------------------------------------------------------------- the wiring
{
  const vw = read('../../src-tauri/voice-win/src/main.rs');
  assert.match(vw, /Some\("captions"\) =>/); assert.match(vw, /emit\(json!\(\{ "type": "caption", "text": text \}\)\)/);
  assert.match(vw, /partition\(\|j\| j\.caption\)/, 'captions never bump a spoken request');
  assert.match(read('../../src-tauri/src/voice.rs'), /Some\("caption"\) \{\n {8}to_overlays/);
  assert.match(read('../../src-tauri/src/main.rs'), /"cmd": "captions", "on": captions/);
  assert.match(read('../../src-tauri/src/air.rs'), /"record" => Key::Record/);
  const hw = read('../../src-tauri/hands-win/src/main.rs');
  assert.match(hw, /"ocr-text" =>/); assert.match(hw, /"ocr-file" =>/);
  const host = read('../../../jarvis/host.js');
  assert.match(host, /m\.kind === 'captions' \|\| m\.kind === 'qr' \|\| m\.kind === 'timers' \|\| m\.kind === 'ambience'/);
  assert.match(host, /if \(m\.type === 'caption'\) \{ Alfred\.extras\?\.caption\(m\.text\)/);
  const html = read('../../../desktop.html');
  assert.ok(html.indexOf('jarvis/qr.js') < html.indexOf('jarvis/extras.js') && html.indexOf('jarvis/extras.js') < html.indexOf('jarvis/host.js'));
  const side = read('../sidekick.mjs');
  assert.match(side, /extras: new Proxy\(\{\}, \{ get: \(_, k\) => extrasKit\?\.\[k\] \}\)/, 'looked up when used (no crash at start)');
  assert.match(side, /captions: !!config\.captions/);
  const panel = read('../../../panel/panel.js');
  assert.match(panel, /function typingPage\(\)/); assert.match(panel, /act\('captions'\)/);
}

console.log('everyday tests: passed');
