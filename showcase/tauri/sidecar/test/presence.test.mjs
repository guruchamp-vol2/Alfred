// Watching while they work: when they're away, back, slumped or due a break (presenceWatch in
// showcase/jarvis/airgesture.js), what the sidecar does about it (presence.mjs), the music controls it uses
// (media.mjs), and the settings and wiring around it. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { AWAY_ACTIONS, BREAK_MINUTES, createPresence, presenceSettings } from '../presence.mjs';
import { MEDIA_VERBS, encoded, media } from '../media.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('../../../jarvis/airgesture.js'), { window, Math });
const G = window.Alfred.airGesture;
const plain = (v) => JSON.parse(JSON.stringify(v));
const FACE = { cx: 0.5, cy: 0.45, w: 0.2 };

// ---------------------------------------------------------------- the watch (on the page)
// Away after a minute unseen, back after 1.5 s seen; a short glance away says nothing.
{
  const w = G.presenceWatch({ posture: false, breakMs: 0 });
  const ev = [];
  let t = 0;
  for (; t <= 10_000; t += 500) ev.push(...w.push(t, FACE));
  for (; t <= 40_000; t += 500) ev.push(...w.push(t, null)); // 30 s gone: not away yet
  assert.deepEqual(plain(ev), []);
  for (; t <= 45_000; t += 500) ev.push(...w.push(t, FACE));
  for (; t <= 120_000; t += 500) ev.push(...w.push(t, null));
  assert.deepEqual(plain(ev), [{ type: 'away' }]);
  assert.equal(w.here, false);
  ev.length = 0;
  ev.push(...w.push(t, FACE));
  assert.deepEqual(plain(ev), [], 'one glimpse is not back');
  for (t += 500; t <= 123_000; t += 500) ev.push(...w.push(t, FACE));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'back');
  assert.ok(ev[0].awayFor > 70_000 && ev[0].awayFor < 80_000, `away for ${ev[0].awayFor}`);
}
// Nobody there from the start: away after a minute.
{
  const w = G.presenceWatch({ breakMs: 0 });
  const ev = [];
  for (let t = 0; t <= 61_000; t += 500) ev.push(...w.push(t, null));
  assert.deepEqual(plain(ev), [{ type: 'away' }]);
}
// Posture: their usual way of sitting first, then leaning in for three minutes is one nudge, then quiet for 20.
{
  const w = G.presenceWatch({ breakMs: 0 });
  const ev = [];
  let t = 0;
  for (let i = 0; i < 40; i++, t += 500) ev.push(...w.push(t, FACE));
  assert.ok(w.base && Math.abs(w.base.cy - 0.45) < 1e-9, 'the baseline is how they sat');
  const slumped = { cx: 0.5, cy: 0.6, w: 0.2 };
  for (const end = t + 170_000; t < end; t += 500) ev.push(...w.push(t, slumped));
  assert.deepEqual(plain(ev), [], 'under three minutes: nothing');
  for (const end = t + 20_000; t < end; t += 500) ev.push(...w.push(t, slumped));
  assert.deepEqual(plain(ev), [{ type: 'slouch' }]);
  for (const end = t + 600_000; t < end; t += 500) ev.push(...w.push(t, slumped));
  assert.equal(ev.length, 1, 'not again for a while');
  // Too close to the screen counts too.
  const w2 = G.presenceWatch({ breakMs: 0, slouchMs: 1000 });
  let t2 = 0, got = [];
  for (let i = 0; i < 40; i++, t2 += 500) w2.push(t2, FACE);
  for (let i = 0; i < 5; i++, t2 += 500) got.push(...w2.push(t2, { cx: 0.5, cy: 0.45, w: 0.3 }));
  assert.deepEqual(plain(got), [{ type: 'slouch' }]);
  // posture off: never.
  const w3 = G.presenceWatch({ breakMs: 0, slouchMs: 1000, posture: false });
  let t3 = 0; got = [];
  for (let i = 0; i < 60; i++, t3 += 500) got.push(...w3.push(t3, i < 40 ? FACE : slumped));
  assert.deepEqual(plain(got), []);
}
// Breaks: after an hour at it; a real break (5 minutes away) starts the clock again, a short one doesn't.
{
  const w = G.presenceWatch({ posture: false, breakMs: 60_000, awayMs: 10_000, breakResets: 30_000 });
  const ev = [];
  let t = 0;
  for (; t <= 61_000; t += 500) ev.push(...w.push(t, FACE));
  assert.deepEqual(plain(ev), [{ type: 'break', minutes: 1 }]);
  ev.length = 0;
  for (const end = t + 40_000; t < end; t += 500) ev.push(...w.push(t, null));
  for (const end = t + 3000; t < end; t += 500) ev.push(...w.push(t, FACE));
  assert.deepEqual(ev.map((e) => e.type), ['away', 'back']);
  ev.length = 0;
  for (const end = t + 50_000; t < end; t += 500) ev.push(...w.push(t, FACE));
  assert.deepEqual(plain(ev), [], 'the clock started again when they came back');
  for (const end = t + 15_000; t < end; t += 500) ev.push(...w.push(t, FACE));
  assert.equal(ev.length, 1);
}
// The main face is the biggest one.
assert.deepEqual(plain(G.mainFace([{ boundingBox: { originX: 0, originY: 0, width: 32, height: 24 } }, { boundingBox: { originX: 80, originY: 60, width: 96, height: 96 } }], 320, 240)), { cx: 0.4, cy: 0.45, w: 0.3 });
assert.equal(G.mainFace([], 320, 240), null);
assert.equal(G.mainFace([{}], 320, 240), null);

// ---------------------------------------------------------------- what the sidecar does
assert.deepEqual([...AWAY_ACTIONS], ['none', 'pause', 'lock']);
assert.deepEqual([...BREAK_MINUTES], [0, 30, 60, 90, 120]);
assert.deepEqual(presenceSettings({}), { awayAction: 'pause', posture: true, breakMin: 60, guard: 'off' });
assert.deepEqual(presenceSettings({ awayAction: 'lock', posture: false, breakMin: 0 }), { awayAction: 'lock', posture: false, breakMin: 0, guard: 'off' });
assert.deepEqual(presenceSettings({ awayAction: 'rm -rf', breakMin: 7 }), { awayAction: 'pause', posture: true, breakMin: 60, guard: 'off' }, 'junk falls back');

function setup(cfg = {}, { playing = true } = {}) {
  const ui = [], said = [], pressed = [], verbs = [];
  let settings = presenceSettings(cfg);
  const p = createPresence({
    ui: (m) => ui.push(m), say: (t, mood) => said.push(t), press: async (k) => { pressed.push(k); return { ok: true }; },
    media: async (v) => { verbs.push(v); return v === 'pause' ? (playing ? 'paused' : 'idle') : 'played'; },
    settings: () => settings, device: () => 'cam1',
  });
  return { p, ui, said, pressed, verbs, set: (c) => { settings = presenceSettings(c); } };
}
{
  const s = setup();
  s.p.start();
  assert.deepEqual(s.ui.pop(), { kind: 'presence', on: true, posture: true, breakMin: 60, awayMin: 1, guard: false, device: 'cam1' });
  assert.equal(s.p.on, true);
  // Away pauses the music, back plays it again (only what Alfred paused).
  assert.equal(await s.p.event({ event: 'away' }), 'paused');
  assert.equal(await s.p.event({ event: 'back', awayFor: 30_000 }), 'resumed');
  assert.deepEqual(s.verbs, ['pause', 'play']);
  assert.deepEqual(s.said, ['Welcome back. Playing your music again.']);
  // Back again with nothing paused: quiet after a short time, a greeting after a long one, never "play".
  assert.equal(await s.p.event({ event: 'back', awayFor: 30_000 }), 'quiet');
  assert.equal(await s.p.event({ event: 'back', awayFor: 300_000 }), 'greeted');
  assert.deepEqual(s.verbs, ['pause', 'play']);
  // Posture and breaks speak; off means silent.
  assert.equal(await s.p.event({ event: 'slouch' }), 'nudged');
  assert.equal(await s.p.event({ event: 'break', minutes: 60 }), 'reminded');
  assert.match(s.said.at(-1), /60 minutes/);
  await s.p.event({ event: 'break', minutes: 120 });
  assert.match(s.said.at(-1), /2 hours/);
  s.set({ posture: false, breakMin: 0 });
  const n = s.said.length;
  assert.equal(await s.p.event({ event: 'slouch' }), 'off');
  assert.equal(await s.p.event({ event: 'break', minutes: 60 }), 'off');
  assert.equal(s.said.length, n);
  assert.equal(await s.p.event({ event: 'nonsense' }), 'unknown');
  s.p.stop();
  assert.deepEqual(s.ui.pop(), { kind: 'presence', on: false });
  assert.equal(s.p.on, false);
}
{
  // Nothing playing: away doesn't start music on the way back.
  const s = setup({}, { playing: false });
  assert.equal(await s.p.event({ event: 'away' }), 'nothing playing');
  assert.equal(await s.p.event({ event: 'back', awayFor: 10_000 }), 'quiet');
  assert.deepEqual(s.verbs, ['pause']);
}
{
  // Lock: the shell's lock key, nothing else. None: nothing at all.
  const s = setup({ awayAction: 'lock' });
  assert.equal(await s.p.event({ event: 'away' }), 'locked');
  assert.deepEqual(s.pressed, ['lock']);
  assert.deepEqual(s.verbs, []);
  s.set({ awayAction: 'none' });
  assert.equal(await s.p.event({ event: 'away' }), 'nothing');
  assert.deepEqual(s.pressed, ['lock']);
}
{
  // The camera failing stops the watch and says why in plain words.
  const s = setup();
  s.p.start();
  assert.equal(await s.p.event({ event: 'error', error: 'denied' }), 'error');
  assert.equal(s.p.on, false);
  assert.match(s.said.at(-1), /^I can't watch while you work: /);
}

// ---------------------------------------------------------------- music controls
assert.deepEqual([...MEDIA_VERBS], ['status', 'pause', 'play']);
assert.equal(await media('rm', { run: () => assert.fail('never runs') }), 'error', 'only the three verbs');
assert.equal(await media('pause', { platform: 'darwin', run: () => assert.fail('never runs') }), 'none');
{
  let args;
  const r = await media('pause', { platform: 'win32', run: (cmd, a, o, cb) => { args = [cmd, a, o]; cb(null, 'loading\npaused\n'); } });
  assert.equal(r, 'paused');
  assert.equal(args[0], 'powershell.exe');
  assert.ok(args[1].includes('-EncodedCommand') && args[1].includes(encoded('pause')), 'a fixed script, no text from anyone in it');
  assert.equal(args[2].windowsHide, true);
  assert.equal(await media('status', { platform: 'win32', run: (c, a, o, cb) => cb(null, 'whatever\n') }), 'error');
  assert.equal(await media('play', { platform: 'win32', run: (c, a, o, cb) => cb(new Error('timed out'), 'played') }), 'error');
  const script = Buffer.from(encoded('play'), 'base64').toString('utf16le');
  assert.match(script, /GlobalSystemMediaTransportControlsSessionManager/);
}

// ---------------------------------------------------------------- settings and wiring
{
  const side = read('../sidekick.mjs'), panel = read('../../../panel/panel.js'), host = read('../../../jarvis/host.js'), page = read('../../../desktop.html');
  assert.match(page, /jarvis\/presence\.js/);
  assert.match(host, /Alfred\.presence\?*\.handle/);
  assert.match(side, /watch: false/, 'off by default');
  assert.match(side, /awayaction_/);
  assert.match(panel, /Watch while I work/);
  const pres = read('../../../jarvis/presence.js');
  assert.doesNotMatch(pres, /fetch\(\s*['"]https?:/, 'no pictures leave the computer');
  assert.match(pres, /R\.air\.modelBytes/, 'the face model is checked like the hand model');
}
// The camera doesn't come on just because Alfred started: the face watch and the palm wake wait until the user turns
// one on (or starts hand tracking) this run, unless "Start the camera with Alfred" is on (off by default).
{
  const sk = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(sk, /const cameraAuto = \(\) => !!config\.cameraAtStart \|\| cameraThisRun;/);
  assert.match(sk, /let cameraThisRun = false;/, 'nothing turned on yet when Alfred starts');
  assert.match(sk, /if \(watchOn\(\) && cameraAuto\(\)\) presence\.start\(\); \/\/ and the face watch/, 'the page loading (at launch) starts no camera by itself');
  assert.match(sk, /standby: \(\) => airOn\(\) && airFeel\(config\.airFeel\)\.wake && cameraAuto\(\),/, 'nor the palm wake');
  for (const on of [/config\.camera = !config\.camera; if \(config\.camera\) cameraThisRun = true;/, /config\.watch = !config\.watch; if \(config\.watch\) cameraThisRun = true;/, /cameraThisRun = true; air\.start\('draw'\);/])
    assert.match(sk, on, 'turning one on now starts it');
  assert.match(sk, /id === 'cameraatstart'\) \{\n {4}config\.cameraAtStart = !config\.cameraAtStart;/);
  assert.match(fs.readFileSync(new URL('../../../panel/panel.js', import.meta.url), 'utf8'), /toggle\('Start the camera with Alfred'[^\n]*act\('cameraatstart'\)/);
  // A new install asks first: no file edits or commands, an Allow before each risky step, connections' tools asked,
  // the camera, phone and its full control off, and it never adds itself to startup unasked.
  assert.match(sk, /allowActions: false, skipAllow: false,/);
  for (const k of ['camera', 'phone', 'phoneFull', 'watch', 'airHands', 'mcpTrustAll']) assert.match(sk, new RegExp(`\\n  ${k}: false,`), `${k} off by default`);
  assert.match(sk, /function onLoginStatus\(m\) \{\n  login\.supported = !!m\.supported; login\.on = !!m\.on;\n  if \(login\.supported\) \{ config\.openAtLogin = login\.on; saveConfig\(\); \}/, 'Open at Login follows the real setting only');
  assert.doesNotMatch(sk, /send\(\{ type: 'login_item', on: true \}\)/, 'nothing turns it on by itself');
}
console.log('presence ok');
