// "Update my apps": Windows' own package manager (winget) lists the apps with a newer version and updates them, one
// at a time, after a yes. Only ids from winget's own list are ever passed to it, so nothing typed can become a command.

/** winget upgrade's table → [{ name, id, version, available }]. The columns are found from the header line. */
export function parseUpgrades(out) {
  // winget redraws a spinner with \r: what a terminal would show is the text after the last \r on each line.
  const lines = String(out ?? '').split('\n').map((l) => l.split('\r').filter((x) => x.length).pop() ?? '');
  const h = lines.findIndex((l) => /\bName\b/.test(l) && /\bId\b/.test(l) && /\bVersion\b/.test(l) && /\bAvailable\b/.test(l));
  if (h < 0) return [];
  const head = lines[h], col = (w) => head.search(new RegExp(`\\b${w}\\b`));
  const [ci, cv, ca, cs] = [col('Id'), col('Version'), col('Available'), col('Source')];
  const out2 = [];
  for (const l of lines.slice(h + 1)) {
    if (/^-{5,}/.test(l.trim()) || !l.trim()) continue;
    if (/^\d+ upgrades? available|^The following packages|require explicit targeting|^\d+ package/i.test(l.trim())) break;
    const name = l.slice(0, ci).trim(), id = l.slice(ci, cv).trim(), version = l.slice(cv, ca).trim(), available = l.slice(ca, cs > 0 ? cs : undefined).trim();
    if (name && /^[\w.+-]+$/.test(id) && available) out2.push({ name: name.replace(/…$/, ''), id, version, available });
  }
  return out2;
}
/** The arguments to update one app (an id from parseUpgrades). */
export function upgradeArgs(id) {
  if (!/^[\w.+-]{2,120}$/.test(String(id))) throw new Error('That isn\'t an app id from the update list.');
  return ['upgrade', '--id', id, '--exact', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'];
}
export const LIST_ARGS = ['upgrade', '--include-unknown', '--accept-source-agreements', '--disable-interactivity'];
/** The list as lines for the model. */
export const upgradesText = (list) => (list.length ? `${list.length} app${list.length === 1 ? '' : 's'} can be updated:\n${list.map((a, i) => `${i + 1}. ${a.name} (${a.id}): ${a.version} → ${a.available}`).join('\n')}` : 'Every app winget knows about is up to date.');
