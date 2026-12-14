const test = require('node:test');
const assert = require('node:assert/strict');
const Path = require('../src/path.js');

const memory = () => { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), map: m}; };
// About 11 m north per step.
const walk = (store, lat, lng, steps) => { for (let i = 0; i < steps; i++) store.record({lat: () => lat + i * 1e-4, lng: () => lng}); };

test('paths record only while recording, split per round and match the answer', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let on = false;
  const storage = memory();
  const store = Path.createPathStore({storage, recording: () => on});
  walk(store, 10, 10, 5);
  assert.equal(store.count, 0, 'nothing while results show or recording is off');
  on = true;
  walk(store, 10, 10, 5);
  store.record({lat: 10.0004, lng: 10.00001}); // under 3 m: skipped
  walk(store, 40, 40, 3);                      // a jump over 2 km: a new round
  assert.equal(store.count, 2);
  const first = store.forAnswer({lat: 10.0003, lng: 10});
  assert.equal(first.length, 5);
  assert.deepEqual(first[0], {lat: 10, lng: 10});
  assert.equal(store.forAnswer({lat: 10.01, lng: 10}), null, 'more than 100 m from the start');
  // Results showing, then the same spot replayed: a fresh path wins.
  store.pause();
  walk(store, 40, 40, 2);
  assert.equal(store.count, 3);
  assert.equal(store.forAnswer({lat: 40, lng: 40}).length, 2);
  t.mock.timers.tick(1000);
  assert.equal(Path.createPathStore({storage}).count, 3, 'kept for this tab');
  store.clear();
  assert.equal(Path.createPathStore({storage}).count, 0);
});

test('a path without movement is not drawn, and paths are capped', () => {
  const store = Path.createPathStore({recording: () => true});
  store.record({lat: 5, lng: 5});
  assert.equal(store.forAnswer({lat: 5, lng: 5}), null);
  for (let i = 0; i < Path.MAX_PATHS + 5; i++) { store.pause(); store.record({lat: i, lng: 0}); }
  assert.equal(store.count, Path.MAX_PATHS);
  const long = Path.createPathStore({recording: () => true});
  walk(long, 0, 0, Path.MAX_POINTS + 50);
  assert.equal(long.forAnswer({lat: 0, lng: 0}).length, Path.MAX_POINTS);
});

test('the page panorama is watched through its constructor', () => {
  const heard = [];
  class MVCObject { addListener(name, fn) { (this.h ||= {})[name] = fn; return {remove() {}}; } }
  class StreetViewPanorama extends MVCObject { getPosition() { return {lat: () => 1, lng: () => 2}; } }
  const win = {google: {maps: {MVCObject, StreetViewPanorama}}};
  Path.watchPanoramas(win, p => heard.push(p.lat()));
  const pano = new win.google.maps.StreetViewPanorama();
  pano.h.position_changed();
  assert.deepEqual(heard, [1]);
});
