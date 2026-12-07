// The camera (camera.mjs, the look_through_camera tool, host.js snapCamera): one photo, only when it's on and asked
// for, shown back on a photo card with a label. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CAMERA_OFF, MEMORY_OFF, SIGHT_KEEP_MS, ago, cameraError, cameraNote, createCamera, createSightings, sameThing, thingWords } from '../camera.mjs';
import { createPhotos } from '../draw.mjs';
import { createTools } from '../tools.mjs';
import { SCREEN_TOOLS } from '../agents.mjs';
import { kindOfTool } from '../route.mjs';
import { describe } from '../activity.mjs';

const JPEG = Buffer.alloc(600, 7).toString('base64');

// A photo goes out as a ui message and comes back by id; anything else is ignored.
{
  const sent = [];
  const cam = createCamera({ request: (id, device) => sent.push({ id, device }), device: () => 'cam-2' });
  const p = cam.shot();
  assert.deepEqual(sent, [{ id: 'cam1', device: 'cam-2' }]);
  assert.equal(cam.frame({ id: 'nope', ok: true, data: JPEG }), false, 'an unknown id is ignored');
  assert.equal(cam.frame({ id: 'cam1', ok: true, data: JPEG, w: 1280, h: 720 }), true);
  assert.deepEqual(await p, { mediaType: 'image/jpeg', data: JPEG, w: 1280, h: 720 });
  assert.equal(cam.waiting, 0);
  // Errors in plain words.
  const q = cam.shot();
  cam.frame({ id: 'cam2', ok: false, error: 'denied' });
  await assert.rejects(q, /not allowed to use the camera[^]*Privacy & security > Camera/);
  const r = cam.shot();
  cam.frame({ id: 'cam3', ok: true, data: '<script>' });
  await assert.rejects(r, /didn't work/, 'a frame that is not base64 is refused');
  assert.match(cameraError('none'), /can't find a camera/);
  assert.match(cameraError('busy'), /busy in another app/);
}
// It gives up when the page never answers.
{
  const cam = createCamera({ request: () => {}, timeoutMs: 30 });
  await assert.rejects(cam.shot(), /took too long/);
  assert.equal(cam.waiting, 0);
}

// The note says how to show it, and that the picture's left is the user's right.
{
  const n = cameraNote({ find: 'my keys', url: 'camera:4', w: 1280, h: 720 });
  assert.match(n, /Look for: my keys\./);
  assert.match(n, /url "camera:4"/);
  assert.match(n, /left of this picture is their right/);
  assert.match(n, /never guess/);
}

// Camera pictures are kept as looked at: labels on them are allowed, and a gone one says to look again.
{
  const photos = createPhotos({ fetchImpl: () => { throw new Error('no fetching for camera pictures'); }, max: 2 });
  const url = photos.add({ src: `data:image/jpeg;base64,${JPEG}`, title: 'keys', credit: 'Camera' });
  assert.equal(url, 'camera:1');
  const beats = [{ say: 'There.', marks: [{ kind: 'photo', url, labels: [{ text: 'Keys', x: 0.3, y: 0.6 }] }] }];
  assert.equal(photos.unseen(beats), null, 'labels on a camera picture need no see_photo');
  assert.equal((await photos.get({ url })).credit, 'Camera');
  assert.equal((await photos.see({ url })).mediaType, 'image/jpeg');
  photos.add({ src: 'data:image/jpeg;base64,AAAA' }); photos.add({ src: 'data:image/jpeg;base64,AAAA' });
  await assert.rejects(photos.get({ url }), /camera picture is gone: call look_through_camera again/);
}

// The tool: off by default (it says how to turn it on), and with it on a photo for the model plus its card url.
{
  const noop = async () => {};
  const base = { allowActions: false, ui: () => {}, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test' };
  const off = createTools(base).tools.find((t) => t.name === 'look_through_camera');
  assert.ok(off, 'look_through_camera is a tool');
  assert.equal(await off.execute({ find: 'keys' }), CAMERA_OFF);
  assert.match(CAMERA_OFF, /Use the camera" on the Camera & hands page/);
  let on = false;
  const tool = createTools({ ...base, camera: { on: () => on, shot: async () => ({ mediaType: 'image/jpeg', data: JPEG, w: 640, h: 480 }) } }).tools.find((t) => t.name === 'look_through_camera');
  assert.equal(await tool.execute({}), CAMERA_OFF, 'off until they turn it on');
  on = true;
  const r = await tool.execute({ find: 'phone' });
  assert.equal(r.content[1].type, 'image');
  assert.equal(r.content[1].data, JPEG);
  assert.match(r.content[0].text, /Look for: phone\.[^]*url "camera:1"/);
}

// Purposes: "what is this?", reading and saving get their own instructions; reading never fills gaps.
{
  const what = cameraNote({ purpose: 'what', url: 'camera:1' });
  assert.match(what, /held up to the camera is the thing they mean/);
  assert.match(what, /never guess/);
  assert.doesNotMatch(what, /Look for:/);
  assert.match(cameraNote({ url: 'camera:1' }), /held up/, 'no purpose and nothing to find: what is this');
  assert.match(cameraNote({ find: 'keys', url: 'camera:1' }), /Look for: keys\./, 'a thing to find and no purpose: find');
  const read = cameraNote({ purpose: 'read', url: 'camera:2' });
  assert.match(read, /exactly as written/);
  assert.match(read, /\[unclear\]; never fill gaps/);
  assert.doesNotMatch(read, /write_file/, 'reading out saves nothing');
  const save = cameraNote({ purpose: 'save', find: 'the whiteboard', url: 'camera:3' });
  assert.match(save, /write_file/);
  assert.match(save, /never into _raw/);
  assert.match(save, /save_photo with url "camera:3"/);
  assert.match(save, /file edits are off, read it out/);
  // Finding with camera memory: where it was last time, and a nudge to note it.
  const now = Date.UTC(2026, 11, 6, 12);
  const found = cameraNote({ find: 'keys', url: 'camera:4', memory: true, seen: { where: 'by the mug', at: now - 2 * 3600_000 }, now });
  assert.match(found, /Last time you saw it \(2 hours ago\) it was by the mug/);
  assert.match(found, /camera_memory/);
  assert.doesNotMatch(cameraNote({ find: 'keys', url: 'camera:4' }), /camera_memory/, 'memory off: no nudge');
  assert.equal(ago(30_000), 'moments');
  assert.equal(ago(60_000), '1 minute');
  assert.equal(ago(3 * 86_400_000), '3 days');
}

// Camera memory: words only, same-thing matching, newest first, 30 days, capped, and clear forgets.
{
  assert.deepEqual(thingWords('My car keys!'), ['car', 'key']);
  assert.ok(sameThing('keys', 'my car keys'));
  assert.ok(sameThing('glasses', 'reading glass'));
  assert.ok(!sameThing('keys', 'phone'));
  assert.ok(!sameThing('the', 'my'), 'nothing but filler is no thing');
  let file = '', t = 1_000_000;
  const io = { read: async () => { if (!file) throw new Error('ENOENT'); return file; }, write: async (s) => { file = s; } };
  const s = createSightings({ io, now: () => t, max: 3 });
  assert.equal(await s.last('keys'), null);
  await s.add({ thing: 'keys', where: 'by the mug' });
  t += 1000;
  await s.add({ thing: 'my keys', where: 'on the shelf' });
  assert.equal((await s.find('keys')).length, 1, 'a new sighting replaces the old one of the same thing');
  assert.equal((await s.last('car keys')).where, 'on the shelf');
  await s.add({ thing: 'phone', where: 'under the paper' });
  await s.add({ thing: 'wallet', where: 'in the bag' });
  await s.add({ thing: 'mug', where: 'left of the laptop' });
  assert.equal((await s.list()).length, 3, 'capped');
  assert.doesNotMatch(file, /data:|base64/, 'never a picture');
  const again = createSightings({ io, now: () => t + SIGHT_KEEP_MS + 5000 });
  assert.equal((await again.list()).length, 0, 'older than 30 days is gone');
  await assert.rejects(s.add({ thing: 'the', where: 'x' }), /what the thing is/);
  await s.clear();
  assert.equal((await s.list()).length, 0);
  assert.deepEqual(JSON.parse(file), { sightings: [] });
}

// The camera_memory and save_photo tools: off says how to turn it on; saving goes through the write checks.
{
  const os = await import('node:os'), path = await import('node:path');
  const noop = async () => {};
  const base = { allowActions: () => false, ui: () => {}, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Test' };
  const pick = (t, n) => t.tools.find((x) => x.name === n);
  const mem = pick(createTools(base), 'camera_memory');
  assert.equal(await mem.execute({ thing: 'keys' }), MEMORY_OFF);
  let file = '';
  const sightings = createSightings({ io: { read: async () => file || '{}', write: async (s) => { file = s; } } });
  const cam = { on: () => true, memory: () => true, sightings, shot: async () => ({ mediaType: 'image/jpeg', data: JPEG, w: 640, h: 480 }) };
  const dir = fs.mkdtempSync(path.join(os.homedir(), 'jarvis-cam-')); // inside home: writes elsewhere are blocked
  let allow = false;
  const tools = createTools({ ...base, allowActions: () => allow, camera: cam, fileDir: () => dir });
  assert.match(await pick(tools, 'camera_memory').execute({ thing: 'keys' }), /No sighting of keys/);
  assert.equal(await pick(tools, 'camera_memory').execute({ thing: 'keys', seen_where: 'by the mug' }), 'Noted: keys, by the mug.');
  assert.match(await pick(tools, 'camera_memory').execute({ thing: 'my keys' }), /^keys: by the mug \(moments ago\)/);
  // The find note carries the last sighting.
  const r = await pick(tools, 'look_through_camera').execute({ purpose: 'find', find: 'keys' });
  assert.match(r.content[0].text, /it was by the mug/);
  const url = r.content[0].text.match(/url "(camera:\d+)"/)[1];
  const save = pick(tools, 'save_photo');
  const out = path.join(dir, 'board.jpg');
  await assert.rejects(save.execute({ url, path: out }, {}), /File edits and commands are switched off/);
  allow = true;
  await assert.rejects(save.execute({ url: 'https://example.com/a.jpg', path: out }, {}), /Only pictures from the camera/);
  await assert.rejects(save.execute({ url, path: path.join(dir, 'board.txt') }, {}), /must end in \.jpg/);
  assert.match(await save.execute({ url, path: out }, {}), /Saved the picture to/);
  assert.deepEqual(fs.readFileSync(out), Buffer.from(JPEG, 'base64'));
  await assert.rejects(save.execute({ url, path: out }, {}), /said no/, 'overwriting asks (and the fake says no)');
  fs.rmSync(dir, { recursive: true, force: true });
}

// Background agents never get these (they're the chat's, like the screen); they route like screen work and show their look.
for (const t of ['look_through_camera', 'camera_memory', 'save_photo']) { assert.ok(SCREEN_TOOLS.includes(t), t); assert.equal(kindOfTool(t), 'computer'); }
assert.deepEqual(describe('look_through_camera', { find: 'my keys' }), ['Looking for my keys', 'Looked for my keys']);
assert.deepEqual(describe('look_through_camera', { purpose: 'read' }), ['Reading what you held up', 'Read what you held up']);
assert.deepEqual(describe('camera_memory', { thing: 'keys', seen_where: 'here' }), ['Noting where keys is', 'Noted where keys is']);

// The wiring: the setting starts off, the panel has the switch, the overlay takes the photo and closes the camera.
{
  const src = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const side = src('../sidekick.mjs'), host = src('../../../jarvis/host.js'), panel = src('../../../panel/panel.js');
  assert.match(side, /camera: false, \/\/ look_through_camera/);
  assert.match(side, /m\.type === 'camera_frame'\) camera\.frame\(m\)/);
  assert.match(side, /else if \(id === 'camera'\) \{\s*config\.camera = !config\.camera;/);
  assert.match(panel, /toggle\('Use the camera'/);
  assert.match(host, /if \(m\.kind === 'camera_snap'\) \{ snapCamera\(m\); return; \}/);
  assert.match(host, /for \(const t of stream\?\.getTracks\(\) \?\? \[\]\) t\.stop\(\);/, 'the camera is closed after every photo');
  const plist = src('../../src-tauri/Info.plist'), ent = src('../../src-tauri/Alfred.entitlements');
  assert.match(plist, /NSCameraUsageDescription/);
  assert.match(ent, /com\.apple\.security\.device\.camera/);
}
console.log('camera tests: passed');
