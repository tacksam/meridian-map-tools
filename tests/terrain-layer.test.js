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
