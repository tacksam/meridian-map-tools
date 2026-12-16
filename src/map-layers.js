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
      coverageHintSeen: s.coverageHintSeen === true,
      recordPath: s.recordPath !== false,
      hideBar: s.hideBar !== false,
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
    isSaved: panoId => !!saved?.has(panoId),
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

  // ---------- add-ons ----------
  // Another userscript can add a tool to the toolbar, before or after this one
  // loads: (window.MeridianMapToolsAddons ||= []).push(tool), or
  // MeridianMapTools.register(tool). A tool is {key, label, icon (SVG markup),
  // available(ctx), isOn(ctx), toggle(ctx), info(ctx) -> HTML shown under the
  // toolbar while on, onClick(target, ctx), onChange(target, ctx),
  // onMapClick({lat, lng}, ctx) -> true when handled, update(ctx), detach({map})}.
  // ctx = {map, maps, answer: {lat, lng, country} | null, open(panoId, {lat, lng, label}), redraw()}.
  // Add-ons are other scripts the user installed; their markup is theirs.
  const addons = [];
  const addonCall = (tool, name, ...args) => {
    try { return typeof tool[name] === "function" ? tool[name](...args) : undefined; }
    catch (e) { console.warn("[Meridian] add-on " + tool.key + ":", e); return undefined; }
  };
  function registerAddon(tool) {
    if (!tool || typeof tool.key !== "string" || !/^[a-z][\w-]{0,30}$/.test(tool.key) || addons.some(t => t.key === tool.key)) return false;
    addons.push(tool);
    // Tools queued before Map Tools loaded arrive while it is still starting.
    setTimeout(() => refreshAll(), 0);
    return true;
  }
  function addonCtx(entry) {
    const list = rounds?.rounds || [];
    const pick = typeof entry.focusRound === "number" ? list.find(r => r.n === entry.focusRound) : list[rounds?.current ?? list.length - 1];
    const a = pick?.answer;
    const answer = a && Number.isFinite(a.lat) && Number.isFinite(a.lng) ? {lat: a.lat, lng: a.lng, country: a.country || null} : null;
    return {map: entry.map, maps: window.google?.maps, answer,
      open: (panoId, at = {}) => !!(panel && allowed() && attached.has(entry.map) && typeof panoId === "string" && panoId &&
        panel.open(entry.map, {panoId}, {lat: at.lat, lng: at.lng, label: at.label || "Street View", what: at.what || "the dot"})),
      redraw: () => { if (attached.has(entry.map)) drawPanel(entry); }};
  }
  const shownAddons = entry => { const ctx = addonCtx(entry); return addons.filter(t => addonCall(t, "available", ctx)).map(t => [t, ctx]); };
  {
    const queued = window.MeridianMapToolsAddons;
    window.MeridianMapToolsAddons = {push: (...tools) => { for (const t of tools) registerAddon(t); return addons.length; }};
    window.MeridianMapTools = Object.freeze({register: registerAddon});
    if (Array.isArray(queued)) for (const t of queued) registerAddon(t);
  }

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
  const visible = el => { if (!el?.isConnected) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (getComputedStyle(el).visibility !== "hidden" || !!el.closest("[data-meridian-hidden]")); };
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
    const country = code => { try { return new Intl.DisplayNames(["en"], {type: "region"}).of(code.toUpperCase()) || code.toUpperCase(); } catch { return code.toUpperCase(); } };
    // Country when the round told us; else Google's name for the spot; else its coordinates.
    const name = e => [e.place, e.countryCode && country(e.countryCode)].filter(Boolean).join(", ") || `${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}`;
    const rows = list.map(e => `<li><span>${esc(name(e))} <i>${esc(e.tags.join(", "))} · ${esc(when(e.savedAt))}</i></span><button type="button" class="meridian-layers-x" data-saved="remove" data-id="${esc(e.id)}" data-tip="Remove" aria-label="Remove ${esc(name(e))}">×</button></li>`).join("");
    const actions = !saved.count ? "" : entry.confirmClear
      ? `<div class="meridian-layers-confirm">Clear ${saved.count} saved location${saved.count === 1 ? "" : "s"}? <button type="button" class="meridian-layers-act" data-saved="clear-yes">Yes, clear</button><button type="button" class="meridian-layers-act" data-saved="clear-no">No</button></div>`
      : `<div class="meridian-layers-actions"><button type="button" class="meridian-layers-act" data-saved="export">Export for Map Making App</button><button type="button" class="meridian-layers-act" data-saved="copy">Copy JSON</button><button type="button" class="meridian-layers-act" data-saved="clear">Clear all</button></div>`;
    return popover("saved", `Saved locations (${saved.count})`, `<div class="meridian-layers-saved">
      ${saved.count ? `<ul>${rows}</ul>${saved.count > 5 ? `<div class="meridian-layers-note">Latest 5 shown; export includes all.</div>` : ""}` : '<div class="meridian-layers-note">Open Street View from a pin or a blue line, then press the bookmark in its bar to save the view.</div>'}${actions}</div>`);
  }
  // Close the open popover and give focus back to its button.
  function closePopover(entry) {
    const key = entry.popover;
    if (!key) return;
    entry.popover = null;
    entry.confirmClear = false;
    drawPanel(entry);
    entry.control.querySelector(`[data-toggle="${key}"]`)?.focus({preventScroll: true});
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
    for (const [t, ctx] of shownAddons(entry)) if (addonCall(t, "isOn", ctx) && addonCall(t, "onMapClick", {lat, lng}, ctx) === true) return;
    if (!coverageOn() || !panel || !SV) return;
    const radius = P.clickRadius(C.metresPerPixel(lat, map.getZoom?.() ?? 10));
    const serial = ++entry.clickSerial;
    SV.nearest({lat, lng}, radius).then(pano => {
      if (serial !== entry.clickSerial || !allowed() || !attached.has(map)) return;
      if (!pano) { note(entry, "No Street View near that spot"); return; }
      panel.open(map, pano, {lat, lng, label: "Street View", what: "where you clicked"});
      if (!prefs.coverageHintSeen) { prefs.coverageHintSeen = true; savePrefs(); drawPanel(entry); }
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
[data-meridian-hidden]{visibility:hidden!important}
.meridian-layers{position:relative;margin:10px;z-index:1;font:500 12px/1.35 system-ui,-apple-system,sans-serif;color:#f2f2f6;user-select:none;overscroll-behavior:contain;overflow:auto;overflow-wrap:anywhere;scrollbar-width:thin}
.meridian-layers.meridian-free{position:absolute;top:0;left:0;margin:0;z-index:9999}
.meridian-layers *{box-sizing:border-box;text-transform:none;letter-spacing:normal}
.meridian-layers-row{display:inline-flex;flex-wrap:wrap;max-width:100%;gap:2px;padding:3px;border-radius:12px;background:rgba(18,21,31,.92);box-shadow:0 0 0 1px rgba(255,255,255,.06),0 2px 8px rgba(0,0,0,.3)}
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
.meridian-layers-info>div+.meridian-layers-pop{margin-top:10px}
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
.meridian-layers-saved li>span{min-width:0;overflow-wrap:anywhere}
.meridian-layers-saved li i{font-style:normal;color:#b9bccb}
.meridian-layers-x{border:0;background:transparent;color:#b9bccb;font:600 15px/1 system-ui,sans-serif;width:22px;height:22px;border-radius:6px;cursor:pointer;flex:none}
.meridian-layers-x:hover{background:rgba(255,255,255,.1);color:#ffcf4a}
.meridian-layers-actions,.meridian-layers-confirm{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.meridian-layers-actions .meridian-layers-act,.meridian-layers-confirm .meridian-layers-act{margin:0}
.meridian-layers-wide{width:44px;gap:1px}
.meridian-layers-caret{width:9px!important;height:9px!important;opacity:.7}
.meridian-layers-ext::before{content:"";position:absolute;right:4px;top:4px;width:5px;height:5px;border-top:1.5px solid currentColor;border-right:1.5px solid currentColor;opacity:.75}
.meridian-layers-info>.meridian-layers-pop{margin:0 -4px;padding:8px 4px 2px;border-top:0;border-radius:9px;background:rgba(255,255,255,.04);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07)}
.meridian-layers-pophead{display:flex;align-items:center;justify-content:space-between;margin:0 2px 6px 6px}
.meridian-layers-pophead b{font-size:13px}
.meridian-layers-pop section{padding:6px 6px 2px}
.meridian-layers-pop section+section{border-top:1px solid rgba(255,255,255,.08)}
.meridian-layers-pop h4{margin:0 0 4px;font:700 10px/1.2 system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#9ea2b3}
.meridian-layers-row2{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:4px 0;cursor:pointer}
.meridian-layers-row2>span{display:flex;flex-direction:column;gap:1px;min-width:0}
.meridian-layers-row2 small{font:500 10.5px/1.3 system-ui,-apple-system,sans-serif;color:#9ea2b3;text-transform:none;letter-spacing:0}
.meridian-layers-row2 select{flex:none;padding:4px 6px;background:#252a3a;color:#f2f2f6;border:1px solid rgba(255,255,255,.14);border-radius:7px;font:12px system-ui,sans-serif}
.meridian-layers-pop .meridian-layers-row2{padding:0 6px}
.meridian-layers-pop section .meridian-layers-row2{padding:0}
.meridian-layers-switch{appearance:none;-webkit-appearance:none;flex:none;position:relative;width:30px;height:18px;margin:0;border-radius:9px;background:#3a3f52;cursor:pointer;transition:background .15s}
.meridian-layers-switch::after{content:"";position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:#f2f2f6;transition:transform .15s}
.meridian-layers-switch:checked{background:#ffcf4a}
.meridian-layers-switch:checked::after{transform:translateX(12px);background:#12151f}
.meridian-layers-switch:disabled{opacity:.4;cursor:default}
.meridian-layers-choices{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;padding:0 6px 6px}
.meridian-layers-choice{display:flex;flex-direction:column;align-items:center;gap:3px;padding:7px 4px 6px;border:0;border-radius:8px;background:rgba(255,255,255,.06);color:#e6e7ee;font:600 11px system-ui,sans-serif;cursor:pointer}
.meridian-layers-choice svg{width:20px;height:20px}
.meridian-layers-choice:hover{background:rgba(255,255,255,.12)}
.meridian-layers-choice[aria-checked=true]{background:#ffcf4a;color:#12151f}
.meridian-layers-chips{display:flex;flex-wrap:wrap;gap:4px}
.meridian-layers-chip{cursor:pointer}
.meridian-layers-chip input{position:absolute;opacity:0;pointer-events:none}
.meridian-layers-chip span{display:inline-block;padding:4px 9px;border-radius:12px;background:rgba(255,255,255,.06);color:#9ea2b3;font-size:11px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.1)}
.meridian-layers-chip input:checked+span{background:rgba(255,207,74,.16);color:#ffcf4a;box-shadow:inset 0 0 0 1px rgba(255,207,74,.45)}
.meridian-layers-chip input:focus-visible+span{outline:2px solid #ffcf4a;outline-offset:1px}
.meridian-layers-chip input:disabled+span{opacity:.4}
.meridian-layers-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 6px 4px;border-top:1px solid rgba(255,255,255,.08)}
.meridian-layers-foot .meridian-layers-act{margin:0}
.meridian-layers-foot .meridian-layers-note{margin:0}
.meridian-layers-saved{padding:0 6px 4px}
.meridian-layers-err{color:#ffb5a8;font-size:12px}
.meridian-layers :focus-visible{outline:2px solid #ffcf4a;outline-offset:1px}
.meridian-layers-rounds{display:flex;gap:4px;flex-wrap:wrap}
.meridian-layers-rounds button{min-width:30px;height:28px;padding:0 8px;border:0;border-radius:8px;background:rgba(255,255,255,.07);color:#f2f2f6;font:650 12px system-ui,sans-serif;cursor:pointer}
.meridian-layers-rounds button:hover{background:rgba(255,255,255,.14);color:#ffcf4a}
.meridian-layers-rounds button[aria-pressed=true]{background:#ffcf4a;color:#12151f}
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
    saved: svg('<path d="M3 6h10M3 12h10M3 18h7"/><path d="M16 4h5v16l-2.5-2-2.5 2Z"/>'),
    caret: '<svg class="meridian-layers-caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  const TYPE_LABEL = {road: "Road", satellite: "Satellite", terrain: "Terrain"};
  const styleLabel = type => (mapStyle?.label?.(type)) || TYPE_LABEL[type];

  // tip: the fast tooltip (name · state · hint); label: for screen readers.
  function button(key, tip, on, extra = "", label = tip) {
    return `<button type="button" class="meridian-layers-tg${on ? " on" : ""}" data-toggle="${key}" data-tip="${esc(tip)}" aria-label="${esc(label)}"${extra}>${ICONS[key]}</button>`;
  }
  // Shows the style you are on; opens a menu to pick another.
  function styleButton(entry) {
    const open = entry.popover === "style";
    return `<button type="button" class="meridian-layers-tg meridian-layers-wide${open ? " on" : ""}" data-toggle="style" data-tip="Map style · ${esc(styleLabel(prefs.mapType))}"
      aria-label="Map style: ${esc(styleLabel(prefs.mapType))}" aria-haspopup="true" aria-expanded="${open}">${ICONS[prefs.mapType]}${ICONS.caret}</button>`;
  }
  const popover = (key, title, body) => `<div class="meridian-layers-pop" role="group" aria-label="${esc(title)}" data-pop="${key}">
    <div class="meridian-layers-pophead"><b>${esc(title)}</b><button type="button" class="meridian-layers-x" data-close aria-label="Close ${esc(title)}">×</button></div>${body}</div>`;
  function stylePanel() {
    const choices = P.MAP_TYPES.map(type => `<button type="button" role="radio" class="meridian-layers-choice" data-maptype="${type}" aria-checked="${prefs.mapType === type}">${ICONS[type]}<span>${esc(styleLabel(type))}</span></button>`).join("");
    return popover("style", "Map style", `<div class="meridian-layers-choices" role="radiogroup" aria-label="Map style">${choices}</div>
      <label class="meridian-layers-row2"><span>Ruggedness overlay<small>Highlights slopes; flat ground stays clear.</small></span><input type="checkbox" class="meridian-layers-switch" data-rugged${prefs.rugged ? " checked" : ""}></label>`);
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
    if (!link) return `<span class="meridian-layers-tg idle" role="link" tabindex="0" data-tip="Plonkit · answer country unknown" aria-label="Plonkit unavailable without an answer country" aria-disabled="true">${ICONS.plonkit}</span>`;
    let name = country.toUpperCase();
    try { name = new Intl.DisplayNames(["en"], {type: "region"}).of(name) || name; } catch {}
    const title = link.guide ? `Plonkit guide: ${name}` : `Plonkit has no guide for ${name}: opens the guide list`;
    return `<a class="meridian-layers-tg meridian-layers-ext" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer" data-tip="${esc(title)} (new tab)" aria-label="${esc(title)} (opens a new tab)">${ICONS.plonkit}</a>`;
  }

  // One pattern per row: label (with optional help) left, control right.
  const row = (label, control, help = "") => `<label class="meridian-layers-row2"><span>${label}${help ? `<small>${help}</small>` : ""}</span>${control}</label>`;
  function settingsPanel() {
    const has = {style: !!mapStyle, coverage: !!mapStyle, peek: !!peeks, history: !!historyNear, path: !!paths, saved: !!saved};
    const select = (attr, on, options, value) => `<select ${attr}${on ? "" : " disabled"}>${options.map(([v, text]) =>
      `<option value="${v}"${value === v ? " selected" : ""}>${text}</option>`).join("")}</select>`;
    return popover("settings", "Settings", `
      <section><h4>Coverage</h4>${row("Show from", select("data-coverage-zoom", prefs.enabled.coverage, [[0, "Any zoom"], [6, "Country"], [8, "Region"], [11, "City"]], prefs.coverageZoom), "Hidden when zoomed out further.")}</section>
      <section><h4>Ruler</h4>${row("Units", select("data-units", prefs.enabled.ruler, [["metric", "Metres / km"], ["imperial", "Feet / miles"]], prefs.units))}</section>
      <section><h4>Movement path</h4>${row("Record during rounds", `<input type="checkbox" class="meridian-layers-switch" data-record-path${prefs.recordPath ? " checked" : ""}${prefs.enabled.path && paths ? "" : " disabled"}>`, "Kept in this browser tab only.")}</section>
      <section><h4>Result page</h4>${row("Hide GeoGuessr's bottom bar", `<input type="checkbox" class="meridian-layers-switch" data-hide-bar${prefs.hideBar ? " checked" : ""}>`, "Space still goes to the next round.")}</section>
      <section><h4>Toolbar buttons</h4><div class="meridian-layers-chips">${Object.entries(TOOLS).map(([key, label]) =>
        `<label class="meridian-layers-chip"><input type="checkbox" data-feature="${key}"${prefs.enabled[key] ? " checked" : ""}${has[key] === false ? " disabled" : ""}><span>${label}</span></label>`).join("")}</div></section>
      <div class="meridian-layers-foot"><button type="button" class="meridian-layers-act" data-reset>Reset all</button>
      <span class="meridian-layers-note" role="status">${temporary ? "Storage unavailable: changes last until reload." : "Saved in this browser."}</span></div>`);
  }
  const coverageReady = () => !!mapStyle && prefs.enabled.coverage;

  const slider = (key, label, value) => `<label class="meridian-layers-slider">${label}
      <input type="range" data-${key} min="0" max="100" step="1" value="${value}" aria-label="${label} strength"><output>${value}%</output></label>`;
  function drawPanel(entry) {
    const el = entry.control;
    const info = [];
    // Add-ons first sync their own map layers (they may be gone on this round).
    const actx = addonCtx(entry);
    for (const t of addons) addonCall(t, "update", actx);
    const addonList = shownAddons(entry);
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
    else if (coverageOn() && panel && !prefs.coverageHintSeen) info.push('<div class="meridian-layers-note">Click a blue line for Street View there.</div>');
    for (const [t, ctx] of addonList) {
      if (!addonCall(t, "isOn", ctx)) continue;
      const html = addonCall(t, "info", ctx);
      if (html) info.push(`<div data-addon="${esc(t.key)}">${html}</div>`);
    }
    if (entry.note) info.push(`<div class="meridian-layers-note" role="status">${esc(entry.note)}</div>`);
    // One popover at a time, under the strip.
    if (entry.popover === "style" && styleOn()) info.push(stylePanel());
    else if (entry.popover === "saved" && saved && prefs.enabled.saved) info.push(savedPanel(entry));
    else if (entry.popover === "settings") info.push(settingsPanel());
    // Restore the same control after redraw, including asynchronous changes.
    const active = document.activeElement;
    const focus = active && el.contains(active) ? active : null;
    const pop = entry.popover;
    const groups = [
      [styleOn() ? styleButton(entry) : ""],
      [mapStyle && prefs.enabled.coverage ? button("coverage", `Street View coverage · ${coverageOn() ? "on" : "off"}`, coverageOn(), ` aria-pressed="${coverageOn()}"`, "Street View coverage") : "",
        prefs.enabled.ruler ? button("ruler", ruler.active ? "Ruler · on: click to measure, double-click ends a line" : "Ruler · off", ruler.active, ` aria-pressed="${ruler.active}"`, "Ruler") : "",
        roundPaths(entry).length ? button("path", `Movement path · ${prefs.showPath ? "shown" : "hidden"}`, prefs.showPath, ` aria-pressed="${prefs.showPath}"`, "Movement path") : "",
        ...addonList.map(([t, ctx]) => { const on = !!addonCall(t, "isOn", ctx), label = String(t.label || t.key);
          return `<button type="button" class="meridian-layers-tg${on ? " on" : ""}" data-addon-toggle="${esc(t.key)}" data-tip="${esc(label)} · ${on ? "on" : "off"}" aria-label="${esc(label)}" aria-pressed="${on}">${t.icon || esc(label.slice(0, 2))}</button>`; })],
      [saved && prefs.enabled.saved ? button("saved", `Saved locations · ${saved.count}`, pop === "saved", ` aria-haspopup="true" aria-expanded="${pop === "saved"}" data-count="${saved.count > 999 ? "999+" : saved.count || ""}"`, `Saved locations (${saved.count})`) : "",
        plonkitButton(entry)],
      [button("settings", "Settings", pop === "settings", ` aria-haspopup="true" aria-expanded="${pop === "settings"}"`)]
    ].map(g => g.join("")).filter(Boolean);
    entry.tips?.hide();
    el.innerHTML = `<div class="meridian-layers-row" role="toolbar" aria-label="Meridian map tools">${groups.join('<span class="meridian-layers-sep" aria-hidden="true"></span>')}</div><div class="meridian-layers-info">${info.join("")}</div>`;
    if (focus) {
      const field = ["data-toggle", "data-feature", "data-clear", "data-units", "data-relief-opacity", "data-coverage-opacity", "data-coverage-zoom", "data-rugged", "data-reset", "data-round", "data-record-path", "data-hide-bar", "data-maptype", "data-close"].find(name => focus.hasAttribute(name));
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
    // The panel lives on <body> (above GeoGuessr's overlays), not in the map.
    const sv = panel?.map === entry.map ? document.querySelector(".meridian-sv[data-layout=bottom]") : null;
    const bottom = sv ? sv.getBoundingClientRect().top - div.getBoundingClientRect().top : b.height;
    const w = `${Math.max(120, b.width - b.left - 10)}px`, h = `${Math.max(80, bottom - b.top - 10)}px`;
    if (st.maxWidth !== w) st.maxWidth = w;
    if (st.maxHeight !== h) st.maxHeight = h;
  }

  // ---------- events ----------
  function onControl(entry, event) {
    if (!allowed()) { event.preventDefault(); return; }
    const addonToggle = event.target.closest("[data-addon-toggle]");
    if (addonToggle?.dataset?.addonToggle) {
      const tool = addons.find(t => t.key === addonToggle.dataset.addonToggle);
      if (tool) { addonCall(tool, "toggle", addonCtx(entry)); refreshAll(); }
      return;
    }
    const addonBox = event.target.closest("[data-addon]");
    if (addonBox?.dataset?.addon) {
      const tool = addons.find(t => t.key === addonBox.dataset.addon);
      if (tool) addonCall(tool, "onClick", event.target, addonCtx(entry));
      return;
    }
    const t = event.target.closest("[data-toggle],[data-clear],[data-reset],[data-round],[data-saved],[data-maptype],[data-close]");
    if (!t) return;
    if (t.matches("[data-close]")) { closePopover(entry); return; }
    if (t.matches("[data-maptype]")) {
      if (!styleOn() || !P.MAP_TYPES.includes(t.dataset.maptype)) return;
      prefs.mapType = t.dataset.maptype;
      savePrefs();
      refreshAll("style");
      return;
    }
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
    if (key === "settings" || key === "saved" || key === "style") {
      if (key !== "settings" && !prefs.enabled[key]) return;
      entry.popover = entry.popover === key ? null : key;
      entry.confirmClear = false;
      drawPanel(entry);
      return;
    }
    if (!prefs.enabled[key]) return;
    if (key === "path") { prefs.showPath = !prefs.showPath; savePrefs(); refreshAll("path"); return; }
    if (key === "ruler") { ruler.set(!ruler.active); syncToolFlag(); return; }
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
    if (target.matches("[data-hide-bar]")) {
      prefs.hideBar = !!target.checked;
      savePrefs();
      syncBar();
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
      cursor: map.get("draggableCursor") ?? null, dblZoom: map.get("disableDoubleClickZoom") || false, popover: null};
    entry.tips = globalThis.MeridianTips?.attach(control) || null;
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "wheel", "contextmenu", "touchstart"]) {
      control.addEventListener(type, e => e.stopPropagation(), {passive: type === "wheel" || type === "touchstart"});
    }
    control.addEventListener("click", e => onControl(entry, e));
    // Keys typed in the toolbar never reach GeoGuessr's own shortcuts.
    control.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Escape" && entry.popover && allowed() && !panel?.isOpen()) closePopover(entry);
    });
    control.addEventListener("change", ({target}) => {
      const box = target.closest?.("[data-addon]");
      const tool = box?.dataset?.addon ? addons.find(t => t.key === box.dataset.addon) : null;
      if (tool) { if (allowed()) addonCall(tool, "onChange", target, addonCtx(entry)); return; }
      onChange(target);
    });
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
    for (const t of addons) addonCall(t, "detach", {map});
    if (mapStyle) safely("map style", () => mapStyle.release(map, entry));
    try {
      for (const l of entry.listeners) l.remove();
      ruler.clearLines(entry);
      clearPaths(entry);
      map.setOptions({draggableCursor: entry.cursor, disableDoubleClickZoom: entry.dblZoom});
    } catch {}
    clearTimeout(entry.noteTimer);
    entry.tips?.hide();
    if (entry.slotted) { try { unslot(map, entry.control); } catch {} }
    entry.control.remove();
    if (!attached.size) { terrain?.stop(); syncToolFlag(); }
  }

  // ---------- GeoGuessr's bottom bar ----------
  // The bar (Play again, Breakdown, the score) floats over the bottom of the
  // result map. While our tools are on the map it is hidden; GeoGuessr's own
  // Space key still goes on. visible() still counts what is inside it.
  let hiddenBar = null;
  function findBar(div) {
    if (typeof document.elementFromPoint !== "function" || typeof div.getBoundingClientRect !== "function") return null;
    const vw = window.innerWidth, vh = window.innerHeight;
    if (div.getBoundingClientRect().bottom < vh - 4) return null; // the map stops above it
    let found = null, hits = 0;
    for (const f of [0.2, 0.5, 0.8]) {
      let e = document.elementFromPoint(vw * f, vh - 3);
      if (!e || div.contains(e) || e.closest(".meridian-sv")) continue;
      while (e.parentElement && e.parentElement !== document.body && getComputedStyle(e).position !== "fixed") e = e.parentElement;
      if (getComputedStyle(e).position !== "fixed" || e.contains(div)) continue;
      const b = e.getBoundingClientRect();
      if (b.width < vw * 0.5 || b.bottom < vh - 4 || b.height > vh * 0.4) continue;
      if (found && found !== e) continue;
      found = e;
      hits++;
    }
    return hits >= 2 ? found : null;
  }
  function syncBar() {
    const want = prefs.hideBar && attached.size > 0 && allowed();
    if (hiddenBar && (!want || !hiddenBar.isConnected)) { hiddenBar.removeAttribute("data-meridian-hidden"); hiddenBar = null; }
    if (!want || hiddenBar) return;
    for (const map of attached.keys()) {
      const div = map.getDiv?.();
      const bar = div && findBar(div);
      if (bar) { bar.setAttribute("data-meridian-hidden", ""); hiddenBar = bar; return; }
    }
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
    safely("bottom bar", syncBar);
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
