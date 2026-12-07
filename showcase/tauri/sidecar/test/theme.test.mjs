// The noir butler theme (jarvis/theme.js): teal turns noir (darks charcoal, lights ivory, the accent brass), other
// colours stay, and every page and drawing goes through it. Classic changes nothing. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const src = read('../../../jarvis/theme.js');

/** Runs theme.js with a stored theme (null: none saved) and returns window.AlfredTheme and the page. */
function load(stored) {
  const set = {};
  class Ctx { set fillStyle(v) { set.fill = v; } get fillStyle() { return set.fill; } set strokeStyle(v) { set.stroke = v; } set shadowColor(v) { set.shadow = v; } }
  class Grad { addColorStop(o, c) { set.stop = c; } }
  const decl = { 0: '--bg', length: 1, v: { '--bg': ' #051214' }, getPropertyValue(p) { return this.v[p] ?? ''; }, getPropertyPriority() { return ''; }, setProperty(p, v) { this.v[p] = v; } };
  const win = {
    localStorage: { getItem: () => stored },
    CanvasRenderingContext2D: Ctx, CanvasGradient: Grad,
    document: { documentElement: { dataset: {} }, styleSheets: [{ cssRules: [{ style: decl }] }] },
  };
  win.window = win;
  vm.runInNewContext(src, win);
  return { T: win.AlfredTheme, win, set, decl, Ctx, Grad };
}

// ---------------------------------------------------------------- the colours
{
  const { T } = load(null);
  assert.equal(T.name, 'noir', 'noir is the default');
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const sat = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
  const bg = rgb(T.tint('#051214')), accent = rgb(T.tint('#78ffe2')), ink = rgb(T.tint('#e8fffa'));
  assert.ok(Math.max(...bg) < 25 && sat(bg) < 6, `the background goes near-black: ${bg}`);
  assert.ok(accent[0] > accent[1] && accent[1] > accent[2] && accent[0] > 200, `the accent goes brass: ${accent}`);
  assert.ok(Math.min(...ink) > 225 && sat(ink) < 20, `the text goes ivory: ${ink}`);
  assert.equal(T.tint('#ff6b6b'), '#ff6b6b', 'red stays red');
  assert.equal(T.tint('#ffffff'), '#ffffff', 'white stays');
  assert.equal(T.tint('rgba(255,90,90,0.9)'), 'rgba(255,90,90,0.9)');
  assert.match(T.tint('rgba(120,255,226,0.35)'), /^rgba\(\d+, \d+, \d+,0\.35\)$/, 'alpha is kept');
  assert.match(T.tint('rgb(120, 255, 226)'), /^rgb\(\d+, \d+, \d+\)$/);
  assert.equal(T.tint('#7fd'), T.tint('#77ffdd'), 'short hex');
  assert.notEqual(T.tint('#7fd'), '#7fd');
  // In CSS: values change, selectors and words don't.
  const css = '.a { color: #78ffe2; } #add { border: 1px solid #2f7c74; } .b:hover{background:rgba(6,22,24,.9)}';
  const out = T.tint(css);
  assert.ok(out.includes('#add {'), 'an id that looks like hex is left alone');
  assert.ok(!/78ffe2|2f7c74|6,22,24/.test(out), 'every teal value changed');
  assert.ok(out.includes('linear') === css.includes('linear'));
  assert.equal(T.tint('radial-gradient(circle, rgba(40, 170, 150, 0.16), transparent 70%)').includes('40, 170, 150'), false, 'gradients');
  // LED palettes: same length, teal ones changed, darkest stays darkest.
  const LED = [[4, 16, 18], [14, 92, 96], [40, 196, 184], [120, 255, 226], [230, 255, 250]];
  const p = T.pal(LED);
  assert.equal(p.length, 5);
  const lum = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  for (let i = 1; i < p.length; i++) assert.ok(lum(p[i]) > lum(p[i - 1]), 'the palette still goes dark to light');
  assert.deepEqual(T.pal([[15, 56, 15], [155, 188, 15]]), [[15, 56, 15], [155, 188, 15]], 'a green palette stays');
  assert.deepEqual(T.styles({ color: '#dcfff6', zIndex: '5' }).zIndex, '5');
  assert.notEqual(T.styles({ color: '#dcfff6' }).color, '#dcfff6');
}

// ---------------------------------------------------------------- noir reaches the canvas and the stylesheets
{
  const { set, decl, Ctx, Grad, win } = load('noir');
  const c = new Ctx();
  c.fillStyle = '#78ffe2';
  assert.notEqual(set.fill, '#78ffe2', 'canvas fills are tinted');
  c.fillStyle = '#ff6b6b';
  assert.equal(set.fill, '#ff6b6b');
  c.strokeStyle = 'rgba(120,255,226,0.5)';
  assert.ok(!set.stroke.includes('120'), 'strokes too');
  new Grad().addColorStop(0, '#28c4b8');
  assert.notEqual(set.stop, '#28c4b8', 'gradient stops too');
  assert.notEqual(decl.v['--bg'].trim(), '#051214', "the page's own stylesheet is rewritten");
  assert.equal(win.document.documentElement.dataset.theme, 'noir');
}
{
  const { T, set, decl, Ctx } = load('classic');
  assert.equal(T.name, 'classic');
  assert.equal(T.tint('#78ffe2'), '#78ffe2', 'classic changes nothing');
  assert.deepEqual(T.pal([[120, 255, 226]]), [[120, 255, 226]]);
  const c = new Ctx();
  c.fillStyle = '#78ffe2';
  assert.equal(set.fill, '#78ffe2', 'classic leaves the canvas alone');
  assert.equal(decl.v['--bg'], ' #051214');
}
assert.equal(load('nonsense').T.name, 'noir', 'an unknown saved theme is noir');

// ---------------------------------------------------------------- wiring
{
  for (const [page, tag] of [['../../../desktop.html', '<script src="jarvis/theme.js"></script>'], ['../../../panel/index.html', '<script src="../jarvis/theme.js"></script>'], ['../../../onboarding/index.html', '<script src="../jarvis/theme.js"></script>']]) {
    const html = read(page), at = html.indexOf(tag);
    assert.ok(at > 0 && at < html.indexOf('</head>'), `${page}: theme.js in the head`);
    const lastSheet = html.lastIndexOf('rel="stylesheet"', html.indexOf('</head>'));
    assert.ok(lastSheet < at, `${page}: after the stylesheets, so it can rewrite them before the first paint`);
  }
  for (const f of ['agent-home.js', 'agent-panel.js', 'ask-bar.js', 'notch.js']) assert.ok(read(`../../../jarvis/${f}`).includes('style.textContent = window.AlfredTheme?.tint(css) ?? css;'), `${f}: its CSS is tinted`);
  assert.ok(read('../../../jarvis/10-dither.js').includes('const PAL = window.AlfredTheme?.pal(o.pal) ?? o.pal'), 'the LED palette is tinted');
  for (const f of ['ambient.js', 'sidebar.js']) assert.ok(read(`../../../jarvis/${f}`).includes('window.AlfredTheme?.restyle(el)'), `${f}: its inline style is tinted`);
  assert.ok(read('../../../jarvis/extras.js').includes('window.AlfredTheme?.styles(s)'));
  const host = read('../../../jarvis/host.js');
  assert.match(host, /m\.kind === 'theme'[\s\S]{0,300}location\.reload\(\)/, 'the overlay reloads into a new theme');
  const panel = read('../../../panel/panel.js');
  assert.match(panel, /m\.state\.theme !== T\.name\)[\s\S]{0,140}location\.reload\(\)/, 'the panel reloads into a new theme');
  assert.ok(panel.includes("[['noir', 'Noir butler'], ['classic', 'Classic cyan']]"), 'Appearance has the picker');
  const sk = read('../sidekick.mjs');
  assert.ok(sk.includes("const THEMES = ['noir', 'classic'];"));
  assert.match(sk, /ui\(\{ kind: 'theme', theme: themeNow\(\) \}\); \/\/ the overlay reloads/, 'sent at launch');
  assert.match(sk, /id\.startsWith\('theme_'\) && THEMES\.includes\(id\.slice\(6\)\)/, 'the picker sets it');
  assert.ok(sk.includes('theme: themeNow(), sound: !!config.sound'), 'the panel is told');
}
console.log('theme tests: passed');
{
  const sk = read('../sidekick.mjs');
  assert.match(sk, /themeNow\(\) === 'noir' && !\(config\.look in LOOK_STYLE && config\.look !== 'jarvis'\) \? NOIR_STYLE : ''/, 'ALFRED talks a little noir in the noir theme, the characters stay themselves');
  assert.match(sk, /config\.theme = id\.slice\(6\); saveConfig\(\); agentStale = true;/, 'a new theme reaches the next reply');
  console.log('theme voice tests: passed');
}
