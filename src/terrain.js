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
