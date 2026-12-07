// Whose voice it was: the voice helper sends a print with each spoken request (voice-win print.rs: 38 numbers, the
// averages and spreads of how the voice sounds; never the sound). People record theirs by talking a few times
// ("learn my voice"); a request's print is matched against each person's, with a limit learnt from how much their own
// prints vary. Plain arithmetic, no model: good at telling a few people at one computer apart, not proof of who is
// speaking. Saved in Data/voices.json (numbers only).
// Also here: which language a request is in, from its common words, so the answer comes back in the same one.
import fsp from 'node:fs/promises';
import path from 'node:path';

export const ENROLL_PRINTS = 5;
export const MAX_PRINTS = 20;
const isPrint = (p) => Array.isArray(p) && p.length === 38 && p.every((v) => Number.isFinite(v));

/** Each number's spread across every recorded print (people apart), floored so a steady number can't dominate. */
function spreads(all) {
  const n = all.length, d = all[0].length, out = [];
  for (let i = 0; i < d; i++) {
    const m = all.reduce((s, p) => s + p[i], 0) / n;
    const sd = Math.sqrt(all.reduce((s, p) => s + (p[i] - m) ** 2, 0) / Math.max(1, n - 1));
    out.push(Math.max(sd, 0.05 * Math.abs(m), 0.02));
  }
  return out;
}
const mean = (ps) => ps[0].map((_, i) => ps.reduce((s, p) => s + p[i], 0) / ps.length);
const gap = (a, b, sd) => Math.sqrt(a.reduce((s, v, i) => s + ((v - b[i]) / sd[i]) ** 2, 0) / a.length);

/** A person's limit: how far their own prints sit from the rest of theirs, with some room. */
export function limitOf(prints, sd) {
  if (prints.length < 2) return 1.2;
  const loo = prints.map((p, i) => gap(p, mean(prints.filter((_, j) => j !== i)), sd));
  return Math.max(0.6, Math.max(...loo) * 1.35);
}
/** Who said it: { name, score } for the closest person within their limit, else { name: null, score }. */
export function identify(print, people) {
  if (!isPrint(print)) return { name: null, score: null };
  const ready = (people ?? []).filter((p) => p.prints?.length >= 2);
  if (!ready.length) return { name: null, score: null };
  const all = ready.flatMap((p) => p.prints);
  const sd = spreads(all.length >= 3 ? all : [...all, ...all.map((p) => p.map((v) => v * 1.1))]);
  let best = null;
  for (const p of ready) {
    const g = gap(print, mean(p.prints), sd), lim = limitOf(p.prints, sd);
    const ratio = g / lim;
    if (!best || ratio < best.ratio) best = { name: p.name, ratio };
  }
  return best.ratio <= 1 ? { name: best.name, score: +(1 - best.ratio / 2).toFixed(2) } : { name: null, score: +(1 - Math.min(2, best.ratio) / 2).toFixed(2) };
}

/** Data/voices.json: { people: [{ name, owner, prints: [[38 numbers]…] }] } */
export function createVoices({ file, fs = fsp }) {
  let data = null;
  const load = async () => { if (!data) data = await fs.readFile(file, 'utf8').then(JSON.parse, () => ({ people: [] })); data.people ??= []; return data; };
  const save = async () => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data)); };
  const find = (name) => data.people.find((p) => p.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
  let learning = null; // { name, owner, prints }
  return {
    async people() { await load(); return data.people.map((p) => ({ name: p.name, owner: !!p.owner, prints: p.prints.length })); },
    get learning() { return learning ? { name: learning.name, have: learning.prints.length, need: ENROLL_PRINTS } : null; },
    /** Start learning a voice: the next spoken requests' prints are theirs. */
    async learn(name, { owner = false } = {}) {
      await load();
      const n = String(name ?? '').trim().slice(0, 30);
      if (!n) throw new Error('Say whose voice to learn.');
      if (!find(n) && data.people.length >= 8) throw new Error('That\'s 8 voices, the most. Forget one first.');
      learning = { name: n, owner: owner || !data.people.some((p) => p.owner), prints: [] };
      return this.learning;
    },
    cancel() { const was = learning; learning = null; return !!was; },
    /** A spoken request's print. While learning: kept for that person (→ { learning, done }). Else: who it was. */
    async heard(print) {
      await load();
      if (!isPrint(print)) return { name: null, score: null, noPrint: true };
      if (learning) {
        learning.prints.push(print.map(Number));
        if (learning.prints.length < ENROLL_PRINTS) return { learning: this.learning };
        const l = learning; learning = null;
        let p = find(l.name);
        if (!p) { p = { name: l.name, owner: false, prints: [] }; data.people.push(p); }
        if (l.owner) { for (const q of data.people) q.owner = false; p.owner = true; }
        p.prints = [...p.prints, ...l.prints].slice(-MAX_PRINTS);
        await save();
        return { done: { name: p.name, prints: p.prints.length } };
      }
      return identify(print, data.people);
    },
    async owner() { await load(); return data.people.find((p) => p.owner)?.name ?? null; },
    async forget(name) { await load(); const before = data.people.length; data.people = data.people.filter((p) => p !== find(name)); await save(); return before !== data.people.length; },
  };
}

// ---------------------------------------------------------------- which language
const COMMON = {
  Spanish: ['el', 'la', 'que', 'de', 'y', 'es', 'por', 'para', 'qué', 'cómo', 'mi', 'una', 'los', 'las', 'con', 'puedes', 'hola', 'gracias', 'dónde', 'está'],
  French: ['le', 'la', 'les', 'est', 'et', 'que', 'je', 'tu', 'vous', 'pour', 'une', 'des', 'du', 'pas', 'bonjour', 'merci', 'comment', 'peux', 'mon', 'avec'],
  German: ['der', 'die', 'das', 'und', 'ist', 'ich', 'du', 'nicht', 'ein', 'eine', 'mit', 'wie', 'was', 'bitte', 'danke', 'kannst', 'mein', 'auf', 'für', 'hallo'],
  Italian: ['il', 'la', 'che', 'di', 'è', 'e', 'per', 'non', 'una', 'come', 'mi', 'puoi', 'ciao', 'grazie', 'sono', 'del', 'della', 'con', 'cosa', 'dove'],
  Portuguese: ['o', 'a', 'que', 'de', 'é', 'e', 'não', 'para', 'uma', 'com', 'você', 'obrigado', 'olá', 'como', 'meu', 'minha', 'pode', 'do', 'da', 'está'],
  Dutch: ['de', 'het', 'een', 'en', 'is', 'ik', 'je', 'niet', 'van', 'wat', 'hoe', 'kun', 'mijn', 'met', 'dank', 'hallo', 'voor', 'op', 'dat', 'zijn'],
  Polish: ['nie', 'jest', 'się', 'i', 'w', 'na', 'to', 'że', 'co', 'jak', 'mój', 'moja', 'czy', 'proszę', 'dziękuję', 'cześć', 'możesz', 'z', 'do', 'ten'],
};
const ENGLISH = ['the', 'and', 'is', 'you', 'to', 'of', 'it', 'what', 'how', 'can', 'my', 'please', 'this', 'that', 'in', 'for', 'me', 'i', 'a', 'do'];
/** The language a request is written in, when it's clearly one of the common European ones other than English; else null. */
export function langOf(text) {
  const words = String(text ?? '').toLowerCase().match(/[\p{L}']+/gu) ?? [];
  if (words.length < 3) return null;
  const count = (list) => words.filter((w) => list.includes(w)).length;
  const en = count(ENGLISH);
  let best = null;
  for (const [lang, list] of Object.entries(COMMON)) { const n = count(list); if (!best || n > best.n) best = { lang, n }; }
  return best && best.n >= 2 && best.n > en * 1.5 ? best.lang : null;
}
