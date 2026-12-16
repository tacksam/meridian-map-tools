'use strict';
// Exercise the real bundle on a generated, offline result screen. The only
// substitutes are the location, userscript manager, the Google Maps SDK
// (map, Street View, coverage, overlays), page responses and, while their
// tracks have not landed, the placeholder modules (see stubs below).
//
//   npm run check:map                  run the checks at three sizes
//   npm run check:map -- --screenshot  also write docs/*.png
//   npm run check:map -- --page FILE   write the fixture page (for a browser)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {spawn} = require('node:child_process');
const build = require('./build');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const placeholder = file => /placeholder until its track lands/.test(read(file));

// ---------- stubs for modules other tracks still own ----------
const STUBS = {
  'src/round-data.js': `
globalThis.MeridianRoundData = {
  decodePanoId(id) { return /^([0-9a-f]{2})+$/i.test(id || '') ? String(id).match(/../g).map(h => String.fromCharCode(parseInt(h, 16))).join('') : id; },
  fromGame(json) {
    const guesses = json?.player?.guesses, rounds = json?.rounds;
    if (!Array.isArray(guesses) || !guesses.length || !Array.isArray(rounds)) return null;
    return {key: json.token, kind: 'game', current: json.state === 'finished' ? null : guesses.length - 1,
      rounds: guesses.map((g, i) => {
        const r = rounds[i];
        return {n: i + 1, answer: {lat: r.lat, lng: r.lng, panoId: r.panoId ? this.decodePanoId(r.panoId) : null, heading: r.heading,
          pitch: r.pitch, zoom: r.zoom, country: (r.streakLocationCode || r.countryCode || '').toUpperCase() || null},
          guess: Number.isFinite(g.lat) ? {lat: g.lat, lng: g.lng} : null, score: g.roundScoreInPoints ?? null, distance: g.distanceInMeters ?? null};
      })};
  }
};`,
  'src/results.js': `
function observeResults(allowed, onRounds) {
  const original = window.fetch;
  let pending = null, showing = null;
  const route = () => location.pathname.match(/^\\/(?:game|results|challenge)\\/([^/]+)/)?.[1];
  function sync() {
    const key = route();
    if (showing && (!allowed() || key !== showing)) { showing = null; onRounds(null); }
    if (!pending || !allowed() || pending.key !== key) return;
    const {copy} = pending;
    pending = null;
    showing = key;
    copy.json().then(json => { if (showing === key && allowed()) onRounds(globalThis.MeridianRoundData.fromGame(json)); });
  }
  window.fetch = function (input, init) {
    const response = original.apply(this, arguments);
    const key = route();
    if (key && String(input).endsWith('/api/v3/games/' + key)) response.then(res => { pending = {key, copy: res.clone()}; sync(); });
    return response;
  };
  return sync;
}`,
  'src/history-near.js': `
globalThis.createHistoryNear = () => ({
  available: async () => true,
  near: async () => ({count: 14, avgScore: 2914, rightCountryPct: 64, topGuessed: [{code: 'AU', n: 9}, {code: 'NZ', n: 3}], closest: []})
});`,
  'src/map-style.js': `
globalThis.createMapStyle = (C, terrain) => {
  const ids = {road: 'roadmap', satellite: 'hybrid', terrain: 'terrain'};
  const st = entry => entry.style || (entry.style = {});
  return {
    setType(map, entry, type) {
      if (!('originalType' in st(entry))) st(entry).originalType = map.getMapTypeId();
      map.setMapTypeId(ids[type] || 'roadmap');
      st(entry).relief = false;
    },
    setCoverage(map, entry, on, opacity) {
      const s = st(entry);
      if (on && !s.coverage) { s.coverage = new window.google.maps.StreetViewCoverageLayer(); s.coverage.setMap(map); }
      if (!on && s.coverage) { s.coverage.setMap(null); s.coverage = null; }
      s.coverage?.setOpacity?.(opacity);
    },
    setRugged(map, entry, on, opacity) {
      const s = st(entry);
      if (s.rugged) { removeOverlay(map, s.rugged); s.rugged = null; }
      if (on) { s.rugged = createOverlay('meridian-rugged', terrain.paintRugged, opacity, () => true); map.overlayMapTypes.push(s.rugged); }
    },
    release(map, entry) {
      const s = st(entry);
      this.setCoverage(map, entry, false);
      this.setRugged(map, entry, false);
      if ('originalType' in s) map.setMapTypeId(s.originalType);
      entry.style = {};
    },
    label: type => ({road: 'Road', satellite: 'Satellite', terrain: 'Terrain'})[type]
  };
};`
};
// The real results.js is used once it speaks RoundSets (Track A).
const stubbed = Object.keys(STUBS).filter(file => file === 'src/results.js' ? !/MeridianRoundData/.test(read(file)) : placeholder(file));
function bundle() {
  let out = build();
  for (const file of stubbed) {
    const source = read(file);
    if (!out.includes(source)) throw new Error('cannot find ' + file + ' in the bundle');
    out = out.replace(source, () => STUBS[file] + '\n');
  }
  return out;
}

const page = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>Meridian Map Tools · synthetic result</title>
<style>
body { margin:0; color:#17382e; background:#f5f4ed; font:16px system-ui; overflow:hidden }
header { height:68px; display:flex; align-items:center; justify-content:space-between; padding:0 24px }
small { text-transform:uppercase; font: bold 12px monospace; letter-spacing:.11em }
#stage { position:relative }
#map { position:relative; height:calc(100vh - 68px); overflow:hidden; background:#f3eedd; cursor:grab }
#scene { position:absolute; width:1024px; height:512px }
#scene > * { position:absolute; left:0; top:0 }
#basemap { width:1024px; height:512px }
#tiles { display:grid; grid-template-columns:repeat(4,256px) }
#roads, #coverage, #drawings { width:1024px; height:512px; font:500 15px system-ui; pointer-events:none }
#map.hybrid #towns { fill:#fff; stroke:#0008 }
#map.hybrid .road-fill { stroke:#ffffffb0 }
#map.hybrid .river { stroke:#2f5d7a }
#towns { fill:#26372e; paint-order:stroke; stroke:#fffbe6; stroke-width:4; stroke-linejoin:round }
#coverage { display:none } #coverage.on { display:block }
.pane { width:0; height:0 }
#bar { position:absolute; left:50%; bottom:16px; transform:translateX(-50%); display:flex; gap:10px; align-items:center;
  padding:10px 14px; border-radius:14px; background:#fffdf6; box-shadow:0 2px 10px #0003; z-index:5; white-space:nowrap }
#bar[hidden] { display:none }
#bar button { font:600 14px system-ui; padding:8px 14px; border-radius:10px; border:0; background:#3d8a5f; color:#fff }
.gmc { position:absolute; left:0; top:0; z-index:1 }
@media(max-width:600px){header {padding:0 10px} small {display:none} #bar { bottom:8px; padding:6px 8px } #bar span { display:none }}
</style>
<header data-qa="perform-guess"><strong>Meridian Map Tools</strong><small>Synthetic result</small></header>
<div id="stage"><div id="map"><div class="gm-style" id="gm"><div id="scene">
<canvas id="basemap" width="1024" height="512"></canvas>
<div id="tiles"></div>
<svg id="roads" viewBox="0 0 1024 512" xmlns="http://www.w3.org/2000/svg">
  <path class="river" d="M470 -10 Q456 60 509 100 T569 205 Q617 246 603 290 T509 392 Q430 398 451 540"
    stroke="#6bacca" fill="none" stroke-width="8"/>
  <g stroke="#fff9ee" fill="none" stroke-width="2" class="road-fill">
    <path id="minor" d="M30 0L45 80L274 85L335 111L383 150L404 189L475 180L495 285L530 345L671 273L687 151L645 134L590 25L619 0
      M90 520L122 420L48 260L89 172L274 85 M265 522L326 377L380 441L502 478L530 345L710 486L730 520
      M724 298L769 207L900 264 M846 0L852 74L769 207L760 184L687 151 M852 74L965 118L1015 95
      M850 520L890 405L1024 371 M589 25L467 33L439 102L495 134L475 180"/>
    <use href="#highway" stroke="#af883e" stroke-width="6"/>
    <path id="highway" stroke-width="4" d="M-20 440 L260 419 Q293 416 326 377 L406 326 Q432 285 495 285 L671 273
      Q694 273 724 298 L823 311 Q860 315 900 264 L1040 205 M406 326 L410 250 L383 150 L439 102 L460 -5
      M823 311 L825 342 Q825 363 890 405 L926 520"/>
  </g>
  <g id="towns">
    <text x="400" y="126">Cedar Hill</text><text x="707" y="144">Saddle Creek</text>
    <text x="370" y="365">Wattle Flat</text><text x="838" y="337">Glenvale</text>
    <text x="644" y="458">East Ridge</text><text x="216" y="454">Red Bank</text>
  </g>
  <g id="pins"></g>
</svg>
<svg id="coverage" viewBox="0 0 1024 512"><g fill="none" stroke="#1a73e8" stroke-linecap="round" stroke-linejoin="round">
  <use href="#minor" stroke-width="3"/><use href="#highway" stroke-width="4"/></g></svg>
<svg id="drawings" viewBox="0 0 1024 512"></svg>
<div class="pane" id="overlayLayer"></div><div class="pane" id="overlayMouseTarget" style="z-index:3"></div><div class="pane" id="floatPane" style="z-index:4"></div>
</div></div><div class="gmc" id="controls-lt"></div></div>
<div id="bar" hidden><span>Round results</span><button data-qa="play-again-button" hidden>Play again</button><button data-qa="close-round-result">Next round</button></div>
</div>`;

function fixture() {
  const K = 2000, LAT0 = -33, LNG0 = 150;
  const toLL = (x, y) => ({lat: LAT0 - y / K, lng: LNG0 + x / K});
  const toPx = ll => ({x: (ll.lng - LNG0) * K, y: (LAT0 - ll.lat) * K});
  const $ = id => document.getElementById(id);
  const nocontrols = location.hash.includes('nocontrols');
  // 1.x preferences: elevation on and imperial units migrate to 2.0.
  localStorage.setItem('meridianPublicLayers', JSON.stringify({enabled: {terrain: true, ruler: true, plonkit: true}, elevation: true, rugged: false, units: 'imperial', opacity: 50}));

  // ---------- the synthetic world ----------
  const height = (x, y) => {
    const ridge = x + 0.58 * y + 30 * Math.sin(y / 38) + 10 * Math.cos(x / 16 + y / 8);
    return 70 + 1780 * Math.exp(-(((ridge - 878) / 126) ** 2)) + 625 * Math.exp(-(((ridge - 398) / 135) ** 2)) + 40 * Math.sin(x / 37 + y / 23);
  };
  function paintBase(type) {
    const ctx = $('basemap').getContext('2d');
    ctx.clearRect(0, 0, 1024, 512);
    $('map').className = type;
    if (type === 'roadmap') return;
    const img = ctx.createImageData(1024, 512);
    for (let y = 0; y < 512; y++) for (let x = 0; x < 1024; x++) {
      const h = height(x, y), dx = height(x + 1, y) - h, dy = height(x, y + 1) - h;
      const shade = Math.max(0, Math.min(1, 0.72 + (-dx + -dy) * 0.012));
      let r, g, b;
      if (type === 'terrain') {
        const t = Math.min(1, h / 1900);
        r = 222 - 40 * t; g = 230 - 50 * t; b = 205 - 40 * t;
        r *= shade; g *= shade; b *= shade;
        if (Math.abs((h % 200) - 100) > 97) { r -= 25; g -= 25; b -= 25; }
      } else {
        const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453 % 1;
        const field = (Math.floor(x / 37 + Math.sin(y / 50) * 2) + Math.floor(y / 29)) % 3;
        r = [74, 96, 118][field] + 30 * n; g = [92, 104, 112][field] + 24 * n; b = [52, 58, 70][field] + 16 * n;
        const t = Math.min(1, h / 1900);
        r = (r * (1 - t) + 128 * t) * shade; g = (g * (1 - t) + 118 * t) * shade; b = (b * (1 - t) + 104 * t) * shade;
      }
      img.data.set([r, g, b, 255], (y * 1024 + x) * 4);
    }
    ctx.putImageData(img, 0, 0);
  }

  // Street View points along every road, one per 6 px (about 330 m).
  const panos = [];
  function samplePanos() {
    for (const id of ['highway', 'minor']) {
      const p = $(id), len = p.getTotalLength();
      for (let s = 0; s < len; s += 6) {
        const a = p.getPointAtLength(s), b = p.getPointAtLength(Math.min(len, s + 2));
        if (a.x < 0 || a.y < 0 || a.x > 1024 || a.y > 512 || Math.hypot(b.x - a.x, b.y - a.y) > 4) continue;
        panos.push({id: 'sv-' + panos.length, ...toLL(a.x, a.y), heading: (Math.atan2(b.x - a.x, a.y - b.y) * 180 / Math.PI + 360) % 360});
      }
    }
  }
  const metres = (a, b) => {
    const rad = d => d * Math.PI / 180, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
  };

  // ---------- Google Maps SDK stubs ----------
  class LatLng {
    constructor(a, b) { const o = typeof a === 'object' ? a : {lat: a, lng: b}; this._lat = +(typeof o.lat === 'function' ? o.lat() : o.lat); this._lng = +(typeof o.lng === 'function' ? o.lng() : o.lng); }
    lat() { return this._lat; } lng() { return this._lng; }
  }
  const plain = ll => ll instanceof LatLng ? {lat: ll.lat(), lng: ll.lng()} : {lat: +ll.lat, lng: +ll.lng};
  class LatLngBounds {
    constructor() { this.points = []; }
    extend(p) { this.points.push(plain(p)); return this; }
  }
  // Like google.maps.MVCObject: values go through set()/get(), and setMap()
  // is set('map', map). A subclass that overrides set() breaks, as on Google.
  class Events {
    set(key, value) { (this._v ||= {})[key] = value; this[key + '_changed']?.(); }
    get(key) { return this._v?.[key]; }
    addListener(name, fn) { (this._h ||= {})[name] ||= []; this._h[name].push(fn); return {remove: () => { this._h[name] = this._h[name].filter(f => f !== fn); }}; }
    _fire(name, ...args) { for (const fn of [...(this._h?.[name] || [])]) fn(...args); }
  }
  class MVCArray {
    constructor(onChange) { this.a = []; this.onChange = onChange; }
    push(v) { this.a.push(v); this.onChange?.(); return this.a.length; }
    getAt(i) { return this.a[i]; }
    getLength() { return this.a.length; }
    removeAt(i) { const [v] = this.a.splice(i, 1); this.onChange?.(); return v; }
    getArray() { return this.a; }
  }
  const view = {x: 0, y: 0};
  const overlays = new Set();
  let theMap = null;
  function setView(cx, cy) {
    const box = $('map');
    view.x = Math.min(0, Math.max(box.clientWidth - 1024, Math.round(box.clientWidth / 2 - cx)));
    view.y = Math.min(0, Math.max(box.clientHeight - 512, Math.round(box.clientHeight / 2 - cy)));
    $('scene').style.transform = `translate(${view.x}px,${view.y}px)`;
  }
  class ResultMap extends Events {
    constructor() {
      super();
      theMap = this;
      this.type = 'roadmap';
      this.zoom = 12;
      this.opts = {};
      this.fitted = null;
      const tiles = $('tiles'), list = [];
      this.overlayMapTypes = {
        getLength: () => list.length, getAt: i => list[i],
        removeAt(i) { list.splice(i, 1); tiles.replaceChildren(); },
        push(type) {
          list.push(type);
          tiles.dataset.layer = type.name;
          for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) tiles.append(type.getTile({x, y: y + 512}, 10, document));
        }
      };
      if (!nocontrols) {
        const lt = new MVCArray(() => $('controls-lt').replaceChildren(...lt.getArray()));
        this.controls = [];
        this.controls[1] = lt;
      }
      setView(654, 306);
      const at = e => { const r = $('scene').getBoundingClientRect(); return new LatLng(toLL(e.clientX - r.left, e.clientY - r.top)); };
      $('map').addEventListener('click', e => this._fire('click', {latLng: at(e)}));
      $('map').addEventListener('dblclick', e => this._fire('dblclick', {latLng: at(e)}));
    }
    getDiv() { return $('map'); }
    get(key) { return this.opts[key]; }
    set(key, value) { this.opts[key] = value; }
    setOptions(o) { Object.assign(this.opts, o); $('map').style.cursor = o.draggableCursor || ''; }
    getZoom() { return this.zoom; }
    setZoom(z) { this.zoom = z; }
    getMapTypeId() { return this.type; }
    setMapTypeId(id) { this.type = id; paintBase(id); this._fire('maptypeid_changed'); setTimeout(() => this._fire('idle'), 0); }
    panTo(p) { const px = toPx(plain(p)); setView(px.x, px.y); redraw(); }
    fitBounds(bounds) {
      const pts = bounds.points.map(toPx);
      this.fitted = bounds.points;
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      setView((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
      redraw();
    }
  }
  const redraw = () => { for (const o of overlays) o.draw(); };
  class OverlayView extends Events {
    static preventMapHitsAndGesturesFrom(el) { for (const t of ['click', 'dblclick', 'mousedown']) el.addEventListener(t, e => e.stopPropagation()); }
    setMap(map) { this.set('map', map || null); }
    map_changed() {
      const map = this.get('map');
      if (this._map) { overlays.delete(this); this.onRemove?.(); this._map = null; }
      if (map) { this._map = map; overlays.add(this); this.onAdd?.(); this.draw?.(); }
    }
    getMap() { return this.get('map'); }
    getPanes() { return this._map ? {overlayLayer: $('overlayLayer'), overlayMouseTarget: $('overlayMouseTarget'), floatPane: $('floatPane')} : null; }
    getProjection() {
      return {
        fromLatLngToDivPixel: ll => toPx(plain(ll)),
        fromLatLngToContainerPixel: ll => { const p = toPx(plain(ll)); return {x: p.x + view.x, y: p.y + view.y}; }
      };
    }
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  class Polyline { constructor(o) { this.o = o; this.setMap(o.map); }
    setMap(map) { this.el?.remove(); this.el = null; if (!map) return;
      this.el = document.createElementNS(SVGNS, 'polyline');
      this.el.setAttribute('points', this.o.path.map(p => { const q = toPx(plain(p)); return q.x + ',' + q.y; }).join(' '));
      this.el.setAttribute('fill', 'none'); this.el.setAttribute('stroke', this.o.strokeColor || this.o.icons?.[0]?.icon?.strokeColor); this.el.setAttribute('stroke-width', this.o.strokeWeight);
      $('drawings').append(this.el); } }
  class Circle { constructor(o) { this.o = o; this.setMap(o.map); }
    setMap(map) { this.el?.remove(); this.el = null; if (!map) return;
      const q = toPx(plain(this.o.center));
      this.el = document.createElementNS(SVGNS, 'circle');
      Object.entries({cx: q.x, cy: q.y, r: 4, fill: this.o.strokeColor}).forEach(([k, v]) => this.el.setAttribute(k, v));
      $('drawings').append(this.el); } }
  class StreetViewCoverageLayer { setMap(map) { $('coverage').classList.toggle('on', !!map); } }

  // Panorama data in the shape StreetViewService returns. Each point has a
  // second, older date with its own id.
  const months = [new Date(2023, 3, 1), new Date(2019, 9, 1)];
  function panoData(id) {
    const [base, old] = String(id).split('@');
    const p = base === 'answer-pano' ? answerPano : panos.find(q => q.id === base);
    if (!p) return null;
    return {location: {pano: id, latLng: new LatLng(p.lat, p.lng), description: 'Synthetic road'},
      tiles: {centerHeading: p.heading}, imageDate: old ? '2019-10' : '2023-04',
      time: [{pano: base + '@2019', Xy: months[1]}, {pano: base, Xy: months[0]}]};
  }
  let answerPano = null;
  class StreetViewService {
    getPanorama(req, cb) {
      let data = null;
      if (req.pano) data = panoData(req.pano);
      else {
        const at = plain(req.location);
        let best = null, bestD = Infinity;
        for (const p of [...panos, answerPano].filter(Boolean)) { const d = metres(at, p); if (d < bestD) { bestD = d; best = p; } }
        if (best && bestD <= req.radius) data = panoData(best.id);
      }
      window.svCalls = (window.svCalls || 0) + 1;
      cb?.(data, data ? 'OK' : 'ZERO_RESULTS');
      return data ? Promise.resolve({data}) : Promise.reject(new Error('ZERO_RESULTS'));
    }
  }
  // A painted stand-in for Street View: sky, hills, a road. Old dates are autumn.
  class StreetViewPanorama extends Events {
    constructor(el, o) {
      super();
      this.el = el;
      this.canvas = document.createElement('canvas');
      this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
      el.append(this.canvas);
      this.pov = {...o.pov};
      this.zoom = o.zoom || 0;
      window.lastPanorama = this;
      new ResizeObserver(() => this.paint()).observe(el);
      this.setPano(o.pano);
    }
    setPano(id) { this.pano = id; const d = panoData(id); this.pos = d?.location.latLng; this._fire('pano_changed'); this._fire('position_changed'); this.paint(); }
    getPano() { return this.pano; }
    getLocation() { return {pano: this.pano, latLng: this.pos, description: 'Wattle Flat Road'}; }
    getPosition() { return this.pos; }
    setPov(p) { this.pov = {...p}; this._fire('pov_changed'); this.paint(); }
    getPov() { return this.pov; }
    setZoom(z) { this.zoom = z; }
    getZoom() { return this.zoom; }
    setVisible(v) { this.visible = v; }
    paint() {
      const c = this.canvas, w = c.width = this.el.clientWidth, h = c.height = this.el.clientHeight;
      if (!w || !h) return;
      const ctx = c.getContext('2d'), old = String(this.pano).includes('@');
      const horizon = h * 0.55 + (this.pov.pitch || 0) * h / 90;
      const sky = ctx.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, old ? '#8fb0cf' : '#6fa4d8'); sky.addColorStop(1, '#e9eef0');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, horizon);
      const shift = (this.pov.heading || 0) / 360 * w * 3;
      for (const [amp, freq, col, base] of [[0.12, 1.3, old ? '#a59a7a' : '#8fa392', 0], [0.07, 2.7, old ? '#8d7c4f' : '#6f8a5c', 0.02]]) {
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, horizon);
        for (let x = 0; x <= w; x += 4) ctx.lineTo(x, horizon - h * (base + amp * (0.6 + 0.4 * Math.sin((x + shift) / w * freq * 6.28) * Math.cos((x + shift) / w * 2.1))));
        ctx.lineTo(w, horizon); ctx.fill();
      }
      ctx.fillStyle = old ? '#b49a5c' : '#9aa865'; ctx.fillRect(0, horizon, w, h - horizon);
      ctx.fillStyle = '#5d5f63'; ctx.beginPath(); ctx.moveTo(w * 0.49, horizon); ctx.lineTo(w * 0.51, horizon); ctx.lineTo(w * 0.95, h); ctx.lineTo(w * 0.05, h); ctx.fill();
      ctx.strokeStyle = '#f1f1ea'; ctx.lineWidth = 3; ctx.setLineDash([18, 22]); ctx.beginPath(); ctx.moveTo(w / 2, horizon + 4); ctx.lineTo(w / 2, h); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#4a4033';
      for (let i = 0; i < 6; i++) { const t = (i + 1) / 7, x = w * (0.5 + 0.47 * t * t), y = horizon + (h - horizon) * t * t; ctx.fillRect(x, y - 60 * t * t - 10, 3 + 4 * t, 60 * t * t + 10); }
      ctx.fillStyle = '#0008'; ctx.font = '600 11px system-ui'; ctx.fillText('Synthetic Street View · ' + (old ? 'Oct 2019' : 'Apr 2023'), 10, h - 10);
    }
  }
  window.google = {maps: {Map: ResultMap, ControlPosition: {LEFT_TOP: 1}, Size: class {}, LatLng, LatLngBounds, OverlayView,
    Polyline, Circle, StreetViewService, StreetViewPanorama, StreetViewCoverageLayer, MVCObject: Events, SymbolPath: {CIRCLE: 0},
    StreetViewPreference: {NEAREST: 'nearest'}, StreetViewSource: {GOOGLE: 'google', OUTDOOR: 'outdoor'},
    event: {trigger: (obj, name, ...args) => obj?._fire?.(name, ...args)}}};

  // ---------- GeoGuessr's side: pins, result bar, game responses ----------
  const ROUNDS = [
    {a: [513, 234], g: [795, 379], cc: 'au', score: 3810},
    {a: [300, 120], g: [230, 300], cc: 'nz', score: 4120},
    {a: [880, 140], g: [700, 90], cc: 'au', score: 4630},
    {a: [620, 430], g: [480, 380], cc: 'za', score: 2950},
    {a: [150, 420], g: [330, 440], cc: 'au', score: 4402}
  ];
  window.drawPins = count => {
    const pins = $('pins');
    pins.innerHTML = '';
    ROUNDS.slice(0, count).forEach((r, i) => {
      const many = count > 1 || window.summary;
      pins.insertAdjacentHTML('beforeend', `<path d="M${r.a}L${r.g}" stroke="#29324b" stroke-dasharray="6 5" stroke-width="3"/>
        <g stroke="#fff" stroke-width="4"><circle cx="${r.a[0]}" cy="${r.a[1]}" r="13" fill="#00765c"/><circle cx="${r.g[0]}" cy="${r.g[1]}" r="13" fill="#763889"/></g>
        <text x="${r.a[0]}" y="${r.a[1] + 5}" text-anchor="middle" fill="#fff" font-weight="700" font-size="13">${many ? i + 1 : ''}</text>`);
    });
  };
  function game(count, finished) {
    const rounds = ROUNDS.map((r, i) => {
      const ll = toLL(...r.a);
      return {...ll, panoId: i === 0 ? [...'answer-pano'].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('') : null,
        heading: 220, pitch: 2, zoom: 0, countryCode: r.cc};
    });
    const guesses = ROUNDS.slice(0, count).map((r, i) => ({...toLL(...r.g), roundScoreInPoints: r.score,
      distanceInMeters: metres(toLL(...r.a), toLL(...r.g))}));
    // The next location is already in a classic game response.
    return {token: 'example', state: finished ? 'finished' : 'started', player: {guesses}, rounds: rounds.slice(0, finished ? count : count + 1)};
  }
  window.gameRounds = 1;
  window.fetch = async (url) => {
    if (url === '/api/v3/games/example') return Response.json(game(window.gameRounds, window.summary));
    const match = String(url).match(/terrarium\/10\/(\d+)\/(\d+)\.png$/);
    if (!match) throw new Error('Unexpected request in fixture: ' + url);
    // Decoded Terrarium pixels as an image source: no PNG race with virtual time.
    const ctx = new OffscreenCanvas(256, 256).getContext('2d');
    const img = ctx.createImageData(256, 256);
    for (let i = 0; i < 256 * 256; i++) {
      const h = height(Number(match[1]) * 256 + i % 256, (Number(match[2]) - 512) * 256 + Math.floor(i / 256));
      img.data.set([128 + Math.floor(h / 256), Math.floor(h) % 256, 0, 255], i * 4);
    }
    ctx.putImageData(img, 0, 0);
    return {ok: true, blob: async () => ctx.canvas};
  };
  window.fixtureReady = () => { samplePanos(); answerPano = {id: 'answer-pano', ...toLL(...ROUNDS[0].a), heading: 220}; };
  window.toLL = toLL;
  window.theMap = () => theMap;
}

async function check() {
  window.fixtureReady();
  const find = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const expect = (condition, message) => { if (!condition) throw new Error(message); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(fn, message) {
    for (let i = 0; i < 150; i++) {
      if (fn()) return;
      await sleep(20);
    }
    throw new Error(message);
  }
  const stubbed = JSON.parse(document.body.dataset.stubbed || '[]');
  const toggle = key => find('[data-toggle="' + key + '"]').click();
  const key = (k, target = document.body) => target.dispatchEvent(new KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true}));
  const header = find('header'), bar = find('#bar');
  const tiles = find('#tiles');
  const toolbar = () => find('.meridian-layers');
  const svPanel = () => find('.meridian-sv');
  const nocontrols = location.hash.includes('nocontrols');
  const map = new google.maps.Map();
  const click = (x, y) => map._fire('click', {latLng: new google.maps.LatLng(window.toLL(x, y))});
  const showResult = async (rounds, summary) => {
    window.gameRounds = rounds;
    window.summary = summary;
    await fetch('/api/v3/games/example', {method: 'POST'});
    window.drawPins(rounds);
    header.dataset.qa = summary ? 'game-summary' : 'result-view-top';
    bar.hidden = false;
    find('[data-qa="play-again-button"]').hidden = !summary;
    find('[data-qa="close-round-result"]').hidden = summary;
    await until(() => toolbar(), 'no toolbar on the result');
  };
  const play = async () => {
    header.dataset.qa = 'perform-guess';
    bar.hidden = true;
    find('#pins').innerHTML = '';
    // The page watcher checks once per frame.
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
  };
  function inside(inner, outer, message) {
    const a = inner.getBoundingClientRect(), b = outer.getBoundingClientRect();
    expect(a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1, message);
  }
  const overlaps = (a, b) => { a = a.getBoundingClientRect(); b = b.getBoundingClientRect(); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; };

  await sleep(400);
  expect(!toolbar() && !find('.meridian-peek'), 'tools during play');
  // GeoGuessr's own Street View: walk 4 steps from the first answer. The
  // path is recorded silently and drawn only on the result.
  const pageView = document.createElement('div');
  pageView.style.cssText = 'position:fixed;left:-500px;top:0;width:200px;height:120px';
  document.body.append(pageView);
  const walker = new google.maps.StreetViewPanorama(pageView, {pano: 'answer-pano', pov: {heading: 0, pitch: 0}});
  const start = window.toLL(513, 234);
  for (let i = 0; i < 4; i++) {
    walker.pos = new google.maps.LatLng(start.lat + i * 2e-4, start.lng + i * 1e-4);
    walker._fire('position_changed');
  }
  const pathLines = () => all('#drawings polyline').filter(l => l.getAttribute('stroke') === '#ff8a1f');
  expect(!pathLines().length && !find('[data-toggle="path"]'), 'movement path shown during play');

  // ---------- a round result ----------
  await showResult(1, false);
  expect(nocontrols ? toolbar().parentNode === map.getDiv() : toolbar().parentNode === find('#controls-lt'), 'toolbar not in LEFT_TOP');
  await until(() => find('a[href="https://www.plonkit.net/australia"]'), 'answer guide missing');
  // An add-on from another script: a toolbar button on Australian answers,
  // its own options while on, and map clicks that open the Street View panel.
  const addonLog = [];
  let addonOn = false;
  (window.MeridianMapToolsAddons ||= []).push({key: 'test-addon', label: 'Test add-on', icon: '<svg viewBox="0 0 24 24"></svg>',
    available: ctx => ctx.answer?.country?.toLowerCase() === 'au', isOn: () => addonOn, toggle: () => { addonOn = !addonOn; },
    info: () => '<button type="button" data-x>Option</button>', onClick: t => addonLog.push('click:' + !!t.closest('[data-x]')),
    onMapClick: (p, ctx) => { addonLog.push('map'); return ctx.open('answer-pano', {lat: p.lat, lng: p.lng, label: 'Test dot'}); },
    update: () => {}, detach: () => addonLog.push('detach')});
  const addonBtn = () => find('[data-addon-toggle="test-addon"]');
  await until(() => addonBtn(), 'add-on button missing on an Australian answer');
  addonBtn().click();
  expect(addonBtn().getAttribute('aria-pressed') === 'true' && find('[data-addon="test-addon"] [data-x]'), 'add-on did not turn on');
  find('[data-addon="test-addon"] [data-x]').click();
  click(513, 234);
  await until(() => svPanel(), 'add-on map click did not open the panel');
  expect(addonLog.join() === 'click:true,map', 'add-on calls: ' + addonLog.join());
  find('[data-sv="close"]').click();
  addonBtn().click();
  expect(!find('[data-addon="test-addon"]'), 'add-on options stay after turning it off');
  // 1.x prefs: elevation became Google terrain, units stayed imperial.
  expect(map.getMapTypeId() === 'terrain', 'elevation did not migrate to terrain: ' + map.getMapTypeId());
  // The style button shows the style you are on and opens a menu.
  const styleBtn = () => find('[data-toggle="style"]');
  expect(styleBtn().getAttribute('aria-label') === 'Map style: Terrain' && styleBtn().dataset.tip === 'Map style · Terrain', 'style button: ' + styleBtn().getAttribute('aria-label'));
  toggle('style');
  expect(find('[data-pop="style"]') && find('[data-maptype="terrain"]').getAttribute('aria-checked') === 'true', 'style menu');
  find('[data-maptype="road"]').click();
  expect(map.getMapTypeId() === 'roadmap' && find('[data-maptype="road"]').getAttribute('aria-checked') === 'true' && styleBtn().getAttribute('aria-label') === 'Map style: Road', 'road');
  find('[data-maptype="satellite"]').click();
  expect(map.getMapTypeId() === 'hybrid', 'satellite');
  // One popover at a time; its close button hands focus back.
  toggle('settings');
  expect(!find('[data-pop="style"]') && find('[data-pop="settings"]'), 'one popover at a time');
  toggle('style');
  find('[data-maptype="terrain"]').click();
  expect(map.getMapTypeId() === 'terrain', 'terrain again');
  find('[data-close]').click();
  expect(!find('[data-pop]') && document.activeElement === styleBtn(), 'close did not return focus');
  // Fast tooltips name the button and its state.
  styleBtn().dispatchEvent(new MouseEvent('mouseover', {bubbles: true}));
  await until(() => find('.meridian-tip')?.textContent === 'Map style · Terrain', 'style tooltip');
  styleBtn().dispatchEvent(new MouseEvent('mouseout', {bubbles: true, relatedTarget: document.body}));
  expect(!find('.meridian-tip'), 'tooltip stayed');

  // Coverage, then a map click opens the nearest Street View.
  toggle('coverage');
  expect(find('#coverage.on') && find('[data-toggle="coverage"]').getAttribute('aria-pressed') === 'true', 'coverage layer');
  expect(document.documentElement.dataset.meridianTool === 'coverage', 'coverage flag');
  expect(/Click a blue line/.test(toolbar().textContent), 'first-use hint missing');
  click(600, 279);
  await until(() => svPanel(), 'click on coverage did not open Street View');
  expect(!/Click a blue line/.test(toolbar().textContent), 'hint still shown after first use');
  // A popover never slides under a panel docked at the bottom.
  toggle('settings');
  await sleep(30);
  if (svPanel().dataset.layout === 'bottom') expect(toolbar().getBoundingClientRect().bottom <= svPanel().getBoundingClientRect().top + 1, 'settings run under the Street View panel');
  toggle('settings');
  // Less used actions sit behind More; Escape closes that menu first.
  find('[data-sv="more"]').click();
  expect(!find('.meridian-sv-menu').hidden && /Open in Google Maps/.test(find('.meridian-sv-menu').textContent), 'more menu');
  key('Escape');
  expect(svPanel() && find('.meridian-sv-menu').hidden, 'Escape should close the menu, not the panel');
  inside(svPanel(), map.getDiv(), 'panel outside the map');
  expect(!overlaps(svPanel(), bar), 'panel covers GeoGuessr\'s result bar');
  expect(!overlaps(svPanel(), toolbar().querySelector('.meridian-layers-row')), 'panel covers the toolbar');
  const pano = () => window.lastPanorama.getPano();
  await until(() => find('[data-sv="date"]').options.length === 2, 'dates missing');
  const first = pano();
  expect(/maps\/@\?api=1&map_action=pano&pano=sv-/.test(find('[data-sv="maps"]').href), 'maps link');
  // Keys: 3 forward, 4 back, N north, Esc closes. Not while a field has focus.
  key('3');
  await until(() => pano() !== first, '3 did not move forward');
  const second = pano();
  key('3', find('[data-sv="date"]'));
  await sleep(50);
  expect(pano() === second, 'key handled inside a field');
  window.lastPanorama.setPov({heading: 140, pitch: 4});
  key('n');
  expect(window.lastPanorama.getPov().heading === 0, 'north');
  find('[data-sv="date"]').value = second + '@2019';
  find('[data-sv="date"]').dispatchEvent(new Event('change', {bubbles: true}));
  expect(pano() === second + '@2019', 'date picker');
  find('[data-sv="start"]').click();
  expect(pano() === first, 'back to start');
  const handle = find('.meridian-sv-handle');
  const before = svPanel().getBoundingClientRect();
  key(handle.getAttribute('aria-orientation') === 'vertical' ? 'ArrowLeft' : 'ArrowUp', handle);
  const after = svPanel().getBoundingClientRect();
  expect(after.width * after.height > before.width * before.height, 'resize from the keyboard');
  key('Escape');
  expect(!svPanel(), 'Escape did not close');
  const calls = window.svCalls;
  key('3');
  await sleep(50);
  expect(window.svCalls === calls, 'keys still handled after close');

  // Pin peeks: hover card and click on the answer.
  const peeks = all('.meridian-peek');
  expect(peeks.length === 2, 'expected 2 peeks, got ' + peeks.length);
  peeks[0].dispatchEvent(new Event('mouseenter'));
  await until(() => /Click to open Street View/.test(find('.meridian-peek-card')?.textContent), 'answer card');
  const card = find('.meridian-peek-card');
  expect(/Answer/.test(card.textContent) && /Apr 2023/.test(card.textContent), 'card text: ' + card.textContent);
  if (stubbed.includes('src/history-near.js')) await until(() => /14 of your rounds within 300 km/.test(card.textContent), 'history in card');
  peeks[1].dispatchEvent(new Event('mouseenter'));
  await until(() => /Nearest coverage .* away|On coverage/.test(find('.meridian-peek-card').textContent), 'guess card');
  peeks[1].dispatchEvent(new Event('mouseleave'));
  // GeoGuessr's real pin sits above every map pane, possibly outside the
  // map element, as a tall flag standing on its point, and opens Google Maps.
  // A click anywhere on it reaches our target; Ctrl-click keeps GeoGuessr's.
  const r0 = peeks[0].getBoundingClientRect();
  const px = r0.left + r0.width / 2, py = r0.top + 21;
  const cover = document.createElement('div');
  cover.style.cssText = `position:fixed;left:${px - 15}px;top:${py - 50}px;width:30px;height:52px;z-index:2000`;
  document.body.append(cover);
  let geoPin = 0;
  cover.addEventListener('click', e => { e.stopPropagation(); geoPin++; });
  const at = {clientX: px + 4, clientY: py - 44, bubbles: true, button: 0}; // the flag's top, outside our round target
  expect(document.elementFromPoint(at.clientX, at.clientY) === cover, 'cover not on top');
  cover.dispatchEvent(new MouseEvent('click', {...at, ctrlKey: true}));
  expect(geoPin === 1 && !svPanel(), 'Ctrl-click should stay with the page');
  cover.dispatchEvent(new MouseEvent('mousemove', at));
  await until(() => /Click to open Street View/.test(find('.meridian-peek-card')?.textContent) && !find('.meridian-peek-card').hidden, 'hover through the page pin');
  cover.dispatchEvent(new MouseEvent('click', at));
  await until(() => svPanel() && pano() === 'answer-pano', 'peek click through the page pin');
  expect(geoPin === 1, 'the page pin also got the click');
  cover.remove();
  expect(/Answer/.test(find('[data-sv-text="title"]').textContent), 'panel title: ' + find('[data-sv-text="title"]').textContent);
  // The movement path from play is drawn on the result, with its button.
  expect(pathLines().length === 1 && find('[data-toggle="path"]').getAttribute('aria-pressed') === 'true', 'movement path on the result');
  toggle('path');
  expect(!pathLines().length, 'movement path did not hide');
  toggle('path');
  expect(pathLines().length === 1, 'movement path did not come back');
  // Save the answer view, see it in the list, remove it.
  find('[data-sv="save"]').click();
  expect(find('[data-sv="save"]').getAttribute('aria-pressed') === 'true', 'save button does not show the saved state');
  expect(/Saved · 1 in your list/.test(svPanel().textContent) && find('[data-toggle="saved"]').dataset.count === '1', 'save from the panel');
  toggle('saved');
  expect(all('.meridian-layers-saved li').length === 1 && /Wattle Flat Road, Australia/.test(find('.meridian-layers-saved').textContent) && /answer/.test(find('.meridian-layers-saved').textContent), 'saved list');
  find('[data-saved="clear"]').click();
  find('[data-saved="clear-no"]').click();
  expect(all('.meridian-layers-saved li').length === 1, 'clear without confirming');
  find('[data-saved="remove"]').click();
  expect(!all('.meridian-layers-saved li').length && find('[data-toggle="saved"]').dataset.count === '', 'remove saved');
  toggle('saved');
  if (stubbed.includes('src/history-near.js')) await until(() => /often guessed: AU 9, NZ 3/.test(find('[data-sv-text="history"]').textContent), 'panel history');

  // The ruler owns map clicks while it is on.
  toggle('ruler');
  expect(document.documentElement.dataset.meridianTool === 'ruler', 'ruler flag');
  const opened = window.lastPanorama;
  click(420, 300);
  click(520, 300);
  await sleep(50);
  expect(window.lastPanorama === opened && pano() === 'answer-pano', 'ruler click opened Street View');
  await until(() => find('.meridian-ruler-label'), 'ruler label');
  toggle('ruler');

  // Settings: tool switches, coverage opacity, ruggedness, Escape.
  toggle('settings');
  expect(find('[data-units]').value === 'imperial', 'units did not migrate');
  const select = (selector, value) => {
    const field = find(selector);
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event('change', {bubbles: true}));
    expect(find(selector).value === value && find(selector) === document.activeElement, 'setting or focus lost: ' + selector);
  };
  select('[data-units]', 'metric');
  // No coverage slider; zoomed far out coverage hides and the panel says so.
  // The coverage slider runs 0-100 in single steps and applies while dragging.
  const strength = find('[data-coverage-opacity]');
  expect(strength && strength.min === '0' && strength.max === '100' && strength.step === '1', 'coverage slider missing or limited');
  strength.focus();
  strength.value = '5';
  strength.dispatchEvent(new Event('input', {bubbles: true}));
  expect(find('[data-coverage-opacity]') === strength && /5%/.test(strength.parentNode.textContent)
    && map.getDiv().style.getPropertyValue('--meridian-coverage-opacity') === '0.05', 'coverage slider did not apply');
  strength.dispatchEvent(new Event('change', {bubbles: true}));
  expect(map.getDiv().hasAttribute('data-meridian-coverage-vivid') && !find('[data-coverage-vivid]'), 'coverage not bright blue, or its setting still shown');
  const zoomBefore = map.getZoom();
  map.setZoom(3); map._fire('zoom_changed');
  expect(!find('#coverage.on') && /shows once you zoom in/.test(find('.meridian-layers-info').textContent), 'coverage not hidden zoomed out');
  map.setZoom(Math.max(9, zoomBefore)); map._fire('zoom_changed');
  expect(find('#coverage.on') && !/shows once you zoom in/.test(find('.meridian-layers-info').textContent), 'coverage not back zoomed in');
  map.setZoom(zoomBefore); map._fire('zoom_changed');
  // The cut-off is a setting: "Any zoom" shows it even zoomed far out.
  select('[data-coverage-zoom]', '0');
  map.setZoom(3); map._fire('zoom_changed');
  expect(find('#coverage.on'), 'coverage hidden with "Any zoom"');
  select('[data-coverage-zoom]', '8');
  map.setZoom(zoomBefore); map._fire('zoom_changed');
  // Ruggedness lives in the style menu now.
  toggle('style');
  find('[data-rugged]').click();
  await until(() => tiles.dataset.layer === 'meridian-rugged' && tiles.children.length === 8, 'ruggedness overlay');
  find('[data-rugged]').click();
  expect(!tiles.children.length, 'ruggedness stayed');
  toggle('settings');
  find('[data-feature="coverage"]').click();
  expect(!find('[data-toggle="coverage"]') && !find('#coverage.on'), 'hiding coverage');
  find('[data-feature="coverage"]').click();
  expect(find('[data-toggle="coverage"]') && !find('#coverage.on'), 'restoring coverage left it on');
  find('[data-feature="peek"]').click();
  expect(!find('.meridian-peek'), 'peeks still shown');
  find('[data-feature="peek"]').click();
  expect(all('.meridian-peek').length === 2, 'peeks not restored');
  find('[data-feature="plonkit"]').click();
  expect(!toolbar().querySelector('a.meridian-layers-tg'), 'guide still visible');
  find('[data-feature="plonkit"]').click();
  find('[data-pop="settings"] [data-close]').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  // Escape closes the Street View panel first.
  expect(!svPanel(), 'Escape with settings open should close the panel first');
  find('[data-pop="settings"] [data-close]').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  expect(!find('[data-units]') && document.activeElement.dataset.toggle === 'settings', 'dismiss settings');

  // Better Breakdown mounting after us, then leaving.
  const buttons = ['sv-coverage-toggle', 'map-type-toggle', 'path-focus'].map((id, i) => {
    const b = document.createElement('button');
    b.id = id;
    b.style.cssText = 'position:absolute;z-index:2;top:16px;width:36px;height:36px;left:' + (16 + 44 * i) + 'px';
    map.getDiv().append(b);
    return b;
  });
  await until(() => !buttons.some(b => overlaps(b, toolbar().querySelector('.meridian-layers-row'))), 'Better Breakdown overlap');
  buttons.forEach(b => b.remove());
  await until(() => toolbar().getBoundingClientRect().left - map.getDiv().getBoundingClientRect().left < 20, 'toolbar did not return');

  // Back to play: everything goes, at once.
  toggle('coverage');
  find('.meridian-peek').click();
  await until(() => svPanel(), 'panel before play');
  toggle('ruler');
  await play();
  expect(!toolbar() && !svPanel() && !find('.meridian-peek') && !find('.meridian-peek-card') && !find('#coverage.on') && !tiles.children.length && !pathLines().length,
    'cleanup on return to play');
  expect(!document.documentElement.dataset.meridianTool && map.getMapTypeId() === 'roadmap', 'map type or flag left behind');
  const callsAfter = window.svCalls;
  key('3');
  await sleep(30);
  expect(window.svCalls === callsAfter, 'panel keys during play');

  // ---------- the game summary ----------
  await showResult(5, true);
  await until(() => all('.meridian-peek').length === 10, 'summary peeks: ' + all('.meridian-peek').length);
  expect(all('[data-round]').length === 6, 'round chooser');
  find('[data-round="4"]').click();
  const fitted = map.fitted.map(p => p.lat.toFixed(4)).join();
  expect(fitted === [window.toLL(620, 430), window.toLL(480, 380)].map(p => p.lat.toFixed(4)).join(), 'focus round 4: ' + fitted);
  expect(find('[data-round="4"]').getAttribute('aria-pressed') === 'true', 'chooser state');
  await until(() => find('a[href="https://www.plonkit.net/south-africa"]'), 'Plonkit follows the chosen round');
  find('[data-round="all"]').click();
  expect(map.fitted.length === 10, 'all rounds');
  toggle('settings');
  find('[data-reset]').click();
  expect(find('[data-units]').value === 'metric' && map.getMapTypeId() === 'roadmap' && !find('#coverage.on'), 'reset');
  toggle('settings');
  // GeoGuessr's full-width bottom bar is hidden over the map, Play again
  // inside it included, without the tools taking that as the end of the result.
  const ggBar = document.createElement('div');
  ggBar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:70px;background:#2a1a5e;z-index:5';
  ggBar.append(find('[data-qa="play-again-button"]'));
  document.body.append(ggBar);
  await until(() => ggBar.hasAttribute('data-meridian-hidden'), 'bottom bar not hidden');
  expect(getComputedStyle(ggBar).visibility === 'hidden', 'bottom bar still visible');
  await sleep(700);
  expect(toolbar() && ggBar.hasAttribute('data-meridian-hidden'), 'hiding the bar ended the result');
  toggle('settings');
  find('[data-hide-bar]').click();
  expect(!ggBar.hasAttribute('data-meridian-hidden'), 'bar setting off');
  find('[data-hide-bar]').click();
  await until(() => ggBar.hasAttribute('data-meridian-hidden'), 'bar setting on');
  toggle('settings');
  const bounds = toolbar().getBoundingClientRect(), box = map.getDiv().getBoundingClientRect();
  expect(bounds.right <= box.right && bounds.bottom <= box.bottom && toolbar().scrollWidth <= toolbar().clientWidth, 'clipped toolbar');
  document.body.dataset.test = 'pass';

  // ---------- screenshot scenes ----------
  const scene = location.hash.replace(/#|nocontrols/g, '');
  if (scene === 'tools') {
    toggle('style'); find('[data-maptype="satellite"]').click(); toggle('style');
    toggle('coverage');
    find('[data-round="1"]').click();
    const peek = all('.meridian-peek')[0];
    peek.dispatchEvent(new Event('mouseenter'));
    await until(() => /Click to open/.test(find('.meridian-peek-card').textContent), 'scene card');
  } else if (scene === 'panel') {
    toggle('style'); find('[data-maptype="road"]').click(); toggle('style');
    toggle('coverage');
    find('[data-round="1"]').click();
    all('.meridian-peek')[0].click();
    await until(() => /often guessed|Answer/.test(find('.meridian-sv-hist')?.textContent || find('[data-sv-text="title"]')?.textContent), 'scene panel');
    await sleep(100);
  } else if (scene === 'rugged') {
    find('[data-round="1"]').click();
    toggle('style');
    find('[data-rugged]').click();
    await until(() => [...tiles.children].some(c => c.getContext('2d').getImageData(128, 128, 1, 1).data[3]), 'rugged paint');
    toggle('style');
  }
  await sleep(150);
  document.body.dataset.scene = 'ready';
}

function fixturePage() {
  return page.replace('<header', `<body data-stubbed='${JSON.stringify(stubbed)}'><header`) + `<script>(${fixture})();</script>
    <script>(function (unsafeWindow, location) {
      ${bundle()}
    })(window, new URL('https://example.invalid/game/example'));</script>
    <script>(${check})().catch(err => { document.body.dataset.test = 'failed ' + err.message; console.error(err); });</script>`;
}

// Drive Chrome over the DevTools protocol: headless windows cannot be
// narrower than 500 px, but an emulated viewport can.
async function chromeSession(chrome, dir) {
  const proc = spawn(chrome, ['--headless', '--disable-background-networking', '--no-first-run', '--remote-debugging-port=0',
    '--user-data-dir=' + path.join(dir, 'profile'), 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
  const wsUrl = await new Promise((resolve, reject) => {
    let err = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not start: ' + err.slice(-300))), 30000);
    proc.stderr.on('data', d => {
      err += d;
      const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', code => reject(new Error('Chrome exited ' + code + ': ' + err.slice(-300))));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({data}) => {
    const msg = JSON.parse(data);
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    msg.error ? w.reject(new Error(msg.error.message)) : w.resolve(msg.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}));
  });
  const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
  const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
  const page = (method, params) => send(method, params, sessionId);
  return {
    async load(url, width, height, until = 'test') {
      await page('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 500});
      await page('Page.navigate', {url: 'about:blank'});
      await page('Page.navigate', {url});
      const started = Date.now();
      for (;;) {
        const {result} = await page('Runtime.evaluate', {expression: `document.body?.dataset.${until} || ''`, returnByValue: true});
        if (result.value && (until !== 'test' || result.value !== '')) return result.value;
        if (Date.now() - started > 45000) return '';
        await new Promise(r => setTimeout(r, 100));
      }
    },
    async screenshot(file) {
      const {data} = await page('Page.captureScreenshot', {format: 'png'});
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close() {
      try { ws.close(); } catch {}
      if (proc.exitCode != null) return Promise.resolve();
      const gone = new Promise(resolve => proc.once('exit', resolve));
      proc.kill();
      return gone;
    }
  };
}

async function main() {
  const pageArg = process.argv.indexOf('--page');
  if (pageArg > 0) {
    fs.writeFileSync(process.argv[pageArg + 1], fixturePage());
    console.log('Wrote ' + process.argv[pageArg + 1] + (stubbed.length ? ' (stubs: ' + stubbed.join(', ') + ')' : ''));
    return;
  }
  const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-map-'));
  if (stubbed.length) console.log('Stubbed until their tracks land: ' + stubbed.join(', '));
  const html = path.join(dir, 'fixture.html');
  fs.writeFileSync(html, fixturePage());
  const url = pathToFileURL(html).href;
  const browser = await chromeSession(chrome, dir);
  try {
    for (const [w, h, hash] of [[320, 420, ''], [768, 620, ''], [1024, 580, ''], [1024, 580, '#nocontrols']]) {
      const result = await browser.load(url + hash, w, h);
      if (result !== 'pass') throw new Error(`Map UI ${w}x${h}${hash} ${result || 'did not finish'}`);
      console.log(`Map UI passed at ${w}x${h}${hash}`);
    }
    if (process.argv.includes('--screenshot')) {
      const shots = [['map-tools.png', '#tools', 1024, 580], ['streetview-panel.png', '#panel', 1024, 580],
        ['ruggedness.png', '#rugged', 1024, 580], ['map-tools-narrow.png', '#panel', 390, 760]];
      for (const [file, hash, w, h] of shots) {
        const ready = await browser.load(url + hash, w, h, 'scene');
        if (ready !== 'ready') throw new Error('Scene ' + hash + ' did not finish');
        await browser.screenshot(path.join(root, 'docs', file));
        console.log('Wrote docs/' + file);
      }
    }
  } finally {
    await browser.close();
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

if (require.main === module) main().catch(err => { console.error(err.message); process.exitCode = 1; });
module.exports = {bundle, stubbed, fixturePage};
