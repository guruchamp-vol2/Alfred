// More fun (fun.mjs and its wiring): a fact a day, pet mode's food and fun, the pet and avatar_look tools, dancing to
// the beat (voice-win beat.rs → shell → overlay), their own look, and the fruit slicer. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FACTS, PET, createPet, factOfDay, petAfter } from '../fun.mjs';
import { AIR_HELP, AIR_MODES } from '../air.mjs';
import { createTools } from '../tools.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

// ---------------------------------------------------------------- a fact a day
{
  assert.ok(FACTS.length >= 30 && FACTS.every((f) => f.length < 160), 'short enough to say');
  assert.equal(factOfDay('2026-12-07'), factOfDay('2026-12-07'), 'the same all day');
  const week = new Set(Array.from({ length: 7 }, (_, i) => factOfDay(`2026-12-${String(7 + i).padStart(2, '0')}`)));
  assert.equal(week.size, 7, 'a different one each day of the week');
  assert.ok(FACTS.includes(factOfDay('not a date')));
}

// ---------------------------------------------------------------- pet mode
{
  assert.equal(petAfter({ food: 80, fun: 80 }, 0).mood, 'happy');
  const later = petAfter({ food: 80, fun: 80 }, 6);
  assert.deepEqual([later.food, later.fun], [80 - 6 * PET.foodPerHour, 80 - 6 * PET.funPerHour]);
  assert.equal(petAfter({ food: 20, fun: 90 }, 0).mood, 'hungry');
  assert.equal(petAfter({ food: 90, fun: 10 }, 0).mood, 'bored');
  assert.equal(petAfter({ food: 3, fun: 3 }, 50).food, 0, 'never below empty');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-pet-'));
  try {
    let t = 0;
    const p = createPet({ file: path.join(dir, 'pet.json'), now: () => t });
    assert.equal((await p.tick()).mood, 'happy');
    t += 10 * 3600_000; // food 80 → 20 (hungry beats bored)
    const hungry = await p.tick();
    assert.equal(hungry.mood, 'hungry', JSON.stringify(hungry));
    const fed = await p.feed('a cookie 🍪');
    assert.equal(fed.food_name, 'a cookie 🍪'); assert.ok(fed.food >= hungry.food + PET.feed - 1);
    await p.feed(); // full: 100
    t += 100 * 3600_000;
    assert.equal((await p.tick()).food, 100 - 12 * PET.foodPerHour, 'a long time off counts as 12 hours at most');
    const played = await p.play();
    assert.ok(played.fun > 0 && played.played === 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'pet.json'), 'utf8')).played, 1, 'kept');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- the tools
{
  const noop = async () => {};
  const calls = [];
  const { tools } = createTools({ allowActions: true, ui: () => {}, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Dee',
    pet: { run: async (a, f) => { calls.push(['pet', a, f]); return 'ok'; } }, look: { run: async (a, p, on) => { calls.push(['look', a, p, on]); return 'ok'; } } });
  await tools.find((t) => t.name === 'pet').execute({ action: 'feed', food: 'pizza' });
  await tools.find((t) => t.name === 'avatar_look').execute({ action: 'dance', on: true });
  assert.deepEqual(calls, [['pet', 'feed', 'pizza'], ['look', 'dance', undefined, true]]);
  assert.ok(!tools.find((t) => t.name === 'pet').parameters.safeParse({ action: 'eat' }).success);
  assert.equal(activityOf('pet', { action: 'feed' })[0], 'Having a snack');
  assert.equal(activityOf('avatar_look', { action: 'clear' })[1], 'Changed my look');
}

// ---------------------------------------------------------------- the wiring
{
  // Dancing: the helper hears the beat, the shell passes it to the overlay, the avatar bounces; the setting rides voice_config.
  assert.match(read('../../src-tauri/voice-win/src/main.rs'), /Some\("beats"\) =>[^]*audio::open_loopback/);
  assert.match(read('../../src-tauri/voice-win/src/main.rs'), /emit\(json!\(\{ "type": "beat", "s":/);
  assert.match(read('../../src-tauri/src/voice.rs'), /Some\("beat"\) \{\n {8}to_overlays\(app, &ui\);/);
  assert.match(read('../../src-tauri/src/main.rs'), /"cmd": "beats", "on": dance/);
  assert.match(read('../sidekick.mjs'), /dance: !!config\.dance/);
  const host = read('../../../jarvis/host.js');
  assert.match(host, /if \(m\.type === 'beat'\) \{ for \(const t of Jarvis\.tiles \?\? \[\]\) t\.creature\.dance\?\.\(m\.s\)/);
  assert.match(host, /if \(m\.kind === 'skin_png'\)/);
  const dither = read('../../../jarvis/10-dither.js');
  assert.match(dither, /setSkin\(sk\)/); assert.match(dither, /dance\(s = 0\.5\)/); assert.match(dither, /pet\(mood\)/);
  // Their own look is kept and sent at start; the fact of the day once a day.
  const side = read('../sidekick.mjs');
  assert.match(side, /if \(config\.skin\) fs\.readFile\(SKIN_FILE/);
  assert.match(side, /config\.dailyFact !== false && config\.onboarded && config\.factDay !== today/);
  // The fruit slicer is a mode of hand tracking.
  assert.ok(AIR_MODES.includes('fruit') && /slice/.test(AIR_HELP.fruit));
  const air = read('../../../jarvis/air.js');
  assert.match(air, /\['fruit', '🍉 Fruit'\]/); assert.match(air, /function fruitTick\(s, t\)/);
  assert.match(read('../../../panel/panel.js'), /act\('airmode_fruit'\)/);
}

console.log('more fun tests: passed');
