// The health check: one button (or "is everything working?") that looks at each part of Alfred and says what's
// wrong and how to fix it. Each probe is a small async function from sidekick.mjs returning
// { ok: true|false|null, detail, fix? } (null: not used, so not a problem). A probe that throws or hangs is a failure.
export const HEALTH_TIMEOUT = 8000;

const withTimeout = (p, ms) => {
  let timer;
  return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in time')), ms); })]).finally(() => clearTimeout(timer));
};

/** probes: [{ name, run }] → [{ name, ok, detail, fix }] in the same order, all run at once. */
export async function runHealth(probes, { timeout = HEALTH_TIMEOUT } = {}) {
  return Promise.all(probes.map(async ({ name, run }) => {
    try {
      const r = await withTimeout(Promise.resolve().then(run), timeout);
      return { name, ok: r?.ok ?? null, detail: String(r?.detail ?? ''), fix: r?.fix ? String(r.fix) : '' };
    } catch (e) {
      return { name, ok: false, detail: String(e?.message ?? e).slice(0, 160), fix: '' };
    }
  }));
}

/** The results as plain lines: problems first, then what works, then what's off. */
export function healthText(results) {
  const bad = results.filter((r) => r.ok === false), good = results.filter((r) => r.ok === true), off = results.filter((r) => r.ok === null);
  const line = (r, mark) => `${mark} ${r.name}: ${r.detail}${r.fix ? ` Fix: ${r.fix}` : ''}`;
  const head = bad.length ? `${bad.length} problem${bad.length === 1 ? '' : 's'} found.` : 'Everything is working.';
  return [head, ...bad.map((r) => line(r, '✗')), ...good.map((r) => line(r, '✓')), ...off.map((r) => line(r, '·'))].join('\n');
}

/** A short spoken summary. */
export function healthSay(results) {
  const bad = results.filter((r) => r.ok === false);
  if (!bad.length) return `All ${results.filter((r) => r.ok).length} checks passed. Everything's working.`;
  return `${bad.length === 1 ? 'One thing needs' : `${bad.length} things need`} a look: ${bad.map((r) => `${r.name}${r.fix ? ` (${r.fix.replace(/\.$/, '')})` : ''}`).join('; ')}.`;
}
