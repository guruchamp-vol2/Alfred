// Hand tracking, fitted and extended: how it feels (reach, trackpad, pinch, hands, rest, holds), typing (swipe words,
// suggestions, the big keyboard, fingerspelling), piano and drums, pens, pages, physics, 3D models and PDFs, and the
// page itself running without a camera. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { AIR_ACTIONS, AIR_FEEL_DEFAULTS, AIR_MODES, AIR_PENS, TYPING_MODES, airFeel, createAir, feelPatch } from '../air.mjs';
import { SOLID_KINDS, meshOf, saveModel, solidsToObj } from '../air3d.mjs';
import { jpegsToPdf, savePages } from '../scan.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('../../../jarvis/airgesture.js'), { window, Math });
vm.runInNewContext(read('../../../jarvis/airwords.js'), { window, Math });
const G = window.Jarvis.airGesture, WORDS = window.Jarvis.airWords;
const plain = (v) => JSON.parse(JSON.stringify(v));

// A right hand as the camera sees it (as in air.test.mjs): wrist low, knuckles above, each finger up or curled.
// thumb: where the thumb tip is; tips: moved fingertips ({8: [x, y]}).
function hand({ up = [true, true, true, true], thumb = [0.35, 0.62], tips = {}, dx = 0, dy = 0 } = {}) {
  const P = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  const set = (i, x, y) => { P[i] = { x: x + dx, y: y + dy, z: 0 }; };
  set(0, 0.5, 0.8);
  [[5, 0.44], [9, 0.5], [13, 0.56], [17, 0.62]].forEach(([k, x], f) => {
    set(k, x, 0.6);
    if (up[f]) { set(k + 1, x, 0.5); set(k + 2, x, 0.45); set(k + 3, x, 0.4); }
    else { set(k + 1, x, 0.52); set(k + 2, x, 0.58); set(k + 3, x, 0.64); }
  });
  set(1, 0.44, 0.75); set(2, 0.4, 0.7); set(3, 0.37, 0.66); set(4, thumb[0], thumb[1]);
  for (const [i, [x, y]] of Object.entries(tips)) set(Number(i), x, y);
  return P;
}

// ---------------------------------------------------------------- feel: reach, pointer, pinch, hands
{
  // The steady point is the knuckles: a pinch (thumb to index tip) doesn't move it.
  const open = hand(), pinched = hand({ thumb: [0.44, 0.41] });
  assert.deepEqual(plain(G.steadyPoint(open)), plain(G.steadyPoint(pinched)));
  // Aiming at the fingertips (the default): the index tip while open, and the point between thumb and finger once
  // pinched, moving there smoothly (no jump as the pinch closes). Knuckles: the steady point.
  const tip = G.aimPoint(open), pin = G.aimPoint(pinched), mid = G.tipPoint(pinched);
  assert.deepEqual([tip.x, tip.y], [open[8].x, open[8].y], 'open: the index fingertip');
  assert.ok(Math.hypot(pin.x - mid.x, pin.y - mid.y) < 0.01, 'pinched: between the fingertips');
  const halfway = hand({ thumb: [0.4, 0.5] }), hw = G.aimPoint(halfway);
  assert.ok(hw.y > halfway[8].y && hw.y < G.tipPoint(halfway).y, 'closing: on its way, not jumping');
  assert.deepEqual(plain(G.aimPoint(open, 'knuckles')), plain(G.steadyPoint(open)));
  // Reach from a sweep: a small comfy box, mirrored like the screen, at least a fifth each way.
  const sweep = [];
  for (let i = 0; i < 60; i++) sweep.push({ x: 0.4 + (i % 10) * 0.02, y: 0.35 + Math.floor(i / 10) * 0.04 });
  const box = G.reachBox(sweep);
  assert.ok(box.x0 >= 0.38 && box.x1 <= 0.64 && box.y0 >= 0.3 && box.y1 <= 0.62, JSON.stringify(box));
  assert.ok(box.x1 - box.x0 >= 0.2 && box.y1 - box.y0 >= 0.2);
  assert.equal(G.reachBox(sweep.slice(0, 5)), null, 'too few points');
  // Mapped through it: its corners are the screen's corners; faster shrinks it.
  assert.deepEqual(plain(G.toScreenBox({ x: 1 - box.x0, y: box.y0 }, 1000, 500, box)), [0, 0]);
  assert.deepEqual(plain(G.toScreenBox({ x: 1 - box.x1, y: box.y1 }, 1000, 500, box)).map(Math.round), [1000, 500]);
  const fast = G.reachFor(box, 2);
  assert.ok(Math.abs((fast.x1 - fast.x0) - (box.x1 - box.x0) / 2) < 1e-9, 'twice the speed, half the reach');
  assert.deepEqual(Object.fromEntries(Object.entries(G.reachFor(null, 1)).map(([k, v]) => [k, +v.toFixed(6)])), { x0: 0.16, x1: 0.84, y0: 0.16, y1: 0.84 }, 'the default middle of the picture');
  // Hands: MediaPipe's Left is their right (a webcam isn't mirrored).
  assert.equal(G.sideOf('Left'), 'right'); assert.equal(G.sideOf('Right'), 'left'); assert.equal(G.sideOf(undefined), null);
  // Learnt pinch: between their open and closed gaps; overlapping ones are refused.
  const th = G.pinchThresholds([0.9, 1, 0.95, 1.1, 0.85], [0.12, 0.15, 0.1, 0.2, 0.18]);
  assert.ok(th.on > 0.2 && th.on < th.off && th.off < 0.85, JSON.stringify(th));
  assert.equal(G.pinchThresholds([0.3, 0.32], [0.29, 0.31]), null);
  // pose uses them: a loose pinch (gap 0.5) counts with a high threshold, not with the default.
  const loose = hand({ thumb: [0.44, 0.5] }); // the thumb tip 0.1 from the index tip: a gap of 0.5
  assert.equal(G.pose(loose).pinch, false);
  assert.equal(G.pose(loose, {}, { on: 0.55, off: 0.7 }).pinch, true);
  // Resting low, the nearest hands, and tips.
  assert.equal(G.resting(hand({ dy: 0.25 }), null), true);
  assert.equal(G.resting(hand(), null), false);
  assert.equal(G.resting(hand({ dy: 0.05 }), { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.6 }), true, 'below their own reach');
  assert.deepEqual(plain(G.nearest([0.2, 0.08, 0.15])), [true, false, true]);
  assert.match(G.distanceHint(0.04), /closer/); assert.match(G.distanceHint(0.4), /back/); assert.equal(G.distanceHint(0.18), '');
  assert.match(G.lightHint(20), /dark/); assert.equal(G.lightHint(120), '');
  assert.equal(G.nearPinch(0.4), true); assert.equal(G.nearPinch(0.7), false);
  // Trackpad: moves by how far the hand moved (mirrored), more for a quick move, and not at all while clutched.
  const pad = G.trackpad([500, 500]);
  pad.step({ x: 0.5, y: 0.5 }, 0, { w: 1000, h: 1000 });
  const slow = pad.step({ x: 0.49, y: 0.5 }, 100, { w: 1000, h: 1000 })[0] - 500;
  assert.ok(slow > 0, 'the hand moving right on screen moves the pointer right');
  const pad2 = G.trackpad([500, 500]);
  pad2.step({ x: 0.5, y: 0.5 }, 0, { w: 1000, h: 1000 });
  const quick = pad2.step({ x: 0.49, y: 0.5 }, 10, { w: 1000, h: 1000 })[0] - 500;
  assert.ok(quick > slow, 'a quick move goes further');
  const held = pad2.pos.slice();
  pad2.step({ x: 0.3, y: 0.3 }, 20, { clutch: true, w: 1000, h: 1000 });
  pad2.step({ x: 0.2, y: 0.2 }, 30, { clutch: false, w: 1000, h: 1000 });
  assert.deepEqual(plain(pad2.pos), plain(held), 'a fist lifts: the hand moved, the pointer stayed');
  // Magnetic targets and dwell clicks.
  assert.deepEqual(plain(G.magnet([95, 50], [{ x: 100, y: 40, w: 40, h: 20 }])).map(Math.round), [107, 50], "pulled toward the middle (120)");
  assert.deepEqual(plain(G.magnet([0, 0], [{ x: 100, y: 100, w: 10, h: 10 }])), [0, 0], 'far away: untouched');
  const dw = G.dwellWatch();
  assert.equal(dw.push([10, 10], 0), false);
  assert.equal(dw.push([12, 11], 600), false);
  assert.equal(dw.push([11, 10], 1200), true, 'held still: a click');
  assert.equal(dw.push([11, 10], 2600), false, 'once, until it moves away');
  dw.push([100, 100], 2700);
  assert.equal(dw.push([100, 100], 3900), true);
  // Practice: each step needs its thing held, then the next.
  let st = null;
  st = G.practiceStep(st, { seen: true }, 0); st = G.practiceStep(st, { seen: true }, 700);
  assert.equal(st.step, 1);
  st = G.practiceStep(st, { pinch: true }, 800); st = G.practiceStep(st, { pinch: false }, 900);
  assert.equal(st.step, 1, 'let go too soon');
  st = G.practiceStep(st, { pinch: true }, 1000); st = G.practiceStep(st, { pinch: true }, 1400);
  assert.equal(st.step, 2);
  st = { step: G.PRACTICE.length - 1, since: null, done: false };
  st = G.practiceStep(st, { open: true, still: true }, 0); st = G.practiceStep(st, { open: true, still: true }, 1000);
  assert.equal(st.done, true);
}

// ---------------------------------------------------------------- typing: the big keyboard, swipes, suggestions, letters
{
  const small = G.keyboardFor(1920, 1080), big = G.keyboardFor(1920, 1080, false, true);
  assert.equal(big.length, small.length);
  assert.ok(big[0].w > small[0].w, 'bigger keys');
  const q = big.find((k) => k.key === 'q'), t = big.find((k) => k.key === 't');
  assert.ok(q.y > t.y, 'curved: the ends of a row sit lower than its middle');
  assert.equal(G.resample([[0, 0], [10, 0]], 11).length, 11);
  assert.deepEqual(plain(G.resample([[0, 0], [10, 0]], 3)).map((p) => p.map(Math.round)), [[0, 0], [5, 0], [10, 0]]);
  // A glide through h-e-l-o (with a little wobble) spells "hello"; through t-h-e, "the".
  const keys = G.keyboardFor(1920, 1080), at = (c) => { const k = keys.find((x) => x.key === c); return [k.x + k.w / 2, k.y + k.h / 2]; };
  const glide = (word) => { const pts = []; const cs = [...word].map(at); for (let i = 1; i < cs.length; i++) for (let s = 0; s <= 8; s++) pts.push([cs[i - 1][0] + (cs[i][0] - cs[i - 1][0]) * s / 8 + (s % 2 ? 3 : -3), cs[i - 1][1] + (cs[i][1] - cs[i - 1][1]) * s / 8]); return pts; };
  assert.equal(G.swipeWords(glide('hello'), keys, WORDS.list)[0], 'hello');
  assert.equal(G.swipeWords(glide('the'), keys, WORDS.list)[0], 'the');
  assert.equal(G.swipeWords(glide('water'), keys, WORDS.list)[0], 'water');
  assert.deepEqual(plain(G.swipeWords([[0, 0]], keys, WORDS.list)), []);
  assert.deepEqual(plain(G.completions('wat', WORDS.list)), ['water', 'watch']);
  assert.ok(!G.completions('the', WORDS.list).includes('the'), 'never the word itself');
  WORDS.learn('jarvis'); assert.equal(WORDS.list[0], 'jarvis', 'a word they typed comes first');
  // Fingerspelling: the static letters it can tell apart.
  const out = [-0.1, 0], tucked = [0.48, 0.64];
  assert.equal(G.fingerLetter(hand({ thumb: tucked })), 'B');
  assert.equal(G.fingerLetter(hand({ thumb: [0.25, 0.62] })), null, 'an open hand is no letter');
  assert.equal(G.fingerLetter(hand({ up: [true, true, true, false] })), 'W');
  assert.equal(G.fingerLetter(hand({ up: [true, true, false, false], tips: { 8: [0.46, 0.4], 12: [0.48, 0.4] } })), 'U');
  assert.equal(G.fingerLetter(hand({ up: [true, true, false, false], tips: { 8: [0.38, 0.4], 12: [0.56, 0.4] } })), 'V');
  assert.equal(G.fingerLetter(hand({ up: [true, false, false, false], thumb: [0.25, 0.62] })), 'L');
  assert.equal(G.fingerLetter(hand({ up: [false, false, false, true] })), 'I');
  assert.equal(G.fingerLetter(hand({ up: [false, false, false, true], thumb: [0.25, 0.62] })), 'Y');
  assert.ok(out); // (kept for symmetry with the thumb positions above)
}

// ---------------------------------------------------------------- piano and drums
{
  const keys = G.pianoKeys(1920, 1080);
  assert.equal(keys.filter((k) => !k.black).length, 14); assert.equal(keys.filter((k) => k.black).length, 10);
  assert.equal(keys[0].note, 60); assert.equal(keys[0].name, 'C4');
  const cs = keys.find((k) => k.name === 'C#4');
  assert.equal(G.pianoKeyAt(keys, cs.x + 2, cs.y + 5).name, 'C#4', 'black keys sit on top');
  assert.equal(G.pianoKeyAt(keys, keys[0].x + 3, keys[0].y + keys[0].h - 5).name, 'C4');
  // A finger tapping down: its tip well below the others'.
  assert.deepEqual(plain(G.fingerPresses(hand())), [false, false, false, false]);
  assert.deepEqual(plain(G.fingerPresses(hand({ tips: { 8: [0.44, 0.46] } }))), [true, false, false, false]);
  assert.deepEqual(plain(G.fingerPresses(hand({ tips: { 8: [0.44, 0.43] } }), [true, false, false, false])), [true, false, false, false], 'held until it comes back up');
  // A strike: fast down, then a stop; once, until the hand lifts again.
  const sw = G.strikeWatch();
  let hits = [];
  [[0, 100], [16, 130], [32, 160], [48, 190], [64, 191]].forEach(([t, y]) => hits.push(sw.push(t, y)));
  assert.ok(hits.at(-1) >= 0.5, `an ordinary strike plays near full, not softly: ${JSON.stringify(hits)}`);
  assert.equal(sw.push(80, 230), 0, 'not again on the way');
  for (const [t, y] of [[100, 200], [116, 150], [132, 100]]) sw.push(t, y);
  hits = [[200, 100], [216, 140], [232, 180], [248, 220], [264, 221]].map(([t, y]) => sw.push(t, y));
  assert.ok(hits.at(-1) > 0, 'lifted and struck again');
  const pads = G.drumPads(1920, 1080);
  assert.deepEqual(plain(pads.map((p) => p.id)), ['hihat', 'snare', 'tom', 'crash', 'kick']);
  assert.equal(G.padAt(pads, pads[1].cx, pads[1].cy).id, 'snare');
  assert.equal(G.padAt(pads, 5, 5), null);
}

// ---------------------------------------------------------------- pens, filling and physics
{
  const line = { type: 'free', pts: [[0, 0], [100, 0]] };
  assert.equal(G.nearShape(line, 50, 8, 10), true); assert.equal(G.nearShape(line, 50, 30, 10), false);
  const sq = [[0, 0], [100, 0], [100, 100], [0, 100]];
  assert.equal(G.inside(sq, 50, 50), true); assert.equal(G.inside(sq, 150, 50), false);
  assert.equal(G.fillable({ type: 'square', pts: sq }), true);
  assert.equal(G.fillable({ type: 'free', raw: true, pts: [[0, 0], [100, 0], [100, 100], [0, 100], [3, 4]] }), true, 'a loop whose ends nearly meet');
  assert.equal(G.fillable(line), false);
  // Falling: a solid lands on the floor and stays; two pile up instead of overlapping.
  const a = { at: [500, 100], size: 100, v: [0, 0] };
  for (let i = 0; i < 200; i++) G.physicsStep([a], 16, { w: 1000, h: 1000 });
  assert.ok(Math.abs(a.at[1] - (1000 - 40 - 50)) < 1 && Math.abs(a.v[1]) < 1, JSON.stringify(a));
  const b = { at: [510, 100], size: 100, v: [0, 0] }, c = { at: [500, 400], size: 100, v: [0, 0] };
  for (let i = 0; i < 400; i++) G.physicsStep([b, c], 16, { w: 1000, h: 1000 });
  assert.ok(Math.hypot(b.at[0] - c.at[0], b.at[1] - c.at[1]) >= 95, 'they rest on each other');
  const held = { at: [100, 100], size: 50, v: [0, 0], held: true };
  G.physicsStep([held], 16, { w: 1000, h: 1000 });
  assert.deepEqual(held.at, [100, 100], 'a held one stays in the hand');
  // Stacking: let go just above another, it sits on top, centred.
  const base = { at: [300, 500], size: 100 }, top = { at: [320, 430], size: 80 };
  assert.deepEqual(plain(G.snapOnto(top, [base, top])), [300, 500 - 81]);
  assert.equal(G.snapOnto({ at: [800, 100], size: 80 }, [base]), null);
}

// ---------------------------------------------------------------- the sidecar: feel settings, new actions
{
  assert.ok(['write', 'spell', 'piano', 'drums'].every((m) => AIR_MODES.includes(m)));
  assert.ok(['write', 'spell'].every((m) => TYPING_MODES.includes(m)) && !TYPING_MODES.includes('piano'));
  assert.deepEqual(airFeel(null), AIR_FEEL_DEFAULTS);
  const f = airFeel({ pointer: 'trackpad', speed: 9, smooth: 'wobbly', hand: 'left', wake: true, dwell: 'yes', box: { x0: 0.3, y0: 0.3, x1: 0.32, y1: 0.7 }, pinch: { on: 0.3, off: 0.2 }, evil: 1 });
  assert.equal(f.aim, 'tips', 'fingertips by default'); assert.equal(airFeel({ aim: 'knuckles' }).aim, 'knuckles'); assert.equal(airFeel({ aim: 'elbow' }).aim, 'tips');
  assert.deepEqual(feelPatch('aim', 'knuckles').patch, { aim: 'knuckles' });
  assert.equal(f.pointer, 'trackpad'); assert.equal(f.speed, 3, 'clamped'); assert.equal(f.smooth, 'normal'); assert.equal(f.hand, 'left');
  assert.equal(f.wake, true); assert.equal(f.dwell, false, 'only true or false'); assert.equal(f.box, null, 'too narrow'); assert.equal(f.pinch, null, 'off below on');
  assert.ok(!('evil' in f));
  assert.deepEqual(airFeel({ box: { x0: 0.2, y0: 0.2, x1: 0.6, y1: 0.7 } }).box, { x0: 0.2, y0: 0.2, x1: 0.6, y1: 0.7 });
  assert.deepEqual(feelPatch('speed', 'fast').patch, { speed: 1.6 });
  assert.deepEqual(feelPatch('hand', 'Right').patch, { hand: 'right' });
  assert.deepEqual(feelPatch('wake', 'on').patch, { wake: true });
  assert.deepEqual(feelPatch('reach', 'reset').patch, { box: null });
  assert.match(feelPatch('pointer', 'joystick').why, /absolute, trackpad/);
  assert.match(feelPatch('colour', 'x').why, /Settings:/);

  const sent = [], feelNow = { ...AIR_FEEL_DEFAULTS }, patches = [], pdfs = [], models = [];
  const air = createAir({ ui: (m) => sent.push(m), mouseOk: true, timeout: 30, wait: async () => {},
    feel: () => feelNow, setFeel: (p) => { patches.push(p); Object.assign(feelNow, p); }, standby: () => feelNow.wake,
    savePdf: async (pages) => { pdfs.push(pages); return '/docs/Whiteboard.pdf'; }, save3d: async (s) => { models.push(s); return '/docs/Model.obj'; } });
  // feel: a setting in words, kept, and the page told.
  assert.match(await air.run({ action: 'feel', setting: 'pointer', value: 'trackpad' }), /trackpad/);
  assert.deepEqual(patches.pop(), { pointer: 'trackpad' });
  assert.match(await air.run({ action: 'feel', setting: 'wake', value: 'on' }), /camera stays on/);
  assert.match(await air.run({ action: 'feel', setting: 'speed', value: 'warp' }), /slow, normal/);
  air.feelChanged();
  assert.deepEqual(sent.pop(), { kind: 'air_feel', feel: airFeel(feelNow), standby: true });
  // The page learnt their reach: kept only when it's a real box.
  assert.deepEqual(air.onFeel({ patch: { box: { x0: 0.2, y0: 0.2, x1: 0.7, y1: 0.7 } } }), { box: { x0: 0.2, y0: 0.2, x1: 0.7, y1: 0.7 } });
  assert.deepEqual(air.onFeel({ patch: { box: { x0: 0, y0: 0, x1: 0.01, y1: 0.01 }, evil: 1 } }), {});
  // Passing modes go to the page, started or not.
  for (const [action, mode] of [['practice', 'practice'], ['calibrate', 'calibrate'], ['learn_pinch', 'pinchlearn'], ['tester', 'test']]) {
    sent.length = 0;
    await air.run({ action });
    assert.equal(sent.at(-1).action, 'feel_mode'); assert.equal(sent.at(-1).mode, mode);
  }
  // Waiting for a palm counts as off.
  air.onState({ on: false, standby: true });
  assert.equal(air.state().on, false); assert.equal(air.state().standby, true);
  // type, save_pdf, save3d, point_look.
  sent.length = 0;
  assert.match(await air.run({ action: 'type', text: 'hello there ' }), /Typed "hello there "/);
  assert.deepEqual(sent.pop(), { kind: 'air_do', action: 'type', text: 'hello there ' });
  const pdfAsk = air.run({ action: 'save_pdf' });
  const q1 = sent.pop();
  assert.equal(q1.action, 'pages');
  air.onShapes({ id: q1.id, pages: [{ data: Buffer.from([0xff, 0xd8, 1, 2]).toString('base64'), w: 10, h: 20 }] });
  assert.match(await pdfAsk, /Saved 1 page as a PDF: \/docs\/Whiteboard\.pdf/);
  assert.equal(pdfs[0][0].jpeg[0], 0xff);
  const mAsk = air.run({ action: 'save3d' });
  const q2 = sent.pop();
  air.onShapes({ id: q2.id, solids: [{ kind: 'cube', at: [1, 2], size: 50, rot: {} }] });
  assert.match(await mAsk, /Saved 1 shape as a 3D model/);
  const pl = air.run({ action: 'point_look' });
  await new Promise((r) => setImmediate(r));
  const q3 = sent.filter((m) => m.action === 'point_look').pop();
  air.onShapes({ id: q3.id, jpeg: 'AAAA', w: 640, h: 480, pointing: true });
  const look = await pl;
  assert.equal(look.content[1].type, 'image'); assert.match(look.content[0].text, /red ring is their fingertip/);
  // Running: fill, totext, page, physics, copy, and pens in style.
  air.onState({ on: true, mode: 'draw' });
  sent.length = 0;
  await air.run({ action: 'fill', color: 'red' }); assert.deepEqual(sent.pop(), { kind: 'air_do', action: 'fill', color: 'red', to: 'last' });
  assert.match(await air.run({ action: 'totext' }), /look at the drawing/);
  await air.run({ action: 'totext', text: 'Buy milk' }); assert.deepEqual(sent.pop(), { kind: 'air_do', action: 'totext', text: 'Buy milk' });
  await air.run({ action: 'page', to: 'prev' }); assert.deepEqual(sent.pop(), { kind: 'air_do', action: 'page', to: 'prev' });
  await air.run({ action: 'physics', on: true });
  assert.ok(sent.some((m) => m.action === 'physics' && m.on === true));
  assert.match(await air.run({ action: 'style', pen: 'rainbow' }), /the rainbow/);
  assert.equal(sent.pop().pen, 'rainbow');
  assert.ok(AIR_PENS.includes('eraser') && AIR_ACTIONS.includes('point_look'));
  // Typing modes need Windows.
  const mac = createAir({ ui: () => {}, mouseOk: false });
  assert.match(await mac.run({ action: 'start', mode: 'write' }), /Windows only/);
  assert.match(await mac.run({ action: 'start', mode: 'piano' }), /^Starting the air piano/);
}

// ---------------------------------------------------------------- 3D models and PDFs
{
  for (const k of SOLID_KINDS) {
    const m = meshOf(k);
    assert.ok(m.v.length >= 4 && m.f.length >= 4, k);
    assert.ok(m.f.every((f) => f.length >= 3 && f.every((i) => i >= 0 && i < m.v.length)), `${k}: faces point at real corners`);
  }
  assert.throws(() => meshOf('teapot'));
  const obj = solidsToObj([{ kind: 'cube', at: [100, 100], size: 100, rot: { yaw: 0, pitch: 0, roll: 0 } }, { kind: 'pyramid', at: [300, 100], size: 100, rot: {} }]);
  const vs = obj.split('\n').filter((l) => l.startsWith('v ')), fs2 = obj.split('\n').filter((l) => l.startsWith('f '));
  assert.equal(vs.length, 8 + 5); assert.equal(fs2.length, 6 + 5);
  assert.ok(fs2.at(-1).split(' ').slice(1).every((i) => Number(i) >= 9 && Number(i) <= 13), 'the second shape\'s faces count on from the first');
  assert.match(obj, /^v -1\.5000 -0\.5000 -0\.5000$/m, 'centred, 100 points a unit');
  assert.throws(() => solidsToObj([]), /no 3D shapes/);
  const home = os.homedir(), dir = fs.mkdtempSync(path.join(home, '.jarvis-hf-test-'));
  try {
    const now = new Date(2026, 11, 6, 9, 5);
    const a = await saveModel([{ kind: 'sphere', at: [0, 0], size: 50, rot: {} }], { dir, home, now });
    const b = await saveModel([{ kind: 'torus', at: [0, 0], size: 50, rot: {} }], { dir, home, now });
    assert.equal(path.basename(a), 'Model 2026-12-06 09.05.obj'); assert.equal(path.basename(b), 'Model 2026-12-06 09.05 (2).obj', 'never overwritten');
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const pdf = jpegsToPdf([{ jpeg, w: 100, h: 50 }, { jpeg, w: 50, h: 100 }, { jpeg, w: 80, h: 80 }]).toString('latin1');
    assert.match(pdf, /\/Count 3/); assert.equal((pdf.match(/\/Type \/Page /g) ?? []).length, 3);
    assert.match(pdf, /xref\n0 12\n/); assert.ok(pdf.endsWith('%%EOF\n'));
    assert.throws(() => jpegsToPdf([{ jpeg: Buffer.from('nope'), w: 1, h: 1 }]), /not a picture/);
    assert.equal(path.basename(await savePages([{ jpeg, w: 10, h: 10 }], { dir, home, now })), 'Whiteboard 2026-12-06 09.05.pdf');
    await assert.rejects(saveModel([{ kind: 'cube', at: [0, 0], size: 9, rot: {} }], { dir: path.join(home, '.ssh'), home, now }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- the tool and the activity line
{
  const noop = async () => {};
  const base = { allowActions: false, ui: () => {}, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test' };
  const t = createTools({ ...base, air: { on: () => true, run: async (a) => JSON.stringify(a) } }).tools.find((x) => x.name === 'hand_tracking');
  assert.ok(t.parameters.safeParse({ action: 'feel', setting: 'speed', value: 'fast' }).success);
  assert.ok(t.parameters.safeParse({ action: 'style', pen: 'highlighter' }).success);
  assert.ok(t.parameters.safeParse({ action: 'physics', on: true }).success);
  assert.ok(t.parameters.safeParse({ action: 'page', to: 'prev' }).success);
  assert.ok(t.parameters.safeParse({ action: 'start', mode: 'drums' }).success);
  assert.ok(!t.parameters.safeParse({ action: 'style', pen: 'chainsaw' }).success);
  assert.match(t.description, /point_look/); assert.match(t.description, /calibrate and learn_pinch first/);
  assert.equal(activityOf('hand_tracking', { action: 'save3d' })[0], 'Saving your 3D model');
  assert.equal(activityOf('hand_tracking', { action: 'point_look' })[1], 'Looked where you point');
}

// ---------------------------------------------------------------- the page itself, with no camera: it loads and acts
{
  const sent = [];
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(16) }) : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  const el = () => ({ style: {}, setAttribute() {}, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,AAAA', width: 0, height: 0 });
  const win = {
    Jarvis: { airGesture: G, airWords: WORDS, origin: { x: 0, y: 0 } }, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
    __TAURI__: { core: { invoke: async (cmd, a) => { if (cmd === 'sidecar_send') sent.push(a.msg); } } },
    addEventListener() {}, navigator: { userAgent: 'Windows', mediaDevices: null },
  };
  const ctxGlobal = { window: win, document: { createElement: el, body: { appendChild() {} }, baseURI: 'http://x/' }, navigator: win.navigator, performance: { now: () => 1000 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, addEventListener() {}, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1, URL, Math, console, setTimeout, Promise, Response: class {}, crypto: {} };
  vm.runInNewContext(read('../../../jarvis/air.js'), ctxGlobal);
  const A = win.Jarvis.air;
  assert.equal(A.active, false);
  A.handle({ kind: 'air_feel', feel: { pointer: 'trackpad', hold: 'careful' }, standby: false });
  A.handle({ kind: 'air_do', action: 'add', shape: 'cube' });
  A.handle({ kind: 'air_do', action: 'copy' });
  A.handle({ kind: 'air_do', action: 'physics', on: true });
  A.handle({ kind: 'air_do', action: 'style', pen: 'rainbow', color: 'red' });
  A.handle({ kind: 'air_do', action: 'page', to: 'new' });
  A.handle({ kind: 'air_do', action: 'label', text: 'hi' });
  A.handle({ kind: 'air_do', action: 'fill', to: 'all' });
  A.handle({ kind: 'air_do', action: 'describe', id: 'd1' });
  A.handle({ kind: 'air_do', action: 'solids', id: 's1' });
  A.handle({ kind: 'air_do', action: 'pages', id: 'p1' });
  A.handle({ kind: 'air_do', action: 'point_look', id: 'l1' });
  await new Promise((r) => setImmediate(r));
  const by = (id) => sent.find((m) => m.id === id);
  assert.deepEqual(plain(by('d1').shapes.map((s) => s.kind)), ['text'], 'the new page holds just the label');
  assert.deepEqual(plain(by('s1').solids.map((s) => s.kind)), [], 'solids on this page: none (they are on page 1)');
  assert.equal(by('p1').pages.length, 2, 'both pages, as pictures');
  assert.equal(by('l1').none, true, 'no camera running: nothing to point at');
  // Starting straight into a passing mode ("Fit my reach" with hand tracking off) has what that mode needs: before,
  // its first frame crashed and was reported as a camera that doesn't work.
  assert.equal(A.freshFor('calibrate').calib.pts.length, 0);
  assert.equal(A.freshFor('pinchlearn').pinchL.open.length, 0);
  assert.equal(A.freshFor('practice').dots.length, 3);
  assert.equal(A.freshFor('draw').calib, null);
  // A slip in a frame's work is caught, not thrown out of the loop that keeps the camera going.
  const src = read('../../../jarvis/air.js');
  assert.ok(src.includes("safely('step', () => step(s, res, t))"));
  assert.ok(src.includes("safely('paint', () => paint(t))"));
  assert.ok(src.includes("if (S && S.stream === stream) { cancelAnimationFrame(S.raf); S = null; }"), 'a failed start leaves no half-started session');
}

console.log('hand feel tests: passed');
