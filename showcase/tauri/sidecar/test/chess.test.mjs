// Chess with a coach (chess.mjs): the rules (perft counts against the published ones), notation both ways, the end
// of a game, the engine, the coach's verdicts, the lessons' puzzles, the commands the chat, the phone and the
// terminal share, and the phone answering chess at once. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DIAG_MOVES, LESSONS, START_FEN, boardText, chessCommand, chessView, diagLevel, diagReport, withoutBoard, chessFile, empty, engineMove, gameOver, hintFor, isChess, legalMoves, loadGame, makeMove,
  parseFen, parseMove, pgnMoves, playChess, replay, reviewMove, san, saveGame, solves, toFen,
} from '../chess.mjs';
import { CAPTION_MAX, createPhone } from '../phone.mjs';
import { BOARD_PX, boardPng } from '../chessimage.mjs';
import zlib from 'node:zlib';
import { TYPE_TOOLS } from '../agents.mjs';
import { describe as activityOf } from '../activity.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const fixed = () => 0; // the engine's pick among equal moves, made the same every run
// Finished diagnostic games' stats; three with nothing wrong open the lessons in their usual order.
const clean = (o = {}) => ({ moves: 30, loss: 900, best: 20, good: 10, inaccuracy: 0, mistake: 0, blunder: 0, hung: 0, missedMate: 0, missedFork: 0, missedWin: 0, opening: 0, mated: 0, result: 'win', level: 'medium', ...o });
const DONE = [clean(), clean(), clean()];

// ---------------------------------------------------------------- the rules: perft, the standard move-generator check
{
  const perft = (s, d) => (d === 0 ? 1 : legalMoves(s).reduce((n, m) => n + perft(makeMove(s, m), d - 1), 0));
  assert.equal(perft(parseFen(START_FEN), 3), 8902, 'the start, 3 plies');
  const kiwi = parseFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
  assert.equal(perft(kiwi, 2), 2039, 'castling, en passant, promotions and pins ("Kiwipete")');
  assert.equal(perft(parseFen('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), 4), 43238, 'en passant and discovered checks');
  assert.equal(perft(parseFen('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1'), 3), 9467, 'promotions and checks');
  assert.equal(toFen(parseFen(START_FEN)), START_FEN, 'a FEN reads and writes back the same');
  assert.throws(() => parseFen('8/8/8 w - - 0 1'), /8 rows/);
}

// ---------------------------------------------------------------- notation
{
  const s = parseFen(START_FEN);
  for (const typed of ['e4', 'e2e4', 'e2-e4', 'E4']) assert.equal(san(s, parseMove(s, typed)), 'e4', `${typed} is e4`);
  assert.equal(san(s, parseMove(s, 'nf3')), 'Nf3', 'a lower-case piece letter');
  assert.equal(parseMove(s, 'e5'), null, 'not a legal move');
  assert.equal(parseMove(s, 'hello'), null);
  // Two knights can reach d2: the file tells them apart.
  const two = parseFen('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1');
  assert.deepEqual(legalMoves(two).filter((m) => m.to === 51 && m.piece === 'N').map((m) => san(two, m)).sort(), ['Nbd2', 'Nfd2']);
  // Castling, written either way.
  const castle = parseFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(san(castle, parseMove(castle, '0-0')), 'O-O');
  assert.equal(san(castle, parseMove(castle, 'o-o-o')), 'O-O-O');
  assert.equal(toFen(makeMove(castle, parseMove(castle, 'O-O'))).split(' ')[0], 'r3k2r/8/8/8/8/8/8/R4RK1', 'the rook comes across');
  // Promotion: e8=Q, e8q and e7e8q; the knight when asked.
  const promo = parseFen('8/4P1k1/8/8/8/8/8/4K3 w - - 0 1');
  for (const typed of ['e8=Q', 'e8q', 'e7e8q', 'e8Q']) assert.equal(san(promo, parseMove(promo, typed)), 'e8=Q', typed);
  assert.equal(san(promo, parseMove(promo, 'e7e8n')), 'e8=N+', 'a knight on e8 checks the king on g7');
  // En passant.
  const ep = parseFen('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2');
  const exd6 = parseMove(ep, 'exd6');
  assert.equal(exd6.flag, 'ep');
  assert.equal(makeMove(ep, exd6).b[27], '', 'the passed pawn is gone');
  // Check and mate marks.
  const mate = parseFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
  assert.equal(san(mate, parseMove(mate, 'Rd8')), 'Rd8#');
}

// ---------------------------------------------------------------- the end of a game
{
  let s = parseFen(START_FEN);
  for (const m of ['f3', 'e5', 'g4', 'Qh4']) s = makeMove(s, parseMove(s, m));
  assert.deepEqual(gameOver(s), { result: '0-1', why: 'checkmate, Black wins' }, "the fool's mate");
  assert.match(gameOver(parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).why, /stalemate/);
  assert.match(gameOver(parseFen('8/8/4k3/8/8/2N5/4K3/8 w - - 0 1')).why, /not enough pieces/);
  assert.equal(gameOver(parseFen(START_FEN)), null);
  // Knights out and back twice: the start three times.
  const g = { ...empty(), mode: 'game', moves: ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'] };
  const { s: again, keys } = replay(g);
  assert.match(gameOver(again, keys).why, /three times/);
}

// ---------------------------------------------------------------- the engine and the coach
{
  const mate = parseFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
  for (const level of ['easy', 'medium', 'hard']) assert.equal(san(mate, engineMove(mate, level, fixed)), 'Rd8#', `${level} never misses a mate in one`);
  // A free queen is taken.
  const free = parseFen('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1');
  assert.equal(san(free, engineMove(free, 'medium', fixed)), 'Rxd5');
  // The coach: taking a defended knight with the queen is a blunder, and says what answers it and what was better.
  const kiwi = parseFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
  const r = reviewMove(kiwi, parseMove(kiwi, 'Qxf6'));
  assert.equal(r.verdict, 'blunder');
  assert.match(r.lines.join('\n'), /Bxf6, winning the queen/);
  assert.match(r.lines.join('\n'), /Better was/);
  // The best move is praised.
  const good = reviewMove(mate, parseMove(mate, 'Rd8'));
  assert.equal(good.verdict, 'best');
  assert.match(good.lines[0], /Rd8# mates/);
  // Missing a mate in one is called out, with the mate.
  const missed = reviewMove(mate, parseMove(mate, 'Rd2'));
  assert.ok(['mistake', 'blunder'].includes(missed.verdict));
  assert.match(missed.lines.join('\n'), /You had mate in 1: Rd8#/);
  // A hint names a real move and why.
  const h = hintFor(free);
  assert.equal(h.san, 'Rxd5');
  assert.match(h.why, /takes the queen/);
  // The fork is spotted.
  const fork = parseFen('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1');
  assert.match(reviewMove(fork, parseMove(fork, 'Nc7')).lines[0], /forks the rook on a8 and the king on e8/);
}

// ---------------------------------------------------------------- the lessons: every puzzle has its answer, and it's the engine's choice too
for (const [i, L] of LESSONS.entries()) {
  const s = parseFen(L.puzzle.fen), legal = legalMoves(s);
  assert.ok(legal.length, `lesson ${i + 1}'s position has moves`);
  const answers = legal.filter((m) => solves(L.puzzle, s, m));
  assert.ok(answers.length, `lesson ${i + 1} can be solved`);
  for (const a of L.puzzle.accept ?? []) assert.ok(parseMove(s, a), `lesson ${i + 1}: ${a} is legal`);
  if (!L.puzzle.principle) assert.ok(solves(L.puzzle, s, engineMove(s, 'hard', fixed)), `lesson ${i + 1}: the engine finds it too (${san(s, engineMove(s, 'hard', fixed))})`);
  assert.ok(L.text.length < 400 && L.title.length < 50, `lesson ${i + 1} is short`);
}

// ---------------------------------------------------------------- the commands
{
  let g = empty();
  const run = (text) => { const r = chessCommand(g, text, { rand: fixed }); g = r.game; return r.text; };
  assert.match(run('chess'), /chess new/, 'help when nothing is going');
  assert.match(run('chess new'), /you're White/);
  assert.match(run('chess new'), /```\n  a b c d e f g h\n8 r n b q k b n r 8/, 'the board, White at the bottom');
  const after = run('e4');
  assert.match(after, /e4 claims the centre/);
  assert.match(after, /I play /);
  assert.equal(g.moves.length, 2, 'their move and the reply');
  assert.equal(g.moves[0], 'e4');
  assert.match(run('e5'), /isn't a legal move|I play/, 'an illegal move is refused (or e5 was legal)');
  const before = g.moves.slice();
  assert.match(run('hint'), /^Hint: \S+, because it /);
  assert.deepEqual(g.moves, before, 'a hint plays nothing');
  assert.match(run('moves'), /^Your moves \(\d+\): /);
  run('undo');
  assert.equal(g.moves.length, before.length - 2, 'undo takes back their move and the reply');
  assert.equal(replay(g).s.turn, 'w', "and it's their move again");
  assert.match(run('level hard'), /hard from now on/);
  assert.match(run('resign'), /You resigned/);
  assert.match(run('e4'), /already over|is over/);
  // As Black: the engine opens, and the board is turned round.
  const black = run('chess new black easy');
  assert.match(black, /you're Black, I'm playing easy/);
  assert.equal(g.moves.length, 1);
  assert.match(black, /```\n  h g f e d c b a\n1 R/);
  assert.equal(pgnMoves({ start: START_FEN, moves: ['e4', 'e5', 'Nf3'] }), '1. e4 e5 2. Nf3');
  // Lessons, once the diagnostic games are done (here, three with nothing wrong: the usual order).
  g = { ...g, diag: DONE, plan: [0, 1, 2, 3, 4, 5, 6, 7] };
  assert.match(run('teach me chess'), /1\. What the pieces are worth/);
  assert.match(run('chess lesson 3'), /Lesson 3 of 8 \(step 3 of your plan\): The back-rank mate[\s\S]*mate in one/);
  assert.match(run('Rd7'), /Not quite/);
  assert.match(run('hint'), /your rook on d1/);
  assert.match(run('Rd8'), /✅ Rd8#: correct[\s\S]*next lesson for lesson 4/);
  assert.match(run('next lesson'), /Lesson 4 of 8 \(step 4 of your plan\): The fork/);
  assert.match(run('solution'), /The answer: Nc7\+/);
  assert.match(run('chess lesson 9'), /from 1 to 8/);
  assert.match(run('stop chess'), /put away/);
  assert.equal(g.mode, null);
}

// ---------------------------------------------------------------- the diagnostic: three games before any lesson
{
  assert.equal(diagLevel([]), 'easy');
  assert.equal(diagLevel([clean({ result: 'loss' })]), 'medium');
  assert.equal(diagLevel([clean({ result: 'loss' }), clean({ result: 'win' })]), 'hard', 'beat medium: hard');
  assert.equal(diagLevel([clean({ result: 'win' }), clean({ result: 'loss' })]), 'medium');
  assert.equal(diagLevel([clean({ result: 'loss' }), clean({ result: 'loss' })]), 'easy');
  // The report: the level, and the plan led by the weakest spot.
  const strong = diagReport(DONE);
  assert.equal(strong.level, 'hard');
  assert.match(strong.text, /3 wins, 0 draws, 0 losses[\s\S]*no big holes[\s\S]*strong player, so I'll play hard/);
  assert.deepEqual(strong.plan, [0, 1, 2, 3, 4, 5, 6, 7]);
  const forks = diagReport([clean({ missedFork: 2, result: 'loss' }), clean({ missedFork: 1, result: 'draw' }), clean()]);
  assert.equal(forks.plan[0], 3, 'missed forks: the fork lesson first');
  assert.match(forks.text, /you missed 3 forks/);
  const weak = diagReport([clean({ blunder: 5, hung: 4, loss: 9000, result: 'loss', level: 'easy' }), clean({ blunder: 4, mated: 1, result: 'loss' }), clean({ blunder: 3, result: 'loss', level: 'easy' })]);
  assert.equal(weak.level, 'easy');
  assert.match(weak.text, /beginner, so I'll play easy[\s\S]*1\. What the pieces are worth/);
  assert.match(weak.text, /you left a piece where it could be taken 4 times/);
  const quick = diagReport([clean({ moves: 2, loss: 0, result: 'loss' }), clean({ moves: 1, loss: 0, result: 'loss' }), clean({ moves: 0, loss: 0, result: 'loss' })]);
  assert.equal(quick.level, 'easy', 'three quick resignations are no sign of a strong player');
  assert.match(quick.text, /not many moves to go on/);
  // What the coach notes for the report.
  const mate = parseFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
  assert.ok(reviewMove(mate, parseMove(mate, 'Rd2')).flags.missedMate);
  const fork = parseFen('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1');
  assert.ok(reviewMove(fork, parseMove(fork, 'Ke2')).flags.missedFork);
  const hang = parseFen('4k3/8/8/3r4/8/8/8/3QK3 w - - 0 1');
  assert.ok(reviewMove(hang, parseMove(hang, 'Qd4')).flags.hung, 'the queen walks into the rook');

  // The whole run: lessons wait for three games with no coaching, then the report and the plan.
  let g = empty();
  const run = (text) => { const r = chessCommand(g, text, { rand: fixed }); g = r.game; return r.text; };
  assert.match(run('teach me chess'), /Before the lessons, let's play 3 diagnostic games[\s\S]*Diagnostic game 1 of 3: you're White, I'm playing easy/);
  assert.ok(g.diagOn);
  assert.match(run('chess lesson 2'), /finish diagnostic game 1 of 3 first/);
  assert.match(run('hint'), /No hints or take-backs/);
  assert.match(run('undo'), /No hints or take-backs/);
  assert.match(run('level hard'), /stays put/);
  const e4 = run('e4');
  assert.match(e4, /^You play e4\.\nI play [^:\n]+\.\n```/, 'just the moves, no verdict');
  assert.doesNotMatch(e4, /Great move|Watch out/);
  assert.equal(g.cur.moves, 1);
  assert.match(run('resign'), /Diagnostic game 1 of 3 done: you resigned\.\nSend next game for game 2 of 3\./);
  assert.deepEqual([g.diag.length, g.diag[0].result, g.diag[0].level], [1, 'loss', 'easy']);
  assert.ok(isChess(g, 'next game'));
  assert.match(run('next game'), /Diagnostic game 2 of 3: you're Black, I'm playing medium\.\nI play /);
  // The 30th move ends it, judged from the position.
  g = { ...g, cur: { ...g.cur, moves: DIAG_MOVES - 1 } };
  const { s } = replay(g);
  assert.match(run(san(s, legalMoves(s)[0])), new RegExp(`Diagnostic game 2 of 3 done: after ${DIAG_MOVES} moves`));
  assert.match(run('next game'), /Diagnostic game 3 of 3: you're White/);
  const report = run('resign');
  assert.match(report, /📋 Diagnostic done[\s\S]*Your lesson plan, weakest first:\n1\. [\s\S]*Send chess lesson to start\./);
  assert.equal(g.plan.length, 8);
  assert.equal(g.level, 'easy', 'lost to easy: easy from now on');
  assert.match(run('chess lesson'), new RegExp(`Lesson ${g.plan[0] + 1} of 8 \\(step 1 of your plan\\)`));
  assert.match(run('next lesson'), new RegExp(`Lesson ${g.plan[1] + 1} of 8 \\(step 2 of your plan\\)`));
  assert.match(run('chess new'), /New game/);
  assert.equal(g.plan.length, 8, 'the plan outlasts other games');
  assert.match(run('chess diagnostic'), /Diagnostic game 1 of 3/, 'and the diagnostic can be played again');
  assert.equal(g.diag.length, 0);
}

// ---------------------------------------------------------------- the panel's board
{
  const none = chessView(empty());
  assert.equal(none.mode, null);
  assert.deepEqual(none.legal, [], 'nothing to click without a game');
  assert.match(none.status, /No game yet/);
  const g = chessCommand(empty(), 'chess new', { rand: fixed }).game;
  const v = chessView(g);
  assert.equal(v.board.length, 64);
  assert.equal(v.board[60], 'K');
  assert.equal(v.legal.length, 20, 'the 20 opening moves, as from and to squares');
  assert.ok(v.legal.some(([f, t, p]) => f === 'e2' && t === 'e4' && p === false));
  assert.match(v.status, /Your move \(White\)/);
  // A promotion is one square pair, marked.
  const promo = chessView({ ...empty(), mode: 'game', start: '8/4P1k1/8/8/8/8/8/4K3 w - - 0 1' });
  assert.deepEqual(promo.legal.filter(([f]) => f === 'e7'), [['e7', 'e8', true]]);
  // After a move: the last one, check, and the reply waiting on nobody.
  const after = chessCommand(g, 'e2e4', { rand: fixed }).game;
  const va = chessView(after);
  assert.ok(va.last && va.last.length === 2);
  assert.match(va.moves, /^1\. e4 /);
  const mated = chessView({ ...empty(), mode: 'game', moves: ['f3', 'e5', 'g4', 'Qh4'] });
  assert.equal(mated.check, 'e1');
  assert.ok(mated.over);
  assert.deepEqual(mated.legal, []);
  assert.match(mated.status, /Game over: checkmate/);
  assert.equal(chessView({ ...g, diagOn: true }).diag, 1);
  assert.equal(chessView({ ...empty(), diag: DONE }).diagLeft, 0);
  // The reply without its text board, for where the real one shows.
  assert.equal(withoutBoard('✅ Great move: e4.\n```\n  a b\n8 r 8\n```\nYour move.'), '✅ Great move: e4.\nYour move.');
  // Level works before a game, too (the panel's picker).
  assert.match(chessCommand(empty(), 'chess level hard').text, /hard from now on/);
  // The wiring: the page, its tile, the sidecar's handler, and the chat bringing the board up.
  const panel = read('../../../panel/panel.js'), html = read('../../../panel/index.html'), css = read('../../../panel/panel.css'), side = read('../sidekick.mjs'), tools = read('../tools.mjs');
  assert.match(panel, /typing: typingPage, chess: chessPage \}/);
  assert.match(panel, /tile\('♟️', 'Chess'/);
  assert.match(panel, /m\.kind === 'chess'\) \{ chess\.view = m\.view;/);
  assert.match(panel, /send\(\{ type: 'chess', command \}\)/);
  assert.match(html, /id="pane-chess"/);
  assert.match(css, /\.chessboard \{ display: grid; grid-template-columns: repeat\(8, 1fr\)/);
  assert.match(side, /m\.type === 'chess' && typeof m\.command === 'string'\) chessFromPanel\(m\.command\)/);
  assert.match(side, /function chessShown\(r\) \{\n\s+openPanel\('chess'\);/);
  assert.match(side, /chessPush\(r\.text, r\.game\); \/\/ an open board follows the phone's moves/);
  assert.match(tools, /kit\.chessShown\(r\);/);
}

// ---------------------------------------------------------------- the board as a picture, for the phone
{
  // Reads a PNG back (our own: 8-bit RGB, filter 0 on every row), to check its pixels.
  const decode = (b) => {
    let o = 8, w = 0, h = 0; const idat = [];
    while (o < b.length) { const n = b.readUInt32BE(o), t = b.toString('ascii', o + 4, o + 8); if (t === 'IHDR') { w = b.readUInt32BE(o + 8); h = b.readUInt32BE(o + 12); } if (t === 'IDAT') idat.push(b.subarray(o + 8, o + 8 + n)); o += 12 + n; }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    return { w, h, at: (x, y) => { const i = y * (w * 3 + 1) + 1 + x * 3; return [raw[i], raw[i + 1], raw[i + 2]]; } };
  };
  const g = { ...empty(), mode: 'game', moves: ['f3', 'e5', 'g4', 'Qh4'] };
  const png = boardPng(chessView(g));
  assert.ok(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'a PNG');
  assert.ok(png.length < 60_000, `small enough to send (${png.length} bytes)`);
  const img = decode(png);
  assert.deepEqual([img.w, img.h], [BOARD_PX, BOARD_PX]);
  // A square's corner (no piece there): a1 and e1 dark, h1 and a8 light, from White's side; the last move lit; check red.
  const corner = (sq, flip = false) => { const f = 'abcdefgh'.indexOf(sq[0]), r = 8 - Number(sq[1]); const col = flip ? 7 - f : f, row = flip ? 7 - r : r; return [20 + col * 56 + 3, 20 + row * 56 + 3]; };
  const dark = [165, 122, 74], light = [227, 207, 163];
  assert.deepEqual(img.at(...corner('a1')), dark);
  assert.deepEqual(img.at(...corner('h1')), light);
  assert.deepEqual(img.at(...corner('a8')), light);
  assert.notDeepEqual(img.at(...corner('h4')), dark, 'the last move (Qh4) is lit');
  const king = img.at(20 + 4 * 56 + 6, 20 + 7 * 56 + 28); // e1's left edge, beside the king: the check glow
  assert.ok(king[0] > king[1] + 40, `e1 glows red for check (${king})`);
  // From Black's side the board turns round.
  const black = decode(boardPng(chessView({ ...g, you: 'b' })));
  assert.deepEqual(black.at(...corner('a1', true)), dark);
  assert.deepEqual(black.at(20 + 3, 20 + 3), light, 'h1 sits top left for Black, a light square');
  // A piece is drawn: e2's middle isn't the square's colour.
  assert.notDeepEqual(img.at(20 + 4 * 56 + 28, 20 + 6 * 56 + 40), light);
}

// The phone sends the picture, the coach's words as its caption; long words first; the text board if it can't.
{
  const sent = [], files = [];
  let fail = false, reply = null;
  const tr = { name: 'fake', max: 4000, check: async () => ({}), open: () => ({ close() {} }), send: async (tok, chat, text) => { sent.push(text); },
    sendFile: async (tok, chat, f) => { if (fail) throw new Error('nope'); files.push(f); return 'm1'; } };
  const phone = createPhone({ transports: { discord: tr }, app: () => 'discord', token: async () => 'tok', paired: () => ({ app: 'discord', chat: 'c', user: 'u' }), setPaired: async () => {},
    start: async () => 'ag', controls: { chess: () => reply } });
  const say = (text) => phone.handle({ chat: 'c', user: 'u', text, private: true, bot: false, date: Date.now() });
  const png = boardPng(chessView({ ...empty(), mode: 'game' }));
  reply = { text: 'I play e5.\n```\nboard\n```', caption: 'I play e5.', png };
  await say('e4');
  assert.deepEqual([files.length, files[0].name, files[0].caption, sent.length], [1, 'chess.png', 'I play e5.', 0], 'one picture, the words as its caption');
  reply = { ...reply, caption: 'x'.repeat(CAPTION_MAX + 1) };
  await say('e4');
  assert.deepEqual([sent.length, files.length, files[1].caption], [1, 2, ''], 'long words first, then the picture alone');
  fail = true;
  await say('e4');
  assert.match(sent.at(-1), /```\nboard\n```/, 'no picture: the text board');
  reply = 'Lessons: …';
  await say('chess lessons');
  assert.equal(sent.at(-1), 'Lessons: …', 'words only when there is no board');
}

// ---------------------------------------------------------------- what counts as chess (the phone asks before it answers)
{
  const none = empty(), game = { ...empty(), mode: 'game' }, puzzle = chessCommand({ ...empty(), diag: DONE }, 'chess lesson 1').game;
  for (const t of ['chess', 'chess new', 'play chess', "let's play chess", 'teach me chess', '/chess lessons']) assert.ok(isChess(none, t), t);
  for (const t of ['e4', 'hint', 'undo', 'what time is it', 'next']) assert.ok(!isChess(none, t), `${t}: no game, not chess`);
  for (const t of ['e4', 'Nf3', 'g1f3', 'hint', 'board', 'undo', 'resign', 'level hard']) assert.ok(isChess(game, t), `${t} in a game`);
  for (const t of ['next', 'solution', 'what time is it', 'send me the report', 'end the meeting', 'bad']) assert.ok(!isChess(game, t), `${t} isn't a game command`);
  // From the phone logs: an illegal move (Qa1) and "End" went to a background agent. In a game they're chess's.
  for (const t of ['e5', 'Qa1', 'qa1', 'O-O-O', 'e2-e5', 'End', 'end game', 'quit', 'exit chess']) assert.ok(isChess(game, t), `${t} in a game`);
  assert.match(chessCommand(game, 'Qa1').text, /"Qa1" isn't a legal move here/);
  assert.match(chessCommand(game, 'end game').text, /chess put away/);
  assert.ok(isChess({ ...game, over: { result: '1-0', why: 'x' } }, 'end'), 'a finished game can still be put away');
  for (const t of ['next', 'next lesson', 'solution', 'Rxd5', 'hint']) assert.ok(isChess(puzzle, t), `${t} in a puzzle`);
  assert.ok(!isChess(puzzle, 'undo') && !isChess(puzzle, 'resign'), 'undo and resign are for games');
  assert.ok(!isChess({ ...game, over: { result: '1-0', why: 'x' } }, 'e4'), 'a finished game takes no moves');
}

// ---------------------------------------------------------------- saving: one file, shared
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-'));
  const file = chessFile(dir);
  assert.equal(loadGame(file).mode, null, 'nothing saved yet');
  playChess(file, 'chess new', { rand: fixed });
  playChess(file, 'd4', { rand: fixed });
  const g = loadGame(file);
  assert.equal(g.mode, 'game');
  assert.equal(g.moves[0], 'd4');
  fs.writeFileSync(file, 'not json');
  assert.equal(loadGame(file).mode, null, 'a broken file starts over');
  saveGame(file, g);
  assert.deepEqual(loadGame(file).moves, g.moves);
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- the phone: chess is answered at once, after the phone's own words
{
  const sent = [], started = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-phone-')), file = chessFile(dir);
  const tr = { name: 'fake', max: 4000, check: async () => ({}), open: () => ({ close() {} }), send: async (tok, chat, text) => { sent.push(text); } };
  const media = [];
  const phone = createPhone({ transports: { discord: tr }, app: () => 'discord', token: async () => 'tok', paired: () => ({ app: 'discord', chat: 'c', user: 'u' }), setPaired: async () => {},
    start: async (text) => { started.push(text); return `ag${started.length}`; },
    controls: { press: async (k) => { media.push(k); return { ok: true }; }, chess: (text) => (isChess(loadGame(file), text) ? playChess(file, text, { rand: fixed }).text : null) } });
  const say = (text) => phone.handle({ chat: 'c', user: 'u', text, private: true, bot: false, date: Date.now() });
  await say('chess new');
  assert.match(sent.at(-1), /New game: you're White[\s\S]*```/);
  await say('e4');
  assert.match(sent.at(-1), /e4 claims the centre[\s\S]*I play/);
  assert.equal(started.length, 0, 'no agent for a move');
  await say('next');
  assert.deepEqual(media, ['next'], 'next is still the music');
  await say('why was that move good?');
  assert.equal(started.length, 1, 'a question goes to an agent');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- the wiring
{
  const tools = read('../tools.mjs'), side = read('../sidekick.mjs'), bundle = read('../bundle.sh'), cli = read('../chess-cli.mjs'), phoneSrc = read('../phone.mjs');
  assert.match(tools, /name: 'chess',/);
  assert.match(tools, /Never work out moves, replies or verdicts yourself/);
  assert.ok(TYPE_TOOLS.researcher.includes('chess') && !TYPE_TOOLS.operator.includes('chess'), 'agents from the phone can read the game');
  assert.match(side, /chess: \(text\) => \{\n\s+if \(!isChess\(loadGame\(CHESS_FILE\), text\)\) return null;/);
  assert.match(side, /kit: \{ chessTerminal: \(\) => chessTerminal\(\)/);
  assert.match(side, /'Microsoft', 'WindowsApps'/);
  assert.match(bundle, /chess-cli\.mjs --bundle .*--outfile=dist\/chess-cli\.mjs/);
  assert.match(cli, /chessFile\(path\.join\(process\.env\.JARVIS_DATA_DIR \|\| os\.homedir\(\), 'Alfred', 'Data'\)\)/, 'the terminal uses the same file as the app');
  assert.ok(phoneSrc.indexOf('controls.chess?.(text)') > phoneSrc.indexOf('if (cmd) return control(cmd, chat);'), 'after the phone\'s own commands');
  assert.deepEqual(activityOf('chess', { command: 'e4' }), ['Playing chess', 'Played chess']);
  assert.deepEqual(activityOf('chess', { command: 'terminal' }), ['Opening chess in a terminal', 'Opened chess in a terminal']);
  assert.match(boardText(parseFen(START_FEN)), /^ {2}a b c d e f g h\n8 r n b q k b n r 8\n7 p p p p p p p p 7\n6 \. : \. :/);
}

console.log('chess: ok');
