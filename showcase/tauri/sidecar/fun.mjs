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
/** Writes "Jarvis settings <date>.json" in dir (a new file each time). Returns its path. */
export async function saveBackup(config, { dir, home, now = new Date(), fs = fsp, readOnly = [], version = '' } = {}) {
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
  const body = JSON.stringify({ jarvisBackup: 1, version, saved: now.toISOString(), settings: backupOf(config) }, null, 2);
  for (let i = 1; i <= 50; i++) {
    const f = path.join(dir, `Jarvis settings ${stamp}${i > 1 ? ` (${i})` : ''}.json`);
    const v = checkWrite(f, home, { exists: false, readOnly });
    if (v.level !== SAFE) throw new Error(v.reason);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(f, body, { flag: 'wx' }); return f; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  throw new Error('There are too many backups with that name already.');
}
/** The newest backup in dir, or null. */
export async function latestBackup(dir, { fs = fsp } = {}) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => /^Jarvis settings .*\.json$/.test(n)).sort();
  return names.length ? path.join(dir, names[names.length - 1]) : null;
}
/** Reads a backup: → the settings to apply over the current ones (only known keys, only same-type values). */
export async function readBackup(file, current, { fs = fsp } = {}) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  if (data?.jarvisBackup !== 1 || typeof data.settings !== 'object' || !data.settings) throw new Error("That isn't a Jarvis settings backup.");
  const clean = backupOf(data.settings), out = {};
  for (const [k, v] of Object.entries(clean)) {
    if (!(k in current)) continue; // a setting this version doesn't know
    const cur = current[k];
    if (cur !== null && cur !== undefined && v !== null && typeof v !== typeof cur) continue;
    out[k] = v;
  }
  return out;
}
