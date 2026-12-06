// What's playing, and pausing or resuming it, through Windows' own media controls (the ones the volume flyout
// shows: Spotify, a browser tab, the Media Player app...). The away watch pauses only what's actually playing, so
// stepping away never starts music, and resumes only what it paused. The phone link uses it too. Windows only; the
// script runs in the PowerShell that comes with Windows, passed inline (no file to ship).
import { execFile } from 'node:child_process';

const SCRIPT = (verb) => `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
} | Select-Object -First 1
function Wait-Op($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $null = $t.Wait(5000); $t.Result }
$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$mgr = Wait-Op ($mgrType::RequestAsync()) $mgrType
$s = $mgr.GetCurrentSession()
if (-not $s) { 'none'; exit 0 }
$playing = "$($s.GetPlaybackInfo().PlaybackStatus)" -eq 'Playing'
switch ('${verb}') {
  'status' { if ($playing) { 'playing' } else { 'paused' } }
  'pause' { if ($playing) { $null = Wait-Op ($s.TryPauseAsync()) ([bool]); 'paused' } else { 'idle' } }
  'play' { $null = Wait-Op ($s.TryPlayAsync()) ([bool]); 'played' }
}
`;
export const MEDIA_VERBS = ['status', 'pause', 'play'];
/** PowerShell's -EncodedCommand: the script as UTF-16LE in base64, so nothing in it needs quoting. */
export const encoded = (verb) => Buffer.from(SCRIPT(verb), 'utf16le').toString('base64');

/** Runs one verb; resolves to the script's word (playing, paused, none, idle, played) or 'error'. */
export function media(verb, { run = execFile, platform = process.platform, timeout = 12_000 } = {}) {
  if (!MEDIA_VERBS.includes(verb)) return Promise.resolve('error');
  if (platform !== 'win32') return Promise.resolve('none');
  return new Promise((resolve) => {
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded(verb)], { timeout, windowsHide: true }, (err, stdout) => {
      const word = String(stdout ?? '').trim().split(/\s+/).pop();
      resolve(!err && ['playing', 'paused', 'none', 'idle', 'played'].includes(word) ? word : 'error');
    });
  });
}
