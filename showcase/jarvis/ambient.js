// Ambient mode: after a few minutes with no key or mouse, a large quiet clock with the date and the next thing due
// fades in at the top of the screen, and fades out as soon as they're back. Clicks pass through it. The sidecar decides
// when (it knows the idle time); this only draws.
//   ui({kind:'ambient', on, next?})   → page   (next: "Call Sam · 3:00 PM", or '')
(() => {
  const R = window.Alfred;
  if (!R || typeof document === 'undefined') return;
  let el = null, timer = 0;

  function make() {
    el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'fixed', top: '9vh', left: '50%', transform: 'translateX(-50%)', textAlign: 'center', pointerEvents: 'none',
      zIndex: '2147482800', color: '#dcfff6', fontFamily: '"Martian Mono", ui-monospace, monospace', opacity: '0',
      transition: 'opacity 1.2s ease', textShadow: '0 0 24px rgba(120,255,226,0.45), 0 2px 8px rgba(0,0,0,0.6)',
    }); window.AlfredTheme?.restyle(el); // theme.js
    el.innerHTML = '<div data-t style="font-size:min(13vw,148px);font-weight:300;letter-spacing:0.04em;line-height:1"></div>'
      + '<div data-d style="font-size:20px;opacity:0.8;margin-top:10px"></div><div data-n style="font-size:16px;opacity:0.7;margin-top:14px"></div>';
    document.body.appendChild(el);
  }
  function tick() {
    const now = new Date();
    el.querySelector('[data-t]').textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    el.querySelector('[data-d]').textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function show(next) {
    if (!el) make();
    el.querySelector('[data-n]').textContent = next ? `Next: ${next}` : '';
    tick();
    clearInterval(timer);
    timer = setInterval(tick, 5000);
    requestAnimationFrame(() => { el.style.opacity = '0.92'; });
  }
  function hide() {
    clearInterval(timer);
    if (el) el.style.opacity = '0';
  }

  R.ambient = {
    handle(m) { if (m.on) show(String(m.next ?? '').slice(0, 120)); else hide(); },
    get on() { return !!el && el.style.opacity !== '0'; },
  };
})();
