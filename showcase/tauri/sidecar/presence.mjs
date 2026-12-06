// Watching while they work: the overlay (showcase/jarvis/presence.js) reads a small camera picture on this computer
// and says when they step away, come back, have been slumped or leaning in for minutes, or have worked a long time
// without a break. This side does what they chose: pause what's playing (and resume it after) or lock the computer
// when they leave, and say a short nudge for posture and breaks. Needs "Use the camera" and "Watch while I work"
// (General page; both off by default).
import { cameraError } from './camera.mjs';
import { airError } from './air.mjs';

export const AWAY_ACTIONS = ['none', 'pause', 'lock'];
export const BREAK_MINUTES = [0, 30, 60, 90, 120];
export const PRESENCE_DEFAULTS = { awayAction: 'pause', posture: true, breakMin: 60 };

/** The settings, cleaned: what to do when they leave, posture nudges on or off, break reminders every N minutes. */
export function presenceSettings(config = {}) {
  return {
    awayAction: AWAY_ACTIONS.includes(config.awayAction) ? config.awayAction : PRESENCE_DEFAULTS.awayAction,
    posture: config.posture !== false,
    breakMin: BREAK_MINUTES.includes(config.breakMin) ? config.breakMin : PRESENCE_DEFAULTS.breakMin,
  };
}

/**
 * ui: to the overlay. say(text, mood): Jarvis speaks. press(key): a key from the shell's list ('lock').
 * media(verb): media.mjs. settings(): presenceSettings(config). device(): the chosen camera.
 */
export function createPresence({ ui, say, press, media, settings, device = () => null, log = () => {} }) {
  let on = false, paused = false;
  return {
    get on() { return on; },
    start() {
      const s = settings(), dev = device();
      on = true;
      ui({ kind: 'presence', on: true, posture: s.posture, breakMin: s.breakMin, awayMin: 1, ...(dev ? { device: dev } : {}) });
    },
    stop() { if (on) ui({ kind: 'presence', on: false }); on = false; paused = false; },
    /** One event from the page. Returns what was done, for the log and the tests. */
    async event(m) {
      const s = settings();
      switch (m?.event) {
        case 'away': {
          if (s.awayAction === 'lock') { const r = await press('lock'); log('presence_away', { action: 'lock', ok: !!r?.ok }); return 'locked'; }
          if (s.awayAction === 'pause') { const r = await media('pause'); paused = r === 'paused'; log('presence_away', { action: 'pause', result: r }); return paused ? 'paused' : 'nothing playing'; }
          return 'nothing';
        }
        case 'back': {
          const long = (m.awayFor ?? 0) >= 120_000;
          let resumed = false;
          if (paused) { paused = false; resumed = (await media('play')) === 'played'; }
          if (long || resumed) say(resumed ? 'Welcome back. Playing your music again.' : 'Welcome back.', 'happy');
          return resumed ? 'resumed' : long ? 'greeted' : 'quiet';
        }
        case 'slouch':
          if (!s.posture) return 'off';
          say('Quick posture check: sit back and straighten up. You have been leaning in for a few minutes.', 'concerned');
          return 'nudged';
        case 'break':
          if (!s.breakMin) return 'off';
          say(`You've been at it for ${m.minutes >= 90 ? `${Math.round(m.minutes / 6) / 10} hours` : `${m.minutes} minutes`}. Time for a short break: stand up, stretch, and look at something far away.`, 'happy');
          return 'reminded';
        case 'error':
          on = false;
          say(`I can't watch while you work: ${m.error === 'model' || m.error === 'load' ? airError(m.error) : cameraError(m.error)}`, 'concerned');
          return 'error';
        default: return 'unknown';
      }
    },
  };
}
