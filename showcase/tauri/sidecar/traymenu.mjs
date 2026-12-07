// The tray (menu bar) icon's right-click menu, as the items main.rs builds it from. Grouped by what it's opened for:
// asking first, then the panel and the update, then housekeeping (diagnostics, quit) at the bottom where macOS puts it.
// Stop is there only while something is running (a greyed Stop sat in the menu almost all the time).
// look: the look's name (JARVIS…); loggingIn: the provider being signed in to; model: the model's name, or null;
// keys: the hotkeys (null when the system can't register them); mac: show the ⌘, and ⌘Q key equivalents.
// air: hand tracking's state ({ enabled, on }) for the Quick submenu; pages: the panel's pages for Settings.
export const SETTINGS_PAGES = [['camera', 'Camera & Hands'], ['phone', 'Phone'], ['model', 'Model'], ['speaking', 'Speaking'], ['listening', 'Listening'], ['appearance', 'Appearance'], ['abilities', 'Abilities & Routines'], ['memory', 'Memory'], ['general', 'General']];
export function menuItems({ look, busy = false, loggingIn = null, model = null, snap = false, keys = null, update = {}, diagnosing = false, mac = false, air = null, dictating = null, ringing = false }) {
  const status = busy ? `${look} is working…` : loggingIn ? `Signing in to ${loggingIn}…` : model ? `${look} is ready · ${model}` : 'Not signed in';
  const v = update.available;
  const updateLabel = update.page ? `Get Jarvis ${v}…` : update.installing ? `Updating to ${v}…` : `Update to ${v} and Restart`;
  return [
    { id: 'status', label: status, enabled: false },
    { sep: true },
    { id: 'ask', label: `Ask ${look}…`, enabled: !busy },
    ...(snap ? [{ id: 'snap', label: 'Ask About an Area…', ...(keys ? { accel: keys.snap } : {}) }] : []),
    { id: 'show', label: `Show ${look}`, ...(keys ? { accel: keys.summon } : {}) },
    ...(busy ? [{ id: 'stop', label: 'Stop' }] : []),
    ...(ringing ? [{ id: 'ringstop', label: 'Stop Ringing (Found It)' }] : []),
    { sep: true },
    // The common things, one click away (each also on the panel's Home page as a tile).
    { id: 'quick', label: 'Quick', items: [
      ...(air?.enabled ? [
        { id: 'airstart', label: air.on ? 'Stop Hand Tracking' : 'Start Hand Tracking' },
        { id: 'airmode_drums', label: 'Air Drums' },
        { id: 'airmode_piano', label: 'Air Piano' },
        { id: 'airmode_draw', label: 'Draw in the Air' },
        { id: 'airmode_fruit', label: 'Fruit Slicer' },
        { id: 'airpractice', label: 'Hand Practice' },
        { sep: true },
      ] : [{ id: 'page_camera', label: 'Set Up Hand Tracking…' }, { sep: true }]),
      ...(dictating != null ? [{ id: 'dictate', label: dictating ? 'Stop Dictation' : 'Start Dictation' }] : []),
      { id: 'recapnow', label: 'Recap My Day' },
      { id: 'quickshot', label: 'Take a Screenshot' },
      { id: 'healthcheck', label: 'Health Check' },
    ] },
    { id: 'settings', label: 'Settings', items: SETTINGS_PAGES.map(([id, label]) => ({ id: `page_${id}`, label: `${label}…` })) },
    { id: 'panel', label: 'Open Panel…', ...(mac ? { accel: 'CmdOrCtrl+,' } : {}) },
    ...(v ? [{ id: 'install_update', label: updateLabel, enabled: !update.installing }] : []),
    { sep: true },
    { id: 'diagnostics', label: 'Save Diagnostics…', enabled: !diagnosing },
    { id: 'quit', label: 'Quit Jarvis', ...(mac ? { accel: 'CmdOrCtrl+Q' } : {}) },
  ];
}
