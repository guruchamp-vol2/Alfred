// The computer itself, for the phone link and the chat: the clipboard, power (sleep, restart, shut down, keep
// awake), the battery, which apps are running, finished downloads, and alerts that watch them. Every command here is
// a fixed program with fixed arguments: text from the phone only ever goes in through stdin (the clipboard), never
// into a command line.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];

/** Runs a program, with optional stdin; resolves { ok, out, error }. */
export function runProgram(cmd, args, { input = null, timeout = 15_000, exec = execFile } = {}) {
  return new Promise((resolve) => {
    const child = exec(cmd, args, { timeout, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      resolve(err ? { ok: false, out: String(stdout ?? ''), error: String(stderr || err.message || err).trim().slice(0, 200) } : { ok: true, out: String(stdout ?? '') });
    });
    if (input != null) { child?.stdin?.end(String(input)); }
  });
}

// ---------------------------------------------------------------- clipboard
export const CLIP_MAX = 4000;
/** The clipboard's text. */
export async function clipGet({ platform = process.platform, run = runProgram } = {}) {
  const r = platform === 'win32' ? await run('powershell.exe', [...PS, 'Get-Clipboard -Raw'])
    : platform === 'darwin' ? await run('pbpaste', [])
    : await run('sh', ['-c', 'wl-paste --no-newline 2>/dev/null || xclip -selection clipboard -o']);
  if (!r.ok) throw new Error("I couldn't read the clipboard.");
  return r.out.replace(/\r?\n$/, '');
}
/** Puts text on the clipboard (through stdin, never the command line). */
export async function clipSet(text, { platform = process.platform, run = runProgram } = {}) {
  const t = String(text ?? '').slice(0, CLIP_MAX);
  const r = platform === 'win32' ? await run('powershell.exe', [...PS, '$t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t'], { input: t })
    : platform === 'darwin' ? await run('pbcopy', [], { input: t })
    : await run('sh', ['-c', 'wl-copy 2>/dev/null || xclip -selection clipboard'], { input: t });
  if (!r.ok) throw new Error("I couldn't set the clipboard.");
  return t.length;
}

// ---------------------------------------------------------------- power
export const POWER_VERBS = ['sleep', 'restart', 'shutdown', 'cancel'];
export const POWER_DELAY = 60; // seconds before a restart or shutdown, so whoever is at the computer can cancel
/** The fixed command for each verb on each system. */
export function powerCommand(verb, platform = process.platform) {
  if (platform === 'win32') return {
    sleep: ['powershell.exe', [...PS, 'Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)']],
    restart: ['shutdown.exe', ['/r', '/t', String(POWER_DELAY), '/c', 'Jarvis: restarting, as asked from your phone. Run "shutdown /a" to cancel.']],
    shutdown: ['shutdown.exe', ['/s', '/t', String(POWER_DELAY), '/c', 'Jarvis: shutting down, as asked from your phone. Run "shutdown /a" to cancel.']],
    cancel: ['shutdown.exe', ['/a']],
  }[verb] ?? null;
  if (platform === 'darwin') return {
    sleep: ['pmset', ['sleepnow']],
    restart: ['osascript', ['-e', 'tell application "System Events" to restart']],
    shutdown: ['osascript', ['-e', 'tell application "System Events" to shut down']],
    cancel: null,
  }[verb] ?? null;
  return {
    sleep: ['systemctl', ['suspend']],
    restart: ['shutdown', ['-r', `+${Math.ceil(POWER_DELAY / 60)}`]],
    shutdown: ['shutdown', ['-h', `+${Math.ceil(POWER_DELAY / 60)}`]],
    cancel: ['shutdown', ['-c']],
  }[verb] ?? null;
}
export async function power(verb, { platform = process.platform, run = runProgram } = {}) {
  if (!POWER_VERBS.includes(verb)) return { ok: false, error: 'unknown' };
  const c = powerCommand(verb, platform);
  if (!c) return { ok: false, error: "that isn't possible on this computer" };
  return run(c[0], c[1]);
}

/** Keeps the computer from sleeping while on (Windows: SetThreadExecutionState in a small helper process; macOS:
 *  caffeinate; Linux: systemd-inhibit). Returns { on(), set(bool) }. */
export function createKeepAwake({ platform = process.platform, spawnImpl = spawn } = {}) {
  let child = null;
  const script = 'Add-Type -Name P -Namespace W -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);\'; while ($true) { [void][W.P]::SetThreadExecutionState(0x80000041); Start-Sleep -Seconds 50 }';
  const cmd = platform === 'win32' ? ['powershell.exe', [...PS, script]]
    : platform === 'darwin' ? ['caffeinate', ['-dims']]
    : ['systemd-inhibit', ['--what=sleep:idle', '--who=Jarvis', '--why=Asked from the phone', 'sleep', 'infinity']];
  return {
    on: () => !!child,
    set(want) {
      if (want && !child) {
        child = spawnImpl(cmd[0], cmd[1], { stdio: 'ignore', windowsHide: true });
        child.on?.('exit', () => { child = null; });
        child.on?.('error', () => { child = null; });
      } else if (!want && child) { try { child.kill(); } catch { /* gone */ } child = null; }
      return !!child;
    },
  };
}

/** Network cards that can wake the computer (Wake-on-LAN needs one, usually wired): name and MAC address. */
export function wakeCards(nets = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(nets ?? {})) {
    const e = (list ?? []).find((x) => !x.internal && x.mac && x.mac !== '00:00:00:00:00:00');
    if (e && !/vmware|virtual|vethernet|hyper-v|loopback|bluetooth|tailscale|zerotier|docker|wsl/i.test(name)) out.push({ name, mac: e.mac.toUpperCase(), ip: (list.find((x) => x.family === 'IPv4' || x.family === 4)?.address) ?? '' });
  }
  return out;
}
export function wakeText(cards) {
  const lines = cards.length ? cards.map((c) => `${c.name}: ${c.mac}${c.ip ? ` (${c.ip})` : ''}`).join('\n') : 'No network card found.';
  return 'To wake this computer from sleep when the phone link can\'t hear you, use a Wake-on-LAN app on your phone (on the same network) with this address:\n'
    + `${lines}\nIt works best over a cable; turn on "Wake on Magic Packet" for the card in Device Manager, and Wake-on-LAN in the BIOS if it's there. `
    + 'A computer that is fully off can\'t be started by a message. Turn on Open at Login (General page) so I start, and tell your phone, whenever it does.';
}

// ---------------------------------------------------------------- battery, apps, downloads
/** { percent, charging } or null when there's no battery. */
export async function battery({ platform = process.platform, run = runProgram, readFile = fs.readFile } = {}) {
  if (platform === 'win32') {
    const r = await run('powershell.exe', [...PS, '$b = Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { "$($b.EstimatedChargeRemaining) $($b.BatteryStatus)" }']);
    const m = /(\d+)\s+(\d+)/.exec(r.out);
    return m ? { percent: Number(m[1]), charging: ['2', '6', '7', '8', '9'].includes(m[2]) } : null;
  }
  if (platform === 'darwin') {
    const r = await run('pmset', ['-g', 'batt']);
    const m = /(\d+)%;\s*(\w+)/.exec(r.out);
    return m ? { percent: Number(m[1]), charging: m[2] !== 'discharging' } : null;
  }
  try {
    const cap = await readFile('/sys/class/power_supply/BAT0/capacity', 'utf8'), st = await readFile('/sys/class/power_supply/BAT0/status', 'utf8').catch(() => '');
    return { percent: Number(cap.trim()), charging: !/discharging/i.test(st) };
  } catch { return null; }
}
/** Names of running programs, lowercased, without .exe. */
export async function running({ platform = process.platform, run = runProgram } = {}) {
  const r = platform === 'win32' ? await run('tasklist.exe', ['/fo', 'csv', '/nh']) : await run('ps', ['-A', '-o', 'comm=']);
  if (!r.ok) return null;
  const names = platform === 'win32' ? [...r.out.matchAll(/^"([^"]+)"/gm)].map((m) => m[1]) : r.out.split(/\r?\n/).map((s) => path.basename(s.trim()));
  return new Set(names.filter(Boolean).map((n) => n.toLowerCase().replace(/\.exe$/, '')));
}
const PARTIAL = /\.(crdownload|part|partial|download|tmp|opdownload)$/i;
/** The finished files in a folder (name → size), and whether anything is still downloading. */
export async function downloads(dir, { readdir = fs.readdir, stat = fs.stat } = {}) {
  const names = await readdir(dir).catch(() => []);
  const files = new Map();
  let busy = false;
  for (const n of names) {
    if (PARTIAL.test(n)) { busy = true; continue; }
    const st = await stat(path.join(dir, n)).catch(() => null);
    if (st?.isFile()) files.set(n, st.size);
  }
  return { files, busy };
}

// ---------------------------------------------------------------- alerts
export const ALERT_KINDS = ['battery', 'charged', 'download', 'app_closed'];
export const MAX_ALERTS = 10;
/**
 * Alerts that watch the computer and send a line to the phone once, then end. check() runs every half minute.
 * sense: { battery(), running(), downloads() } (as above). notify(text). Returns { add, list, clear, check }.
 */
export function createAlerts({ sense, notify, now = () => Date.now(), log = () => {} }) {
  let alerts = [], n = 0;
  const words = (a) => ({ battery: `battery below ${a.value}%`, charged: `battery charged to ${a.value}%`, download: 'downloads finish', app_closed: `${a.value} closes` })[a.kind];
  return {
    /** kind, value (percent, or an app's name). Returns a line for whoever asked. */
    async add(kind, value) {
      if (!ALERT_KINDS.includes(kind)) throw new Error(`Alerts: ${ALERT_KINDS.join(', ')}.`);
      if (alerts.length >= MAX_ALERTS) throw new Error(`There are already ${MAX_ALERTS} alerts. Clear some first.`);
      const a = { id: ++n, kind, at: now() };
      if (kind === 'battery' || kind === 'charged') {
        const v = Math.round(Number(value ?? (kind === 'battery' ? 20 : 100)));
        if (!(v >= 1 && v <= 100)) throw new Error('Give a percent from 1 to 100.');
        a.value = v;
        if (!(await sense.battery())) throw new Error('This computer has no battery.');
      } else if (kind === 'app_closed') {
        a.value = String(value ?? '').trim().toLowerCase().replace(/\.exe$/, '').slice(0, 60);
        if (!a.value) throw new Error('Say which app.');
        const r = await sense.running();
        if (r && ![...r].some((x) => x.includes(a.value))) throw new Error(`${a.value} isn't running.`);
      } else {
        const d = await sense.downloads();
        a.before = new Set(d.files.keys());
        a.sawBusy = d.busy;
      }
      alerts.push(a);
      log('alert_add', { kind });
      return `OK: I'll message you when ${words(a)}.`;
    },
    list: () => alerts.map((a) => `${a.id}. when ${words(a)}`),
    clear() { const k = alerts.length; alerts = []; return k; },
    /** Looks once; sends each alert whose moment came, and drops it. */
    async check() {
      if (!alerts.length) return [];
      const fired = [];
      const need = (k) => alerts.some((a) => a.kind === k);
      const bat = need('battery') || need('charged') ? await sense.battery().catch(() => null) : null;
      const apps = need('app_closed') ? await sense.running().catch(() => null) : null;
      const dl = need('download') ? await sense.downloads().catch(() => null) : null;
      for (const a of alerts) {
        let text = null;
        if (a.kind === 'battery' && bat && !bat.charging && bat.percent <= a.value) text = `🔋 Your laptop's battery is at ${bat.percent}%. Plug it in.`;
        else if (a.kind === 'charged' && bat && bat.percent >= a.value) text = `🔌 Your laptop's battery is at ${bat.percent}%.`;
        else if (a.kind === 'app_closed' && apps && ![...apps].some((x) => x.includes(a.value))) text = `✅ ${a.value} has closed.`;
        else if (a.kind === 'download' && dl) {
          if (dl.busy) a.sawBusy = true;
          const fresh = [...dl.files.keys()].filter((f) => !a.before.has(f));
          if (!dl.busy && (fresh.length || a.sawBusy)) text = fresh.length ? `⬇️ Download finished: ${fresh.slice(0, 3).join(', ')}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''}.` : '⬇️ Your downloads finished.';
        }
        if (text) fired.push({ a, text });
      }
      for (const { a, text } of fired) {
        alerts = alerts.filter((x) => x !== a);
        await notify(text);
        log('alert_fired', { kind: a.kind });
      }
      return fired.map((f) => f.text);
    },
  };
}

/** Notices the computer waking: a timer that should tick every `every` ms finds a much longer gap. */
export function createWakeWatch({ onWake, every = 30_000, now = () => Date.now(), setIntervalImpl = setInterval }) {
  let last = now();
  const t = setIntervalImpl(() => { const n = now(), gap = n - last; last = n; if (gap > every * 4) onWake(gap); }, every);
  t?.unref?.();
  return t;
}
