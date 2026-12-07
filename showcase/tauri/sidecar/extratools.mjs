// More tools (tools.mjs spreads these in): live captions, text on the screen (read, copy, translate), reading aloud,
// the screen recorder, the day (alarms, timers, habits, a sleep timer, background sounds, birthdays), the computer
// (disk cleanup, the network, Bluetooth), QR codes and passwords, information (news, sports, rain), receipts, and
// practice (a language buddy, story mode). Each does its work through `kit` (sidekick.mjs).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { makePassword } from './daily.mjs';

export function extraTools({ kit, hands, copy, confirm, allowActions, actionsOff, userName }) {
  const need = (k, what) => { if (!kit[k]) throw new Error(`${what} isn't available on this computer.`); return kit[k]; };
  // Text read off the screen by Windows' own OCR (the hands helper): the window in front, the whole screen, or an
  // area they drag a box around.
  async function screenText(where) {
    if (where === 'area') {
      const file = path.join(os.tmpdir(), `jarvis-area-${Date.now()}.png`);
      try {
        const sel = await hands('select', file);
        if (!sel?.ok) return { cancelled: true, lines: [] };
        const r = await hands('ocr-file', file);
        return { lines: r?.lines ?? [] };
      } finally { fs.unlink(file).catch(() => {}); }
    }
    const r = await hands('ocr-text', where === 'screen' ? 'screen' : 'front');
    return { lines: r?.lines ?? [] };
  }
  const joined = (lines) => lines.map((l) => l.text).join('\n').trim();
  return [
    {
      name: 'live_captions',
      description: 'Live captions (Windows, with voice control on): subtitles on screen for whatever the computer is playing (videos, calls, streams), worked out on this computer by the speech model. action on, off.',
      parameters: z.object({ action: z.enum(['on', 'off']) }),
      execute: async ({ action }) => need('captions', 'Live captions')(action === 'on'),
    },
    {
      name: 'screen_text',
      description: 'Reads the words on the screen with Windows\' own text recognition (on this computer): where front (the window in front), screen, or area (they drag a box around what they want: a picture, a video frame, a game, a PDF). action read (the text comes back to you), copy (put it on their clipboard, for "copy the text from this picture"), translate (the text comes back for you to translate into lang and show in your reply).',
      parameters: z.object({ action: z.enum(['read', 'copy', 'translate']), where: z.enum(['front', 'screen', 'area']).optional(), lang: z.string().max(30).optional() }),
      execute: async ({ action, where = 'front', lang }) => {
        const r = await screenText(where);
        if (r.cancelled) return 'They cancelled the selection.';
        const text = joined(r.lines);
        if (!text) return 'No words were found there.';
        if (action === 'copy') { await copy(text); return `Copied ${text.length} characters to their clipboard. First words: "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`; }
        if (action === 'translate') return `The text on screen (translate it into ${lang || 'English'}, keeping its lines, and show it in your reply):\n${text.slice(0, 6000)}`;
        return `The text on screen:\n${text.slice(0, 8000)}`;
      },
    },
    {
      name: 'read_aloud',
      description: 'Reads something out loud, in full, in your voice: source clipboard (what they copied), window (the text of the window in front), file (path: a text or Markdown file), or text; next carries on with the next part of something long. Use it for "read this to me", "read this article".',
      parameters: z.object({ source: z.enum(['clipboard', 'window', 'file', 'text', 'next']), path: z.string().max(400).optional(), text: z.string().max(20000).optional() }),
      execute: async ({ source, path: p, text }) => need('readAloud', 'Reading aloud')(source, { path: p, text, screenText }),
    },
    {
      name: 'screen_record',
      description: 'Records the screen (Windows Game Bar): action start or stop. The video is saved in their Videos › Captures folder; Game Bar\'s own settings decide whether their microphone is recorded. The first time, Windows may ask to turn Game Bar on.',
      parameters: z.object({ action: z.enum(['start', 'stop']) }),
      execute: async ({ action }) => need('recorder', 'The screen recorder')(action),
    },
    {
      name: 'alarm',
      description: 'Alarms that ring loudly (with a message on screen) at a time: action set (time like "7:30am", label, days: "weekdays", "every day", "mon,wed" or leave out for once), list, cancel (which: its id, words in its label, or "all"), snooze (minutes, default 9; when one is ringing), stop (the one ringing). "Wake me at 7" is an alarm; a nudge to do something is remember_commitment.',
      parameters: z.object({ action: z.enum(['set', 'list', 'cancel', 'snooze', 'stop']), time: z.string().max(20).optional(), label: z.string().max(60).optional(), days: z.string().max(40).optional(), which: z.string().max(40).optional(), minutes: z.number().optional() }),
      execute: async (a) => need('alarms', 'Alarms')(a),
    },
    {
      name: 'timer',
      description: 'Named countdown timers shown on screen, several at once ("pasta 10 minutes, oven 25"): action start (name, duration like "10 minutes", "1h 30m", "90 seconds"), list, cancel (name, or "all"). When one finishes there is a chime and you say so.',
      parameters: z.object({ action: z.enum(['start', 'list', 'cancel']), name: z.string().max(30).optional(), duration: z.string().max(30).optional() }),
      execute: async (a) => need('timers', 'Timers')(a),
    },
    {
      name: 'habit',
      description: 'Habits they want to keep (drink water, stretch, read): action add (name, target: times a day, every: minutes between reminders, 0 for none), log (name, count: done it once by default), status (today and streaks), remove (name). Reminders come between 9:00 and 21:00 until the day\'s target is met.',
      parameters: z.object({ action: z.enum(['add', 'log', 'status', 'remove']), name: z.string().max(40).optional(), target: z.number().optional(), every: z.number().optional(), count: z.number().optional() }),
      execute: async (a) => need('habits', 'Habits')(a),
    },
    {
      name: 'sleep_timer',
      description: 'A sleep timer for music or videos: after minutes, the volume fades down and playback pauses. minutes 0 cancels it.',
      parameters: z.object({ minutes: z.number() }),
      execute: async ({ minutes }) => need('sleepTimer', 'The sleep timer')(minutes),
    },
    {
      name: 'background_sound',
      description: 'Background sounds for focus or sleep, made on this computer: sound rain, white, pink, brown (deep) noise, ocean, cafe, fire, or off. volume 0.05 to 1 (0.35 by default).',
      parameters: z.object({ sound: z.enum(['rain', 'white', 'pink', 'brown', 'ocean', 'cafe', 'fire', 'off']), volume: z.number().optional() }),
      execute: async ({ sound, volume }) => need('ambience', 'Background sounds')(sound, volume),
    },
    {
      name: 'birthdays',
      description: 'Birthdays to remember: action add (name, date like "14 March"), list, remove (name). On the day (and the day before) you mention it, and their phone gets a line too.',
      parameters: z.object({ action: z.enum(['add', 'list', 'remove']), name: z.string().max(40).optional(), date: z.string().max(30).optional() }),
      execute: async (a) => need('birthdays', 'Birthdays')(a),
    },
    {
      name: 'disk_cleanup',
      description: 'Frees disk space: action scan (the biggest files in their folders, copies of the same file, and old temp files; numbered), recycle (paths: files from the scan to move to the Recycle Bin, so they can be restored; asks first), clear_temp (opens the temporary-files cleanup in Windows settings, where they tick what to remove). Never suggest removing something you don\'t know is safe to lose: offer, and let them pick.',
      parameters: z.object({ action: z.enum(['scan', 'recycle', 'clear_temp']), paths: z.array(z.string().max(500)).max(50).optional() }),
      execute: async ({ action, paths }, ctx) => {
        const k = need('disk', 'Disk cleanup');
        if (action === 'scan') return k.scan();
        if (!allowActions()) throw new Error(actionsOff);
        if (action === 'recycle') { if (!paths?.length) return 'Say which files (paths from the scan).'; if (!(await confirm(`Move ${paths.length} file${paths.length === 1 ? '' : 's'} to the Recycle Bin?`, ctx))) return `${userName} said no.`; return k.recycle(paths); }
        return k.clearTemp();
      },
    },
    {
      name: 'network_check',
      description: 'Checks the internet connection when it is slow or dropping: action check (a download speed test, the lag, and the Wi-Fi signal, with findings and fixes), flush_dns (clears Windows\' DNS cache, a common fix when sites won\'t load; asks first).',
      parameters: z.object({ action: z.enum(['check', 'flush_dns']) }),
      execute: async ({ action }, ctx) => {
        const k = need('network', 'The network check');
        if (action === 'check') return k.check();
        if (!(await confirm('Clear the DNS cache?', ctx))) return `${userName} said no.`;
        return k.flushDns();
      },
    },
    {
      name: 'bluetooth',
      description: 'Bluetooth (Windows): action status (on or off, and the paired devices), on, off, connect (opens Windows\' quick connect panel listing nearby audio devices, for "connect my headphones": pairing and connecting happen with one click there).',
      parameters: z.object({ action: z.enum(['status', 'on', 'off', 'connect']) }),
      execute: async ({ action }) => need('bluetooth', 'Bluetooth control')(action),
    },
    {
      name: 'show_qr',
      description: 'Shows a QR code on the screen for their phone\'s camera to scan: text (a web address, a Wi-Fi login as WIFI:S:name;T:WPA;P:password;;, or any short text, 200 characters at most), label (a few words under it). For a file, use send_to_phone instead.',
      parameters: z.object({ text: z.string().max(200), label: z.string().max(60).optional() }),
      execute: async ({ text, label }) => need('qr', 'QR codes')(text, label),
    },
    {
      name: 'make_password',
      description: 'Makes a strong random password on this computer and copies it to their clipboard (it is never shown to you or written anywhere): length (12 to 64, 20 by default), words (3 to 12 for an easy-to-type passphrase instead), symbols (false for sites that refuse them).',
      parameters: z.object({ length: z.number().optional(), words: z.number().optional(), symbols: z.boolean().optional() }),
      execute: async ({ length = 20, words = 0, symbols = true }) => {
        const pw = makePassword({ length, words, symbols });
        await copy(pw);
        kit.forgetClip?.(pw);
        return `Made a ${words ? `${words}-word passphrase` : `${pw.length}-character password`} and copied it to their clipboard. It isn't shown here: they paste it where they need it and save it in their password manager.`;
      },
    },
    {
      name: 'news',
      description: 'Their news topics: action set (topics: up to 6, like "AI", "Arsenal", "space"), show (the topics), brief (a short news round-up now: one web_search per topic, then one or two sentences each). The morning briefing includes them too.',
      parameters: z.object({ action: z.enum(['set', 'show', 'brief']), topics: z.array(z.string().max(40)).max(6).optional() }),
      execute: async (a) => need('news', 'News')(a),
    },
    {
      name: 'sports',
      description: `Live sports scores (ESPN's scoreboards): action scores (league: one of nfl, nba, wnba, mlb, nhl, premier league, la liga, bundesliga, serie a, ligue 1, mls, champions league, college football, college basketball; team: to pick out one), follow (league and team: a word to them when a game starts, the score changes, and it ends), unfollow (team), following.`,
      parameters: z.object({ action: z.enum(['scores', 'follow', 'unfollow', 'following']), league: z.string().max(30).optional(), team: z.string().max(40).optional() }),
      execute: async (a) => need('sports', 'Sports scores')(a),
    },
    {
      name: 'weather_alerts',
      description: 'Rain alerts: action on (city: where they are), off, or check (rain in the next hour?). When on, you hear about rain about 20 minutes before it starts (Open-Meteo), checked every 15 minutes.',
      parameters: z.object({ action: z.enum(['on', 'off', 'check']), city: z.string().max(60).optional() }),
      execute: async (a) => need('weather', 'Weather alerts')(a),
    },
    {
      name: 'expenses',
      description: 'Spending from receipts: when they show a receipt (a photo, the camera, a photo from the phone), read the shop, date, total, currency and category (food, groceries, transport, shopping, bills, fun, health, other) and call action add. Also summary (month like "2026-12", this month by default) and remove (id).',
      parameters: z.object({ action: z.enum(['add', 'summary', 'remove']), shop: z.string().max(60).optional(), total: z.union([z.number(), z.string().max(20)]).optional(), date: z.string().max(30).optional(), currency: z.string().max(4).optional(), category: z.string().max(20).optional(), note: z.string().max(120).optional(), month: z.string().max(7).optional(), id: z.number().optional() }),
      execute: async (a) => need('expenses', 'Expenses')(a),
    },
    {
      name: 'language_practice',
      description: 'A language buddy: action start (language, level: beginner, intermediate or advanced) and from then on you chat with them in that language at their level, gently correcting mistakes; stop ends it. Best with a live conversation ("let\'s talk").',
      parameters: z.object({ action: z.enum(['start', 'stop']), language: z.string().max(30).optional(), level: z.enum(['beginner', 'intermediate', 'advanced']).optional() }),
      execute: async (a) => need('practice', 'Language practice')(a),
    },
    {
      name: 'story_mode',
      description: 'Interactive stories: action start (genre: fantasy, sci-fi, mystery, horror, adventure, comedy or anything they ask) and you tell a story in short parts, each ending with two or three choices for them; stop ends it.',
      parameters: z.object({ action: z.enum(['start', 'stop']), genre: z.string().max(40).optional() }),
      execute: async (a) => need('story', 'Story mode')(a),
    },
  ];
}
