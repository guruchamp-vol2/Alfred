// Everything Alfred can do, as a guide for the phone: the phone's own commands, then the things to say (to Alfred at
// the computer, or from the phone as a request), by area. Sent once after an update that changes it, and any time on
// "commands". Each part fits one Discord message (under 1,900 characters).
export const GUIDE_VERSION = 'alfred-1';

export const PHONE_SECTION = (full) => [
  '📱 FROM YOUR PHONE (type these here)',
  'help · commands (this guide) · status · unpair',
  'Plain words work for these: "send me a ss", "show me a live feed", "boot up my laptop", "skip this song"',
  'screenshot · live / live 120 / stop live: your screen, updating · wake screen: when the picture is black',
  ...(full ? ['tap: screen with a grid → reply C4 to click (double C4, right C4, zoom C4) · type <text> (add "and press enter" to send) · scroll up / scroll down', 'keys: enter · tab · esc · backspace · ctrl c · alt tab · press tab and enter · press down x3'] : ['(Turn on Full control at the computer for tap, type, keys, scroll, sleep, restart and shutdown)']),
  'lock · pause · play · next · previous',
  'send <file>: get a file (send ~/Documents/notes.pdf) · files <words>: find one by name, then send 2',
  'find my pc: ring it loudly · stop / found it',
  'clip: your clipboard · copy: <text>: put text on it',
  'battery · awake / awake off · wake: how to wake it',
  'chess new · chess lessons (3 diagnostic games first: next game) · e4, hint, undo, board, next lesson',
  ...(full ? ['sleep <PIN> · restart <PIN> · shutdown <PIN> · cancel'] : []),
  'alert battery 20 · alert charged 90 · alert download · alert closed <app> · alerts · alerts off',
  'yes <PIN> / no: answer a question Alfred asks',
  'Photos, files and voice messages are saved on your computer; add a question to a photo and Alfred looks at it.',
  'Anything else you type is a request: Alfred works on it and messages you back.',
];

export const SECTIONS = [
  ['🗣️ TALKING TO ALFRED', [
    '"Hey Alfred" (wake word) · hold the talk keys · "let\'s talk" for a back-and-forth',
    'Dictation: "start dictation", talk, "stop dictation" (types into any app)',
    '"learn my voice" · "only my voice can make changes"',
    'Speak Spanish, French, German, Italian… and Alfred answers in it',
    '"whisper mode at night" · "translate everything I say into French"',
    '"you keep hearing Travis when I say Alfred" (misheard words)',
  ]],
  ['🧠 SMART HELP', [
    '"what\'s wrong with this?" / "summarise this page" (looks at your screen)',
    '"remember for my <project> that…" (project notes)',
    '"plan first" mode · "recap my day" · daily recap at a set time',
    '"send an agent to research…" (works in the background)',
    'Homework mode: "help me with this question" (teaches step by step)',
    '"make flashcards from my notes" · "quiz me on biology"',
  ]],
  ['⏰ YOUR DAY', [
    '"remind me to call mum at 5" · "remind me when I open Chrome"',
    '"wake me at 7 on weekdays" (alarm) · "snooze" · "stop the alarm"',
    '"pasta 10 minutes, oven 25" (timers on screen)',
    '"remind me to drink water 8 times a day" · "I drank water" · "my habits"',
    '"Mum\'s birthday is 14 March" · "sleep timer 30 minutes"',
    '"play rain / ocean / café / fire / white noise" · "stop the sounds"',
    '"focus for 45 minutes" · "pomodoro on my essay" · "how much did I focus this week?"',
    '"what\'s on today?" · "when\'s my next meeting?" (calendar) · "any new email?" · "draft a reply to Sam"',
    '"news on AI and football" · "follow the Lakers" · "rain alerts for London"',
  ]],
  ['💻 YOUR COMPUTER', [
    '"open Spotify" · "close Chrome" · "type hello in Notepad" · "click Send"',
    '"take a screenshot" · "record my screen" / "stop recording"',
    '"copy the text from this picture" · "read what\'s in this window" · "translate what\'s on screen"',
    '"read this to me" (clipboard, window or a file)',
    '"why is my laptop slow?" · "clean up my disk" · "why is my internet slow?"',
    '"update my apps" · "turn on Bluetooth" · "connect my headphones"',
    '"show this link as a QR code" · "make me a strong password"',
    '"what did I copy earlier?" (clipboard history) · "screen time today"',
    '"tidy my Downloads" · "health check"',
  ]],
  ['✋ HANDS AND CAMERA', [
    '"start hand tracking" then point at a mode on the bar: Draw, Mouse, 3D, Gestures, Windows, Keys, Write, Spell, Piano, Drums, Fruit',
    'Pinch to click/draw · fist to move · both open hands up to stop',
    'Windows mode: fist swing snaps · swipe moves screens · ✌️ switches apps',
    '"fit my reach" · "learn my pinch" · "hand practice" · "gesture tester"',
    '"where are my keys?" (camera) · "what is this?" (hold it up) · "scan this page"',
    '"what am I pointing at?" · "watch while I work" (breaks, posture)',
  ]],
  ['🎉 FUN', [
    '"play rock paper scissors" · "flip a coin" · "quiz me" · "let\'s play the drawing game"',
    '"teach me chess" · "play chess": a coach explains every move (also from your phone, and in a terminal: alfred-chess)',
    'Fruit slicer, air piano and air drums (hand tracking)',
    '"put on a top hat and glasses" (outfits, several at once) · "use my drawing as your look" · "dance to music"',
    '"pet mode on" · "here\'s a cookie" · "let\'s play"',
    '"let\'s practise Spanish, I\'m a beginner" · "tell me an interactive mystery"',
    'Typing trainer: the ⌨️ tile on Home · "show my receipts this month"',
  ]],
];

/** The guide as messages for the phone, each under `max` characters. */
export function guideMessages({ full = false, max = 1900 } = {}) {
  const parts = [PHONE_SECTION(full), ...SECTIONS.map(([title, lines]) => [title, ...lines.map((l) => `• ${l}`)])];
  const out = [];
  let cur = '🤵 ALFRED: EVERYTHING YOU CAN ASK\n(Say these at the computer, or send them here as a request.)\n\n';
  for (const p of parts) {
    const block = `${p.join('\n')}\n\n`;
    if (cur.length + block.length > max) { out.push(cur.trim()); cur = ''; }
    cur += block;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
