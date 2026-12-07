// Alfred's theme: 'noir' (the default: a noir butler, black and ivory with brass) or 'classic' (the cyan LED look).
// Everything in the app is drawn in teal; noir turns each teal colour into its noir twin as it's used: the darks go
// charcoal, the lights ivory, the bright accent brass. Other colours (reds, the characters, photos) stay as they are.
// Loaded first on every page (in <head>, after the stylesheets), on its own global because core.js makes a new
// window.Alfred. The theme is kept in localStorage (all of Alfred's pages share it); the sidecar's setting is the
// truth, and host.js and panel.js reload a page when the two differ. Classic changes nothing at all.
(() => {
  const KEY = 'alfred-theme';
  const THEMES = ['noir', 'classic'];
  let name = 'noir';
  try { const s = localStorage.getItem(KEY); if (THEMES.includes(s)) name = s; } catch { /* no storage: the default */ }

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  /** One colour: teal (hue 150-200 with some colour in it) becomes noir; anything else comes back as it was. */
  function noirRgb(r, g, b) {
    const R = r / 255, G = g / 255, B = b / 255;
    const mx = Math.max(R, G, B), mn = Math.min(R, G, B), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return null;
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = (mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4) * 60;
    const hue = (h + 360) % 360;
    if (hue < 150 || hue > 200 || s < 0.15) return null;
    // Brass for the bright, vivid accents; ivory for the near-whites; warm greys below; near-black for the darks.
    const k = l < 0.2 ? 0.15 : l < 0.45 ? 0.3 : s > 0.6 && l < 0.9 ? 0.55 : 0.45;
    const s2 = clamp(s * k, 0, 1), H = 40 / 60;
    const C = (1 - Math.abs(2 * l - 1)) * s2, X = C * (1 - Math.abs((H % 2) - 1)), m = l - C / 2;
    return [Math.round((C + m) * 255), Math.round((X + m) * 255), Math.round(m * 255)];
  }
  const hex2 = (n) => n.toString(16).padStart(2, '0');
  // A hex or rgb()/rgba() colour, standing alone or inside CSS (not part of a longer word: no id selectors are hit).
  const COLOR = /(^|[\s:(,])(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})(?![\w-])|rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(,\s*[\d.]+\s*)?\)/g;
  const cache = new Map();
  /** Any text with colours in it (a colour, a gradient, a whole stylesheet): the teal ones turned noir. */
  function tint(text) {
    if (name !== 'noir' || typeof text !== 'string') return text;
    let out = cache.get(text);
    if (out !== undefined) return out;
    const colours = (s) => s.replace(COLOR, (all, pre, hex, r, g, b, alpha) => {
      if (hex) {
        const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
        const n = noirRgb(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16));
        return n ? `${pre}#${n.map(hex2).join('')}` : all;
      }
      const n = noirRgb(+r, +g, +b);
      return n ? (alpha ? `rgba(${n.join(', ')}${alpha})` : `rgb(${n.join(', ')})`) : all;
    });
    // A stylesheet: only the declarations, inside { }, so a selector like #add is never taken for a colour.
    out = text.includes('{') ? text.replace(/\{[^{}]*\}/g, colours) : colours(text);
    if (cache.size > 4000) cache.clear();
    cache.set(text, out);
    return out;
  }
  /** An LED palette ([[r, g, b], ...], darkest first), turned noir. */
  const pal = (p) => (name !== 'noir' ? p : p.map((c) => noirRgb(c[0], c[1], c[2]) ?? c));

  /** A style object ({ color, background, ... }) for Object.assign(el.style, ...), its colours turned noir. */
  const styles = (o) => (name !== 'noir' ? o : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, tint(v)])));

  /** An element's own inline style (style="..." or el.style set by code), its colours turned noir in place. */
  function restyleDecl(st) {
    const props = new Set();
    for (let i = 0; i < st.length; i++) {
      const p = st[i];
      props.add(p);
      // A shorthand with a var() in it ("background: radial-gradient(...), var(--bg)") only reads back whole: its
      // parts come back empty, so the shorthand itself is rewritten.
      if (!st.getPropertyValue(p)) { const w = p.split('-'); props.add(w.slice(0, 2).join('-')); props.add(w[0]); }
    }
    for (const p of props) {
      const v = st.getPropertyValue(p);
      if (!/#|rgb/.test(v)) continue;
      const t = tint(v);
      if (t !== v) st.setProperty(p, t, st.getPropertyPriority(p));
    }
  }
  const restyle = (el) => { if (name === 'noir' && el?.style) restyleDecl(el.style); return el; };

  window.AlfredTheme = { name, THEMES, KEY, tint, pal, styles, restyle, noirRgb };
  if (name !== 'noir') return;
  document.documentElement.dataset.theme = 'noir';

  // Canvas: every colour set on a 2D canvas goes through tint (a cached lookup), so drawings, cards and the ink need
  // no changes of their own.
  const C2D = window.CanvasRenderingContext2D?.prototype;
  for (const prop of ['fillStyle', 'strokeStyle', 'shadowColor']) {
    const d = C2D && Object.getOwnPropertyDescriptor(C2D, prop);
    if (!d?.set) continue;
    Object.defineProperty(C2D, prop, { ...d, set(v) { d.set.call(this, typeof v === 'string' ? tint(v) : v); } });
  }
  const grad = window.CanvasGradient?.prototype;
  if (grad?.addColorStop) { const add = grad.addColorStop; grad.addColorStop = function (o, c) { return add.call(this, o, tint(c)); }; }

  // The page's own stylesheets (the panel, the setup guide): rewrite their teal once, before the first paint.
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    const walk = (list) => {
      for (const rule of list) {
        if (rule.cssRules) walk(rule.cssRules); // @media, @supports
        if (rule.style) restyleDecl(rule.style);
      }
    };
    walk(rules);
  }
})();
