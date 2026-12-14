const test = require('node:test');
const assert = require('node:assert/strict');
const {createOverlay, removeOverlay} = require('../src/overlays');
const createMapStyle = require('../src/map-style');

// In the bundle these are siblings in one scope; in Node they are globals.
Object.assign(globalThis, {createOverlay, removeOverlay});

const layers = [];
class CoverageLayer {
  constructor() { this.map = null; layers.push(this); }
  setMap(map) { this.map = map; }
}
globalThis.window = {google: {maps: {
  Size: class { constructor(w, h) { Object.assign(this, {w, h}); } },
  StreetViewCoverageLayer: CoverageLayer,
  RenderingType: {VECTOR: 'VECTOR', RASTER: 'RASTER'}
}}};

function mvcArray(items = []) {
  return {
    items,
    getLength() { return items.length; },
    getAt(i) { return items[i]; },
    removeAt(i) { items.splice(i, 1); },
    push(item) { items.push(item); },
    insertAt(i, item) { items.splice(i, 0, item); }
  };
}

// The parts of google.maps.Map that map-style uses.
class FakeMap {
  constructor({type = 'roadmap', rendering, refuse = [], images = false} = {}) {
    Object.assign(this, {type, rendering, refuse, sets: [], handlers: new Map()});
    this.overlayMapTypes = mvcArray();
    const attrs = new Map(), props = new Map();
    this.div = {
      attrs, props,
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: k => attrs.delete(k),
      style: {setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k)},
      querySelector: () => images ? {} : null
    };
  }
  getMapTypeId() { return this.type; }
  setMapTypeId(id) {
    this.sets.push(id);
    if (this.refuse.includes(id)) return;
    this.type = id;
    this.trigger('maptypeid_changed');
  }
  getRenderingType() { return this.rendering; }
  getDiv() { return this.div; }
  getZoom() { return this.zoom ?? 8; }
  addListener(name, fn) {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set());
    this.handlers.get(name).add(fn);
    return {remove: () => this.handlers.get(name).delete(fn)};
  }
  trigger(name) { for (const fn of [...this.handlers.get(name) || []]) fn(); }
  get listenerCount() { return [...this.handlers.values()].reduce((n, set) => n + set.size, 0); }
  get overlays() { return this.overlayMapTypes.items.map(type => type.name); }
}

const terrain = {paintRelief: async () => {}, paintRugged: async () => {}};
function setup(t, options) {
  if (!t.timersOn) { t.mock.timers.enable({apis: ['setTimeout']}); t.timersOn = true; }
  layers.length = 0;
  return {map: new FakeMap(options), entry: {}, style: createMapStyle({}, terrain)};
}

test('road, satellite and terrain use Google types and the original type comes back', t => {
  const {map, entry, style} = setup(t, {type: 'roadmap'});
  style.setType(map, entry, 'terrain');
  assert.equal(map.type, 'terrain');
  assert.equal(entry.style.originalType, 'roadmap');
  assert.equal(entry.style.type, 'terrain');
  map.trigger('idle');
  t.mock.timers.tick(5000);
  assert.equal(entry.style.relief, false);
  assert.deepEqual(map.overlays, []);
  style.setType(map, entry, 'satellite');
  assert.equal(map.type, 'hybrid');
  style.setType(map, entry, 'road');
  assert.equal(map.type, 'roadmap');
  style.setType(map, entry, 'satellite');
  assert.equal(entry.style.originalType, 'roadmap');
  style.release(map, entry);
  assert.equal(map.type, 'roadmap');
  assert.equal(entry.style, undefined);
  assert.equal(map.listenerCount, 0);
  assert.throws(() => style.setType(map, entry, 'moon'), RangeError);
});

test('a page that keeps its own type is left alone on release', t => {
  const {map, entry, style} = setup(t, {type: 'roadmap'});
  style.setType(map, entry, 'road');
  assert.deepEqual(map.sets, []);
  style.release(map, entry);
  assert.deepEqual(map.sets, []);
});

test('terrain falls back to relief when the type is refused, reverted or lost by idle', t => {
  // Refused outright.
  let {map, entry, style} = setup(t, {refuse: ['terrain']});
  style.setType(map, entry, 'terrain');
  assert.equal(entry.style.relief, true);
  assert.deepEqual(map.overlays, ['meridian-relief']);

  // The page sets its own type back.
  ({map, entry, style} = setup(t));
  style.setType(map, entry, 'terrain');
  assert.equal(entry.style.relief, false);
  map.type = 'roadmap';
  map.trigger('maptypeid_changed');
  assert.equal(entry.style.relief, true);

  // Lost quietly: noticed when the map is idle.
  ({map, entry, style} = setup(t));
  style.setType(map, entry, 'terrain');
  map.type = 'roadmap';
  map.trigger('idle');
  assert.equal(entry.style.relief, true);

  // No idle event at all: the timer checks.
  ({map, entry, style} = setup(t));
  style.setType(map, entry, 'terrain');
  map.type = 'roadmap';
  t.mock.timers.tick(2500);
  assert.equal(entry.style.relief, true);
  assert.equal(map.overlays.length, 1);
  // Leaving terrain removes the relief.
  style.setType(map, entry, 'road');
  assert.equal(entry.style.relief, false);
  assert.deepEqual(map.overlays, []);
});

test('vector maps go straight to relief over the road map', t => {
  const {map, entry, style} = setup(t, {type: 'hybrid', rendering: 'VECTOR'});
  style.setType(map, entry, 'terrain');
  assert.equal(map.type, 'roadmap');
  assert.ok(!map.sets.includes('terrain'));
  assert.equal(entry.style.relief, true);
  // Relief goes under foreign overlays.
  map.overlayMapTypes.push({name: 'foreign'});
  style.setType(map, entry, 'road');
  style.setType(map, entry, 'terrain');
  assert.deepEqual(map.overlays, ['meridian-relief', 'foreign']);
  style.release(map, entry);
  assert.equal(map.type, 'hybrid');
  assert.deepEqual(map.overlays, ['foreign']);
});

test('coverage uses the official layer, with opacity and colour on its tiles', t => {
  const {map, entry, style} = setup(t, {images: true});
  assert.equal(style.setCoverage(map, entry, true, 0.05), true);
  assert.equal(layers.length, 1);
  assert.equal(layers[0].map, map);
  assert.equal(entry.style.coverageOpacity, 0.05);
  assert.equal(map.div.props.get('--meridian-coverage-opacity'), '0.05');
  assert.ok(map.div.attrs.has('data-meridian-coverage'));
  map.trigger('idle');
  assert.equal(entry.style.coverageFixed, false);
  style.setCoverage(map, entry, true, 0.6, 0, true);
  assert.equal(layers.length, 1);
  assert.equal(map.div.props.get('--meridian-coverage-opacity'), '0.6');
  assert.ok(map.div.attrs.has('data-meridian-coverage-vivid'));
  style.setCoverage(map, entry, true, 0, 0, false);
  assert.equal(map.div.props.get('--meridian-coverage-opacity'), '0');
  assert.ok(!map.div.attrs.has('data-meridian-coverage-vivid'));
  style.setCoverage(map, entry, false);
  assert.equal(layers[0].map, null);
  assert.equal(entry.style.coverage, false);
  assert.equal(map.div.attrs.size + map.div.props.size, 0);
  assert.equal(map.listenerCount, 0);

  // Zoomed far out the layer is off the map until the zoom comes back.
  style.setCoverage(map, entry, true, 1, 5);
  const layer = layers[layers.length - 1];
  map.zoom = 3; map.trigger('zoom_changed');
  assert.equal(layer.map, null);
  assert.equal(entry.style.coverageHidden, true);
  map.zoom = 6; map.trigger('zoom_changed');
  assert.equal(layer.map, map);
  assert.equal(entry.style.coverageHidden, false);
  // A higher cut-off from settings applies at once.
  style.setCoverage(map, entry, true, 1, 8);
  assert.equal(layer.map, null);
  assert.equal(entry.style.coverageHidden, true);
  style.setCoverage(map, entry, true, 1, 0);
  assert.equal(layer.map, map);
  style.setCoverage(map, entry, false);
  assert.equal(map.listenerCount, 0);

  // Vector maps load coverage as <img> tiles too: the strength reaches them.
  const vector = setup(t, {rendering: 'VECTOR', images: true});
  vector.style.setCoverage(vector.map, vector.entry, true, 0.5);
  assert.ok(vector.map.div.attrs.has('data-meridian-coverage'));
  assert.equal(vector.map.div.props.get('--meridian-coverage-opacity'), '0.5');
  vector.map.trigger('idle');
  assert.equal(vector.entry.style.coverageFixed, false);

  // No images found after loading: fixed too.
  const plain = setup(t);
  plain.style.setCoverage(plain.map, plain.entry, true, 0.5);
  plain.map.trigger('idle');
  assert.equal(plain.entry.style.coverageFixed, true);

  // Without the layer class nothing happens.
  const saved = window.google.maps.StreetViewCoverageLayer;
  t.after(() => { window.google.maps.StreetViewCoverageLayer = saved; });
  delete window.google.maps.StreetViewCoverageLayer;
  const none = setup(t);
  assert.equal(none.style.setCoverage(none.map, none.entry, true, 1), false);
  assert.equal(none.entry.style.coverage, false);
});

test('ruggedness is an overlay with its own opacity, on top of foreign layers', t => {
  const {map, entry, style} = setup(t);
  map.overlayMapTypes.push({name: 'foreign'});
  style.setRugged(map, entry, true, 0.5);
  assert.deepEqual(map.overlays, ['foreign', 'meridian-rugged']);
  const overlay = map.overlayMapTypes.getAt(1);
  style.setRugged(map, entry, true, 0.9);
  assert.equal(map.overlayMapTypes.getAt(1), overlay);
  assert.equal(entry.style.rugged, true);
  style.setRugged(map, entry, false);
  assert.deepEqual(map.overlays, ['foreign']);
  assert.equal(entry.style.rugged, false);
});

test('release removes every layer, listener and pending check', t => {
  const {map, entry, style} = setup(t, {type: 'satellite', images: true});
  map.overlayMapTypes.push({name: 'foreign'});
  style.setType(map, entry, 'terrain');
  style.setRugged(map, entry, true);
  style.setCoverage(map, entry, true, 0.5);
  map.type = 'roadmap';
  map.trigger('maptypeid_changed');
  map.type = 'terrain';
  assert.equal(map.overlays.length, 3);
  style.release(map, entry);
  assert.equal(map.type, 'satellite');
  assert.deepEqual(map.overlays, ['foreign']);
  assert.equal(layers[0].map, null);
  assert.equal(map.listenerCount, 0);
  assert.equal(map.div.attrs.size + map.div.props.size, 0);
  assert.equal(entry.style, undefined);
  // A late check finds nothing to do.
  map.type = 'roadmap';
  t.mock.timers.tick(5000);
  assert.deepEqual(map.overlays, ['foreign']);
  // Released twice, or never used: harmless.
  style.release(map, entry);
  style.release(map, {});
});

test('labels and the style cycle', () => {
  const style = createMapStyle({}, terrain);
  assert.deepEqual(style.types.map(style.label), ['Road', 'Satellite', 'Terrain']);
  assert.equal(style.label('nope'), '');
  assert.equal(style.next('road'), 'satellite');
  assert.equal(style.next('terrain'), 'road');
  assert.equal(style.styleOf('hybrid'), 'satellite');
  assert.equal(style.styleOf('terrain'), 'terrain');
  assert.equal(style.styleOf('roadmap'), 'road');
});
