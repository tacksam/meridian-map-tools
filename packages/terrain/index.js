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
