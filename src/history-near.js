// Map Tools 2.0: your history near here. Reads Meridian Stats' rows
// (IndexedDB "meridian-stats", store "rows"; ~/meridian-stats docs/data-format.md)
// read-only and never creates, upgrades or writes that database.
// Pure part: summarise(rows, point, radiusKm), exported for tests.
(() => {
  "use strict";
  const DB = 'meridian-stats', STORE = 'rows';
  const KM_PER_DEG = 111.195;
  const EARTH_KM = 6371.0088;
  const CODE = /^[A-Z]{2}$/;

  const finite = v => typeof v === 'number' && Number.isFinite(v);
  function coords(p) {
    return p && finite(p.lat) && finite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 ? p : null;
  }
  function km(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // Rows with a usable answer point, in a flat form that is cheap to scan.
  function index(rows) {
    const out = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const p = coords(row?.actualCoordinates);
      if (p) out.push({lat: p.lat, lng: p.lng, row});
    }
    return out;
  }

  // Near = {count, avgScore, rightCountryPct, topGuessed, closest}. Takes rows
  // or the output of index(). `exclude` skips one game id (the game on screen).
  function summarise(rows, point, radiusKm = 300, exclude = null) {
    const centre = coords(point);
    const radius = finite(radiusKm) && radiusKm > 0 ? radiusKm : 300;
    const items = Array.isArray(rows) && rows.length && 'row' in Object(rows[0]) ? rows : index(rows);
    const hits = [];
    if (centre) {
      // Bounding box first; exact distance only for rows inside it.
      const dLat = radius / KM_PER_DEG;
      const cos = Math.cos(centre.lat * Math.PI / 180);
      const dLng = cos > 1e-6 ? radius / (KM_PER_DEG * cos) : 360;
      for (const item of items) {
        if (Math.abs(item.lat - centre.lat) > dLat) continue;
        if (dLng < 180 && Math.abs(((item.lng - centre.lng + 540) % 360) - 180) > dLng) continue;
        if (exclude && item.row.gameId === exclude) continue;
        const away = km(centre, item);
        if (away <= radius) hits.push({away, row: item.row});
      }
    }
    let scored = 0, total = 0, coded = 0, right = 0;
    const guessed = new Map();
    for (const {row} of hits) {
      if (finite(row.score)) { scored++; total += row.score; }
      const actual = typeof row.actualCode === 'string' ? row.actualCode.toUpperCase() : '';
      const guess = typeof row.guessedCode === 'string' ? row.guessedCode.toUpperCase() : '';
      if (CODE.test(actual)) { coded++; if (guess === actual) right++; }
      if (CODE.test(guess)) guessed.set(guess, (guessed.get(guess) || 0) + 1);
    }
    hits.sort((a, b) => a.away - b.away);
    return {
      count: hits.length,
      avgScore: scored ? Math.round(total / scored) : null,
      rightCountryPct: coded ? Math.round(100 * right / coded) : null,
      topGuessed: [...guessed].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).map(([code, n]) => ({code, n})),
      closest: hits.slice(0, 5).map(({away, row}) => ({
        playedAt: finite(row.playedAt) ? row.playedAt : null,
        score: finite(row.score) ? row.score : null,
        distance: finite(row.distance) ? row.distance : null, // how far off the guess was, metres
        actualCode: typeof row.actualCode === 'string' ? row.actualCode : '',
        guessedCode: typeof row.guessedCode === 'string' ? row.guessedCode : '',
        awayKm: Math.round(away * 10) / 10 // from the point asked about
      }))
    };
  }

  function createHistoryNear(idb = globalThis.indexedDB ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined)) {
    let exists = null;     // Promise<boolean>
    let cache = null, cacheKey;  // Promise<items|null>

    // True only if the database already exists with the rows store.
    function available() {
      if (!exists) exists = probe().catch(() => false);
      return exists;
    }
    async function probe() {
      if (!idb) return false;
      if (typeof idb.databases === 'function') {
        const list = await idb.databases();
        if (!list.some(d => d?.name === DB)) return false;
      }
      const db = await openExisting();
      if (!db) return false;
      const ok = db.objectStoreNames.contains(STORE);
      db.close();
      return ok;
    }
    // Opens without a version, so an existing database is never upgraded. A
    // missing one would be created at version 1: abort that in onupgradeneeded.
    function openExisting() {
      return new Promise(resolve => {
        let request;
        try { request = idb.open(DB); } catch { resolve(null); return; }
        request.onupgradeneeded = () => { try { request.transaction.abort(); } catch {} };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => db.close(); // never block Stats' own upgrades
          resolve(db);
        };
        request.onerror = event => { event?.preventDefault?.(); resolve(null); };
        request.onblocked = () => resolve(null);
      });
    }
    async function readRows() {
      if (!(await available())) return null;
      const db = await openExisting();
      if (!db) return null;
      try {
        if (!db.objectStoreNames.contains(STORE)) return null;
        return await new Promise(resolve => {
          const tx = db.transaction(STORE, 'readonly');
          const req = tx.objectStore(STORE).getAll();
          req.onsuccess = () => resolve(index(req.result));
          req.onerror = () => resolve(null);
        });
      } catch { return null; } finally { db.close(); }
    }

    // Rows are read once and cached; a different round key reads them again.
    async function near(point, radiusKm = 300, roundKey) {
      if (!coords(point)) return null;
      if (!cache || (roundKey !== undefined && roundKey !== cacheKey)) {
        cacheKey = roundKey;
        cache = readRows().catch(() => null);
      }
      const items = await cache;
      if (!items) { cache = null; return null; }
      return summarise(items, point, radiusKm, roundKey || null);
    }
    function refresh() { cache = null; exists = null; }
    return {available, near, refresh};
  }

  globalThis.createHistoryNear = createHistoryNear;
  const api = {createHistoryNear, summarise, index};
  globalThis.MeridianHistoryNear = api;
  if (typeof module !== 'undefined' && module?.exports) module.exports = api;
})();
