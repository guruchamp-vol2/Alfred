// Whose voice (voiceprint.mjs, fed by voice-win's print.rs) and which language: learning a voice from five spoken
// requests, matching later ones, a stranger staying a stranger, the voice lock in the live state, and answering in
// the language they use. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENROLL_PRINTS, createVoices, identify, langOf, limitOf } from '../voiceprint.mjs';
import { createTools } from '../tools.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
// A made-up print: a person's base sound, plus a little wobble each time they speak (a seeded random, so it's repeatable).
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const person = (base) => () => Array.from({ length: 38 }, (_, i) => +(base(i) + rnd() * 0.25).toFixed(3));
const dee = person((i) => (i < 19 ? Math.sin(i) * 3 : 1 + (i % 5) * 0.2));
const sam = person((i) => (i < 19 ? Math.cos(i * 1.7) * 3 + 1 : 1.6 - (i % 4) * 0.15));
const kid = person((i) => (i < 19 ? Math.sin(i * 0.5 + 2) * 2 - 1 : 0.7 + (i % 3) * 0.3));

// ---------------------------------------------------------------- matching
{
  const people = [{ name: 'Dee', prints: Array.from({ length: 6 }, dee) }, { name: 'Sam', prints: Array.from({ length: 6 }, sam) }];
  let right = 0;
  for (let i = 0; i < 20; i++) { if (identify(dee(), people).name === 'Dee') right++; if (identify(sam(), people).name === 'Sam') right++; }
  assert.ok(right >= 36, `known voices recognised (${right} of 40)`);
  let strangers = 0;
  for (let i = 0; i < 20; i++) if (identify(kid(), people).name === null) strangers++;
  assert.ok(strangers >= 16, `a voice nobody taught stays unknown (${strangers} of 20)`);
  assert.deepEqual(identify([1, 2, 3], people), { name: null, score: null }, 'not a print');
  assert.deepEqual(identify(dee(), []), { name: null, score: null }, 'nobody learned yet');
  assert.ok(limitOf([dee()], Array(38).fill(1)) > 0);
}

// ---------------------------------------------------------------- learning a voice, then hearing it
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-voices-'));
  try {
    const file = path.join(dir, 'voices.json');
    const v = createVoices({ file });
    await assert.rejects(v.learn(''), /whose voice/);
    await v.learn('Dee', { owner: true });
    for (let i = 1; i < ENROLL_PRINTS; i++) assert.deepEqual((await v.heard(dee())).learning, { name: 'Dee', have: i, need: ENROLL_PRINTS });
    assert.deepEqual((await v.heard(dee())).done, { name: 'Dee', prints: ENROLL_PRINTS });
    assert.equal(v.learning, null);
    await v.learn('Sam');
    for (let i = 0; i < ENROLL_PRINTS; i++) await v.heard(sam());
    assert.equal(await v.owner(), 'Dee', 'learning someone else keeps the owner');
    assert.equal((await v.heard(dee())).name, 'Dee');
    assert.equal((await v.heard(sam())).name, 'Sam');
    assert.equal((await v.heard([0])).noPrint, true);
    // Saved, numbers only; read back by a fresh one.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(saved.people[0]).sort(), ['name', 'owner', 'prints']);
    assert.equal((await createVoices({ file }).people()).length, 2);
    assert.equal(await v.forget('Sam'), true);
    assert.equal(v.cancel(), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- languages
{
  assert.equal(langOf('¿Puedes abrir el correo y leer los mensajes de hoy por favor?'), 'Spanish');
  assert.equal(langOf('Est-ce que tu peux ouvrir mon calendrier pour la semaine'), 'French');
  assert.equal(langOf('Kannst du bitte die Musik lauter machen und mir das Wetter sagen'), 'German');
  assert.equal(langOf('Puoi aprire il browser e cercare una ricetta per la cena'), 'Italian');
  assert.equal(langOf('Can you open the browser and find me a recipe for dinner'), null, 'English is the default');
  assert.equal(langOf('ok'), null, 'too short to tell');
  assert.equal(langOf('play Despacito by Luis Fonsi'), null, 'a Spanish song name in English');
}

// ---------------------------------------------------------------- the tool and the wiring
{
  const noop = async () => {};
  const calls = [];
  const voices = { ok: true, userName: 'Dee', learn: async (n, o) => { calls.push(['learn', n, o]); return { name: n, have: 0, need: 5 }; }, cancel: () => true, people: async () => [{ name: 'Dee', owner: true, prints: 5 }], forget: async () => true, lock: (on) => calls.push(['lock', on]) };
  const { tools } = createTools({ allowActions: true, ui: () => {}, ask: async () => false, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'Dee', voices });
  const t = tools.find((x) => x.name === 'voice_id');
  assert.match(await t.execute({ action: 'learn' }), /Learning Dee's voice from the next 5/);
  assert.deepEqual(calls[0], ['learn', 'Dee', { owner: true }]);
  await t.execute({ action: 'learn', name: 'Mum' });
  assert.deepEqual(calls[1], ['learn', 'Mum', { owner: false }]);
  assert.match(await t.execute({ action: 'list' }), /Dee \(owner\): 5 samples/);
  assert.match(await t.execute({ action: 'lock', on: true }), /Voice lock on/);
  assert.match(t.description, /never use it to unlock anything/);
  const side = read('../sidekick.mjs');
  assert.match(side, /voices\.heard\(m\.print\)/, 'the print that came with the words');
  assert.match(side, /Voice lock is ON and this was NOT/);
  assert.match(side, /langOf\(turnWords\)/);
  assert.match(read('../../src-tauri/src/voice.rs'), /"print": msg\.get\("print"\)/, 'the shell passes the print on');
  assert.match(read('../../src-tauri/voice-win/src/main.rs'), /self\.print = print::voice_print\(&audio, RATE\);/);
}

console.log('voiceprint tests: passed');
