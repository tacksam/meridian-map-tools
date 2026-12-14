(function (root) {
  'use strict';
  // Street View lookups through the page's own Google Maps API (no keys, no
  // extra hosts). Pure helpers load in Node for tests; lookups need the page.

  const RADII = [50, 1000, 10000, 50000, 250000];
  const CACHE_SIZE = 100;
  const R = 6371008.8, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;

  function distance(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // The point `metres` away along `heading` (degrees clockwise from north).
  function offset(p, metres, heading) {
    const d = metres / R, h = rad(heading), la = rad(p.lat), lo = rad(p.lng);
    const lat = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(h));
    const lng = lo + Math.atan2(Math.sin(h) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat));
    return {lat: deg(lat), lng: ((deg(lng) + 540) % 360) - 180};
  }

  // The search grows through RADII and stops at maxM.
  function radiusSteps(maxM = 250000) {
    const max = Math.max(1, Number(maxM) || 250000);
    const steps = RADII.filter(r => r < max);
    return [...steps, max];
  }

  const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;
  const round = (v, p) => Math.round(v * 10 ** p) / 10 ** p;
  const normHeading = h => ((num(h) % 360) + 360) % 360;
  const fovFromZoom = zoom => Math.max(10, Math.min(100, round(180 / 2 ** num(zoom, 1), 1)));

  // A plain Google Maps link: a panorama when its id is known, else the point.
  function mapsUrl(view) {
    if (!view) return null;
    const params = new URLSearchParams({api: '1', map_action: 'pano'});
    if (view.panoId) params.set('pano', String(view.panoId));
    else if (Number.isFinite(view.lat) && Number.isFinite(view.lng)) params.set('viewpoint', `${round(view.lat, 6)},${round(view.lng, 6)}`);
    else return null;
    params.set('heading', String(round(normHeading(view.heading), 1)));
    params.set('pitch', String(round(Math.max(-90, Math.min(90, num(view.pitch))), 1)));
    params.set('fov', String(Number.isFinite(view.fov) ? view.fov : fovFromZoom(view.zoom)));
    return 'https://www.google.com/maps/@?' + params;
  }

  // Google's keyless thumbnail. Cards fall back to text if it fails.
  function thumbUrl(pano, w = 320, h = 160) {
    if (!pano?.panoId) return null;
    const params = new URLSearchParams({panoid: String(pano.panoId), cb_client: 'maps_sv.tactile.gps',
      w: String(w), h: String(h), yaw: String(round(normHeading(pano.heading), 1)), pitch: '0', thumbfov: '100'});
    return 'https://streetviewpixels-pa.googleapis.com/v1/thumbnail?' + params;
  }

  // Dates are 'YYYY-MM'. Google's own date field names change, so look for a Date.
  function monthOf(value) {
    if (value instanceof Date && !isNaN(value)) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
    if (typeof value === 'string' && /^\d{4}-\d{2}/.test(value)) return value.slice(0, 7);
    return null;
  }
  function timeEntries(time) {
    const out = [];
    for (const entry of Array.isArray(time) ? time : []) {
      const panoId = entry?.pano;
      if (typeof panoId !== 'string') continue;
      let date = null;
      for (const value of Object.values(entry)) if ((date = monthOf(value))) break;
      if (date) out.push({panoId, date});
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }
  function formatMonth(date) {
    const m = /^(\d{4})-(\d{2})$/.exec(date || '');
    if (!m) return '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[Number(m[2]) - 1] || ''} ${m[1]}`.trim();
  }

  // Turn a StreetViewPanoramaData into our Pano.
  function toPano(data, from) {
    const loc = data?.location;
    const ll = loc?.latLng;
    const lat = typeof ll?.lat === 'function' ? ll.lat() : ll?.lat, lng = typeof ll?.lng === 'function' ? ll.lng() : ll?.lng;
    if (!loc?.pano || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {panoId: loc.pano, lat, lng, heading: normHeading(data.tiles?.centerHeading), pitch: 0,
      distance: from ? distance(from, {lat, lng}) : 0, date: monthOf(data.imageDate)};
  }

  // getPanorama answers by callback, by promise or both. Errors mean "none".
  function query(service, request) {
    return new Promise(resolve => {
      let done = false;
      const finish = data => { if (!done) { done = true; resolve(data || null); } };
      try {
        const p = service.getPanorama(request, (data, status) => finish(status === 'OK' ? data : null));
        if (p && typeof p.then === 'function') p.then(r => finish(r?.data), () => finish(null));
      } catch { finish(null); }
    });
  }

  // Try each radius in turn; the first hit is the nearest within it.
  async function searchNearest(lookup, point, maxM) {
    for (const radius of radiusSteps(maxM)) {
      const pano = await lookup(point, radius);
      if (pano) return pano;
    }
    return null;
  }

  function lru(size) {
    const m = new Map();
    return {
      get(k) { if (!m.has(k)) return undefined; const v = m.get(k); m.delete(k); m.set(k, v); return v; },
      set(k, v) { m.delete(k); m.set(k, v); while (m.size > size) m.delete(m.keys().next().value); return v; },
      get size() { return m.size; }
    };
  }

  // The live part, bound to the page's google.maps when first used.
  function createSV(getMaps = () => (typeof window !== 'undefined' ? window : root).google?.maps) {
    const near = lru(CACHE_SIZE), byIdCache = lru(CACHE_SIZE);
    let service = null;
    function svc() {
      const maps = getMaps();
      if (!maps?.StreetViewService) return null;
      return service || (service = new maps.StreetViewService());
    }
    function request(extra) {
      const maps = getMaps();
      const req = {...extra};
      if (maps?.StreetViewPreference?.NEAREST) req.preference = maps.StreetViewPreference.NEAREST;
      if (maps?.StreetViewSource?.GOOGLE) req.sources = [maps.StreetViewSource.GOOGLE];
      else if (maps?.StreetViewSource?.OUTDOOR) req.source = maps.StreetViewSource.OUTDOOR;
      return req;
    }
    async function lookup(point, radius) {
      const s = svc();
      if (!s) return null;
      return toPano(await query(s, request({location: {lat: point.lat, lng: point.lng}, radius})), point);
    }
    function nearest(point, maxM = 250000) {
      if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return Promise.resolve(null);
      const key = `${round(point.lat, 5)},${round(point.lng, 5)},${maxM}`;
      const hit = near.get(key);
      if (hit !== undefined) return hit;
      const task = searchNearest(lookup, point, maxM).catch(() => null);
      near.set(key, task);
      task.then(p => { if (!p && !svc()) near.set(key, undefined); });
      return task;
    }
    // One panorama by id, with its other dates.
    function byId(panoId) {
      if (!panoId) return Promise.resolve(null);
      const hit = byIdCache.get(panoId);
      if (hit !== undefined) return hit;
      const s = svc();
      if (!s) return Promise.resolve(null);
      const task = query(s, {pano: panoId}).then(data => {
        const pano = toPano(data);
        return pano && {...pano, times: timeEntries(data?.time)};
      });
      return byIdCache.set(panoId, task);
    }
    async function dates(panoId) {
      return (await byId(panoId))?.times || [];
    }
    return {nearest, byId, dates};
  }

  const live = createSV();
  const api = {RADII, CACHE_SIZE, radiusSteps, mapsUrl, thumbUrl, timeEntries, monthOf, formatMonth, toPano,
    searchNearest, query, lru, createSV, distance, offset, fovFromZoom,
    nearest: live.nearest, byId: live.byId, dates: live.dates};
  root.MeridianSV = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
