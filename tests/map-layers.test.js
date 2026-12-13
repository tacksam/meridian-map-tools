const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/map-layers-core.js');

test('distances and their labels', () => {
  const sydney = {lat: -33.8688, lng: 151.2093}, melbourne = {lat: -37.8136, lng: 144.9631};
  assert.ok(Math.abs(C.distance(sydney, melbourne) - 713400) < 3000);
  assert.equal(C.pathLength([sydney]), 0);
  assert.equal(C.formatDistance(512.4), '512 m');
  assert.equal(C.formatDistance(12345), '12.3 km');
  assert.equal(C.formatDistance(713400), '713 km');
  assert.equal(C.formatDistance(1234567), '1,235 km');
});

test('layers never show while a round is played; duels only on the final summary', () => {
  const page = (o = {}) => ({guessing: false, roundResult: false, gameEnd: false, ...o});
  assert.equal(C.layersAllowed('/game/abc123', page({roundResult: true})), true);
  assert.equal(C.layersAllowed('/game/abc123', page({roundResult: true, guessing: true})), false);
  assert.equal(C.layersAllowed('/game/abc123', page()), false);
  assert.equal(C.layersAllowed('/challenge/abc123', page({gameEnd: true})), true);
  assert.equal(C.layersAllowed('/results/abc123', page()), true);
  assert.equal(C.layersAllowed('/en/results/abc123', page()), true);
  assert.equal(C.layersAllowed('/duels/abc123', page({roundResult: true})), false);
  assert.equal(C.layersAllowed('/multiplayer/duels/abc123', page()), false);
  assert.equal(C.layersAllowed('/duels/abc123/summary', page()), true);
  for (const route of ['/duels/abc123/summary', '/en/results/abc123', '/challenge/abc123/summary']) {
    assert.equal(C.layersAllowed(route, page({guessing: true, gameEnd: true})), false);
  }
  assert.equal(C.layersAllowed('/maps/world', page({roundResult: true})), false);
});

test('terrain decoding and colour ramps', () => {
  const h = C.decodeTerrarium(new Uint8Array([128, 0, 0, 255, 129, 244, 0, 255]));
  assert.deepEqual([...h], [0, 500]);
  assert.equal(C.elevationColor(-500)[3], 0);
  assert.deepEqual(C.elevationColor(500), [234, 212, 104, 255]);
  assert.equal(C.slopeColor(0.5)[3], 0);
  assert.ok(C.slopeColor(20)[3] > 200);
  // A 10 m rise over 2 px of 10 m each = 26.6 degrees.
  const grid = new Float32Array([0, 0, 0, 0, 0, 0, 20, 20, 20]);
  const s = C.slopes(grid, 3, () => 10);
  assert.ok(Math.abs(s[4] - 45) < 0.01);
});

test('the Plonkit button links the round country, with its own guides for Alaska, Hawaii, the Azores and Madeira', () => {
  assert.deepEqual(C.plonkitLink('de'), {url: 'https://www.plonkit.net/germany', guide: true});
  assert.equal(C.plonkitLink('US').url, 'https://www.plonkit.net/united-states');
  assert.deepEqual(C.plonkitLink('US', 'Alaska'), {url: 'https://www.plonkit.net/alaska', guide: true, place: 'Alaska'});
  assert.equal(C.plonkitLink('US', 'Hawaii').url, 'https://www.plonkit.net/hawaii');
  assert.equal(C.plonkitLink('PT', 'Região Autónoma dos Açores').url, 'https://www.plonkit.net/azores');
  assert.equal(C.plonkitLink('PT', 'Madeira').url, 'https://www.plonkit.net/madeira');
  assert.equal(C.plonkitLink('GB').url, 'https://www.plonkit.net/united-kingdom');
  assert.deepEqual(C.plonkitLink('VE'), {url: 'https://www.plonkit.net/guide', guide: false}, 'no guide: the guide list');
  assert.equal(C.plonkitLink(''), null);
  assert.equal(C.plonkitLink('<script>'), null);
});

test('the terrain button cycles elevation, ruggedness, off', () => {
  let p = {elevation: false, rugged: false};
  p = C.nextTerrain(p); assert.deepEqual(p, {elevation: true, rugged: false});
  p = C.nextTerrain(p); assert.deepEqual(p, {elevation: false, rugged: true});
  p = C.nextTerrain(p); assert.deepEqual(p, {elevation: false, rugged: false});
});
