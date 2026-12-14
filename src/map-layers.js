(function (root) {
  'use strict';
  // Preferences, pure so they load in Node. 1.x saved {enabled: {terrain,
  // ruler, plonkit}, elevation, rugged, units, opacity} under the same key.
  const PREFS_KEY = 'meridianPublicLayers';
  const TOOLS = {style: 'Map style', coverage: 'Coverage', ruler: 'Ruler', plonkit: 'Plonkit', peek: 'Pin peeks', history: 'History', path: 'Movement path', saved: 'Saved locations'};
  const MAP_TYPES = ['road', 'satellite', 'terrain'];
  // Slider strengths: whole percentages from 0 to 100.
  const percent = v => Number.isInteger(v) && v >= 0 && v <= 100;
  // From which map zoom coverage lines show: 0 always, 6 country, 8 region, 11 city.
  const COVERAGE_ZOOM = [0, 6, 8, 11];
  const OLD_OPACITY = [25, 50, 75, 100];
  function preferences(saved) {
    const s = saved && typeof saved === 'object' ? saved : {};
    const old = s.enabled && typeof s.enabled === 'object' ? s.enabled : {};
    const enabled = Object.fromEntries(Object.keys(TOOLS).map(key => [key, old[key] !== false]));
    if (!('style' in old) && old.terrain === false) enabled.style = false;
    const v1 = !('mapType' in s);
    let mapType = MAP_TYPES.includes(s.mapType) ? s.mapType : 'road';
    if (v1 && s.elevation === true) mapType = 'terrain';
    return {
      version: 2,
      enabled,
      mapType: enabled.style ? mapType : 'road',
      rugged: enabled.style && s.rugged === true && !(v1 && s.elevation === true),
      ruggedOpacity: OLD_OPACITY.includes(s.ruggedOpacity) ? s.ruggedOpacity : v1 && OLD_OPACITY.includes(s.opacity) ? s.opacity : 0,
      coverage: enabled.coverage && s.coverage === true,
      coverageOpacity: percent(s.coverageOpacity) ? s.coverageOpacity : 80,
      reliefOpacity: percent(s.reliefOpacity) ? s.reliefOpacity : 100,
      coverageZoom: COVERAGE_ZOOM.includes(s.coverageZoom) ? s.coverageZoom : 8,
      units: s.units === 'imperial' ? 'imperial' : 'metric',
      recordPath: s.recordPath !== false,
      showPath: s.showPath !== false
    };
  }
  const nextMapType = type => MAP_TYPES[(MAP_TYPES.indexOf(type) + 1) % MAP_TYPES.length];
  // Map clicks with coverage on search a radius that matches the zoom.
  const clickRadius = metresPerPixel => Math.round(Math.max(50, Math.min(250000, metresPerPixel * 40)));
  const api = {PREFS_KEY, TOOLS, MAP_TYPES, percent, COVERAGE_ZOOM, preferences, nextMapType, clickRadius};
  root.MeridianPrefs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

(() => {
  "use strict";
  // Post-guess tools in one toolbar. Duels: final summary only. Never
  // fetches GeoGuessr's game API, never clicks or keys anything in the game.
  // The toolbar sits in the map's own LEFT_TOP control slot, so Google lays it
  // out without overlaps. Better Breakdown: names start with "meridian-",
  // the toolbar moves beside its buttons, and <html data-meridian-tool>
  // says "ruler" or "coverage" while those take map clicks.
  if (typeof document === "undefined" || !globalThis.MeridianMapLayersCore) return;
  const C = globalThis.MeridianMapLayersCore;
  const P = globalThis.MeridianPrefs;
  const SV = globalThis.MeridianSV;
  const F = globalThis.MeridianRoundFocus;
  const {PREFS_KEY, TOOLS} = P;

  let prefs = P.preferences(), temporary = false;
  try {
    const saved = localStorage.getItem(PREFS_KEY);
    if (saved) {
      try { prefs = P.preferences(JSON.parse(saved)); } catch {} // Ignore invalid JSON.
    }
  } catch { temporary = true; }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); temporary = false; }
    catch { temporary = true; }
  }

  const attached = new Map();     // map -> entry
  const terrain = typeof createTerrain === "function" ? createTerrain(C) : null;
  const mapStyle = typeof globalThis.createMapStyle === "function" ? globalThis.createMapStyle(C, terrain, {onCoverageShown: map => { const e = attached.get(map); if (e) drawPanel(e); }}) : null;
  const historyNear = typeof globalThis.createHistoryNear === "function" ? globalThis.createHistoryNear() : null;
  const ruler = createRuler(C, attached, () => prefs, drawPanel);
  const allowed = () => C.layersAllowed(location.pathname, pageState());
  const panel = typeof globalThis.createPanel === "function" && SV ? globalThis.createPanel({allowed, sv: SV,
    save: location => { if (!saved || !allowed()) return null; const e = saved.add(location); for (const x of attached.values()) drawPanel(x); return e ? saved.count : null; },
    onChange: () => { for (const e of attached.values()) fit(e); }}) : null;
  // Saved locations and movement paths.
  const saved = globalThis.MeridianSaved ? globalThis.MeridianSaved.createSaved((() => { try { return localStorage; } catch { return null; } })()) : null;
  const PATH = globalThis.MeridianPath;
  const paths = PATH ? PATH.createPathStore({storage: (() => { try { return sessionStorage; } catch { return null; } })(),
    recording: () => prefs.enabled.path && prefs.recordPath && !allowed()}) : null;
  if (paths) PATH.watchPanoramas(window, position => paths.record(position));
  const peeks = typeof globalThis.createPinPeek === "function" && SV ? globalThis.createPinPeek({sv: SV, allowed, history: historyFor,
    open: (map, pano, origin) => panel?.open(map, pano, origin)}) : null;

  // ---------- rounds ----------
  // observeResults(allowed, onRounds, needed) gives a RoundSet or null.
  let rounds = null;
  const toRoundSet = v => v && Array.isArray(v.rounds) ? v : null;
  const syncRounds = typeof observeResults === "function" ? observeResults(allowed, value => {
    const next = toRoundSet(value);
    if (next?.key !== rounds?.key) { historyCache.clear(); for (const e of attached.values()) e.focusRound = null; }
    rounds = next;
    if (allowed()) refreshAll();
  }, () => Object.values(prefs.enabled).some(Boolean)) : () => {};

  // "Your history near here" from Meridian Stats, when it is installed.
  const historyCache = new Map();
  function historyFor(point) {
    if (!historyNear || !prefs.enabled.history || !point || !Number.isFinite(point.lat)) return null;
    const key = point.lat.toFixed(4) + "," + point.lng.toFixed(4);
    if (!historyCache.has(key)) {
      historyCache.set(key, Promise.resolve().then(() => historyNear.available())
        .then(ok => ok ? historyNear.near({lat: point.lat, lng: point.lng}, 300) : null)
        .then(near => near ? F.historyText(near, 300) : null).catch(() => null));
    }
    return historyCache.get(key);
  }

  // ---------- page state ----------
  const visible = el => { if (!el?.isConnected) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  function pageState() {
    return {
      get guessing() { return [...document.querySelectorAll('[data-qa="perform-guess"]')].some(visible); },
      get roundResult() { return visible(document.querySelector('[data-qa="close-round-result"], [data-qa="result-view-top"]')); },
      get gameEnd() { return visible(document.querySelector('[data-qa="play-again-button"]')); }
    };
  }
  function resultMaps() {
    const out = [];
    for (const ref of resultCandidates) {
      const map = ref.deref?.();
      const div = map?.getDiv?.();
      if (!div || !visible(div)) continue;
      const r = div.getBoundingClientRect();
      if (r.width >= 200 && r.height >= 150) out.push(map);
    }
    return out;
  }

  // ---------- applying tools ----------
  const styleOn = () => !!mapStyle && prefs.enabled.style;
  const coverageOn = () => !!mapStyle && prefs.enabled.coverage && prefs.coverage;
  function safely(what, fn) {
    try { fn(); } catch (e) { console.warn("[Meridian] " + what + ":", e); }
  }
  function applyTools(map, entry, changed = "all") {
    if (!allowed()) return;
    const all = changed === "all";
    if (mapStyle) {
      // Leave GeoGuessr's own road map untouched until a style is chosen.
      if ((all || changed === "style") && (prefs.mapType !== "road" || entry.styled)) {
        entry.styled = true;
        safely("map style", () => mapStyle.setType(map, entry, styleOn() ? prefs.mapType : "road"));
        safely("shading", () => mapStyle.setReliefOpacity?.(map, entry, prefs.reliefOpacity / 100));
      }
      if (all || changed === "coverage") {
        if (coverageOn() || entry.coverage) safely("coverage", () => mapStyle.setCoverage(map, entry, coverageOn(), prefs.coverageOpacity / 100, prefs.coverageZoom, true));
        entry.coverage = coverageOn();
      }
      if (all || changed === "rugged") {
        const on = styleOn() && prefs.rugged;
        if (on || entry.rugged) safely("ruggedness", () => mapStyle.setRugged(map, entry, on, prefs.ruggedOpacity / 100 || 0.78));
        entry.rugged = on;
      }
    }
    if (peeks) {
      if (prefs.enabled.peek && rounds) safely("pin peeks", () => peeks.show(map, rounds));
      else peeks.clear(map);
    }
    if (all || changed === "path") safely("movement path", () => drawPaths(map, entry));
  }

  // ---------- movement path ----------
  // The rounds whose paths fit this view: the chosen round on a summary, all
  // rounds on the final summary, else the round just played.
  function shownRounds(entry) {
    const list = rounds?.rounds || [];
    if (typeof entry.focusRound === "number") return list.filter(r => r.n === entry.focusRound);
    if (pageState().gameEnd || entry.focusRound === "all") return list;
    const r = list[rounds?.current ?? list.length - 1];
    return r ? [r] : [];
  }
  const roundPaths = entry => paths && prefs.enabled.path ? shownRounds(entry).map(r => paths.forAnswer(r.answer)).filter(Boolean) : [];
  function clearPaths(entry) {
    for (const line of entry.pathLines || []) line.setMap(null);
    entry.pathLines = [];
  }
  function drawPaths(map, entry) {
    clearPaths(entry);
    const M = window.google?.maps;
    if (!prefs.showPath || !M?.Polyline) return;
    for (const path of roundPaths(entry)) {
      entry.pathLines.push(new M.Polyline({map, path, clickable: false, zIndex: 5, strokeOpacity: 0,
        icons: [{icon: {path: "M 0,-1 0,1", strokeColor: "#ff8a1f", strokeOpacity: 1, scale: 3}, offset: "0", repeat: "10px"},
          {icon: {path: M.SymbolPath?.CIRCLE ?? 0, fillColor: "#ff8a1f", fillOpacity: 1, strokeColor: "#12151f", strokeWeight: 1.5, scale: 5}, offset: "100%"}]}));
    }
  }

  // ---------- saved locations ----------
  function savedPanel(entry) {
    const list = saved.all().slice(-5).reverse();
    const when = t => { try { return new Date(t).toLocaleDateString(undefined, {month: "short", day: "numeric"}); } catch { return ""; } };
    const name = code => { if (!code) return "Unknown country"; try { return new Intl.DisplayNames(["en"], {type: "region"}).of(code.toUpperCase()) || code; } catch { return code.toUpperCase(); } };
    const rows = list.map(e => `<li><span>${esc(name(e.countryCode))} <i>${esc(e.tags.join(", "))} · ${esc(when(e.savedAt))}</i></span><button type="button" class="meridian-layers-x" data-saved="remove" data-id="${esc(e.id)}" title="Remove" aria-label="Remove ${esc(name(e.countryCode))}">×</button></li>`).join("");
    const actions = !saved.count ? "" : entry.confirmClear
      ? `<div class="meridian-layers-confirm">Clear ${saved.count} saved location${saved.count === 1 ? "" : "s"}? <button type="button" class="meridian-layers-act" data-saved="clear-yes">Yes, clear</button><button type="button" class="meridian-layers-act" data-saved="clear-no">No</button></div>`
      : `<div class="meridian-layers-actions"><button type="button" class="meridian-layers-act" data-saved="export">Export for Map Making App</button><button type="button" class="meridian-layers-act" data-saved="copy">Copy JSON</button><button type="button" class="meridian-layers-act" data-saved="clear">Clear all</button></div>`;
    return `<div class="meridian-layers-saved"><b>Saved locations (${saved.count})</b>
      ${saved.count ? `<ul>${rows}</ul>` : '<div class="meridian-layers-note">Open Street View from a pin or the map, then press the bookmark to save the view.</div>'}${actions}</div>`;
  }
  function onSaved(entry, t) {
    const action = t.dataset.saved;
    if (action === "remove") saved.remove(t.dataset.id);
    else if (action === "clear") entry.confirmClear = true;
    else if (action === "clear-no") entry.confirmClear = false;
    else if (action === "clear-yes") { saved.clear(); entry.confirmClear = false; }
    else if (action === "export") {
      const blob = new Blob([JSON.stringify(saved.exportMap(), null, 1)], {type: "application/json"});
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "meridian-saved.json";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      note(entry, "Saved locations exported");
      return;
    } else if (action === "copy") {
      navigator.clipboard?.writeText(JSON.stringify(saved.exportMap())).then(() => note(entry, "JSON copied"), () => note(entry, "Copy failed: use Export"));
      return;
    }
    for (const e of attached.values()) drawPanel(e);
  }
  function syncToolFlag() {
    const html = document.documentElement;
    if (ruler.active) return; // ruler.js owns "ruler"
    if (attached.size && coverageOn()) html.dataset.meridianTool = "coverage";
    else if (html.dataset.meridianTool === "coverage") delete html.dataset.meridianTool;
  }
  function refreshAll(changed = "all") {
    if (!allowed()) return;
    for (const [map, entry] of attached) { applyTools(map, entry, changed); drawPanel(entry); }
    syncToolFlag();
  }

  function onMapClick(map, entry, event) {
    if (!allowed() || !attached.has(map)) return;
    const lat = event?.latLng?.lat?.(), lng = event?.latLng?.lng?.();
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (ruler.active) { ruler.addPoint(map, entry, lat, lng); return; }
    if (!coverageOn() || !panel || !SV) return;
    const radius = P.clickRadius(C.metresPerPixel(lat, map.getZoom?.() ?? 10));
    const serial = ++entry.clickSerial;
    SV.nearest({lat, lng}, radius).then(pano => {
      if (serial !== entry.clickSerial || !allowed() || !attached.has(map)) return;
      if (!pano) { note(entry, "No Street View near that spot"); return; }
      panel.open(map, pano, {lat, lng, label: "Street View", what: "where you clicked"});
    });
  }
  function note(entry, text) {
    entry.note = text;
    drawPanel(entry);
    clearTimeout(entry.noteTimer);
    entry.noteTimer = setTimeout(() => { if (entry.note === text) { entry.note = ""; if (attached.has(entry.map)) drawPanel(entry); } }, 2500);
  }

  // ---------- control ----------
  // One calm dark row of round buttons; notes and settings show under it.
  const CSS = `
.meridian-layers{position:relative;margin:10px;z-index:1;font:500 12px/1.35 system-ui,-apple-system,sans-serif;color:#f2f2f6;user-select:none;overscroll-behavior:contain;overflow:auto;overflow-wrap:anywhere;scrollbar-width:thin}
.meridian-layers.meridian-free{position:absolute;top:0;left:0;margin:0;z-index:9999}
.meridian-layers *{box-sizing:border-box}
.meridian-layers-row{display:inline-flex;gap:2px;padding:3px;border-radius:12px;background:rgba(18,21,31,.92);box-shadow:0 0 0 1px rgba(255,255,255,.06),0 2px 8px rgba(0,0,0,.3)}
.meridian-layers-tg{position:relative;width:34px;height:34px;padding:6px;border:0;border-radius:9px;background:transparent;color:#e6e7ee;cursor:pointer;display:flex;align-items:center;justify-content:center;text-decoration:none}
.meridian-layers-tg:hover{background:rgba(255,255,255,.09);color:#ffcf4a}
.meridian-layers-tg.on{color:#12151f;background:#ffcf4a}
.meridian-layers-tg.on:hover{background:#ffd866;color:#12151f}
.meridian-layers-tg.idle{opacity:.4;cursor:default}
.meridian-layers-tg.idle:hover{background:transparent;color:#e6e7ee}
.meridian-layers-tg svg{width:20px;height:20px;display:block}
.meridian-layers-tg[data-style]::after{content:attr(data-style);position:absolute;right:2px;bottom:1px;font:700 8px/1 system-ui,sans-serif;letter-spacing:.02em;opacity:.8}
.meridian-layers-sep{width:1px;margin:7px 2px;background:rgba(255,255,255,.12)}
.meridian-layers-info{width:268px;max-width:100%;margin-top:6px;padding:10px 12px;border-radius:12px;background:rgba(18,21,31,.92);box-shadow:0 0 0 1px rgba(255,255,255,.06),0 2px 8px rgba(0,0,0,.3)}
.meridian-layers-info:empty{display:none}
.meridian-layers-info>div+div{margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,.1)}
.meridian-layers-info b{font-weight:650;font-size:12px}
.meridian-layers-legend{height:10px;border-radius:5px;margin:8px 0 4px;box-shadow:inset 0 0 0 1px #ffffff38}
.meridian-layers-scale{display:flex;justify-content:space-between;font-size:11px;color:#c9ccd8}
.meridian-layers-note{font-size:11px;color:#b9bccb;margin-top:3px}
.meridian-layers-sliders{display:grid;gap:4px}
.meridian-layers-slider{display:grid;grid-template-columns:64px 1fr 36px;align-items:center;gap:8px;font-size:11px;color:#d8dae4}
.meridian-layers-slider input{width:100%;accent-color:#ffcf4a;margin:0}
.meridian-layers-slider output{text-align:right;font-variant-numeric:tabular-nums;color:#b9bccb}
.meridian-layers-act{border:1px solid rgba(255,255,255,.18);background:transparent;color:#f2f2f6;border-radius:8px;padding:3px 9px;font:600 11px system-ui,sans-serif;cursor:pointer;margin-left:6px}
.meridian-layers-act:hover{border-color:#ffcf4a;color:#ffcf4a}
.meridian-layers-tg[data-count]:not([data-count=""])::after{content:attr(data-count);position:absolute;right:1px;top:1px;min-width:13px;height:13px;padding:0 3px;border-radius:7px;background:#ff8a1f;color:#12151f;font:700 8px/13px system-ui,sans-serif;text-align:center}
.meridian-layers-saved ul{list-style:none;margin:6px 0;padding:0;display:grid;gap:3px}
.meridian-layers-saved li{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 4px 4px 7px;border-radius:7px;background:rgba(255,255,255,.05)}
.meridian-layers-saved li i{font-style:normal;color:#b9bccb}
.meridian-layers-x{border:0;background:transparent;color:#b9bccb;font:600 15px/1 system-ui,sans-serif;width:22px;height:22px;border-radius:6px;cursor:pointer;flex:none}
.meridian-layers-x:hover{background:rgba(255,255,255,.1);color:#ffcf4a}
.meridian-layers-actions,.meridian-layers-confirm{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.meridian-layers-actions .meridian-layers-act,.meridian-layers-confirm .meridian-layers-act{margin:0}
.meridian-layers-err{color:#ffb5a8;font-size:12px}
.meridian-layers :focus-visible{outline:2px solid #ffcf4a;outline-offset:1px}
.meridian-layers-rounds{display:flex;gap:4px;flex-wrap:wrap}
.meridian-layers-rounds button{min-width:30px;height:28px;padding:0 8px;border:0;border-radius:8px;background:rgba(255,255,255,.07);color:#f2f2f6;font:650 12px system-ui,sans-serif;cursor:pointer}
.meridian-layers-rounds button:hover{background:rgba(255,255,255,.14);color:#ffcf4a}
.meridian-layers-rounds button[aria-pressed=true]{background:#ffcf4a;color:#12151f}
.meridian-layers-settings label{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin:8px 0}
.meridian-layers-settings select{min-width:108px;padding:4px 6px;background:#252a3a;color:#f2f2f6;border:1px solid rgba(255,255,255,.14);border-radius:7px;font:12px system-ui,sans-serif}
.meridian-layers-settings select:disabled,.meridian-layers-settings input:disabled{opacity:.45}
.meridian-layers-settings .meridian-layers-act{margin:2px 0;padding:5px 10px}
.meridian-layers-features{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));margin:6px 0 4px;gap:4px}
.meridian-layers-features label,.meridian-layers-settings label.meridian-layers-check{margin:0;padding:6px 7px;cursor:pointer;justify-content:flex-start;background:rgba(255,255,255,.05);border-radius:7px;flex-wrap:nowrap}
.meridian-layers-settings label.meridian-layers-check{margin:8px 0}
.meridian-layers-settings input{accent-color:#ffcf4a;margin:0;width:14px;height:14px;flex:none}
@media (pointer:coarse){.meridian-layers-tg{width:40px;height:40px}}
`;

  function ensureStyle() {
    if (document.getElementById("meridian-layers-style")) return;
    const style = document.createElement("style");
    style.id = "meridian-layers-style";
    style.textContent = CSS;
    (document.head || document.documentElement).append(style);
  }

  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const svg = body => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICONS = {
    road: svg('<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2Z"/><path d="M9 4v14M15 6v14"/>'),
    satellite: svg('<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
    terrain: svg('<path d="M2 20 9 7l4 6 2.5-3.5L22 20Z"/><path d="m7.6 9.6 1.4 1.4 1.5-1.6"/>'),
    coverage: svg('<circle cx="12" cy="5" r="2.4"/><path d="M9.6 17v-4.2l-1-.6V9.6a1.8 1.8 0 0 1 1.8-1.8h3.2a1.8 1.8 0 0 1 1.8 1.8v2.6l-1 .6V17"/><path d="M5.5 17.4C3.9 18 3 18.7 3 19.5 3 21 7 22 12 22s9-1 9-2.5c0-.8-.9-1.5-2.5-2.1"/>'),
    plonkit: svg('<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5Z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20"/><path d="M12 7.2a2.6 2.6 0 0 0-2.6 2.6c0 2 2.6 4.6 2.6 4.6s2.6-2.6 2.6-4.6A2.6 2.6 0 0 0 12 7.2Z"/>'),
    settings: svg('<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>'),
    ruler: svg('<path d="M3 17 17 3l4 4L7 21Z"/><path d="m7 13 2 2M10 10l1.5 1.5M13 7l2 2"/>'),
    path: svg('<circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><path d="M7 19h6.5a3.5 3.5 0 0 0 0-7h-3a3.5 3.5 0 0 1 0-7H17" stroke-dasharray="2.5 2.5"/>'),
    saved: svg('<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z"/>')
  };
  const TYPE_LABEL = {road: "Road", satellite: "Satellite", terrain: "Terrain"};
  const styleLabel = type => (mapStyle?.label?.(type)) || TYPE_LABEL[type];

  function button(key, label, on, extra = "") {
    return `<button type="button" class="meridian-layers-tg${on ? " on" : ""}" data-toggle="${key}" title="${esc(label)}" aria-label="${esc(label)}"${extra}>${ICONS[key]}</button>`;
  }
  function styleButton() {
    const next = P.nextMapType(prefs.mapType);
    const label = `Map style: ${styleLabel(prefs.mapType)}. Switch to ${styleLabel(next)}`;
    return `<button type="button" class="meridian-layers-tg" data-toggle="style" title="${esc(label)}" aria-label="${esc(label)}">${ICONS[next]}</button>`;
  }

  // The answer country: the chosen round on a summary, else current or last.
  function answerCountry(entry) {
    const list = rounds?.rounds || [];
    const pick = typeof entry.focusRound === "number" ? list.find(r => r.n === entry.focusRound) : list[rounds?.current ?? list.length - 1];
    return pick?.answer?.country || null;
  }
  function plonkitButton(entry) {
    if (!prefs.enabled.plonkit) return "";
    const country = answerCountry(entry);
    const link = country && C.plonkitLink(country);
    if (!link) return `<span class="meridian-layers-tg idle" role="link" title="Plonkit needs a confirmed answer country" aria-label="Plonkit unavailable without an answer country" aria-disabled="true">${ICONS.plonkit}</span>`;
    let name = country.toUpperCase();
    try { name = new Intl.DisplayNames(["en"], {type: "region"}).of(name) || name; } catch {}
    const title = link.guide ? `Plonkit guide: ${name}` : `Plonkit has no guide for ${name}: opens the guide list`;
    return `<a class="meridian-layers-tg" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}" aria-label="${esc(title)}">${ICONS.plonkit}</a>`;
  }

  function settingsPanel() {
    const has = {style: !!mapStyle, coverage: !!mapStyle, peek: !!peeks, history: !!historyNear};
    return `<div class="meridian-layers-settings" role="group" aria-label="Map tools settings">
      <b>Show tools</b>
      <div class="meridian-layers-features">${Object.entries(TOOLS).map(([key, label]) =>
        `<label><input type="checkbox" data-feature="${key}"${prefs.enabled[key] ? " checked" : ""}${has[key] === false ? " disabled" : ""}>${label}</label>`).join("")}</div>
      <label>Ruler units <select data-units${prefs.enabled.ruler ? "" : " disabled"}>
        <option value="metric"${prefs.units === "metric" ? " selected" : ""}>Metres / km</option>
        <option value="imperial"${prefs.units === "imperial" ? " selected" : ""}>Feet / miles</option>
      </select></label>
      <label>Coverage shows from <select data-coverage-zoom${prefs.enabled.coverage ? "" : " disabled"}>${[[0, "Any zoom"], [6, "Country zoom"], [8, "Region zoom (default)"], [11, "City zoom"]].map(([v, text]) =>
        `<option value="${v}"${prefs.coverageZoom === v ? " selected" : ""}>${text}</option>`).join("")}</select></label>
      <label class="meridian-layers-check"><input type="checkbox" data-record-path${prefs.recordPath ? " checked" : ""}${prefs.enabled.path && paths ? "" : " disabled"}>Record my movement (stays in this browser)</label>
      <label class="meridian-layers-check"><input type="checkbox" data-rugged${prefs.rugged ? " checked" : ""}${styleOn() ? "" : " disabled"}>Ruggedness overlay</label>
      <button type="button" class="meridian-layers-act" data-reset>Reset settings</button>
      <div class="meridian-layers-note" role="status">${temporary ? "Storage unavailable. Changes last until reload." : "Preferences stay in this browser."}</div>
    </div>`;
  }
  const coverageReady = () => !!mapStyle && prefs.enabled.coverage;

  const slider = (key, label, value) => `<label class="meridian-layers-slider">${label}
      <input type="range" data-${key} min="0" max="100" step="1" value="${value}" aria-label="${label} strength"><output>${value}%</output></label>`;
  function drawPanel(entry) {
    const el = entry.control;
    const info = [];
    const chooser = rounds && F ? F.chooserHtml(rounds, entry.focusRound) : "";
    if (chooser) info.push(`<div>${chooser}</div>`);
    // Strength sliders stay in view while their layer is on.
    const sliders = [];
    if (styleOn() && entry.style?.relief && prefs.mapType === "terrain") {
      sliders.push(slider("relief-opacity", "Shading", prefs.reliefOpacity));
    }
    if (coverageOn()) sliders.push(slider("coverage-opacity", "Coverage", prefs.coverageOpacity));
    if (sliders.length) info.push(`<div class="meridian-layers-sliders">${sliders.join("")}</div>`);
    if (styleOn() && prefs.rugged && terrain) info.push(terrain.legend(true));
    if (ruler.active) info.push(`<div><b>Ruler</b>${entry.lines.length ? `<button type="button" class="meridian-layers-act" data-clear>Clear lines</button>` : ""}
      <div class="meridian-layers-note">Click to measure. Double-click ends a line.</div></div>`);
    else if (coverageOn() && entry.style?.coverageHidden) info.push('<div class="meridian-layers-note">Coverage shows once you zoom in.</div>');
    else if (coverageOn() && panel) info.push('<div class="meridian-layers-note">Click the blue lines for Street View.</div>');
    if (entry.note) info.push(`<div class="meridian-layers-note" role="status">${esc(entry.note)}</div>`);
    if (entry.savedOpen && saved && prefs.enabled.saved) info.push(savedPanel(entry));
    if (entry.settings) info.push(settingsPanel());
    // Restore the same control after redraw, including asynchronous changes.
    const active = document.activeElement;
    const focus = active && el.contains(active) ? active : null;
    const tools = [
      styleOn() ? styleButton() : "",
      mapStyle && prefs.enabled.coverage ? button("coverage", coverageOn() ? "Hide Street View coverage" : "Show Street View coverage", coverageOn(), ` aria-pressed="${coverageOn()}"`) : "",
      prefs.enabled.ruler ? button("ruler", "Ruler: click to measure, double-click ends a line", ruler.active, ` aria-pressed="${ruler.active}"`) : "",
      roundPaths(entry).length ? button("path", prefs.showPath ? "Hide movement path" : "Show movement path", prefs.showPath, ` aria-pressed="${prefs.showPath}"`) : "",
      saved && prefs.enabled.saved ? button("saved", `Saved locations (${saved.count})`, !!entry.savedOpen, ` aria-expanded="${!!entry.savedOpen}" data-count="${saved.count > 999 ? "999+" : saved.count || ""}"`) : "",
      plonkitButton(entry)
    ].join("");
    el.innerHTML = `<div class="meridian-layers-row" role="toolbar" aria-label="Meridian map tools">${tools}${tools ? '<span class="meridian-layers-sep" aria-hidden="true"></span>' : ""}${
      button("settings", "Map tools settings", entry.settings, ` aria-expanded="${!!entry.settings}"`)}</div><div class="meridian-layers-info">${info.join("")}</div>`;
    if (focus) {
      const field = ["data-toggle", "data-feature", "data-clear", "data-units", "data-relief-opacity", "data-coverage-opacity", "data-coverage-zoom", "data-rugged", "data-reset", "data-round", "data-record-path"].find(name => focus.hasAttribute(name));
      const target = field ? [...el.querySelectorAll("[" + field + "]")].find(node => node.getAttribute(field) === focus.getAttribute(field)) : el.querySelector("a");
      target?.focus({preventScroll: true});
    }
    fit(entry);
  }

  // ---------- placement ----------
  function controlSlot(map) {
    const pos = window.google?.maps?.ControlPosition?.LEFT_TOP;
    const slot = pos != null ? map.controls?.[pos] : null;
    return slot && typeof slot.push === "function" ? slot : null;
  }
  function unslot(map, el) {
    const slot = controlSlot(map);
    if (!slot) return;
    for (let i = (slot.getLength?.() ?? 0) - 1; i >= 0; i--) if (slot.getAt(i) === el) slot.removeAt(i);
  }
  // Better Breakdown's buttons are not map controls: step beside or below them.
  function betterBreakdown(div) {
    const d = div.getBoundingClientRect();
    return ["#sv-coverage-toggle", "#map-type-toggle", "#path-focus"].map(s => document.querySelector(s)).filter(visible)
      .map(b => b.getBoundingClientRect())
      .filter(r => r.left >= d.left - 1 && r.right <= d.right + 1 && r.top >= d.top - 1 && r.bottom <= d.bottom + 1);
  }
  function place(map, entry) {
    const div = map.getDiv?.();
    if (!div) return;
    const el = entry.control;
    if (!entry.slotted) {
      if (el.parentNode !== div) div.appendChild(el);
    }
    const d = div.getBoundingClientRect();
    const rects = betterBreakdown(div);
    let top = entry.slotted ? 10 : 16, left = entry.slotted ? 10 : 16;
    if (rects.length) {
      top = Math.round(Math.min(...rects.map(r => r.top)) - d.top - 3);
      left = Math.ceil(Math.max(...rects.map(r => r.right)) - d.left + 10);
      if (left + 220 > d.width) {
        left = 8;
        top = Math.ceil(Math.max(...rects.map(r => r.bottom)) - d.top + 8);
      }
    }
    top = Math.max(0, Math.min(top, d.height - 50));
    const st = el.style;
    if (entry.slotted) {
      // Google sets the slot position; our margins only step around Better Breakdown.
      const m = `${top}px 10px 10px ${left}px`;
      if (st.margin !== m) st.margin = m;
    } else {
      if (st.top !== `${top}px`) st.top = `${top}px`;
      if (st.left !== `${left}px`) st.left = `${left}px`;
    }
    entry.box = {top, left, width: d.width, height: d.height};
    fit(entry);
  }
  function fit(entry) {
    const b = entry.box;
    if (!b) return;
    const st = entry.control.style;
    // A stacked Street View panel takes the bottom of the map: stay above it.
    const div = entry.map.getDiv?.();
    const sv = div?.querySelector?.(".meridian-sv[data-layout=bottom]");
    const bottom = sv ? sv.getBoundingClientRect().top - div.getBoundingClientRect().top : b.height;
    const w = `${Math.max(120, b.width - b.left - 10)}px`, h = `${Math.max(80, bottom - b.top - 10)}px`;
    if (st.maxWidth !== w) st.maxWidth = w;
    if (st.maxHeight !== h) st.maxHeight = h;
  }

  // ---------- events ----------
  function onControl(entry, event) {
    if (!allowed()) { event.preventDefault(); return; }
    const t = event.target.closest("[data-toggle],[data-clear],[data-reset],[data-round],[data-saved]");
    if (!t) return;
    if (t.matches("[data-saved]")) { if (saved) onSaved(entry, t); return; }
    if (t.matches("[data-reset]")) {
      prefs = P.preferences();
      savePrefs();
      if (ruler.active) ruler.set(false);
      ruler.redrawLines();
      refreshAll();
      return;
    }
    if (t.matches("[data-clear]")) { for (const e of attached.values()) { ruler.clearLines(e); drawPanel(e); } return; }
    if (t.matches("[data-round]")) {
      const n = t.dataset.round === "all" ? "all" : Number(t.dataset.round);
      entry.focusRound = n;
      F.focus(entry.map, rounds, n, window.google?.maps);
      safely("movement path", () => drawPaths(entry.map, entry));
      drawPanel(entry);
      return;
    }
    const key = t.dataset.toggle;
    if (key === "settings") {
      entry.settings = !entry.settings;
      drawPanel(entry);
      return;
    }
    if (!prefs.enabled[key]) return;
    if (key === "saved") { entry.savedOpen = !entry.savedOpen; entry.confirmClear = false; drawPanel(entry); return; }
    if (key === "path") { prefs.showPath = !prefs.showPath; savePrefs(); refreshAll("path"); return; }
    if (key === "ruler") { ruler.set(!ruler.active); syncToolFlag(); return; }
    if (key === "style") {
      prefs.mapType = P.nextMapType(prefs.mapType);
      savePrefs();
      refreshAll("style");
      return;
    }
    if (key === "coverage") {
      prefs.coverage = !prefs.coverage;
      savePrefs();
      refreshAll("coverage");
    }
  }

  function onChange(target) {
    if (!allowed()) return;
    if (target.matches("[data-feature]")) {
      const key = target.dataset.feature;
      if (!Object.hasOwn(TOOLS, key)) return;
      prefs.enabled[key] = target.checked;
      if (!target.checked) {
        if (key === "style") { prefs.mapType = "road"; prefs.rugged = false; }
        if (key === "coverage") prefs.coverage = false;
        if (key === "ruler") {
          for (const e of attached.values()) ruler.clearLines(e);
          if (ruler.active) ruler.set(false);
        }
        if (key === "history") historyCache.clear();
        if (key === "path") paths?.clear();
      }
      savePrefs();
      refreshAll();
      return;
    }
    if (target.matches("[data-record-path]")) {
      prefs.recordPath = !!target.checked;
      if (!prefs.recordPath) paths?.clear();
      savePrefs();
      refreshAll("path");
      return;
    }
    if (target.matches("[data-coverage-zoom]")) {
      const value = Number(target.value);
      if (!P.COVERAGE_ZOOM.includes(value)) return;
      prefs.coverageZoom = value;
      savePrefs();
      refreshAll("coverage");
      return;
    }
    if (target.matches("[data-units]")) {
      prefs.units = target.value === "imperial" ? "imperial" : "metric";
      savePrefs();
      ruler.redrawLines();
      for (const e of attached.values()) drawPanel(e);
      return;
    }
    if (target.matches("[data-relief-opacity], [data-coverage-opacity]")) {
      setStrength(target, true);
      return;
    }
    if (target.matches("[data-rugged]")) {
      prefs.rugged = !!target.checked && styleOn();
      savePrefs();
      refreshAll("rugged");
    }
  }

  // Sliders apply while dragging without redrawing the panel (a redraw would
  // drop the drag); the value is saved when the drag ends.
  function setStrength(target, save) {
    const value = Number(target.value);
    if (!P.percent(value)) return;
    const coverage = target.matches("[data-coverage-opacity]");
    if (coverage) prefs.coverageOpacity = value; else prefs.reliefOpacity = value;
    const out = target.parentNode?.querySelector?.("output");
    if (out) out.textContent = value + "%";
    for (const [map, e] of attached) {
      if (coverage) { if (coverageOn()) safely("coverage", () => mapStyle?.setCoverage(map, e, true, value / 100, prefs.coverageZoom, true)); }
      else safely("shading", () => mapStyle?.setReliefOpacity?.(map, e, value / 100));
    }
    if (save) savePrefs();
  }

  function attach(map) {
    ensureStyle();
    const control = document.createElement("div");
    control.className = "meridian-layers";
    const entry = {map, control, listeners: [], lines: [], current: null, clickSerial: 0, note: "", focusRound: null,
      cursor: map.get("draggableCursor") ?? null, dblZoom: map.get("disableDoubleClickZoom") || false};
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "wheel", "contextmenu", "touchstart"]) {
      control.addEventListener(type, e => e.stopPropagation(), {passive: type === "wheel" || type === "touchstart"});
    }
    control.addEventListener("click", e => onControl(entry, e));
    // Keys typed in the toolbar never reach GeoGuessr's own shortcuts.
    control.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Escape" && entry.settings && allowed() && !panel?.isOpen()) {
        entry.settings = false;
        drawPanel(entry);
        control.querySelector('[data-toggle="settings"]').focus();
      }
    });
    control.addEventListener("change", ({target}) => onChange(target));
    control.addEventListener("input", ({target}) => { if (target.type === "range" && allowed()) setStrength(target, false); });
    entry.listeners.push(map.addListener("click", event => onMapClick(map, entry, event)));
    entry.listeners.push(map.addListener("dblclick", () => { if (ruler.active) entry.current = null; }));
    attached.set(map, entry);
    const slot = controlSlot(map);
    if (slot) { slot.push(control); entry.slotted = true; }
    else control.classList.add("meridian-free");
    drawPanel(entry);
    place(map, entry);
    applyTools(map, entry);
    if (ruler.active) map.setOptions({draggableCursor: "crosshair", disableDoubleClickZoom: true});
    syncToolFlag();
  }

  function detach(map) {
    const entry = attached.get(map);
    if (!entry) return;
    attached.delete(map);
    // Each step on its own, so one failure can't leave the map styled.
    if (panel?.map === map) safely("panel", () => panel.close());
    if (peeks) safely("peeks", () => peeks.clear(map));
    if (mapStyle) safely("map style", () => mapStyle.release(map, entry));
    try {
      for (const l of entry.listeners) l.remove();
      ruler.clearLines(entry);
      clearPaths(entry);
      map.setOptions({draggableCursor: entry.cursor, disableDoubleClickZoom: entry.dblZoom});
    } catch {}
    clearTimeout(entry.noteTimer);
    if (entry.slotted) { try { unslot(map, entry.control); } catch {} }
    entry.control.remove();
    if (!attached.size) { terrain?.stop(); syncToolFlag(); }
  }

  // ---------- follow the page ----------
  function followPage() {
    syncRounds();
    if (!attached.size && !window.google?.maps?.ControlPosition) return;
    const ok = allowed();
    if (ok) paths?.pause();
    if (!ok && panel?.isOpen()) panel.close();
    const maps = ok ? resultMaps() : [];
    for (const map of [...attached.keys()]) if (!maps.includes(map)) detach(map);
    if (!attached.size && ruler.active) ruler.set(false);
    for (const map of maps) if (!attached.has(map)) { try { attach(map); } catch (e) { detach(map); console.warn("[Meridian] Map tools:", e); } }
    for (const [map, entry] of attached) {
      place(map, entry);
      // Track B reports relief shading after the map settles.
      const relief = !!entry.style?.relief;
      if (relief !== !!entry.shownRelief) { entry.shownRelief = relief; drawPanel(entry); }
    }
  }
  // Remove active tools before the browser paints a transition back to play.
  // Google rewrites thousands of tile and marker styles while the map zooms:
  // ignore changes inside the maps (and our own panel), and check the page at
  // most once per frame, still before it paints.
  let checkQueued = false;
  const ours = node => { for (const map of attached.keys()) if (map.getDiv?.()?.contains(node)) return true; return !!node?.closest?.(".meridian-sv"); };
  new MutationObserver(records => {
    if (checkQueued || !(attached.size || panel?.isOpen())) return;
    if (records?.length && records.every(r => ours(r.target))) return;
    checkQueued = true;
    const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : f => f();
    frame(() => {
      checkQueued = false;
      if ((attached.size || panel?.isOpen()) && !allowed()) followPage();
    });
  }).observe(document, {childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-qa", "hidden", "class", "style"]});
  setInterval(followPage, 300);
})();
