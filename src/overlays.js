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
