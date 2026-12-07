// "Why is my laptop slow?": a check of the computer (processor and memory use and what's using them, free disk space,
// how long since a restart, apps that start with Windows, the battery's health) and plain findings with a fix each.
// Gathering is per system (Windows through PowerShell and powercfg; elsewhere what Node can see); the reading of it,
// diagnose(), is plain arithmetic, so test/doctor.test.mjs checks it.
import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';

const GB = 1024 ** 3;
/** Findings from the numbers, worst first: [{ level: 'bad' | 'warn' | 'ok', text, fix?, open? }]. */
export function diagnose({ cpu = null, memory = null, disk = null, uptimeH = null, top = [], startup = null, battery = null } = {}) {
  const out = [];
  const add = (level, text, fix = '', open = '') => out.push({ level, text, ...(fix ? { fix } : {}), ...(open ? { open } : {}) });
  const heavy = top.filter((p) => p.cpu >= 15).slice(0, 3);
  if (cpu != null) {
    if (cpu >= 85) add('bad', `The processor is flat out (${cpu}%).${heavy.length ? ` Most of it: ${heavy.map((p) => `${p.name} ${p.cpu}%`).join(', ')}.` : ''}`, heavy.length ? `Close or restart ${heavy[0].name} if you don't need it.` : 'Close apps you aren\'t using.');
    else if (cpu >= 60) add('warn', `The processor is busy (${cpu}%).${heavy.length ? ` Mostly ${heavy.map((p) => p.name).join(', ')}.` : ''}`);
    else add('ok', `The processor is fine (${cpu}%).`);
  }
  if (memory) {
    const used = Math.round((1 - memory.free / memory.total) * 100), hogs = [...top].sort((a, b) => b.mem - a.mem).slice(0, 3);
    const list = hogs.length ? ` Biggest: ${hogs.map((p) => `${p.name} ${(p.mem / GB).toFixed(1)} GB`).join(', ')}.` : '';
    if (used >= 90) add('bad', `Memory is nearly full (${used}% of ${(memory.total / GB).toFixed(0)} GB), so Windows is swapping to disk: that's slow.${list}`, `Close ${hogs[0]?.name ?? 'the biggest apps'}, or browser tabs you don't need.`);
    else if (used >= 78) add('warn', `Memory is getting full (${used}%).${list}`, 'Closing a few browser tabs or apps helps.');
    else add('ok', `Memory is fine (${used}% used).`);
  }
  if (disk) {
    const free = disk.free / GB, pct = Math.round((disk.free / disk.total) * 100);
    if (free < 10 || pct < 8) add('bad', `The main drive is almost full (${free.toFixed(1)} GB free).`, 'Free some space: empty the Recycle Bin and let Storage Sense clean up.', 'ms-settings:storagesense');
    else if (free < 25 || pct < 15) add('warn', `The main drive is getting full (${free.toFixed(0)} GB free).`, 'Storage Sense can clean up old files.', 'ms-settings:storagesense');
    else add('ok', `Plenty of disk space (${free.toFixed(0)} GB free).`);
  }
  if (uptimeH != null) {
    if (uptimeH >= 24 * 7) add('warn', `It hasn't restarted in ${Math.round(uptimeH / 24)} days.`, 'A restart clears out leftovers and finishes updates.');
    else if (uptimeH < 24) add('ok', 'Restarted recently.');
  }
  if (startup != null) {
    if (startup >= 12) add('warn', `${startup} apps start with Windows, which slows starting up.`, 'Turn off the ones you don\'t need at login.', 'ms-settings:startupapps');
    else add('ok', `${startup} app${startup === 1 ? '' : 's'} start with Windows.`);
  }
  if (battery?.design && battery?.full) {
    const health = Math.round((battery.full / battery.design) * 100);
    if (health < 60) add('bad', `The battery holds only ${health}% of what it did new, so it runs down fast.`, 'It may be time for a new battery; meanwhile Battery saver helps.', 'ms-settings:batterysaver');
    else if (health < 80) add('warn', `The battery holds ${health}% of what it did new (some wear is normal).`, 'Battery saver and a lower screen brightness stretch it.', 'ms-settings:batterysaver');
    else add('ok', `The battery is healthy (${health}% of its original capacity).`);
  }
  const rank = { bad: 0, warn: 1, ok: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
/** The findings as lines for the model. */
export function doctorText(findings) {
  if (!findings.length) return 'I couldn\'t read anything about this computer.';
  const icon = { bad: '🔴', warn: '🟡', ok: '🟢' };
  return findings.map((f) => `${icon[f.level]} ${f.text}${f.fix ? ` Fix: ${f.fix}` : ''}${f.open ? ` (settings page: ${f.open}, opens with the open tool)` : ''}`).join('\n');
}

// ---------------------------------------------------------------- gathering
const run = (cmd, args, ms = 15000) => new Promise((resolve) => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 4 << 20 }, (e, out) => resolve(e ? '' : String(out))));
const ps = (script, ms) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], ms);
/** Processor use over a second, from Node's own counters (0–100). */
async function cpuNow() {
  const a = os.cpus();
  await new Promise((r) => setTimeout(r, 1000));
  const b = os.cpus();
  let idle = 0, total = 0;
  b.forEach((c, i) => { const p = a[i].times, q = c.times; const t = Object.keys(q).reduce((s, k) => s + (q[k] - p[k]), 0); total += t; idle += q.idle - p.idle; });
  return total ? Math.round((1 - idle / total) * 100) : null;
}
/** The battery's design and full-charge capacity, from powercfg's battery report (Windows laptops). */
export function batteryReport(html) {
  const num = (label) => { const m = new RegExp(`${label}</span></td><td>([\\d,.]+)\\s*mWh`, 'i').exec(html) ?? new RegExp(`${label}[^\\d]{0,80}?([\\d,.]+)\\s*mWh`, 'i').exec(html); return m ? Number(m[1].replace(/[,.](?=\d{3}\b)/g, '').replace(',', '.')) : null; };
  const design = num('DESIGN CAPACITY'), full = num('FULL CHARGE CAPACITY');
  return design && full ? { design, full } : null;
}
/** Everything diagnose() needs, gathered on this computer. tmpDir: where powercfg may write its report. */
export async function gather({ tmpDir = os.tmpdir(), platform = process.platform } = {}) {
  const [cpu, top, disk, startup, battery] = await Promise.all([
    cpuNow().catch(() => null),
    platform === 'win32'
      // Each process's share of the processor over two seconds, and its memory.
      ? ps("$a=Get-Process|Select Id,Name,CPU,WorkingSet64; Start-Sleep -Milliseconds 2000; $b=Get-Process|Select Id,Name,CPU,WorkingSet64; $n=[Environment]::ProcessorCount; $b|%{$p=$_; $o=$a|?{$_.Id -eq $p.Id}; [pscustomobject]@{name=$p.Name; mem=$p.WorkingSet64; cpu=[math]::Round((($p.CPU-$o.CPU)/2)*100/$n)}}|Group name|%{[pscustomobject]@{name=$_.Name; mem=($_.Group|Measure mem -Sum).Sum; cpu=($_.Group|Measure cpu -Sum).Sum}}|Sort mem -Desc|Select -First 12|ConvertTo-Json -Compress", 20000)
        .then((t) => { try { const j = JSON.parse(t); return (Array.isArray(j) ? j : [j]).map((p) => ({ name: String(p.name), mem: Number(p.mem) || 0, cpu: Math.max(0, Number(p.cpu) || 0) })); } catch { return []; } })
      : Promise.resolve([]),
    fsp.statfs?.(platform === 'win32' ? (process.env.SystemDrive ?? 'C:') + '\\' : '/').then((s) => ({ free: s.bavail * s.bsize, total: s.blocks * s.bsize })).catch(() => null) ?? null,
    platform === 'win32' ? ps('(Get-CimInstance Win32_StartupCommand | Measure-Object).Count', 15000).then((t) => (t.trim() ? Number(t.trim()) : null)) : Promise.resolve(null),
    platform === 'win32'
      ? (async () => { const f = path.join(tmpDir, `jarvis-battery-${Date.now()}.html`); await run('powercfg', ['/batteryreport', '/output', f], 20000); try { return batteryReport(await fsp.readFile(f, 'utf8')); } catch { return null; } finally { fsp.unlink(f).catch(() => {}); } })()
      : Promise.resolve(null),
  ]);
  return { cpu, memory: { free: os.freemem(), total: os.totalmem() }, disk, uptimeH: Math.round(os.uptime() / 3600), top, startup, battery };
}
