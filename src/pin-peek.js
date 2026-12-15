(function (root) {
  'use strict';
  // Pin peeks: our own OverlayView hit targets at each round's answer and
  // guess (from the RoundSet, never GeoGuessr's pin DOM). Hover or focus shows
  // a card; a click opens the Street View panel.

  const finite = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const fmt = m => !Number.isFinite(m) ? '' : m < 1000 ? `${Math.round(m)} m` : m < 100000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000).toLocaleString('en-US')} km`;

  // On a summary all rounds, on a round result the current round.
  function peekTargets(roundSet) {
    const rounds = roundSet?.rounds || [];
    const shown = roundSet?.current == null ? rounds : rounds.filter((r, i) => i === roundSet.current);
    const many = rounds.length > 1;
    const out = [];
    for (const r of shown) {
      const prefix = many ? `Round ${r.n} · ` : '';
      if (finite(r.answer)) out.push({kind: 'answer', round: r, point: r.answer, label: prefix + 'Answer'});
      if (finite(r.guess)) out.push({kind: 'guess', round: r, point: r.guess, label: prefix + 'Your guess'});
    }
    return out;
  }

  const CSS = `
.meridian-peek{position:absolute;width:34px;height:34px;margin:-21px 0 0 -17px;padding:0;border:0;border-radius:50%;background:transparent;cursor:pointer;z-index:5}
.meridian-peek:hover,.meridian-peek:focus-visible{box-shadow:0 0 0 2px rgba(255,207,74,.95),0 0 0 6px rgba(255,207,74,.25)}
.meridian-peek:focus-visible{outline:none}
.meridian-peek-card{position:absolute;z-index:10;width:240px;padding:0 0 9px;border-radius:12px;overflow:hidden;background:rgba(18,21,31,.96);color:#f2f2f6;font:500 12px/1.4 system-ui,-apple-system,sans-serif;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 8px 24px rgba(0,0,0,.4);pointer-events:none;transform:translate(-50%,calc(-100% - 26px))}
.meridian-peek-card.below{transform:translate(-50%,22px)}
.meridian-peek-card img{display:block;width:240px;height:120px;object-fit:cover;background:#0b0d14}
.meridian-peek-card b{display:block;padding:8px 12px 0;font-weight:650;font-size:13px}
.meridian-peek-card p{margin:2px 12px 0;color:#c9ccd8}
.meridian-peek-card .meridian-peek-hist{margin-top:6px;padding:5px 8px;border-radius:7px;background:rgba(255,207,74,.08);border:1px solid rgba(255,207,74,.18);color:#e5e6ee;font-size:11px}
.meridian-peek-card .meridian-peek-hint{margin-top:6px;color:#ffcf4a;font-size:11px;font-weight:600}
`;

  function createPinPeek(opts = {}) {
    const sv = opts.sv || root.MeridianSV;
    const win = opts.win || (typeof window !== 'undefined' ? window : root);
    const doc = opts.doc || win.document;
    const allowed = opts.allowed || (() => true);
    const layers = new Map(); // map -> {overlay, key}

    function ensureStyle() {
      if (doc.getElementById?.('meridian-peek-style')) return;
      const style = doc.createElement('style');
      style.id = 'meridian-peek-style';
      style.textContent = CSS;
      (doc.head || doc.documentElement).append(style);
    }

    // The panorama a target opens: the answer's own pano and view when known.
    async function resolve(t) {
      const a = t.point;
      if (t.kind === 'answer' && a.panoId) {
        const p = await sv.byId(a.panoId).catch(() => null);
        if (p) return {...p, heading: Number.isFinite(a.heading) ? a.heading : p.heading, pitch: Number(a.pitch) || 0,
          zoom: Number.isFinite(a.zoom) ? a.zoom : 0, distance: 0};
      }
      return sv.nearest(a);
    }
    function origin(t) {
      const history = t.kind === 'answer' && opts.history ? opts.history(t.point) : null;
      return {lat: t.point.lat, lng: t.point.lng, label: t.label, what: t.kind === 'answer' ? 'the answer' : 'your guess', history,
        country: t.kind === 'answer' ? t.round.answer?.country || null : null};
    }

    function cardHtml(t, pano, history) {
      const lines = [];
      const r = t.round;
      if (t.kind === 'answer') {
        const bits = [Number.isFinite(r.score) ? `${Math.round(r.score).toLocaleString('en-US')} pts` : '', Number.isFinite(r.distance) ? `guess ${fmt(r.distance)} away` : ''];
        if (bits.some(Boolean)) lines.push(bits.filter(Boolean).join(' · '));
      }
      if (pano === undefined) lines.push('Looking for Street View…');
      else if (!pano) lines.push('No Street View within 250 km');
      else {
        const date = sv.formatMonth(pano.date);
        const where = t.kind === 'guess' ? (pano.distance < 25 ? 'On coverage' : `Nearest coverage ${fmt(pano.distance)} away`) : (pano.distance > 25 ? `Street View ${fmt(pano.distance)} away` : '');
        const text = [where, date].filter(Boolean).join(' · ');
        if (text) lines.push(text);
      }
      const thumb = pano && sv.thumbUrl(pano);
      return `${thumb ? `<img alt="" src="${esc(thumb)}">` : ''}<b>${esc(t.label)}</b>${lines.map(l => `<p>${esc(l)}</p>`).join('')}${
        history ? `<p class="meridian-peek-hist">${esc(history)}</p>` : ''}${pano ? '<p class="meridian-peek-hint">Click to open Street View</p>' : ''}`;
    }

    function overlayFor(map) {
      const M = win.google?.maps;
      if (!M?.OverlayView) return null;
      class Peeks extends M.OverlayView {
        constructor() { super(); this.targets = []; this.nodes = []; this.card = null; this.hover = null; }
        onAdd() {
          const panes = this.getPanes?.() || {};
          this.card = doc.createElement('div');
          this.card.className = 'meridian-peek-card';
          this.card.setAttribute('role', 'tooltip');
          this.card.hidden = true;
          (panes.floatPane || panes.overlayMouseTarget)?.appendChild(this.card);
          this.pane = panes.overlayMouseTarget || panes.floatPane;
          this.render();
        }
        // Not named set(): OverlayView is an MVCObject, whose setMap() calls
        // this.set('map', map). Overriding set() meant the overlay never joined
        // the map, so on real Google Maps no targets were ever drawn.
        setTargets(targets) { this.targets = targets; if (this.pane) this.render(); }
        render() {
          for (const n of this.nodes) n.remove();
          this.nodes = this.targets.map((t, i) => {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'meridian-peek';
            b.dataset.peek = String(i);
            b.setAttribute('aria-label', `${t.label}: open Street View`);
            b.setAttribute('aria-describedby', 'meridian-peek-card');
            M.OverlayView.preventMapHitsAndGesturesFrom?.(b);
            b.addEventListener('mouseenter', () => this.showCard(i));
            b.addEventListener('focus', () => this.showCard(i));
            b.addEventListener('mouseleave', () => this.hideCard(i));
            b.addEventListener('blur', () => this.hideCard(i));
            b.addEventListener('keydown', e => e.stopPropagation());
            b.addEventListener('click', e => { e.stopPropagation(); e.preventDefault?.(); this.openAt(i); });
            this.pane.appendChild(b);
            return b;
          });
          this.draw();
        }
        draw() {
          const proj = this.getProjection?.();
          if (!proj) return;
          this.targets.forEach((t, i) => {
            const p = proj.fromLatLngToDivPixel(new M.LatLng(t.point.lat, t.point.lng));
            const n = this.nodes[i];
            if (p && n) { n.style.left = `${p.x}px`; n.style.top = `${p.y}px`; }
          });
          if (this.hover != null) this.place(this.hover);
        }
        place(i) {
          const proj = this.getProjection?.();
          const t = this.targets[i];
          if (!proj || !t || !this.card) return;
          const ll = new M.LatLng(t.point.lat, t.point.lng);
          const p = proj.fromLatLngToDivPixel(ll);
          const c = proj.fromLatLngToContainerPixel?.(ll) || p;
          const div = map.getDiv?.();
          const width = div?.clientWidth || 1000;
          const shift = Math.max(128 - c.x, Math.min(0, width - 128 - c.x));
          this.card.classList.toggle('below', c.y < 230);
          this.card.style.left = `${p.x + shift}px`;
          this.card.style.top = `${p.y}px`;
        }
        async showCard(i) {
          if (!allowed()) return;
          const t = this.targets[i];
          this.hover = i;
          this.card.id = 'meridian-peek-card';
          this.card.hidden = false;
          this.card.innerHTML = cardHtml(t, undefined);
          this.place(i);
          const [pano, history] = await Promise.all([resolve(t).catch(() => null),
            t.kind === 'answer' && opts.history ? Promise.resolve(opts.history(t.point)).catch(() => null) : null]);
          if (this.hover !== i || !this.card) return;
          this.card.innerHTML = cardHtml(t, pano, history);
          const img = this.card.querySelector('img');
          img?.addEventListener('error', () => img.remove());
        }
        hideCard(i) {
          if (this.hover !== i || !this.card) return;
          this.hover = null;
          this.card.hidden = true;
        }
        async openAt(i) {
          const t = this.targets[i];
          if (!t || !allowed()) return;
          const pano = await resolve(t).catch(() => null);
          if (!allowed() || !layers.has(map)) return;
          if (!pano) { if (this.card) { this.hover = i; this.card.hidden = false; this.card.innerHTML = cardHtml(t, null); this.place(i); } return; }
          this.hideCard(i);
          opts.open?.(map, pano, origin(t));
        }
        onRemove() {
          for (const n of this.nodes) n.remove();
          this.nodes = [];
          this.card?.remove();
          this.card = null;
          this.pane = null;
        }
      }
      const overlay = new Peeks();
      overlay.setMap(map);
      return overlay;
    }

    // GeoGuessr draws its pins above every map pane, so on the real page its
    // pin gets the pointer first (and opens Google Maps in a new tab). Pointer
    // events on one of our targets go to the target instead: caught on the
    // window before the page sees them. Ctrl, Cmd or Shift keeps GeoGuessr's
    // own click; our toolbar, card and panel are never taken over.
    // GeoGuessr's pin may live outside the map element and is drawn above
    // its point (a flag or avatar on a stem), so the zone covers the whole
    // pin graphic: 22 px either side, from 56 px above the point to 12 below.
    // When two pins overlap, the one whose point is closest wins.
    const ZONE = {x: 22, up: 56, down: 12}, POINT_Y = 21; // our target's point sits 21 px below its top
    let hovered = null;
    function hit(e) {
      if (!layers.size || !Number.isFinite(e.clientX) || !allowed()) return null;
      const top = doc.elementFromPoint?.(e.clientX, e.clientY);
      if (!top || top.closest?.('.meridian-peek, .meridian-layers, .meridian-peek-card, .meridian-sv')) return null;
      let best = null, bestD = Infinity;
      for (const [map, layer] of layers) {
        const box = map.getDiv?.()?.getBoundingClientRect?.();
        if (!box || e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) continue;
        for (const n of layer.overlay.nodes) {
          const r = n.getBoundingClientRect();
          if (!r.width) continue;
          const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + POINT_Y);
          if (Math.abs(dx) > ZONE.x || dy < -ZONE.up || dy > ZONE.down) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) { best = n; bestD = d; }
        }
      }
      return best;
    }
    if (win.addEventListener && !win.meridianPeekPointer) {
      win.meridianPeekPointer = true;
      win.addEventListener('mousemove', e => {
        const n = hit(e);
        if (n === hovered) return;
        hovered?.dispatchEvent(new win.MouseEvent('mouseleave'));
        hovered = n;
        n?.dispatchEvent(new win.MouseEvent('mouseenter'));
      }, true);
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        win.addEventListener(type, e => {
          if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const n = hit(e);
          if (!n) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (type === 'click') n.click();
        }, true);
      }
    }

    // Show the targets for this RoundSet on this map (or none).
    function show(map, roundSet) {
      const targets = allowed() ? peekTargets(roundSet) : [];
      const key = JSON.stringify(targets.map(t => [t.kind, t.round.n, t.point.lat, t.point.lng]));
      let layer = layers.get(map);
      if (!targets.length) { clear(map); return 0; }
      if (layer?.key === key) return targets.length;
      ensureStyle();
      if (!layer) {
        const overlay = overlayFor(map);
        if (!overlay) return 0;
        layer = {overlay};
        layers.set(map, layer);
      }
      layer.key = key;
      layer.overlay.setTargets(targets);
      return targets.length;
    }
    function clear(map) {
      const layer = layers.get(map);
      if (!layer) return;
      layers.delete(map);
      try { layer.overlay.setMap(null); } catch {}
    }
    return {show, clear, origin};
  }

  const api = {createPinPeek, peekTargets};
  root.MeridianPinPeek = api;
  root.createPinPeek = createPinPeek;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
