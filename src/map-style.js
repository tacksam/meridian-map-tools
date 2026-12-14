// Map style: Google's own Road / Satellite / Terrain map types, the official
// Street View coverage layer, and our relief and ruggedness overlays.
// See docs/CONTRACTS-2.0.md, "Map style".
// GeoGuessr's map can use a vector mapId, where Google's terrain type isn't
// drawn; then (or whenever terrain doesn't stick) our own shaded relief from
// Terrarium tiles stands in, and entry.style.relief says so.
function createMapStyle(C, terrain, options = {}) {
  // The bundle is strict; a directive here would clash with the default parameter.
  const allowed = options.allowed || (() => true);
  const onError = options.onError;
  const onCoverageShown = options.onCoverageShown || (() => {});
  // Zoomed out further than this, coverage paints whole countries blue.
  const COVERAGE_MIN_ZOOM = 8;
  const TYPES = {road: "roadmap", satellite: "hybrid", terrain: "terrain"};
  const LABELS = {road: "Road", satellite: "Satellite", terrain: "Terrain"};
  const ORDER = ["road", "satellite", "terrain"];
  const VERIFY_MS = 2500, RUGGED_OPACITY = 0.78;
  const STYLE_ID = "meridian-style-css";
  const COVERAGE_ATTR = "data-meridian-coverage";
  const VIVID_ATTR = "data-meridian-coverage-vivid";
  // Coverage tiles are plain <img> elements on raster and vector maps alike
  // (checked on a vector map in Dec 2026). Only styles what Google already
  // loaded: nothing is requested from these URLs.
  const COVERAGE_IMG = 'img[src*="svv"]';
  const internals = new WeakMap(); // entry -> handles that aren't plain data

  const maps = () => window.google?.maps;
  function parts(map, entry) {
    entry.style ||= {originalType: map.getMapTypeId?.() ?? null, type: null, relief: false,
      coverage: false, coverageOpacity: null, coverageFixed: null, rugged: false};
    if (!internals.has(entry)) internals.set(entry, {listeners: [], verify: null, timer: null, changed: false});
    return [entry.style, internals.get(entry)];
  }

  // A mapId with vector rendering keeps only Google's road style.
  function vector(map) {
    const rendering = map.getRenderingType?.();
    return rendering != null && rendering === (maps()?.RenderingType?.VECTOR ?? "VECTOR");
  }

  function apply(map, h, id) {
    if (map.getMapTypeId?.() === id) return;
    h.setting = true;
    try { map.setMapTypeId(id); } finally { h.setting = false; }
    h.changed = true;
  }

  function showRelief(map, entry) {
    const [st, h] = parts(map, entry);
    st.relief = true;
    if (h.relief) return;
    h.relief = createOverlay("meridian-relief", terrain.paintRelief, st.reliefOpacity ?? 1, allowed, onError);
    // Under every other overlay, ours (ruggedness) and other scripts' alike.
    const list = map.overlayMapTypes;
    if (list.insertAt) list.insertAt(0, h.relief);
    else list.push(h.relief);
  }
  function hideRelief(map, entry) {
    const [st, h] = parts(map, entry);
    st.relief = false;
    if (h.relief) removeOverlay(map, h.relief);
    h.relief = null;
  }

  function stopVerify(h) {
    h.verify?.remove();
    clearTimeout(h.timer);
    h.verify = h.timer = null;
  }
  // Terrain is only trusted once the map settles with it.
  function verify(map, entry) {
    const [st, h] = parts(map, entry);
    stopVerify(h);
    if (!allowed() || st.type !== "terrain" || st.relief) return;
    if (map.getMapTypeId?.() !== "terrain") showRelief(map, entry);
  }

  function watch(map, entry) {
    const [st, h] = parts(map, entry);
    if (h.watching) return;
    h.watching = true;
    h.listeners.push(map.addListener("maptypeid_changed", () => {
      if (h.setting || !allowed()) return;
      // Something else (the page) changed the type while terrain was wanted.
      if (st.type === "terrain" && !st.relief && map.getMapTypeId?.() !== "terrain") showRelief(map, entry);
    }));
  }

  function setType(map, entry, type) {
    if (!Object.hasOwn(TYPES, type)) throw new RangeError(`Unknown map style: ${type}`);
    const [st, h] = parts(map, entry);
    stopVerify(h);
    st.type = type;
    watch(map, entry);
    if (type === "terrain" && vector(map)) {
      apply(map, h, "roadmap");
      showRelief(map, entry);
      return;
    }
    hideRelief(map, entry);
    apply(map, h, TYPES[type]);
    if (type !== "terrain") return;
    if (map.getMapTypeId?.() !== "terrain") { showRelief(map, entry); return; }
    const listener = map.addListener("idle", () => verify(map, entry));
    h.verify = listener;
    h.timer = setTimeout(() => verify(map, entry), VERIFY_MS);
  }

  // A strength from 0 to 1; anything unreadable is full strength.
  const unit = v => { const n = Number(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1; };

  // ---------- coverage ----------
  function ensureCss() {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `[${COVERAGE_ATTR}] ${COVERAGE_IMG}{opacity:var(--meridian-coverage-opacity,1)!important}
[${VIVID_ATTR}] ${COVERAGE_IMG}{filter:saturate(4) brightness(1.05)}`;
    (document.head || document.documentElement).append(style);
  }
  function clearCoverageCss(map) {
    const div = map.getDiv?.();
    div?.removeAttribute?.(COVERAGE_ATTR);
    div?.removeAttribute?.(VIVID_ATTR);
    div?.style?.removeProperty?.("--meridian-coverage-opacity");
  }

  function setCoverage(map, entry, on, opacity = 1, minZoom = COVERAGE_MIN_ZOOM, vivid = false) {
    const [st, h] = parts(map, entry);
    if (!on) {
      h.coverage?.setMap(null);
      h.coverage = null;
      h.coverageIdle?.remove();
      h.coverageIdle = null;
      h.coverageZoom?.remove();
      h.coverageZoom = null;
      clearCoverageCss(map);
      Object.assign(st, {coverage: false, coverageOpacity: null, coverageFixed: null, coverageHidden: false});
      return true;
    }
    const Layer = maps()?.StreetViewCoverageLayer;
    if (!Layer) return false;
    const min = Number.isFinite(Number(minZoom)) ? Number(minZoom) : COVERAGE_MIN_ZOOM;
    const minChanged = min !== h.coverageMin;
    h.coverageMin = min;
    if (h.coverage) {
      // Only a changed cut-off needs a fresh look; a strength change must not
      // redraw the panel under a slider that is being dragged.
      if (minChanged) h.coverageFollow?.();
    } else {
      h.coverage = new Layer();
      // Shown only from the chosen zoom in; the panel says so while hidden.
      const follow = h.coverageFollow = () => {
        if (!h.coverage) return;
        const hidden = !(Number(map.getZoom?.()) >= h.coverageMin);
        if (hidden === st.coverageHidden) return;
        st.coverageHidden = hidden;
        h.coverage.setMap(hidden ? null : map);
        onCoverageShown(map, !hidden);
      };
      st.coverageHidden = null;
      follow();
      h.coverageZoom = map.addListener?.("zoom_changed", follow) || null;
    }
    const value = unit(opacity);
    Object.assign(st, {coverage: true, coverageOpacity: value, coverageVivid: !!vivid});
    const div = map.getDiv?.();
    if (div?.setAttribute) {
      ensureCss();
      div.setAttribute(COVERAGE_ATTR, "");
      if (vivid) div.setAttribute(VIVID_ATTR, ""); else div.removeAttribute?.(VIVID_ATTR);
      div.style.setProperty("--meridian-coverage-opacity", String(value));
      // After the tiles load, tell whether the opacity reached them.
      h.coverageIdle?.remove();
      h.coverageIdle = map.addListener("idle", () => {
        h.coverageIdle?.remove();
        h.coverageIdle = null;
        if (st.coverage) st.coverageFixed = !div.querySelector?.(COVERAGE_IMG);
      });
    } else {
      st.coverageFixed = true;
    }
    return true;
  }

  // ---------- ruggedness ----------
  function setRugged(map, entry, on, opacity = RUGGED_OPACITY) {
    const [st, h] = parts(map, entry);
    st.rugged = !!on;
    if (!on) {
      if (h.rugged) removeOverlay(map, h.rugged);
      h.rugged = null;
      return;
    }
    const value = Number(opacity) || RUGGED_OPACITY;
    if (h.rugged) { h.rugged.setOpacity(value); return; }
    h.rugged = createOverlay("meridian-rugged", terrain.paintRugged, value, allowed, onError);
    map.overlayMapTypes.push(h.rugged);
  }

  // Back to the page's own map: called on detach and when the gate closes.
  function release(map, entry) {
    const st = entry.style, h = internals.get(entry);
    if (h) {
      stopVerify(h);
      for (const listener of h.listeners) listener.remove();
      h.coverageIdle?.remove();
      h.coverageZoom?.remove();
      // Each step on its own: one failure must not leave the map styled.
      const step = fn => { try { fn(); } catch (e) { console.warn("[Meridian] map style release:", e); } };
      step(() => {
        if (h.changed && st?.originalType != null && map.getMapTypeId?.() !== st.originalType) map.setMapTypeId(st.originalType);
      });
      if (h.relief) step(() => removeOverlay(map, h.relief));
      if (h.rugged) step(() => removeOverlay(map, h.rugged));
      step(() => h.coverage?.setMap(null));
      step(() => clearCoverageCss(map));
    }
    internals.delete(entry);
    delete entry.style;
  }

  const label = type => LABELS[type] || "";
  const next = type => ORDER[(ORDER.indexOf(type) + 1) % ORDER.length];
  // Google's type id -> our style name (the original type picks where the cycle starts).
  const styleOf = id => id === "terrain" ? "terrain" : id === "hybrid" || id === "satellite" ? "satellite" : "road";

  function setReliefOpacity(map, entry, opacity) {
    const [st, h] = parts(map, entry);
    st.reliefOpacity = unit(opacity);
    h.relief?.setOpacity(st.reliefOpacity);
  }

  return {setType, setCoverage, setRugged, setReliefOpacity, release, label, next, styleOf, types: ORDER.slice()};
}

if (typeof module !== "undefined" && module.exports) module.exports = createMapStyle;
else globalThis.createMapStyle = createMapStyle;
