const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../src/history-near.js');

const row = (id, lat, lng, extra = {}) => ({
  id, gameId: id.split('_')[0], actualCoordinates: {lat, lng},
  actualCode: 'AU', guessedCode: 'AU', score: 4000, distance: 50000, playedAt: 1700000000000, ...extra
});

test('summarise counts rows within the radius and nothing outside it', () => {
  const rows = [
    row('a_1', -33.9, 151.2, {score: 5000}),                                 // Sydney, at the point
    row('b_1', -35.3, 149.1, {score: 3000, guessedCode: 'NZ'}),             // Canberra ~250 km
    row('c_1', -37.8, 145.0, {score: 1000}),                                 // Melbourne ~700 km
    row('d_1', -33.9, 151.2, {score: 2000, guessedCode: '', distance: null}), // no guess
    {id: 'bad_1', actualCoordinates: null, score: 5000},
    {id: 'bad_2'}
  ];
  const near = H.summarise(rows, {lat: -33.87, lng: 151.21}, 300);
  assert.equal(near.count, 3);
  assert.equal(near.avgScore, Math.round((5000 + 3000 + 2000) / 3));
  assert.equal(near.rightCountryPct, 33);
  assert.deepEqual(near.topGuessed, [{code: 'AU', n: 1}, {code: 'NZ', n: 1}]);
  assert.equal(near.closest.length, 3);
  assert.equal(near.closest[2].guessedCode, 'NZ');
  assert.equal(near.closest[0].distance, 50000);
  assert.ok(near.closest[2].awayKm > 200 && near.closest[2].awayKm < 300);
});

test('summarise with no matches or a bad point', () => {
  const empty = {count: 0, avgScore: null, rightCountryPct: null, topGuessed: [], closest: []};
  assert.deepEqual(H.summarise([row('a_1', 10, 10)], {lat: -40, lng: 100}, 300), empty);
  assert.deepEqual(H.summarise([row('a_1', 10, 10)], {lat: 'x', lng: 1}, 300), empty);
  assert.deepEqual(H.summarise(null, {lat: 1, lng: 1}), empty);
});

test('the bounding box handles the antimeridian and the poles', () => {
  const rows = [row('a_1', -17.0, 179.9), row('b_1', -17.0, -179.9), row('c_1', 89.9, 10), row('d_1', 89.9, -170)];
  assert.equal(H.summarise(rows, {lat: -17, lng: 180}, 100).count, 2);
  assert.equal(H.summarise(rows, {lat: 90, lng: 0}, 100).count, 2);
});

test('topGuessed keeps the three most guessed, closest keeps five, exclude skips the current game', () => {
  const codes = ['BR', 'BR', 'BR', 'AR', 'AR', 'CL', 'UY', 'PE'];
  const rows = codes.map((code, i) => row('g' + i + '_1', -20 + i * 0.1, -50, {actualCode: 'BR', guessedCode: code}));
  const near = H.summarise(rows, {lat: -20, lng: -50}, 300);
  assert.deepEqual(near.topGuessed, [{code: 'BR', n: 3}, {code: 'AR', n: 2}, {code: 'CL', n: 1}]);
  assert.equal(near.closest.length, 5);
  assert.equal(near.rightCountryPct, 38);
  assert.ok(near.closest.every((c, i, all) => i === 0 || all[i - 1].awayKm <= c.awayKm));
  assert.equal(H.summarise(rows, {lat: -20, lng: -50}, 300, 'g0').count, 7);
});

test('10,000 rows stay fast', () => {
  const rows = [];
  for (let i = 0; i < 10000; i++) rows.push(row('r' + i + '_1', (i * 7.31) % 170 - 85, (i * 13.7) % 360 - 180));
  const items = H.index(rows);
  const start = performance.now();
  for (let i = 0; i < 20; i++) H.summarise(items, {lat: i * 3, lng: i * 7}, 300);
  assert.ok((performance.now() - start) / 20 < 20, 'too slow');
});

test('available() never creates the database', async () => {
  const opened = [];
  const missing = {databases: async () => [{name: 'other'}], open: name => { opened.push(name); throw new Error('must not open'); }};
  assert.equal(await H.createHistoryNear(missing).available(), false);
  assert.deepEqual(opened, []);
  assert.equal(await H.createHistoryNear(missing).near({lat: 1, lng: 1}), null);

  // Without databases(): open, and abort the upgrade a missing database would trigger.
  let aborted = false;
  const fresh = {open() {
    const request = {transaction: {abort() { aborted = true; }}};
    setTimeout(() => { request.onupgradeneeded(); request.onerror({preventDefault() {}}); });
    return request;
  }};
  assert.equal(await H.createHistoryNear(fresh).available(), false);
  assert.equal(aborted, true);
});

test('near() reads rows once, read-only, and again for a new round key', async () => {
  let reads = 0;
  const modes = [];
  const db = {
    objectStoreNames: {contains: name => name === 'rows'},
    close() {},
    transaction(store, mode) {
      modes.push(mode);
      return {objectStore: () => ({getAll() {
        reads++;
        const req = {};
        setTimeout(() => { req.result = [row('a_1', 1, 1), row('b_1', 1.1, 1)]; req.onsuccess(); });
        return req;
      }})};
    }
  };
  const idb = {
    databases: async () => [{name: 'meridian-stats'}],
    open() { const request = {}; setTimeout(() => { request.result = db; request.onsuccess(); }); return request; }
  };
  const history = H.createHistoryNear(idb);
  assert.equal(await history.available(), true);
  assert.equal((await history.near({lat: 1, lng: 1}, 300, 'x')).count, 2);
  assert.equal((await history.near({lat: 1, lng: 1}, 300, 'x')).count, 2);
  assert.equal(reads, 1);
  assert.equal((await history.near({lat: 1, lng: 1}, 300, 'a')).count, 1); // excludes game "a"
  assert.equal(reads, 2);
  assert.deepEqual(modes, ['readonly', 'readonly']);
});
