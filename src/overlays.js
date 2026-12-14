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
