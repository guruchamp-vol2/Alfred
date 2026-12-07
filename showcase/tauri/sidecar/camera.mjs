// The camera: one photo of the desk or room in front of the screen, taken only when the user asks (the
// look_through_camera tool) and only with "Use the camera" on (Camera & hands page; off by default). The overlay page takes
// it (host.js, getUserMedia), so no helper or extra download is needed: the sidecar asks with a camera_snap ui
// message and the page answers with a camera_frame message carrying a JPEG.
//   ui({kind:'camera_snap', id, device?})  → page
//   {type:'camera_frame', id, ok, data?, w?, h?, error?}  ← page   (data: base64 JPEG; error: denied | none | busy | other)
// Nothing is kept unless they ask: the frame goes to the model the user picked (like a screenshot) and, when Jarvis
// shows where a thing is, onto a photo card. It reaches disk only when they ask to save it into their notes
// (save_photo, through the same write checks as write_file); camera memory keeps words, never pictures.

export const CAMERA_TIMEOUT = 20_000;
export const CAMERA_OFF = 'The camera is switched off. Tell the user to turn on "Use the camera" on the Camera & hands page of the Jarvis panel if they want you to look; it stays off until they do.';

/** Plain words for a failed photo, by the page's error code. */
export function cameraError(code, message = '') {
  switch (code) {
    case 'denied': return "I'm not allowed to use the camera. Allow camera access for Jarvis (Windows: Settings > Privacy & security > Camera, with \"Let desktop apps access your camera\" on; Mac: System Settings > Privacy & Security > Camera), then try again.";
    case 'none': return "I can't find a camera on this computer.";
    case 'busy': return 'The camera is busy in another app (a video call?). Try again when it is free.';
    case 'timeout': return 'The camera took too long to answer.';
    default: return `The camera didn't work${message ? `: ${String(message).slice(0, 200)}` : ''}.`;
  }
}

/** One photo at a time through the page. request(id) sends the ui message; frame(m) takes the page's answer. */
export function createCamera({ request, device = () => null, timeoutMs = CAMERA_TIMEOUT }) {
  const pending = new Map();
  let n = 0;
  return {
    shot(opts = {}) {
      const id = `cam${++n}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(cameraError('timeout'))); }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        try { request(id, device() || null, opts); } catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
      });
    },
    /** The page's answer; anything that isn't an open request is ignored. */
    frame(m) {
      const p = pending.get(String(m?.id ?? ''));
      if (!p) return false;
      pending.delete(String(m.id)); clearTimeout(p.timer);
      if (m.ok && typeof m.data === 'string' && /^[A-Za-z0-9+/=]+$/.test(m.data.slice(0, 200)) && m.data.length > 100) {
        p.resolve({ mediaType: 'image/jpeg', data: m.data, w: Number(m.w) || 0, h: Number(m.h) || 0 });
      } else p.reject(new Error(cameraError(m.error, m.message)));
      return true;
    },
    get waiting() { return pending.size; },
  };
}

// Why the photo is taken: find a thing, say what something is (held up to the camera), read what's written on
// something, or save it into their notes (a whiteboard, a handwritten page).
export const CAMERA_PURPOSES = ['find', 'what', 'read', 'save', 'scan'];

/** What the model is told with the photo. url: the photo mark's url for this picture (createPhotos().add).
 *  seen: the last time camera memory saw this thing ({ where, at }), now: the clock, memory: camera memory is on. */
export function cameraNote({ purpose, find, url, w, h, seen = null, now = Date.now(), memory = false, scanned = '' }) {
  const p = CAMERA_PURPOSES.includes(purpose) ? purpose : find ? 'find' : 'what';
  const size = w && h ? ` (${w}×${h})` : '';
  const thing = find ? String(find).slice(0, 80) : '';
  const mark = `draw a photo mark with url "${url}" and one label {text, x, y} on the thing (x and y are fractions of this picture: 0,0 is its top left, 1,1 its bottom right)`;
  const mirror = 'The camera faces the user, so the left of this picture is their right: give left and right from their side.';
  if (p === 'what') {
    return `What the camera sees right now${size}.${thing ? ` They asked about: ${thing}.` : ''} `
      + 'Something held up to the camera is the thing they mean: usually the nearest, in the middle. Say what it is in a sentence or two, with what matters about it (what it does, a model or brand you can read on it), and answer their question. '
      + `If they'd want to see which part you mean, ${mark}. `
      + "If it's blurry, too dark or cut off, say so and ask them to hold it closer and steadier; never guess at what you can't make out.";
  }
  if (p === 'scan') {
    return `A scan of the page held up to the camera${size}, cleaned up (greys, paper whitened)${scanned ? `, saved as a PDF: ${scanned}` : ''}. `
      + 'Tell them where it was saved, then read the title or first line so they know it caught the right page. If the page is cut off, blurry or at a slant, say so and offer to scan again (hold it flat, fill the picture). '
      + "Read the rest only if they ask; mark any word you can't make out as [unclear], never guess.";
  }
  if (p === 'read' || p === 'save') {
    const head = `What the camera sees right now${size}.${thing ? ` It's: ${thing}.` : ''} `
      + 'Read the writing on it (a letter, receipt, label, page, whiteboard) exactly as written, keeping its lines, lists and numbers. Mark any word you can\'t make out as [unclear]; never fill gaps with guesses. ';
    if (p === 'read') return head + 'Then answer them: read it out if it is short, or sum it up and offer to read the rest.';
    return head + 'Then save it into their notes: write it as a markdown note (a title, the date, the text, cleaned up only where obvious) with write_file, '
      + "in the folder their notes' rules (AGENTS.md) say new notes go to, or an inbox folder if they don't say; never into _raw. "
      + `To keep the picture beside the note, call save_photo with url "${url}" and a .jpg path next to it, and link it from the note. `
      + "If file edits are off, read it out and say they can turn on \"Allow file edits and commands\" to save it.";
  }
  const before = seen ? ` Last time you saw it (${ago(now - seen.at)} ago) it was ${String(seen.where).slice(0, 120)}; look there first, but it may have moved.` : '';
  return `What the camera sees right now${size}.${thing ? ` Look for: ${thing}.` : ''}${before} `
    + `Say where it is in a few words, by the things around it ("by the mug, left of the laptop"). ${mirror} `
    + `If it's there, show them too: ${mark}. `
    + (memory && thing ? 'If you find it, note where with camera_memory (thing and seen_where, the few words you said). ' : '')
    + "If you can't see it, say so plainly and never guess; say where it might be from what you can see, or ask them to point the camera there and ask again.";
}

/** "5 minutes", "2 hours", "3 days": how long ago, in plain words. */
export function ago(ms) {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return 'moments';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
}

// ---------- camera memory ----------
// "Where did I last see my keys?": with "Remember where things are" on (off by default, and only with the camera on),
// each find leaves one line of text, the thing and where it was. Never the picture. Kept 30 days, at most 60 lines,
// in ~/Jarvis/Data/sightings.json; turning the setting off forgets them all.
export const SIGHT_KEEP_MS = 30 * 24 * 3600_000;
export const SIGHT_MAX = 60;
export const MEMORY_OFF = 'Camera memory is off, so nothing about where things were is kept. Tell the user they can turn on "Remember where things are" on the Camera & hands page of the Jarvis panel (with the camera on); then look through the camera instead.';
const FILLER = new Set(['my', 'the', 'a', 'an', 'our', 'his', 'her', 'their', 'your', 'of', 'pair', 'set', 'some']);
/** The words that name a thing, without "my", "the" and plurals: "My car keys" → ["car", "key"]. */
export function thingWords(s) {
  return String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
    .filter((w) => w && !FILLER.has(w)).map((w) => (w.length > 3 && w.endsWith('es') && /(ss|sh|ch|x)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}
/** Same thing? Every word of the shorter name is in the longer one: "keys" matches "car keys", "glasses" "glass". */
export function sameThing(a, b) {
  const x = thingWords(a), y = thingWords(b);
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w) => long.includes(w));
}

/** The sightings: { add({thing, where}), find(thing) → newest first, last(thing), clear(), list() }. io: { read, write }
 *  of the file's text (tests pass a fake). */
export function createSightings({ io, now = () => Date.now(), keepMs = SIGHT_KEEP_MS, max = SIGHT_MAX }) {
  let list = null;
  const fresh = (l) => l.filter((s) => s && typeof s.thing === 'string' && typeof s.where === 'string' && Number.isFinite(s.at) && now() - s.at < keepMs);
  async function load() {
    if (list) return list;
    try { const j = JSON.parse(await io.read()); list = fresh(Array.isArray(j?.sightings) ? j.sightings : []); } catch { list = []; }
    return list;
  }
  const save = () => io.write(JSON.stringify({ sightings: list }, null, 1));
  return {
    async add({ thing, where }) {
      const t = String(thing ?? '').trim().slice(0, 80), w = String(where ?? '').trim().slice(0, 160);
      if (!thingWords(t).length || !w) throw new Error('Say what the thing is and where it was.');
      const l = await load();
      list = [...fresh(l).filter((s) => !sameThing(s.thing, t)), { thing: t, where: w, at: now() }].slice(-max);
      await save();
      return list[list.length - 1];
    },
    async find(thing) { return fresh(await load()).filter((s) => sameThing(s.thing, thing)).sort((a, b) => b.at - a.at); },
    async last(thing) { return (await this.find(thing))[0] ?? null; },
    async list() { return fresh(await load()).sort((a, b) => b.at - a.at); },
    async clear() { list = []; await save(); },
  };
}
