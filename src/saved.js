(function (root) {
  'use strict';
  // Saved locations: the answer, your guess, or any view from the Street View
  // panel. Kept in this browser only, exported in the GeoGuessr / Map Making
  // App map format ({name, customCoordinates}).
  const KEY = 'meridianMapToolsSaved', CAP = 5000;
  const num = (v, fallback) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

  function clean(v) {
    if (!v || typeof v !== 'object') return null;
    const lat = Number(v.lat), lng = Number(v.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    const tags = [...new Set((Array.isArray(v.tags) ? v.tags : []).filter(t => typeof t === 'string' && t && t.length <= 40))].slice(0, 10);
    const code = typeof v.countryCode === 'string' && /^[a-z]{2}$/i.test(v.countryCode) ? v.countryCode.toLowerCase() : null;
    return {
      id: typeof v.id === 'string' && v.id ? v.id.slice(0, 40) : Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      lat: round(lat, 7), lng: round(lng, 7),
      panoId: typeof v.panoId === 'string' && v.panoId ? v.panoId.slice(0, 200) : null,
      heading: round(((num(v.heading, 0) % 360) + 360) % 360, 2),
      pitch: round(Math.max(-90, Math.min(90, num(v.pitch, 0))), 2),
      zoom: round(Math.max(0, Math.min(5, num(v.zoom, 0))), 2),
      countryCode: code,
      // Google's own name for the spot (road, town), when it has one.
      place: typeof v.place === 'string' && v.place.trim() ? v.place.trim().replace(/\s+/g, ' ').slice(0, 120) : null,
      tags, savedAt: num(v.savedAt, Date.now())
    };
  }
  // Within about a metre counts as the same spot.
  const same = (a, b) => (a.panoId && a.panoId === b.panoId) || (Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lng - b.lng) < 1e-5);

  function createSaved(storage) {
    const store = storage === undefined ? (() => { try { return root.localStorage; } catch { return null; } })() : storage;
    let list = [];
    try {
      const parsed = JSON.parse(store?.getItem(KEY) || '[]');
      if (Array.isArray(parsed)) list = parsed.map(clean).filter(Boolean).slice(-CAP);
    } catch {}
    const persist = () => { try { store?.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } };

    // A repeat of a saved spot replaces it (keeping both sets of tags) and
    // moves it to the end. Returns the entry, or null for an invalid spot.
    function add(location) {
      const entry = clean({...location, id: undefined, savedAt: Date.now()});
      if (!entry) return null;
      const i = list.findIndex(e => same(e, entry));
      if (i >= 0) {
        entry.tags = [...new Set([...list[i].tags, ...entry.tags])];
        entry.countryCode ||= list[i].countryCode;
        entry.place ||= list[i].place;
        list.splice(i, 1);
      }
      list.push(entry);
      if (list.length > CAP) list.splice(0, list.length - CAP);
      persist();
      return entry;
    }
    function remove(id) {
      const before = list.length;
      list = list.filter(e => e.id !== id);
      if (list.length !== before) persist();
      return list.length !== before;
    }
    function clear() { list = []; persist(); }
    function exportMap(name = 'Meridian saved locations') {
      return {name, customCoordinates: list.map(e => ({lat: e.lat, lng: e.lng, heading: e.heading, pitch: e.pitch, zoom: e.zoom,
        panoId: e.panoId, countryCode: e.countryCode, extra: {tags: e.tags, ...(e.place ? {place: e.place} : {})}}))};
    }
    return {add, remove, clear, exportMap, has: panoId => !!panoId && list.some(e => e.panoId === panoId), get count() { return list.length; }, all: () => list.slice()};
  }

  const api = {createSaved, clean, KEY, CAP};
  root.MeridianSaved = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
