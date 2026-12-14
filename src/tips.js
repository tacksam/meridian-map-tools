(function (root) {
  'use strict';
  // Fast tooltips for icon buttons: name, state and shortcut appear under the
  // button 150 ms after hover or keyboard focus. The browser's own title
  // tooltip takes about a second and never shows on touch. The tip lives on
  // <body> (fixed), so no scrolling panel clips it.
  const CSS = '.meridian-tip{position:fixed;z-index:2147483600;pointer-events:none;max-width:240px;padding:5px 8px;border-radius:7px;' +
    'background:#0b0d14;color:#f2f2f6;font:600 11px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 2px 8px rgba(0,0,0,.4)}';
  const DELAY = 150;

  function attach(container) {
    const doc = container?.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!doc?.createElement || !win || typeof container.addEventListener !== 'function') return {hide() {}};
    if (!doc.getElementById?.('meridian-tip-style')) {
      const style = doc.createElement('style');
      style.id = 'meridian-tip-style';
      style.textContent = CSS;
      (doc.head || doc.documentElement).append(style);
    }
    let tip = null, timer = null, current = null;
    function hide() {
      clearTimeout(timer);
      timer = null;
      current = null;
      tip?.remove();
      tip = null;
    }
    function show(el) {
      const text = el.getAttribute('data-tip');
      if (!text || !el.isConnected) return;
      tip = doc.createElement('div');
      tip.className = 'meridian-tip';
      tip.setAttribute('role', 'tooltip');
      tip.textContent = text;
      (doc.body || doc.documentElement).append(tip);
      const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
      const left = Math.max(4, Math.min(win.innerWidth - t.width - 4, r.left + r.width / 2 - t.width / 2));
      let top = r.bottom + 6;
      if (top + t.height > win.innerHeight - 4) top = r.top - t.height - 6;
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    }
    function enter(e) {
      const el = e.target?.closest?.('[data-tip]');
      if (!el || !container.contains(el) || el === current) return;
      hide();
      current = el;
      timer = setTimeout(() => { if (current === el) show(el); }, DELAY);
    }
    function leave(e) {
      const el = e.target?.closest?.('[data-tip]');
      if (el && el === current && !el.contains(e.relatedTarget)) hide();
    }
    container.addEventListener('mouseover', enter);
    container.addEventListener('mouseout', leave);
    container.addEventListener('focusin', enter);
    container.addEventListener('focusout', hide);
    container.addEventListener('pointerdown', hide);
    return {hide};
  }

  const api = {attach};
  root.MeridianTips = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
