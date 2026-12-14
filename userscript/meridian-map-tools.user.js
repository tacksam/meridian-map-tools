// ==UserScript==
// @name         Meridian Map Tools
// @namespace    meridian-tools/map-tools
// @version      1.2.0
// @description  Review terrain, measure distances and open Plonkit guides after a GeoGuessr guess.
// @license      MIT
// @homepageURL  https://github.com/tacksam/meridian-map-tools
// @supportURL   https://github.com/tacksam/meridian-map-tools/issues
// @downloadURL  https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js
// @updateURL    https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js
// @match        https://www.geoguessr.com/*
// @run-at       document-start
// @noframes
// @grant        unsafeWindow
// ==/UserScript==

/*
MIT License

Copyright (c) 2026 Meridian Tools contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(function (window, globalThis, module) {
"use strict";
if (window.top !== window) return;
// Meridian Terrain · MIT
(function (root) {
  'use strict';
  const rad = degrees => degrees * Math.PI / 180;
  const latOfY = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
  // Metres per pixel of a 256 px tile at this zoom and latitude.
  const metresPerPixel = (lat, zoom) => 156543.03392 * Math.cos(rad(lat)) / 2 ** zoom;

  // Terrarium tiles: height = R*256 + G + B/256 - 32768.
  function decodeTerrarium(rgba) {
    if (rgba.length % 4) throw new RangeError('Expected complete RGBA pixels');
    const out = new Float32Array(rgba.length / 4);
    for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;
    return out;
  }

  function ramp(stops, value) {
    if (value <= stops[0][0]) return stops[0].slice(1);
    for (let i = 1; i < stops.length; i++) {
      if (value <= stops[i][0]) {
        const [v0, ...c0] = stops[i - 1], [v1, ...c1] = stops[i];
        const t = (value - v0) / (v1 - v0);
        return c0.map((c, k) => Math.round(c + (c1[k] - c) * t));
      }
    }
    return stops[stops.length - 1].slice(1);
  }

  // Height in metres -> [r, g, b, a]. The sea stays clear.
  const ELEVATION = [[0, 38, 115, 60, 255], [100, 90, 155, 62, 255], [250, 172, 196, 78, 255], [500, 234, 212, 104, 255],
    [800, 226, 156, 66, 255], [1200, 180, 100, 58, 255], [1700, 140, 92, 78, 255], [2300, 250, 250, 250, 255]];
  function elevationColor(h) {
    if (!Number.isFinite(h) || h < -20) return [0, 0, 0, 0];
    return ramp(ELEVATION, h);
  }

  // Slope in degrees -> [r, g, b, a]. Flat ground stays clear.
  const SLOPE = [[1, 255, 240, 160, 0], [3, 255, 230, 120, 110], [8, 245, 150, 50, 190], [15, 210, 50, 40, 225], [30, 90, 20, 90, 245]];
  const slopeColor = deg => Number.isFinite(deg) ? ramp(SLOPE, deg) : [0, 0, 0, 0];

  function pixelView(rgba, count) {
    if (rgba.length !== count * 4 || rgba.BYTES_PER_ELEMENT !== 1 || rgba.byteOffset % 4) {
      throw new RangeError('Expected a four-byte aligned RGBA byte array matching the grid');
    }
    return new Uint32Array(rgba.buffer, rgba.byteOffset, count);
  }

  // Fast tile painting: colours looked up in tables (1 m and 0.05° steps) and written as whole pixels,
  // instead of a new colour array per pixel. Fills rgba (a tile's ImageData.data) from values.
  const pack = ([r, g, b, a]) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0; // little-endian RGBA
  let elevationTable = null, slopeTable = null;
  function paintElevationPixels(h, rgba) {
    elevationTable ||= Uint32Array.from({length: 2321}, (_, i) => pack(elevationColor(i - 20)));
    const out = pixelView(rgba, h.length);
    for (let i = 0; i < h.length; i++) {
      const v = h[i];
      out[i] = !(v >= -20) ? 0 : elevationTable[v >= 2300 ? 2320 : Math.round(v) + 20];
    }
  }
  // Only land is coloured (the sea floor has slopes too).
  function paintSlopePixels(s, h, rgba) {
    if (s.length !== h.length) throw new RangeError('Slope and height sizes must match');
    slopeTable ||= Uint32Array.from({length: 601}, (_, i) => pack(slopeColor(i / 20)));
    const out = pixelView(rgba, h.length);
    for (let i = 0; i < s.length; i++) {
      const v = s[i];
      out[i] = h[i] > -5 && v >= 0 ? slopeTable[v >= 30 ? 600 : Math.round(v * 20)] : 0;
    }
  }

  // Slope (degrees) for every pixel of a height grid of size n x n.
  function slopes(h, n, mppOfRow) {
    if (!Number.isInteger(n) || n < 2 || h.length !== n * n) {
      throw new RangeError('Expected a square grid at least 2 pixels wide');
    }
    const out = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      const m = typeof mppOfRow === 'function' ? mppOfRow(y) : mppOfRow;
      if (!Number.isFinite(m) || m <= 0) throw new RangeError('Expected positive metres per pixel');
      const up = Math.max(0, y - 1) * n, down = Math.min(n - 1, y + 1) * n, row = y * n;
      // Edges have just one neighbour, so the distance is one pixel there.
      const spanY = (down - up) / n * m;
      for (let x = 0; x < n; x++) {
        const l = Math.max(0, x - 1), r = Math.min(n - 1, x + 1);
        const dx = (h[row + r] - h[row + l]) / ((r - l) * m);
        const dy = (h[down + x] - h[up + x]) / spanY;
        out[row + x] = Math.atan(Math.hypot(dx, dy)) * 180 / Math.PI;
      }
    }
    return out;
  }

  // Standard 256 px XYZ tiles. Pixel centres determine row latitude.
  function tileSlopes(heights, zoom, tileY) {
    if (!Number.isInteger(zoom) || zoom < 0 || !Number.isInteger(tileY) || tileY < 0 || tileY >= 2 ** zoom) {
      throw new RangeError('Invalid XYZ zoom or tile row');
    }
    return slopes(heights, 256, row => {
      const latitude = latOfY((tileY + (row + 0.5) / 256) / 2 ** zoom);
      return metresPerPixel(latitude, zoom);
    });
  }

  // ---------- shaded relief ----------
  // Lambert hillshade. Light comes from `azimuth` (degrees clockwise from
  // north) at `altitude` degrees above the horizon. Returns shade 0–1 per
  // pixel; flat ground gets sin(altitude) everywhere. The multidirectional
  // mode adds two weaker lights 45° either side, which keeps slopes facing
  // away from the main light readable instead of black.
  const LIGHTS = [[0, 0.6], [-45, 0.2], [45, 0.2]];
  function hillshade(heights, size, mppOfRow, opts = {}) {
    const {azimuth = 315, altitude = 45, exaggeration = 1, multidirectional = true} = opts;
    const n = size;
    if (!Number.isInteger(n) || n < 2 || heights.length !== n * n) {
      throw new RangeError('Expected a square grid at least 2 pixels wide');
    }
    if (!(exaggeration > 0)) throw new RangeError('Expected a positive exaggeration');
    const alt = rad(altitude), flat = Math.sin(alt);
    const lights = (multidirectional ? LIGHTS : [[0, 1]]).map(([offset, weight]) => {
      const a = rad(azimuth + offset);
      return [Math.sin(a) * Math.cos(alt), Math.cos(a) * Math.cos(alt), weight];
    });
    const out = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      const m = typeof mppOfRow === 'function' ? mppOfRow(y) : mppOfRow;
      if (!Number.isFinite(m) || m <= 0) throw new RangeError('Expected positive metres per pixel');
      const up = Math.max(0, y - 1) * n, down = Math.min(n - 1, y + 1) * n, row = y * n;
      // One-sided differences at the edges, as in slopes(): no flat strips.
      const spanY = (down - up) / n * m;
      for (let x = 0; x < n; x++) {
        const l = Math.max(0, x - 1), r = Math.min(n - 1, x + 1);
        // p rises to the east, q rises to the north (rows run south).
        const p = (heights[row + r] - heights[row + l]) / ((r - l) * m) * exaggeration;
        const q = (heights[up + x] - heights[down + x]) / spanY * exaggeration;
        const len = Math.sqrt(1 + p * p + q * q);
        let shade = 0;
        for (const [lx, ly, weight] of lights) {
          const s = (flat - p * lx - q * ly) / len;
          if (s > 0) shade += weight * s;
        }
        // Missing heights (NaN) read as flat rather than poisoning the tile.
        out[row + x] = shade >= 0 ? Math.min(1, shade) : flat;
      }
    }
    return out;
  }

  // Exaggeration grows as you zoom out, where a pixel spans kilometres and
  // real gradients vanish. Close up the terrain is shown nearly true.
  const reliefExaggeration = zoom => Math.min(10, Math.max(1.2, 1.5 * 1.35 ** (11 - zoom)));

  function tileHillshade(heights, zoom, tileY, opts = {}) {
    if (!Number.isInteger(zoom) || zoom < 0 || !Number.isInteger(tileY) || tileY < 0 || tileY >= 2 ** zoom) {
      throw new RangeError('Invalid XYZ zoom or tile row');
    }
    return hillshade(heights, 256, row => {
      const latitude = latOfY((tileY + (row + 0.5) / 256) / 2 ** zoom);
      return metresPerPixel(latitude, zoom);
    }, {exaggeration: reliefExaggeration(zoom), ...opts});
  }

  // Soft hypsometric tint: pale green lowlands, sand and light brown hills,
  // grey rock, white peaks. Kept light so the map's labels stay readable.
  const TINT = [[0, 192, 220, 178], [200, 204, 224, 180], [600, 226, 226, 188], [1100, 230, 216, 184],
    [1800, 216, 198, 176], [2700, 206, 200, 196], [3800, 244, 244, 244]];
  const SHADOW = [64, 66, 82], LIGHT = [255, 255, 250];
  const NEUTRAL = Math.sin(rad(45));
  // Height in metres and shade 0–1 (from hillshade at 45°) -> [r, g, b, a].
  // Flat land gets a faint tint; slopes darken toward a cool grey or lighten
  // toward white, and grow more opaque so relief reads over a road map.
  function reliefColour(height, shade) {
    if (!Number.isFinite(height) || height <= 0) return [0, 0, 0, 0];
    const s = Number.isFinite(shade) ? Math.min(1, Math.max(0, shade)) : NEUTRAL;
    const tint = ramp(TINT, height);
    let colour, strength;
    if (s < NEUTRAL) {
      const t = (NEUTRAL - s) / NEUTRAL;
      colour = tint.map((c, k) => c + (SHADOW[k] - c) * Math.min(0.75, t * 0.8));
      strength = t;
    } else {
      const t = (s - NEUTRAL) / (1 - NEUTRAL);
      colour = tint.map((c, k) => c + (LIGHT[k] - c) * t * 0.6);
      strength = t * 0.5;
    }
    // Higher ground carries a little more tint, so ranges read as a whole.
    const lift = Math.min(1, height / 2500) * 50;
    const alpha = Math.min(215, 90 + lift + strength * 165);
    return [...colour.map(Math.round), Math.round(alpha)];
  }

  const api = {decodeTerrarium, slopes, tileSlopes, latOfY, metresPerPixel,
    elevationColor, slopeColor, paintElevationPixels, paintSlopePixels,
    hillshade, tileHillshade, reliefExaggeration, reliefColour};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MeridianTerrain = api;
})(globalThis);

(function (root) {
  'use strict';
  // Pure helpers for Meridian's in-game map layers (map-layers.js): distances,
  // guide links and when layers may show.

  const R = 6371008.8;
  const rad = d => d * Math.PI / 180;

  function distance(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  const pathLength = points => points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0);

  function formatDistance(m) {
    if (!Number.isFinite(m)) return '';
    if (m < 1000) return `${Math.round(m)} m`;
    if (m < 100000) return `${(m / 1000).toFixed(1)} km`;
    return `${Math.round(m / 1000).toLocaleString('en-US')} km`;
  }

  // ---------- when layers may show ----------
  // Never while a round is played. Duels only on the final summary (between
  // rounds of a duel is still play). Otherwise round results and summaries.
  // page.guessing is read last: in the page it costs a layout check, so it's skipped when the path or
  // the result screen already say no.
  function layersAllowed(pathname, page) {
    const parts = String(pathname || '/').split('/').filter(Boolean);
    if (/^[a-z]{2}$/i.test(parts[0] ?? '')) parts.shift();
    if (parts[0] === 'multiplayer') parts.shift();
    const duel = ['duels', 'duel', 'team-duels', 'battle-royale', 'live-challenge'].includes(parts[0]);
    const summary = parts[parts.length - 1] === 'summary';
    let shown;
    if (duel) shown = summary;
    else if (parts[0] === 'results' || (summary && ['game', 'challenge'].includes(parts[0]))) shown = true;
    else shown = ['game', 'challenge'].includes(parts[0]) && Boolean(page.roundResult || page.gameEnd);
    return shown && !page.guessing;
  }


  // Plonkit's country guides (plonkit.net/<slug>), by GeoGuessr country code. From plonkit.net/api/guides,
  // December 2026. Alaska, Hawaii, the Azores and Madeira have guides of their own, picked by region.
  const PLONKIT = {
    AD: 'andorra', AE: 'united-arab-emirates', AL: 'albania', AQ: 'antarctica', AR: 'argentina', AS: 'american-samoa',
    AT: 'austria', AU: 'australia', BD: 'bangladesh', BE: 'belgium', BG: 'bulgaria', BM: 'bermuda',
    BO: 'bolivia', BR: 'brazil', BT: 'bhutan', BW: 'botswana', BY: 'belarus', CA: 'canada',
    CC: 'cocos-islands', CH: 'switzerland', CL: 'chile', CN: 'china', CO: 'colombia', CR: 'costa-rica',
    CW: 'curacao', CX: 'christmas-island', CY: 'cyprus', CZ: 'czechia', DE: 'germany', DK: 'denmark',
    DO: 'dominican-republic', EC: 'ecuador', EE: 'estonia', EG: 'egypt', ES: 'spain', FI: 'finland',
    FK: 'falkland-islands', FO: 'faroe-islands', FR: 'france', GB: 'united-kingdom', GH: 'ghana', GI: 'gibraltar',
    GL: 'greenland', GR: 'greece', GS: 'south-georgia-sandwich-islands', GT: 'guatemala', GU: 'guam', HK: 'hong-kong',
    HR: 'croatia', HU: 'hungary', ID: 'indonesia', IE: 'ireland', IL: 'israel-west-bank', IM: 'isle-of-man',
    IN: 'india', IO: 'british-indian-ocean-territory', IQ: 'iraq', IS: 'iceland', IT: 'italy', JE: 'jersey',
    JO: 'jordan', JP: 'japan', KE: 'kenya', KG: 'kyrgyzstan', KH: 'cambodia', KR: 'south-korea',
    KZ: 'kazakhstan', LA: 'laos', LB: 'lebanon', LI: 'liechtenstein', LK: 'sri-lanka', LS: 'lesotho',
    LT: 'lithuania', LU: 'luxembourg', LV: 'latvia', MC: 'monaco', ME: 'montenegro', MG: 'madagascar',
    MK: 'north-macedonia', ML: 'mali', MN: 'mongolia', MO: 'macau', MP: 'northern-mariana-islands', MQ: 'martinique',
    MT: 'malta', MX: 'mexico', MY: 'malaysia', NA: 'namibia', NG: 'nigeria', NL: 'netherlands',
    NO: 'norway', NP: 'nepal', NZ: 'new-zealand', OM: 'oman', PA: 'panama', PE: 'peru',
    PH: 'philippines', PK: 'pakistan', PL: 'poland', PM: 'saint-pierre-and-miquelon', PN: 'pitcairn-islands', PR: 'puerto-rico',
    PS: 'israel-west-bank', PT: 'portugal', 'PT-AZ': 'azores', 'PT-MA': 'madeira', QA: 'qatar', RE: 'reunion',
    RO: 'romania', RS: 'serbia', RU: 'russia', RW: 'rwanda', SE: 'sweden', SG: 'singapore',
    SI: 'slovenia', SJ: 'svalbard', SK: 'slovakia', SM: 'san-marino', SN: 'senegal', ST: 'sao-tome-and-principe',
    SZ: 'eswatini', TH: 'thailand', TN: 'tunisia', TR: 'turkey', TW: 'taiwan', TZ: 'tanzania',
    UA: 'ukraine', UG: 'uganda', UM: 'us-minor-outlying-islands', 'UM-MQ': 'us-minor-outlying-islands', US: 'united-states', 'US-AK': 'alaska',
    'US-HI': 'hawaii', UY: 'uruguay', VI: 'us-virgin-islands', VN: 'vietnam', VU: 'vanuatu', ZA: 'south-africa'
  };
  const PLONKIT_REGIONS = [['US', /alaska/i, 'US-AK', 'Alaska'], ['US', /hawai/i, 'US-HI', 'Hawaii'], ['PT', /a[cç]ores|azores/i, 'PT-AZ', 'the Azores'], ['PT', /madeira/i, 'PT-MA', 'Madeira']];
  // The Plonkit guide for a round's country: {url, guide, place?} (guide false: no guide, the link is the guide
  // list; place: the region with its own guide).
  function plonkitLink(code, region = '') {
    const cc = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) return null;
    const special = PLONKIT_REGIONS.find(([c, re]) => c === cc && re.test(String(region || '')));
    const slug = PLONKIT[special ? special[2] : cc];
    return slug ? {url: `https://www.plonkit.net/${slug}`, guide: true, ...(special ? {place: special[3]} : {})} : {url: 'https://www.plonkit.net/guide', guide: false};
  }
  // The terrain button cycles: off, elevation, ruggedness, off.
  function nextTerrain(prefs) {
    if (prefs.elevation) return {elevation: false, rugged: true};
    if (prefs.rugged) return {elevation: false, rugged: false};
    return {elevation: true, rugged: false};
  }

  const terrain = root.MeridianTerrain || require('../packages/terrain');
  const api = {...terrain, distance, pathLength, formatDistance, layersAllowed, plonkitLink, nextTerrain};
  root.MeridianMapLayersCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Map Tools 2.0: round data. Pure parsers that turn GeoGuessr game and duel
// responses into one RoundSet shape (docs/CONTRACTS-2.0.md). Loads in Node
// (module.exports) and in the page (globalThis.MeridianRoundData).
// Rule: a round that has not been guessed yet is never returned. The next
// location can already be in `rounds` while the current result is showing.
(() => {
  "use strict";
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const numeric = value => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') { const n = Number(value); return Number.isFinite(n) ? n : null; }
    return null;
  };
  const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
  const country = value => {
    const c = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return /^[A-Z]{2}$/.test(c) ? c : null;
  };

  // GeoGuessr sends pano ids hex-encoded (each byte of the plain id as two hex
  // digits). Decode only when the result is a plausible pano id; otherwise the
  // input already was one.
  function decodePanoId(id) {
    if (typeof id !== 'string' || !id) return null;
    if (id.length % 2 || !/^[0-9a-f]+$/i.test(id)) return id;
    let out = '';
    for (let i = 0; i < id.length; i += 2) out += String.fromCharCode(parseInt(id.slice(i, i + 2), 16));
    return /^[A-Za-z0-9_-]{10,}$/.test(out) ? out : id;
  }

  function point(source) {
    if (!isObject(source)) return null;
    const lat = numeric(source.lat), lng = numeric(source.lng);
    if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return {lat, lng};
  }

  // Timeouts without a pin can still carry placeholder coordinates.
  function guessPoint(guess) {
    if (!isObject(guess)) return null;
    if (guess.noGuess === true || guess.skippedRound === true || (guess.timedOut === true && guess.timedOutWithGuess !== true)) return null;
    return point(guess);
  }

  const EARTH_M = 6371008.8;
  function metres(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // Coordinates are null when the response leaves them out; country can still help.
  function answerOf(source, code) {
    const p = point(source);
    return {
      lat: p ? p.lat : null,
      lng: p ? p.lng : null,
      panoId: decodePanoId(text(source?.panoId) ?? text(source?.panoramaId)),
      heading: numeric(source?.heading),
      pitch: numeric(source?.pitch),
      zoom: numeric(source?.zoom),
      country: code
    };
  }

  function roundOf(n, answer, guess, score, reported) {
    const scoreValue = numeric(score);
    let distance = guess ? numeric(reported) : null;
    if (guess && distance === null && answer.lat !== null) distance = metres(answer, guess);
    return {n, answer, guess, score: scoreValue, distance};
  }

  // GET or POST /api/v3/games/<token>, or GET /api/v3/challenges/<token>/game.
  function fromGame(json) {
    if (!isObject(json) || !Array.isArray(json.rounds)) return null;
    const guesses = Array.isArray(json.player?.guesses) ? json.player.guesses : [];
    const played = Math.min(guesses.length, json.rounds.length);
    if (!played) return null;
    const rounds = [];
    for (let i = 0; i < played; i++) {
      const round = isObject(json.rounds[i]) ? json.rounds[i] : {};
      const guess = guesses[i];
      const answer = answerOf(round, country(round.streakLocationCode) ?? country(round.countryCode));
      rounds.push(roundOf(i + 1, answer, guessPoint(guess),
        guess?.roundScoreInPoints ?? guess?.roundScore?.amount,
        guess?.distanceInMeters ?? guess?.distance?.meters?.amount));
    }
    const finished = String(json.state ?? '').toLowerCase() === 'finished';
    return {
      key: text(json.token) ?? '',
      kind: 'game',
      current: finished ? null : played - 1,
      rounds
    };
  }

  // The one guess a player made in round n, or null.
  function guessFor(player, n) {
    const list = (Array.isArray(player?.guesses) ? player.guesses : []).filter(g => g?.roundNumber === n);
    return list.length === 1 ? list[0] : null;
  }

  // GET game-server.geoguessr.com/api/duels/<id>. myPlayerId picks your own
  // guesses. Returns null when that is ambiguous (team duels, unknown id).
  function fromDuel(json, myPlayerId) {
    if (!isObject(json) || !Array.isArray(json.rounds) || !Array.isArray(json.teams) || !text(myPlayerId)) return null;
    if ([json, json.options, json.gameOptions].some(o => o?.isTeamDuels === true || o?.gameMode === 'TeamDuels')) return null;
    if (json.teams.some(team => !Array.isArray(team?.players) || team.players.length !== 1)) return null;
    const mine = json.teams.filter(team => team.players[0]?.playerId === myPlayerId);
    if (mine.length !== 1) return null;
    const me = mine[0].players[0];
    const players = json.teams.map(team => team.players[0]);
    const finished = String(json.status ?? '').toLowerCase() === 'finished';
    const reached = numeric(json.currentRoundNumber);

    const rounds = [];
    const seen = new Set();
    for (const round of json.rounds) {
      const n = round?.roundNumber;
      if (!Number.isInteger(n) || n < 1 || seen.has(n)) continue;
      seen.add(n);
      const guess = guessFor(me, n);
      // Played: someone guessed, or the game is over and the round was reached
      // (a round both players let time out has no guesses).
      const played = guess || players.some(p => guessFor(p, n)) || (finished && reached !== null && n <= reached);
      if (!played) continue;
      const panorama = isObject(round.panorama) ? round.panorama : {};
      const answer = answerOf(panorama, country(panorama.countryCode));
      rounds.push(roundOf(n, answer, guessPoint(guess), guess?.score, guess?.distance));
    }
    if (!rounds.length) return null;
    rounds.sort((a, b) => a.n - b.n);
    return {
      key: text(json.gameId) ?? '',
      kind: 'duel',
      current: finished ? null : rounds.length - 1,
      rounds
    };
  }

  const api = {decodePanoId, fromGame, fromDuel};
  globalThis.MeridianRoundData = api;
  if (typeof module !== 'undefined' && module?.exports) module.exports = api;
})();

// Only keep weak references to map instances. No panorama or camera tracking.
const resultCandidates = [];
(() => {
  const seen = new WeakSet();
  function watchMap(map) {
    if (seen.has(map)) return;
    seen.add(map);
    for (let i = resultCandidates.length - 1; i >= 0; i--) {
      if (!resultCandidates[i].deref()) resultCandidates.splice(i, 1);
    }
    resultCandidates.push(new WeakRef(map));
  }

  function install() {
    const maps = window.google?.maps;
    const Original = maps?.Map;
    if (typeof Original !== 'function') return false;
    try {
      maps.Map = class extends Original {
        constructor(...args) { super(...args); watchMap(this); }
      };
    } catch {}
    // Imported constructors can bypass the namespace.
    const base = maps.MVCObject?.prototype;
    const listen = base?.addListener;
    if (listen) {
      base.addListener = function (...args) {
        if (this instanceof Original) watchMap(this);
        return listen.apply(this, args);
      };
    }
    return true;
  }

  if (!install()) {
    function retry() {
      if (install()) {
        clearInterval(timer);
        document.removeEventListener('load', retry, true);
      }
    }
    const timer = setInterval(retry, 500);
    document.addEventListener('load', retry, true);
  }
})();

// A submitted guess can return before the result UI mounts. Hold one short-lived
// clone of the page's own response and defer even decoding it until the page
// independently shows a result (allowed()). Calls onRounds(roundSet) when a
// result shows and onRounds(null) when it leaves. Returns sync(), which the
// caller runs whenever the page may have changed.
//
// Games and challenges: /api/v3/games/<token> (the guess POST, or a GET while a
// result shows) and /api/v3/challenges/<token>/game.
// Duels: the page's own game-server.geoguessr.com/api/duels/<id> reads. The
// latest one is kept (undecoded) for the duel on screen and decoded only once
// the gate opens, which for duels is the final summary. Your player id comes
// from one /api/v3/profiles read, made only then, and is cached.
//
// 1.x call site: observeResults(allowed, display, needsCountry) still works.
// With a third function argument, display gets {actual: 'AU'} or null.
function observeResults(allowed, onRounds, legacyNeeds) {
  const RD = globalThis.MeridianRoundData;
  const legacy = typeof legacyNeeds === 'function';
  const wanted = legacy ? legacyNeeds : () => true;
  const emit = !legacy ? onRounds : set => {
    if (!set) return onRounds(null);
    const round = set.rounds[set.current ?? set.rounds.length - 1];
    if (round?.answer.country) onRounds({actual: round.answer.country});
  };
  const original = window.fetch;
  const GAME_SERVER = 'https://game-server.geoguessr.com';
  let pending, sequence = 0, showing = null;

  // {kind, page, key, id} for the page on screen, or null.
  function route() {
    const path = location.pathname;
    let m = path.match(/^\/(?:[a-z]{2}\/)?(game|results|challenge)\/([^/]+)(?:\/summary)?\/?$/);
    if (m) return {kind: 'game', page: m[1], key: m[2], id: 'game:' + m[2]};
    m = path.match(/^\/(?:[a-z]{2}\/)?duels?\/([^/]+)(?:\/summary)?\/?$/);
    if (m) return {kind: 'duel', page: 'duels', key: m[1], id: 'duel:' + m[1]};
    return null;
  }
  function matches(url, r) {
    if (r.kind === 'duel') return url.origin === GAME_SERVER && url.pathname === '/api/duels/' + r.key;
    if (url.origin !== location.origin) return false;
    if (url.pathname === '/api/v3/games/' + r.key) return true;
    // A challenge page plays its own game, whose token differs from the challenge's.
    return r.page === 'challenge' && (url.pathname === '/api/v3/challenges/' + r.key + '/game' ||
      /^\/api\/v3\/games\/[A-Za-z0-9_-]+$/.test(url.pathname));
  }

  let myId = null, myIdAt = 0, myIdRead = null;
  function playerId() {
    if (myId) return Promise.resolve(myId);
    if (myIdRead) return myIdRead;
    if (Date.now() - myIdAt < 60000) return Promise.resolve(null); // one retry a minute after a failure
    myIdAt = Date.now();
    myIdRead = Promise.resolve()
      .then(() => original.call(window, '/api/v3/profiles', {credentials: 'same-origin', headers: {Accept: 'application/json'}}))
      .then(res => res?.ok ? res.json() : null)
      .then(me => {
        const id = me?.user?.id ?? me?.user?.userId ?? me?.id ?? me?.userId;
        if (typeof id === 'string' && id) myId = id;
        return myId;
      })
      .catch(() => null)
      .finally(() => { myIdRead = null; });
    return myIdRead;
  }

  function sync() {
    const r = route();
    if (showing && (!allowed() || r?.id !== showing)) {
      showing = null;
      sequence++;
      pending = null;
      emit(null);
    }
    if (!wanted()) { pending = null; return; }
    if (pending && pending.id !== r?.id) pending = null;
    if (!pending || !allowed()) return;
    const {copy, serial, kind} = pending;
    pending = null;
    showing = r.id;
    const fresh = () => serial === sequence && wanted() && route()?.id === r.id && allowed();
    const show = set => { if (set && fresh()) emit(set); };
    const read = copy.json();
    if (kind === 'duel') Promise.all([read, playerId()]).then(([json, me]) => { if (me) show(RD.fromDuel(json, me)); }).catch(() => {});
    else read.then(json => show(RD.fromGame(json))).catch(() => {});
  }

  window.fetch = function (input, init) {
    const response = original.apply(this, arguments);
    try {
      const r = route();
      if (!r || !wanted()) return response;
      const url = new URL(input?.url || input, location.href);
      if (!matches(url, r)) return response;
      const submitted = (init?.method || input?.method || 'GET').toUpperCase() === 'POST';
      // Games: a guess POST, or a read while a result shows. Duels: any read of
      // this duel, kept undecoded until its summary.
      if (r.kind === 'game' && !submitted && !allowed()) return response;
      const serial = ++sequence;
      pending = null;
      response.then(res => {
        if (!res.ok || !wanted() || serial !== sequence || route()?.id !== r.id) return;
        pending = {id: r.id, kind: r.kind, serial, copy: res.clone()};
        if (r.kind === 'game') setTimeout(() => { if (pending?.serial === serial) pending = null; }, 10000);
        sync();
      }).catch(() => {});
    } catch {}
    return response;
  };
  return sync;
}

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

// Mapzen/Tilezen Terrarium tiles, AWS Open Data. Only request a visible tile's
// source. At zooms above 12, several displayed tiles share one height grid.
function createTerrain(C) {
  "use strict";
  const size = 256, maxZoom = 12;
  // Decoded grids cost 256 KiB each, slopes as much again, relief shade 64 KiB.
  const budget = 48 * 1024 * 1024;
  const ready = new Map(), pending = new Map();
  let generation = 0, bytes = 0;

  // Count a lazily added grid against the budget, then drop the oldest tiles.
  function grow(tile, array) {
    if (ready.get(tile.key) === tile) {
      tile.bytes += array.byteLength;
      bytes += array.byteLength;
      trim();
    }
    return array;
  }
  function trim() {
    while (bytes > budget && ready.size > 1) {
      const [key, tile] = ready.entries().next().value;
      ready.delete(key);
      bytes -= tile.bytes;
    }
  }

  async function decode(key, signal) {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`;
    const res = await fetch(url, {mode: "cors", credentials: "omit", signal});
    if (!res.ok) throw new Error(`Terrain tile unavailable (${res.status})`);
    const blob = await res.blob();
    if (signal.aborted) return;
    const bitmap = await createImageBitmap(blob, {colorSpaceConversion: "none"});
    try {
      if (signal.aborted) return;
      if (bitmap.width !== size || bitmap.height !== size) throw new Error("Unexpected terrain tile size");
      const ctx = new OffscreenCanvas(size, size).getContext("2d", {willReadFrequently: true});
      ctx.drawImage(bitmap, 0, 0);
      return C.decodeTerrarium(ctx.getImageData(0, 0, size, size).data);
    } finally {
      bitmap.close();
    }
  }

  function source(key) {
    if (ready.has(key)) {
      const tile = ready.get(key);
      ready.delete(key);
      ready.set(key, tile);
      return tile;
    }
    if (pending.has(key)) return pending.get(key).task;
    const controller = new AbortController();
    const task = decode(key, controller.signal).then(heights => {
      if (controller.signal.aborted) return;
      const tile = {key, heights, bytes: heights.byteLength};
      ready.set(key, tile);
      bytes += tile.bytes;
      trim();
      return tile;
    }).finally(() => {
      // A newer request for the same key can already exist after stop().
      if (pending.get(key)?.controller === controller) pending.delete(key);
    });
    pending.set(key, {task, controller});
    return task;
  }

  function stop() {
    generation++;
    for (const {controller} of pending.values()) controller.abort();
    pending.clear();
  }

  // Interpolate at pixel centres. Each child touches at most one horizontal
  // and one vertical edge. Read those neighbours only if already in memory.
  function magnify(parent, neighbour, ox, oy, factor) {
    const extent = size / factor;
    const dx = ox < 0.5 ? -1 : ox + extent > size - 0.5 ? 1 : 0;
    const dy = oy < 0.5 ? -1 : oy + extent > size - 0.5 ? 1 : 0;
    const side = dx && neighbour(dx, 0), vertical = dy && neighbour(0, dy);
    const corner = dx && dy && neighbour(dx, dy);
    const result = new Float32Array(size * size);
    function at(x, y) {
      const edgeX = x < 0 || x >= size, edgeY = y < 0 || y >= size;
      if (!edgeX && !edgeY) return parent[y * size + x];
      const nx = (x + size) % size, ny = (y + size) % size;
      if (edgeX && edgeY && corner) return corner[ny * size + nx];
      if (edgeX) x = dx < 0 ? 0 : size - 1;
      if (edgeY) y = dy < 0 ? 0 : size - 1;
      if (edgeX && side) return side[y * size + nx];
      if (edgeY && vertical) return vertical[ny * size + x];
      return parent[y * size + x];
    }
    for (let j = 0; j < size; j++) {
      const fy = oy + (j + 0.5) / factor - 0.5, y = Math.floor(fy), ty = fy - y;
      for (let i = 0; i < size; i++) {
        const fx = ox + (i + 0.5) / factor - 0.5, x = Math.floor(fx), tx = fx - x;
        const a = at(x, y) * (1 - tx) + at(x + 1, y) * tx;
        const b = at(x, y + 1) * (1 - tx) + at(x + 1, y + 1) * tx;
        result[j * size + i] = a * (1 - ty) + b * ty;
      }
    }
    return result;
  }

  // Both the CSS legend and the pixel lookup table use these exact stops.
  // Reserve more colour variation for lower heights and gentle terrain.
  const elevation = [[0, 12, 100, 89, 255], [150, 100, 169, 79, 255],
    [400, 218, 210, 89, 255], [800, 231, 141, 54, 255], [1400, 166, 68, 61, 255],
    [1900, 103, 53, 95, 255], [2400, 255, 249, 239, 255]];
  const ruggedness = [[0, 255, 230, 92, 0], [3, 255, 222, 61, 165],
    [8, 255, 128, 24, 225], [15, 209, 35, 65, 245], [30, 65, 16, 94, 255]];

  function palette(stops, precision) {
    const end = stops.at(-1)[0] * precision;
    const colors = new Uint8ClampedArray((end + 1) * 4);
    for (let k = 1; k < stops.length; k++) {
      const a = stops[k - 1], b = stops[k];
      for (let i = a[0] * precision; i <= b[0] * precision; i++) {
        const t = (i / precision - a[0]) / (b[0] - a[0]);
        for (let c = 1; c <= 4; c++) colors[i * 4 + c - 1] = a[c] + (b[c] - a[c]) * t;
      }
    }
    return new Uint32Array(colors.buffer);
  }
  const altitude = palette(elevation, 1), steepness = palette(ruggedness, 20);

  // Relief colours looked up by height (10 m steps to 6,000 m) and shade (64 steps).
  let reliefTable = null;
  function relief() {
    if (reliefTable) return reliefTable;
    reliefTable = new Uint32Array(601 * 64);
    const view = new Uint8ClampedArray(reliefTable.buffer);
    for (let h = 0; h <= 600; h++) {
      for (let s = 0; s < 64; s++) view.set(C.reliefColour(Math.max(1, h * 10), (s + 0.5) / 64), (h * 64 + s) * 4);
    }
    return reliefTable;
  }

  function legend(mode) {
    if (mode === "relief") {
      return `<div><b>Terrain relief</b>
      <div class="meridian-layers-note">Shaded from Mapzen / Tilezen elevation · AWS Open Data</div></div>`;
    }
    const rugged = mode === true || mode === "rugged";
    const stops = rugged ? ruggedness : elevation;
    const gradient = stops.map(([, r, g, b, a]) => `rgba(${r},${g},${b},${a / 255})`).join(",");
    const labels = rugged ? ["Flat", "Rolling", "Steep"] : ["0", "400", "1,400", "2,400+"];
    return `<div><b>${rugged ? "Ruggedness" : "Elevation (m)"}</b>
      <div class="meridian-layers-legend" style="background:linear-gradient(90deg,${gradient})"></div>
      <div class="meridian-layers-scale">${labels.map(label => `<span>${label}</span>`).join("")}</div>
      <div class="meridian-layers-note">Mapzen / Tilezen · AWS Open Data</div></div>`;
  }

  async function paint(mode, canvas, x, y, zoom, isCurrent) {
    if (!isCurrent()) return;
    const epoch = generation, z = Math.min(maxZoom, zoom), factor = 2 ** (zoom - z);
    const sx = Math.floor(x / factor), sy = Math.floor(y / factor), n = 2 ** z;
    const key = (i, j) => `${z}/${(i + n) % n}/${j}`;
    let tile;
    try {
      tile = await source(key(sx, sy));
    } catch (error) {
      if (epoch === generation && isCurrent()) throw error;
      return;
    }
    if (epoch !== generation || !isCurrent()) return;

    // Compute slopes at the true source resolution before enlarging, avoiding
    // artificial flat strips where a neighbour has not yet been downloaded.
    // Relief shade is computed the same way and stored as bytes.
    function grid(kind) {
      function values(data, row) {
        if (!data) return;
        if (kind === "angles") return data.angles ||= grow(data, C.tileSlopes(data.heights, z, row));
        if (kind === "shade") {
          return data.shade ||= grow(data, Uint8ClampedArray.from(C.tileHillshade(data.heights, z, row), v => v * 255));
        }
        return data.heights;
      }
      const main = values(tile, sy);
      if (factor === 1) return main;
      const neighbour = (i, j) => values(ready.get(key(sx + i, sy + j)), sy + j);
      return magnify(main, neighbour, x % factor * size / factor, y % factor * size / factor, factor);
    }

    const rugged = mode === "rugged", shaded = mode === "relief";
    const heights = grid("heights"), angles = rugged && grid("angles"), shade = shaded && grid("shade");
    const table = shaded && relief();
    const ctx = canvas.getContext("2d"), image = ctx.createImageData(size, size);
    const pixels = new Uint32Array(image.data.buffer);
    for (let i = 0; i < pixels.length; i++) {
      // Terrarium has no water mask. Leave sea level and lower transparent
      // so coastal tiles do not tint the ocean like low-lying land.
      if (!(heights[i] > 0)) continue;
      if (shaded) {
        const h = Math.min(600, Math.round(heights[i] / 10)), s = Math.min(63, shade[i] >> 2);
        pixels[i] = table[h * 64 + s];
        if (heights[i] < 6) image.data[i * 4 + 3] = image.data[i * 4 + 3] * heights[i] / 6;
      } else if (rugged) {
        pixels[i] = steepness[Math.min(steepness.length - 1, Math.round(angles[i] * 20))];
      } else {
        pixels[i] = altitude[Math.min(altitude.length - 1, Math.round(heights[i]))];
        // Ease in the first few metres to soften noisy sea-level transitions.
        if (heights[i] < 6) image.data[i * 4 + 3] = 255 * heights[i] / 6;
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  return {paintElevation: paint.bind(null, "elevation"), paintRugged: paint.bind(null, "rugged"),
    paintRelief: paint.bind(null, "relief"), legend, stop};
}

if (typeof module !== "undefined" && module.exports) module.exports = createTerrain;

// One map type per active layer. Retiring a canvas invalidates any late paint.
function createOverlay(name, paint, initialOpacity, allowed, onError) {
  const tiles = new Set();
  let active = true;
  let opacity = initialOpacity;
  const type = {
    name, tileSize: new window.google.maps.Size(256, 256), maxZoom: 22, minZoom: 0,
    getTile(coord, zoom, doc) {
      const canvas = doc.createElement("canvas");
      canvas.width = canvas.height = 256;
      canvas.style.cssText = `width:256px;height:256px;opacity:${opacity};pointer-events:none`;
      const n = 2 ** zoom;
      if (!active || !allowed() || coord.y < 0 || coord.y >= n) return canvas;
      tiles.add(canvas);
      const current = () => tiles.has(canvas) && allowed();
      const task = paint(canvas, ((coord.x % n) + n) % n, coord.y, zoom, current);
      task?.catch(() => {
        if (!type.failed && current()) {
          type.failed = true;
          onError?.();
        }
      });
      return canvas;
    },
    setOpacity(value) {
      if (value === opacity) return;
      opacity = value;
      for (const tile of tiles) tile.style.opacity = String(value);
    },
    releaseTile(canvas) { tiles.delete(canvas); },
    dispose() {
      active = false;
      tiles.clear();
    }
  };
  return type;
}

// Keep foreign overlays untouched, including those installed by Better Breakdown.
function removeOverlay(map, type) {
  type.dispose();
  const arr = map.overlayMapTypes;
  for (let i = arr.getLength() - 1; i >= 0; i--) {
    if (arr.getAt(i) === type) arr.removeAt(i);
  }
}

if (typeof module !== "undefined" && module.exports) module.exports = {createOverlay, removeOverlay};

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
  const TYPES = {road: "roadmap", satellite: "hybrid", terrain: "terrain"};
  const LABELS = {road: "Road", satellite: "Satellite", terrain: "Terrain"};
  const ORDER = ["road", "satellite", "terrain"];
  const VERIFY_MS = 2500, RUGGED_OPACITY = 0.78;
  const STYLE_ID = "meridian-style-css";
  const COVERAGE_ATTR = "data-meridian-coverage";
  // Coverage tiles are plain <img> elements on raster maps; vector maps draw
  // them in WebGL and the layer stays at full strength. Only styles what Google
  // already loaded: nothing is requested from these URLs.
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
    h.relief = createOverlay("meridian-relief", terrain.paintRelief, 1, allowed, onError);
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

  // ---------- coverage ----------
  function ensureCss() {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `[${COVERAGE_ATTR}] ${COVERAGE_IMG}{opacity:var(--meridian-coverage-opacity,1)!important}`;
    (document.head || document.documentElement).append(style);
  }
  function clearCoverageCss(map) {
    const div = map.getDiv?.();
    div?.removeAttribute?.(COVERAGE_ATTR);
    div?.style?.removeProperty?.("--meridian-coverage-opacity");
  }

  function setCoverage(map, entry, on, opacity = 1) {
    const [st, h] = parts(map, entry);
    if (!on) {
      h.coverage?.setMap(null);
      h.coverage = null;
      h.coverageIdle?.remove();
      h.coverageIdle = null;
      clearCoverageCss(map);
      Object.assign(st, {coverage: false, coverageOpacity: null, coverageFixed: null});
      return true;
    }
    const Layer = maps()?.StreetViewCoverageLayer;
    if (!Layer) return false;
    if (!h.coverage) {
      h.coverage = new Layer();
      h.coverage.setMap(map);
    }
    const value = Math.min(1, Math.max(0.2, Number(opacity) || 1));
    Object.assign(st, {coverage: true, coverageOpacity: value});
    const div = map.getDiv?.();
    if (div?.setAttribute && !vector(map)) {
      ensureCss();
      div.setAttribute(COVERAGE_ATTR, "");
      div.style.setProperty("--meridian-coverage-opacity", String(value));
      // After the tiles load, tell whether the opacity reached them.
      h.coverageIdle?.remove();
      h.coverageIdle = map.addListener("idle", () => {
        h.coverageIdle?.remove();
        h.coverageIdle = null;
        if (st.coverage) st.coverageFixed = !div.querySelector?.(COVERAGE_IMG);
      });
    } else {
      clearCoverageCss(map);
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
      try {
        if (h.relief) removeOverlay(map, h.relief);
        if (h.rugged) removeOverlay(map, h.rugged);
        h.coverage?.setMap(null);
        clearCoverageCss(map);
        if (h.changed && st?.originalType != null && map.getMapTypeId?.() !== st.originalType) {
          map.setMapTypeId(st.originalType);
        }
      } catch {}
    }
    internals.delete(entry);
    delete entry.style;
  }

  const label = type => LABELS[type] || "";
  const next = type => ORDER[(ORDER.indexOf(type) + 1) % ORDER.length];
  // Google's type id -> our style name (the original type picks where the cycle starts).
  const styleOf = id => id === "terrain" ? "terrain" : id === "hybrid" || id === "satellite" ? "satellite" : "road";

  return {setType, setCoverage, setRugged, release, label, next, styleOf, types: ORDER.slice()};
}

if (typeof module !== "undefined" && module.exports) module.exports = createMapStyle;
else globalThis.createMapStyle = createMapStyle;

// Map Tools 2.0: sv. See docs/CONTRACTS-2.0.md (placeholder until its track lands).

// Map Tools 2.0: streetview-panel. See docs/CONTRACTS-2.0.md (placeholder until its track lands).

// Map Tools 2.0: pin-peek. See docs/CONTRACTS-2.0.md (placeholder until its track lands).

// Map Tools 2.0: round-focus. See docs/CONTRACTS-2.0.md (placeholder until its track lands).

// Drawings belong to a result map and never persist between rounds.
function createRuler(C, attached, getPrefs, drawPanel) {
  let ruler = false;
  function rulerDistance(metres) {
    if (getPrefs().units === "metric") return C.formatDistance(metres);
    const miles = metres / 1609.344;
    if (miles < 0.1) return Math.round(metres / 0.3048) + " ft";
    return miles.toLocaleString("en-US", {maximumFractionDigits: miles < 100 ? 1 : 0}) + " mi";
  }
  function redrawLines() {
    for (const [map, entry] of attached) for (const line of entry.lines) drawLine(map, line);
  }
  let Label = null;
  function labelClass() {
    if (Label) return Label;
    Label = class extends window.google.maps.OverlayView {
      constructor(position, text, strong) { super(); this.position = position; this.text = text; this.strong = strong; this.div = null; }
      onAdd() {
        this.div = document.createElement("div");
        this.div.className = "meridian-ruler-label";
        this.div.style.cssText = `position:absolute;transform:translate(-50%,-130%);padding:2px 6px;border-radius:6px;white-space:nowrap;pointer-events:none;
          font:${this.strong ? 700 : 600} 12px/1.3 system-ui,sans-serif;color:#fff;background:${this.strong ? "#755200" : "rgba(20,20,28,.85)"};box-shadow:0 1px 3px rgba(0,0,0,.4)`;
        this.div.textContent = this.text;
        this.getPanes().floatPane.appendChild(this.div);
      }
      draw() {
        const p = this.getProjection()?.fromLatLngToDivPixel(this.position);
        if (p && this.div) { this.div.style.left = `${p.x}px`; this.div.style.top = `${p.y}px`; }
      }
      onRemove() { this.div?.remove(); this.div = null; }
    };
    return Label;
  }
  function drawLine(map, line) {
    for (const item of line.drawn) item.setMap(null);
    line.drawn = [];
    const pts = line.points;
    const path = pts.map(p => ({lat: p.lat, lng: p.lng}));
    line.drawn.push(new window.google.maps.Polyline({map, path, clickable: false, geodesic: true, strokeColor: "#ffd23f", strokeOpacity: 1, strokeWeight: 3, zIndex: 1000}));
    for (const p of pts) line.drawn.push(new window.google.maps.Circle({map, center: p, radius: 1, clickable: false, strokeColor: "#ffd23f", strokeWeight: 6, fillOpacity: 0, zIndex: 1001}));
    const L = labelClass();
    for (let i = 1; i < pts.length; i++) {
      const mid = {lat: (pts[i - 1].lat + pts[i].lat) / 2, lng: (pts[i - 1].lng + pts[i].lng) / 2};
      if (pts.length > 2) { const l = new L(new window.google.maps.LatLng(mid), rulerDistance(C.distance(pts[i - 1], pts[i])), false); l.setMap(map); line.drawn.push(l); }
    }
    if (pts.length > 1) { const t = new L(new window.google.maps.LatLng(pts[pts.length - 1]), rulerDistance(C.pathLength(pts)), true); t.setMap(map); line.drawn.push(t); }
  }
  function clearLines(entry) {
    for (const line of entry.lines) for (const item of line.drawn) item.setMap(null);
    entry.lines = []; entry.current = null;
  }
  function setRuler(on) {
    ruler = on;
    if (on) document.documentElement.dataset.meridianTool = "ruler";
    else if (document.documentElement.dataset.meridianTool === "ruler") delete document.documentElement.dataset.meridianTool;
    for (const [map, entry] of attached) {
      map.setOptions({draggableCursor: on ? "crosshair" : entry.cursor, disableDoubleClickZoom: on ? true : entry.dblZoom});
      if (!on) entry.current = null;
      drawPanel(entry);
    }
  }

  function addPoint(map, entry, lat, lng) {
    if (!entry.current) { entry.current = {points: [], drawn: []}; entry.lines.push(entry.current); }
    // The two clicks of a double-click land on the same spot: keep one point.
    const last = entry.current.points[entry.current.points.length - 1];
    if (last && C.distance(last, {lat, lng}) < C.metresPerPixel(lat, map.getZoom()) * 4) return;
    entry.current.points.push({lat, lng});
    drawLine(map, entry.current);
    drawPanel(entry);
  }

  return {get active() { return ruler; }, set: setRuler, addPoint, redrawLines, clearLines};
}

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

})(unsafeWindow, {});
