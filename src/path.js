(function (root) {
  'use strict';
  // Movement path: where you walked in Street View during a round, drawn only
  // after the guess. While a round is in play this only listens to the page's
  // panorama position and keeps it in this tab (sessionStorage); nothing is
  // drawn, sent or changed. A round's path is the one that starts at its
  // answer, so no round counters are needed (games, challenges, duels).
  const KEY = 'meridianMapToolsPaths';
  const MAX_PATHS = 30, MAX_POINTS = 3000, MIN_STEP_M = 3, NEW_ROUND_M = 2000, START_M = 100;

  function metres(a, b) {
    const rad = Math.PI / 180, dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  const point = p => {
    if (!p) return null;
    const lat = typeof p.lat === 'function' ? p.lat() : Number(p.lat), lng = typeof p.lng === 'function' ? p.lng() : Number(p.lng);
    return Number.isFinite(lat) && Number.isFinite(lng) ? [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6] : null;
  };

  // opts: {recording(): bool, storage}
  function createPathStore(opts = {}) {
    const store = opts.storage ?? null;
    const recording = typeof opts.recording === 'function' ? opts.recording : () => false;
    let paths = [];
    try {
      const parsed = JSON.parse(store?.getItem(KEY) || '[]');
      if (Array.isArray(parsed)) paths = parsed.filter(p => Array.isArray(p) && p.length && p.every(q => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))).slice(-MAX_PATHS);
    } catch {}
    let timer = null, fresh = true;
    const persist = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; try { store?.setItem(KEY, JSON.stringify(paths)); } catch {} }, 1000);
    };

    function record(position) {
      if (!recording()) return false;
      const p = point(position);
      if (!p) return false;
      const last = paths[paths.length - 1];
      const tail = last?.[last.length - 1];
      if (fresh || !tail || metres(tail, p) > NEW_ROUND_M) {
        fresh = false;
        paths.push([p]);
        if (paths.length > MAX_PATHS) paths.splice(0, paths.length - MAX_PATHS);
      } else if (metres(tail, p) >= MIN_STEP_M && last.length < MAX_POINTS) {
        last.push(p);
      } else return false;
      persist();
      return true;
    }
    // The latest path that starts at this answer; only one with movement.
    function forAnswer(answer) {
      const a = point(answer);
      if (!a) return null;
      for (let i = paths.length - 1; i >= 0; i--) {
        if (metres(paths[i][0], a) <= START_M) return paths[i].length > 1 ? paths[i].map(([lat, lng]) => ({lat, lng})) : null;
      }
      return null;
    }
    // Results are showing: the next position starts a new path.
    function pause() { fresh = true; }
    function clear() {
      paths = [];
      clearTimeout(timer);
      timer = null;
      try { store?.removeItem(KEY); } catch {}
    }
    return {record, forAnswer, pause, clear, get count() { return paths.length; }};
  }

  // Watch the page's Street View panoramas, the way camera-probe.js watches
  // maps: wrap the constructor, and catch imported ones through addListener.
  function watchPanoramas(win, onPosition) {
    const seen = new WeakSet();
    function watch(pano) {
      if (seen.has(pano)) return;
      seen.add(pano);
      try { listen.call(pano, 'position_changed', () => onPosition(pano.getPosition?.())); } catch {}
    }
    let listen = null;
    function install() {
      const maps = win.google?.maps;
      const Original = maps?.StreetViewPanorama;
      const base = maps?.MVCObject?.prototype;
      if (typeof Original !== 'function' || !base?.addListener) return false;
      listen = base.addListener;
      try {
        maps.StreetViewPanorama = class extends Original {
          constructor(...args) { super(...args); watch(this); }
        };
      } catch {}
      const ownListen = listen;
      base.addListener = function (...args) {
        if (this instanceof Original) watch(this);
        return ownListen.apply(this, args);
      };
      return true;
    }
    if (install()) return;
    const timer = setInterval(() => { if (install()) clearInterval(timer); }, 250);
  }

  const api = {createPathStore, watchPanoramas, metres, KEY, MAX_PATHS, MAX_POINTS};
  root.MeridianPath = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
