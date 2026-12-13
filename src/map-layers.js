(() => {
  "use strict";
  // Post-guess controls. Duels are restricted to final summaries.
  // Runs in the page (it needs GeoGuessr's Google maps, caught by
  // camera-probe.js). Never fetches GeoGuessr's game API and never clicks or
  // keys anything in the game.
  // Works with Better Breakdown: controls use "meridian-" names only, and
  // while the ruler is on <html data-meridian-tool="ruler"> tells it to leave
  // map clicks alone.
  const C = globalThis.MeridianMapLayersCore;

  const PREFS_KEY = "meridianPublicLayers";
  const features = {terrain: "Terrain", ruler: "Ruler", plonkit: "Plonkit"};
  // Only restore recognised values. Old settings and page storage can be malformed.
  const opacityOptions = [0, 25, 50, 75, 100]; // 0 selects each layer's original opacity.
  function preferences(saved) {
    const enabled = Object.fromEntries(Object.keys(features).map(key => [key, saved?.enabled?.[key] !== false]));
    return {
      enabled,
      elevation: enabled.terrain && saved?.elevation === true,
      rugged: enabled.terrain && saved?.rugged === true && saved?.elevation !== true,
      units: saved?.units === "imperial" ? "imperial" : "metric",
      opacity: opacityOptions.includes(saved?.opacity) ? saved.opacity : 0
    };
  }
  let prefs = preferences(), temporary = false;
  try {
    const saved = localStorage.getItem(PREFS_KEY);
    if (saved) {
      try { prefs = preferences(JSON.parse(saved)); } catch {} // Ignore invalid JSON.
    }
  } catch { temporary = true; }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); temporary = false; }
    catch { temporary = true; }
  }

  const attached = new Map();     // map -> {control, listeners: []}
  const terrain = createTerrain(C);
  const ruler = createRuler(C, attached, () => prefs, drawPanel);
  let round = null;
  const allowed = () => C.layersAllowed(location.pathname, pageState());
  const syncAnswer = observeResults(allowed, answer => {
    round = answer;
    if (allowed()) refreshAll();
  }, () => prefs.enabled.plonkit);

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

  // Keep the terrain canvas in place when only the opacity changes.
  function applyOverlays(map, entry) {
    const mode = prefs.elevation ? "elevation" : prefs.rugged ? "rugged" : null;
    const opacity = prefs.opacity / 100 || (prefs.rugged ? 0.78 : 0.55);
    if (entry.mode !== mode) {
      if (entry.terrain) removeOverlay(map, entry.terrain);
      entry.mode = mode;
      entry.terrain = null;
      if (mode) {
        const paint = prefs.rugged ? terrain.paintRugged : terrain.paintElevation;
        entry.terrain = createOverlay("meridian-" + mode, paint, opacity, allowed, () => drawPanel(entry));
        map.overlayMapTypes.push(entry.terrain);
      }
    } else entry.terrain?.setOpacity(opacity);
  }
  function refreshAll() {
    if (!prefs.elevation && !prefs.rugged) terrain.stop();
    if (!allowed()) return;
    for (const [map, entry] of attached) { applyOverlays(map, entry); drawPanel(entry); }
  }

  function onMapClick(map, entry, event) {
    if (!allowed() || !attached.has(map)) return;
    const lat = event?.latLng?.lat?.(), lng = event?.latLng?.lng?.();
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (ruler.active) ruler.addPoint(map, entry, lat, lng);
  }

  // ---------- control ----------
  // Round toggles in a row like Better Breakdown's (same size, look and
  // height), placed just right of its three when they are there. Legends and
  // options show under the row only while their layer is on.
  const CSS = `
.meridian-layers{position:absolute;top:16px;left:16px;z-index:9999;font:500 12px/1.35 system-ui,-apple-system,sans-serif;color:#f2f2f6;user-select:none;overscroll-behavior:contain;overflow:auto;overflow-wrap:anywhere}
.meridian-layers *{box-sizing:border-box}
.meridian-layers-row{display:flex;flex-wrap:wrap;gap:8px;padding:3px}
.meridian-layers-tg{width:36px;height:36px;padding:7px;border:0;border-radius:100%;background:rgba(18,21,31,.92);color:#fff;cursor:pointer;opacity:.94;box-shadow:rgba(0,0,0,.3) 0 1px 4px -1px;display:flex;align-items:center;justify-content:center}
.meridian-layers-tg:hover{opacity:1;color:#ffcf4a}
.meridian-layers-tg.on{opacity:1;color:#ffcf4a;box-shadow:0 0 0 2px #ffcf4a}
.meridian-layers-tg.idle{opacity:.65;color:#bbb;cursor:default}
.meridian-layers-settings select:disabled{opacity:.55}
a.meridian-layers-tg{text-decoration:none}
.meridian-layers-tg svg{width:22px;height:22px;display:block}
.meridian-layers-info{width:260px;max-width:100%;margin-top:8px;padding:10px 12px;border-radius:10px;background:rgba(18,21,31,.92);box-shadow:rgba(0,0,0,.3) 0 1px 4px -1px}
.meridian-layers-info:empty{display:none}
.meridian-layers-info>div+div{margin-top:7px;padding-top:6px;border-top:1px solid rgba(255,255,255,.12)}
.meridian-layers-info b{font-weight:650;font-size:12px}
.meridian-layers-legend{height:11px;border-radius:6px;margin:8px 0 4px;box-shadow:inset 0 0 0 1px #ffffff38}
.meridian-layers-scale{display:flex;justify-content:space-between;font-size:11px;opacity:.9}
.meridian-layers-info select{background:#2b2842;color:#fff;border:1px solid #57536f;border-radius:6px;font:11px system-ui,sans-serif;padding:1px 3px}
.meridian-layers-note{font-size:11px;opacity:.9;margin-top:3px}
.meridian-layers-act{border:1px solid #57536f;background:transparent;color:#fff;border-radius:7px;padding:2px 8px;font:600 11px system-ui,sans-serif;cursor:pointer;margin-left:6px}
.meridian-layers-err{color:#ffb5a8;font-size:12px}
.meridian-layers :focus-visible{outline:2px solid #fff;outline-offset:2px}
.meridian-layers-settings label{display:flex;align-items:center;justify-content:space-between;gap:4px;flex-wrap:wrap;margin:7px 0}
.meridian-layers-settings select{min-width:105px;padding:4px 6px;font-size:12px}
.meridian-layers-settings .meridian-layers-act{margin:2px 0;padding:4px 8px}
.meridian-layers-settings .meridian-layers-note{font-size:11px;opacity:.85}
.meridian-layers-features{display:grid;grid-template-columns:repeat(auto-fit,minmax(68px,1fr));margin:5px 0 8px;gap:4px}
.meridian-layers-features label{margin:0;padding:6px 3px;cursor:pointer;justify-content:flex-start;background:#ffffff10;border-radius:5px}
.meridian-layers-features input{accent-color:#ffcf4a;margin:0;width:14px;height:14px}
.meridian-layers-act:hover{border-color:#ffcf4a}
`;

  function ensureStyle() {
    if (document.getElementById("meridian-layers-style")) return;
    const style = document.createElement("style");
    style.id = "meridian-layers-style";
    style.textContent = CSS;
    (document.head || document.documentElement).append(style);
  }

  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const svg = body => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICONS = {
    elevation: svg('<path d="M2 20 9 7l4 6 2.5-3.5L22 20Z"/><path d="m7.6 9.6 1.4 1.4 1.5-1.6"/>'),
    rugged: svg('<path d="M2 18l3-6 3 4 3-9 3 7 3-4 5 8"/><path d="M2 21h20"/>'),

    plonkit: svg('<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5Z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20"/><path d="M12 7.2a2.6 2.6 0 0 0-2.6 2.6c0 2 2.6 4.6 2.6 4.6s2.6-2.6 2.6-4.6A2.6 2.6 0 0 0 12 7.2Z"/>'),

    settings: svg('<path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>'),
    ruler: svg('<path d="M3 17 17 3l4 4L7 21Z"/><path d="m7 13 2 2M10 10l1.5 1.5M13 7l2 2"/>')
  };
  const TOGGLES = [
    ["terrain"], ["ruler", "Ruler: click to measure, double-click ends a line"]
  ];
  const isOn = key => key === "ruler" ? ruler.active : prefs.elevation || prefs.rugged;
  const terrainTitle = () => prefs.elevation ? "Terrain: elevation (click for ruggedness)"
    : prefs.rugged ? "Terrain: ruggedness (click to turn off)" : "Terrain (click for elevation, again for ruggedness)";
  function toggleButton([key, title]) {
    const label = key === "terrain" ? terrainTitle() : title;
    const icon = key === "terrain" ? ICONS[prefs.rugged ? "rugged" : "elevation"] : ICONS[key];
    return `<button type="button" class="meridian-layers-tg${isOn(key) ? " on" : ""}" data-toggle="${key}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${isOn(key)}">${icon}</button>`;
  }

  function plonkitButton(round) {
    if (!prefs.enabled.plonkit) return "";
    const link = round && C.plonkitLink(round.actual, round.actualRegion);
    if (!link) return `<span class="meridian-layers-tg idle" role="link" title="Plonkit needs a confirmed answer country" aria-label="Plonkit unavailable without an answer country" aria-disabled="true">${ICONS.plonkit}</span>`;
    let name = round.actual;
    try { name = new Intl.DisplayNames(["en"], {type: "region"}).of(name) || name; } catch {}

    const title = link.guide ? `Plonkit guide: ${name}` : `Plonkit has no guide for ${name}: opens the guide list`;
    return `<a class="meridian-layers-tg" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}" aria-label="${esc(title)}">${ICONS.plonkit}</a>`;
  }

  function settingsPanel() {
    return `<div class="meridian-layers-settings" role="group" aria-label="Map settings">
      <b>Show tools</b>
      <div class="meridian-layers-features">${Object.entries(features).map(([key, label]) =>
        `<label><input type="checkbox" data-feature="${key}"${prefs.enabled[key] ? " checked" : ""}>${label}</label>`).join("")}</div>
      <label>Ruler units <select data-units${prefs.enabled.ruler ? "" : " disabled"}>
        <option value="metric"${prefs.units === "metric" ? " selected" : ""}>Metres / km</option>
        <option value="imperial"${prefs.units === "imperial" ? " selected" : ""}>Feet / miles</option>
      </select></label>
      <label>Terrain opacity <select data-opacity${prefs.enabled.terrain ? "" : " disabled"}>${opacityOptions.map(value =>
        `<option value="${value}"${prefs.opacity === value ? " selected" : ""}>${value ? value + "%" : "Auto"}</option>`).join("")}</select></label>
      <button type="button" class="meridian-layers-act" data-reset>Reset settings</button>
      <div class="meridian-layers-note" role="status">${temporary ? "Storage unavailable. Changes last until reload." : "Preferences stay in this browser."}</div>
    </div>`;
  }

  function drawPanel(entry) {
    const el = entry.control;
    const info = entry.settings ? [settingsPanel()] : [];

    if (prefs.elevation || prefs.rugged) info.push(terrain.legend(prefs.rugged));
    if (entry.terrain?.failed) info.push('<div class="meridian-layers-err" role="status">Some terrain tiles could not load. Cycle terrain off and on to retry.</div>');
    if (ruler.active) info.push(`<div><b>Ruler</b>${entry.lines.length ? `<button type="button" class="meridian-layers-act" data-clear>Clear lines</button>` : ""}
      <div class="meridian-layers-note">Click to measure. Double-click ends a line.</div></div>`);
    // Restore the same control after redraw, including asynchronous tile/data changes.
    const active = document.activeElement;
    const focus = active && el.contains(active) ? active : null;
    el.innerHTML = `<div class="meridian-layers-row" role="group" aria-label="Meridian map tools">${TOGGLES.filter(([key]) => prefs.enabled[key]).map(toggleButton).join("")}${plonkitButton(round)}
        <button type="button" class="meridian-layers-tg${entry.settings ? " on" : ""}" data-toggle="settings" title="Map settings" aria-label="Map settings" aria-expanded="${!!entry.settings}">${ICONS.settings}</button>
      </div>
      <div class="meridian-layers-info">${info.join("")}</div>`;
    if (focus) {
      const field = ["data-toggle", "data-feature", "data-clear", "data-units", "data-opacity", "data-reset"].find(name => focus.hasAttribute(name));
      const target = field ? [...el.querySelectorAll("[" + field + "]")].find(node => node.getAttribute(field) === focus.getAttribute(field)) : el.querySelector("a");
      target?.focus({preventScroll: true});
    }
  }

  // Line up with Better Breakdown's buttons when they are on this map.
  function place(map, entry) {
    const div = map.getDiv?.();
    if (!div) return;
    if (entry.control.parentNode !== div) div.appendChild(entry.control);
    const bb = ["#sv-coverage-toggle", "#map-type-toggle", "#path-focus"].map(s => document.querySelector(s)).filter(visible);
    const d = div.getBoundingClientRect();
    const {width, height} = d;
    const rects = bb.map(b => b.getBoundingClientRect()).filter(r =>
      r.left >= d.left - 1 && r.right <= d.right + 1 && r.top >= d.top - 1 && r.bottom <= d.bottom + 1);
    let top = 16, left = 16, heightLimit = height;
    if (rects.length) {
      top = Math.round(Math.min(...rects.map(r => r.top)) - d.top - 3);
      left = Math.ceil(Math.max(...rects.map(r => r.right)) - d.left + 16);
      if (left + 268 > width) {
        left = 8;
        top = Math.ceil(Math.max(...rects.map(r => r.bottom)) - d.top + 8);
        if (top + 50 > height) {
          top = 8;
          heightLimit = Math.min(...rects.map(r => r.top)) - d.top;
        }
      }
    }
    top = Math.max(0, Math.min(top, height - 50));
    const st = entry.control.style;
    st.maxWidth = `${width - left - 8}px`;
    st.maxHeight = `${heightLimit - top - 8}px`;
    if (st.top !== `${top}px`) st.top = `${top}px`;
    if (st.left !== `${left}px`) st.left = `${left}px`;
  }

  function onControl(entry, event) {
    if (!allowed()) { event.preventDefault(); return; }
    const t = event.target.closest("[data-toggle],[data-clear],[data-reset]");
    if (!t) return;

    if (t.matches("[data-reset]")) {
      prefs = preferences();
      savePrefs();
      ruler.redrawLines();
      refreshAll();
      return;
    }
    if (t.matches("[data-clear]")) { for (const e of attached.values()) { ruler.clearLines(e); drawPanel(e); } return; }
    const key = t.dataset.toggle;
    if (key === "settings") {
      entry.settings = !entry.settings;
      drawPanel(entry);
      return;
    }
    if (!prefs.enabled[key]) return;
    if (key === "ruler") { ruler.set(!ruler.active); return; }
    if (key !== "terrain") return;
    Object.assign(prefs, C.nextTerrain(prefs));
    savePrefs();
    refreshAll();
  }

  function attach(map) {
    ensureStyle();
    const control = document.createElement("div");
    control.className = "meridian-layers";
    const entry = {control, listeners: [], lines: [], current: null, cursor: map.get("draggableCursor") ?? null, dblZoom: map.get("disableDoubleClickZoom") || false};
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "wheel", "contextmenu", "touchstart"]) {
      control.addEventListener(type, e => e.stopPropagation(), {passive: type === "wheel" || type === "touchstart"});
    }
    control.addEventListener("click", e => onControl(entry, e));
    control.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Escape" && entry.settings && allowed()) {
        entry.settings = false;
        drawPanel(entry);
        control.querySelector('[data-toggle="settings"]').focus();
      }
    });
    control.addEventListener("change", ({target}) => {
      if (!allowed()) return;
      const value = Number(target.value);
      if (target.matches("[data-feature]")) {
        const key = target.dataset.feature;
        if (!Object.hasOwn(features, key)) return;
        prefs.enabled[key] = target.checked;
        if (!target.checked) {
          if (key === "terrain") prefs.elevation = prefs.rugged = false;
          if (key === "ruler") {
            for (const e of attached.values()) ruler.clearLines(e);
            if (ruler.active) ruler.set(false);
          }
        }
        savePrefs();
        refreshAll();
        return;
      }
      if (target.matches("[data-units]")) {
        prefs.units = target.value === "imperial" ? "imperial" : "metric";
        savePrefs();
        ruler.redrawLines();
        for (const e of attached.values()) drawPanel(e);
        return;
      }
      if (target.matches("[data-opacity]") && opacityOptions.includes(value)) prefs.opacity = value;
      else return;
      savePrefs();
      refreshAll();
    });
    entry.listeners.push(map.addListener("click", event => onMapClick(map, entry, event)));
    entry.listeners.push(map.addListener("dblclick", () => { if (ruler.active) entry.current = null; }));
    attached.set(map, entry);
    place(map, entry);
    applyOverlays(map, entry);
    drawPanel(entry);
    if (ruler.active) map.setOptions({draggableCursor: "crosshair", disableDoubleClickZoom: true});
  }

  function detach(map) {
    const entry = attached.get(map);
    if (!entry) return;
    attached.delete(map);
    try {
      if (entry.terrain) removeOverlay(map, entry.terrain);
      for (const l of entry.listeners) l.remove();
      ruler.clearLines(entry);
      map.setOptions({draggableCursor: entry.cursor, disableDoubleClickZoom: entry.dblZoom});
    } catch {}
    entry.control.remove();
    if (!attached.size) terrain.stop();
  }

  // ---------- follow the page ----------
  function followPage() {
    syncAnswer();
    if (!attached.size && !window.google?.maps?.ControlPosition) return;
    const maps = allowed() ? resultMaps() : [];
    for (const map of [...attached.keys()]) if (!maps.includes(map)) detach(map);
    if (!attached.size && ruler.active) ruler.set(false);
    for (const map of maps) if (!attached.has(map)) { try { attach(map); } catch (e) { detach(map); console.warn("[Meridian] Map layers:", e); } }
    for (const [map, entry] of attached) place(map, entry);
  }
  // Remove active tools before the browser paints a transition back to play.
  new MutationObserver(() => {
    if (attached.size && !allowed()) followPage();
  }).observe(document, {childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-qa", "hidden", "class", "style"]});
  setInterval(followPage, 300);
})();
