// Studying: homework mode (explain step by step and help them get there, rather than hand over the answer) and
// flashcards with spaced repetition (the Leitner system: a card you know moves up a box and comes back later; one you
// miss goes back to box 1 and comes back soon). Decks are kept in Data/flashcards.json.
import fsp from 'node:fs/promises';
import path from 'node:path';

/** Days until a card in each box comes back. */
export const BOX_DAYS = [0, 1, 2, 4, 8, 16, 32];
const DAY = 864e5;
/** A card after an answer: up a box when right, back to box 1 when wrong, due again by its box. */
export function review(card, right, now = Date.now()) {
  const box = right ? Math.min(BOX_DAYS.length - 1, (card.box ?? 0) + 1) : 1;
  return { ...card, box, due: now + BOX_DAYS[box] * DAY, seen: (card.seen ?? 0) + 1, right: (card.right ?? 0) + (right ? 1 : 0) };
}
/** The card to ask next: the most overdue one, new cards (box 0) after due ones. */
export function nextCard(cards, now = Date.now()) {
  const due = cards.filter((c) => (c.due ?? 0) <= now);
  if (!due.length) return null;
  return due.sort((a, b) => ((a.box ?? 0) === 0) - ((b.box ?? 0) === 0) || (a.due ?? 0) - (b.due ?? 0))[0];
}
export function createDecks({ file, fs = fsp, now = () => Date.now() }) {
  let data = null;
  const load = async () => { if (!data) data = await fs.readFile(file, 'utf8').then(JSON.parse, () => ({ decks: {} })); data.decks ??= {}; return data; };
  const save = async () => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data, null, 1)); };
  const name = (n) => String(n ?? '').trim().slice(0, 40);
  const deck = (n) => { const k = Object.keys(data.decks).find((x) => x.toLowerCase() === name(n).toLowerCase()); return k ? [k, data.decks[k]] : null; };
  return {
    async list() { await load(); return Object.entries(data.decks).map(([n, cards]) => ({ name: n, cards: cards.length, due: cards.filter((c) => (c.due ?? 0) <= now()).length })); },
    /** Cards added to a deck (made if new); repeats of a question already there are skipped. */
    async add(n, cards) {
      await load();
      if (!name(n)) throw new Error('Say the deck\'s name.');
      const got = deck(n) ?? [name(n), (data.decks[name(n)] = [])];
      let id = got[1].reduce((m, c) => Math.max(m, c.id), 0), added = 0;
      for (const c of cards ?? []) {
        const q = String(c?.q ?? '').trim().slice(0, 300), a = String(c?.a ?? '').trim().slice(0, 500);
        if (!q || !a || got[1].some((x) => x.q.toLowerCase() === q.toLowerCase())) continue;
        got[1].push({ id: ++id, q, a, box: 0, due: now() }); added++;
      }
      if (got[1].length > 500) got[1].splice(0, got[1].length - 500);
      await save();
      return { deck: got[0], added, total: got[1].length };
    },
    async next(n) { await load(); const d = deck(n); if (!d) return null; const c = nextCard(d[1], now()); return c ? { deck: d[0], ...c, left: d[1].filter((x) => (x.due ?? 0) <= now()).length } : { deck: d[0], none: true, soonest: Math.min(...d[1].map((x) => x.due ?? 0)) }; },
    async answer(n, id, right) {
      await load(); const d = deck(n); if (!d) throw new Error(`No deck called ${n}.`);
      const i = d[1].findIndex((c) => c.id === Number(id)); if (i < 0) throw new Error(`No card #${id} in ${d[0]}.`);
      d[1][i] = review(d[1][i], !!right, now()); await save();
      return d[1][i];
    },
    async remove(n) { await load(); const d = deck(n); if (!d) return false; delete data.decks[d[0]]; await save(); return true; },
  };
}
/** The live-state line while homework mode is on. */
export const homeworkLine = (name) => `- Homework mode is ON: when ${name} asks about schoolwork (a question, a photo of a worksheet, something on screen), teach rather than tell. Work out what they already know, explain the idea, then guide them one step at a time with a question for them to answer each step; check their working and say exactly where it went wrong. Give the full answer only when they've had a real go or ask for it outright. Offer to make flashcards (flashcards make) from what they're learning.\n`;
