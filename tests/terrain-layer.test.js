const test = require('node:test');
const assert = require('node:assert/strict');
const terrain = require('../packages/terrain');
const createTerrain = require('../src/terrain');

function setup(t) {
  const calls = [], paintings = [], closed = [];
  const canvas = {getContext: () => ({
    createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}),
    putImageData: image => paintings.push(image.data)
  })};
  // Control transport, bitmap lifetime and image contents independently.
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const {promise, resolve, reject} = Promise.withResolvers();
    calls.push({url, options, reject, respond: (height, width = 256) => resolve({
      ok: true, blob: async () => ({height, width})
    })});
    return promise;
  });
  const globals = ['OffscreenCanvas', 'createImageBitmap'];
  const original = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, i) => {
    if (original[i]) Object.defineProperty(globalThis, name, original[i]);
    else delete globalThis[name];
  }));
  globalThis.createImageBitmap = async ({height, width}) => ({
    value: height, width, height: 256, close() { closed.push(this); }
  });
  globalThis.OffscreenCanvas = class {
    getContext() {
      return {
        drawImage(bitmap) { this.height = bitmap.value; },
        getImageData() {
          const data = new Uint8ClampedArray(256 * 256 * 4);
          for (let i = 0; i < 256 * 256; i++) {
            const h = typeof this.height === 'function' ? this.height(i % 256) : this.height;
            data[i * 4] = 128 + (h >> 8);
            data[i * 4 + 1] = h & 255;
            data[i * 4 + 3] = 255;
          }
          return {data};
        }
      };
    }
  };
  const layer = createTerrain(terrain);
  const draw = (x, y, z, current = () => true) => layer.paintElevation(canvas, x, y, z, current);
  return {calls, closed, paintings, draw, canvas, layer};
}

test('terrain shares pending requests, reuses cached neighbours and keeps both sides of a seam smooth', async t => {
  const {draw, calls, paintings, closed} = setup(t);
  const left = draw(1, 0, 13);
  const same = draw(0, 1, 13);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /terrarium\/12\/0\/0.png$/);
  assert.equal(calls[0].options.credentials, 'omit');
  calls[0].respond(1);
  await Promise.all([left, same]);
  assert.equal(closed.length, 1);
  const right = draw(2, 0, 13);
  calls[1].respond(400);
  await right;
  await draw(1, 0, 13);
  assert.equal(calls.length, 2);
  // A centre-aligned 2× enlargement blends 25% of the adjacent tile on each side.
  const red = (tile, x) => tile[(128 * 256 + x) * 4];
  assert.ok(red(paintings[0], 255) < red(paintings[3], 255));
  assert.ok(red(paintings[3], 255) < red(paintings[2], 0));
  assert.ok(red(paintings[2], 0) < red(paintings[2], 1));
});

test('terrain cancellation discards stale work without evicting the next request', async t => {
  const {draw, calls, layer, paintings, closed} = setup(t);
  await draw(0, 0, 3, () => false);
  assert.equal(calls.length, 0);
  const first = draw(0, 0, 3);
  layer.stop();
  assert.ok(calls[0].options.signal.aborted);
  const second = draw(0, 0, 3);
  calls[0].reject(new Error('aborted'));
  await first;
  let active = true;
  const released = draw(0, 0, 3, () => active);
  active = false;
  assert.equal(calls.length, 2);
  calls[1].respond(100);
  await Promise.all([second, released]);
  assert.equal(paintings.length, 1);
  assert.equal(closed.length, 1);
  const cached = draw(0, 0, 3);
  layer.stop();
  await cached;
  assert.equal(paintings.length, 1);
});

test('malformed terrain bitmaps close and can be retried', async t => {
  const {draw, calls, closed, paintings} = setup(t);
  const bad = draw(0, 0, 1);
  calls[0].respond(500, 32);
  await assert.rejects(bad, /tile size/);
  assert.equal(closed.length, 1);
  const retry = draw(0, 0, 1);
  calls[1].respond(-100);
  await retry;
  assert.equal(paintings[0][3], 0);
  assert.equal(closed.length, 2);
});

test('ruggedness uses source slopes even at magnified edges and a descriptive legend', async t => {
  const {layer, calls, canvas, paintings} = setup(t);
  const painted = layer.paintRugged(canvas, 3, 8192, 14, () => true);
  calls[0].respond(x => 1 + x * 10);
  await painted;
  assert.equal(calls.length, 1);
  const tile = paintings[0];
  assert.ok(tile[3] > 170);
  assert.equal(tile[3], tile[255 * 4 + 3]);
  assert.match(layer.legend(true), /Flat.*Rolling.*Steep/);
  assert.doesNotMatch(layer.legend(true), /°|degrees/);
  assert.match(layer.legend(false), /Elevation/);
});

test('sea-level pixels stay clear on coastlines in both views', async t => {
  const {draw, layer, canvas, calls, paintings} = setup(t);
  const painted = draw(12, 14, 8);
  calls[0].respond(x => x < 128 ? 0 : 150);
  await painted;
  await layer.paintRugged(canvas, 12, 14, 8, () => true);
  assert.equal(calls.length, 1);
  for (const tile of paintings) {
    assert.equal(tile[127 * 4 + 3], 0);
    assert.ok(tile[128 * 4 + 3] > 0);
  }
});

// ---------- shaded relief ----------
const grid = (n, f) => Float32Array.from({length: n * n}, (_, i) => f(i % n, Math.floor(i / n)));

test('hillshade: flat ground is uniform at sin(altitude)', () => {
  for (const multidirectional of [true, false]) {
    const shade = terrain.hillshade(grid(16, () => 500), 16, 30, {multidirectional});
    for (const s of shade) assert.ok(Math.abs(s - Math.SQRT1_2) < 1e-6);
  }
  const low = terrain.hillshade(grid(4, () => 0), 4, 30, {altitude: 30});
  assert.ok(Math.abs(low[5] - 0.5) < 1e-6);
});

test('hillshade: a slope facing the north-west light is brighter than one facing away', () => {
  // Rows run south and columns east. Rising to the south-east faces north-west.
  const facing = terrain.hillshade(grid(16, (x, y) => (x + y) * 10), 16, 30);
  const away = terrain.hillshade(grid(16, (x, y) => -(x + y) * 10), 16, 30);
  const flat = Math.SQRT1_2;
  assert.ok(facing[8 * 16 + 8] > flat);
  assert.ok(away[8 * 16 + 8] < flat);
  // A west-facing slope sits between: the light is from 315°.
  const west = terrain.hillshade(grid(16, x => x * 10), 16, 30)[8 * 16 + 8];
  assert.ok(away[8 * 16 + 8] < west && west < facing[8 * 16 + 8]);
  // More exaggeration, more contrast; the multidirectional fill keeps shadows above black.
  const strong = terrain.hillshade(grid(16, (x, y) => -(x + y) * 10), 16, 30, {exaggeration: 3});
  assert.ok(strong[8 * 16 + 8] < away[8 * 16 + 8]);
  const cliff = terrain.hillshade(grid(16, (x, y) => -(x + y) * 1000), 16, 30);
  const single = terrain.hillshade(grid(16, (x, y) => -(x + y) * 1000), 16, 30, {multidirectional: false});
  assert.equal(single[8 * 16 + 8], 0);
  assert.ok(cliff[8 * 16 + 8] >= 0);
});

test('hillshade: edges, tiny grids, missing heights and Mercator rows stay finite and in range', () => {
  const bumpy = grid(8, (x, y) => Math.sin(x) * 300 + Math.cos(y * 2) * 200);
  bumpy[0] = NaN;
  bumpy[63] = Infinity;
  for (const shade of [terrain.hillshade(bumpy, 8, row => 20 + row), terrain.hillshade(grid(2, x => x * 50), 2, 10)]) {
    for (const s of shade) assert.ok(Number.isFinite(s) && s >= 0 && s <= 1, String(s));
  }
  // Edge pixels use one-sided differences, so a ramp keeps the same shade there.
  const ramp = terrain.hillshade(grid(8, x => x * 20), 8, 30);
  assert.ok(Math.abs(ramp[0] - ramp[3]) < 1e-6 && Math.abs(ramp[7] - ramp[3]) < 1e-6);
  const tile = terrain.tileHillshade(grid(256, x => x), 3, 2);
  assert.equal(tile.length, 256 * 256);
  assert.throws(() => terrain.hillshade(new Float32Array(9), 4, 30), RangeError);
  assert.throws(() => terrain.hillshade(grid(4, () => 0), 4, 0), RangeError);
  assert.throws(() => terrain.tileHillshade(grid(256, () => 0), 2, 4), RangeError);
});

test('relief exaggeration eases off as you zoom in', () => {
  const values = [2, 6, 9, 12, 15].map(terrain.reliefExaggeration);
  for (let i = 1; i < values.length; i++) assert.ok(values[i] <= values[i - 1]);
  assert.ok(values[0] <= 10 && values.at(-1) >= 1);
});

test('relief colours: clear sea, soft tint, darker and more opaque in shadow', () => {
  const flat = Math.SQRT1_2;
  assert.deepEqual(terrain.reliefColour(0, flat), [0, 0, 0, 0]);
  assert.deepEqual(terrain.reliefColour(-40, 0.2), [0, 0, 0, 0]);
  assert.deepEqual(terrain.reliefColour(NaN, 0.5), [0, 0, 0, 0]);
  const plain = terrain.reliefColour(100, flat), shadow = terrain.reliefColour(100, 0.1), lit = terrain.reliefColour(100, 1);
  const sum = c => c[0] + c[1] + c[2];
  assert.ok(sum(shadow) < sum(plain) && sum(plain) < sum(lit));
  assert.ok(shadow[3] > plain[3] && lit[3] > plain[3]);
  // Flat lowland is a light, faint, greenish tint that leaves the map below readable.
  assert.ok(plain[1] >= plain[0] && plain[1] >= plain[2] && sum(plain) > 560 && plain[3] < 128);
  // Higher ground turns brown, then white.
  const hill = terrain.reliefColour(1500, flat), peak = terrain.reliefColour(5000, flat);
  assert.ok(hill[0] > hill[1] && sum(peak) > sum(hill));
  for (const h of [1, 50, 400, 1200, 2600, 4000, 9000]) {
    for (const s of [0, 0.3, flat, 0.9, 1, NaN]) {
      const c = terrain.reliefColour(h, s);
      assert.equal(c.length, 4);
      for (const v of c) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255);
    }
  }
});

test('relief tiles: shaded land, clear sea, cached shade and a legend', async t => {
  const {layer, calls, canvas, paintings} = setup(t);
  const painted = layer.paintRelief(canvas, 12, 14, 8, () => true);
  calls[0].respond(x => x < 128 ? 0 : 200 + x * 20);
  await painted;
  const tile = paintings[0];
  assert.equal(tile[100 * 4 + 3], 0);
  assert.ok(tile[200 * 4 + 3] > 0);
  // Ground rising east faces the western light, brighter than flat ground.
  const flatTile = layer.paintRelief(canvas, 12, 15, 8, () => true);
  calls[1].respond(200);
  await flatTile;
  const sum = (img, i) => img[i * 4] + img[i * 4 + 1] + img[i * 4 + 2];
  assert.ok(sum(tile, 128 * 256 + 200) > sum(paintings[1], 128 * 256 + 200));
  // Repaints reuse the cached source and shade.
  await layer.paintRelief(canvas, 12, 14, 8, () => true);
  assert.equal(calls.length, 2);
  assert.deepEqual(paintings[2], tile);
  assert.match(layer.legend('relief'), /relief/i);
});

test('relief magnifies the source shade and the cache stays within its memory budget', async t => {
  const {layer, calls, canvas, paintings} = setup(t);
  const magnified = layer.paintRelief(canvas, 3, 8192, 14, () => true);
  calls[0].respond(x => 500 + x * 30);
  await magnified;
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /terrarium\/12\/0\/2048.png$/);
  assert.ok(paintings[0][3] > 0);
  // 48 MiB holds 153 tiles with relief shade (320 KiB each); older ones go first.
  for (let x = 1; x <= 160; x++) {
    const task = layer.paintRelief(canvas, x, 100, 12, () => true);
    calls.at(-1).respond(300);
    await task;
  }
  const first = layer.paintRelief(canvas, 3, 8192, 14, () => true);
  assert.equal(calls.length, 162);
  calls.at(-1).respond(300);
  await first;
  const recent = layer.paintRelief(canvas, 160, 100, 12, () => true);
  await recent;
  assert.equal(calls.length, 162);
});
