// Chess with a coach: the rules, a small engine and the teaching, in plain text so the same game works everywhere:
// the chat (the chess tool, tools.mjs), the phone link (phone.mjs answers moves at once, no model) and the terminal
// (chess-cli.mjs). One saved game (chess.json in the data folder) is shared by all three.
// The model never works out moves itself: every move, hint and verdict here comes from the rules and the search.
// Tested in test/chess.test.mjs (perft counts, notation, the coach, the lessons' puzzles).
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------- the board
// 64 squares, a8 first and h1 last (FEN order). White pieces are capitals: P N B R Q K; black ones lower case.
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FILES = 'abcdefgh';
export const sqName = (i) => FILES[i & 7] + (8 - (i >> 3));
export const sqIndex = (s) => { const m = /^([a-h])([1-8])$/.exec(s); return m ? (8 - Number(m[2])) * 8 + FILES.indexOf(m[1]) : -1; };
const white = (p) => p !== '' && p === p.toUpperCase();
const colorOf = (p) => (p === '' ? null : white(p) ? 'w' : 'b');
const upper = (p) => p.toUpperCase();
export const VALUE = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
export const NAMES = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
const side = (c) => (c === 'w' ? 'White' : 'Black');

export function parseFen(fen) {
  const parts = String(fen ?? '').trim().split(/\s+/);
  const rows = parts[0]?.split('/') ?? [];
  if (rows.length !== 8) throw new Error('A FEN needs 8 rows.');
  const b = [];
  for (const row of rows) {
    for (const ch of row) {
      if (/[1-8]/.test(ch)) for (let k = 0; k < Number(ch); k++) b.push('');
      else if (/[pnbrqkPNBRQK]/.test(ch)) b.push(ch);
      else throw new Error(`"${ch}" isn't a piece.`);
    }
    if (b.length % 8) throw new Error('A FEN row needs 8 squares.');
  }
  if (b.length !== 64) throw new Error('A FEN needs 64 squares.');
  const turn = parts[1] === 'b' ? 'b' : 'w';
  const castle = parts[2] && parts[2] !== '-' ? parts[2].replace(/[^KQkq]/g, '') : '';
  const ep = parts[3] && parts[3] !== '-' ? sqIndex(parts[3]) : -1;
  return { b, turn, castle, ep, half: Number(parts[4]) || 0, full: Number(parts[5]) || 1 };
}

export function toFen(s) {
  let out = '';
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = s.b[r * 8 + f];
      if (!p) empty++;
      else { if (empty) out += empty; empty = 0; out += p; }
    }
    if (empty) out += empty;
    if (r < 7) out += '/';
  }
  return `${out} ${s.turn} ${s.castle || '-'} ${s.ep >= 0 ? sqName(s.ep) : '-'} ${s.half} ${s.full}`;
}
// The same position for repetition: pieces, turn, castling and en passant.
const posKey = (s) => toFen(s).split(' ').slice(0, 4).join(' ');

// ---------------------------------------------------------------- moves
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const on = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;

/** Whether `by` ('w' or 'b') attacks square i. */
export function attacked(b, i, by) {
  return attackers(b, i, by, true).length > 0;
}
/** The squares of `by`'s pieces that attack square i (first only, when `one`). */
export function attackers(b, i, by, one = false) {
  const f = i & 7, r = i >> 3, out = [], w = by === 'w';
  const is = (j, kinds) => { const p = b[j]; return p !== '' && white(p) === w && kinds.includes(upper(p)); };
  // A white pawn attacks upward (towards row 0), so it sits one row below (r + 1).
  const pr = w ? r + 1 : r - 1;
  for (const df of [-1, 1]) if (on(f + df, pr) && is(pr * 8 + f + df, 'P')) { out.push(pr * 8 + f + df); if (one) return out; }
  for (const [df, dr] of KNIGHT) if (on(f + df, r + dr) && is((r + dr) * 8 + f + df, 'N')) { out.push((r + dr) * 8 + f + df); if (one) return out; }
  for (const [df, dr] of KING) if (on(f + df, r + dr) && is((r + dr) * 8 + f + df, 'K')) { out.push((r + dr) * 8 + f + df); if (one) return out; }
  for (const [dirs, kinds] of [[ROOK_DIRS, 'RQ'], [BISHOP_DIRS, 'BQ']]) {
    for (const [df, dr] of dirs) {
      for (let k = 1; on(f + df * k, r + dr * k); k++) {
        const j = (r + dr * k) * 8 + f + df * k;
        if (b[j] === '') continue;
        if (is(j, kinds)) { out.push(j); if (one) return out; }
        break;
      }
    }
  }
  return out;
}

const kingSq = (b, c) => b.indexOf(c === 'w' ? 'K' : 'k');
export const inCheck = (s, c = s.turn) => { const k = kingSq(s.b, c); return k >= 0 && attacked(s.b, k, c === 'w' ? 'b' : 'w'); };

// A move: { from, to, piece, captured, promo, flag } with flag '' | 'ep' | 'castle' | 'double'.
function pseudoMoves(s) {
  const { b, turn } = s, out = [], w = turn === 'w';
  const add = (from, to, flag = '') => {
    const piece = b[from], captured = flag === 'ep' ? (w ? 'p' : 'P') : b[to];
    if (upper(piece) === 'P' && (to >> 3) === (w ? 0 : 7)) for (const pr of 'QRBN') out.push({ from, to, piece, captured, promo: w ? pr : pr.toLowerCase(), flag });
    else out.push({ from, to, piece, captured, promo: '', flag });
  };
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (p === '' || white(p) !== w) continue;
    const f = i & 7, r = i >> 3, kind = upper(p);
    if (kind === 'P') {
      const dr = w ? -1 : 1, one = i + dr * 8;
      if (on(f, r + dr) && b[one] === '') {
        add(i, one);
        const two = one + dr * 8;
        if (r === (w ? 6 : 1) && b[two] === '') add(i, two, 'double');
      }
      for (const df of [-1, 1]) {
        if (!on(f + df, r + dr)) continue;
        const j = (r + dr) * 8 + f + df;
        if (b[j] !== '' && white(b[j]) !== w) add(i, j);
        else if (j === s.ep) add(i, j, 'ep');
      }
    } else if (kind === 'N' || kind === 'K') {
      for (const [df, dr] of kind === 'N' ? KNIGHT : KING) {
        if (!on(f + df, r + dr)) continue;
        const j = (r + dr) * 8 + f + df;
        if (b[j] === '' || white(b[j]) !== w) add(i, j);
      }
      if (kind === 'K') {
        const them = w ? 'b' : 'w', home = w ? 60 : 4, [K, Q, R] = w ? ['K', 'Q', 'R'] : ['k', 'q', 'r'];
        if (i === home && !attacked(b, home, them)) {
          if (s.castle.includes(K) && b[home + 1] === '' && b[home + 2] === '' && b[home + 3] === R
            && !attacked(b, home + 1, them) && !attacked(b, home + 2, them)) add(i, home + 2, 'castle');
          if (s.castle.includes(Q) && b[home - 1] === '' && b[home - 2] === '' && b[home - 3] === '' && b[home - 4] === R
            && !attacked(b, home - 1, them) && !attacked(b, home - 2, them)) add(i, home - 2, 'castle');
        }
      }
    } else {
      const dirs = kind === 'R' ? ROOK_DIRS : kind === 'B' ? BISHOP_DIRS : [...ROOK_DIRS, ...BISHOP_DIRS];
      for (const [df, dr] of dirs) {
        for (let k = 1; on(f + df * k, r + dr * k); k++) {
          const j = (r + dr * k) * 8 + f + df * k;
          if (b[j] === '') { add(i, j); continue; }
          if (white(b[j]) !== w) add(i, j);
          break;
        }
      }
    }
  }
  return out;
}

const CORNER_RIGHT = { 63: 'K', 56: 'Q', 7: 'k', 0: 'q' };
/** The position after a move (a new object; s is untouched). */
export function makeMove(s, m) {
  const b = s.b.slice(), w = s.turn === 'w';
  b[m.to] = m.promo || m.piece;
  b[m.from] = '';
  if (m.flag === 'ep') b[m.to + (w ? 8 : -8)] = '';
  if (m.flag === 'castle') {
    const kingSide = m.to > m.from;
    b[kingSide ? m.to - 1 : m.to + 1] = b[kingSide ? m.to + 1 : m.to - 2];
    b[kingSide ? m.to + 1 : m.to - 2] = '';
  }
  let castle = s.castle;
  if (upper(m.piece) === 'K') castle = castle.replace(w ? /[KQ]/g : /[kq]/g, '');
  for (const sq of [m.from, m.to]) if (CORNER_RIGHT[sq]) castle = castle.replace(CORNER_RIGHT[sq], '');
  return {
    b, turn: w ? 'b' : 'w', castle,
    ep: m.flag === 'double' ? (m.from + m.to) / 2 : -1,
    half: upper(m.piece) === 'P' || m.captured ? 0 : s.half + 1,
    full: s.full + (w ? 0 : 1),
  };
}

export function legalMoves(s) {
  return pseudoMoves(s).filter((m) => !inCheck(makeMove(s, m), s.turn));
}

// ---------------------------------------------------------------- notation
/** Standard algebraic notation: Nf3, exd5, O-O, e8=Q+, Qh5#. */
export function san(s, m, legal = legalMoves(s)) {
  let out;
  if (m.flag === 'castle') out = m.to > m.from ? 'O-O' : 'O-O-O';
  else {
    const kind = upper(m.piece), takes = m.captured ? 'x' : '';
    if (kind === 'P') out = `${takes ? FILES[m.from & 7] + 'x' : ''}${sqName(m.to)}${m.promo ? `=${upper(m.promo)}` : ''}`;
    else {
      const rivals = legal.filter((o) => o.to === m.to && o.piece === m.piece && o.from !== m.from);
      let dis = '';
      if (rivals.length) {
        if (!rivals.some((o) => (o.from & 7) === (m.from & 7))) dis = FILES[m.from & 7];
        else if (!rivals.some((o) => (o.from >> 3) === (m.from >> 3))) dis = String(8 - (m.from >> 3));
        else dis = sqName(m.from);
      }
      out = `${kind}${dis}${takes}${sqName(m.to)}`;
    }
  }
  const next = makeMove(s, m);
  if (inCheck(next)) out += legalMoves(next).length ? '+' : '#';
  return out;
}
export const uci = (m) => `${sqName(m.from)}${sqName(m.to)}${m.promo ? m.promo.toLowerCase() : ''}`;

/** A move as typed (Nf3, nf3, e2e4, e2-e4, 0-0, exd5, e8=Q, e8Q) → the legal move, or null. */
export function parseMove(s, text, legal = legalMoves(s)) {
  let t = String(text ?? '').trim().replace(/[+#!?]+$/g, '').replace(/^(?:move|play)\s+/i, '');
  if (!t) return null;
  t = t.replace(/^[0o]-[0o]-[0o]$/i, 'O-O-O').replace(/^[0o]-[0o]$/i, 'O-O');
  const sans = legal.map((m) => [m, san(s, m, legal).replace(/[+#]$/, '')]);
  const exact = sans.find(([, x]) => x === t);
  if (exact) return exact[0];
  const loose = t.replace(/=/g, '').replace(/\s+/g, '');
  const same = sans.filter(([, x]) => x.replace(/=/g, '').toLowerCase() === loose.toLowerCase());
  if (same.length === 1) return same[0][0];
  if (same.length > 1) { // "bxc3": the pawn when it's lower case, the bishop when it's a capital
    const pawn = same.find(([m]) => upper(m.piece) === 'P');
    if (pawn && /^[a-h]/.test(loose)) return pawn[0];
  }
  const u = /^([a-h][1-8])\s*[-x ]?\s*([a-h][1-8])\s*=?([qrbnQRBN])?$/.exec(loose.length === t.length ? t : loose);
  if (u) {
    const from = sqIndex(u[1]), to = sqIndex(u[2]), pr = (u[3] ?? '').toUpperCase();
    return legal.find((m) => m.from === from && m.to === to && (!m.promo || upper(m.promo) === (pr || 'Q'))) ?? null;
  }
  return null;
}

// ---------------------------------------------------------------- the end of a game
function insufficient(b) {
  const left = b.filter((p) => p !== '' && upper(p) !== 'K');
  if (!left.length) return true;
  return left.length === 1 && 'NB'.includes(upper(left[0]));
}
/** null while the game goes on; otherwise { result: '1-0' | '0-1' | '1/2-1/2', why }. */
export function gameOver(s, keys = []) {
  if (!legalMoves(s).length) {
    return inCheck(s) ? { result: s.turn === 'w' ? '0-1' : '1-0', why: `checkmate, ${side(s.turn === 'w' ? 'b' : 'w')} wins` } : { result: '1/2-1/2', why: 'stalemate, a draw' };
  }
  if (insufficient(s.b)) return { result: '1/2-1/2', why: 'not enough pieces left to mate, a draw' };
  if (s.half >= 100) return { result: '1/2-1/2', why: 'fifty moves without a capture or pawn move, a draw' };
  const k = posKey(s);
  if (keys.filter((x) => x === k).length >= 3) return { result: '1/2-1/2', why: 'the same position three times, a draw' };
  return null;
}

// ---------------------------------------------------------------- the engine
// Piece-square tables (White's view, a8 first): small nudges toward good squares.
const PST = {
  P: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  N: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  B: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  R: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  Q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  K: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
};
// The king walks to the middle once the queens are off.
const KING_END = [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50];
const MATE = 100_000;

/** The position's score in centipawns, from White's side. */
export function evaluate(s) {
  const end = !s.b.some((p) => p === 'Q' || p === 'q') || s.b.filter((p) => p !== '' && 'NBRQnbrq'.includes(p)).length <= 4;
  let score = 0;
  for (let i = 0; i < 64; i++) {
    const p = s.b[i];
    if (!p) continue;
    const kind = upper(p), w = white(p), at = w ? i : (7 - (i >> 3)) * 8 + (i & 7);
    const v = VALUE[kind] + (kind === 'K' && end ? KING_END[at] : PST[kind][at]);
    score += w ? v : -v;
  }
  return score;
}
const order = (moves) => moves.sort((a, b) => ((b.captured ? VALUE[upper(b.captured)] * 10 - VALUE[upper(b.piece)] : 0) + (b.promo ? 800 : 0))
  - ((a.captured ? VALUE[upper(a.captured)] * 10 - VALUE[upper(a.piece)] : 0) + (a.promo ? 800 : 0)));

// Only captures, until the position is quiet, so a search never stops in the middle of a trade.
function quiesce(s, alpha, beta, budget) {
  const stand = (s.turn === 'w' ? 1 : -1) * evaluate(s);
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  if (budget.nodes-- <= 0) return alpha;
  for (const m of order(pseudoMoves(s).filter((x) => x.captured || x.promo))) {
    const next = makeMove(s, m);
    if (inCheck(next, s.turn)) continue;
    const v = -quiesce(next, -beta, -alpha, budget);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}
function negamax(s, depth, alpha, beta, ply, budget) {
  // A mate is seen even at the last ply (only a position in check can be one, so it's cheap).
  if (depth <= 0) return inCheck(s) && !legalMoves(s).length ? -MATE + ply : quiesce(s, alpha, beta, budget);
  budget.nodes--;
  const moves = order(legalMoves(s));
  if (!moves.length) return inCheck(s) ? -MATE + ply : 0;
  if (s.half >= 100) return 0;
  let best = -Infinity;
  for (const m of moves) {
    const v = -negamax(makeMove(s, m), depth - 1, -beta, -alpha, ply + 1, budget);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}
/**
 * Every legal move with its score (centipawns, for the side to move; mates near ±100000), best first.
 * depth: plies before the captures-only part.
 */
export function scoreMoves(s, depth = 2, nodes = 400_000) {
  const budget = { nodes };
  const out = [];
  const legal = order(legalMoves(s));
  for (const m of legal) out.push({ move: m, score: -negamax(makeMove(s, m), depth - 1, -Infinity, Infinity, 1, budget) });
  return out.sort((a, b) => b.score - a.score);
}

export const LEVELS = { easy: { depth: 1, slack: 150 }, medium: { depth: 2, slack: 40 }, hard: { depth: 3, slack: 0 } };
/** The engine's move at a level: the best one, or one nearly as good (easy plays looser). rand: Math.random. */
export function engineMove(s, level = 'medium', rand = Math.random) {
  const l = LEVELS[level] ?? LEVELS.medium;
  const scored = scoreMoves(s, l.depth);
  if (!scored.length) return null;
  const best = scored[0].score;
  const near = best > MATE / 2 ? [scored[0]] : scored.filter((x) => x.score >= best - l.slack);
  return near[Math.floor(rand() * near.length) % near.length].move;
}

// ---------------------------------------------------------------- the coach
const pieceName = (p) => NAMES[upper(p)];
const pawns = (cp) => { const n = Math.round(Math.abs(cp) / 100); return n <= 0 ? 'a little' : n === 1 ? 'about a pawn' : n >= 9 ? 'a lot (about a queen)' : `about ${n} pawns`; };
const mateIn = (score) => Math.ceil((MATE - Math.abs(score)) / 2);
export const scoreWords = (cp, who = 'You') => (Math.abs(cp) > MATE / 2
  ? (cp > 0 ? `${who} can force mate` : `${who} can be mated`)
  : Math.abs(cp) < 40 ? 'about even' : `${cp > 0 ? `${who} ${who === 'You' ? 'are' : 'is'} ahead` : `${who} ${who === 'You' ? 'are' : 'is'} behind`} by ${pawns(cp)}`);

/** The enemy pieces a piece on square i hits: { sq, piece } each. */
function targetsOf(b, i) {
  const p = b[i], c = colorOf(p), out = [];
  for (let j = 0; j < 64; j++) if (b[j] !== '' && colorOf(b[j]) !== c && attackers(b, j, c).includes(i)) out.push({ sq: j, piece: b[j] });
  return out;
}
/** What a move does, in a few words: check, capture, castling, a fork, development, the centre. */
export function moveNotes(s, m) {
  const notes = [], next = makeMove(s, m), kind = upper(m.piece), early = s.full <= 10;
  if (m.flag === 'castle') notes.push('castles: the king is safer and the rook joins the game');
  if (m.captured) notes.push(`takes the ${pieceName(m.captured)} on ${sqName(m.flag === 'ep' ? m.to + (s.turn === 'w' ? 8 : -8) : m.to)}`);
  if (m.promo) notes.push(`promotes to a ${pieceName(m.promo)}`);
  if (inCheck(next)) notes.push(legalMoves(next).length ? 'gives check' : 'mates');
  if (kind !== 'K' && kind !== 'P') {
    const hit = targetsOf(next.b, m.to).filter((t) => upper(t.piece) === 'K' || VALUE[upper(t.piece)] > VALUE[kind] || !attacked(next.b, t.sq, next.turn));
    if (hit.length >= 2) notes.push(`forks the ${hit.map((t) => `${pieceName(t.piece)} on ${sqName(t.sq)}`).join(' and the ')}`);
  }
  if (early && (kind === 'N' || kind === 'B') && (m.from >> 3) === (s.turn === 'w' ? 7 : 0)) notes.push(`develops the ${pieceName(m.piece)}`);
  if (early && kind === 'P' && [27, 28, 35, 36].includes(m.to)) notes.push('claims the centre');
  return notes;
}
/** One of the mover's pieces that can now be taken for free or by something worth less: { sq, piece, by } or null. */
function hanging(b, c) {
  const them = c === 'w' ? 'b' : 'w';
  let worst = null;
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (p === '' || colorOf(p) !== c || upper(p) === 'K') continue;
    const att = attackers(b, i, them);
    if (!att.length) continue;
    const cheapest = att.reduce((x, y) => (VALUE[upper(b[y])] < VALUE[upper(b[x])] ? y : x));
    const free = !attacked(b, i, c), cheaper = VALUE[upper(b[cheapest])] < VALUE[upper(p)];
    if ((free || cheaper) && (!worst || VALUE[upper(p)] > VALUE[upper(worst.piece)])) worst = { sq: i, piece: p, by: b[cheapest] };
  }
  return worst;
}
/** A verdict on a move from the scores: 'best', 'good', 'inaccuracy', 'mistake' or 'blunder'. */
export function verdict(loss, bestScore = 0, playedScore = 0) {
  if (bestScore > MATE / 2 && playedScore < MATE / 2) return playedScore < -MATE / 2 ? 'blunder' : 'mistake'; // missed a mate
  if (playedScore < -MATE / 2 && bestScore > -MATE / 2) return 'blunder'; // walked into one
  return loss <= 15 ? 'best' : loss <= 60 ? 'good' : loss <= 140 ? 'inaccuracy' : loss <= 300 ? 'mistake' : 'blunder';
}
const LABEL = { best: '✅ Great move', good: '👍 Good move', inaccuracy: '🤔 Not the best', mistake: '⚠️ Mistake', blunder: '❌ Blunder' };

/** The coach's view of a move about to be played: verdict, what it does, what went wrong, what was better. */
export function reviewMove(s, m, depth = 2) {
  const legal = legalMoves(s), scored = scoreMoves(s, depth);
  const best = scored[0], played = scored.find((x) => x.move.from === m.from && x.move.to === m.to && x.move.promo === m.promo) ?? best;
  const v = played.move === best.move ? 'best' : verdict(best.score - played.score, best.score, played.score);
  const name = san(s, m, legal), next = makeMove(s, m), lines = [];
  const notes = moveNotes(s, m);
  lines.push(`${LABEL[v]}: ${name}${notes.length ? ` ${notes.join(', ')}` : ''}.`);
  if (v === 'mistake' || v === 'blunder' || v === 'inaccuracy') {
    // Why: the reply it allows, and the piece it leaves hanging.
    const replies = legalMoves(next).length ? scoreMoves(next, Math.max(1, depth - 1)) : [];
    const reply = replies[0]?.move;
    if (played.score < -MATE / 2) lines.push(`It lets ${side(next.turn)} mate in ${mateIn(played.score)}${reply ? `, starting with ${san(next, reply)}` : ''}.`);
    else {
      const hang = hanging(next.b, s.turn);
      if (hang && !m.captured) lines.push(`Your ${pieceName(hang.piece)} on ${sqName(hang.sq)} can be taken by the ${pieceName(hang.by)}${attacked(next.b, hang.sq, s.turn) ? ' (it\'s worth more than what takes it)' : ' for free'}.`);
      else if (reply?.captured) lines.push(`${side(next.turn)} answers ${san(next, reply)}, winning the ${pieceName(reply.captured)}.`);
      else if (reply) lines.push(`${side(next.turn)}'s best answer is ${san(next, reply)}.`);
    }
    if (best.score > MATE / 2) lines.push(`You had mate in ${mateIn(best.score)}: ${san(s, best.move, legal)}.`);
    else {
      const bn = moveNotes(s, best.move);
      lines.push(`Better was ${san(s, best.move, legal)}${bn.length ? ` (${bn.join(', ')})` : ''}.`);
    }
  }
  // Habits worth a word in the opening.
  const kind = upper(m.piece);
  const earlyQueen = s.full <= 6 && kind === 'Q' && !m.captured && v !== 'best';
  const kingWalk = s.full <= 15 && kind === 'K' && m.flag !== 'castle' && next.b.some((p) => upper(p) === 'Q');
  if (earlyQueen) lines.push('Tip: bringing the queen out early lets the other side chase it while developing.');
  if (kingWalk) lines.push('Tip: moving the king gives up castling; castle early instead.');
  // What went wrong, for the diagnostic games' report.
  const bad = v === 'mistake' || v === 'blunder';
  const flags = {
    hung: bad && !m.captured && played.score > -MATE / 2 && !!hanging(next.b, s.turn),
    missedMate: v !== 'best' && best.score > MATE / 2,
    missedFork: v !== 'best' && v !== 'good' && moveNotes(s, best.move).some((n) => n.startsWith('forks')),
    missedWin: bad && !!best.move.captured && best.score < MATE / 2,
    opening: earlyQueen || kingWalk,
  };
  return { verdict: v, san: name, loss: best.score - played.score, best: san(s, best.move, legal), score: played.score, lines, flags };
}

/** A hint for the side to move: the best move with why. Not played. */
export function hintFor(s, depth = 3) {
  const scored = scoreMoves(s, depth);
  if (!scored.length) return null;
  const { move, score } = scored[0], notes = moveNotes(s, move);
  const why = notes.length ? notes.join(', ') : score > MATE / 2 ? 'it leads to mate' : 'it improves your position the most';
  return { san: san(s, move), why, score };
}

// ---------------------------------------------------------------- showing the board
/** The board as text, from `view`'s side ('w' or 'b'): capitals are White, dots are empty squares. */
export function boardText(s, view = 'w', last = null) {
  const rows = [];
  const files = view === 'w' ? FILES : [...FILES].reverse().join('');
  rows.push(`  ${[...files].join(' ')}`);
  for (let k = 0; k < 8; k++) {
    const r = view === 'w' ? k : 7 - k;
    let line = `${8 - r} `;
    for (let j = 0; j < 8; j++) {
      const f = view === 'w' ? j : 7 - j, i = r * 8 + f;
      line += (s.b[i] || ((r + f) % 2 ? ':' : '.')) + ' ';
    }
    rows.push(`${line}${8 - r}`);
  }
  rows.push(`  ${[...files].join(' ')}`);
  return rows.join('\n') + (last ? `\nLast move: ${last}` : '');
}
/** The board in colour for a terminal (ANSI): pieces as letters on light and dark squares. */
export function boardAnsi(s, view = 'w', lastMove = null) {
  const out = [], files = view === 'w' ? FILES : [...FILES].reverse().join('');
  const lit = new Set(lastMove ? [lastMove.from, lastMove.to] : []);
  out.push(`   ${[...files].map((f) => ` ${f} `).join('')}`);
  for (let k = 0; k < 8; k++) {
    const r = view === 'w' ? k : 7 - k;
    let line = ` ${8 - r} `;
    for (let j = 0; j < 8; j++) {
      const f = view === 'w' ? j : 7 - j, i = r * 8 + f, p = s.b[i];
      const bg = lit.has(i) ? '\x1b[48;5;179m' : (r + f) % 2 ? '\x1b[48;5;94m' : '\x1b[48;5;180m';
      const fg = p && white(p) ? '\x1b[1;97m' : '\x1b[1;30m';
      line += `${bg}${fg} ${p ? upper(p) : ' '} \x1b[0m`;
    }
    out.push(`${line} ${8 - r}`);
  }
  out.push(`   ${[...files].map((f) => ` ${f} `).join('')}`);
  return out.join('\n');
}

// ---------------------------------------------------------------- lessons
// Each ends with a one-move puzzle: `accept` lists the right answers, or `mate` takes any mate in one. A
// `principle` puzzle is about an idea (develop and attack), not the engine's single best move.
export const LESSONS = [
  {
    title: 'What the pieces are worth',
    text: 'Pawn 1, knight 3, bishop 3, rook 5, queen 9. The king is priceless: lose it and the game is over. Before every move, ask: is anything of mine attacked, and can I take something for free?',
    puzzle: { fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', goal: 'White to move: win the free piece.', accept: ['Rxd5'] },
  },
  {
    title: 'The opening: centre, develop, castle',
    text: 'Put a pawn in the centre (e4, d4), bring out knights and bishops before the queen, and castle early. Each move should do something: a move that develops and attacks is twice as good.',
    puzzle: { fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', goal: 'White to move: develop a piece and attack Black\'s e5 pawn at the same time.', accept: ['Nf3'], principle: true },
  },
  {
    title: 'The back-rank mate',
    text: 'A castled king behind three pawns has no way out sideways. A rook or queen landing on the back rank is mate. Give your king a little room (like h3) when the rooks come out.',
    puzzle: { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', goal: 'White to move: mate in one.', mate: true },
  },
  {
    title: 'The fork',
    text: 'A fork is one piece attacking two at once. The opponent can only save one. Knights are the best forkers because they jump and nothing blocks them. Check plus an attack on another piece is the deadliest fork.',
    puzzle: { fen: 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', goal: 'White to move: fork the king and the rook.', accept: ['Nc7+'] },
  },
  {
    title: 'The pin',
    text: 'A pinned piece can\'t move without exposing something bigger behind it, often the king. Once a piece is pinned, attack it again, with a pawn if you can.',
    puzzle: { fen: '4k3/8/5p2/4n3/8/3P4/8/4R1K1 w - - 0 1', goal: 'White to move: the knight on e5 is pinned to the king. Win it.', accept: ['d4'] },
  },
  {
    title: 'The skewer',
    text: 'A skewer is a pin turned around: attack a big piece (often the king) that has to move, and take what was behind it.',
    puzzle: { fen: '8/8/8/8/3k3q/8/8/R5K1 w - - 0 1', goal: 'White to move: check the king and win the queen behind it.', accept: ['Ra4+'] },
  },
  {
    title: 'Mate with queen and king',
    text: 'The queen alone can\'t mate: she needs the king\'s help. Push the enemy king to the edge, bring your king close, then put the queen right in front of the enemy king, guarded by yours.',
    puzzle: { fen: '7k/8/6K1/8/8/8/1Q6/8 w - - 0 1', goal: 'White to move: mate in one.', mate: true },
  },
  {
    title: 'Pawns become queens',
    text: 'In the endgame every pawn is a possible queen. Push a passed pawn (no enemy pawns in its way) and count: can the enemy king reach it in time?',
    puzzle: { fen: '8/4P1k1/8/8/8/8/8/4K3 w - - 0 1', goal: 'White to move: make a queen.', accept: ['e8=Q'] },
  },
];

/** Whether a move answers a lesson's puzzle. */
export function solves(puzzle, s, m) {
  const name = san(s, m);
  if (puzzle.mate) return name.endsWith('#');
  return puzzle.accept.some((a) => a.replace(/[+#]$/, '') === name.replace(/[+#]$/, ''));
}

// ---------------------------------------------------------------- one game, with commands
// The saved game: { mode: 'game' | 'puzzle' | null, start, moves (SAN), you ('w'|'b'), level, lesson, over }, and
// the diagnostic: diag (the finished diagnostic games' stats), diagOn (this game is one), cur (its stats so far),
// plan (lesson numbers in the order the diagnostic chose) and planAt (where they are in it).
export const empty = () => ({ mode: null, start: START_FEN, moves: [], you: 'w', level: 'medium', lesson: 0, over: null, diag: [], diagOn: false, cur: null, plan: null, planAt: 0 });
// What carries over from one game or lesson to the next.
const keep = (g) => ({ level: g.level, lesson: g.lesson, diag: g.diag ?? [], plan: g.plan ?? null, planAt: g.planAt ?? 0 });

// ---------------------------------------------------------------- the diagnostic: three games before any lesson
// No coaching, hints or take-backs during them; every move is still reviewed, and the report picks a level and the
// order of the lessons. A game stops after DIAG_MOVES of their moves and is judged from the position.
export const DIAG_GAMES = 3;
export const DIAG_MOVES = 30;
const DIAG_SIDES = ['w', 'b', 'w'];
/** The level of diagnostic game n (0-based), from how the earlier ones went: easy, medium, then by the results. */
export function diagLevel(games) {
  const n = games.length;
  if (n === 0) return 'easy';
  if (n === 1) return 'medium';
  return games[1].result !== 'loss' ? 'hard' : games[0].result !== 'loss' ? 'medium' : 'easy';
}
const newStats = () => ({ moves: 0, loss: 0, best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, hung: 0, missedMate: 0, missedFork: 0, missedWin: 0, opening: 0, mated: 0 });
const STAT_KEYS = Object.keys(newStats());
const times = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The report after the diagnostic games: { text, plan (lesson indexes), level }. */
export function diagReport(games) {
  const t = newStats();
  for (const g of games) for (const k of STAT_KEYS) t[k] += g[k] ?? 0;
  const won = games.filter((g) => g.result === 'win').length, drawn = games.filter((g) => g.result === 'draw').length;
  const avg = t.moves ? Math.round(t.loss / t.moves) : 0, perGame = t.blunder / Math.max(1, games.length);
  let level = !t.moves || avg > 200 || perGame >= 3 ? 'easy' : avg > 90 || perGame >= 1.5 ? 'medium' : 'hard';
  // The results count too: a loss to the easy level, no wins at all, or too few moves to judge.
  const thin = t.moves < 10, lostEasy = games.some((g) => g.level === 'easy' && g.result === 'loss');
  if (thin || (lostEasy && won < 2)) level = 'easy';
  else if (won === 0 && level === 'hard') level = 'medium';
  if (level === 'easy' && won >= 2) level = 'medium';
  const who = { easy: 'beginner', medium: 'improving player', hard: 'strong player' }[level];
  // Each lesson's weight from what went wrong; ties keep the usual order.
  const weight = [t.hung * 3 + t.missedWin * 2, t.opening * 3, t.missedMate * 3 + t.mated * 3, t.missedFork * 4, t.missedWin, t.missedWin, t.missedMate * 2 + t.mated, 0];
  const plan = LESSONS.map((_, i) => i).sort((a, b) => weight[b] - weight[a] || a - b);
  const saw = [
    t.hung && `you left a piece where it could be taken ${times(t.hung, 'time')}`,
    t.missedWin && `you missed winning material ${times(t.missedWin, 'time')}`,
    t.missedFork && `you missed ${times(t.missedFork, 'fork')}`,
    t.missedMate && `you missed a mate ${times(t.missedMate, 'time')}`,
    t.mated && `you were checkmated in ${times(t.mated, 'game')}`,
    t.opening && `${times(t.opening, 'early queen or king move')} in the opening`,
  ].filter(Boolean);
  const text = [
    `📋 Diagnostic done: ${times(won, 'win')}, ${times(drawn, 'draw')}, ${times(games.length - won - drawn, 'loss', 'losses')}.`,
    t.moves ? `Over ${times(t.moves, 'move')}: ${t.best + t.good} great or good, ${times(t.inaccuracy, 'inaccuracy', 'inaccuracies')}, ${times(t.mistake, 'mistake')}, ${times(t.blunder, 'blunder')} (you lost ${avg} centipawns a move on average; under 50 is strong).` : 'You resigned before playing, so I\'m starting from the basics.',
    thin && t.moves ? 'That\'s not many moves to go on, so I\'m starting from the basics.' : '',
    saw.length ? `What I saw: ${saw.join('; ')}.` : t.moves ? 'What I saw: no big holes. Nice.' : '',
    `Your level: ${who}, so I'll play ${level} from now on (level easy, medium or hard to change it).`,
    `Your lesson plan, weakest first:\n${plan.map((i, k) => `${k + 1}. ${LESSONS[i].title}`).join('\n')}`,
    'Send chess lesson to start.',
  ].filter(Boolean).join('\n');
  return { text, plan, level };
}
/** Replays the saved moves: { s, keys, lastMove }. */
export function replay(g) {
  let s = parseFen(g.start);
  const keys = [posKey(s)];
  let lastMove = null;
  for (const name of g.moves) {
    const m = parseMove(s, name);
    if (!m) break;
    s = makeMove(s, m);
    keys.push(posKey(s));
    lastMove = m;
  }
  return { s, keys, lastMove };
}

export const HELP = 'Chess with Alfred:\n'
  + 'chess new: a game as White (chess new black hard, chess new random easy)\n'
  + 'e4, Nf3, O-O, exd5, e7e8q: make a move · hint: the best move and why · undo: take back your last move\n'
  + 'board · moves: your legal moves · level easy|medium|hard · resign\n'
  + 'chess lessons: first 3 diagnostic games (next game for the next one), then your lesson plan · chess lesson · next lesson · solution\n'
  + 'chess diagnostic: play the 3 diagnostic games again\n'
  + 'Ask Alfred "why?" any time for the reasoning.';

const COMMAND = /^(?:\/?chess\b|play chess\b|let'?s play chess\b|new game\b|next game\b|teach me chess\b)/i;
const IN_GAME = /^(?:hint|board|show board|moves|legal moves|(?:stop|quit|end|exit) (?:chess|(?:the )?game)|end|quit|exit)$/i;
// Shaped like a move (Qa1, exd5, e2e4, O-O): during a game it is one, legal or not, so a wrong one is answered here.
const MOVE_SHAPE = /^(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?[+#!?]*|[a-h][1-8][-\s]?[a-h][1-8][QRBN]?|[O0]-[O0](?:-[O0])?)$/i;
const GAME_ONLY = /^(?:undo|take ?back|resign|i resign|give up|level\s+(?:easy|medium|hard))$/i;
const PUZZLE_ONLY = /^(?:next|next lesson|solution|answer)$/i;

/** Whether a message is for chess: a chess command, or (during a game or puzzle) a move or a game word. */
export function isChess(g, text) {
  const t = String(text ?? '').trim();
  if (COMMAND.test(t)) return true;
  if (!g?.mode) return false;
  if (IN_GAME.test(t) || (g.mode === 'game' ? GAME_ONLY : PUZZLE_ONLY).test(t)) return true;
  if (g.mode === 'game' && g.over) return false;
  const { s } = replay(g);
  return t.length <= 12 && (MOVE_SHAPE.test(t) || !!parseMove(s, t));
}

/**
 * Runs one chess command against the saved game. Returns { text, game }: the reply (board included) and the game
 * to save. opts.rand: Math.random, or a fixed one for tests.
 */
export function chessCommand(game, input, { rand = Math.random } = {}) {
  let g = { ...empty(), ...(game ?? {}) };
  const raw = String(input ?? '').trim();
  const words = raw.replace(/^\/?chess\b\s*/i, '').trim();
  const lower = words.toLowerCase();
  const show = (st, last) => '```\n' + boardText(st, g.you, last) + '\n```';
  const status = () => {
    const { s, keys, lastMove } = replay(g);
    const last = lastMove ? g.moves[g.moves.length - 1] : null;
    if (g.mode === 'puzzle') { const L = LESSONS[g.lesson]; return `${show(s)}\n${L.puzzle.goal}`; }
    const over = gameOver(s, keys);
    return `${show(s, last)}\n${over ? `Game over: ${over.why}.` : s.turn === g.you ? `Your move (${side(g.you)}).` : `${side(s.turn)} to move.`}`;
  };
  const out = (text) => ({ text, game: g });
  const diagDone = () => g.diag.length >= DIAG_GAMES;
  const diagGoing = () => g.diagOn && g.mode === 'game' && !g.over;
  // A new game: White, Black or random, at a level; the engine opens when they're Black.
  const begin = (you, level, extra = {}) => {
    g = { ...empty(), ...keep(g), mode: 'game', you, level, ...extra };
    if (you === 'b') {
      const s = parseFen(g.start), m = engineMove(s, level, rand);
      g.moves = [san(s, m)];
      return `I play ${g.moves[0]}.\n`;
    }
    return '';
  };
  // The next diagnostic game, or the one under way.
  const diagnostic = () => {
    if (diagGoing()) return out(`Let's finish diagnostic game ${g.diag.length + 1} of ${DIAG_GAMES} first (resign ends it).\n${status()}`);
    const n = g.diag.length, level = diagLevel(g.diag), you = DIAG_SIDES[n];
    const intro = n === 0
      ? `Before the lessons, let's play ${DIAG_GAMES} diagnostic games so I can see how you play. No coaching, hints or take-backs during them: just play your best. Each one stops after ${DIAG_MOVES} of your moves and I judge the position.\n\n`
      : '';
    const note = begin(you, level, { diagOn: true, cur: newStats() });
    return out(`${intro}Diagnostic game ${n + 1} of ${DIAG_GAMES}: you're ${side(you)}, I'm playing ${level}.\n${note}${status()}`);
  };
  // Where a lesson sits in their plan, and the one after it.
  const planPos = (n) => (g.plan ? g.plan.indexOf(n) : -1);
  const after = (n) => (g.plan ? g.plan[planPos(n) + 1] : n + 1);
  const nextLine = (n) => { const k = after(n); return k != null && k < LESSONS.length ? `Send next lesson for lesson ${k + 1}: ${LESSONS[k].title}.` : 'That was the last lesson. Try a coached game: chess new.'; };

  // Starting things.
  if (/^(?:play chess|let'?s play chess|new game)\b/i.test(raw) || /^(?:new|start|play)\b/.test(lower)) {
    const l = raw.toLowerCase();
    const you = /\bblack\b/.test(l) ? 'b' : /\brandom\b/.test(l) ? (rand() < 0.5 ? 'w' : 'b') : 'w';
    const level = (/\b(easy|medium|hard)\b/i.exec(raw)?.[1] ?? g.level ?? 'medium').toLowerCase();
    const note = begin(you, level);
    return out(`New game: you're ${side(you)}, I'm playing ${level}.\n${note}${status()}\nType a move like e4 or Nf3, or hint.`);
  }
  if (/^(?:diagnostic|diagnostics|test me|assess me)$/.test(lower)) {
    g = { ...g, diag: [], plan: null, planAt: 0, diagOn: false, mode: null };
    return diagnostic();
  }
  if (/^next game$/i.test(raw) || lower === 'next game') {
    if (!diagDone()) return diagnostic();
    const note = begin(g.you === 'w' ? 'b' : 'w', g.level);
    return out(`New game: you're ${side(g.you)}, I'm playing ${g.level}.\n${note}${status()}`);
  }
  // Lessons: the diagnostic games come first.
  const ln = /^lesson\s*(\d+)?$/.exec(lower);
  const wantsLessons = /^teach me chess\b/i.test(raw) || /^lessons?$/.test(lower) || lower === 'learn' || !!ln || (/^next(?: lesson)?$/.test(lower) && g.mode === 'puzzle');
  if (wantsLessons && !diagDone()) return diagnostic();
  if (/^teach me chess\b/i.test(raw) || /^lessons$/.test(lower) || lower === 'learn') {
    const order = g.plan ?? LESSONS.map((_, i) => i);
    return out(`Your lesson plan (send chess lesson to ${g.planAt ? 'carry on' : 'start'}, or chess lesson 3 for one):\n${order.map((i, k) => `${k + 1}. ${LESSONS[i].title}${k === g.planAt ? '  ← next' : ''}`).join('\n')}\nOr play a game with coaching: chess new.`);
  }
  if (ln || /^next(?: lesson)?$/.test(lower)) {
    const n = ln?.[1] ? Number(ln[1]) - 1
      : ln ? (g.plan ? g.plan[g.planAt] ?? g.plan[0] : g.lesson)
        : g.mode === 'puzzle' ? after(g.lesson) : g.lesson;
    if (n == null || n < 0 || n >= LESSONS.length) return out(ln?.[1] ? `Lessons go from 1 to ${LESSONS.length}.` : 'That was the last lesson. Try a game with coaching: chess new.');
    const L = LESSONS[n], at = planPos(n);
    g = { ...empty(), ...keep(g), mode: 'puzzle', start: L.puzzle.fen, you: parseFen(L.puzzle.fen).turn, lesson: n, planAt: at >= 0 ? at : g.planAt };
    return out(`Lesson ${n + 1} of ${LESSONS.length}${at >= 0 ? ` (step ${at + 1} of your plan)` : ''}: ${L.title}\n${L.text}\n\nPuzzle:\n${status()}\nSend your move (solution if you're stuck).`);
  }
  if (!words || /^help$/.test(lower)) return out(g.mode ? `${status()}\n\n${HELP}` : HELP);
  if (/^(?:stop|quit|end|exit) (?:chess|(?:the )?game)$/i.test(raw) || /^(?:stop|quit|end|exit)$/.test(lower)) { g = { ...empty(), ...keep(g) }; return out('OK, chess put away. Send chess new when you want another game.'); }
  const lv = /^level\s+(\w+)$/.exec(lower);
  if (lv) {
    if (!LEVELS[lv[1]]) return out('Levels: easy, medium or hard.');
    if (diagGoing()) return out('The level stays put during a diagnostic game.');
    g = { ...g, level: lv[1] };
    return out(`I'll play ${lv[1]} from now on.`);
  }
  if (!g.mode) return out(`There's no game going. ${HELP}`);
  if (/^(?:show )?board$/.test(lower)) return out(status());

  const { s, keys } = replay(g);
  const legal = legalMoves(s);
  if (/^(?:legal )?moves$/.test(lower)) return out(legal.length ? `Your moves (${legal.length}): ${legal.map((m) => san(s, m, legal)).join(' ')}` : 'There are no legal moves.');

  // Puzzles.
  if (g.mode === 'puzzle') {
    const L = LESSONS[g.lesson];
    if (/^(?:solution|answer)$/.test(lower)) {
      const sol = L.puzzle.accept?.[0] ?? san(s, legal.find((m) => solves(L.puzzle, s, m)));
      return out(`The answer: ${sol}. ${hintFor(s)?.why ?? ''}\n${nextLine(g.lesson)}`);
    }
    if (/^hint$/.test(lower)) {
      const sol = L.puzzle.accept?.[0] ?? san(s, legal.find((m) => solves(L.puzzle, s, m)));
      const piece = parseMove(s, sol);
      return out(`Hint: look at your ${pieceName(piece.piece)} on ${sqName(piece.from)}.`);
    }
    const m = parseMove(s, words, legal);
    if (!m) return out(`"${words}" isn't a legal move here. ${L.puzzle.goal}`);
    if (solves(L.puzzle, s, m)) {
      const notes = moveNotes(s, m);
      return out(`✅ ${san(s, m, legal)}: correct${notes.length ? `, it ${notes.join(', ')}` : ''}.\n${nextLine(g.lesson)}`);
    }
    return out(`Not quite: ${san(s, m, legal)} ${moveNotes(s, m).join(', ') || "doesn't do it"}. Try again (or hint, or solution).`);
  }

  // A game. A diagnostic one ends with its stats kept, and after the last, the report.
  const resultFor = (end) => (end.result === '1/2-1/2' ? 'draw' : end.result === (g.you === 'w' ? '1-0' : '0-1') ? 'win' : 'loss');
  const finishDiag = (end) => {
    const result = resultFor(end);
    const stats = { ...(g.cur ?? newStats()), result, level: g.level, mated: result === 'loss' && /checkmate/.test(end.why) ? 1 : 0 };
    g = { ...g, over: end, diagOn: false, cur: null, diag: [...g.diag, stats] };
    const head = `Diagnostic game ${g.diag.length} of ${DIAG_GAMES} done: ${end.why}.${result === 'win' ? ' You won! 🎉' : ''}`;
    if (!diagDone()) return `${head}\nSend next game for game ${g.diag.length + 1} of ${DIAG_GAMES}.`;
    const r = diagReport(g.diag);
    g = { ...g, plan: r.plan, planAt: 0, level: r.level };
    return `${head}\n\n${r.text}`;
  };
  const over = gameOver(s, keys);
  if (/^(?:resign|i resign|give up)$/.test(lower)) {
    if (over || g.over) return out('The game is already over. chess new for another.');
    const end = { result: g.you === 'w' ? '0-1' : '1-0', why: 'you resigned' };
    if (g.diagOn) return out(finishDiag(end));
    g = { ...g, over: end };
    return out(`You resigned. Good game! Moves: ${pgnMoves(g)}\nchess new for another.`);
  }
  if (g.diagOn && /^(?:undo|take ?back|hint)$/.test(lower)) return out('No hints or take-backs in a diagnostic game: it\'s how I see your real level. Play your best guess (or resign).');
  if (/^(?:undo|take ?back)$/.test(lower)) {
    if (!g.moves.length) return out('There\'s nothing to take back.');
    // Back to the last position where it was your move.
    const moves = g.moves.slice();
    moves.pop();
    if (moves.length && replay({ ...g, moves }).s.turn !== g.you) moves.pop();
    g = { ...g, moves, over: null };
    return out(`Taken back.\n${status()}`);
  }
  if (over || g.over) return out(`The game is over: ${(g.over ?? over).why}. Send ${g.diag.length && !diagDone() ? 'next game for the next diagnostic game' : 'chess new for another'}.`);
  if (s.turn !== g.you) return out(`It's my move: send board to see it, or chess new.`);
  if (/^hint$/.test(lower)) {
    const h = hintFor(s, 3);
    return out(`Hint: ${h.san}, because it ${h.why}. ${scoreWords(h.score).replace(/^a/, 'A')} after it.`);
  }

  const m = parseMove(s, words, legal);
  if (!m) return out(`"${words}" isn't a legal move here. Send moves for the list${g.diagOn ? '' : ', or hint'}.`);
  const review = reviewMove(s, m, 2);
  let next = makeMove(s, m);
  g = { ...g, moves: [...g.moves, review.san] };
  // In a diagnostic game the review is kept, not shown.
  if (g.diagOn) {
    const c = { ...(g.cur ?? newStats()) };
    c.moves++;
    c.loss += Math.min(Math.max(review.loss, 0), 1000);
    c[review.verdict]++;
    for (const [k, v] of Object.entries(review.flags)) if (v) c[k]++;
    g.cur = c;
  }
  const lines = g.diagOn ? [`You play ${review.san}.`] : [...review.lines];
  let end = gameOver(next, [...keys, posKey(next)]);
  if (!end) {
    const reply = engineMove(next, g.level, rand);
    const name = san(next, reply), notes = moveNotes(next, reply);
    g.moves.push(name);
    next = makeMove(next, reply);
    lines.push(`I play ${name}${notes.length && !g.diagOn ? `: it ${notes.join(', ')}` : ''}.`);
    end = gameOver(next, replay(g).keys);
    if (!end && g.diagOn && g.cur.moves >= DIAG_MOVES) {
      // Long enough to see: judged from the position, as they stand.
      const score = scoreMoves(next, 1)[0]?.score ?? 0;
      end = score >= 200 ? { result: g.you === 'w' ? '1-0' : '0-1', why: `after ${DIAG_MOVES} moves you're ahead, so it counts as your win` }
        : score <= -200 ? { result: g.you === 'w' ? '0-1' : '1-0', why: `after ${DIAG_MOVES} moves you're behind, so it counts as a loss` }
          : { result: '1/2-1/2', why: `after ${DIAG_MOVES} moves it's about even, so it counts as a draw` };
    }
    if (!end && !g.diagOn) {
      // What to watch: a piece of yours under attack.
      const hang = hanging(next.b, g.you);
      if (hang) lines.push(`Watch out: your ${pieceName(hang.piece)} on ${sqName(hang.sq)} is under attack.`);
      else if (inCheck(next)) lines.push('You\'re in check.');
    } else if (!end && inCheck(next)) lines.push('You\'re in check.');
  }
  if (end) {
    if (g.diagOn) return out(`${lines.join('\n')}\n${show(next, g.moves[g.moves.length - 1])}\n${finishDiag(end)}`);
    g = { ...g, over: end };
    lines.push(`Game over: ${end.why}. ${end.result === (g.you === 'w' ? '1-0' : '0-1') ? 'You won! 🎉' : end.result === '1/2-1/2' ? '' : 'Good game!'}`.trim());
    lines.push(`Moves: ${pgnMoves(g)}`);
  }
  return out(`${lines.join('\n')}\n${show(next, g.moves[g.moves.length - 1])}`);
}
/** "1. e4 e5 2. Nf3": the moves with numbers. */
export function pgnMoves(g) {
  const s0 = parseFen(g.start);
  let n = s0.full, out = '', w = s0.turn === 'w';
  g.moves.forEach((m, i) => {
    if (w) out += `${n}. ${m} `;
    else { if (i === 0) out += `${n}... `; out += `${m} `; n++; }
    w = !w;
  });
  return out.trim();
}

/**
 * The board for the panel's clickable one: { board (64 squares, a8 first), you, turn, mode, over, legal (their moves
 * as [from, to, promotes] square names, only when it's their move), last ([from, to]), check (the king's square),
 * status (one line), diag (the diagnostic game's number, or 0), level, moves (numbered), lesson (its title) }.
 */
export function chessView(g0) {
  const g = { ...empty(), ...(g0 ?? {}) };
  const { s, keys, lastMove } = replay(g);
  const end = g.mode === 'game' ? g.over ?? gameOver(s, keys) : null;
  const theirs = !!g.mode && !end && s.turn === g.you;
  const seen = new Set(), legal = [];
  if (theirs) for (const m of legalMoves(s)) { const k = `${m.from}-${m.to}`; if (!seen.has(k)) { seen.add(k); legal.push([sqName(m.from), sqName(m.to), !!m.promo]); } }
  const status = !g.mode ? 'No game yet: start one below, or a lesson.'
    : g.mode === 'puzzle' ? LESSONS[g.lesson].puzzle.goal
      : end ? `Game over: ${end.why}.`
        : `${g.diagOn ? `Diagnostic game ${g.diag.length + 1} of ${DIAG_GAMES}. ` : ''}${s.turn === g.you ? `Your move (${side(g.you)}).` : `${side(s.turn)} to move.`}`;
  return {
    board: s.b.slice(), you: g.you, turn: s.turn, mode: g.mode, over: !!end, legal,
    last: lastMove && g.mode === 'game' ? [sqName(lastMove.from), sqName(lastMove.to)] : null,
    check: inCheck(s) ? sqName(kingSq(s.b, s.turn)) : null,
    status, diag: g.diagOn ? g.diag.length + 1 : 0, diagLeft: Math.max(0, DIAG_GAMES - g.diag.length), level: g.level,
    moves: g.mode === 'game' ? pgnMoves(g) : '', lesson: g.mode === 'puzzle' ? `Lesson ${g.lesson + 1}: ${LESSONS[g.lesson].title}` : '',
  };
}
/** A reply without its text board, for where the real board shows. */
export const withoutBoard = (text) => String(text ?? '').replace(/\n?```\n[\s\S]*?\n```\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// ---------------------------------------------------------------- saving
export const chessFile = (dir) => path.join(dir, 'chess.json');
export function loadGame(file) {
  try { const g = JSON.parse(fs.readFileSync(file, 'utf8')); return g && typeof g === 'object' ? { ...empty(), ...g } : empty(); } catch { return empty(); }
}
export function saveGame(file, g) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(g));
  fs.renameSync(tmp, file);
}
/** Loads, runs one command and saves: the whole round trip every caller does. */
export function playChess(file, input, opts) {
  const r = chessCommand(loadGame(file), input, opts);
  saveGame(file, r.game);
  return r;
}
