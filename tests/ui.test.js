const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/map-layers.js');
const SV = require('../src/sv.js');
const Panel = require('../src/streetview-panel.js');
const Focus = require('../src/round-focus.js');
const Peek = require('../src/pin-peek.js');

test('1.x preferences migrate under the same key', () => {
  assert.equal(P.PREFS_KEY, 'meridianPublicLayers');
  const v1 = P.preferences({enabled: {terrain: true, ruler: true, plonkit: false}, elevation: true, rugged: false, units: 'imperial', opacity: 50});
  assert.equal(v1.mapType, 'terrain');
  assert.equal(v1.rugged, false);
  assert.equal(v1.ruggedOpacity, 50);
  assert.equal(v1.units, 'imperial');
  assert.deepEqual(v1.enabled, {style: true, coverage: true, ruler: true, plonkit: false, peek: true, history: true});
  const rugged = P.preferences({rugged: true, opacity: 0});
  assert.equal(rugged.mapType, 'road');
  assert.equal(rugged.rugged, true);
  assert.equal(rugged.ruggedOpacity, 0);
  const hidden = P.preferences({enabled: {terrain: false}, elevation: true, rugged: true});
  assert.equal(hidden.enabled.style, false);
  assert.equal(hidden.mapType, 'road');
  assert.equal(hidden.rugged, false);
});

test('2.0 preferences round-trip and malformed values fall back', () => {
  const p = P.preferences({mapType: 'satellite', elevation: true, coverage: true, coverageOpacity: 60, rugged: true, units: 'imperial'});
  assert.equal(p.mapType, 'satellite', 'a leftover 1.x elevation flag does not override a 2.0 map type');
  assert.equal(p.rugged, true);
  assert.deepEqual(P.preferences(JSON.parse(JSON.stringify(p))), p);
  const bad = P.preferences({mapType: 'moon', coverage: 'yes', coverageOpacity: 33.5, reliefOpacity: 101, units: 'parsecs', opacity: -1, enabled: 'all'});
  assert.deepEqual(bad, P.preferences());
  assert.equal(P.preferences(null).coverageOpacity, 80);
  // Any whole percentage is a valid slider strength, 0 included.
  const sliders = P.preferences({coverageOpacity: 0, reliefOpacity: 37, coverageVivid: false});
  assert.deepEqual([sliders.coverageOpacity, sliders.reliefOpacity, sliders.coverageVivid], [0, 37, false]);
  assert.equal(P.preferences(null).coverageVivid, true);
  assert.equal(P.preferences({enabled: {coverage: false}, coverage: true}).coverage, false);
});

test('the style button cycles Road, Satellite, Terrain; map clicks search by zoom', () => {
  assert.deepEqual(['road', 'satellite', 'terrain'].map(P.nextMapType), ['satellite', 'terrain', 'road']);
  assert.equal(P.nextMapType('unknown'), 'road');
  assert.equal(P.clickRadius(0.1), 50);
  assert.equal(P.clickRadius(10), 400);
  assert.equal(P.clickRadius(1e6), 250000);
});

test('nearest panorama: the radius grows 50 m, 1 km, 10 km, 50 km, 250 km', async () => {
  assert.deepEqual(SV.radiusSteps(), [50, 1000, 10000, 50000, 250000]);
  assert.deepEqual(SV.radiusSteps(150), [50, 150]);
  assert.deepEqual(SV.radiusSteps(1000), [50, 1000]);
  assert.deepEqual(SV.radiusSteps(20), [20]);
  const tried = [];
  const found = await SV.searchNearest(async (p, r) => { tried.push(r); return r >= 10000 ? {panoId: 'x', radius: r} : null; }, {lat: 0, lng: 0});
  assert.deepEqual(tried, [50, 1000, 10000]);
  assert.equal(found.radius, 10000);
  assert.equal(await SV.searchNearest(async () => null, {lat: 0, lng: 0}, 1000), null);
});

function fakeMaps({promise = true, callback = true} = {}) {
  const calls = [];
  class StreetViewService {
    getPanorama(req, cb) {
      calls.push(req);
      const hit = req.pano || (req.radius >= 1000 ? 'near' : null);
      const data = hit && {location: {pano: hit, latLng: {lat: () => 1, lng: () => 2}}, tiles: {centerHeading: 400}, imageDate: '2021-06',
        time: [{pano: 'old', kq: new Date(2015, 4, 1)}, {pano: hit, kq: new Date(2021, 5, 1)}, {pano: 'bad'}]};
      if (callback) cb?.(data, data ? 'OK' : 'ZERO_RESULTS');
      if (promise) return data ? Promise.resolve({data}) : Promise.reject(new Error('ZERO_RESULTS'));
    }
  }
  return {calls, maps: {StreetViewService, StreetViewPreference: {NEAREST: 'nearest'}, StreetViewSource: {OUTDOOR: 'outdoor'}}};
}

test('nearest panorama is cached and handles promise and callback answers', async () => {
  for (const mode of [{promise: true, callback: false}, {promise: false, callback: true}, {promise: true, callback: true}]) {
    const {calls, maps} = fakeMaps(mode);
    const sv = SV.createSV(() => maps);
    const pano = await sv.nearest({lat: 1.000001, lng: 2});
    assert.deepEqual(calls.map(c => c.radius), [50, 1000]);
    assert.equal(calls[0].preference, 'nearest');
    assert.equal(calls[0].source, 'outdoor');
    assert.equal(pano.panoId, 'near');
    assert.equal(pano.heading, 40);
    assert.equal(pano.date, '2021-06');
    assert.ok(pano.distance < 1);
    await sv.nearest({lat: 1.000002, lng: 2});
    assert.equal(calls.length, 2, 'a second lookup within 1 m is cached');
    const info = await sv.byId('near');
    assert.deepEqual(info.times, [{panoId: 'near', date: '2021-06'}, {panoId: 'old', date: '2015-05'}]);
    assert.deepEqual((await sv.dates('near')).map(d => d.date), ['2021-06', '2015-05']);
    assert.equal(calls.length, 3);
  }
  const cache = SV.lru(2);
  cache.set('a', 1); cache.set('b', 2); cache.get('a'); cache.set('c', 3);
  assert.equal(cache.get('b'), undefined, 'least recently used goes first');
  assert.equal(cache.get('a'), 1);
  assert.equal(SV.CACHE_SIZE, 100);
  assert.equal(await SV.createSV(() => undefined).nearest({lat: 0, lng: 0}), null, 'no Street View API: no result');
});

test('Google Maps and thumbnail links', () => {
  assert.equal(SV.mapsUrl({panoId: 'abc_-1', heading: -30, pitch: 4.26, zoom: 1}),
    'https://www.google.com/maps/@?api=1&map_action=pano&pano=abc_-1&heading=330&pitch=4.3&fov=90');
  assert.equal(SV.mapsUrl({lat: -33.1234567, lng: 151.5, heading: 720.5}),
    'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=-33.123457%2C151.5&heading=0.5&pitch=0&fov=90');
  assert.match(SV.mapsUrl({panoId: 'a&b=c<d>'}), /pano=a%26b%3Dc%3Cd%3E&/);
  assert.match(SV.mapsUrl({panoId: 'p', pitch: 300, zoom: 4}), /pitch=90&fov=11\.3$/);
  assert.equal(SV.mapsUrl({}), null);
  assert.equal(SV.thumbUrl({panoId: 'x y', heading: 90}),
    'https://streetviewpixels-pa.googleapis.com/v1/thumbnail?panoid=x+y&cb_client=maps_sv.tactile.gps&w=320&h=160&yaw=90&pitch=0&thumbfov=100');
  assert.equal(SV.thumbUrl(null), null);
  assert.equal(SV.formatMonth('2019-10'), 'Oct 2019');
  assert.equal(SV.formatMonth('nonsense'), '');
  const there = SV.offset({lat: 0, lng: 0}, 100, 90);
  assert.ok(Math.abs(SV.distance({lat: 0, lng: 0}, there) - 100) < 0.01 && there.lng > 0 && Math.abs(there.lat) < 1e-9);
});

test('panel keys: 3, 4, N and Esc, only while open and not while typing', () => {
  const k = (key, extra = {}) => Panel.keyAction({key, target: {tagName: 'DIV'}, ...extra}, true);
  assert.equal(k('3'), 'forward');
  assert.equal(k('4'), 'back');
  assert.equal(k('n'), 'north');
  assert.equal(k('N'), 'north');
  assert.equal(k('Escape'), 'close');
  assert.equal(k('5'), null);
  assert.equal(Panel.keyAction({key: '3', target: {tagName: 'DIV'}}, false), null);
  for (const target of [{tagName: 'INPUT', type: 'text'}, {tagName: 'input'}, {tagName: 'TEXTAREA'}, {tagName: 'SELECT'}, {tagName: 'DIV', isContentEditable: true}]) {
    assert.equal(k('3', {target}), null, JSON.stringify(target));
  }
  assert.equal(k('Escape', {target: {tagName: 'INPUT', type: 'checkbox'}}), 'close');
  assert.equal(k('3', {ctrlKey: true}), null);
  assert.equal(k('n', {metaKey: true}), null);
  assert.equal(k('3', {defaultPrevented: true}), null);
  assert.deepEqual([0, 25, 60, 99, 'x'].map(Panel.clampSplit), [25, 25, 60, 75, 50]);
  assert.equal(Panel.layoutFor(1024, 580), 'side');
  assert.equal(Panel.layoutFor(390, 690), 'bottom');
});

// A small DOM: enough for the panel to build, listen and remove itself.
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.style = {}; this.dataset = {}; this.kids = []; this.on = {}; this.attrs = {}; this.parts = {}; this.clientWidth = 1000; this.clientHeight = 600; }
  addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.on[type] = (this.on[type] || []).filter(f => f !== fn); }
  appendChild(el) { el.parentNode = this; this.kids.push(el); return el; }
  append(el) { this.appendChild(el); }
  remove() { if (this.parentNode) this.parentNode.kids = this.parentNode.kids.filter(k => k !== this); this.parentNode = null; }
  querySelector(sel) { return this.parts[sel] ||= new El('div'); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  contains(el) { return el === this || this.kids.some(k => k.contains?.(el)); }
  focus() { this.focused = true; }
  getBoundingClientRect() { return {left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600}; }
}
function panelWorld() {
  const listeners = [];
  const doc = {createElement: tag => new El(tag), getElementById: () => null, head: new El('head'), body: new El('body'), activeElement: null};
  doc.documentElement = new El('html');
  const host = new El('div');
  class StreetViewPanorama {
    constructor(el, o) { this.id = o.pano; this.pov = o.pov; }
    setPano(id) { this.id = id; }
    getPano() { return this.id; }
    getPosition() { return {lat: () => 10, lng: () => 20}; }
    getPov() { return this.pov; }
    setPov(p) { this.pov = p; }
    getZoom() { return 1; }
    addListener() { return {remove() {}}; }
    setVisible(v) { this.visible = v; }
  }
  const win = {document: doc, google: {maps: {StreetViewPanorama}},
    addEventListener(type, fn, capture) { listeners.push({type, fn, capture}); },
    removeEventListener(type, fn) { const i = listeners.findIndex(l => l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); }};
  const lookups = [];
  const sv = {...SV, nearest: async (p, max) => { lookups.push([p, max]); return {panoId: 'next' + lookups.length}; },
    byId: async id => ({panoId: id, date: '2020-01', times: []})};
  const world = {listeners, host, body: doc.body, lookups, allowed: true, changes: []};
  world.panel = Panel.createPanel({win, doc, sv, allowed: () => world.allowed, onChange: open => world.changes.push(open)});
  world.map = {getDiv: () => host};
  world.press = key => { const ev = {key, target: {tagName: 'DIV'}, preventDefault() { this.prevented = true; }, stopPropagation() {}}; for (const l of [...listeners]) l.fn(ev); return ev; };
  return world;
}

test('the panel listens for keys only while open, and the gate closes it', async () => {
  const w = panelWorld();
  w.press('3');
  assert.equal(w.lookups.length, 0);
  assert.equal(w.listeners.length, 0);
  assert.equal(w.panel.open(w.map, {panoId: 'start', heading: 90}, {lat: 10, lng: 20, label: 'Answer'}), true);
  assert.equal(w.panel.isOpen(), true);
  assert.equal(w.body.kids.length, 1);
  assert.deepEqual(w.listeners.filter(l => l.type === 'keydown').map(l => [l.type, l.capture]), [['keydown', true]]);
  assert.equal(w.press('3').prevented, true);
  await new Promise(r => setImmediate(r));
  assert.equal(w.lookups.length, 1);
  assert.equal(w.lookups[0][1], 150);
  assert.ok(w.lookups[0][0].lng > 20 && Math.abs(w.lookups[0][0].lat - 10) < 0.001, 'forward at heading 90 goes east');
  w.press('x');
  assert.equal(w.lookups.length, 1);
  // A second open reuses the one listener.
  w.panel.open(w.map, {panoId: 'other'}, {});
  assert.equal(w.listeners.filter(l => l.type === 'keydown').length, 1);
  // The gate closes: the next key closes the panel instead of acting.
  w.allowed = false;
  w.press('4');
  assert.equal(w.panel.isOpen(), false);
  assert.equal(w.listeners.length, 0);
  assert.equal(w.body.kids.length, 0);
  assert.deepEqual(w.changes, [true, false]);
  await new Promise(r => setImmediate(r));
  assert.equal(w.lookups.length, 1);
  assert.equal(w.panel.open(w.map, {panoId: 'start'}, {}), false, 'never opens while the gate is closed');
  w.allowed = true;
  w.panel.open(w.map, {panoId: 'start'}, {});
  w.press('Escape');
  assert.equal(w.panel.isOpen(), false);
  assert.equal(w.listeners.length, 0);
  w.panel.close();
});

test('round chooser, focus points and the history line', () => {
  const r = (n, a, g) => ({n, answer: a && {lat: a, lng: a, country: 'AU'}, guess: g && {lat: g, lng: g}});
  const summary = {key: 'k', kind: 'game', current: null, rounds: [r(1, 1, 2), r(2, 3, null), r(3, null, null)]};
  assert.deepEqual(Focus.focusPoints(summary, 1), [{lat: 1, lng: 1}, {lat: 2, lng: 2}]);
  assert.deepEqual(Focus.focusPoints(summary, 'all').length, 3);
  const html = Focus.chooserHtml(summary, 2);
  assert.equal((html.match(/data-round=/g) || []).length, 3, 'rounds without points are skipped, plus All');
  assert.match(html, /data-round="2" aria-pressed="true"/);
  assert.equal(Focus.chooserHtml({...summary, current: 0}, null), '', 'no chooser on a round result');
  assert.equal(Focus.chooserHtml({...summary, rounds: [r(1, 1, 2)]}, null), '');
  const calls = [];
  const map = {fitBounds: (b, pad) => calls.push(['fit', b.pts.length, pad.left]), panTo: p => calls.push(['pan', p.lat]), getZoom: () => 3, setZoom: z => calls.push(['zoom', z])};
  class LatLngBounds { constructor() { this.pts = []; } extend(p) { this.pts.push(p); } }
  assert.equal(Focus.focus(map, summary, 1, {LatLngBounds}), true);
  assert.equal(Focus.focus(map, summary, 2, {LatLngBounds}), true);
  assert.equal(Focus.focus(map, summary, 9, {LatLngBounds}), false);
  assert.deepEqual(calls, [['fit', 2, 50], ['pan', 3], ['zoom', 12]]);

  assert.equal(Focus.historyText({count: 14, avgScore: 2914.4, rightCountryPct: 64.2, topGuessed: [{code: 'BR', n: 6}, {code: 'ar', n: 3}], closest: []}),
    '14 of your rounds within 300 km · avg 2,914 · right country 64% · often guessed: BR 6, AR 3');
  assert.equal(Focus.historyText({count: 1, avgScore: 5000, rightCountryPct: 100, topGuessed: []}), '1 of your rounds within 300 km · avg 5,000 · right country 100%');
  assert.equal(Focus.historyText({count: 0}), 'None of your rounds within 300 km');
  assert.equal(Focus.historyText({count: 3, topGuessed: [{code: '<b>', n: 1}]}), '3 of your rounds within 300 km');
  assert.equal(Focus.historyText(null), '');
});

test('pin peeks: every round on a summary, the current round on a result', () => {
  const r = (n, guess = true) => ({n, answer: {lat: n, lng: n}, guess: guess ? {lat: -n, lng: -n} : null});
  const summary = Peek.peekTargets({current: null, rounds: [r(1), r(2, false), r(3)]});
  assert.deepEqual(summary.map(t => t.label), ['Round 1 · Answer', 'Round 1 · Your guess', 'Round 2 · Answer', 'Round 3 · Answer', 'Round 3 · Your guess']);
  const result = Peek.peekTargets({current: 1, rounds: [r(1), r(2)]});
  assert.deepEqual(result.map(t => [t.kind, t.round.n]), [['answer', 2], ['guess', 2]]);
  assert.deepEqual(Peek.peekTargets({current: 0, rounds: [r(1)]}).map(t => t.label), ['Answer', 'Your guess']);
  assert.deepEqual(Peek.peekTargets({current: 0, rounds: [{n: 1, answer: {country: 'AU'}, guess: null}]}), [], 'a country alone has no pin');
  assert.deepEqual(Peek.peekTargets(null), []);
});
