(function (root) {
  'use strict';
  // The split Street View panel. It lives inside the result map's own div,
  // uses the page's official StreetViewPanorama and closes with the gate.
  // Its keys (3, 4, N, Esc) work only while it is open and focus is not in a
  // field: one capture listener, removed on close.

  const KEYS = {'3': 'forward', '4': 'back', n: 'north', N: 'north', Escape: 'close'};
  function isField(t) {
    // Text entry and pickers keep their keys; checkboxes and buttons don't.
    const tag = String(t?.tagName || '').toUpperCase();
    if (tag === 'INPUT') return !/^(checkbox|radio|button|submit|reset|range|color)$/i.test(t.type || 'text');
    return tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable === true;
  }
  function keyAction(event, open) {
    if (!open || !event || event.defaultPrevented) return null;
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    if (isField(event.target)) return null;
    return KEYS[event.key] || null;
  }
  let keepPixels = false;
  try {
    const page = typeof window !== 'undefined' ? window : root;
    const proto = page.HTMLCanvasElement?.prototype, original = proto?.getContext;
    if (original && !original.meridianKeepPixels) {
      const wrapped = function (type, attrs) {
        if (keepPixels && (type === 'webgl' || type === 'webgl2')) attrs = {...attrs, preserveDrawingBuffer: true};
        return original.call(this, type, attrs);
      };
      wrapped.meridianKeepPixels = true;
      proto.getContext = wrapped;
    }
  } catch {}
  const SHOT = {width: 1920, height: 1080};
  const clampSplit = v => { const n = Number(v); return Number.isFinite(n) && v !== '' && v !== null ? Math.max(25, Math.min(75, Math.round(n))) : 50; };
  // Side by side on wide maps, stacked on narrow ones.
  const layoutFor = (width, height) => width >= 600 || width > height * 1.6 ? 'side' : 'bottom';

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const svg = body => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICONS = {
    save: svg('<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z"/><path d="M12 7.5v6M9 10.5h6"/>'),
    saved: svg('<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z" fill="currentColor"/>'),
    shot: svg('<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/>'),
    north: svg('<circle cx="12" cy="12" r="9.5"/><path d="M9.5 16V8.5l5 7.5V8.5"/>'),
    more: svg('<circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/>'),
    start: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
    maps: svg('<path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>'),
    copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
    full: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    close: svg('<path d="M6 6l12 12M18 6 6 18"/>')
  };

  const CSS = `
.meridian-sv{position:fixed;z-index:2147483000;display:flex;flex-direction:column;background:#12151f;color:#f2f2f6;font:500 12px/1.35 system-ui,-apple-system,sans-serif;box-shadow:0 0 0 1px rgba(255,255,255,.08),-8px 0 24px rgba(0,0,0,.35);overflow:hidden}
.meridian-sv *{box-sizing:border-box}
.meridian-sv[data-layout=side]{border-radius:12px 0 0 12px}
.meridian-sv[data-layout=bottom]{border-radius:12px 12px 0 0}
.meridian-sv:fullscreen{border-radius:0}
.meridian-sv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:8px 10px 8px 14px;background:rgba(18,21,31,.96);border-bottom:1px solid rgba(255,255,255,.08)}
.meridian-sv-title{flex:1 1 150px;min-width:0}
.meridian-sv-close{flex:none;order:1}
.meridian-sv-tools{flex:1 0 100%;order:2}
.meridian-sv-title b{display:block;font-weight:650;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meridian-sv-sub{color:#b9bccb;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meridian-sv-hist{order:3;flex:1 0 100%;color:#d9dbe6;font-size:11px;padding:5px 8px;border-radius:7px;background:rgba(255,207,74,.08);border:1px solid rgba(255,207,74,.18)}
.meridian-sv-hist:empty{display:none}
.meridian-sv-tools{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.meridian-sv-btn{height:30px;min-width:30px;padding:0 7px;border:0;border-radius:8px;background:rgba(255,255,255,.07);color:#f2f2f6;font:600 11px system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;white-space:nowrap}
.meridian-sv-btn:hover{background:rgba(255,255,255,.14);color:#ffcf4a}
.meridian-sv-btn:disabled{opacity:.4;cursor:default;color:#f2f2f6;background:rgba(255,255,255,.07)}
.meridian-sv-btn svg{width:16px;height:16px}
.meridian-sv-btn.on{background:#ffcf4a;color:#12151f}
.meridian-sv-more{position:relative;display:inline-flex}
.meridian-sv-menu{position:absolute;right:0;top:34px;z-index:3;display:grid;min-width:200px;padding:4px;border-radius:10px;background:#1b1f2c;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 8px 24px rgba(0,0,0,.45)}
.meridian-sv-menu[hidden]{display:none}
.meridian-sv-menu>*{display:flex;align-items:center;gap:8px;padding:7px 9px;border:0;border-radius:7px;background:transparent;color:#f2f2f6;font:600 12px system-ui,sans-serif;text-decoration:none;cursor:pointer;text-align:left}
.meridian-sv-menu>*:hover,.meridian-sv-menu>*:focus-visible{background:rgba(255,255,255,.09);color:#ffcf4a}
.meridian-sv-menu svg{width:16px;height:16px;flex:none}
.meridian-sv-sep{width:1px;height:18px;background:rgba(255,255,255,.12);margin:0 2px}
.meridian-sv[data-layout=bottom] .meridian-sv-bar{padding:10px 8px 6px;gap:4px 8px}
.meridian-sv[data-layout=bottom] .meridian-sv-btn,.meridian-sv[data-layout=bottom] select{height:28px;min-width:28px;padding:0 5px}
.meridian-sv[data-layout=bottom] .meridian-sv-sep,.meridian-sv[data-layout=bottom] .meridian-sv-unit{display:none}
.meridian-sv[data-layout=bottom] .meridian-sv-hist{padding:3px 7px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.meridian-sv select{height:30px;max-width:112px;border:0;border-radius:8px;background:rgba(255,255,255,.07);color:#f2f2f6;font:600 11px system-ui,sans-serif;padding:0 6px;cursor:pointer}
.meridian-sv select:disabled{cursor:default;opacity:.75}
.meridian-sv select option{background:#12151f}
.meridian-sv-view{position:relative;flex:1;min-height:0;background:#0b0d14}
.meridian-sv-status{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);padding:5px 10px;border-radius:8px;background:rgba(18,21,31,.92);font-size:12px;pointer-events:none;opacity:0;transition:opacity .2s}
.meridian-sv-status:not(:empty){opacity:1}
.meridian-sv-handle{position:absolute;z-index:2;background:transparent;touch-action:none}
.meridian-sv[data-layout=side] .meridian-sv-handle{left:0;top:0;bottom:0;width:10px;cursor:col-resize}
.meridian-sv[data-layout=bottom] .meridian-sv-handle{left:0;right:0;top:0;height:8px;cursor:row-resize}
.meridian-sv-handle::after{content:"";position:absolute;border-radius:2px;background:rgba(255,255,255,.28)}
.meridian-sv[data-layout=side] .meridian-sv-handle::after{left:3px;top:50%;width:4px;height:40px;margin-top:-20px}
.meridian-sv[data-layout=bottom] .meridian-sv-handle::after{top:2px;left:50%;height:4px;width:40px;margin-left:-20px}
.meridian-sv-handle:hover::after,.meridian-sv-handle:focus-visible::after{background:#ffcf4a}
.meridian-sv :focus-visible{outline:2px solid #ffcf4a;outline-offset:1px}
.meridian-sv:focus{outline:none}
.meridian-sv-dot{position:absolute;width:0;height:0;pointer-events:none}
.meridian-sv-dot::before{content:"";position:absolute;left:-7px;top:-7px;width:14px;height:14px;border-radius:50%;background:#ffcf4a;border:2px solid #12151f;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.meridian-sv-dot i{position:absolute;left:-10px;top:-26px;width:20px;height:20px;transform-origin:10px 26px;background:radial-gradient(circle at 50% 100%,rgba(255,207,74,.75),rgba(255,207,74,0) 70%);clip-path:polygon(50% 100%,0 0,100% 0)}
@media (prefers-reduced-motion:reduce){.meridian-sv-status{transition:none}}
`;

  function createPanel(opts = {}) {
    const allowed = opts.allowed || (() => true);
    const sv = opts.sv || root.MeridianSV;
    const win = opts.win || (typeof window !== 'undefined' ? window : root);
    const doc = opts.doc || win.document;
    const maps = () => win.google?.maps;
    let state = null;            // {map, host, el, view, pano, listeners, start, origin, marker, opener}
    let split = 50, splitSet = false;
    let keyListener = null;

    function ensureStyle() {
      if (doc.getElementById?.('meridian-sv-style')) return;
      const style = doc.createElement('style');
      style.id = 'meridian-sv-style';
      style.textContent = CSS;
      (doc.head || doc.documentElement).append(style);
    }

    function markup() {
      return `<div class="meridian-sv-bar">
  <div class="meridian-sv-title"><b data-sv-text="title"></b><div class="meridian-sv-sub" data-sv-text="sub"></div></div>
  <div class="meridian-sv-tools" role="toolbar" aria-label="Street View controls">
    <select data-sv="date" aria-label="Coverage date" data-tip="Coverage date at this spot"></select>
    <span class="meridian-sv-sep" aria-hidden="true"></span>
    <button type="button" class="meridian-sv-btn" data-sv="back" data-tip="Back 100 m · 4" aria-label="Back 100 metres" aria-keyshortcuts="4">−100<span class="meridian-sv-unit">&nbsp;m</span></button>
    <button type="button" class="meridian-sv-btn" data-sv="forward" data-tip="Forward 100 m · 3" aria-label="Forward 100 metres" aria-keyshortcuts="3">+100<span class="meridian-sv-unit">&nbsp;m</span></button>
    <span class="meridian-sv-sep" aria-hidden="true"></span>
    <button type="button" class="meridian-sv-btn" data-sv="north" data-tip="Face north · N" aria-label="Face north" aria-keyshortcuts="N">${ICONS.north}</button>
    <button type="button" class="meridian-sv-btn" data-sv="start" data-tip="Back to where you started" aria-label="Back to start">${ICONS.start}</button>
    <span class="meridian-sv-sep" aria-hidden="true"></span>
    <button type="button" class="meridian-sv-btn" data-sv="save" data-tip="Save this view" aria-label="Save this view" aria-pressed="false">${ICONS.save}</button>
    <button type="button" class="meridian-sv-btn" data-sv="shot" data-tip="Copy a 1920×1080 screenshot · Shift-click saves a PNG" aria-label="Copy screenshot">${ICONS.shot}</button>
    <span class="meridian-sv-more">
      <button type="button" class="meridian-sv-btn" data-sv="more" data-tip="More" aria-label="More actions" aria-haspopup="menu" aria-expanded="false">${ICONS.more}</button>
      <span class="meridian-sv-menu" role="menu" hidden>
        <a role="menuitem" data-sv="maps" target="_blank" rel="noopener noreferrer">${ICONS.maps}<span>Open in Google Maps</span></a>
        <button type="button" role="menuitem" data-sv="copy">${ICONS.copy}<span>Copy Google Maps link</span></button>
      </span>
    </span>
    <button type="button" class="meridian-sv-btn" data-sv="full" data-tip="Fullscreen" aria-label="Fullscreen">${ICONS.full}</button>
  </div>
  <button type="button" class="meridian-sv-btn meridian-sv-close" data-sv="close" data-tip="Close · Esc" aria-label="Close Street View" aria-keyshortcuts="Escape">${ICONS.close}</button>
  <div class="meridian-sv-hist" data-sv-text="history"></div>
</div>
<div class="meridian-sv-view"></div>
<div class="meridian-sv-handle" role="separator" tabindex="0" aria-label="Resize Street View" aria-valuemin="25" aria-valuemax="75"></div>
<div class="meridian-sv-status" role="status" aria-live="polite"></div>`;
    }
    const q = sel => state?.el.querySelector(sel);
    const setText = (name, text) => { const n = q(`[data-sv-text="${name}"]`); if (n) n.textContent = text || ''; };

    let statusTimer = null;
    function status(text) {
      const n = q('.meridian-sv-status');
      if (!n) return;
      n.textContent = text;
      clearTimeout(statusTimer);
      if (text) statusTimer = setTimeout(() => { if (n.textContent === text) n.textContent = ''; }, 2500);
    }

    // ---------- layout ----------
    // GeoGuessr's own buttons may float over the map: keep the panel clear of
    // whatever is on top near the map's top and bottom edges.
    function insets(host, side) {
      const r = host.getBoundingClientRect?.();
      if (!r || !doc.elementFromPoint) return {top: 0, bottom: 0};
      const width = side ? r.width * split / 100 : r.width;
      const xs = [r.right - width + 14, r.right - width / 2, r.right - 14];
      const foreign = (x, y) => { const e = doc.elementFromPoint(x, y); return e && !host.contains(e) && !state?.el.contains(e); };
      const band = Math.min(r.height / 3, 160);
      let top = 0, bottom = 0;
      for (let d = 2; d < band; d += 8) {
        if (xs.some(x => foreign(x, r.top + d))) top = d + 8;
        if (xs.some(x => foreign(x, r.bottom - d))) bottom = d + 8;
      }
      return {top: Math.ceil(top), bottom: Math.ceil(bottom)};
    }
    function layout() {
      if (!state) return;
      const {host, el} = state;
      const r = host.getBoundingClientRect();
      const w = r.width, h = r.height;
      const mode = layoutFor(w, h);
      if (!splitSet) split = mode === 'side' ? 50 : 60;
      el.dataset.layout = mode;
      const side = mode === 'side';
      // The panel sits above everything (GeoGuessr's score included), so only
      // the bottom edge, where the next-round buttons are, is kept clear.
      el.style.visibility = 'hidden';
      const {bottom} = insets(host, side);
      el.style.visibility = '';
      const st = el.style;
      const width = side ? Math.round(w * split / 100) : w;
      const height = side ? h - bottom : Math.round((h - bottom) * split / 100);
      st.left = `${Math.round(r.right - width)}px`;
      st.top = `${Math.round(side ? r.top : r.bottom - bottom - height)}px`;
      st.width = `${width}px`;
      st.height = `${height}px`;
      const handle = q('.meridian-sv-handle');
      handle?.setAttribute('aria-orientation', side ? 'vertical' : 'horizontal');
      handle?.setAttribute('aria-valuenow', String(split));
      const ev = maps()?.event;
      if (state.pano && ev?.trigger) ev.trigger(state.pano, 'resize');
    }
    function setSplit(v) {
      const next = clampSplit(v);
      splitSet = true;
      if (next === split) return;
      split = next;
      layout();
    }

    // ---------- the map marker ----------
    function marker(map) {
      const M = maps();
      if (!M?.OverlayView) return null;
      class Dot extends M.OverlayView {
        constructor() { super(); this.div = null; this.pos = null; this.heading = 0; }
        onAdd() {
          this.div = doc.createElement('div');
          this.div.className = 'meridian-sv-dot';
          this.div.innerHTML = '<i></i>';
          this.getPanes?.()?.overlayLayer?.appendChild(this.div);
        }
        draw() {
          const p = this.pos && this.getProjection?.()?.fromLatLngToDivPixel(this.pos);
          if (!p || !this.div) return;
          this.div.style.left = `${p.x}px`;
          this.div.style.top = `${p.y}px`;
          const i = this.div.firstChild;
          if (i?.style) i.style.transform = `rotate(${this.heading}deg)`;
        }
        onRemove() { this.div?.remove(); this.div = null; }
        update(pos, heading) { this.pos = pos; this.heading = heading; this.draw(); }
      }
      const dot = new Dot();
      dot.setMap(map);
      return dot;
    }

    // ---------- panorama ----------
    const pos = () => { const p = state?.pano?.getPosition?.(); return p ? {lat: p.lat(), lng: p.lng()} : null; };
    const pov = () => state?.pano?.getPov?.() || {heading: 0, pitch: 0};
    function view() {
      const p = pos() || {};
      const v = pov();
      return {panoId: state?.pano?.getPano?.(), lat: p.lat, lng: p.lng, heading: v.heading, pitch: v.pitch, zoom: state?.pano?.getZoom?.() ?? 1};
    }
    function syncLink() {
      const a = q('[data-sv="maps"]');
      const url = sv?.mapsUrl?.(view());
      if (a && url) a.setAttribute('href', url);
    }
    function syncMarker() {
      const p = state?.pano?.getPosition?.();
      if (p && state.marker) state.marker.update(p, pov().heading || 0);
    }
    let dateSerial = 0, historySerial = 0;
    async function syncPano() {
      if (!state) return;
      const id = state.pano.getPano?.();
      syncLink();
      syncSaved();
      syncMarker();
      const here = pos();
      const o = state.origin;
      const away = here && o && Number.isFinite(o.lat) ? sv.distance(o, here) : 0;
      const serial = ++dateSerial;
      const info = id ? await sv.byId(id).catch(() => null) : null;
      if (!state || serial !== dateSerial) return;
      const dates = info?.times?.length ? info.times : info?.date ? [{panoId: id, date: info.date}] : [];
      const current = dates.find(d => d.panoId === id)?.date || info?.date;
      const parts = [current ? sv.formatMonth(current) : '', away > 25 ? `${fmt(away)} from ${o.what || 'the pin'}` : ''];
      setText('sub', parts.filter(Boolean).join(' · ') || 'Street View');
      const select = q('[data-sv="date"]');
      if (select) {
        const list = dates.some(d => d.panoId === id) || !current ? dates : [{panoId: id, date: current}, ...dates];
        select.innerHTML = list.length ? list.map(d => `<option value="${esc(d.panoId)}"${d.panoId === id ? ' selected' : ''}>${esc(sv.formatMonth(d.date))}</option>`).join('')
          : '<option value="">Date unknown</option>';
        select.disabled = list.length < 2;
        select.title = list.length < 2 ? 'Only one date here' : `${list.length} dates here`;
      }
    }
    const fmt = m => m < 1000 ? `${Math.round(m)} m` : m < 100000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000).toLocaleString('en-US')} km`;

    function show(target) {
      if (!state || !target?.panoId) return;
      state.pano.setPano(target.panoId);
      if (Number.isFinite(target.heading)) state.pano.setPov({heading: target.heading, pitch: Number(target.pitch) || 0});
      if (Number.isFinite(target.zoom)) state.pano.setZoom(target.zoom);
    }
    let stepping = false;
    async function step(sign) {
      const here = pos();
      if (!here || stepping) return;
      stepping = true;
      const heading = pov().heading || 0;
      const current = state.pano.getPano?.();
      try {
        for (const metres of [100, 200]) {
          const found = await sv.nearest(sv.offset(here, sign * metres, heading), 150);
          if (!state) return;
          if (found && found.panoId !== current) {
            state.pano.setPano(found.panoId);
            return;
          }
        }
        status(sign > 0 ? 'No Street View ahead' : 'No Street View behind');
      } finally { stepping = false; }
    }
    function menu(open) {
      const m = q('.meridian-sv-menu'), b = q('[data-sv="more"]');
      if (!m || !b) return false;
      const was = m.hidden === false;
      m.hidden = !open;
      b.setAttribute('aria-expanded', String(!!open));
      if (open) m.querySelector('[role="menuitem"]')?.focus();
      else if (was && m.contains(doc.activeElement)) b.focus();
      return was;
    }
    // The save button shows whether this panorama is already saved.
    function syncSaved() {
      const b = q('[data-sv="save"]');
      if (!b) return;
      const on = !!opts.isSaved?.(state?.pano?.getPano?.());
      b.classList?.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.innerHTML = on ? ICONS.saved : ICONS.save;
      if (b.dataset) b.dataset.tip = on ? 'Saved · press again to update the view' : 'Save this view';
    }
    function act(action) {
      if (!state) return;
      if (!allowed()) { close(); return; }
      if (action !== 'more') menu(false);
      if (action === 'more') menu(q('.meridian-sv-menu')?.hidden);
      else if (action === 'close') close();
      else if (action === 'forward') step(1);
      else if (action === 'back') step(-1);
      else if (action === 'north') state.pano.setPov({heading: 0, pitch: pov().pitch || 0});
      else if (action === 'start') { show(state.start); status('Back at the start'); }
      else if (action === 'copy') copy();
      else if (action === 'save') save();
      else if (action === 'shot') screenshot(false);
      else if (action === 'shot-save') screenshot(true);
      else if (action === 'full') fullscreen();
    }
    // Saves the view on screen, tagged with where the panel was opened from.
    function save() {
      if (typeof opts.save !== 'function') { status('Saving unavailable'); return; }
      const origin = state.origin || {};
      const tag = origin.what === 'the answer' ? 'answer' : origin.what === 'your guess' ? 'guess' : 'explored';
      const loc = state.pano.getLocation?.() || {};
      const count = opts.save({...view(), countryCode: origin.country || null, place: loc.description || loc.shortDescription || null, tags: [tag]});
      status(Number.isFinite(count) ? `Saved · ${count} in your list` : 'Save failed');
      syncSaved();
    }
    async function copy() {
      const url = sv.mapsUrl(view());
      try { await win.navigator.clipboard.writeText(url); status('Link copied'); }
      catch { status('Copy failed: use the Maps button'); }
    }
    // Street View draws with WebGL. Its pixels can only be read back when the
    // context keeps its drawing buffer, which keepPixels asks for while the
    // panel is open (see the getContext wrapper below).
    // A screenshot is a 1920×1080 photo of the current view, whatever the
    // panel's size: a second panorama renders it off screen, then goes away.
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    function toPng(canvas) {
      const out = doc.createElement('canvas');
      out.width = SHOT.width;
      out.height = SHOT.height;
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      return new Promise((resolve, reject) => out.toBlob(b => b ? resolve(b) : reject(new Error('empty')), 'image/png'));
    }
    // Wait until the picture stops changing (tiles loaded), at most 8 s.
    async function drawn(box) {
      const probe = doc.createElement('canvas');
      probe.width = 48; probe.height = 27;
      const ctx = probe.getContext('2d', {willReadFrequently: true});
      let last = '', same = 0;
      for (let t = 0; t < 8000; t += 250) {
        await sleep(250);
        const c = [...box.querySelectorAll('canvas')].find(c => c.width >= 100);
        if (!c) continue;
        ctx.clearRect(0, 0, 48, 27);
        ctx.drawImage(c, 0, 0, 48, 27);
        const px = ctx.getImageData(0, 0, 48, 27).data;
        const key = px.join(',');
        const blank = !px.some((v, i) => i % 4 !== 3 && v);
        same = key === last && !blank && t >= 750 ? same + 1 : 0;
        last = key;
        if (same >= 2) return c;
      }
      const c = [...box.querySelectorAll('canvas')].find(c => c.width >= 100);
      if (!c) throw new Error('no picture');
      return c;
    }
    async function photo() {
      const M = maps();
      const v = view();
      if (!M?.StreetViewPanorama || !v.panoId) throw new Error('no panorama');
      const dpr = win.devicePixelRatio || 1;
      const box = doc.createElement('div');
      box.className = 'meridian-sv-shot';
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = `position:fixed;left:0;top:0;width:${SHOT.width / dpr}px;height:${SHOT.height / dpr}px;transform:translateX(-300vw);pointer-events:none`;
      (doc.body || doc.documentElement).appendChild(box);
      let pano = null;
      try {
        pano = new M.StreetViewPanorama(box, {
          pano: v.panoId, pov: {heading: Number(v.heading) || 0, pitch: Number(v.pitch) || 0}, zoom: Number(v.zoom) || 0,
          visible: true, disableDefaultUI: true, showRoadLabels: false, clickToGo: false, linksControl: false,
          motionTracking: false, motionTrackingControl: false, scrollwheel: false
        });
        return await toPng(await drawn(box));
      } finally {
        try { pano?.setVisible?.(false); } catch {}
        box.remove();
      }
    }
    function screenshot(save) {
      if (!state) return;
      status('Taking screenshot…');
      let blob;
      try { blob = photo(); } catch { blob = Promise.reject(new Error('unavailable')); }
      blob.catch?.(() => {});
      if (save) {
        blob.then(b => {
          const a = doc.createElement('a');
          a.href = win.URL.createObjectURL(b);
          a.download = 'street-view.png';
          a.click();
          setTimeout(() => win.URL.revokeObjectURL(a.href), 1000);
          status('Screenshot saved · 1920×1080');
        }, () => status('Screenshot failed'));
        return;
      }
      // Hand the clipboard a promise so the click still counts as the user's.
      try {
        win.navigator.clipboard.write([new win.ClipboardItem({'image/png': blob})])
          .then(() => status('Screenshot copied · 1920×1080'), () => status('Copy failed: Shift-click saves it instead'));
      } catch { status('Copy failed: Shift-click saves it instead'); }
    }
    function fullscreen() {
      const el = state.el;
      if (doc.fullscreenElement === el) doc.exitFullscreen?.();
      else el.requestFullscreen?.().catch?.(() => status('Fullscreen unavailable'));
    }

    function onKey(event) {
      const action = keyAction(event, !!state);
      if (!action) return;
      if (!allowed()) { close(); return; }
      if (action === 'close' && doc.fullscreenElement === state.el) return; // the browser leaves fullscreen first
      if (action === 'close' && menu(false)) { event.preventDefault(); event.stopPropagation(); return; }
      event.preventDefault();
      event.stopPropagation();
      act(action);
    }

    function build(host) {
      ensureStyle();
      const el = doc.createElement('section');
      el.className = 'meridian-sv';
      el.setAttribute('aria-label', 'Street View');
      el.tabIndex = -1;
      el.innerHTML = markup();
      tips = root.MeridianTips?.attach(el) || null;
      const stop = e => e.stopPropagation();
      for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown', 'wheel', 'contextmenu', 'touchstart', 'keydown']) {
        el.addEventListener(type, stop, {passive: type === 'wheel' || type === 'touchstart'});
      }
      el.addEventListener('click', e => {
        const t = e.target?.closest?.('[data-sv]');
        if (!t || t.dataset.sv === 'maps') { menu(false); return; }
        if (t.dataset.sv === 'date') return;
        act(t.dataset.sv === 'shot' && e.shiftKey ? 'shot-save' : t.dataset.sv);
      });
      el.addEventListener('change', e => {
        if (e.target?.dataset?.sv !== 'date' || !e.target.value || !state) return;
        if (!allowed()) { close(); return; }
        state.pano.setPano(e.target.value);
      });
      const handle = el.querySelector('.meridian-sv-handle');
      handle?.addEventListener('pointerdown', e => {
        e.preventDefault();
        handle.setPointerCapture?.(e.pointerId);
        const move = ev => {
          const r = host.getBoundingClientRect();
          setSplit(el.dataset.layout === 'side' ? (r.right - ev.clientX) / r.width * 100 : (r.bottom - ev.clientY) / r.height * 100);
        };
        const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      });
      handle?.addEventListener('keydown', e => {
        const grow = el.dataset.layout === 'side' ? {ArrowLeft: 5, ArrowRight: -5} : {ArrowUp: 5, ArrowDown: -5};
        const next = e.key in grow ? split + grow[e.key] : e.key === 'Home' ? 25 : e.key === 'End' ? 75 : null;
        if (next == null) return;
        e.preventDefault();
        setSplit(next);
      });
      return el;
    }

    // origin: {lat, lng, label, what, history?: Promise<string|null>}
    function open(map, pano, origin = {}) {
      if (!pano?.panoId || !allowed()) return false;
      const M = maps();
      const host = map?.getDiv?.();
      if (!host || !M?.StreetViewPanorama) return false;
      if (state && state.map !== map) close();
      if (!state) {
        const el = build(host);
        keepPixels = true;
        (doc.body || doc.documentElement).appendChild(el);
        const panorama = new M.StreetViewPanorama(el.querySelector('.meridian-sv-view'), {
          pano: pano.panoId, pov: {heading: Number(pano.heading) || 0, pitch: Number(pano.pitch) || 0}, zoom: Number.isFinite(pano.zoom) ? pano.zoom : 0,
          visible: true, addressControl: false, fullscreenControl: false, enableCloseButton: false,
          motionTracking: false, motionTrackingControl: false, showRoadLabels: false, linksControl: true, panControl: false, zoomControl: true
        });
        state = {map, host, el, pano: panorama, listeners: [], marker: marker(map), opener: doc.activeElement};
        for (const [name, fn] of [['pano_changed', syncPano], ['pov_changed', () => { syncLink(); syncMarker(); }], ['position_changed', syncMarker]]) {
          const l = panorama.addListener?.(name, fn);
          if (l) state.listeners.push(l);
        }
        const relayout = () => win.requestAnimationFrame?.(layout) ?? layout();
        win.addEventListener('resize', relayout);
        win.addEventListener('scroll', relayout, true);
        state.relayout = relayout;
        keyListener = onKey;
        win.addEventListener('keydown', keyListener, true);
        const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => layout()) : null;
        ro?.observe(host);
        state.resize = ro;
        layout();
        el.focus?.({preventScroll: true});
        opts.onChange?.(true);
      } else show(pano);
      state.start = pano;
      state.origin = origin;
      setText('title', origin.label || 'Street View');
      setText('history', '');
      const serial = ++historySerial;
      Promise.resolve(origin.history).then(text => { if (state && serial === historySerial && text) setText('history', text); }).catch(() => {});
      syncPano();
      return true;
    }

    let tips = null;
    function close() {
      if (!state) return;
      tips?.hide();
      const s = state;
      state = null;
      if (keyListener) win.removeEventListener('keydown', keyListener, true);
      if (s.relayout) { win.removeEventListener('resize', s.relayout); win.removeEventListener('scroll', s.relayout, true); }
      keepPixels = false;
      keyListener = null;
      try {
        if (doc.fullscreenElement === s.el) doc.exitFullscreen?.();
        for (const l of s.listeners) l.remove?.();
        s.resize?.disconnect();
        s.marker?.setMap(null);
        s.pano.setVisible?.(false);
      } catch {}
      s.el.remove();
      if (s.opener?.isConnected && s.opener !== doc.body) s.opener.focus?.({preventScroll: true});
      opts.onChange?.(false);
    }

    return {open, close, isOpen: () => !!state, get map() { return state?.map || null; }, layout,
      get split() { return split; }, setSplit};
  }

  const api = {createPanel, keyAction, clampSplit, layoutFor, SHOT};
  root.MeridianPanel = api;
  root.createPanel = createPanel;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
