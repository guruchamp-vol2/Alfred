// A top-level function that declares a const or let with the name of one of its own parameters, further down
// in a block, hides the parameter for that whole block: using it there before the declaration throws "Cannot access
// 'x' before initialization". prompt() did this with `news` (the morning brief's news line) and every request
// failed with E20. This checks the sidecar's top-level functions for it. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';

const FILES = ['sidekick.mjs', 'tools.mjs', 'phone.mjs', 'fun.mjs', 'smarts.mjs', 'extratools.mjs', 'daily.mjs'];
const found = [];
for (const file of FILES) {
  const src = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:export )?(?:async )?function\s+(\w+)\s*\(([^)]*)\)\s*\{/.exec(lines[i]);
    if (!m) continue;
    // Plain parameters only ("a", "b = 1"); destructured ones are left out.
    const params = m[2].split(',').map((p) => /^\s*(\w+)\s*(?:=|$)/.exec(p)?.[1]).filter(Boolean);
    let end = i + 1;
    while (end < lines.length && !/^\}/.test(lines[end])) end++;
    const body = lines.slice(i + 1, end).join('\n');
    for (const p of params) {
      if (new RegExp(`\\b(?:const|let)\\s+${p}\\s*=`).test(body)) found.push(`${file}: ${m[1]}(${p})`);
    }
    i = end;
  }
}
assert.deepEqual(found, [], `a function redeclares its own parameter: ${found.join('; ')}`);

// The case that broke: prompt()'s news.
const sk = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
assert.match(sk, /async function prompt\(text, image = null, note = '', byVoice = false, news = null/);
assert.match(sk, /const newsLine = brief && config\.newsTopics/);
console.log('shadow tests: passed');
