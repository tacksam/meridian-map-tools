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
