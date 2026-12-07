// Hand tracking: the user draws, moves shapes, steers the mouse or builds 3D shapes with their hands in the air.
// The overlay page does the camera and the gestures (showcase/jarvis/air.js, Google's MediaPipe running on this
// computer: no picture leaves it); this side starts and stops it and passes on what the model asks (the
// hand_tracking tool). It needs "Use the camera" and "Hand tracking" on (Camera & hands page; both off by default), and
// stops by itself after two minutes without a hand in view.
//   ui({kind:'air', on, mode?, device?})            → page
//   ui({kind:'air_do', action, shape?, id?})        → page
//   {type:'air_state', on, mode, error?, why?}      ← page
//   {type:'air_shapes', id, shapes, png?}           ← page (describe's and save's answer; png: base64)
// save writes the PNG (sidekick.mjs: a fresh file in Pictures/Alfred drawings, never overwriting one).
import path from 'node:path';
import fsp from 'node:fs/promises';
import { cameraError } from './camera.mjs';
import { SAFE, checkWrite } from './safety.mjs';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Saves a drawing (PNG bytes) as "Drawing <date> <time>.png" in dir, with " (2)" and on when that's taken: always a
 *  new file, never one overwritten, and only where write_file could write (safety.mjs checkWrite). Returns its path. */
export async function saveDrawing(png, { dir, home, now = new Date(), fs = fsp, readOnly = [] } = {}) {
  if (!Buffer.isBuffer(png) || png.length < 16 || !png.subarray(0, 8).equals(PNG)) throw new Error('That drawing is not a picture.');
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
  for (let i = 1; i <= 50; i++) {
    const f = path.join(dir, `Drawing ${stamp}${i > 1 ? ` (${i})` : ''}.png`);
    const v = checkWrite(f, home, { exists: false, readOnly });
    if (v.level !== SAFE) throw new Error(v.reason);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(f, png, { flag: 'wx' }); return f; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
  throw new Error('There are too many drawings with that name already.');
}

export const AIR_MODES = ['draw', 'mouse', '3d', 'gestures', 'windows', 'keys', 'write', 'spell', 'piano', 'drums', 'fruit'];
// Modes that type or press keys in other apps: the shell does that on Windows only for now.
export const TYPING_MODES = ['mouse', 'gestures', 'windows', 'keys', 'write', 'spell'];
export const AIR_ACTIONS = ['start', 'stop', 'tidy', 'clear', 'undo', 'make3d', 'add', 'describe', 'look', 'save', 'style', 'label',
  'fill', 'totext', 'type', 'page', 'save_pdf', 'save3d', 'physics', 'copy', 'point_look', 'practice', 'calibrate', 'learn_pinch', 'tester', 'feel'];
export const AIR_PENS = ['pen', 'highlighter', 'glow', 'rainbow', 'eraser', 'fill'];
// Custom gestures (Gestures mode): each held shape or swipe does one of these. Key actions are pressed by the shell;
// screenshot and show_list are done here (sidekick.mjs).
export const GESTURES = ['swipe_left', 'swipe_right', 'palm', 'peace', 'point_up', 'rock', 'thumbs_up', 'thumbs_down'];
export const GESTURE_ACTIONS = ['none', 'stop_or_pause', 'stop_talking', 'playpause', 'next', 'prev', 'volume_up', 'volume_down', 'mute', 'desktop_left', 'desktop_right', 'lock', 'screenshot', 'show_list'];
export const GESTURE_DEFAULTS = { swipe_left: 'desktop_left', swipe_right: 'desktop_right', palm: 'stop_or_pause', peace: 'none', point_up: 'none', rock: 'none', thumbs_up: 'none', thumbs_down: 'none' };
export const GESTURE_WORDS = { swipe_left: 'swipe left', swipe_right: 'swipe right', palm: 'open palm', peace: 'peace sign', point_up: 'pointing up', rock: 'rock sign (index and pinky)', thumbs_up: 'thumbs up', thumbs_down: 'thumbs down' };
/** The saved map, cleaned: unknown gestures and actions dropped, the rest from the defaults. */
export function gestureMap(saved) {
  const out = { ...GESTURE_DEFAULTS };
  for (const [g, a] of Object.entries(saved ?? {})) if (GESTURES.includes(g) && GESTURE_ACTIONS.includes(a)) out[g] = a;
  return out;
}
export const gestureText = (map) => GESTURES.map((g) => `${GESTURE_WORDS[g]}: ${String(map[g]).replace(/_/g, ' ')}`).join('\n');
export const AIR_COLORS = ['teal', 'red', 'coral', 'orange', 'amber', 'yellow', 'lime', 'green', 'sky', 'blue', 'lilac', 'purple', 'pink', 'white'];
export const AIR_WIDTHS = ['thin', 'normal', 'thick', 'extra thick'];
export const AIR_SOLIDS = ['cube', 'pyramid', 'sphere', 'cylinder', 'cone', 'torus'];
export const AIR_NAMES = { draw: 'air drawing', mouse: 'the air mouse', '3d': '3D in the air', gestures: 'gesture shortcuts', windows: 'window control', keys: 'the air keyboard', write: 'air writing', spell: 'fingerspelling', piano: 'the air piano', drums: 'the air drums', fruit: 'the fruit slicer' };
export const AIR_OFF = 'Hand tracking is off. Tell the user to turn on "Use the camera" and then "Hand tracking" on the Camera & hands page of the Alfred panel; it stays off until they do.';
export const AIR_MOUSE_ONLY_WINDOWS = 'The air mouse works on Windows only for now. Offer air drawing or 3D instead.';
/** How to use each mode, for the model to pass on in a sentence or two. */
export const AIR_HELP = {
  draw: 'Pinch thumb and index finger to draw, open the hand to stop. Make a fist over a shape to grab and move it; pinch with both hands to resize or turn it. Wave an open hand to wipe the page; swipe it sideways for the next or last page (save them all as a PDF). Pens down the right edge (point at one and hold): pen, highlighter, glow, rainbow, eraser, fill (pinch inside a closed shape). Say "clean it up" to turn sketches into neat shapes, or "turn my writing into text".',
  mouse: 'The index finger moves the pointer. A quick pinch clicks, a held pinch drags, thumb to middle finger right-clicks, and a fist pauses the pointer.',
  '3d': 'Draw a square, triangle or circle in the air and it becomes a cube, pyramid or ball. Pinch a shape to turn it, make a fist to move it (let go over another and it stacks on top), pinch with both hands to resize, hold a peace sign over one to copy it. Wave to clear. They can turn physics on (shapes fall and can be thrown) and save the shapes as a 3D model file.',
  gestures: 'Hold a thumbs up to say Allow to a prompt, a thumbs down to decline. Hold up an open palm to stop me talking, or to play or pause music. Swipe an open hand sideways to switch desktops. Pinch and move up or down for the volume; make a fist and move it to scroll. Other gestures (peace sign, pointing up, rock sign) can be set to anything with gesture_shortcuts.',
  keys: 'A keyboard appears on screen: point at a key and pinch to type it into the app in front, or pinch and glide across the letters to type a whole word (suggestions above it finish or swap a word). ⇧ makes the next letter a capital, ⌫ deletes, ↵ is Enter.',
  write: 'A writing box appears: pinch and write words in the air; after a short pause I read the writing and type it into the app in front. Wave to start over.',
  spell: 'Fingerspelling: show a sign-language letter and hold it still to type it (A B C D F I L O U V W Y for now). Thumbs up types a space, thumbs down deletes.',
  piano: 'Two octaves of piano keys appear at the bottom: hold your hands over them and tap a finger down to play a note. Both hands play.',
  drums: 'A drum kit appears (hi-hat, snare, tom, crash, kick): strike down at a drum with your hand, like holding sticks. Harder is louder.',
  windows: 'Moving windows by hand (the window in front): make a fist and swing it left or right to snap the window to that half; swipe an open hand sideways to send it to the other monitor, up to maximise it, down to minimise it; hold a peace sign and move your hand to switch apps (drop the sign to pick); hold a pointing finger for every window at once.',
  fruit: 'A game: fruit is tossed up from the bottom of the screen; swipe a fingertip fast through it to slice it. Three missed and the round is over, and never slice a bomb. Pinch to play again.',
};

// How it feels, fitted to them (the panel's Hand feel). box: their reach (calibrate); pinch: their pinch (learn_pinch).
export const AIR_FEEL_DEFAULTS = { box: null, aim: 'tips', pointer: 'absolute', speed: 1, smooth: 'normal', hold: 'normal', hand: 'any', pinch: null, rest: true, nearest: true, sounds: true, magnet: true, dwell: false, wake: false, keyboard: 'normal' };
export const FEEL_CHOICES = { aim: ['tips', 'knuckles'], pointer: ['absolute', 'trackpad'], speed: [0.6, 1, 1.6, 2.2], smooth: ['quick', 'normal', 'smooth'], hold: ['fast', 'normal', 'careful'], hand: ['any', 'right', 'left'], keyboard: ['normal', 'big'] };
export const FEEL_SWITCHES = ['rest', 'nearest', 'sounds', 'magnet', 'dwell', 'wake'];
const num = (v, a, b) => (Number.isFinite(Number(v)) ? Math.max(a, Math.min(b, Number(v))) : null);
/** The saved feel, cleaned: unknown keys and bad values dropped, the rest from the defaults. */
export function airFeel(saved) {
  const out = { ...AIR_FEEL_DEFAULTS }, s = saved && typeof saved === 'object' ? saved : {};
  for (const k of ['aim', 'pointer', 'smooth', 'hold', 'hand', 'keyboard']) if (FEEL_CHOICES[k].includes(s[k])) out[k] = s[k];
  if (num(s.speed, 0.4, 3) != null) out.speed = num(s.speed, 0.4, 3);
  for (const k of FEEL_SWITCHES) if (typeof s[k] === 'boolean') out[k] = s[k];
  const b = s.box;
  if (b && ['x0', 'y0', 'x1', 'y1'].every((k) => num(b[k], 0, 1) != null) && b.x1 - b.x0 >= 0.1 && b.y1 - b.y0 >= 0.1) out.box = { x0: +b.x0, y0: +b.y0, x1: +b.x1, y1: +b.y1 };
  const p = s.pinch;
  if (p && num(p.on, 0.1, 0.7) != null && num(p.off, 0.15, 0.9) != null && p.off > p.on) out.pinch = { on: +p.on, off: +p.off };
  return out;
}
/** A feel setting in words (the tool's feel action and the panel): setting, value → a patch, or a reason it can't. */
export function feelPatch(setting, value) {
  const k = String(setting ?? '').trim(), v = String(value ?? '').trim().toLowerCase();
  if (k === 'speed') { const n = { slow: 0.6, slower: 0.6, normal: 1, fast: 1.6, faster: 1.6, 'very fast': 2.2 }[v] ?? num(v, 0.4, 3); return n == null ? { why: 'speed: slow, normal, fast or very fast.' } : { patch: { speed: n } }; }
  if (FEEL_CHOICES[k] && k !== 'speed') return FEEL_CHOICES[k].includes(v) ? { patch: { [k]: v } } : { why: `${k}: one of ${FEEL_CHOICES[k].join(', ')}.` };
  if (FEEL_SWITCHES.includes(k)) { const on = /^(on|yes|true|1)$/.test(v) ? true : /^(off|no|false|0)$/.test(v) ? false : null; return on == null ? { why: `${k}: on or off.` } : { patch: { [k]: on } }; }
  if (k === 'reach' || k === 'box') return v === 'reset' ? { patch: { box: null } } : { why: 'reach: reset (or use calibrate to fit it).' };
  if (k === 'pinch') return v === 'reset' ? { patch: { pinch: null } } : { why: 'pinch: reset (or use learn_pinch).' };
  return { why: `Settings: aim, pointer, speed, smooth, hold, hand, keyboard, ${FEEL_SWITCHES.join(', ')}, reach (reset), pinch (reset).` };
}
export const FEEL_WORDS = { aim: { tips: 'your fingertips (a pinch selects right between them)', knuckles: 'your knuckles (steadier, a little away from the fingertips)' }, pointer: { absolute: 'follows your hand', trackpad: 'trackpad (moves by how far you move; a fist lifts)' }, smooth: { quick: 'quick', normal: 'normal', smooth: 'extra smooth' }, hold: { fast: 'fast holds', normal: 'normal holds', careful: 'careful (longer) holds' }, hand: { any: 'either hand', right: 'right hand only', left: 'left hand only' }, keyboard: { normal: 'normal keyboard', big: 'big curved keyboard' } };
const ON_SCREEN = 'On screen: a small camera picture (bottom right) shows whether the hand is in view, a cheat sheet top left lists the gestures, a label by the hand says which gesture it sees, and the bar along the top switches mode (point at one and hold still).';
const STOP_HOW = 'To stop: hold up both open hands for a second, or ask.';

/** Plain words for why hand tracking couldn't start, by the page's error code. */
export function airError(code) {
  if (code === 'model') return "I couldn't get the hand model from Google's servers (8 MB, needed once). Check the internet connection and try again.";
  if (code === 'load') return "Hand tracking couldn't start: its engine didn't load in this window. Restarting Alfred may help.";
  return cameraError(code);
}

/** Shapes as a line of words for the model: kind and box in screen points. */
export function shapesText(list) {
  if (!Array.isArray(list) || !list.length) return 'Nothing is drawn yet.';
  return 'Drawn so far (oldest first; screen points, x,y is the top left corner):\n' + list.slice(0, 40).map((s, i) =>
    `${i + 1}. ${String(s.kind).slice(0, 20)}${s.text ? ` "${String(s.text).slice(0, 80)}"` : ''}${s.solid ? ' (3D)' : ''} at ${s.x},${s.y}, ${s.w}×${s.h}`).join('\n') + (list.length > 40 ? `\n…and ${list.length - 40} more` : '');
}

/**
 * ui: sends a message to the overlay page. mouseOk: whether the air mouse works on this system (the shell moves the
 * pointer on Windows only). device: the camera to use, if they picked one. Until a start has worked once, the
 * first start says it takes a moment (the page downloads the hand model).
 */
export function createAir({ ui, mouseOk = process.platform === 'win32', device = () => null, save = null, gestures = () => GESTURE_DEFAULTS, timeout = 3000,
  feel = () => AIR_FEEL_DEFAULTS, setFeel = null, standby = () => false, savePdf = null, save3d = null, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let on = false, mode = null, n = 0, fetched = false, waitingPalm = false;
  const waiting = new Map();

  function start(m) {
    mode = AIR_MODES.includes(m) ? m : 'draw';
    const dev = device();
    ui({ kind: 'air', on: true, mode, gestures: gestureMap(gestures()), feel: airFeel(feel()), standby: !!standby(), ...(dev ? { device: dev } : {}) });
  }
  function stop(why) {
    ui({ kind: 'air', on: false, standby: !!standby(), ...(why ? { why } : {}) });
    on = false;
  }
  /** A passing mode (practice, the tester, calibrating): started if it isn't running. */
  function passing(m) {
    const dev = device();
    ui({ kind: 'air_feel', feel: airFeel(feel()), standby: !!standby() });
    ui({ kind: 'air_do', action: 'feel_mode', mode: m, ...(dev ? { device: dev } : {}) });
  }
  function ask(action, extra = {}, ms = timeout) {
    const id = `air${++n}`;
    // (pose: the shape the first hand makes right now, for games; save and look: the drawing as a PNG)
    return new Promise((resolve) => {
      const t = setTimeout(() => { waiting.delete(id); resolve(null); }, ms);
      waiting.set(id, (m) => { clearTimeout(t); waiting.delete(id); resolve(m); });
      ui({ kind: 'air_do', action, id, ...extra });
    });
  }

  return {
    state: () => ({ on, mode, mouseOk, standby: waitingPalm }),
    start, stop, passing,
    /** The feel changed (or whether it may wait for a palm): tell the page. */
    feelChanged() { ui({ kind: 'air_feel', feel: airFeel(feel()), standby: !!standby() }); },
    /** The page learnt something about them (reach, pinch): kept. */
    onFeel(m) {
      const p = m?.patch ?? {}, clean = {};
      if ('box' in p) { const f = airFeel({ box: p.box }); if (f.box) clean.box = f.box; }
      if ('pinch' in p) { const f = airFeel({ pinch: p.pinch }); if (f.pinch) clean.pinch = f.pinch; }
      if (Object.keys(clean).length) setFeel?.(clean);
      return clean;
    },
    /** The page's word on a start or a stop. Returns plain words to say when it failed, else null. */
    onState(m) {
      on = !!m?.on;
      waitingPalm = !on && !!m?.standby;
      if (AIR_MODES.includes(m?.mode)) mode = m.mode;
      if (on) fetched = true;
      return !on && m?.error ? airError(m.error) : null;
    },
    onShapes(m) { waiting.get(m?.id)?.(m); },
    /** The page reloaded: whatever ran there is gone. */
    reset() { on = false; for (const f of waiting.values()) f(null); waiting.clear(); },
    /** The custom gestures changed: tell the page if it's running. */
    gesturesChanged() { if (on) ui({ kind: 'air_gestures', map: gestureMap(gestures()) }); },
    /** The shape the first hand in view makes now (rock, palm, peace, fist, …), or null. */
    async pose() { if (!on) return null; const got = await ask('pose'); return got?.pose ?? null; },
    /** The hand_tracking tool: what the model asked, done, and a line back for it. */
    async run({ action, mode: want, shape, color, width, text, to, pen, setting, value, on: flag } = {}) {
      if (action === 'start') {
        const m = want ?? (on ? mode : null) ?? 'draw';
        if (TYPING_MODES.includes(m) && !mouseOk) return m === 'mouse' ? AIR_MOUSE_ONLY_WINDOWS : `${AIR_NAMES[m][0].toUpperCase()}${AIR_NAMES[m].slice(1)} works on Windows only for now. Offer air drawing, 3D, the piano or the drums instead.`;
        const first = !fetched && !on;
        start(m);
        return `Starting ${AIR_NAMES[m]}${first ? ' (the first time takes a few seconds while the hand model downloads)' : ''}. The camera light stays on while it runs. Tell them how, briefly: ${AIR_HELP[m]} ${STOP_HOW} (${ON_SCREEN})`;
      }
      if (action === 'stop') { stop(); return "Stopped. The camera's off again."; }
      if (action === 'add') {
        if (!AIR_SOLIDS.includes(shape)) return `Say which solid: ${AIR_SOLIDS.join(', ')}.`;
        if (!on || mode !== '3d') start('3d');
        ui({ kind: 'air_do', action: 'add', shape });
        return `Added a ${shape} in the middle of the screen. ${AIR_HELP['3d']}`;
      }
      if (action === 'save') {
        // Works just after it stops too: the page keeps the last drawing.
        if (!save) return "I can't save drawings here.";
        const got = await ask('save');
        if (!got) return "The drawing didn't answer. Try again in a moment.";
        if (!got.png) return 'Nothing to save: draw something first.';
        const where = await save(Buffer.from(String(got.png), 'base64'), { notes: to === 'notes' });
        return `Saved the drawing as a picture: ${where}`;
      }
      if (action === 'style') {
        const c = AIR_COLORS.includes(color) ? color : null, w = AIR_WIDTHS.includes(width) ? width : null, p = AIR_PENS.includes(pen) ? pen : null;
        if (!c && !w && !p) return `Say a colour (${AIR_COLORS.join(', ')}), a size (${AIR_WIDTHS.join(', ')}) or a pen (${AIR_PENS.join(', ')}).`;
        const where = to === 'last' || to === 'all' ? to : 'new';
        ui({ kind: 'air_do', action: 'style', ...(c ? { color: c } : {}), ...(w ? { width: w } : {}), ...(p ? { pen: p } : {}), to: where });
        return `The pen is now ${[c, w, p && `the ${p}`].filter(Boolean).join(' and ')}${where === 'last' ? ', and so is the newest shape' : where === 'all' ? ', and so is everything drawn' : ''}.`;
      }
      if (action === 'look') {
        // The drawing itself, as a picture for the model: to turn a sketch into a neat diagram, or guess what it is.
        const got = await ask('save');
        if (!got) return "The drawing didn't answer. Try again in a moment.";
        if (!got.png) return 'Nothing is drawn yet.';
        return { content: [
          { type: 'text', text: `Their air drawing as it is now (${got.w}×${got.h} px picture, teal lines on dark). ${shapesText(got.shapes)}\nTo turn it into a diagram, draw a neat version with draw (same layout, boxes, arrows and labels where the sketch has them). To guess what it is, say your guess in a few words.` },
          { type: 'image', mediaType: 'image/png', data: String(got.png) },
        ] };
      }
      // Fitting it to them, and seeing what it sees: each takes over the screen for a moment, then goes back.
      if (action === 'practice') { passing('practice'); return 'Started a one-minute practice: on screen, step by step (show a hand, pinch, open, fist, pinch three dots, hold a palm). Tell them to follow the words at the top.'; }
      if (action === 'calibrate') { passing('calibrate'); return 'Fitting it to their reach: for 8 seconds they move a hand slowly around the edges of where it feels comfortable (not stretching). After that, small moves cover the whole screen.'; }
      if (action === 'learn_pinch') { passing('pinchlearn'); return 'Learning their pinch: for 3 seconds they hold a hand open, then for 3 seconds they pinch thumb and first finger together. After that, pinches catch reliably.'; }
      if (action === 'tester') { passing('test'); return 'Opened the gesture tester: it shows live what the camera reads from each hand (which hand, distance, fingers up, the pinch gap and its thresholds, the gesture, the light). Say "stop hand tracking" or hold up both hands to close it.'; }
      if (action === 'feel') {
        const r = feelPatch(setting, value);
        if (r.why) return r.why;
        setFeel?.(r.patch);
        const [k, v] = Object.entries(r.patch)[0];
        return `Done: ${k} is now ${v === null ? 'reset' : FEEL_WORDS[k]?.[v] ?? (typeof v === 'boolean' ? (v ? 'on' : 'off') : v)}.${k === 'wake' && v ? ' The camera stays on (watching only for an open palm, a few times a second) while hand tracking is otherwise off; the camera light shows it.' : ''}`;
      }
      if (action === 'save_pdf') {
        if (!savePdf) return "I can't save PDFs here.";
        const got = await ask('pages', {}, 8000);
        if (!got) return "The drawing didn't answer. Try again in a moment.";
        const list = (got.pages ?? []).map((p) => ({ jpeg: Buffer.from(String(p.data), 'base64'), w: p.w, h: p.h }));
        if (!list.length) return 'Nothing to save: draw something first.';
        const where = await savePdf(list);
        return `Saved ${list.length} page${list.length === 1 ? '' : 's'} as a PDF: ${where}`;
      }
      if (action === 'save3d') {
        if (!save3d) return "I can't save 3D models here.";
        const got = await ask('solids');
        if (!got) return "The drawing didn't answer. Try again in a moment.";
        if (!got.solids?.length) return 'There are no 3D shapes to save. Build some in 3D mode first (draw a square, triangle or circle).';
        const where = await save3d(got.solids);
        return `Saved ${got.solids.length} shape${got.solids.length === 1 ? '' : 's'} as a 3D model (.obj, opens in 3D Viewer, Paint 3D, Blender or a 3D printer's slicer): ${where}`;
      }
      if (action === 'point_look') {
        // What they point at in front of the camera: the camera's picture with the fingertip and its direction marked.
        if (!on) { start(on ? mode : 'draw'); await wait(fetched ? 2500 : 6000); }
        let got = await ask('point_look');
        if (got?.none) { await wait(1500); got = await ask('point_look'); }
        if (!got) return "Hand tracking didn't answer. Try again in a moment.";
        if (got.none) return "I can't see a hand. Ask them to point at the thing with one finger, in view of the camera, and ask again.";
        return { content: [
          { type: 'text', text: `The camera's view (${got.w}×${got.h}, as the camera sees it, not mirrored). The red ring is their fingertip and the dashed red line runs on in the direction they point${got.pointing ? '' : " (they weren't clearly pointing, so it may be rough)"}. Say what they're pointing at: the object along the line, nearest the fingertip first. If it's unclear, say what you can see there.` },
          { type: 'image', mediaType: 'image/jpeg', data: String(got.jpeg) },
        ] };
      }
      if (action === 'type') {
        const t = String(text ?? '').slice(0, 400);
        if (!t) return 'Say what to type (text).';
        if (!mouseOk) return 'Typing from hand tracking works on Windows only for now.';
        ui({ kind: 'air_do', action: 'type', text: t });
        return `Typed "${t}" into the app in front.`;
      }
      if (!on) return 'Hand tracking isn\'t running. Start it first (action start).';
      if (action === 'fill') {
        const c = AIR_COLORS.includes(color) ? color : null;
        ui({ kind: 'air_do', action: 'fill', ...(c ? { color: c } : {}), to: to === 'all' ? 'all' : 'last' });
        return `Filled ${to === 'all' ? 'every closed shape' : 'the newest closed shape'}${c ? ` with ${c}` : ''}. (They can also pick the 🪣 pen and pinch inside a shape.)`;
      }
      if (action === 'totext') {
        const t = String(text ?? '').trim().slice(0, 80);
        if (!t) return 'First look at the drawing (action look) and read the handwriting, then call totext with text set to exactly what it says.';
        ui({ kind: 'air_do', action: 'totext', text: t });
        return `Replaced their handwriting with the text "${t}", in the same place.`;
      }
      if (action === 'page') {
        const where = to === 'prev' || to === 'new' ? to : 'next';
        ui({ kind: 'air_do', action: 'page', to: where });
        return { prev: 'Back a page.', new: 'Started a new page.', next: 'Next page (a new one if this was the last).' }[where] + ' They can also swipe an open hand sideways. Save them all with save_pdf.';
      }
      if (action === 'physics') {
        const want2 = flag !== false;
        ui({ kind: 'air_do', action: 'physics', on: want2 });
        if (want2 && mode !== '3d') { start('3d'); mode = '3d'; }
        return want2 ? 'Physics on: the 3D shapes fall to the bottom of the screen and pile up. A fist grabs one; let go while moving to throw it.' : 'Physics off: shapes stay where they are put.';
      }
      if (action === 'copy') { ui({ kind: 'air_do', action: 'copy' }); return 'Copied the newest 3D shape. (A peace sign held over a shape copies it too.)'; }
      if (action === 'label') {
        const t = String(text ?? '').trim().slice(0, 80);
        if (!t) return 'Say what the label should say (text).';
        ui({ kind: 'air_do', action: 'label', text: t });
        return `Labelled "${t}" under the newest shape. They can move it with a fist like any shape.`;
      }
      if (action === 'describe') { const got = await ask('describe'); return got ? shapesText(got.shapes) : "The drawing didn't answer. Try again in a moment."; }
      if (action === 'make3d') { ui({ kind: 'air_do', action: 'make3d' }); mode = '3d'; return `Turned the shapes into 3D solids (squares to cubes, triangles to pyramids, circles to balls, lines to rods). ${AIR_HELP['3d']}`; }
      if (action === 'tidy' || action === 'clear' || action === 'undo') {
        ui({ kind: 'air_do', action });
        return { tidy: 'Cleaned up: sketches are now neat lines, circles, rectangles and triangles where they looked like them.', clear: 'Cleared. "Undo" brings it back.', undo: 'Undone.' }[action];
      }
      return `Unknown action. One of: ${AIR_ACTIONS.join(', ')}.`;
    },
  };
}
