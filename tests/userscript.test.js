const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const build = require('../scripts/build');

test('checked-in userscript matches source and has install metadata', () => {
  const script = fs.readFileSync(require.resolve('../userscript/meridian-map-tools.user.js'), 'utf8');
  assert.equal(script, build());
  const header = script.split('// ==/UserScript==')[0];
  assert.ok(header.startsWith('// ==UserScript==\n'));
  for (const key of ['name', 'version', 'description', 'license', 'grant']) {
    assert.match(header, new RegExp('^// @' + key + ' +\\S', 'm'));
  }
  assert.ok(header.includes('https://www.geoguessr.com/*'));
  assert.match(header, /@run-at +document-start/);
});

test('the Greasy Fork copy differs only by leaving out the update URLs', () => {
  const gf = fs.readFileSync(require.resolve('../userscript/meridian-map-tools.greasyfork.user.js'), 'utf8');
  assert.equal(gf, build({greasyfork: true}));
  const lines = s => s.split('\n');
  const extra = lines(build()).filter(l => !lines(gf).includes(l));
  assert.deepEqual(extra.map(l => l.split(/\s+/)[1]), ['@downloadURL', '@updateURL']);
  assert.equal(lines(build()).length - lines(gf).length, 2);
});

// A small page: GeoGuessr's result marker, one result map and a DOM just big
// enough for the toolbar. The real bundle runs in it.
function page(storage = new Map(), {controls = true, addons} = {}) {
  const state = {playing: true, result: false, calls: 0, reads: 0, listeners: 0, bb: false};
  class El {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.style = {}; this.dataset = {}; this.on = {}; this.kids = []; this.classes = new Set(); this.innerHTML = ''; this.isConnected = true; }
    get classList() { const c = this.classes; return {add: k => c.add(k), remove: k => c.delete(k), contains: k => c.has(k), toggle: (k, on) => on ? c.add(k) : c.delete(k)}; }
    addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
    removeEventListener(type, fn) { this.on[type] = (this.on[type] || []).filter(f => f !== fn); }
    fire(type, ev) { for (const fn of this.on[type] || []) fn({stopPropagation() {}, preventDefault() {}, ...ev}); }
    appendChild(el) { el.parentNode = this; this.kids.push(el); return el; }
    append(el) { this.appendChild(el); }
    remove() { if (this.parentNode?.kids) this.parentNode.kids = this.parentNode.kids.filter(k => k !== this); this.parentNode = null; }
    querySelector(selector) { return selector.startsWith(".meridian-sv") ? null : {focus() { state.focus = selector; }}; }
    querySelectorAll() { return []; }
    contains() { return false; }
    setAttribute() {}
    getBoundingClientRect() { return {width: 0, height: 0}; }
  }
  const div = new El('div');
  div.clientWidth = 800; div.clientHeight = 500;
  div.getBoundingClientRect = () => ({width: 800, height: 500, left: 0, top: 0, right: 800, bottom: 500});
  const bb = {isConnected: true, getBoundingClientRect: () => ({width: 50, height: 40, left: 10, top: 40, right: 60, bottom: 80})};
  const document = {
    documentElement: {dataset: {}},
    head: new El('head'),
    activeElement: null,
    querySelector(s) {
      if (s === '#path-focus' && state.bb) return bb;
      if (state.result && s.includes('result-view-top')) return div;
    },
    querySelectorAll: () => state.playing ? [div] : [],
    getElementById: () => true,
    createElement: tag => new El(tag)
  };
  const slot = [];
  const lt = {push: el => { el.parentNode = lt; slot.push(el); }, getLength: () => slot.length, getAt: i => slot[i], removeAt: i => slot.splice(i, 1),
    kids: slot};
  const overlays = [];
  class FakeMap {
    constructor() { if (controls) { this.controls = []; this.controls[1] = lt; } }
    getDiv() { return div; }
    get() {}
    setOptions() {}
    getZoom() { return 16; }
    getMapTypeId() { return 'roadmap'; }
    setMapTypeId() {}
    addListener(type, fn) { this[type] = fn; state.listeners++; return {remove() { state.listeners--; }}; }
    overlayMapTypes = {getLength: () => overlays.length, getAt: i => overlays[i],
      removeAt: i => overlays.splice(i, 1), push: item => overlays.push(item)};
  }
  class Drawing { setMap() {} }
  class OverlayView { setMap(map) { if (map) state.label = this.text; } }
  const maps = {Map: FakeMap, ControlPosition: {LEFT_TOP: 1}, Size: class {}, LatLng: class {},
    Polyline: Drawing, Circle: Drawing, OverlayView};
  const win = {google: {maps}, fetch() {
    state.calls++;
    const data = state.data;
    return Promise.resolve({ok: true, clone: () => ({async json() { state.reads++; return data; }})});
  }};
  win.top = win;
  if (addons) win.MeridianMapToolsAddons = addons;
  const location = new URL('https://www.geoguessr.com/game/example');
  vm.runInNewContext(build(), {AbortController, unsafeWindow: win, document, URL, URLSearchParams, location, console,
    setInterval(fn) { state.tick = fn; }, setTimeout() {}, clearTimeout() {}, getComputedStyle: () => ({}),
    localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
    fetch: async () => ({ok: false, status: 503}),
    MutationObserver: class { constructor(fn) { state.mutate = fn; } observe() {} }});
  state.map = new maps.Map();
  Object.defineProperty(state, 'panel', {get: () => slot[0] || div.kids.find(k => k.className === 'meridian-layers') || null});
  state.click = toggle => state.panel.fire('click', {target: {closest: () => ({dataset: {toggle}, matches: () => false})}});
  state.reset = () => state.panel.fire('click', {target: {closest: () => ({matches: s => s === '[data-reset]'})}});
  state.change = (key, value) => state.panel.fire('change', {target: {value, matches: s => s === '[data-' + key + ']'}});
  state.feature = (feature, checked) => state.panel.fire('change', {target: {
    matches: s => s === '[data-feature]', dataset: {feature}, checked
  }});
  state.submit = () => win.fetch('/api/v3/games/example', {method: 'POST'});
  return Object.assign(state, {location, overlays, document, div, slot});
}

// A classic game response as GeoGuessr sends it: the next round is already there.
const game = (guesses, rounds) => ({token: 'example', state: 'started', player: {guesses},
  rounds: rounds.map(([code, lat, lng]) => ({lat, lng, panoId: null, heading: 0, pitch: 0, zoom: 0, countryCode: code}))});

test('the bundle only reads completed results and removes all tools on play', async () => {
  const p = page();
  p.tick();
  assert.equal(p.panel, null);
  p.data = game([{lat: 1, lng: 2, roundScoreInPoints: 3000, distanceInMeters: 1e5}], [['au', -33, 151], ['DE', 52, 13]]);
  await p.submit();
  assert.equal(p.reads, 0);
  p.playing = false;
  p.result = true;
  p.bb = true;
  p.tick();
  await new Promise(resolve => setImmediate(resolve));
  p.tick();
  assert.equal(p.calls, 1);
  assert.equal(p.reads, 1);
  assert.equal(p.slot.length, 1, 'the toolbar sits in the map\'s LEFT_TOP controls');
  assert.match(p.panel.innerHTML, /plonkit.net\/australia/);
  assert.doesNotMatch(p.panel.innerHTML, /germany/);
  assert.equal(p.panel.style.margin, '37px 10px 10px 70px', 'beside Better Breakdown');
  p.click('ruler');
  assert.equal(p.document.documentElement.dataset.meridianTool, 'ruler');
  p.playing = true; // result marker still mounted
  p.mutate();
  assert.equal(p.panel, null);
  assert.equal(p.slot.length, 0);
  assert.equal(p.listeners, 0);
  assert.equal(p.document.documentElement.dataset.meridianTool, undefined);
  p.playing = false;
  p.tick();
  assert.match(p.panel.innerHTML, /aria-disabled="true"/);
  assert.doesNotMatch(p.panel.innerHTML, /australia/);
});

test('without map controls the toolbar is placed in the map div', () => {
  const p = page(new Map(), {controls: false});
  p.playing = false;
  p.result = true;
  p.tick();
  assert.equal(p.panel.parentNode, p.div);
  assert.ok(p.panel.classes.has('meridian-free'));
  assert.deepEqual([p.panel.style.left, p.panel.style.top], ['16px', '16px']);
  p.bb = true;
  p.tick();
  assert.deepEqual([p.panel.style.left, p.panel.style.top], ['70px', '37px']);
  p.playing = true;
  p.mutate();
  assert.equal(p.div.kids.length, 0);
});

test('missing guess and duel intermission never reveal a country', async () => {
  const p = page();
  p.playing = false;
  p.result = true;
  p.data = game([], [['AU', -33, 151]]);
  await p.submit();
  p.tick();
  await Promise.resolve();
  assert.match(p.panel.innerHTML, /aria-disabled="true"/);
  p.location.pathname = '/duels/example';
  p.tick();
  assert.equal(p.panel, null);
  p.location.pathname += '/summary';
  p.tick();
  assert.match(p.panel.innerHTML, /data-toggle="ruler"/);
});

test('a late response from a previous page cannot label a new result', async () => {
  const p = page();
  p.data = game([{lat: 0, lng: 0}], [['AU', -33, 151]]);
  const response = p.submit();
  p.location.pathname = '/game/another';
  p.playing = false;
  p.result = true;
  await response;
  p.tick();
  assert.equal(p.reads, 0);
  assert.match(p.panel.innerHTML, /aria-disabled="true"/);
});

function resultPage(storage, options) {
  const p = page(storage, options);
  p.playing = false;
  p.result = true;
  p.tick();
  return p;
}

test('1.x settings migrate, persist, apply to existing measurements and reset', () => {
  const storage = new Map([['meridianPublicLayers', JSON.stringify({enabled: {terrain: true, ruler: true, plonkit: true}, elevation: true, units: 'imperial', opacity: 50})]]);
  const p = resultPage(storage);
  p.click('ruler');
  const pin = lng => p.map.click({latLng: {lat: () => 0, lng: () => lng}});
  pin(0);
  pin(0.001);
  assert.equal(p.label, '365 ft');
  p.click('settings');
  assert.match(p.panel.innerHTML, /aria-expanded="true"/);
  assert.match(p.panel.innerHTML, /value="imperial" selected/);
  p.change('units', 'metric');
  assert.equal(p.label, '111 m');
  pin(1);
  assert.equal(p.label, '111 km');
  assert.deepEqual([...storage.keys()], ['meridianPublicLayers']);
  const saved = JSON.parse(storage.get('meridianPublicLayers'));
  assert.equal(saved.version, 2);
  assert.equal(saved.mapType, 'terrain');
  assert.equal(saved.ruggedOpacity, 50);
  assert.equal(saved.units, 'metric');
  const q = resultPage(storage);
  q.click('settings');
  assert.match(q.panel.innerHTML, /value="metric" selected/);
  q.reset();
  assert.deepEqual(JSON.parse(storage.get('meridianPublicLayers')).mapType, 'road');
  assert.equal(JSON.parse(storage.get('meridianPublicLayers')).coverageOpacity, 80);
  q.panel.fire('keydown', {key: 'Escape'});
  assert.equal(q.focus, '[data-toggle="settings"]');
  assert.doesNotMatch(q.panel.innerHTML, /data-units/);
});

test('blocked storage is reported before changing any setting', () => {
  const p = resultPage({get() { throw new Error('blocked'); }});
  p.click('settings');
  assert.match(p.panel.innerHTML, /Storage unavailable/);
});

test('invalid preferences are ignored and storage failure leaves controls usable', () => {
  const storage = {get: () => JSON.stringify({units: 'bad', opacity: -1, elevation: 'false', mapType: '<b>', enabled: 7}),
    set() { throw new Error('disabled'); }};
  const p = resultPage(storage);
  p.click('settings');
  assert.match(p.panel.innerHTML, /value="metric" selected/);
  p.change('units', 'imperial');
  assert.match(p.panel.innerHTML, /Storage unavailable/);
  assert.match(p.panel.innerHTML, /value="imperial" selected/);
  p.playing = true;
  p.change('units', 'metric');
  assert.match(p.panel.innerHTML, /value="imperial" selected/);
  p.mutate();
  assert.equal(p.panel, null);
});

test('tools can all be hidden and restored from settings across reloads', async () => {
  const storage = new Map();
  const p = resultPage(storage);
  p.click('ruler');
  p.click('settings');
  for (const tool of ['style', 'coverage', 'ruler', 'plonkit', 'peek', 'history', 'path', 'saved']) p.feature(tool, false);
  assert.equal(p.document.documentElement.dataset.meridianTool, undefined);
  const q = page(storage);
  q.data = game([{lat: 0, lng: 0}], [['au', -33, 151]]);
  await q.submit();
  q.playing = false;
  q.result = true;
  q.tick();
  assert.equal(q.reads, 0, 'nothing reads results while every tool is hidden');
  assert.doesNotMatch(q.panel.innerHTML, /data-toggle="(style|coverage|ruler)"|Plonkit/);
  assert.match(q.panel.innerHTML, /data-toggle="settings"/);
  q.click('settings');
  q.reset();
  assert.match(q.panel.innerHTML, /data-toggle="ruler"/);
  assert.match(q.panel.innerHTML, /Plonkit unavailable/);
});

test('page text in the toolbar is escaped', async () => {
  const p = page();
  p.data = game([{lat: 0, lng: 0}], [['"><img src=x>', -33, 151]]);
  await p.submit();
  p.playing = false;
  p.result = true;
  p.tick();
  await new Promise(resolve => setImmediate(resolve));
  p.tick();
  assert.doesNotMatch(p.panel.innerHTML, /<img/);
  assert.match(p.panel.innerHTML, /Plonkit unavailable/);
});

test('installer runs in the page (no grants), no embedded pack, and updates only from its own release', () => {
  const script = build();
  const header = script.split('// ==/UserScript==')[0];
  assert.deepEqual([...header.matchAll(/^\/\/ @grant\s+(\S+)/gm)].map(m => m[1]), ['none']);
  assert.match(header, /^\/\/ @inject-into +page$/m);
  assert.match(header, /@license +MIT$/m);
  assert.doesNotMatch(header, /@(connect|require|resource|include)\b/);
  const release = 'https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js';
  for (const key of ['downloadURL', 'updateURL']) {
    const urls = [...header.matchAll(new RegExp(`^// @${key}\\s+(\\S+)`, 'gm'))].map(m => m[1]);
    assert.deepEqual(urls, [release]);
  }
  assert.doesNotMatch(script, /GM_xmlhttpRequest|carmeta|carPack|car meta|meridian-cars|MCM1|CC BY-NC|atob\(|base64,/i);
  assert.ok(Buffer.byteLength(script) < 200 * 1024);
});

test('add-ons queued before Map Tools loads are registered without breaking start-up', () => {
  const tool = {key: 'early-tool', label: 'Early', available: () => false};
  const p = page(new Map(), {addons: [tool]});
  assert.equal(typeof p.tick, 'function', 'Map Tools did not finish starting');
  p.tick();
});
