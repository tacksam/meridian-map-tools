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

function page(storage = new Map()) {
  const state = {playing: true, result: false, calls: 0, reads: 0, listeners: 0};
  const div = {
    isConnected: true,
    getBoundingClientRect: () => ({width: 800, height: 500, left: 0, top: 0, right: 800, bottom: 500}),
    appendChild(el) { state.panel = el; el.parentNode = div; }
  };
  const bb = {...div, getBoundingClientRect: () => ({width: 50, height: 40, left: 10, top: 40, right: 60, bottom: 80})};
  const document = {
    documentElement: {dataset: {}},
    querySelector(s) {
      if (s === '#path-focus') return bb;
      if (state.result && s.includes('result-view-top')) return div;
    },
    querySelectorAll: () => state.playing ? [div] : [],
    getElementById: () => true,
    createElement: () => ({style: {}, addEventListener(type, fn) { this[type] = fn; },
      querySelector(selector) { return {focus() { state.focus = selector; }}; },
      remove() { state.panel = null; }})
  };
  const overlays = [];
  class FakeMap {
    getDiv() { return div; }
    get() {}
    setOptions() {}
    getZoom() { return 16; }
    addListener(type, fn) { this[type] = fn; state.listeners++; return {remove() { state.listeners--; }}; }
    overlayMapTypes = {getLength: () => overlays.length, getAt: i => overlays[i],
      removeAt: i => overlays.splice(i, 1), push: item => overlays.push(item)};
  }
  class Drawing { setMap() {} }
  class OverlayView { setMap(map) { if (map) state.label = this.text; } }
  const maps = {Map: FakeMap, ControlPosition: {}, Size: class {}, LatLng: class {},
    Polyline: Drawing, Circle: Drawing, OverlayView};
  const win = {google: {maps}, fetch() {
    state.calls++;
    const data = state.data;
    return Promise.resolve({ok: true, clone: () => ({async json() { state.reads++; return data; }})});
  }};
  win.top = win;
  const location = new URL('https://www.geoguessr.com/game/example');
  vm.runInNewContext(build(), { AbortController, unsafeWindow: win, document, URL, location,
    setInterval(fn) { state.tick = fn; }, setTimeout() {}, getComputedStyle: () => ({}),
    localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
    fetch: async () => ({ok: false, status: 503}),
    MutationObserver: class { constructor(fn) { state.mutate = fn; } observe() {} }});
  state.map = new maps.Map();
  state.click = toggle => state.panel.click({target: {closest: () => ({dataset: {toggle}, matches: () => false})}});
  state.change = (key, value) => state.panel.change({target: {value, matches: s => s === '[data-' + key + ']'}});
  state.feature = (feature, checked) => state.panel.change({target: {
    matches: s => s === '[data-feature]', dataset: {feature}, checked
  }});
  state.submit = () => win.fetch('/api/v3/games/example', {method: 'POST'});
  return Object.assign(state, {location, overlays, document});
}

test('the bundle only reads completed results and removes all tools on play', async () => {
  const p = page();
  p.tick();
  assert.ok(!p.panel);
  p.data = {player: {guesses: [{countryCode: 'SE'}]}, rounds: [{streakLocationCode: 'au'}, {countryCode: 'DE'}]};
  await p.submit();
  assert.equal(p.reads, 0);
  p.playing = false;
  p.result = true;
  p.tick();
  await Promise.resolve();
  assert.equal(p.calls, 1);
  assert.equal(p.reads, 1);
  assert.match(p.panel.innerHTML, /plonkit.net\/australia/);
  assert.equal(p.panel.style.left, '76px');
  p.click('terrain');
  assert.equal(p.overlays.length, 1);
  p.click('ruler');
  assert.equal(p.document.documentElement.dataset.meridianTool, 'ruler');
  p.playing = true; // result marker still mounted
  p.mutate();
  assert.equal(p.panel, null);
  assert.equal(p.overlays.length, 0);
  assert.equal(p.listeners, 0);
  assert.equal(p.document.documentElement.dataset.meridianTool, undefined);
  p.playing = false;
  p.tick();
  assert.match(p.panel.innerHTML, /aria-disabled="true"/);
  assert.doesNotMatch(p.panel.innerHTML, /australia/);
});

test('missing guess and duel intermission never reveal a country', async () => {
  const p = page();
  p.playing = false;
  p.result = true;
  p.data = {player: {guesses: []}, rounds: [{countryCode: 'AU'}]};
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
  p.data = {player: {guesses: [{}]}, rounds: [{countryCode: 'AU'}]};
  const response = p.submit();
  p.location.pathname = '/game/another';
  p.playing = false;
  p.result = true;
  await response;
  p.tick();
  assert.equal(p.reads, 0);
  assert.match(p.panel.innerHTML, /aria-disabled="true"/);
});

function resultPage(storage) {
  const p = page(storage);
  p.playing = false;
  p.result = true;
  p.tick();
  return p;
}

test('map settings persist, apply to existing measurements, and reset locally', () => {
  const storage = new Map();
  const p = resultPage(storage);
  p.click('ruler');
  const pin = lng => p.map.click({latLng: {lat: () => 0, lng: () => lng}});
  pin(0);
  pin(0.001);
  assert.equal(p.label, '111 m');
  p.click('settings');
  assert.match(p.panel.innerHTML, /aria-expanded="true"/);
  p.change('units', 'imperial');
  assert.equal(p.label, '365 ft');
  pin(1);
  assert.equal(p.label, '69.1 mi');
  p.click('terrain');
  p.change('opacity', '50');
  assert.deepEqual([...storage.keys()], ['meridianPublicLayers']);
  const q = resultPage(storage);
  q.click('settings');
  assert.match(q.panel.innerHTML, /value="imperial" selected/);
  const tile = q.overlays[0].getTile({x: 0, y: -1}, 1, q.document);
  assert.match(tile.style.cssText, /opacity:0.5;/);
  q.panel.click({target: {closest: () => ({matches: s => s === '[data-reset]'})}});
  assert.equal(q.overlays.length, 0);
  assert.match(q.panel.innerHTML, /value="metric" selected/);
  assert.match(q.panel.innerHTML, /value="0" selected>Auto/);
  q.panel.keydown({key: 'Escape', stopPropagation() {}});
  assert.equal(q.focus, '[data-toggle="settings"]');
  assert.doesNotMatch(q.panel.innerHTML, /data-opacity/);
});

test('blocked storage is reported before changing any setting', () => {
  const p = resultPage({get() { throw new Error('blocked'); }});
  p.click('settings');
  assert.match(p.panel.innerHTML, /Storage unavailable/);
});

test('invalid preferences are ignored and storage failure leaves controls usable', () => {
  const storage = {get: () => JSON.stringify({units: 'bad', opacity: -1, elevation: 'false'}),
    set() { throw new Error('disabled'); }};
  const p = resultPage(storage);
  assert.equal(p.overlays.length, 0);
  p.click('settings');
  assert.match(p.panel.innerHTML, /value="metric" selected/);
  p.change('opacity', '75');
  assert.match(p.panel.innerHTML, /Storage unavailable/);
  assert.match(p.panel.innerHTML, /value="75" selected/);
  p.playing = true;
  p.change('opacity', '25');
  assert.match(p.panel.innerHTML, /value="75" selected/);
  p.mutate();
  assert.equal(p.panel, null);
});

test('failed terrain tiles show a useful message only on their active overlay', async () => {
  const p = resultPage();
  p.click('terrain');
  p.overlays[0].getTile({x: 0, y: 0}, 1, p.document);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(p.panel.innerHTML, /terrain tiles could not load/);
  p.click('terrain');
  assert.doesNotMatch(p.panel.innerHTML, /terrain tiles could not load/);
});

test('tools can all be hidden and restored from settings across reloads', async () => {
  const storage = new Map();
  const p = resultPage(storage);
  p.click('ruler');
  p.click('settings');
  for (const tool of ['ruler', 'terrain', 'plonkit']) p.feature(tool, false);
  assert.equal(p.document.documentElement.dataset.meridianTool, undefined);
  const q = page(storage);
  q.data = {player: {guesses: [{}]}, rounds: [{countryCode: 'au'}]};
  await q.submit();
  q.playing = false;
  q.result = true;
  q.tick();
  assert.equal(q.reads, 0);
  assert.doesNotMatch(q.panel.innerHTML, /data-toggle="(terrain|ruler)"|Plonkit/);
  assert.match(q.panel.innerHTML, /data-toggle="settings"/);
  q.click('settings');
  q.panel.click({target: {closest: () => ({matches: s => s === '[data-reset]'})}});
  assert.match(q.panel.innerHTML, /data-toggle="terrain"/);
  assert.match(q.panel.innerHTML, /data-toggle="ruler"/);
  assert.match(q.panel.innerHTML, /Plonkit unavailable/);
});

test('opacity changes reuse canvases and releasing a layer preserves other scripts', () => {
  const p = resultPage();
  const other = {name: 'other', __meridian: true};
  p.overlays.push(other);
  p.click('terrain');
  const layer = p.overlays[1];
  const canvas = layer.getTile({x: 0, y: 1}, 2, p.document);
  p.click('settings');
  p.change('opacity', '75');
  assert.equal(p.overlays[1], layer);
  assert.equal(canvas.style.opacity, '0.75');
  layer.releaseTile(canvas);
  p.change('opacity', '25');
  assert.equal(canvas.style.opacity, '0.75');
  p.feature('terrain', false);
  assert.deepEqual(p.overlays, [other]);
  p.playing = true;
  p.mutate();
  assert.deepEqual(p.overlays, [other]);
});

test('installer contains only the page access grant, no embedded pack, and updates only from its own release', () => {
  const script = build();
  const header = script.split('// ==/UserScript==')[0];
  assert.deepEqual([...header.matchAll(/^\/\/ @grant\s+(\S+)/gm)].map(m => m[1]), ['unsafeWindow']);
  assert.match(header, /@license +MIT$/m);
  assert.doesNotMatch(header, /@(connect|require|resource|include)\b/);
  const release = 'https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js';
  for (const key of ['downloadURL', 'updateURL']) {
    const urls = [...header.matchAll(new RegExp(`^// @${key}\\s+(\\S+)`, 'gm'))].map(m => m[1]);
    assert.deepEqual(urls, [release]);
  }
  assert.doesNotMatch(script, /GM_xmlhttpRequest|carmeta|carPack|car meta|meridian-cars|MCM1|CC BY-NC|atob\(|base64,/i);
  assert.ok(Buffer.byteLength(script) < 160 * 1024);
});
