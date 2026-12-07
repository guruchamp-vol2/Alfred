// Hand tracking: the gestures and shapes (showcase/jarvis/airgesture.js), the sidecar side (air.mjs), the
// hand_tracking tool, and what keeps it private (MediaPipe's metrics refused, the model pinned). Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { AIR_FEEL_DEFAULTS, AIR_COLORS, AIR_HELP, AIR_MOUSE_ONLY_WINDOWS, AIR_OFF, AIR_SOLIDS, AIR_WIDTHS, GESTURE_DEFAULTS, airError, createAir, saveDrawing, shapesText } from '../air.mjs';
import { createTools } from '../tools.mjs';
import { SCREEN_TOOLS } from '../agents.mjs';
import { kindOfTool } from '../route.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('../../../jarvis/airgesture.js'), { window, Math });
const G = window.Jarvis.airGesture;
const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------- hands
// A right hand seen by the camera, palm on: wrist low, knuckles above, each finger straight up or curled to the palm.
function hand({ up = [true, true, true, true], pinch = false, pinch2 = false, dx = 0 } = {}) {
  const P = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  const set = (i, x, y) => { P[i] = { x: x + dx, y, z: 0 }; };
  set(0, 0.5, 0.8);
  [[5, 0.44], [9, 0.5], [13, 0.56], [17, 0.62]].forEach(([k, x], f) => {
    set(k, x, 0.6);
    if (up[f]) { set(k + 1, x, 0.5); set(k + 2, x, 0.45); set(k + 3, x, 0.4); }
    else { set(k + 1, x, 0.52); set(k + 2, x, 0.58); set(k + 3, x, 0.64); }
  });
  set(1, 0.44, 0.75); set(2, 0.4, 0.7); set(3, 0.37, 0.66); set(4, 0.35, 0.62);
  if (!up.some(Boolean)) set(4, 0.5, 0.54); // a fist: the thumb across the curled fingers
  if (pinch) set(4, P[8].x - dx + 0.01, P[8].y + 0.01);
  if (pinch2) set(4, P[12].x - dx + 0.01, P[12].y + 0.01);
  return P;
}
{
  const open = G.pose(hand());
  assert.equal(open.open, true); assert.equal(open.pinch, false); assert.equal(open.fist, false); assert.equal(open.up, 4);
  const pin = G.pose(hand({ pinch: true }));
  assert.equal(pin.pinch, true); assert.equal(pin.open, false);
  const fist = G.pose(hand({ up: [false, false, false, false] }));
  assert.equal(fist.fist, true); assert.equal(fist.pinch, false, 'a fist is not a pinch');
  assert.equal(G.pose(hand({ pinch2: true })).pinch2, true, 'thumb to middle finger');
  // The pinch holds between its two thresholds, so it doesn't flicker at the edge.
  const edge = hand(); const size = G.handSize(edge);
  edge[4] = { x: edge[8].x, y: edge[8].y + size * (G.PINCH_ON + G.PINCH_OFF) / 2, z: 0 };
  assert.equal(G.pose(edge, {}).pinch, false, 'not yet closed');
  assert.equal(G.pose(edge, { pinch: true }).pinch, true, 'not yet opened');
  // Size doesn't matter: the same hand twice as far reads the same.
  const far = hand({ pinch: true }).map((p) => ({ x: 0.5 + (p.x - 0.5) / 2, y: 0.5 + (p.y - 0.5) / 2, z: 0 }));
  assert.equal(G.pose(far).pinch, true);
}
// Thumbs up and down: not a fist, not a pinch; a plain fist is neither.
{
  const curled = () => hand({ up: [false, false, false, false] });
  const up = curled(); up[4] = { x: 0.42, y: 0.35, z: 0 };
  const down = curled(); down[4] = { x: 0.42, y: 1.0, z: 0 };
  const pu = G.pose(up), pd = G.pose(down), pf = G.pose(curled());
  assert.equal(pu.thumbUp, true); assert.equal(pu.fist, false); assert.equal(pu.thumbDown, false);
  assert.equal(pd.thumbDown, true); assert.equal(pd.fist, false);
  assert.equal(pf.thumbUp, false); assert.equal(pf.thumbDown, false); assert.equal(pf.fist, true);
  assert.equal(G.pose(hand()).thumbUp, false, 'an open hand is no thumbs up');
}
// A swipe: a quick throw sideways, once per throw; slow moves and closed hands don't count.
{
  const w = G.swipeWatch();
  assert.deepEqual([0.3, 0.4, 0.5, 0.6].map((x, i) => w.push(i * 80, x, true)), [0, 0, 0, 1]);
  assert.equal(w.push(400, 0.2, true), 0, 'resting after a swipe');
  const left = G.swipeWatch();
  assert.equal([0.7, 0.55, 0.4].map((x, i) => left.push(i * 100, x, true)).at(-1), -1);
  const slow = G.swipeWatch();
  assert.equal([0.3, 0.4, 0.5, 0.6].some((x, i) => slow.push(i * 300, x, true)), false);
  const shut = G.swipeWatch();
  assert.equal([0.3, 0.6].some((x, i) => shut.push(i * 80, x, false)), false);
  // Held: once, after the time, and again only after letting go.
  const held = G.holdWatch();
  assert.equal(held('a', true, 0, 500), false); assert.equal(held('a', true, 600, 500), true); assert.equal(held('a', true, 900, 500), false);
  held('a', false, 1000, 500); assert.equal(held('a', true, 1100, 500), false); assert.equal(held('a', true, 1700, 500), true);
}
// Mirrored like a mirror, the middle of the picture over the whole screen, clamped at the edges.
{
  assert.deepEqual(plain(G.toScreen({ x: 0.5, y: 0.5 }, 1000, 800)), [500, 400]);
  const [lx] = G.toScreen({ x: 0.3, y: 0.5 }, 1000, 800);
  assert.ok(lx > 500, 'the hand on the camera\'s left is on the screen\'s right');
  assert.deepEqual(plain(G.toScreen({ x: -1, y: 2 }, 1000, 800)), [1000, 800]);
}
// The filter: still points stay still, a step is followed (not ignored), quickly when it's fast.
{
  const f = G.oneEuro();
  let p;
  for (let i = 0; i < 30; i++) p = f.at(100 + (i % 2 ? 1.5 : -1.5), 100, i * 33);
  assert.ok(Math.abs(p[0] - 100) < 1, 'jitter is smoothed away');
  for (let i = 30; i < 60; i++) p = f.at(600, 100, i * 33);
  assert.ok(Math.abs(p[0] - 600) < 5, 'and a real move arrives');
}
// A wave: three swings of an open hand within the window; a closed hand, slow drifts or one swing don't count.
{
  const w = G.waveWatch();
  const xs = [0.5, 0.58, 0.66, 0.58, 0.5, 0.42, 0.5, 0.58, 0.66, 0.58];
  const fired = xs.map((x, i) => w.push(i * 90, x, true));
  assert.equal(fired.filter(Boolean).length, 1, 'once');
  const closed = G.waveWatch();
  assert.equal(xs.some((x, i) => closed.push(i * 90, x, false)), false, 'only an open hand');
  const slow = G.waveWatch();
  assert.equal(xs.some((x, i) => slow.push(i * 600, x, true)), false, 'too slow is no wave');
  const once = G.waveWatch();
  assert.equal([0.4, 0.6, 0.4].some((x, i) => once.push(i * 90, x, true)), false, 'one swing back is no wave');
}

// ---------------------------------------------------------------- "clean it up"
{
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const wob = (pts, a = 3) => pts.map(([x, y]) => [x + rnd() * a, y + rnd() * a]);
  const along = (vs, n = 30) => { const out = []; for (let i = 0; i < vs.length - 1; i++) for (let k = 0; k < n; k++) out.push([vs[i][0] + (vs[i + 1][0] - vs[i][0]) * k / n, vs[i][1] + (vs[i + 1][1] - vs[i][1]) * k / n]); out.push(vs.at(-1)); return out; };
  const circ = (cx, cy, rx, ry, turn = 1) => Array.from({ length: 80 }, (_, k) => { const a = k / 79 * 2 * Math.PI * turn; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; });
  const kinds = {
    circle: wob(circ(300, 300, 100, 95)), ellipse: wob(circ(300, 300, 160, 80)),
    rect: wob(along([[100, 100], [400, 100], [400, 250], [100, 250], [104, 106]])),
    square: wob(along([[100, 100], [300, 100], [300, 300], [100, 300], [100, 108]])),
    triangle: wob(along([[200, 100], [320, 300], [80, 300], [196, 108]])),
    line: wob(along([[100, 100], [500, 180]])),
    free: wob(Array.from({ length: 60 }, (_, k) => [100 + k * 6, 200 + Math.sin(k / 4) * 60])),
    quad: wob(along([[300, 100], [400, 200], [300, 300], [200, 200], [298, 104]])),
  };
  for (const [want, pts] of Object.entries(kinds)) assert.equal(G.tidy(pts).type, want, want);
  assert.equal(G.tidy(wob(circ(300, 300, 100, 100, 0.93))).type, 'circle', 'a circle not quite closed is still a circle');
  // The neat shape keeps its place and size.
  const sq = G.tidy(kinds.square), [x, y, w, h] = G.bbox(sq.pts);
  assert.ok(Math.abs(x - 100) < 6 && Math.abs(y - 100) < 6 && Math.abs(w - 200) < 10 && Math.abs(w - h) < 0.01);
  const c = G.tidy(kinds.circle);
  assert.ok(Math.abs(G.centre(c)[0] - 300) < 5 && Math.abs(G.centre(c)[1] - 300) < 5);
  assert.equal(G.tidy([[0, 0], [3, 3]]).type, 'free', 'a dot stays a dot');
  assert.equal(G.tidy([]).type, 'free');
}

// ---------------------------------------------------------------- moving, resizing, words for the model
{
  const shapes = [{ type: 'rect', pts: [[100, 100], [200, 100], [200, 150], [100, 150]] }, { solid: 'cube', at: [500, 500], size: 100, rot: { yaw: 0, pitch: 0, roll: 0 }, pts: [] }];
  assert.equal(G.hit(shapes, 150, 120), 0);
  assert.equal(G.hit(shapes, 520, 470), 1);
  assert.equal(G.hit(shapes, 900, 900), -1);
  assert.equal(G.hit([{ ...shapes[0], hidden: true }], 150, 120), -1);
  // Twice the size about its centre, then a quarter turn.
  const big = G.transform(shapes[0].pts, [150, 125], 2, 0);
  assert.deepEqual(plain(G.bbox(big).map(Math.round)), [50, 75, 200, 100]);
  const turned = G.transform(shapes[0].pts, [150, 125], 1, Math.PI / 2);
  assert.deepEqual(plain(G.bbox(turned).map(Math.round)), [125, 75, 50, 100]);
  assert.deepEqual(plain(G.transform([[0, 0]], [0, 0], 1, 0, 5, 7)), [[5, 7]], 'a plain move');
  const words = G.describe(shapes, { x: 1920, y: 0 });
  assert.deepEqual(plain(words), [{ kind: 'rect', x: 2020, y: 100, w: 100, h: 50 }, { kind: 'cube', x: 2370, y: 450, w: 100, h: 100, solid: true }], 'in global screen points');
  assert.match(shapesText(words), /1\. rect at 2020,100, 100×50\n2\. cube \(3D\) at 2370,450/);
  assert.equal(shapesText([]), 'Nothing is drawn yet.');
}

// ---------------------------------------------------------------- 3D
{
  assert.deepEqual(plain(G.SOLID_NAMES).sort(), [...AIR_SOLIDS].sort(), 'the tool offers exactly the solids the page can draw');
  for (const n of G.SOLID_NAMES) {
    const lines = G.SOLIDS[n]();
    assert.ok(lines.length >= 3 && lines.every((l) => l.length >= 2 && l.every((p) => p.length === 3 && p.every(Number.isFinite))), n);
    assert.ok(lines.flat().every((p) => p.every((c) => Math.abs(c) <= 0.55)), `${n} fits its unit box`);
  }
  assert.equal(G.solidFor('square'), 'cube'); assert.equal(G.solidFor('triangle'), 'pyramid'); assert.equal(G.solidFor('circle'), 'sphere'); assert.equal(G.solidFor('free'), null);
  // Seen straight on, a point lands where it should; turned half way round, left and right swap.
  const [x0, y0] = G.project([0.5, 0.5, 0], {}, 100, [300, 300]);
  assert.deepEqual([Math.round(x0), Math.round(y0)], [350, 250]);
  const [x1] = G.project([0.5, 0, 0], { yaw: Math.PI }, 100, [300, 300]);
  assert.ok(x1 < 300);
  const near = G.project([0, 0, -0.5], {}, 100, [0, 0]), far = G.project([0, 0, 0.5], {}, 100, [0, 0]);
  assert.ok(near[2] < far[2], 'depth: near is less than far');
}

// ---------------------------------------------------------------- the sidecar side
{
  const sent = [];
  const air = createAir({ ui: (m) => sent.push(m), mouseOk: false, device: () => 'cam2', timeout: 50 });
  assert.equal(await air.run({ action: 'tidy' }), "Hand tracking isn't running. Start it first (action start).");
  assert.equal(await air.run({ action: 'start', mode: 'mouse' }), AIR_MOUSE_ONLY_WINDOWS, 'no air mouse off Windows');
  assert.equal(sent.length, 0);
  const r = await air.run({ action: 'start' });
  assert.match(r, /^Starting air drawing \(the first time/);
  assert.ok(r.includes(AIR_HELP.draw) && /both open hands/.test(r));
  assert.deepEqual(sent.pop(), { kind: 'air', on: true, mode: 'draw', gestures: GESTURE_DEFAULTS, feel: AIR_FEEL_DEFAULTS, standby: false, device: 'cam2' });
  assert.equal(air.onState({ on: true, mode: 'draw' }), null);
  assert.deepEqual(air.state(), { on: true, mode: 'draw', mouseOk: false, standby: false });
  assert.doesNotMatch(await air.run({ action: 'start', mode: '3d' }), /first time/, 'the model is there now');
  sent.length = 0;
  // describe: asks the page and waits for its answer (or gives up).
  const asked = air.run({ action: 'describe' });
  const q = sent.pop();
  assert.equal(q.action, 'describe');
  air.onShapes({ id: q.id, shapes: [{ kind: 'circle', x: 1, y: 2, w: 3, h: 4 }] });
  assert.match(await asked, /1\. circle at 1,2, 3×4/);
  assert.match(await air.run({ action: 'describe' }), /didn't answer/, 'times out');
  for (const a of ['tidy', 'clear', 'undo']) { await air.run({ action: a }); assert.deepEqual(sent.pop(), { kind: 'air_do', action: a }); }
  assert.match(await air.run({ action: 'add' }), /Say which solid/);
  await air.run({ action: 'start', mode: 'draw' });
  sent.length = 0;
  await air.run({ action: 'add', shape: 'torus' });
  assert.deepEqual(sent, [{ kind: 'air', on: true, mode: '3d', gestures: GESTURE_DEFAULTS, feel: AIR_FEEL_DEFAULTS, standby: false, device: 'cam2' }, { kind: 'air_do', action: 'add', shape: 'torus' }], 'add starts 3D first when it is drawing');
  // The page's word: a failed start says why in plain words.
  assert.match(air.onState({ on: false, mode: 'draw', error: 'denied' }), /not allowed to use the camera/);
  assert.match(air.onState({ on: false, error: 'model' }), /hand model/);
  assert.equal(air.state().on, false);
  assert.match(airError('load'), /Restarting Jarvis/);
  assert.equal(await air.run({ action: 'save' }), "I can't save drawings here.", 'no save given');
  assert.equal(await air.run({ action: 'stop' }), "Stopped. The camera's off again.");
  assert.deepEqual(sent.pop(), { kind: 'air', on: false, standby: false });
  air.onState({ on: true, mode: 'draw' }); air.reset();
  assert.equal(air.state().on, false, 'a reloaded page ran nothing');
}

// ---------------------------------------------------------------- saving
{
  const os = await import('node:os'), path = await import('node:path');
  const home = os.homedir(), dir = fs.mkdtempSync(path.join(home, '.jarvis-air-test-'));
  try {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
    const now = new Date(2026, 11, 6, 9, 5, 7);
    const into = path.join(dir, 'Jarvis drawings');
    const a = await saveDrawing(png, { dir: into, home, now });
    assert.equal(path.basename(a), 'Drawing 2026-12-06 09.05.07.png');
    assert.deepEqual(fs.readFileSync(a), png);
    const b = await saveDrawing(png, { dir: into, home, now });
    assert.equal(path.basename(b), 'Drawing 2026-12-06 09.05.07 (2).png', 'never overwrites: a new name');
    await assert.rejects(saveDrawing(Buffer.from('not a picture at all'), { dir: into, home, now }), /not a picture/);
    await assert.rejects(saveDrawing(png, { dir: path.join(home, '.ssh'), home, now }), /protected|only write/, 'only where write_file could write');
    // The whole round: the page answers with the PNG, the sidecar saves it; nothing drawn, nothing saved.
    const saved = [];
    let answer = null;
    const air = createAir({ ui: (m) => { if (m.action === 'save') queueMicrotask(() => air.onShapes({ id: m.id, ...answer })); }, save: async (buf) => { saved.push(buf); return 'C:\\pics\\d.png'; }, timeout: 100 });
    answer = { shapes: [] };
    assert.equal(await air.run({ action: 'save' }), 'Nothing to save: draw something first.');
    answer = { shapes: [{ kind: 'circle' }], png: png.toString('base64') };
    assert.equal(await air.run({ action: 'save' }), 'Saved the drawing as a picture: C:\\pics\\d.png', 'works even when it has stopped');
    assert.deepEqual(saved, [png]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.match(read('../../../jarvis/air.js'), /lastShapes = clone\(shapes\)/, 'the page keeps the last drawing when it stops');
  assert.match(read('../sidekick.mjs'), /path\.join\(picturesDir\(HOME\), 'Jarvis drawings'\)/);
}
// The real Pictures folder, wherever OneDrive or a language moved it.
{
  const { picturesDir, desktopDir } = await import('../secondbrain.mjs');
  const reg = (name, val) => () => `\r\nHKEY_CURRENT_USER\\...\r\n    ${name}    REG_EXPAND_SZ    ${val}\r\n`;
  assert.equal(picturesDir('C:\\Users\\x', { platform: 'win32', env: {}, run: reg('My Pictures', '%USERPROFILE%\\OneDrive\\Pictures') }), 'C:\\Users\\x\\OneDrive\\Pictures');
  assert.equal(picturesDir('C:\\Users\\x', { platform: 'win32', env: {}, run: () => '' }), 'C:\\Users\\x\\Pictures');
  assert.equal(desktopDir('C:\\Users\\x', { platform: 'win32', env: {}, run: reg('Desktop', '%USERPROFILE%\\OneDrive\\Desktop') }), 'C:\\Users\\x\\OneDrive\\Desktop');
  assert.equal(picturesDir('/home/a', { platform: 'linux', env: {}, read: () => 'XDG_PICTURES_DIR="$HOME/Bilder"\n' }), '/home/a/Bilder');
  assert.equal(picturesDir('/Users/a', { platform: 'darwin' }), '/Users/a/Pictures');
}

// ---------------------------------------------------------------- the tool
{
  const noop = async () => {};
  const base = { allowActions: false, ui: () => {}, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test' };
  let on = false;
  const calls = [];
  const tool = createTools({ ...base, air: { on: () => on, run: async (a) => { calls.push(a); return 'ran'; } } }).tools.find((t) => t.name === 'hand_tracking');
  assert.equal(await tool.execute({ action: 'start' }), AIR_OFF, 'off until they turn it on');
  assert.equal(calls.length, 0);
  on = true;
  assert.equal(await tool.execute({ action: 'start', mode: '3d' }), 'ran');
  assert.deepEqual(calls, [{ action: 'start', mode: '3d' }]);
  assert.equal(tool.parameters.safeParse({ action: 'explode' }).success, false);
  assert.equal(tool.parameters.safeParse({ action: 'add', shape: 'cube' }).success, true);
  assert.equal(await createTools(base).tools.find((t) => t.name === 'hand_tracking').execute({ action: 'start' }), AIR_OFF, 'no air given: off');
  assert.ok(SCREEN_TOOLS.includes('hand_tracking'), 'background agents never get the camera');
  assert.equal(kindOfTool('hand_tracking'), 'computer');
  assert.deepEqual(activityOf('hand_tracking', { action: 'tidy' }), ['Cleaning up your drawing', 'Cleaned up your drawing']);
}

// ---------------------------------------------------------------- privacy and wiring
{
  const page = read('../../../jarvis/air.js');
  // MediaPipe's only address out is its usage metrics, which the page refuses.
  const bundle = read('../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs');
  const out = [...new Set(bundle.match(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'`)]*/gi) ?? [])];
  assert.deepEqual(out, ['https://odml.pa.googleapis.com/v1/log'], `MediaPipe talks to: ${out.join(', ')}`);
  assert.match(page, /odml\\\.pa\\\.googleapis\\\.com/, 'air.js blocks it');
  assert.match(page, /Promise\.reject\(new TypeError\('blocked by Jarvis'\)\)/);
  // The model is pinned: its address, size and SHA-256, checked every time it loads.
  assert.match(page, /sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1', size: 7819105/);
  assert.match(page, /hand_landmarker\/float16\/1\/hand_landmarker\.task/);
  // The files build.sh ships exist where it copies them from, and the page loads those names.
  const build = read('../../build.sh');
  for (const f of ['vision_bundle.mjs', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.wasm', 'LICENSE']) {
    assert.ok(build.includes(`"$MP/${f}"`), f);
    assert.ok(fs.existsSync(new URL(`../node_modules/@mediapipe/tasks-vision/${f}`, import.meta.url)), f);
  }
  for (const f of ['vision_bundle.mjs', 'vision_wasm_internal.js', 'vision_wasm_internal.wasm']) assert.ok(page.includes(f), f);
  const pkg = JSON.parse(read('../package.json'));
  assert.match(pkg.devDependencies['@mediapipe/tasks-vision'], /^\d+\.\d+\.\d+$/, 'pinned exactly');
  // The overlay loads the gestures before the page that uses them, and passes the messages on.
  const html = read('../../../desktop.html');
  assert.ok(html.indexOf('jarvis/airgesture.js') > 0 && html.indexOf('jarvis/airgesture.js') < html.indexOf('jarvis/air.js'));
  // Every hand tracking message reaches the page (air_gestures and air_feel too: gestures and feel change while it runs).
  assert.match(read('../../../jarvis/host.js'), /m\.kind === 'air' \|\| m\.kind === 'air_do' \|\| m\.kind === 'air_gestures' \|\| m\.kind === 'air_feel'\) \{ Jarvis\.air\?\.handle\(m\)/);
  for (const f of ['airwords.js', 'airmusic.js']) assert.ok(html.indexOf(`jarvis/${f}`) > 0 && html.indexOf(`jarvis/${f}`) < html.indexOf('jarvis/air.js'), `${f} loads before air.js`);
  const side = read('../sidekick.mjs');
  assert.match(side, /m\.type === 'air_state'/);
  assert.match(side, /m\.type === 'air_shapes'/);
  assert.match(side, /airHands: false/, 'off by default');
  assert.match(side, /const airOn = \(\) => !!config\.camera && !!config\.airHands;/, 'needs the camera on too');
  assert.match(side, /if \(!config\.camera && air\.state\(\)\.on\) air\.stop\(\);/, 'camera off stops it');
  assert.match(read('../../src-tauri/src/main.rs'), /air::air_mouse, air::air_key, air::air_type]/);
  // Gesture shortcuts: the page answers prompts and hushes through host.js, and presses only the shell's fixed keys.
  const host = read('../../../jarvis/host.js');
  assert.match(host, /Jarvis\.answerPrompt = \(yes\) => \{ if \(!ask\?\.choices \|\| !ask\.id\) return false;/, 'only an Allow prompt on screen');
  assert.match(host, /Jarvis\.hush = /);
  const keys = [...page.matchAll(/key\('([a-z_]+)'\)/g)].map((m) => m[1]).concat([...page.matchAll(/'(desktop_right|desktop_left)'/g)].map((m) => m[1]));
  const air = read('../../src-tauri/src/air.rs');
  for (const k of new Set(keys)) assert.ok(air.includes(`"${k}" => Key::`), `the shell knows ${k}`);
}

// The pen: a colour or a size from the lists, for what's drawn next, the newest shape or everything; labels.
{
  const sent = [];
  const air = createAir({ ui: (m) => sent.push(m), mouseOk: false, timeout: 50 });
  assert.match(await air.run({ action: 'style' }), /^Say a colour \(teal, red/);
  assert.match(await air.run({ action: 'style', color: 'chartreuse' }), /^Say a colour/, 'only the listed colours');
  assert.equal(sent.length, 0);
  assert.equal(await air.run({ action: 'style', color: 'red' }), 'The pen is now red.');
  assert.deepEqual(sent.pop(), { kind: 'air_do', action: 'style', color: 'red', to: 'new' });
  assert.equal(await air.run({ action: 'style', color: 'blue', width: 'thick', to: 'last' }), 'The pen is now blue and thick, and so is the newest shape.');
  assert.deepEqual(sent.pop(), { kind: 'air_do', action: 'style', color: 'blue', width: 'thick', to: 'last' });
  assert.match(await air.run({ action: 'style', width: 'extra thick', to: 'all' }), /and so is everything drawn\.$/);
  assert.equal(await air.run({ action: 'label', text: 'kitchen' }), "Hand tracking isn't running. Start it first (action start).");
  await air.run({ action: 'start' });
  air.onState({ on: true, mode: 'draw' });
  assert.equal(await air.run({ action: 'label', text: '   ' }), 'Say what the label should say (text).');
  assert.match(await air.run({ action: 'label', text: 'x'.repeat(200) }), /^Labelled "x{80}"/, 'labels are short');
  assert.equal(sent.pop().text.length, 80);
  assert.equal(shapesText([{ type: 'text', text: 'kitchen', x: 10, y: 10, w: 50, h: 20 }]).includes('kitchen'), true, 'describe reads labels');
  // The page knows every colour and size the tool offers.
  const page = read('../../../jarvis/air.js');
  for (const c of AIR_COLORS) assert.match(page, new RegExp(`\\b${c}: ('#|ACC)`), `the page has ${c}`);
  for (const w of AIR_WIDTHS) assert.ok(page.includes(w.includes(' ') ? `'${w}':` : `${w}:`), `the page has ${w}`);
}
// Saving to their notes: the notes flag reaches the saver.
{
  const flags = [];
  const air = createAir({ ui: (m) => { if (m.action === 'save') queueMicrotask(() => air.onShapes({ id: m.id, shapes: [{}], png: 'aGk=' })); }, save: async (buf, o) => { flags.push(o.notes); return 'C:\\notes\\Drawings\\d.png'; }, timeout: 50 });
  assert.equal(await air.run({ action: 'save', to: 'notes' }), 'Saved the drawing as a picture: C:\\notes\\Drawings\\d.png');
  await air.run({ action: 'save' });
  assert.deepEqual(flags, [true, false]);
  assert.match(read('../sidekick.mjs'), /path\.join\(brainDir\(\), 'Drawings'\)/);
}
// Gesture shortcuts: Windows only for now, like the air mouse.
{
  const air = createAir({ ui: () => {}, mouseOk: false });
  assert.match(await air.run({ action: 'start', mode: 'gestures' }), /Windows only/);
  const win = createAir({ ui: () => {}, mouseOk: true });
  assert.match(await win.run({ action: 'start', mode: 'gestures' }), /^Starting gesture shortcuts/);
}
// Mic boost: a fixed list of steps, off by default, passed to the voice helper, which keeps it to 0..24 dB.
{
  const side = read('../sidekick.mjs'), panel = read('../../../panel/panel.js');
  assert.match(side, /micBoost: 0,/);
  assert.match(side, /function micBoosts\(\) \{ return \[0, 6, 12, 18\]; \}/);
  assert.match(side, /id\.startsWith\('micboost:'\) && micBoosts\(\)\.includes\(Number/, 'only a step from the list is kept');
  assert.match(side, /gain: micBoost\(\)/);
  assert.match(panel, /act\(`micboost:\$\{x\}`\)/);
  assert.match(read('../../src-tauri/src/main.rs'), /"cmd": "gain", "db": gain/);
  assert.match(read('../../src-tauri/voice-win/src/main.rs'), /Some\("gain"\)/);
  assert.match(read('../../src-tauri/voice-win/src/audio.rs'), /fn mic_boost\(\)/, 'the helper tests its clamp');
}
// Downloads, wherever Windows moved it (phone files land in Downloads/Jarvis inbox).
{
  const { downloadsDir } = await import('../secondbrain.mjs');
  const home = process.platform === 'win32' ? 'C:\\Users\\nobody-here' : '/home/nobody-here';
  assert.ok(downloadsDir(home).endsWith('Downloads'));
}

console.log('air: ok');
