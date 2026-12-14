const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/saved.js');

const memory = () => { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), map: m}; };

test('saved locations add, merge repeats, remove and survive a reload', () => {
  const storage = memory();
  const s = S.createSaved(storage);
  const a = s.add({lat: -33.86, lng: 151.21, panoId: 'abc', heading: 370, pitch: 5, zoom: 1, countryCode: 'AU', tags: ['answer']});
  assert.equal(a.heading, 10);
  assert.equal(a.countryCode, 'au');
  assert.equal(s.add({lat: 999, lng: 0}), null);
  s.add({lat: -33.86, lng: 151.21, panoId: 'abc', heading: 90, tags: ['explored']});
  assert.equal(s.count, 1, 'the same panorama is saved once');
  assert.deepEqual(s.all()[0].tags, ['answer', 'explored']);
  assert.equal(s.all()[0].heading, 90);
  s.add({lat: 48.85, lng: 2.35, tags: ['guess']});
  const again = S.createSaved(storage);
  assert.equal(again.count, 2);
  assert.ok(again.remove(again.all()[0].id));
  assert.equal(again.count, 1);
  again.clear();
  assert.equal(S.createSaved(storage).count, 0);
});

test('saved locations export in the map format and are capped', () => {
  const storage = memory();
  storage.setItem(S.KEY, JSON.stringify([{lat: 1, lng: 2, panoId: 'p', heading: 1, pitch: 2, zoom: 3, countryCode: 'fr', tags: ['answer']}, {lat: 'x'}, 5]));
  const s = S.createSaved(storage);
  const out = s.exportMap();
  assert.equal(out.name, 'Meridian saved locations');
  assert.deepEqual(out.customCoordinates, [{lat: 1, lng: 2, heading: 1, pitch: 2, zoom: 3, panoId: 'p', countryCode: 'fr', extra: {tags: ['answer']}}]);
  const big = S.createSaved(memory());
  for (let i = 0; i < S.CAP + 3; i++) big.add({lat: (i % 1000) / 20, lng: Math.floor(i / 1000) * 10 + 0.01});
  assert.equal(big.count, S.CAP);
  storage.setItem(S.KEY, '{bad json');
  assert.equal(S.createSaved(storage).count, 0);
});
