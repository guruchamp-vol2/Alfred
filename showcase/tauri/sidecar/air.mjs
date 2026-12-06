// Hand tracking: the user draws, moves shapes, steers the mouse or builds 3D shapes with their hands in the air.
// The overlay page does the camera and the gestures (showcase/jarvis/air.js, Google's MediaPipe running on this
// computer: no picture leaves it); this side starts and stops it and passes on what the model asks (the
// hand_tracking tool). It needs "Use the camera" and "Hand tracking" on (General page; both off by default), and
// stops by itself after two minutes without a hand in view.
//   ui({kind:'air', on, mode?, device?})            → page
//   ui({kind:'air_do', action, shape?, id?})        → page
//   {type:'air_state', on, mode, error?, why?}      ← page
//   {type:'air_shapes', id, shapes, png?}           ← page (describe's and save's answer; png: base64)
// save writes the PNG (sidekick.mjs: a fresh file in Pictures/Jarvis drawings, never overwriting one).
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

export const AIR_MODES = ['draw', 'mouse', '3d', 'gestures', 'keys'];
export const AIR_ACTIONS = ['start', 'stop', 'tidy', 'clear', 'undo', 'make3d', 'add', 'describe', 'look', 'save', 'style', 'label'];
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
export const AIR_NAMES = { draw: 'air drawing', mouse: 'the air mouse', '3d': '3D in the air', gestures: 'gesture shortcuts', keys: 'the air keyboard' };
export const AIR_OFF = 'Hand tracking is off. Tell the user to turn on "Use the camera" and then "Hand tracking" on the General page of the Jarvis panel; it stays off until they do.';
export const AIR_MOUSE_ONLY_WINDOWS = 'The air mouse works on Windows only for now. Offer air drawing or 3D instead.';
/** How to use each mode, for the model to pass on in a sentence or two. */
export const AIR_HELP = {
  draw: 'Pinch thumb and index finger to draw, open the hand to stop. Make a fist over a shape to grab and move it; pinch with both hands to resize or turn it. Wave an open hand to wipe it all. Say "clean it up" to turn sketches into neat shapes.',
  mouse: 'The index finger moves the pointer. A quick pinch clicks, a held pinch drags, thumb to middle finger right-clicks, and a fist pauses the pointer.',
  '3d': 'Draw a square, triangle or circle in the air and it becomes a cube, pyramid or ball. Pinch a shape to turn it, make a fist to move it, pinch with both hands to resize. Wave to clear.',
  gestures: 'Hold a thumbs up to say Allow to a prompt, a thumbs down to decline. Hold up an open palm to stop me talking, or to play or pause music. Swipe an open hand sideways to switch desktops. Pinch and move up or down for the volume; make a fist and move it to scroll. Other gestures (peace sign, pointing up, rock sign) can be set to anything with gesture_shortcuts.',
  keys: 'A keyboard appears on screen: point at a key and pinch to type it into the app in front. ⇧ makes the next letter a capital, ⌫ deletes, ↵ is Enter.',
};
const ON_SCREEN = 'On screen: a small camera picture (bottom right) shows whether the hand is in view, a cheat sheet top left lists the gestures, a label by the hand says which gesture it sees, and the bar along the top switches mode (point at one and hold still).';
const STOP_HOW = 'To stop: hold up both open hands for a second, or ask.';

/** Plain words for why hand tracking couldn't start, by the page's error code. */
export function airError(code) {
  if (code === 'model') return "I couldn't get the hand model from Google's servers (8 MB, needed once). Check the internet connection and try again.";
  if (code === 'load') return "Hand tracking couldn't start: its engine didn't load in this window. Restarting Jarvis may help.";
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
export function createAir({ ui, mouseOk = process.platform === 'win32', device = () => null, save = null, gestures = () => GESTURE_DEFAULTS, timeout = 3000 } = {}) {
  let on = false, mode = null, n = 0, fetched = false;
  const waiting = new Map();

  function start(m) {
    mode = AIR_MODES.includes(m) ? m : 'draw';
    const dev = device();
    ui({ kind: 'air', on: true, mode, gestures: gestureMap(gestures()), ...(dev ? { device: dev } : {}) });
  }
  function stop(why) {
    ui({ kind: 'air', on: false, ...(why ? { why } : {}) });
    on = false;
  }
  function ask(action) {
    const id = `air${++n}`;
    // (pose: the shape the first hand makes right now, for games; save and look: the drawing as a PNG)
    return new Promise((resolve) => {
      const t = setTimeout(() => { waiting.delete(id); resolve(null); }, timeout);
      waiting.set(id, (m) => { clearTimeout(t); waiting.delete(id); resolve(m); });
      ui({ kind: 'air_do', action, id });
    });
  }

  return {
    state: () => ({ on, mode, mouseOk }),
    start, stop,
    /** The page's word on a start or a stop. Returns plain words to say when it failed, else null. */
    onState(m) {
      on = !!m?.on;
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
    async run({ action, mode: want, shape, color, width, text, to } = {}) {
      if (action === 'start') {
        const m = want ?? (on ? mode : null) ?? 'draw';
        if ((m === 'mouse' || m === 'gestures' || m === 'keys') && !mouseOk) return m === 'mouse' ? AIR_MOUSE_ONLY_WINDOWS : `${m === 'keys' ? 'The air keyboard works' : 'Gesture shortcuts work'} on Windows only for now. Offer air drawing or 3D instead.`;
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
        const c = AIR_COLORS.includes(color) ? color : null, w = AIR_WIDTHS.includes(width) ? width : null;
        if (!c && !w) return `Say a colour (${AIR_COLORS.join(', ')}) or a size (${AIR_WIDTHS.join(', ')}).`;
        const where = to === 'last' || to === 'all' ? to : 'new';
        ui({ kind: 'air_do', action: 'style', ...(c ? { color: c } : {}), ...(w ? { width: w } : {}), to: where });
        return `The pen is now ${[c, w].filter(Boolean).join(' and ')}${where === 'last' ? ', and so is the newest shape' : where === 'all' ? ', and so is everything drawn' : ''}.`;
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
      if (!on) return 'Hand tracking isn\'t running. Start it first (action start).';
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
