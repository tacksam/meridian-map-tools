// ==UserScript==
// @name         Meridian Map Tools
// @namespace    meridian-tools/map-tools
// @version      2.5.0
// @description  After-the-guess review for GeoGuessr: map styles and coverage, Street View of the answer and your guess, ruler, saved spots, movement path and Plonkit guides.
// @license      MIT
// @homepageURL  https://github.com/tacksam/meridian-map-tools
// @supportURL   https://github.com/tacksam/meridian-map-tools/issues
// @downloadURL  https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js
// @updateURL    https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js
// @match        https://www.geoguessr.com/*
// @run-at       document-start
// @noframes
// @grant        none
// @inject-into  page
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
const MERIDIAN_TERRAIN_SOURCE = "// Meridian Terrain · MIT\n(function (root) {\n  'use strict';\n  const rad = degrees => degrees * Math.PI / 180;\n  const latOfY = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;\n  // Metres per pixel of a 256 px tile at this zoom and latitude.\n  const metresPerPixel = (lat, zoom) => 156543.03392 * Math.cos(rad(lat)) / 2 ** zoom;\n\n  // Terrarium tiles: height = R*256 + G + B/256 - 32768.\n  function decodeTerrarium(rgba) {\n    if (rgba.length % 4) throw new RangeError('Expected complete RGBA pixels');\n    const out = new Float32Array(rgba.length / 4);\n    for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;\n    return out;\n  }\n\n  function ramp(stops, value) {\n    if (value <= stops[0][0]) return stops[0].slice(1);\n    for (let i = 1; i < stops.length; i++) {\n      if (value <= stops[i][0]) {\n        const [v0, ...c0] = stops[i - 1], [v1, ...c1] = stops[i];\n        const t = (value - v0) / (v1 - v0);\n        return c0.map((c, k) => Math.round(c + (c1[k] - c) * t));\n      }\n    }\n    return stops[stops.length - 1].slice(1);\n  }\n\n  // Height in metres -> [r, g, b, a]. The sea stays clear.\n  const ELEVATION = [[0, 38, 115, 60, 255], [100, 90, 155, 62, 255], [250, 172, 196, 78, 255], [500, 234, 212, 104, 255],\n    [800, 226, 156, 66, 255], [1200, 180, 100, 58, 255], [1700, 140, 92, 78, 255], [2300, 250, 250, 250, 255]];\n  function elevationColor(h) {\n    if (!Number.isFinite(h) || h < -20) return [0, 0, 0, 0];\n    return ramp(ELEVATION, h);\n  }\n\n  // Slope in degrees -> [r, g, b, a]. Flat ground stays clear.\n  const SLOPE = [[1, 255, 240, 160, 0], [3, 255, 230, 120, 110], [8, 245, 150, 50, 190], [15, 210, 50, 40, 225], [30, 90, 20, 90, 245]];\n  const slopeColor = deg => Number.isFinite(deg) ? ramp(SLOPE, deg) : [0, 0, 0, 0];\n\n  function pixelView(rgba, count) {\n    if (rgba.length !== count * 4 || rgba.BYTES_PER_ELEMENT !== 1 || rgba.byteOffset % 4) {\n      throw new RangeError('Expected a four-byte aligned RGBA byte array matching the grid');\n    }\n    return new Uint32Array(rgba.buffer, rgba.byteOffset, count);\n  }\n\n  // Fast tile painting: colours looked up in tables (1 m and 0.05° steps) and written as whole pixels,\n  // instead of a new colour array per pixel. Fills rgba (a tile's ImageData.data) from values.\n  const pack = ([r, g, b, a]) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0; // little-endian RGBA\n  let elevationTable = null, slopeTable = null;\n  function paintElevationPixels(h, rgba) {\n    elevationTable ||= Uint32Array.from({length: 2321}, (_, i) => pack(elevationColor(i - 20)));\n    const out = pixelView(rgba, h.length);\n    for (let i = 0; i < h.length; i++) {\n      const v = h[i];\n      out[i] = !(v >= -20) ? 0 : elevationTable[v >= 2300 ? 2320 : Math.round(v) + 20];\n    }\n  }\n  // Only land is coloured (the sea floor has slopes too).\n  function paintSlopePixels(s, h, rgba) {\n    if (s.length !== h.length) throw new RangeError('Slope and height sizes must match');\n    slopeTable ||= Uint32Array.from({length: 601}, (_, i) => pack(slopeColor(i / 20)));\n    const out = pixelView(rgba, h.length);\n    for (let i = 0; i < s.length; i++) {\n      const v = s[i];\n      out[i] = h[i] > -5 && v >= 0 ? slopeTable[v >= 30 ? 600 : Math.round(v * 20)] : 0;\n    }\n  }\n\n  // Slope (degrees) for every pixel of a height grid of size n x n.\n  function slopes(h, n, mppOfRow) {\n    if (!Number.isInteger(n) || n < 2 || h.length !== n * n) {\n      throw new RangeError('Expected a square grid at least 2 pixels wide');\n    }\n    const out = new Float32Array(n * n);\n    for (let y = 0; y < n; y++) {\n      const m = typeof mppOfRow === 'function' ? mppOfRow(y) : mppOfRow;\n      if (!Number.isFinite(m) || m <= 0) throw new RangeError('Expected positive metres per pixel');\n      const up = Math.max(0, y - 1) * n, down = Math.min(n - 1, y + 1) * n, row = y * n;\n      // Edges have just one neighbour, so the distance is one pixel there.\n      const spanY = (down - up) / n * m;\n      for (let x = 0; x < n; x++) {\n        const l = Math.max(0, x - 1), r = Math.min(n - 1, x + 1);\n        const dx = (h[row + r] - h[row + l]) / ((r - l) * m);\n        const dy = (h[down + x] - h[up + x]) / spanY;\n        out[row + x] = Math.atan(Math.hypot(dx, dy)) * 180 / Math.PI;\n      }\n    }\n    return out;\n  }\n\n  // Standard 256 px XYZ tiles. Pixel centres determine row latitude.\n  function tileSlopes(heights, zoom, tileY) {\n    if (!Number.isInteger(zoom) || zoom < 0 || !Number.isInteger(tileY) || tileY < 0 || tileY >= 2 ** zoom) {\n      throw new RangeError('Invalid XYZ zoom or tile row');\n    }\n    return slopes(heights, 256, row => {\n      const latitude = latOfY((tileY + (row + 0.5) / 256) / 2 ** zoom);\n      return metresPerPixel(latitude, zoom);\n    });\n  }\n\n  // ---------- shaded relief ----------\n  // Lambert hillshade. Light comes from `azimuth` (degrees clockwise from\n  // north) at `altitude` degrees above the horizon. Returns shade 0–1 per\n  // pixel; flat ground gets sin(altitude) everywhere. The multidirectional\n  // mode adds two weaker lights 45° either side, which keeps slopes facing\n  // away from the main light readable instead of black.\n  const LIGHTS = [[0, 0.6], [-45, 0.2], [45, 0.2]];\n  function hillshade(heights, size, mppOfRow, opts = {}) {\n    const {azimuth = 315, altitude = 45, exaggeration = 1, multidirectional = true} = opts;\n    const n = size;\n    if (!Number.isInteger(n) || n < 2 || heights.length !== n * n) {\n      throw new RangeError('Expected a square grid at least 2 pixels wide');\n    }\n    if (!(exaggeration > 0)) throw new RangeError('Expected a positive exaggeration');\n    const alt = rad(altitude), flat = Math.sin(alt);\n    const lights = (multidirectional ? LIGHTS : [[0, 1]]).map(([offset, weight]) => {\n      const a = rad(azimuth + offset);\n      return [Math.sin(a) * Math.cos(alt), Math.cos(a) * Math.cos(alt), weight];\n    });\n    const out = new Float32Array(n * n);\n    for (let y = 0; y < n; y++) {\n      const m = typeof mppOfRow === 'function' ? mppOfRow(y) : mppOfRow;\n      if (!Number.isFinite(m) || m <= 0) throw new RangeError('Expected positive metres per pixel');\n      const up = Math.max(0, y - 1) * n, down = Math.min(n - 1, y + 1) * n, row = y * n;\n      // One-sided differences at the edges, as in slopes(): no flat strips.\n      const spanY = (down - up) / n * m;\n      for (let x = 0; x < n; x++) {\n        const l = Math.max(0, x - 1), r = Math.min(n - 1, x + 1);\n        // p rises to the east, q rises to the north (rows run south).\n        const p = (heights[row + r] - heights[row + l]) / ((r - l) * m) * exaggeration;\n        const q = (heights[up + x] - heights[down + x]) / spanY * exaggeration;\n        const len = Math.sqrt(1 + p * p + q * q);\n        let shade = 0;\n        for (const [lx, ly, weight] of lights) {\n          const s = (flat - p * lx - q * ly) / len;\n          if (s > 0) shade += weight * s;\n        }\n        // Missing heights (NaN) read as flat rather than poisoning the tile.\n        out[row + x] = shade >= 0 ? Math.min(1, shade) : flat;\n      }\n    }\n    return out;\n  }\n\n  // Exaggeration grows as you zoom out, where a pixel spans kilometres and\n  // real gradients vanish. Close up the terrain is shown nearly true.\n  const reliefExaggeration = zoom => Math.min(10, Math.max(1.2, 1.5 * 1.35 ** (11 - zoom)));\n\n  function tileHillshade(heights, zoom, tileY, opts = {}) {\n    if (!Number.isInteger(zoom) || zoom < 0 || !Number.isInteger(tileY) || tileY < 0 || tileY >= 2 ** zoom) {\n      throw new RangeError('Invalid XYZ zoom or tile row');\n    }\n    return hillshade(heights, 256, row => {\n      const latitude = latOfY((tileY + (row + 0.5) / 256) / 2 ** zoom);\n      return metresPerPixel(latitude, zoom);\n    }, {exaggeration: reliefExaggeration(zoom), ...opts});\n  }\n\n  // Grey hillshade in the style of a printed terrain map: flat ground stays\n  // clear so the road map shows through, slopes away from the light darken\n  // toward a cool grey, slopes facing it get a faint white sheen. Mountains\n  // read by their shading, not by a colour wash.\n  const SHADOW = [46, 50, 64], LIGHT = [255, 255, 248];\n  const NEUTRAL = Math.sin(rad(45));\n  // Height in metres and shade 0-1 (from hillshade at 45 degrees) -> [r, g, b, a].\n  function reliefColour(height, shade) {\n    if (!Number.isFinite(height) || height <= 0) return [0, 0, 0, 0];\n    const s = Number.isFinite(shade) ? Math.min(1, Math.max(0, shade)) : NEUTRAL;\n    if (s < NEUTRAL) {\n      const t = (NEUTRAL - s) / NEUTRAL;\n      return [...SHADOW, Math.round(Math.min(150, 190 * t ** 0.85))];\n    }\n    const t = (s - NEUTRAL) / (1 - NEUTRAL);\n    return [...LIGHT, Math.round(70 * t)];\n  }\n\n  const api = {decodeTerrarium, slopes, tileSlopes, latOfY, metresPerPixel,\n    elevationColor, slopeColor, paintElevationPixels, paintSlopePixels,\n    hillshade, tileHillshade, reliefExaggeration, reliefColour};\n  if (typeof module !== 'undefined' && module.exports) module.exports = api;\n  else root.MeridianTerrain = api;\n})(globalThis);\n";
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

  // Grey hillshade in the style of a printed terrain map: flat ground stays
  // clear so the road map shows through, slopes away from the light darken
  // toward a cool grey, slopes facing it get a faint white sheen. Mountains
  // read by their shading, not by a colour wash.
  const SHADOW = [46, 50, 64], LIGHT = [255, 255, 248];
  const NEUTRAL = Math.sin(rad(45));
  // Height in metres and shade 0-1 (from hillshade at 45 degrees) -> [r, g, b, a].
  function reliefColour(height, shade) {
    if (!Number.isFinite(height) || height <= 0) return [0, 0, 0, 0];
    const s = Number.isFinite(shade) ? Math.min(1, Math.max(0, shade)) : NEUTRAL;
    if (s < NEUTRAL) {
      const t = (NEUTRAL - s) / NEUTRAL;
      return [...SHADOW, Math.round(Math.min(150, 190 * t ** 0.85))];
    }
    const t = (s - NEUTRAL) / (1 - NEUTRAL);
    return [...LIGHT, Math.round(70 * t)];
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

(function (root) {
  'use strict';
  // Fast tooltips for icon buttons: name, state and shortcut appear under the
  // button 150 ms after hover or keyboard focus. The browser's own title
  // tooltip takes about a second and never shows on touch. The tip lives on
  // <body> (fixed), so no scrolling panel clips it.
  const CSS = '.meridian-tip{position:fixed;z-index:2147483600;pointer-events:none;max-width:240px;padding:5px 8px;border-radius:7px;' +
    'background:#0b0d14;color:#f2f2f6;font:600 11px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 2px 8px rgba(0,0,0,.4)}';
  const DELAY = 150;

  function attach(container) {
    const doc = container?.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!doc?.createElement || !win || typeof container.addEventListener !== 'function') return {hide() {}};
    if (!doc.getElementById?.('meridian-tip-style')) {
      const style = doc.createElement('style');
      style.id = 'meridian-tip-style';
      style.textContent = CSS;
      (doc.head || doc.documentElement).append(style);
    }
    let tip = null, timer = null, current = null;
    function hide() {
      clearTimeout(timer);
      timer = null;
      current = null;
      tip?.remove();
      tip = null;
    }
    function show(el) {
      const text = el.getAttribute('data-tip');
      if (!text || !el.isConnected) return;
      tip = doc.createElement('div');
      tip.className = 'meridian-tip';
      tip.setAttribute('role', 'tooltip');
      tip.textContent = text;
      (doc.body || doc.documentElement).append(tip);
      const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
      const left = Math.max(4, Math.min(win.innerWidth - t.width - 4, r.left + r.width / 2 - t.width / 2));
      let top = r.bottom + 6;
      if (top + t.height > win.innerHeight - 4) top = r.top - t.height - 6;
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    }
    function enter(e) {
      const el = e.target?.closest?.('[data-tip]');
      if (!el || !container.contains(el) || el === current) return;
      hide();
      current = el;
      timer = setTimeout(() => { if (current === el) show(el); }, DELAY);
    }
    function leave(e) {
      const el = e.target?.closest?.('[data-tip]');
      if (el && el === current && !el.contains(e.relatedTarget)) hide();
    }
    container.addEventListener('mouseover', enter);
    container.addEventListener('mouseout', leave);
    container.addEventListener('focusin', enter);
    container.addEventListener('focusout', hide);
    container.addEventListener('pointerdown', hide);
    return {hide};
  }

  const api = {attach};
  root.MeridianTips = api;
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

// Only keep weak references to map instances. (Panorama positions for the
// movement path are watched in path.js.)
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
// The optional third argument says whether any tool needs round data; while
// it returns false nothing is held or decoded.
function observeResults(allowed, onRounds, needed) {
  const RD = globalThis.MeridianRoundData;
  const wanted = typeof needed === 'function' ? needed : () => true;
  const emit = onRounds;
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


  // ---------- relief in a background worker ----------
  // Fetching, decoding and shading a tile takes 10-20 ms of script time. On
  // the page's main thread that freezes the map while it pans or zooms, so the
  // relief is made in a worker and handed back as a finished bitmap: drawing
  // it costs next to nothing. Without a worker (tests, old browsers, a page
  // that forbids blob workers) the main-thread painter below is used.
  const WORKER_BODY = `
    const T = self.MeridianTerrain;
    const table = new Uint32Array(601 * 64);
    const view = new Uint8ClampedArray(table.buffer);
    for (let h = 0; h <= 600; h++) for (let s = 0; s < 64; s++)
      view.set(T.reliefColour(Math.max(1, h * 10), (s + 0.5) / 64), (h * 64 + s) * 4);
    self.onmessage = async ({data}) => {
      const {id, z, x, y} = data;
      try {
        const res = await fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + z + '/' + x + '/' + y + '.png', {mode: 'cors', credentials: 'omit'});
        if (!res.ok) throw new Error('Terrain tile unavailable (' + res.status + ')');
        const source = await createImageBitmap(await res.blob(), {colorSpaceConversion: 'none'});
        const read = new OffscreenCanvas(256, 256).getContext('2d', {willReadFrequently: true});
        read.drawImage(source, 0, 0);
        source.close();
        const heights = T.decodeTerrarium(read.getImageData(0, 0, 256, 256).data);
        const shade = T.tileHillshade(heights, z, y);
        const image = new ImageData(256, 256);
        const pixels = new Uint32Array(image.data.buffer);
        for (let i = 0; i < pixels.length; i++) {
          const h = heights[i];
          if (!(h > 0)) continue;
          pixels[i] = table[Math.min(600, Math.round(h / 10)) * 64 + Math.min(63, Math.floor(shade[i] * 64))];
          if (h < 6) image.data[i * 4 + 3] = image.data[i * 4 + 3] * h / 6;
        }
        const out = new OffscreenCanvas(256, 256);
        out.getContext('2d').putImageData(image, 0, 0);
        const bitmap = out.transferToImageBitmap();
        self.postMessage({id, bitmap}, [bitmap]);
      } catch (error) {
        self.postMessage({id, error: String(error && error.message || error)});
      }
    };`;
  let worker = null, workerBroken = false, nextJob = 0;
  const jobs = new Map();          // id -> {resolve, reject}
  const bitmaps = new Map();       // source key -> Promise<ImageBitmap>, oldest first
  function reliefWorker() {
    if (worker || workerBroken) return worker;
    try {
      const page = typeof window !== "undefined" ? window : globalThis;
      if (typeof MERIDIAN_TERRAIN_SOURCE !== "string" || typeof page.Worker !== "function" || typeof page.OffscreenCanvas !== "function") throw new Error("no worker");
      const url = page.URL.createObjectURL(new page.Blob([MERIDIAN_TERRAIN_SOURCE + "\n" + WORKER_BODY], {type: "text/javascript"}));
      worker = new page.Worker(url);
      setTimeout(() => page.URL.revokeObjectURL(url), 10000);
      worker.onmessage = ({data}) => {
        const job = jobs.get(data.id);
        if (!job) { data.bitmap?.close?.(); return; }
        jobs.delete(data.id);
        if (data.bitmap) job.resolve(data.bitmap); else job.reject(new Error(data.error || "Terrain tile failed"));
      };
      worker.onerror = event => {
        event?.preventDefault?.();
        workerBroken = true;
        worker = null;
        for (const job of jobs.values()) job.reject(new Error("Terrain worker stopped"));
        jobs.clear();
        bitmaps.clear();
      };
    } catch { workerBroken = true; worker = null; }
    return worker;
  }
  function reliefBitmap(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (bitmaps.has(key)) {
      const task = bitmaps.get(key);
      bitmaps.delete(key);
      bitmaps.set(key, task);
      return task;
    }
    const id = ++nextJob;
    const task = new Promise((resolve, reject) => {
      jobs.set(id, {resolve, reject});
      worker.postMessage({id, z, x, y});
    });
    task.catch(() => { if (bitmaps.get(key) === task) bitmaps.delete(key); });
    bitmaps.set(key, task);
    // About 260 KiB of GPU memory each: keep the 160 most recent.
    while (bitmaps.size > 160) {
      const [oldKey, old] = bitmaps.entries().next().value;
      bitmaps.delete(oldKey);
      old.then(b => b.close?.(), () => {});
    }
    return task;
  }
  // Zoomed out, one source tile at the zoom below serves four displayed tiles:
  // a quarter of the downloads and shading where the map shows the most
  // tiles, with no visible loss at that scale. Beyond 12 the data runs out.
  const sourceZoom = zoom => zoom >= 9 ? Math.min(maxZoom, zoom) : Math.max(0, zoom - 1);
  async function paintReliefTile(canvas, x, y, zoom, isCurrent) {
    if (!reliefWorker()) return paint("relief", canvas, x, y, zoom, isCurrent);
    if (!isCurrent()) return;
    const z = sourceZoom(zoom), factor = 2 ** (zoom - z), n = 2 ** z;
    const sx = Math.floor(x / factor), sy = Math.floor(y / factor);
    let bitmap;
    try {
      bitmap = await reliefBitmap(z, ((sx % n) + n) % n, sy);
    } catch (error) {
      if (workerBroken) return paint("relief", canvas, x, y, zoom, isCurrent);
      if (isCurrent()) throw error;
      return;
    }
    if (!isCurrent()) return;
    const ctx = canvas.getContext("2d");
    if (factor === 1) { ctx.drawImage(bitmap, 0, 0); return; }
    // One source tile covers several displayed tiles: draw its part enlarged.
    const part = size / factor;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bitmap, (x % factor) * part, (y % factor) * part, part, part, 0, 0, size, size);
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
    paintRelief: paintReliefTile, legend, stop};
}

if (typeof module !== "undefined" && module.exports) module.exports = createTerrain;

// One map type per active layer. Retiring a canvas invalidates any late paint.
function createOverlay(name, paint, initialOpacity, allowed, onError) {
  const tiles = new Set();
  let active = true;
  let opacity = initialOpacity;
  // The gate reads the page's layout: ask at most every 100 ms, not per tile.
  let gateAt = 0, gate = false;
  const open = () => {
    const now = Date.now();
    if (now - gateAt > 100) { gate = allowed(); gateAt = now; }
    return gate;
  };
  // While the map zooms Google asks for tiles at every step and drops most of
  // them at once. Paint only once the requests settle, a few tiles at a time,
  // and skip tiles that were already released.
  const queue = [];
  let timer = null, running = 0;
  const LIMIT = 4;
  function pump() {
    while (running < LIMIT && queue.length) {
      const job = queue.shift();
      if (!job.current()) continue;
      running++;
      Promise.resolve().then(job.run).catch(() => {
        if (!type.failed && job.current()) {
          type.failed = true;
          onError?.();
        }
      }).finally(() => { running--; pump(); });
    }
  }
  function schedule(job) {
    queue.push(job);
    clearTimeout(timer);
    timer = setTimeout(pump, 120);
  }
  const type = {
    name, tileSize: new window.google.maps.Size(256, 256), maxZoom: 22, minZoom: 0,
    getTile(coord, zoom, doc) {
      const canvas = doc.createElement("canvas");
      canvas.width = canvas.height = 256;
      canvas.style.cssText = `width:256px;height:256px;opacity:${opacity};pointer-events:none`;
      const n = 2 ** zoom;
      if (!active || !open() || coord.y < 0 || coord.y >= n) return canvas;
      tiles.add(canvas);
      const current = () => tiles.has(canvas) && open();
      const x = ((coord.x % n) + n) % n, y = coord.y;
      schedule({current, run: () => paint(canvas, x, y, zoom, current)});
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
      queue.length = 0;
      clearTimeout(timer);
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

(function (root) {
  'use strict';
  // The split Street View panel. It lives inside the result map's own div,
  // uses the page's official StreetViewPanorama and closes with the gate.
  // Its keys (3, 4, N, Esc) work only while it is open and focus is not in a
  // field: one capture listener, removed on close.

  const KEYS = {'3': 'forward', '4': 'back', n: 'north', N: 'north', Escape: 'close'};
  function isField(t) {
    // Text entry and pickers keep their keys; checkboxes and buttons don't.
    const tag = String(t?.tagName || '').toUpperCase();
    if (tag === 'INPUT') return !/^(checkbox|radio|button|submit|reset|range|color)$/i.test(t.type || 'text');
    return tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable === true;
  }
  function keyAction(event, open) {
    if (!open || !event || event.defaultPrevented) return null;
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    if (isField(event.target)) return null;
    return KEYS[event.key] || null;
  }
  let keepPixels = false;
  try {
    const page = typeof window !== 'undefined' ? window : root;
    const proto = page.HTMLCanvasElement?.prototype, original = proto?.getContext;
    if (original && !original.meridianKeepPixels) {
      const wrapped = function (type, attrs) {
        if (keepPixels && (type === 'webgl' || type === 'webgl2')) attrs = {...attrs, preserveDrawingBuffer: true};
        return original.call(this, type, attrs);
      };
      wrapped.meridianKeepPixels = true;
      proto.getContext = wrapped;
    }
  } catch {}
  const SHOT = {width: 1920, height: 1080};
  const clampSplit = v => { const n = Number(v); return Number.isFinite(n) && v !== '' && v !== null ? Math.max(25, Math.min(75, Math.round(n))) : 50; };
  // Side by side on wide maps, stacked on narrow ones.
  const layoutFor = (width, height) => width >= 600 || width > height * 1.6 ? 'side' : 'bottom';

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const svg = body => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICONS = {
    save: svg('<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z"/><path d="M12 7.5v6M9 10.5h6"/>'),
    saved: svg('<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z" fill="currentColor"/>'),
    shot: svg('<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/>'),
    north: svg('<circle cx="12" cy="12" r="9.5"/><path d="M9.5 16V8.5l5 7.5V8.5"/>'),
    more: svg('<circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/>'),
    start: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
    maps: svg('<path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>'),
    copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
    full: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    close: svg('<path d="M6 6l12 12M18 6 6 18"/>')
  };

  const CSS = `
.meridian-sv{position:fixed;z-index:2147483000;display:flex;flex-direction:column;background:#12151f;color:#f2f2f6;font:500 12px/1.35 system-ui,-apple-system,sans-serif;box-shadow:0 0 0 1px rgba(255,255,255,.08),-8px 0 24px rgba(0,0,0,.35);overflow:hidden}
.meridian-sv *{box-sizing:border-box}
.meridian-sv[data-layout=side]{border-radius:12px 0 0 12px}
.meridian-sv[data-layout=bottom]{border-radius:12px 12px 0 0}
.meridian-sv:fullscreen{border-radius:0}
.meridian-sv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:8px 10px 8px 14px;background:rgba(18,21,31,.96);border-bottom:1px solid rgba(255,255,255,.08)}
.meridian-sv-title{flex:1 1 150px;min-width:0}
.meridian-sv-close{flex:none;order:1}
.meridian-sv-tools{flex:1 0 100%;order:2}
.meridian-sv-title b{display:block;font-weight:650;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meridian-sv-sub{color:#b9bccb;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meridian-sv-hist{order:3;flex:1 0 100%;color:#d9dbe6;font-size:11px;padding:5px 8px;border-radius:7px;background:rgba(255,207,74,.08);border:1px solid rgba(255,207,74,.18)}
.meridian-sv-hist:empty{display:none}
.meridian-sv-tools{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.meridian-sv-btn{height:30px;min-width:30px;padding:0 7px;border:0;border-radius:8px;background:rgba(255,255,255,.07);color:#f2f2f6;font:600 11px system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;white-space:nowrap}
.meridian-sv-btn:hover{background:rgba(255,255,255,.14);color:#ffcf4a}
.meridian-sv-btn:disabled{opacity:.4;cursor:default;color:#f2f2f6;background:rgba(255,255,255,.07)}
.meridian-sv-btn svg{width:16px;height:16px}
.meridian-sv-btn.on{background:#ffcf4a;color:#12151f}
.meridian-sv-more{position:relative;display:inline-flex}
.meridian-sv-menu{position:absolute;right:0;top:34px;z-index:3;display:grid;min-width:200px;padding:4px;border-radius:10px;background:#1b1f2c;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 8px 24px rgba(0,0,0,.45)}
.meridian-sv-menu[hidden]{display:none}
.meridian-sv-menu>*{display:flex;align-items:center;gap:8px;padding:7px 9px;border:0;border-radius:7px;background:transparent;color:#f2f2f6;font:600 12px system-ui,sans-serif;text-decoration:none;cursor:pointer;text-align:left}
.meridian-sv-menu>*:hover,.meridian-sv-menu>*:focus-visible{background:rgba(255,255,255,.09);color:#ffcf4a}
.meridian-sv-menu svg{width:16px;height:16px;flex:none}
.meridian-sv-sep{width:1px;height:18px;background:rgba(255,255,255,.12);margin:0 2px}
.meridian-sv[data-layout=bottom] .meridian-sv-bar{padding:10px 8px 6px;gap:4px 8px}
.meridian-sv[data-layout=bottom] .meridian-sv-btn,.meridian-sv[data-layout=bottom] select{height:28px;min-width:28px;padding:0 5px}
.meridian-sv[data-layout=bottom] .meridian-sv-sep,.meridian-sv[data-layout=bottom] .meridian-sv-unit{display:none}
.meridian-sv[data-layout=bottom] .meridian-sv-hist{padding:3px 7px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.meridian-sv select{height:30px;max-width:112px;border:0;border-radius:8px;background:rgba(255,255,255,.07);color:#f2f2f6;font:600 11px system-ui,sans-serif;padding:0 6px;cursor:pointer}
.meridian-sv select:disabled{cursor:default;opacity:.75}
.meridian-sv select option{background:#12151f}
.meridian-sv-view{position:relative;flex:1;min-height:0;background:#0b0d14}
.meridian-sv-status{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);padding:5px 10px;border-radius:8px;background:rgba(18,21,31,.92);font-size:12px;pointer-events:none;opacity:0;transition:opacity .2s}
.meridian-sv-status:not(:empty){opacity:1}
.meridian-sv-handle{position:absolute;z-index:2;background:transparent;touch-action:none}
.meridian-sv[data-layout=side] .meridian-sv-handle{left:0;top:0;bottom:0;width:10px;cursor:col-resize}
.meridian-sv[data-layout=bottom] .meridian-sv-handle{left:0;right:0;top:0;height:8px;cursor:row-resize}
.meridian-sv-handle::after{content:"";position:absolute;border-radius:2px;background:rgba(255,255,255,.28)}
.meridian-sv[data-layout=side] .meridian-sv-handle::after{left:3px;top:50%;width:4px;height:40px;margin-top:-20px}
.meridian-sv[data-layout=bottom] .meridian-sv-handle::after{top:2px;left:50%;height:4px;width:40px;margin-left:-20px}
.meridian-sv-handle:hover::after,.meridian-sv-handle:focus-visible::after{background:#ffcf4a}
.meridian-sv :focus-visible{outline:2px solid #ffcf4a;outline-offset:1px}
.meridian-sv:focus{outline:none}
.meridian-sv-dot{position:absolute;width:0;height:0;pointer-events:none}
.meridian-sv-dot::before{content:"";position:absolute;left:-7px;top:-7px;width:14px;height:14px;border-radius:50%;background:#ffcf4a;border:2px solid #12151f;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.meridian-sv-dot i{position:absolute;left:-10px;top:-26px;width:20px;height:20px;transform-origin:10px 26px;background:radial-gradient(circle at 50% 100%,rgba(255,207,74,.75),rgba(255,207,74,0) 70%);clip-path:polygon(50% 100%,0 0,100% 0)}
@media (prefers-reduced-motion:reduce){.meridian-sv-status{transition:none}}
`;

  function createPanel(opts = {}) {
    const allowed = opts.allowed || (() => true);
    const sv = opts.sv || root.MeridianSV;
    const win = opts.win || (typeof window !== 'undefined' ? window : root);
    const doc = opts.doc || win.document;
    const maps = () => win.google?.maps;
    let state = null;            // {map, host, el, view, pano, listeners, start, origin, marker, opener}
    let split = 50, splitSet = false;
    let keyListener = null;

    function ensureStyle() {
      if (doc.getElementById?.('meridian-sv-style')) return;
      const style = doc.createElement('style');
      style.id = 'meridian-sv-style';
      style.textContent = CSS;
      (doc.head || doc.documentElement).append(style);
    }

    function markup() {
      return `<div class="meridian-sv-bar">
  <div class="meridian-sv-title"><b data-sv-text="title"></b><div class="meridian-sv-sub" data-sv-text="sub"></div></div>
  <div class="meridian-sv-tools" role="toolbar" aria-label="Street View controls">
    <select data-sv="date" aria-label="Coverage date" data-tip="Coverage date at this spot"></select>
    <span class="meridian-sv-sep" aria-hidden="true"></span>
    <button type="button" class="meridian-sv-btn" data-sv="back" data-tip="Back 100 m · 4" aria-label="Back 100 metres" aria-keyshortcuts="4">−100<span class="meridian-sv-unit">&nbsp;m</span></button>
    <button type="button" class="meridian-sv-btn" data-sv="forward" data-tip="Forward 100 m · 3" aria-label="Forward 100 metres" aria-keyshortcuts="3">+100<span class="meridian-sv-unit">&nbsp;m</span></button>
    <span class="meridian-sv-sep" aria-hidden="true"></span>
    <button type="button" class="meridian-sv-btn" data-sv="north" data-tip="Face north · N" aria-label="Face north" aria-keyshortcuts="N">${ICONS.north}</button>
    <button type="button" class="meridian-sv-btn" data-sv="start" data-tip="Back to where you started" aria-label="Back to start">${ICONS.start}</button>
    <span class="meridian-sv-sep" aria-hidden="true"></span>
    <button type="button" class="meridian-sv-btn" data-sv="save" data-tip="Save this view" aria-label="Save this view" aria-pressed="false">${ICONS.save}</button>
    <button type="button" class="meridian-sv-btn" data-sv="shot" data-tip="Copy a 1920×1080 screenshot · Shift-click saves a PNG" aria-label="Copy screenshot">${ICONS.shot}</button>
    <span class="meridian-sv-more">
      <button type="button" class="meridian-sv-btn" data-sv="more" data-tip="More" aria-label="More actions" aria-haspopup="menu" aria-expanded="false">${ICONS.more}</button>
      <span class="meridian-sv-menu" role="menu" hidden>
        <a role="menuitem" data-sv="maps" target="_blank" rel="noopener noreferrer">${ICONS.maps}<span>Open in Google Maps</span></a>
        <button type="button" role="menuitem" data-sv="copy">${ICONS.copy}<span>Copy Google Maps link</span></button>
      </span>
    </span>
    <button type="button" class="meridian-sv-btn" data-sv="full" data-tip="Fullscreen" aria-label="Fullscreen">${ICONS.full}</button>
  </div>
  <button type="button" class="meridian-sv-btn meridian-sv-close" data-sv="close" data-tip="Close · Esc" aria-label="Close Street View" aria-keyshortcuts="Escape">${ICONS.close}</button>
  <div class="meridian-sv-hist" data-sv-text="history"></div>
</div>
<div class="meridian-sv-view"></div>
<div class="meridian-sv-handle" role="separator" tabindex="0" aria-label="Resize Street View" aria-valuemin="25" aria-valuemax="75"></div>
<div class="meridian-sv-status" role="status" aria-live="polite"></div>`;
    }
    const q = sel => state?.el.querySelector(sel);
    const setText = (name, text) => { const n = q(`[data-sv-text="${name}"]`); if (n) n.textContent = text || ''; };

    let statusTimer = null;
    function status(text) {
      const n = q('.meridian-sv-status');
      if (!n) return;
      n.textContent = text;
      clearTimeout(statusTimer);
      if (text) statusTimer = setTimeout(() => { if (n.textContent === text) n.textContent = ''; }, 2500);
    }

    // ---------- layout ----------
    // GeoGuessr's own buttons may float over the map: keep the panel clear of
    // whatever is on top near the map's top and bottom edges.
    function insets(host, side) {
      const r = host.getBoundingClientRect?.();
      if (!r || !doc.elementFromPoint) return {top: 0, bottom: 0};
      const width = side ? r.width * split / 100 : r.width;
      const xs = [r.right - width + 14, r.right - width / 2, r.right - 14];
      const foreign = (x, y) => { const e = doc.elementFromPoint(x, y); return e && !host.contains(e) && !state?.el.contains(e); };
      const band = Math.min(r.height / 3, 160);
      let top = 0, bottom = 0;
      for (let d = 2; d < band; d += 8) {
        if (xs.some(x => foreign(x, r.top + d))) top = d + 8;
        if (xs.some(x => foreign(x, r.bottom - d))) bottom = d + 8;
      }
      return {top: Math.ceil(top), bottom: Math.ceil(bottom)};
    }
    function layout() {
      if (!state) return;
      const {host, el} = state;
      const r = host.getBoundingClientRect();
      const w = r.width, h = r.height;
      const mode = layoutFor(w, h);
      if (!splitSet) split = mode === 'side' ? 50 : 60;
      el.dataset.layout = mode;
      const side = mode === 'side';
      // The panel sits above everything (GeoGuessr's score included), so only
      // the bottom edge, where the next-round buttons are, is kept clear.
      el.style.visibility = 'hidden';
      const {bottom} = insets(host, side);
      el.style.visibility = '';
      const st = el.style;
      const width = side ? Math.round(w * split / 100) : w;
      const height = side ? h - bottom : Math.round((h - bottom) * split / 100);
      st.left = `${Math.round(r.right - width)}px`;
      st.top = `${Math.round(side ? r.top : r.bottom - bottom - height)}px`;
      st.width = `${width}px`;
      st.height = `${height}px`;
      const handle = q('.meridian-sv-handle');
      handle?.setAttribute('aria-orientation', side ? 'vertical' : 'horizontal');
      handle?.setAttribute('aria-valuenow', String(split));
      const ev = maps()?.event;
      if (state.pano && ev?.trigger) ev.trigger(state.pano, 'resize');
    }
    function setSplit(v) {
      const next = clampSplit(v);
      splitSet = true;
      if (next === split) return;
      split = next;
      layout();
    }

    // ---------- the map marker ----------
    function marker(map) {
      const M = maps();
      if (!M?.OverlayView) return null;
      class Dot extends M.OverlayView {
        constructor() { super(); this.div = null; this.pos = null; this.heading = 0; }
        onAdd() {
          this.div = doc.createElement('div');
          this.div.className = 'meridian-sv-dot';
          this.div.innerHTML = '<i></i>';
          this.getPanes?.()?.overlayLayer?.appendChild(this.div);
        }
        draw() {
          const p = this.pos && this.getProjection?.()?.fromLatLngToDivPixel(this.pos);
          if (!p || !this.div) return;
          this.div.style.left = `${p.x}px`;
          this.div.style.top = `${p.y}px`;
          const i = this.div.firstChild;
          if (i?.style) i.style.transform = `rotate(${this.heading}deg)`;
        }
        onRemove() { this.div?.remove(); this.div = null; }
        update(pos, heading) { this.pos = pos; this.heading = heading; this.draw(); }
      }
      const dot = new Dot();
      dot.setMap(map);
      return dot;
    }

    // ---------- panorama ----------
    const pos = () => { const p = state?.pano?.getPosition?.(); return p ? {lat: p.lat(), lng: p.lng()} : null; };
    const pov = () => state?.pano?.getPov?.() || {heading: 0, pitch: 0};
    function view() {
      const p = pos() || {};
      const v = pov();
      return {panoId: state?.pano?.getPano?.(), lat: p.lat, lng: p.lng, heading: v.heading, pitch: v.pitch, zoom: state?.pano?.getZoom?.() ?? 1};
    }
    function syncLink() {
      const a = q('[data-sv="maps"]');
      const url = sv?.mapsUrl?.(view());
      if (a && url) a.setAttribute('href', url);
    }
    function syncMarker() {
      const p = state?.pano?.getPosition?.();
      if (p && state.marker) state.marker.update(p, pov().heading || 0);
    }
    let dateSerial = 0, historySerial = 0;
    async function syncPano() {
      if (!state) return;
      const id = state.pano.getPano?.();
      syncLink();
      syncSaved();
      syncMarker();
      const here = pos();
      const o = state.origin;
      const away = here && o && Number.isFinite(o.lat) ? sv.distance(o, here) : 0;
      const serial = ++dateSerial;
      const info = id ? await sv.byId(id).catch(() => null) : null;
      if (!state || serial !== dateSerial) return;
      const dates = info?.times?.length ? info.times : info?.date ? [{panoId: id, date: info.date}] : [];
      const current = dates.find(d => d.panoId === id)?.date || info?.date;
      const parts = [current ? sv.formatMonth(current) : '', away > 25 ? `${fmt(away)} from ${o.what || 'the pin'}` : ''];
      setText('sub', parts.filter(Boolean).join(' · ') || 'Street View');
      const select = q('[data-sv="date"]');
      if (select) {
        const list = dates.some(d => d.panoId === id) || !current ? dates : [{panoId: id, date: current}, ...dates];
        select.innerHTML = list.length ? list.map(d => `<option value="${esc(d.panoId)}"${d.panoId === id ? ' selected' : ''}>${esc(sv.formatMonth(d.date))}</option>`).join('')
          : '<option value="">Date unknown</option>';
        select.disabled = list.length < 2;
        select.title = list.length < 2 ? 'Only one date here' : `${list.length} dates here`;
      }
    }
    const fmt = m => m < 1000 ? `${Math.round(m)} m` : m < 100000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000).toLocaleString('en-US')} km`;

    function show(target) {
      if (!state || !target?.panoId) return;
      state.pano.setPano(target.panoId);
      if (Number.isFinite(target.heading)) state.pano.setPov({heading: target.heading, pitch: Number(target.pitch) || 0});
      if (Number.isFinite(target.zoom)) state.pano.setZoom(target.zoom);
    }
    let stepping = false;
    async function step(sign) {
      const here = pos();
      if (!here || stepping) return;
      stepping = true;
      const heading = pov().heading || 0;
      const current = state.pano.getPano?.();
      try {
        for (const metres of [100, 200]) {
          const found = await sv.nearest(sv.offset(here, sign * metres, heading), 150);
          if (!state) return;
          if (found && found.panoId !== current) {
            state.pano.setPano(found.panoId);
            return;
          }
        }
        status(sign > 0 ? 'No Street View ahead' : 'No Street View behind');
      } finally { stepping = false; }
    }
    function menu(open) {
      const m = q('.meridian-sv-menu'), b = q('[data-sv="more"]');
      if (!m || !b) return false;
      const was = m.hidden === false;
      m.hidden = !open;
      b.setAttribute('aria-expanded', String(!!open));
      if (open) m.querySelector('[role="menuitem"]')?.focus();
      else if (was && m.contains(doc.activeElement)) b.focus();
      return was;
    }
    // The save button shows whether this panorama is already saved.
    function syncSaved() {
      const b = q('[data-sv="save"]');
      if (!b) return;
      const on = !!opts.isSaved?.(state?.pano?.getPano?.());
      b.classList?.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.innerHTML = on ? ICONS.saved : ICONS.save;
      if (b.dataset) b.dataset.tip = on ? 'Saved · press again to update the view' : 'Save this view';
    }
    function act(action) {
      if (!state) return;
      if (!allowed()) { close(); return; }
      if (action !== 'more') menu(false);
      if (action === 'more') menu(q('.meridian-sv-menu')?.hidden);
      else if (action === 'close') close();
      else if (action === 'forward') step(1);
      else if (action === 'back') step(-1);
      else if (action === 'north') state.pano.setPov({heading: 0, pitch: pov().pitch || 0});
      else if (action === 'start') { show(state.start); status('Back at the start'); }
      else if (action === 'copy') copy();
      else if (action === 'save') save();
      else if (action === 'shot') screenshot(false);
      else if (action === 'shot-save') screenshot(true);
      else if (action === 'full') fullscreen();
    }
    // Saves the view on screen, tagged with where the panel was opened from.
    function save() {
      if (typeof opts.save !== 'function') { status('Saving unavailable'); return; }
      const origin = state.origin || {};
      const tag = origin.what === 'the answer' ? 'answer' : origin.what === 'your guess' ? 'guess' : 'explored';
      const loc = state.pano.getLocation?.() || {};
      const count = opts.save({...view(), countryCode: origin.country || null, place: loc.description || loc.shortDescription || null, tags: [tag]});
      status(Number.isFinite(count) ? `Saved · ${count} in your list` : 'Save failed');
      syncSaved();
    }
    async function copy() {
      const url = sv.mapsUrl(view());
      try { await win.navigator.clipboard.writeText(url); status('Link copied'); }
      catch { status('Copy failed: use the Maps button'); }
    }
    // Street View draws with WebGL. Its pixels can only be read back when the
    // context keeps its drawing buffer, which keepPixels asks for while the
    // panel is open (see the getContext wrapper below).
    // A screenshot is a 1920×1080 photo of the current view, whatever the
    // panel's size: a second panorama renders it off screen, then goes away.
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    function toPng(canvas) {
      const out = doc.createElement('canvas');
      out.width = SHOT.width;
      out.height = SHOT.height;
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      return new Promise((resolve, reject) => out.toBlob(b => b ? resolve(b) : reject(new Error('empty')), 'image/png'));
    }
    // Wait until the picture stops changing (tiles loaded), at most 8 s.
    async function drawn(box) {
      const probe = doc.createElement('canvas');
      probe.width = 48; probe.height = 27;
      const ctx = probe.getContext('2d', {willReadFrequently: true});
      let last = '', same = 0;
      for (let t = 0; t < 8000; t += 250) {
        await sleep(250);
        const c = [...box.querySelectorAll('canvas')].find(c => c.width >= 100);
        if (!c) continue;
        ctx.clearRect(0, 0, 48, 27);
        ctx.drawImage(c, 0, 0, 48, 27);
        const px = ctx.getImageData(0, 0, 48, 27).data;
        const key = px.join(',');
        const blank = !px.some((v, i) => i % 4 !== 3 && v);
        same = key === last && !blank && t >= 750 ? same + 1 : 0;
        last = key;
        if (same >= 2) return c;
      }
      const c = [...box.querySelectorAll('canvas')].find(c => c.width >= 100);
      if (!c) throw new Error('no picture');
      return c;
    }
    async function photo() {
      const M = maps();
      const v = view();
      if (!M?.StreetViewPanorama || !v.panoId) throw new Error('no panorama');
      const dpr = win.devicePixelRatio || 1;
      const box = doc.createElement('div');
      box.className = 'meridian-sv-shot';
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = `position:fixed;left:0;top:0;width:${SHOT.width / dpr}px;height:${SHOT.height / dpr}px;transform:translateX(-300vw);pointer-events:none`;
      (doc.body || doc.documentElement).appendChild(box);
      let pano = null;
      try {
        pano = new M.StreetViewPanorama(box, {
          pano: v.panoId, pov: {heading: Number(v.heading) || 0, pitch: Number(v.pitch) || 0}, zoom: Number(v.zoom) || 0,
          visible: true, disableDefaultUI: true, showRoadLabels: false, clickToGo: false, linksControl: false,
          motionTracking: false, motionTrackingControl: false, scrollwheel: false
        });
        return await toPng(await drawn(box));
      } finally {
        try { pano?.setVisible?.(false); } catch {}
        box.remove();
      }
    }
    function screenshot(save) {
      if (!state) return;
      status('Taking screenshot…');
      let blob;
      try { blob = photo(); } catch { blob = Promise.reject(new Error('unavailable')); }
      blob.catch?.(() => {});
      if (save) {
        blob.then(b => {
          const a = doc.createElement('a');
          a.href = win.URL.createObjectURL(b);
          a.download = 'street-view.png';
          a.click();
          setTimeout(() => win.URL.revokeObjectURL(a.href), 1000);
          status('Screenshot saved · 1920×1080');
        }, () => status('Screenshot failed'));
        return;
      }
      // Hand the clipboard a promise so the click still counts as the user's.
      try {
        win.navigator.clipboard.write([new win.ClipboardItem({'image/png': blob})])
          .then(() => status('Screenshot copied · 1920×1080'), () => status('Copy failed: Shift-click saves it instead'));
      } catch { status('Copy failed: Shift-click saves it instead'); }
    }
    function fullscreen() {
      const el = state.el;
      if (doc.fullscreenElement === el) doc.exitFullscreen?.();
      else el.requestFullscreen?.().catch?.(() => status('Fullscreen unavailable'));
    }

    function onKey(event) {
      const action = keyAction(event, !!state);
      if (!action) return;
      if (!allowed()) { close(); return; }
      if (action === 'close' && doc.fullscreenElement === state.el) return; // the browser leaves fullscreen first
      if (action === 'close' && menu(false)) { event.preventDefault(); event.stopPropagation(); return; }
      event.preventDefault();
      event.stopPropagation();
      act(action);
    }

    function build(host) {
      ensureStyle();
      const el = doc.createElement('section');
      el.className = 'meridian-sv';
      el.setAttribute('aria-label', 'Street View');
      el.tabIndex = -1;
      el.innerHTML = markup();
      tips = root.MeridianTips?.attach(el) || null;
      const stop = e => e.stopPropagation();
      for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown', 'wheel', 'contextmenu', 'touchstart', 'keydown']) {
        el.addEventListener(type, stop, {passive: type === 'wheel' || type === 'touchstart'});
      }
      el.addEventListener('click', e => {
        const t = e.target?.closest?.('[data-sv]');
        if (!t || t.dataset.sv === 'maps') { menu(false); return; }
        if (t.dataset.sv === 'date') return;
        act(t.dataset.sv === 'shot' && e.shiftKey ? 'shot-save' : t.dataset.sv);
      });
      el.addEventListener('change', e => {
        if (e.target?.dataset?.sv !== 'date' || !e.target.value || !state) return;
        if (!allowed()) { close(); return; }
        state.pano.setPano(e.target.value);
      });
      const handle = el.querySelector('.meridian-sv-handle');
      handle?.addEventListener('pointerdown', e => {
        e.preventDefault();
        handle.setPointerCapture?.(e.pointerId);
        const move = ev => {
          const r = host.getBoundingClientRect();
          setSplit(el.dataset.layout === 'side' ? (r.right - ev.clientX) / r.width * 100 : (r.bottom - ev.clientY) / r.height * 100);
        };
        const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      });
      handle?.addEventListener('keydown', e => {
        const grow = el.dataset.layout === 'side' ? {ArrowLeft: 5, ArrowRight: -5} : {ArrowUp: 5, ArrowDown: -5};
        const next = e.key in grow ? split + grow[e.key] : e.key === 'Home' ? 25 : e.key === 'End' ? 75 : null;
        if (next == null) return;
        e.preventDefault();
        setSplit(next);
      });
      return el;
    }

    // origin: {lat, lng, label, what, history?: Promise<string|null>}
    function open(map, pano, origin = {}) {
      if (!pano?.panoId || !allowed()) return false;
      const M = maps();
      const host = map?.getDiv?.();
      if (!host || !M?.StreetViewPanorama) return false;
      if (state && state.map !== map) close();
      if (!state) {
        const el = build(host);
        keepPixels = true;
        (doc.body || doc.documentElement).appendChild(el);
        const panorama = new M.StreetViewPanorama(el.querySelector('.meridian-sv-view'), {
          pano: pano.panoId, pov: {heading: Number(pano.heading) || 0, pitch: Number(pano.pitch) || 0}, zoom: Number.isFinite(pano.zoom) ? pano.zoom : 0,
          visible: true, addressControl: false, fullscreenControl: false, enableCloseButton: false,
          motionTracking: false, motionTrackingControl: false, showRoadLabels: false, linksControl: true, panControl: false, zoomControl: true
        });
        state = {map, host, el, pano: panorama, listeners: [], marker: marker(map), opener: doc.activeElement};
        for (const [name, fn] of [['pano_changed', syncPano], ['pov_changed', () => { syncLink(); syncMarker(); }], ['position_changed', syncMarker]]) {
          const l = panorama.addListener?.(name, fn);
          if (l) state.listeners.push(l);
        }
        const relayout = () => win.requestAnimationFrame?.(layout) ?? layout();
        win.addEventListener('resize', relayout);
        win.addEventListener('scroll', relayout, true);
        state.relayout = relayout;
        keyListener = onKey;
        win.addEventListener('keydown', keyListener, true);
        const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => layout()) : null;
        ro?.observe(host);
        state.resize = ro;
        layout();
        el.focus?.({preventScroll: true});
        opts.onChange?.(true);
      } else show(pano);
      state.start = pano;
      state.origin = origin;
      setText('title', origin.label || 'Street View');
      setText('history', '');
      const serial = ++historySerial;
      Promise.resolve(origin.history).then(text => { if (state && serial === historySerial && text) setText('history', text); }).catch(() => {});
      syncPano();
      return true;
    }

    let tips = null;
    function close() {
      if (!state) return;
      tips?.hide();
      const s = state;
      state = null;
      if (keyListener) win.removeEventListener('keydown', keyListener, true);
      if (s.relayout) { win.removeEventListener('resize', s.relayout); win.removeEventListener('scroll', s.relayout, true); }
      keepPixels = false;
      keyListener = null;
      try {
        if (doc.fullscreenElement === s.el) doc.exitFullscreen?.();
        for (const l of s.listeners) l.remove?.();
        s.resize?.disconnect();
        s.marker?.setMap(null);
        s.pano.setVisible?.(false);
      } catch {}
      s.el.remove();
      if (s.opener?.isConnected && s.opener !== doc.body) s.opener.focus?.({preventScroll: true});
      opts.onChange?.(false);
    }

    return {open, close, isOpen: () => !!state, get map() { return state?.map || null; }, layout,
      get split() { return split; }, setSplit};
  }

  const api = {createPanel, keyAction, clampSplit, layoutFor, SHOT};
  root.MeridianPanel = api;
  root.createPanel = createPanel;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

(function (root) {
  'use strict';
  // Pin peeks: our own OverlayView hit targets at each round's answer and
  // guess (from the RoundSet, never GeoGuessr's pin DOM). Hover or focus shows
  // a card; a click opens the Street View panel.

  const finite = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const fmt = m => !Number.isFinite(m) ? '' : m < 1000 ? `${Math.round(m)} m` : m < 100000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000).toLocaleString('en-US')} km`;

  // On a summary all rounds, on a round result the current round.
  function peekTargets(roundSet) {
    const rounds = roundSet?.rounds || [];
    const shown = roundSet?.current == null ? rounds : rounds.filter((r, i) => i === roundSet.current);
    const many = rounds.length > 1;
    const out = [];
    for (const r of shown) {
      const prefix = many ? `Round ${r.n} · ` : '';
      if (finite(r.answer)) out.push({kind: 'answer', round: r, point: r.answer, label: prefix + 'Answer'});
      if (finite(r.guess)) out.push({kind: 'guess', round: r, point: r.guess, label: prefix + 'Your guess'});
    }
    return out;
  }

  const CSS = `
.meridian-peek{position:absolute;width:34px;height:34px;margin:-21px 0 0 -17px;padding:0;border:0;border-radius:50%;background:transparent;cursor:pointer;z-index:5}
.meridian-peek:hover,.meridian-peek:focus-visible{box-shadow:0 0 0 2px rgba(255,207,74,.95),0 0 0 6px rgba(255,207,74,.25)}
.meridian-peek:focus-visible{outline:none}
.meridian-peek-card{position:absolute;z-index:10;width:240px;padding:0 0 9px;border-radius:12px;overflow:hidden;background:rgba(18,21,31,.96);color:#f2f2f6;font:500 12px/1.4 system-ui,-apple-system,sans-serif;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 8px 24px rgba(0,0,0,.4);pointer-events:none;transform:translate(-50%,calc(-100% - 26px))}
.meridian-peek-card.below{transform:translate(-50%,22px)}
.meridian-peek-card img{display:block;width:240px;height:120px;object-fit:cover;background:#0b0d14}
.meridian-peek-card b{display:block;padding:8px 12px 0;font-weight:650;font-size:13px}
.meridian-peek-card p{margin:2px 12px 0;color:#c9ccd8}
.meridian-peek-card .meridian-peek-hist{margin-top:6px;padding:5px 8px;border-radius:7px;background:rgba(255,207,74,.08);border:1px solid rgba(255,207,74,.18);color:#e5e6ee;font-size:11px}
.meridian-peek-card .meridian-peek-hint{margin-top:6px;color:#ffcf4a;font-size:11px;font-weight:600}
`;

  function createPinPeek(opts = {}) {
    const sv = opts.sv || root.MeridianSV;
    const win = opts.win || (typeof window !== 'undefined' ? window : root);
    const doc = opts.doc || win.document;
    const allowed = opts.allowed || (() => true);
    const layers = new Map(); // map -> {overlay, key}

    function ensureStyle() {
      if (doc.getElementById?.('meridian-peek-style')) return;
      const style = doc.createElement('style');
      style.id = 'meridian-peek-style';
      style.textContent = CSS;
      (doc.head || doc.documentElement).append(style);
    }

    // The panorama a target opens: the answer's own pano and view when known.
    async function resolve(t) {
      const a = t.point;
      if (t.kind === 'answer' && a.panoId) {
        const p = await sv.byId(a.panoId).catch(() => null);
        if (p) return {...p, heading: Number.isFinite(a.heading) ? a.heading : p.heading, pitch: Number(a.pitch) || 0,
          zoom: Number.isFinite(a.zoom) ? a.zoom : 0, distance: 0};
      }
      return sv.nearest(a);
    }
    function origin(t) {
      const history = t.kind === 'answer' && opts.history ? opts.history(t.point) : null;
      return {lat: t.point.lat, lng: t.point.lng, label: t.label, what: t.kind === 'answer' ? 'the answer' : 'your guess', history,
        country: t.kind === 'answer' ? t.round.answer?.country || null : null};
    }

    function cardHtml(t, pano, history) {
      const lines = [];
      const r = t.round;
      if (t.kind === 'answer') {
        const bits = [Number.isFinite(r.score) ? `${Math.round(r.score).toLocaleString('en-US')} pts` : '', Number.isFinite(r.distance) ? `guess ${fmt(r.distance)} away` : ''];
        if (bits.some(Boolean)) lines.push(bits.filter(Boolean).join(' · '));
      }
      if (pano === undefined) lines.push('Looking for Street View…');
      else if (!pano) lines.push('No Street View within 250 km');
      else {
        const date = sv.formatMonth(pano.date);
        const where = t.kind === 'guess' ? (pano.distance < 25 ? 'On coverage' : `Nearest coverage ${fmt(pano.distance)} away`) : (pano.distance > 25 ? `Street View ${fmt(pano.distance)} away` : '');
        const text = [where, date].filter(Boolean).join(' · ');
        if (text) lines.push(text);
      }
      const thumb = pano && sv.thumbUrl(pano);
      return `${thumb ? `<img alt="" src="${esc(thumb)}">` : ''}<b>${esc(t.label)}</b>${lines.map(l => `<p>${esc(l)}</p>`).join('')}${
        history ? `<p class="meridian-peek-hist">${esc(history)}</p>` : ''}${pano ? '<p class="meridian-peek-hint">Click to open Street View</p>' : ''}`;
    }

    function overlayFor(map) {
      const M = win.google?.maps;
      if (!M?.OverlayView) return null;
      class Peeks extends M.OverlayView {
        constructor() { super(); this.targets = []; this.nodes = []; this.card = null; this.hover = null; }
        onAdd() {
          const panes = this.getPanes?.() || {};
          this.card = doc.createElement('div');
          this.card.className = 'meridian-peek-card';
          this.card.setAttribute('role', 'tooltip');
          this.card.hidden = true;
          (panes.floatPane || panes.overlayMouseTarget)?.appendChild(this.card);
          this.pane = panes.overlayMouseTarget || panes.floatPane;
          this.render();
        }
        // Not named set(): OverlayView is an MVCObject, whose setMap() calls
        // this.set('map', map). Overriding set() meant the overlay never joined
        // the map, so on real Google Maps no targets were ever drawn.
        setTargets(targets) { this.targets = targets; if (this.pane) this.render(); }
        render() {
          for (const n of this.nodes) n.remove();
          this.nodes = this.targets.map((t, i) => {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'meridian-peek';
            b.dataset.peek = String(i);
            b.setAttribute('aria-label', `${t.label}: open Street View`);
            b.setAttribute('aria-describedby', 'meridian-peek-card');
            M.OverlayView.preventMapHitsAndGesturesFrom?.(b);
            b.addEventListener('mouseenter', () => this.showCard(i));
            b.addEventListener('focus', () => this.showCard(i));
            b.addEventListener('mouseleave', () => this.hideCard(i));
            b.addEventListener('blur', () => this.hideCard(i));
            b.addEventListener('keydown', e => e.stopPropagation());
            b.addEventListener('click', e => { e.stopPropagation(); e.preventDefault?.(); this.openAt(i); });
            this.pane.appendChild(b);
            return b;
          });
          this.draw();
        }
        draw() {
          const proj = this.getProjection?.();
          if (!proj) return;
          this.targets.forEach((t, i) => {
            const p = proj.fromLatLngToDivPixel(new M.LatLng(t.point.lat, t.point.lng));
            const n = this.nodes[i];
            if (p && n) { n.style.left = `${p.x}px`; n.style.top = `${p.y}px`; }
          });
          if (this.hover != null) this.place(this.hover);
        }
        place(i) {
          const proj = this.getProjection?.();
          const t = this.targets[i];
          if (!proj || !t || !this.card) return;
          const ll = new M.LatLng(t.point.lat, t.point.lng);
          const p = proj.fromLatLngToDivPixel(ll);
          const c = proj.fromLatLngToContainerPixel?.(ll) || p;
          const div = map.getDiv?.();
          const width = div?.clientWidth || 1000;
          const shift = Math.max(128 - c.x, Math.min(0, width - 128 - c.x));
          this.card.classList.toggle('below', c.y < 230);
          this.card.style.left = `${p.x + shift}px`;
          this.card.style.top = `${p.y}px`;
        }
        async showCard(i) {
          if (!allowed()) return;
          const t = this.targets[i];
          this.hover = i;
          this.card.id = 'meridian-peek-card';
          this.card.hidden = false;
          this.card.innerHTML = cardHtml(t, undefined);
          this.place(i);
          const [pano, history] = await Promise.all([resolve(t).catch(() => null),
            t.kind === 'answer' && opts.history ? Promise.resolve(opts.history(t.point)).catch(() => null) : null]);
          if (this.hover !== i || !this.card) return;
          this.card.innerHTML = cardHtml(t, pano, history);
          const img = this.card.querySelector('img');
          img?.addEventListener('error', () => img.remove());
        }
        hideCard(i) {
          if (this.hover !== i || !this.card) return;
          this.hover = null;
          this.card.hidden = true;
        }
        async openAt(i) {
          const t = this.targets[i];
          if (!t || !allowed()) return;
          const pano = await resolve(t).catch(() => null);
          if (!allowed() || !layers.has(map)) return;
          if (!pano) { if (this.card) { this.hover = i; this.card.hidden = false; this.card.innerHTML = cardHtml(t, null); this.place(i); } return; }
          this.hideCard(i);
          opts.open?.(map, pano, origin(t));
        }
        onRemove() {
          for (const n of this.nodes) n.remove();
          this.nodes = [];
          this.card?.remove();
          this.card = null;
          this.pane = null;
        }
      }
      const overlay = new Peeks();
      overlay.setMap(map);
      return overlay;
    }

    // GeoGuessr draws its pins above every map pane, so on the real page its
    // pin gets the pointer first (and opens Google Maps in a new tab). Pointer
    // events on one of our targets go to the target instead: caught on the
    // window before the page sees them. Ctrl, Cmd or Shift keeps GeoGuessr's
    // own click; our toolbar, card and panel are never taken over.
    // GeoGuessr's pin may live outside the map element and is drawn above
    // its point (a flag or avatar on a stem), so the zone covers the whole
    // pin graphic: 22 px either side, from 56 px above the point to 12 below.
    // When two pins overlap, the one whose point is closest wins.
    const ZONE = {x: 22, up: 56, down: 12}, POINT_Y = 21; // our target's point sits 21 px below its top
    let hovered = null;
    function hit(e) {
      if (!layers.size || !Number.isFinite(e.clientX) || !allowed()) return null;
      const top = doc.elementFromPoint?.(e.clientX, e.clientY);
      if (!top || top.closest?.('.meridian-peek, .meridian-layers, .meridian-peek-card, .meridian-sv')) return null;
      let best = null, bestD = Infinity;
      for (const [map, layer] of layers) {
        const box = map.getDiv?.()?.getBoundingClientRect?.();
        if (!box || e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) continue;
        for (const n of layer.overlay.nodes) {
          const r = n.getBoundingClientRect();
          if (!r.width) continue;
          const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + POINT_Y);
          if (Math.abs(dx) > ZONE.x || dy < -ZONE.up || dy > ZONE.down) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) { best = n; bestD = d; }
        }
      }
      return best;
    }
    if (win.addEventListener && !win.meridianPeekPointer) {
      win.meridianPeekPointer = true;
      win.addEventListener('mousemove', e => {
        const n = hit(e);
        if (n === hovered) return;
        hovered?.dispatchEvent(new win.MouseEvent('mouseleave'));
        hovered = n;
        n?.dispatchEvent(new win.MouseEvent('mouseenter'));
      }, true);
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        win.addEventListener(type, e => {
          if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const n = hit(e);
          if (!n) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (type === 'click') n.click();
        }, true);
      }
    }

    // Show the targets for this RoundSet on this map (or none).
    function show(map, roundSet) {
      const targets = allowed() ? peekTargets(roundSet) : [];
      const key = JSON.stringify(targets.map(t => [t.kind, t.round.n, t.point.lat, t.point.lng]));
      let layer = layers.get(map);
      if (!targets.length) { clear(map); return 0; }
      if (layer?.key === key) return targets.length;
      ensureStyle();
      if (!layer) {
        const overlay = overlayFor(map);
        if (!overlay) return 0;
        layer = {overlay};
        layers.set(map, layer);
      }
      layer.key = key;
      layer.overlay.setTargets(targets);
      return targets.length;
    }
    function clear(map) {
      const layer = layers.get(map);
      if (!layer) return;
      layers.delete(map);
      try { layer.overlay.setMap(null); } catch {}
    }
    return {show, clear, origin};
  }

  const api = {createPinPeek, peekTargets};
  root.MeridianPinPeek = api;
  root.createPinPeek = createPinPeek;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

(function (root) {
  'use strict';
  // The round chooser on summaries (1–5, All) and the "your history" line.
  // Uses only our own RoundSet; GeoGuessr's pins and result list stay as they are.

  const finite = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
  const pointsOf = round => [round?.answer, round?.guess].filter(finite).map(p => ({lat: p.lat, lng: p.lng}));

  // Rounds worth choosing: at least one point on the map.
  const choosable = roundSet => (roundSet?.rounds || []).filter(r => pointsOf(r).length);
  // The chooser shows on summaries with more than one round.
  const showChooser = roundSet => !!roundSet && roundSet.current == null && choosable(roundSet).length > 1;

  // n: a round number, or 'all'.
  function focusPoints(roundSet, n) {
    const rounds = n === 'all' ? choosable(roundSet) : choosable(roundSet).filter(r => r.n === n);
    return rounds.flatMap(pointsOf);
  }

  function chooserHtml(roundSet, selected) {
    if (!showChooser(roundSet)) return '';
    const items = choosable(roundSet).map(r => [r.n, String(r.n), `Round ${r.n}`]);
    items.push(['all', 'All', 'All rounds']);
    return `<div class="meridian-layers-rounds" role="group" aria-label="Focus the map on a round">${items.map(([n, text, label]) =>
      `<button type="button" data-round="${n}" aria-pressed="${selected === n}" aria-label="${label}" title="${label}">${text}</button>`).join('')}</div>`;
  }

  // Fit the map to a round's guess and answer, through the page's own map.
  function focus(map, roundSet, n, maps = root.google?.maps) {
    const points = focusPoints(roundSet, n);
    if (!points.length || !map) return false;
    if (points.length === 1 || !maps?.LatLngBounds) {
      map.panTo?.(points[0]);
      if ((map.getZoom?.() ?? 0) < 12) map.setZoom?.(12);
      return true;
    }
    const bounds = new maps.LatLngBounds();
    for (const p of points) bounds.extend(p);
    map.fitBounds(bounds, {top: 70, right: 50, bottom: 70, left: 50});
    return true;
  }

  // "14 of your rounds within 300 km · avg 2,914 · right country 64% · often guessed: BR 6, AR 3"
  function historyText(near, radiusKm = 300) {
    if (!near || !Number.isFinite(near.count)) return '';
    if (near.count === 0) return `None of your rounds within ${radiusKm} km`;
    const n = v => Math.round(v).toLocaleString('en-US');
    const parts = [`${n(near.count)} of your rounds within ${radiusKm} km`];
    if (Number.isFinite(near.avgScore)) parts.push(`avg ${n(near.avgScore)}`);
    if (Number.isFinite(near.rightCountryPct)) parts.push(`right country ${n(near.rightCountryPct)}%`);
    const top = (near.topGuessed || []).filter(t => /^[A-Za-z]{2}(-[A-Za-z0-9]+)?$/.test(String(t?.code)) && Number.isFinite(t.n)).slice(0, 3);
    if (top.length) parts.push('often guessed: ' + top.map(t => `${String(t.code).toUpperCase()} ${t.n}`).join(', '));
    return parts.join(' · ');
  }

  const api = {focusPoints, chooserHtml, focus, historyText, showChooser, choosable};
  root.MeridianRoundFocus = api;
  root.createRoundFocus = () => api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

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

})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window, {});
