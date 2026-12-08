// What Alfred is doing and has done, in plain words, for the panel: "Reading notes.md" while a tool runs,
// then "Read notes.md" in the recent list. Only names a file, app or site,
// never a path, a command or what was typed.
// Either slash, whatever the OS: a Windows path must never show in full on a Mac, or the other way round.
const base = (p) => String(p ?? '').split(/[\\/]+/).filter(Boolean).at(-1) || 'a folder';
const host = (u) => { try { return new URL(String(u)).hostname.replace(/^www\./, ''); } catch { return 'a page'; } };
const short = (s, n = 28) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const appOf = (t) => { t = String(t ?? '').trim(); return !t || t === 'screen' || t === 'front' || t.startsWith('window:') ? '' : short(t, 20); };

// [while it runs, once it's done] for a tool call; null for the ones that aren't worth a line.
export function describe(name, args = {}) {
  switch (name) {
    case 'take_screenshot': { const a = appOf(args.target); return a ? [`Looking at ${a}`, `Looked at ${a}`] : ['Looking at your screen', 'Looked at your screen']; }
    case 'list_windows': return ['Checking your windows', 'Checked your windows'];
    case 'read_window': { const a = appOf(args.target); return a ? [`Reading ${a}`, `Read ${a}`] : ['Reading a window', 'Read a window']; }
    case 'act_in_app': { const a = appOf(args.target); return a ? [`Working in ${a}`, `Worked in ${a}`] : ['Working in an app', 'Worked in an app']; }
    case 'draw': return (args.beats ?? []).length ? ['Drawing on your screen', 'Drew on your screen'] : ['Changing the drawing', 'Changed the drawing'];
    case 'look_through_camera': {
      const t = String(args.find ?? '').slice(0, 40);
      if (args.purpose === 'read') return [`Reading ${t || 'what you held up'}`, `Read ${t || 'what you held up'}`];
      if (args.purpose === 'save') return [`Saving ${t || 'what the camera sees'} to your notes`, `Saved ${t || 'what the camera saw'} to your notes`];
      if (args.purpose === 'what') return [`Looking at ${t || 'what you held up'}`, `Looked at ${t || 'what you held up'}`];
      return t ? [`Looking for ${t}`, `Looked for ${t}`] : ['Looking through the camera', 'Looked through the camera'];
    }
    case 'camera_memory': { const t = String(args.thing ?? 'it').slice(0, 40); return args.seen_where ? [`Noting where ${t} is`, `Noted where ${t} is`] : [`Remembering where ${t} was`, `Remembered where ${t} was`]; }
    case 'live_captions': return ['Switching captions', 'Switched captions'];
    case 'screen_text': return ['Reading the screen', 'Read the screen'];
    case 'read_aloud': return ['Getting it to read', 'Got it to read'];
    case 'screen_record': return ['Switching the recorder', 'Switched the recorder'];
    case 'alarm': return ['Setting the alarm', 'Set the alarm'];
    case 'timer': return ['Setting a timer', 'Set a timer'];
    case 'habit': return ['Checking habits', 'Checked habits'];
    case 'sleep_timer': return ['Setting the sleep timer', 'Set the sleep timer'];
    case 'background_sound': return ['Changing the sounds', 'Changed the sounds'];
    case 'birthdays': return ['Checking birthdays', 'Checked birthdays'];
    case 'disk_cleanup': return ['Looking for space', 'Looked for space'];
    case 'network_check': return ['Checking the internet', 'Checked the internet'];
    case 'bluetooth': return ['Checking Bluetooth', 'Checked Bluetooth'];
    case 'show_qr': return ['Making a QR code', 'Showed a QR code'];
    case 'make_password': return ['Making a password', 'Made a password'];
    case 'news': return ['Getting the news', 'Got the news'];
    case 'sports': return ['Getting scores', 'Got scores'];
    case 'weather_alerts': return ['Checking the weather', 'Checked the weather'];
    case 'expenses': return ['Checking spending', 'Checked spending'];
    case 'language_practice': return ['Setting up practice', 'Set up practice'];
    case 'story_mode': return ['Setting up the story', 'Set up the story'];
    case 'dictation': return ['Switching dictation', 'Switched dictation'];
    case 'homework_mode': return ['Switching homework mode', 'Switched homework mode'];
    case 'flashcards': return String(args.action) === 'make' ? ['Making flashcards', 'Made flashcards'] : ['Getting a flashcard', 'Got a flashcard'];
    case 'focus_stats': return ['Adding up your focus', 'Added up your focus'];
    case 'app_updates': return String(args.action) === 'update' ? ['Updating your apps', 'Updated your apps'] : ['Checking for app updates', 'Checked for app updates'];
    case 'pet': return String(args.action) === 'feed' ? ['Having a snack', 'Had a snack'] : ['Checking on the pet', 'Checked on the pet'];
    case 'avatar_look': return ['Changing my look', 'Changed my look'];
    case 'calendar': return ['Checking your calendar', 'Checked your calendar'];
    case 'email': return String(args.action) === 'draft' ? ['Writing a draft', 'Saved a draft'] : ['Checking your email', 'Checked your email'];
    case 'pc_doctor': return ['Checking your computer', 'Checked your computer'];
    case 'voice_id': return String(args.action) === 'learn' ? ['Getting ready to learn a voice', 'Learning a voice'] : ['Checking voices', 'Checked voices'];
    case 'project_memory': return String(args.action) === 'note' ? ['Noting it for the project', 'Noted it for the project'] : ['Checking project notes', 'Checked project notes'];
    case 'hand_tracking': { const a = String(args.action ?? ''); const m = { start: ['Starting hand tracking', 'Started hand tracking'], stop: ['Stopping hand tracking', 'Stopped hand tracking'], tidy: ['Cleaning up your drawing', 'Cleaned up your drawing'], describe: ['Looking at your drawing', 'Looked at your drawing'], save: ['Saving your drawing', 'Saved your drawing'], add: [`Adding a ${String(args.shape ?? 'shape').slice(0, 12)}`, `Added a ${String(args.shape ?? 'shape').slice(0, 12)}`], make3d: ['Turning your drawing 3D', 'Turned your drawing 3D'], save_pdf: ['Saving your pages as a PDF', 'Saved your pages as a PDF'], save3d: ['Saving your 3D model', 'Saved your 3D model'], point_look: ['Looking where you point', 'Looked where you point'], type: ['Typing your writing', 'Typed your writing'], totext: ['Turning your writing into text', 'Turned your writing into text'], practice: ['Starting the practice', 'Started the practice'], calibrate: ['Fitting to your reach', 'Fitting to your reach'], learn_pinch: ['Learning your pinch', 'Learning your pinch'], tester: ['Opening the gesture tester', 'Opened the gesture tester'], feel: ['Changing how hands feel', 'Changed how hands feel'], physics: ['Switching physics', 'Switched physics'] }[a]; return m ?? ['Changing your drawing', 'Changed your drawing']; }
    case 'health_check': return ['Checking everything', 'Checked everything'];
    case 'play_game': return [`Playing ${{ coin: 'heads or tails', dice: 'dice', number: 'a number game', pick: 'pick one', rps: 'rock paper scissors' }[args.game] ?? 'a game'}`, `Played ${{ coin: 'heads or tails', dice: 'dice', number: 'a number game', pick: 'pick one', rps: 'rock paper scissors' }[args.game] ?? 'a game'}`];
    case 'quiz': return args.action === 'start' ? [`Starting a quiz${args.topic ? ` on ${short(args.topic)}` : ''}`, 'Started a quiz'] : ['Keeping score', 'Kept score'];
    case 'chess': return /^\s*terminal\s*$/i.test(String(args.command ?? '')) ? ['Opening chess in a terminal', 'Opened chess in a terminal'] : ['Playing chess', 'Played chess'];
    case 'drawing_game': return args.action === 'challenge' ? ['Picking a word to draw', 'Picked a word to draw'] : ['Looking at your drawing', 'Looked at your drawing'];
    case 'avatar_outfit': return args.outfit === 'none' ? ['Changing back', 'Changed back'] : ['Dressing up', 'Dressed up'];
    case 'ambient_mode': return [args.on ? 'Turning on ambient mode' : 'Turning off ambient mode', args.on ? 'Ambient mode on' : 'Ambient mode off'];
    case 'settings_backup': return args.action === 'restore' ? ['Restoring your settings', 'Restored your settings'] : ['Backing up your settings', 'Backed up your settings'];
    case 'music_control': return args.action === 'play' && args.query ? [`Finding ${short(args.query)}`, `Found ${short(args.query)}`] : ['Controlling the music', 'Controlled the music'];
    case 'set_wake_word': return ['Changing the wake word', 'Changed the wake word'];
    case 'misheard_words': return args.action === 'list' ? ['Checking misheard words', 'Checked misheard words'] : ['Fixing a misheard word', 'Fixed a misheard word'];
    case 'whisper_mode': return [args.mode === 'off' ? 'Speaking up again' : 'Whispering', args.mode === 'off' ? 'Speaking up again' : 'Whisper mode on'];
    case 'translate_mode': return [/^off$/i.test(args.to ?? '') ? 'Stopping translation' : `Translating into ${short(String(args.to ?? ''))}`, /^off$/i.test(args.to ?? '') ? 'Stopped translating' : 'Translation on'];
    case 'meeting_notes': return args.action === 'start' ? ['Starting meeting notes', 'Recording the meeting'] : args.action === 'stop' ? ['Stopping meeting notes', 'Saved the meeting notes'] : args.action === 'summary' ? ['Saving the summary', 'Saved the summary'] : ['Checking the meeting notes', 'Checked the meeting notes'];
    case 'gesture_shortcuts': return args.action === 'list' ? ['Checking your gestures', 'Checked your gestures'] : ['Setting a gesture', 'Set a gesture'];
    case 'screen_time': return ['Looking at your screen time', 'Looked at your screen time'];
    case 'remind_when': return args.action === 'add' ? ['Setting a reminder', 'Set a reminder'] : ['Looking at your reminders', 'Looked at your reminders'];
    case 'clipboard_history': return args.action === 'copy' ? ['Copying it back', 'Copied it back'] : ['Looking at what you copied', 'Looked at what you copied'];
    case 'tidy_folder': return args.action === 'undo' ? ['Undoing the tidy', 'Undid the tidy'] : [`Tidying ${short(base(args.folder ?? 'Downloads'))}`, `Tidied ${short(base(args.folder ?? 'Downloads'))}`];
    case 'phone_alert': return args.kind === 'message' ? ['Messaging your phone', 'Messaged your phone'] : ['Setting a phone alert', 'Set a phone alert'];
    case 'send_to_phone': return [`Sending ${short(base(args.path))} to your phone`, `Sent ${short(base(args.path))} to your phone`];
    case 'save_photo': return [`Saving a camera picture as ${short(base(args.path))}`, `Saved a camera picture as ${short(base(args.path))}`];
    case 'see_photo': return args.url ? [`Looking at a picture on ${host(args.url)}`, `Looked at a picture on ${host(args.url)}`] : ['Looking at a picture', 'Looked at a picture'];
    case 'read_file': return [`Reading ${short(base(args.path))}`, `Read ${short(base(args.path))}`];
    case 'list_files': return [`Looking in ${short(base(args.dir))}`, `Looked in ${short(base(args.dir))}`];
    case 'search_files': return ['Searching your files', 'Searched your files'];
    case 'write_file': return [`Saving ${short(base(args.path))}`, `Saved ${short(base(args.path))}`];
    case 'run_command': return ['Running a command', 'Ran a command'];
    case 'web_fetch': return [`Opening ${host(args.url)}`, `Read ${host(args.url)}`];
    case 'web_search': return ['Searching the web', 'Searched the web'];
    case 'remember_commitment': return ['Adding a reminder', 'Added a reminder'];
    case 'update_commitment': return ['Updating a reminder', 'Updated a reminder'];
    case 'forget_fact': return ['Forgetting it', 'Forgot it'];
    case 'start_focus': return ['Starting a focus block', 'Started a focus block'];
    case 'stop_focus': return ['Ending the focus block', 'Ended the focus block'];
    case 'snooze_reminder': return ['Snoozing a reminder', 'Snoozed a reminder'];
    case 'use_skill': return [`Following ${short(args.name)}`, `Followed ${short(args.name)}`];
    case 'save_skill': return [`Learning ${short(args.name)}`, `Learned: ${short(args.name)}`];
    case 'forget_skill': return ['Forgetting a skill', 'Forgot a skill'];
    case 'add_connection': return args.name ? [`Connecting ${short(args.name)}`, `Connected ${short(args.name)}`] : ['Checking connections', 'Checked connections'];
    case 'remove_connection': return [`Removing ${short(args.name)}`, `Removed ${short(args.name)}`];
    case 'connection_tools': return [`Checking ${short(args.server)}`, `Checked ${short(args.server)}`];
    case 'use_connection': return [`Using ${short(args.server)}`, `Used ${short(args.server)}`];
    case 'schedule_job': return [`Scheduling ${short(args.title)}`, `Scheduled ${short(args.title)}`];
    case 'update_job': return args.action === 'run_now' ? ['Starting a job', 'Started a job'] : ['Updating a job', 'Updated a job'];
    case 'open': {
      const t = String(args.target ?? '');
      const what = /^https?:\/\//i.test(t) ? host(t) : short(base(t));
      return [`Opening ${what}`, `Opened ${what}`];
    }
    default: return null;
  }
}

// The recent list: newest first, at most `max` lines. A failed tool says so. With keep() false nothing is added
// (the Recent activity switch, #171); tools are still tracked, for doing() and stopped().
export function createActivity({ max = 12, now = () => Date.now(), keep = () => true } = {}) {
  const recent = [];
  const running = new Map();
  const add = (kind, text) => { if (!keep()) return; recent.unshift({ at: now(), kind, text }); recent.length = Math.min(recent.length, max); };
  return {
    recent,
    clear() { recent.length = 0; },
    asked(text) { add('ask', short(text, 80)); },
    // A drawing handed part of the work on: said in the list like anything else it did.
    handoff(task) { add('did', `Handed off: ${short(task, 60)}`); },
    // A skill the learning pass kept, so nothing is learned silently.
    learned(name, updated = false) { add('did', `${updated ? 'Improved' : 'Learned'}: ${short(name, 60)}`); },
    // A fact kept from their feedback ("that's wrong, use Firefox"), shown so they can undo it on the Memory page.
    noted(fact) { add('did', `Noted: ${short(fact, 60)}`); },
    // Every tool is tracked, even ones with no line, so stopped() can say which never finished.
    start(id, name, args) { const d = describe(name, args); running.set(id, d); return d?.[0] ?? null; },
    end(id, isError) { const d = running.get(id); running.delete(id); if (d) add(isError ? 'bad' : 'did', isError ? `Couldn't finish: ${d[1].charAt(0).toLowerCase()}${d[1].slice(1)}` : d[1]); },
    // What it's doing right now (the newest tool still running), or null.
    doing() { return [...running.values()].filter(Boolean).at(-1)?.[0] ?? null; },
    // The request ended: the ids of tools that never reported back (it was cancelled mid-call).
    stopped() { const left = [...running.keys()]; running.clear(); return left; },
  };
}
