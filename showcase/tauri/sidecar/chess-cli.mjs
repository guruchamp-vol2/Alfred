// Chess with Alfred in a terminal: the same coach, lessons and saved game as the chat and the phone (chess.mjs).
// It needs nothing running: the rules, the engine and the coaching all work offline.
//   alfred-chess              play, with a board in colour (the game you left off, wherever you left it)
//   alfred-chess e4           one command, then exit (any command: chess new black, hint, lesson 3, ...)
//   --plain                   no colours
// Alfred writes the alfred-chess command (chessLauncher in sidekick.mjs); from the repo: node chess-cli.mjs.
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { HELP, boardAnsi, chessFile, playChess, loadGame, replay } from './chess.mjs';

const args = process.argv.slice(2);
const plain = args.includes('--plain') || !process.stdout.isTTY || !!process.env.NO_COLOR;
const words = args.filter((a) => a !== '--plain').join(' ').trim();
// The data folder: ~/Alfred/Data (JARVIS_DATA_DIR stands in for the home folder, as in the app).
const file = chessFile(path.join(process.env.JARVIS_DATA_DIR || os.homedir(), 'Alfred', 'Data'));

const gold = (t) => (plain ? t : `\x1b[38;5;179m${t}\x1b[0m`);
function show(text, game) {
  if (plain) return console.log(text.replace(/^```\n?/gm, ''));
  // The text board becomes a coloured one.
  const fence = /```\n[\s\S]*?\n```/;
  const { s, lastMove } = replay(game);
  const lastLine = /\nLast move: .*/.exec(text.match(fence)?.[0] ?? '')?.[0]?.trim() ?? '';
  const out = fence.test(text) ? text.replace(fence, `${boardAnsi(s, game.you, lastMove)}${lastLine ? `\n${gold(lastLine)}` : ''}`) : text;
  console.log(out.replace(/^(✅|👍|🤔|⚠️|❌)[^\n]*/gmu, (l) => gold(l)));
}
function run(input) {
  const r = playChess(file, input);
  show(r.text, r.game);
}

if (words) {
  run(/^(chess|play|new|lesson|lessons|teach)\b/i.test(words) ? (words.startsWith('chess') ? words : `chess ${words}`) : words);
} else {
  console.log(gold('♞ Chess with Alfred') + '  (help for the commands, quit to leave)\n');
  const g = loadGame(file);
  run(g.mode && !g.over ? 'board' : 'chess new');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: gold('\nyour move › ') });
  rl.prompt();
  rl.on('line', (line) => {
    const t = line.trim();
    if (/^(quit|exit|q)$/i.test(t)) return rl.close();
    if (/^help$/i.test(t)) console.log(HELP);
    else if (t) {
      try { run(/^(new|lesson\b|lessons$|learn$)/i.test(t) ? `chess ${t}` : t); } catch (e) { console.log(`That didn't work: ${e.message}`); }
    }
    rl.prompt();
  });
  rl.on('close', () => { console.log('\nThe game is saved: carry on here, in the chat or from your phone.'); process.exit(0); });
}
