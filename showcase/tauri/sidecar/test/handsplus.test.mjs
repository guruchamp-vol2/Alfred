// Batch 3, hands and camera: the air keyboard, custom gestures, volume and scroll by hand, sketch to diagram (look),
// the document scanner (a PDF) and the privacy guard, plus the on-screen help that makes hand tracking easier to use.
// (airgesture.js, air.js, air.mjs, scan.mjs, camera.mjs, presence.mjs, tools.mjs, air.rs). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { GESTURES, GESTURE_ACTIONS, GESTURE_DEFAULTS, createAir, gestureMap, gestureText } from '../air.mjs';
import { jpegToPdf, saveScan } from '../scan.mjs';
import { CAMERA_PURPOSES, cameraNote, createCamera } from '../camera.mjs';
import { GUARD_ACTIONS, createPresence, presenceSettings } from '../presence.mjs';
import { createTools } from '../tools.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('../../../jarvis/airgesture.js'), { window, Math });
const G = window.Alfred.airGesture;

// ---------------------------------------------------------------- hand shapes for custom gestures
{
  const base = { pinch: false, pinch2: false, fist: false, thumbUp: false, thumbDown: false, open: false, peace: false, point: false, rock: false };
  assert.equal(G.shapeOf({ ...base, peace: true }), 'peace');
  assert.equal(G.shapeOf({ ...base, point: true }), 'point_up');
  assert.equal(G.shapeOf({ ...base, rock: true }), 'rock');
  assert.equal(G.shapeOf({ ...base, open: true }), 'palm');
  assert.equal(G.shapeOf({ ...base, thumbUp: true }), 'thumbs_up');
  assert.equal(G.shapeOf(base), null);
  // A loose pinch counts now (easier to use), and letting go needs a clear opening.
  assert.ok(G.PINCH_ON >= 0.34 && G.PINCH_OFF > G.PINCH_ON);

  // Real landmarks: a peace sign (index and middle straight, ring and pinky curled, thumb tucked).
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8, z: 0 }));
  const at = (i, x, y) => { lm[i] = { x, y, z: 0 }; };
  at(0, 0.5, 0.9); at(5, 0.45, 0.6); at(9, 0.5, 0.6); at(13, 0.55, 0.6); at(17, 0.6, 0.62);
  at(6, 0.45, 0.5); at(8, 0.45, 0.35); at(10, 0.5, 0.5); at(12, 0.5, 0.33); // index and middle up
  at(14, 0.55, 0.55); at(16, 0.55, 0.68); at(18, 0.6, 0.58); at(20, 0.6, 0.7); // ring and pinky curled
  at(4, 0.56, 0.66); // thumb tucked over the curled fingers
  const p = G.pose(lm);
  assert.equal(p.peace, true, JSON.stringify(p));
  assert.equal(G.shapeOf(p), 'peace');
  at(12, 0.5, 0.66); at(10, 0.5, 0.58); // middle down too: pointing up
  assert.equal(G.shapeOf(G.pose(lm)), 'point_up');
  at(20, 0.6, 0.38); at(18, 0.6, 0.5); // pinky up as well: rock
  assert.equal(G.shapeOf(G.pose(lm)), 'rock');
}

// ---------------------------------------------------------------- volume and scroll: a dial
{
  const d = G.dialWatch({ step: 40 });
  assert.equal(d.push(500), 0, 'starts where the pinch began');
  assert.equal(d.push(470), 0);
  assert.equal(d.push(455), 1, 'up 45 px: one step up');
  assert.equal(d.push(380), 2, 'and two more');
  assert.equal(d.push(460), -2, 'back down');
  assert.equal(d.push(null), 0, 'let go');
  assert.equal(d.push(100), 0, 'a new pinch starts again from there');
}

// ---------------------------------------------------------------- the air keyboard
{
  const keys = G.keyboard(1920, 1080);
  assert.ok(keys.length >= 44);
  for (const k of ['q', 'a', 'z', '1', 'space', 'backspace', 'enter', 'shift']) assert.ok(keys.some((x) => x.key === k), k);
  const q = keys.find((k) => k.key === 'q');
  assert.equal(G.keyAt(keys, q.x + q.w / 2, q.y + q.h / 2).key, 'q');
  assert.equal(G.keyAt(keys, 5, 5), null);
  assert.ok(keys.every((k) => k.x >= 0 && k.x + k.w <= 1920 && k.y > 0 && k.y + k.h < 1080), 'all on screen');
  assert.ok(G.keyboard(1920, 1080, true).some((k) => k.key === 'Q'), 'shift: capitals');
}

// ---------------------------------------------------------------- holds show their progress
{
  const held = G.holdWatch();
  assert.equal(held.progress(0), null);
  held('palm', true, 1000, 800);
  held('palm', true, 1400, 800);
  assert.equal(JSON.stringify(held.progress(1400)), '{"key":"palm","u":0.5}');
  assert.equal(held('palm', true, 1800, 800), true);
  assert.equal(held.progress(1800), null, 'done: no ring');
}

// ---------------------------------------------------------------- the privacy guard
{
  const box = (w) => ({ boundingBox: { originX: 0, originY: 0, width: w, height: w }, categories: [{ score: 0.9 }] });
  assert.equal(G.faceCount([box(200), box(120), box(20)], 640), 2, 'a tiny face far behind doesn\'t count');
  assert.equal(G.faceCount([], 640), 0);
  const o = G.onlookerWatch({ ms: 3000, rest: 60_000 });
  assert.equal(o.push(0, 2), false);
  assert.equal(o.push(2000, 2), false);
  assert.equal(o.push(3100, 2), true, 'two faces for 3 s');
  assert.equal(o.push(5000, 2), false);
  assert.equal(o.push(9000, 1), false);
  assert.equal(o.push(70_000, 2), false);
  assert.equal(o.push(73_200, 2), true, 'again after the quiet minute');

  assert.deepEqual(GUARD_ACTIONS, ['off', 'hide', 'lock']);
  assert.equal(presenceSettings({ privacyGuard: 'lock' }).guard, 'lock');
  assert.equal(presenceSettings({ privacyGuard: 'nuke' }).guard, 'off');
  const did = [], said = [];
  let guard = 'hide';
  const pr = createPresence({ ui: (m) => did.push(m), say: (t) => said.push(t), press: async (k) => { did.push(['press', k]); return { ok: true }; }, media: async () => 'paused', settings: () => ({ ...presenceSettings({}), guard }), hide: async () => { did.push(['hide']); return { ok: true }; } });
  pr.start();
  assert.equal(did[0].guard, true, 'the page watches for others only when it is on');
  assert.equal(await pr.event({ event: 'onlooker' }), 'hidden');
  assert.deepEqual(did.at(-1), ['hide']);
  guard = 'lock';
  assert.equal(await pr.event({ event: 'onlooker' }), 'locked');
  assert.deepEqual(did.at(-1), ['press', 'lock']);
  guard = 'off';
  assert.equal(await pr.event({ event: 'onlooker' }), 'off');
  assert.deepEqual(said, [], 'never says anything out loud with someone else there');
}

// ---------------------------------------------------------------- custom gestures and look (air.mjs)
{
  assert.deepEqual(gestureMap(null), GESTURE_DEFAULTS);
  assert.deepEqual(gestureMap({ peace: 'mute', rock: 'rm -rf', bogus: 'lock' }), { ...GESTURE_DEFAULTS, peace: 'mute' }, 'junk dropped');
  for (const a of ['volume_up', 'screenshot', 'show_list', 'none']) assert.ok(GESTURE_ACTIONS.includes(a), a);
  assert.match(gestureText(gestureMap({ peace: 'mute' })), /peace sign: mute/);
  assert.equal(GESTURES.length, 8);

  const sent = [];
  let map = { peace: 'mute' };
  const air = createAir({ ui: (m) => { sent.push(m); if (m.kind === 'air_do' && m.id) setTimeout(() => answer(m), 0); }, mouseOk: true, gestures: () => map, timeout: 200 });
  const answer = (m) => {
    if (m.action === 'pose') air.onShapes({ id: m.id, pose: 'rock' });
    if (m.action === 'save') air.onShapes({ id: m.id, shapes: [{ kind: 'rectangle', x: 1, y: 2, w: 3, h: 4 }], png: 'iVBORw0KGgo=', w: 300, h: 200 });
  };
  const look = await air.run({ action: 'look' });
  assert.equal(look.content[1].type, 'image');
  assert.equal(look.content[1].mediaType, 'image/png');
  assert.match(look.content[0].text, /draw a neat version with draw/);
  assert.match(look.content[0].text, /rectangle at 1,2/);
  assert.equal(await air.pose(), null, 'not running: no pose');
  const started = await air.run({ action: 'start', mode: 'keys' });
  assert.match(started, /air keyboard/);
  assert.match(started, /camera picture/, 'tells them about the on-screen help');
  assert.deepEqual(sent.at(-1).gestures, { ...GESTURE_DEFAULTS, peace: 'mute' }, 'the page gets their gestures');
  air.onState({ on: true, mode: 'keys' });
  assert.equal(await air.pose(), 'rock');
  map = { rock: 'lock' };
  air.gesturesChanged();
  assert.deepEqual(sent.at(-1), { kind: 'air_gestures', map: { ...GESTURE_DEFAULTS, rock: 'lock' } });
  const off = createAir({ ui: () => {}, mouseOk: false });
  assert.match(await off.run({ action: 'start', mode: 'keys' }), /keyboard works on Windows only/);
}

// ---------------------------------------------------------------- the document scanner
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-scan-'));
{
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]);
  const pdf = jpegToPdf(jpg, 1200, 1600).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.trimEnd().endsWith('%%EOF'));
  assert.match(pdf, /\/Width 1200 \/Height 1600/);
  assert.match(pdf, /\/Filter \/DCTDecode/);
  const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(xref, xref + 4), 'xref', 'the cross-reference table is where it says');
  for (const m of pdf.matchAll(/(\d{10}) 00000 n/g)) assert.match(pdf.slice(Number(m[1]), Number(m[1]) + 10), /^\d+ 0 obj/);
  assert.match(jpegToPdf(jpg, 1600, 900).toString('latin1'), /\/MediaBox \[0 0 842 473\.\d+\]/, 'landscape page for a wide picture');
  assert.throws(() => jpegToPdf(Buffer.from('not a jpeg'), 10, 10), /not a picture/);

  const dir = path.join(tmp, 'Alfred scans');
  const now = new Date(2026, 11, 6, 9, 5);
  const a = await saveScan(jpg, { dir, home: tmp, w: 100, h: 140, now });
  const b = await saveScan(jpg, { dir, home: tmp, w: 100, h: 140, now });
  assert.equal(path.basename(a), 'Scan 2026-12-06 09.05.pdf');
  assert.equal(path.basename(b), 'Scan 2026-12-06 09.05 (2).pdf', 'never overwrites');
  await assert.rejects(saveScan(jpg, { dir: path.join(tmp, '.ssh'), home: tmp, w: 1, h: 1 }), /./, 'the write check applies');

  assert.ok(CAMERA_PURPOSES.includes('scan'));
  assert.match(cameraNote({ purpose: 'scan', url: 'camera:1', w: 10, h: 10, scanned: a }), /saved as a PDF: .*Scan 2026/);
  const asked = [];
  const cam = createCamera({ request: (id, dev, opts) => { asked.push(opts); cam.frame({ id, ok: true, data: 'A'.repeat(200), w: 1, h: 1 }); } });
  await cam.shot({ scan: true });
  assert.deepEqual(asked, [{ scan: true }], 'the page is told to scan');

  // The tool: scan saves the PDF and shows the picture; off when file edits are off.
  const base = { allowActions: () => true, ui: () => {}, ask: async () => 'Allow', openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: () => '', commitmentsText: () => '', userName: 'Dee' };
  const saved = [];
  const camera = { on: () => true, shot: async (o) => ({ mediaType: 'image/jpeg', data: jpg.toString('base64'), w: 100, h: 140, o }), saveScan: async (j, w, h) => { saved.push([j.length, w, h]); return 'C:/Docs/Alfred scans/Scan.pdf'; } };
  const t = createTools({ ...base, camera }).tools.find((x) => x.name === 'look_through_camera');
  const r = await t.execute({ purpose: 'scan' });
  assert.deepEqual(saved, [[jpg.length, 100, 140]]);
  assert.match(r.content[0].text, /Scan\.pdf/);
  await assert.rejects(createTools({ ...base, allowActions: () => false, camera }).tools.find((x) => x.name === 'look_through_camera').execute({ purpose: 'scan' }), /./);

  // gesture_shortcuts
  let gm = { ...GESTURE_DEFAULTS };
  const air = { on: () => true, gestures: { get: () => gm, set: (g, a) => { gm = { ...gm, [g]: a }; }, reset: () => { gm = { ...GESTURE_DEFAULTS }; } } };
  const gs = createTools({ ...base, air }).tools.find((x) => x.name === 'gesture_shortcuts');
  assert.match(await gs.execute({ action: 'set', gesture: 'peace', does: 'mute' }), /peace sign now does mute/);
  assert.equal(gm.peace, 'mute');
  assert.match(await gs.execute({ action: 'list' }), /peace sign: mute/);
  assert.match(await gs.execute({ action: 'reset' }), /Back to the defaults/);
  assert.equal(gm.peace, 'none');
}

// ---------------------------------------------------------------- wiring
{
  const page = read('../../../jarvis/air.js');
  assert.match(page, /invoke\?\.\('air_type'/, 'the air keyboard types through the shell');
  // One key at a time, in order, with a gap: keys fired together arrived scrambled (text typed from the phone).
  assert.match(page, /typeChain = typeChain\.then\(\(\) => invoke\?\.\('air_type', \{ key: k \}\)\)\.then\(\(\) => new Promise\(\(r\) => setTimeout\(r, KEY_GAP_MS\)\)/);
  assert.doesNotMatch(page, /^\s+invoke\?\.\('air_type'/m, 'no key is sent outside the queue');
  assert.match(page, /function preview\(/, 'a camera picture while it runs');
  assert.match(page, /function sheet\(/, 'a cheat sheet');
  assert.match(page, /function modeBar\(/, 'a mode bar you point at');
  assert.match(page, /function holdRing\(/, 'a ring while a gesture is held');
  assert.match(page, /'volume_up' : 'volume_down'/);
  assert.match(page, /'scroll_down' : 'scroll_up'/);
  assert.match(read('../../../jarvis/host.js'), /if \(m\.scan\) scanLook\(/);
  assert.match(read('../../../jarvis/presence.js'), /event: 'onlooker'/);
  const rs = read('../../src-tauri/src/air.rs');
  for (const k of ['"volume_up"', '"scroll_down"', '"mute"', 'pub fn air_type']) assert.ok(rs.includes(k), k);
  const sk = read('../sidekick.mjs');
  assert.match(sk, /'air_gesture'/);
  assert.match(sk, /guard_/);
  assert.match(sk, /saveScan\(jpeg, \{ dir: SCANS/);
  const panel = read('../../../panel/panel.js');
  assert.match(panel, /\['keys', 'Keys'\]/);
  assert.match(panel, /airgesturesreset/);
  assert.match(panel, /guard_/);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('hands plus ok');
