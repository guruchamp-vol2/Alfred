// The fun side: games with real randomness (a model can't flip a fair coin), rock paper scissors against your hand
// in front of the camera, a quiz that keeps score, a drawing game, outfits for the avatar, and settings backups.
import { randomInt } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SAFE, checkWrite } from './safety.mjs';

const pick = (list, rnd = randomInt) => list[rnd(list.length)];

// ---------------------------------------------------------------- games
export const GAMES = ['coin', 'dice', 'number', 'rps', 'pick'];
export const RPS = ['rock', 'paper', 'scissors'];
/** What a hand shape from hand tracking means in rock paper scissors. */
export const RPS_FROM_HAND = { fist: 'rock', palm: 'paper', peace: 'scissors' };
const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
export function rpsResult(you, me) {
  if (you === me) return 'draw';
  return BEATS[you] === me ? 'you' : 'me';
}

/** One play. → plain words with the result, for the model to say in character. */
export function playGame({ game, sides, count, max, choice, options } = {}, rnd = randomInt) {
  if (game === 'coin') return `Flipped a coin: ${rnd(2) ? 'heads' : 'tails'}.`;
  if (game === 'dice') {
    const n = Math.min(10, Math.max(1, Number(count) || 1)), s = Math.min(1000, Math.max(2, Number(sides) || 6));
    const rolls = Array.from({ length: n }, () => rnd(s) + 1);
    return `Rolled ${n} d${s}: ${rolls.join(', ')}${n > 1 ? ` (total ${rolls.reduce((a, b) => a + b, 0)})` : ''}.`;
  }
  if (game === 'number') {
    const hi = Math.min(1_000_000, Math.max(2, Number(max) || 100));
    return `Picked a number from 1 to ${hi}: ${rnd(hi) + 1}.`;
  }
  if (game === 'pick') {
    const list = (options ?? []).map((o) => String(o).trim()).filter(Boolean).slice(0, 50);
    if (list.length < 2) return 'Give me at least two options to pick from.';
    return `Picked: ${pick(list, rnd)}.`;
  }
  if (game === 'rps') {
    const you = RPS.includes(choice) ? choice : null;
    if (!you) return 'Say rock, paper or scissors (or play with your hand: start hand tracking and show it to the camera).';
    const me = pick(RPS, rnd), r = rpsResult(you, me);
    return `Rock paper scissors: they played ${you}, you played ${me}. ${r === 'draw' ? "It's a draw." : r === 'you' ? 'They win.' : 'You win.'}`;
  }
  return `Games: ${GAMES.join(', ')}.`;
}

// ---------------------------------------------------------------- the quiz
/** One quiz at a time: you ask the questions, this keeps the score. */
export function createQuiz() {
  let q = null;
  return {
    get on() { return !!q; },
    start(topic, total) {
      q = { topic: String(topic ?? 'general knowledge').slice(0, 80), total: Math.min(50, Math.max(1, Number(total) || 5)), asked: 0, right: 0 };
      return `Quiz on ${q.topic}: ${q.total} questions. Ask the first one now (one at a time, short, with one clear answer; multiple choice is fine). After each answer, call quiz with action answer and correct true or false, then say whether they were right and the answer in a sentence.`;
    },
    answer(correct) {
      if (!q) return 'No quiz is running. Start one first.';
      q.asked++; if (correct) q.right++;
      const score = `Score: ${q.right} of ${q.asked}.`;
      if (q.asked >= q.total) { const done = this.end(); return `${score} That was the last question. ${done}`; }
      return `${score} Ask question ${q.asked + 1} of ${q.total}.`;
    },
    score() { return q ? `Score: ${q.right} of ${q.asked} (${q.total - q.asked} to go) on ${q.topic}.` : 'No quiz is running.'; },
    end() {
      if (!q) return 'No quiz is running.';
      const { right, asked, topic } = q;
      q = null;
      const pct = asked ? Math.round((right / asked) * 100) : 0;
      return `Quiz over: ${right} of ${asked} on ${topic} (${pct}%). ${pct === 100 ? 'A perfect score: celebrate it.' : pct >= 70 ? 'Well done: say so.' : 'Be encouraging.'}`;
    },
  };
}

// ---------------------------------------------------------------- the drawing game
export const DRAW_WORDS = ['cat', 'house', 'tree', 'sun', 'car', 'fish', 'boat', 'star', 'flower', 'apple', 'rocket', 'umbrella', 'snowman', 'clock', 'bicycle',
  'cup', 'heart', 'moon', 'cloud', 'key', 'guitar', 'pizza', 'robot', 'bird', 'mountain', 'ice cream', 'glasses', 'hat', 'lightbulb', 'banana', 'spider', 'castle',
  'balloon', 'crown', 'anchor', 'turtle', 'kite', 'ladder', 'envelope', 'phone'];
/** A word to draw, kept here (not told to the model until it judges) so the guess is honest. */
export function createDrawingGame({ rnd = randomInt, now = () => Date.now() } = {}) {
  let word = null, started = 0;
  return {
    challenge(seconds = 60) { word = pick(DRAW_WORDS, rnd); started = now(); return { word, seconds: Math.min(300, Math.max(15, Number(seconds) || 60)) }; },
    judge() { if (!word) return null; const w = word, secs = Math.round((now() - started) / 1000); word = null; return { word: w, secs }; },
    get word() { return word; },
  };
}

// ---------------------------------------------------------------- outfits
export const OUTFITS = ['none', 'crown', 'top_hat', 'party_hat', 'santa_hat', 'cap', 'glasses', 'bow_tie', 'headphones', 'halo'];
// Several at once, one per slot: a new hat swaps out the old hat, but glasses, a bow tie, headphones and a halo all stay.
export const OUTFIT_SLOTS = { crown: 'hat', top_hat: 'hat', party_hat: 'hat', santa_hat: 'hat', cap: 'hat', glasses: 'eyes', bow_tie: 'neck', headphones: 'ears', halo: 'halo' };
/** The order they're drawn in, back to front (a hat over headphones). */
export const OUTFIT_ORDER = ['halo', 'headphones', 'crown', 'top_hat', 'party_hat', 'santa_hat', 'cap', 'glasses', 'bow_tie'];
/** A saved list (or the old single outfit) cleaned: known ones, one per slot, in drawing order. */
export function outfitList(saved) {
  const list = (Array.isArray(saved) ? saved : saved && saved !== 'none' ? [saved] : []).filter((o) => OUTFIT_SLOTS[o]);
  const bySlot = new Map();
  for (const o of list) bySlot.set(OUTFIT_SLOTS[o], o); // the last one asked for wins its slot
  return OUTFIT_ORDER.filter((o) => [...bySlot.values()].includes(o));
}
/** Puts one on (replacing whatever was in its slot). */
export const wear = (list, o) => outfitList([...outfitList(list).filter((x) => OUTFIT_SLOTS[x] !== OUTFIT_SLOTS[o]), o]);
/** Takes one off ('none' or 'all': everything). */
export const takeOff = (list, o) => (o === 'none' || o === 'all' ? [] : outfitList(list).filter((x) => x !== o));
/** The list in words: "a crown, glasses and a bow tie". */
export const outfitWords = (list) => { const w = outfitList(list).map((o) => OUTFIT_WORDS[o]); return w.length ? (w.length === 1 ? w[0] : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`) : 'nothing'; };
export const OUTFIT_WORDS = { none: 'nothing', crown: 'a crown', top_hat: 'a top hat', party_hat: 'a party hat', santa_hat: 'a Santa hat', cap: 'a cap', glasses: 'glasses', bow_tie: 'a bow tie', headphones: 'headphones', halo: 'a halo' };

// ---------------------------------------------------------------- settings backup
// Settings only, never keys or tokens (those live in the system's key store, not in settings.json) and never
// paths or IDs tied to this computer or a paired chat, so a backup is safe to keep or move to another computer.
const NOT_BACKED_UP = new Set(['phoneChat', 'phoneBotId', 'phonePinSet', 'phoneFull', 'syncDir', 'secondBrain', 'brain', 'cameraDevice', 'mic', 'lastBriefDay', 'onboarded', 'version', 'installId', 'skipAllow']);
const SECRETISH = /token|secret|password|apikey|api_key|auth|cookie|pin$/i;
/** The settings to keep: plain values, without the computer-bound and secret-looking ones. */
export function backupOf(config) {
  const out = {};
  for (const [k, v] of Object.entries(config ?? {})) {
    if (NOT_BACKED_UP.has(k) || SECRETISH.test(k)) continue;
    if (typeof v === 'string' && /^(sk-|ghp_|xox|AKIA|AIza)/.test(v)) continue;
    out[k] = v;
  }
  return out;
}
/** Writes "Alfred settings <date>.json" in dir (a new file each time). Returns its path. */
export async function saveBackup(config, { dir, home, now = new Date(), fs = fsp, readOnly = [], version = '' } = {}) {
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
  const body = JSON.stringify({ jarvisBackup: 1, version, saved: now.toISOString(), settings: backupOf(config) }, null, 2);
  for (let i = 1; i <= 50; i++) {
    const f = path.join(dir, `Alfred settings ${stamp}${i > 1 ? ` (${i})` : ''}.json`);
    const v = checkWrite(f, home, { exists: false, readOnly });
    if (v.level !== SAFE) throw new Error(v.reason);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(f, body, { flag: 'wx' }); return f; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  throw new Error('There are too many backups with that name already.');
}
/** The newest backup in dir, or null. */
export async function latestBackup(dir, { fs = fsp } = {}) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => /^Alfred settings .*\.json$/.test(n)).sort();
  return names.length ? path.join(dir, names[names.length - 1]) : null;
}
/** Reads a backup: → the settings to apply over the current ones (only known keys, only same-type values). */
export async function readBackup(file, current, { fs = fsp } = {}) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  if (data?.jarvisBackup !== 1 || typeof data.settings !== 'object' || !data.settings) throw new Error("That isn't an Alfred settings backup.");
  const clean = backupOf(data.settings), out = {};
  for (const [k, v] of Object.entries(clean)) {
    if (!(k in current)) continue; // a setting this version doesn't know
    const cur = current[k];
    if (cur !== null && cur !== undefined && v !== null && typeof v !== typeof cur) continue;
    out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------- a fun fact or joke a day
// Said once a day, the first time Alfred starts (no model call: it's instant and free). Picked by the date, so the
// same day gives the same one and every day a different one, going round the list.
export const FACTS = [
  'Honey never spoils: pots thousands of years old from Egyptian tombs were still good to eat.',
  'Octopuses have three hearts, and their blood is blue.',
  'A day on Venus is longer than its year.',
  'Bananas are berries, but strawberries aren\'t.',
  'The Eiffel Tower grows about 15 cm taller in summer, as the iron expands in the heat.',
  'Wombat poop is cube-shaped, so it doesn\'t roll away.',
  'There are more possible chess games than atoms in the observable universe.',
  'Sharks are older than trees: they\'ve been around for over 400 million years.',
  'A group of flamingos is called a flamboyance.',
  'Your brain uses about 20% of your body\'s energy, while being about 2% of its weight.',
  'The first computer bug was a real moth, found in a Harvard computer in 1947.',
  'Sea otters hold hands while they sleep, so they don\'t drift apart.',
  'Lightning is about five times hotter than the surface of the Sun.',
  'A teaspoon of a neutron star would weigh about a billion tonnes.',
  'The dot over a lowercase i or j is called a tittle.',
  'Cows have best friends, and get stressed when they\'re apart.',
  'The shortest war in history, between Britain and Zanzibar in 1896, lasted under 40 minutes.',
  'Butterflies taste with their feet.',
  'An ostrich\'s eye is bigger than its brain.',
  'The inventor of the Pringles can was buried in one.',
  'Hot water can freeze faster than cold water in some conditions: it\'s called the Mpemba effect.',
  'There\'s enough DNA in your body to stretch from the Sun to Pluto and back, many times over.',
  'Koalas have fingerprints so like ours they could confuse a crime scene.',
  'The word "robot" comes from the Czech "robota", meaning forced labour.',
  'A jiffy is a real unit of time: in physics, it\'s how long light takes to travel one centimetre.',
  'Joke: Why do programmers prefer dark mode? Because light attracts bugs.',
  'Joke: I told my computer I needed a break, and it showed me a Kit Kat advert.',
  'Joke: Why did the scarecrow win an award? He was outstanding in his field.',
  'Joke: What do you call a fake noodle? An impasta.',
  'Joke: Why don\'t skeletons fight each other? They don\'t have the guts.',
  'Joke: I would tell you a UDP joke, but you might not get it.',
  'Joke: Why was the maths book sad? It had too many problems.',
  'Joke: What did the ocean say to the beach? Nothing, it just waved.',
  'Joke: Why did the computer go to the doctor? It had a virus.',
  'Joke: How does a penguin build its house? Igloos it together.',
  'Joke: Why can\'t you trust atoms? They make up everything.',
  'Joke: What\'s an AI\'s favourite snack? Microchips.',
  'Joke: Why did the bicycle fall over? It was two tired.',
  'Joke: What do you call a bear with no teeth? A gummy bear.',
  'Joke: I asked the librarian for books about paranoia. She whispered, "They\'re right behind you."',
];
/** The fact for a day ("2026-12-07"): the same all day, a different one each day. */
export function factOfDay(day, list = FACTS) {
  let h = 0;
  for (const c of String(day)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 864e5);
  return list[(Number.isFinite(n) ? n : h) % list.length];
}

// ---------------------------------------------------------------- pet mode
// Alfred as a little pet: food and fun that run down while it's running (a full belly lasts most of a day), moods
// when they get low (hungry, bored), and feeding and playing to fill them up. Kept in Data/pet.json.
export const PET = { foodPerHour: 6, funPerHour: 9, low: 25, feed: 40, play: 35 };
/** The pet after `hours` (food and fun run down), and its mood. */
export function petAfter(p, hours) {
  const food = Math.max(0, Math.min(100, p.food - PET.foodPerHour * hours)), fun = Math.max(0, Math.min(100, p.fun - PET.funPerHour * hours));
  return { ...p, food: +food.toFixed(1), fun: +fun.toFixed(1), mood: food < PET.low ? 'hungry' : fun < PET.low ? 'bored' : food > 70 && fun > 70 ? 'happy' : 'ok' };
}
export const PET_FOODS = ['a cookie 🍪', 'pizza 🍕', 'an apple 🍎', 'a doughnut 🍩', 'some bytes 💾', 'a sandwich 🥪', 'sushi 🍣', 'ice cream 🍦'];
export function createPet({ file, fs = fsp, now = () => Date.now() }) {
  let p = null;
  const load = async () => { if (!p) p = await fs.readFile(file, 'utf8').then(JSON.parse, () => ({ food: 80, fun: 80, at: now(), fed: 0, played: 0 })); return p; };
  const save = async () => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(p)); };
  return {
    /** Time passes (only while Alfred runs; at most 12 hours at once, so a weekend off isn't a starved pet). */
    async tick() { await load(); const h = Math.min(12, Math.max(0, (now() - p.at) / 3600_000)); p = { ...petAfter(p, h), at: now() }; await save(); return { ...p }; },
    async feed(food) { await this.tick(); p.food = Math.min(100, p.food + PET.feed); p.fed++; p.mood = petAfter(p, 0).mood; await save(); return { ...p, food_name: food || PET_FOODS[p.fed % PET_FOODS.length] }; },
    async play() { await this.tick(); p.fun = Math.min(100, p.fun + PET.play); p.played++; p.mood = petAfter(p, 0).mood; await save(); return { ...p }; },
    async state() { await load(); return { ...petAfter(p, Math.min(12, Math.max(0, (now() - p.at) / 3600_000))) }; },
  };
}
