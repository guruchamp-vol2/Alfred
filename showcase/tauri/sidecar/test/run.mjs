// Runs the sidecar's tests (npm test): every test/*.test.mjs, each in its own process, the original ones first in
// their old order and any newer file after them by name, stopping at the first failure. A new test file is picked up
// without touching package.json, so changes that each add one don't collide there.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const FIRST = [
  'reply.test.mjs',
  'store.test.mjs',
  'repeat.test.mjs',
  'brain.test.mjs',
  'pointing.test.mjs',
  'safety.test.mjs',
  'voicemodel.test.mjs',
  'agentstream.test.mjs',
  'claudecode.test.mjs',
  'providers.test.mjs',
  'toolschema.test.mjs',
  'hands.test.mjs',
  'toolplay.test.mjs',
  'marks.test.mjs',
  'draw.test.mjs',
  'markdown.test.mjs',
  'caret.test.mjs',
  'tagplace.test.mjs',
  'intro.test.mjs',
  'speech.test.mjs',
  'fish.test.mjs',
  'gemini.test.mjs',
  'voicestudio.test.mjs',
  'wintray.test.mjs',
  'speaker.test.mjs',
  'secrets.test.mjs',
  'looks.test.mjs',
  'activity.test.mjs',
  'prompt.test.mjs',
  'platform.test.mjs',
  'hitrects.test.mjs',
  'askbar.test.mjs',
  'diagnostics.test.mjs',
  'errors.test.mjs',
  'local.test.mjs',
  'about.test.mjs',
  'agents.test.mjs',
  'agentrun.test.mjs',
  'agenthome.test.mjs',
  'whatsnew.test.mjs',
];
const all = readdirSync(dir).filter((f) => f.endsWith('.test.mjs'));
const order = [...FIRST.filter((f) => all.includes(f)), ...all.filter((f) => !FIRST.includes(f)).sort()];
// On GitHub Actions every file runs (not stopping at the first failure), and each failure is also an annotation with
// the end of its error output: annotations show on the run's page and in the API without opening the logs.
const CI = !!process.env.GITHUB_ACTIONS;
const failed = [];
const annotate = (f, text) => {
  const tail = String(text).split('\n').filter((l) => l.trim() && !/^\s+at /.test(l)).slice(-12).join('\n').slice(-1500);
  console.log(`::error title=${f} failed::${tail.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A')}`);
};
for (const f of order) {
  // Each file gets its own home folder, so no test ever reads or migrates the real ~/.gg or ~/Alfred.
  const data = mkdtempSync(path.join(os.tmpdir(), 'jarvis-test-'));
  const r = spawnSync(process.execPath, [path.join(dir, f)], { stdio: CI ? ['inherit', 'inherit', 'pipe'] : 'inherit', encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, HOME: data, USERPROFILE: data } });
  rmSync(data, { recursive: true, force: true });
  if (CI && r.stderr) process.stderr.write(r.stderr);
  if (r.status === 0) continue;
  console.error(`\n${f} failed`);
  if (!CI) process.exit(r.status ?? 1);
  annotate(f, r.stderr || r.error?.message || `exit ${r.status ?? r.signal}`);
  failed.push(f);
}
if (failed.length) { console.error(`\nFailed: ${failed.join(', ')}`); process.exit(1); }
