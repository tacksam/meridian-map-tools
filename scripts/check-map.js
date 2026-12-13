'use strict';
// Exercise the real bundle on a generated, offline result screen. The only
// substitutes are the location, userscript manager, map SDK and page responses.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFileSync} = require('node:child_process');
const build = require('./build');

const page = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>
body { margin:0; color:#17382e; background:#f5f4ed; font:16px system-ui }
header { height:68px; display:flex; align-items:center; justify-content:space-between; padding:0 24px }
small { text-transform:uppercase; font: bold 12px monospace; letter-spacing:.11em }
#map { position:relative; height:calc(100vh - 68px); overflow:hidden; background:#f3eedd }
#tiles { display:grid; grid-template-columns:repeat(4,256px); position:absolute }
#roads { position:absolute; width:1024px; height:512px; font:500 15px system-ui }
#towns { fill:#26372e; paint-order:stroke; stroke:#fffbe6; stroke-width:4; stroke-linejoin:round }
@media(max-width:600px){header {padding:0 10px} small {font-size:10px}}
</style>
<header data-qa="perform-guess"><strong>Meridian Map Tools</strong><small>Synthetic result</small></header>
<div id="map">
<div id="tiles"></div>
<svg id="roads" viewBox="0 0 1024 512" xmlns="http://www.w3.org/2000/svg">
  <path d="M470 -10 Q456 60 509 100 T569 205 Q617 246 603 290 T509 392 Q430 398 451 540"
    stroke="#6bacca" fill="none" stroke-width="8"/>
  <defs>
    <path id="highway" d="M-20 440 L260 419 Q293 416 326 377 L406 326 Q432 285 495 285 L671 273
      Q694 273 724 298 L823 311 Q860 315 900 264 L1040 205 M406 326 L410 250 L383 150 L439 102 L460 -5
      M823 311 L825 342 Q825 363 890 405 L926 520"/>
  </defs>
  <g stroke="#fff9ee" fill="none" stroke-width="2">
    <path d="M30 0L45 80L274 85L335 111L383 150L404 189L475 180L495 285L530 345L671 273L687 151L645 134L590 25L619 0
      M90 520L122 420L48 260L89 172L274 85 M265 522L326 377L380 441L502 478L530 345L710 486L730 520
      M724 298L769 207L900 264 M846 0L852 74L769 207L760 184L687 151 M852 74L965 118L1015 95
      M850 520L890 405L1024 371 M589 25L467 33L439 102L495 134L475 180"/>
    <use href="#highway" stroke="#af883e" stroke-width="6"/>
    <use href="#highway" stroke-width="4"/>
  </g>
  <g id="towns">
    <text x="400" y="126">Cedar Hill</text><text x="707" y="144">Saddle Creek</text>
    <text x="370" y="365">Wattle Flat</text><text x="838" y="337">Glenvale</text>
    <text x="644" y="458">East Ridge</text><text x="216" y="454">Red Bank</text>
  </g>
  <path d="M513 234L795 379" stroke="#29324b" stroke-dasharray="6 5" stroke-width="3"/>
  <g stroke="#fff" stroke-width="4">
    <circle cx="513" cy="234" r="13" fill="#00765c"/><circle cx="795" cy="379" r="13" fill="#763889"/>
  </g>
  <g fill="#203634">
    <rect x="474" y="178" width="78" height="31" rx="8"/><rect x="746" y="403" width="98" height="31" rx="8"/>
  </g>
  <g text-anchor="middle" fill="#fff" font-weight="600" font-size="14">
    <text x="513" y="199">Answer</text><text x="795" y="424">Your guess</text>
  </g>
</svg></div>`;

function fixture() {
  localStorage.removeItem("meridianPublicLayers");
  const tiles = document.getElementById('tiles');
  const overlays = [];
  class ResultMap {
    getDiv() { return document.getElementById('map'); }
    get() {}
    setOptions() {}
    addListener() { return {remove() {}}; }
    overlayMapTypes = {
      getLength: () => overlays.length,
      getAt: i => overlays[i],
      removeAt(i) {
        overlays.splice(i, 1);
        tiles.replaceChildren();
      },
      push(type) {
        overlays.push(type);
        tiles.dataset.layer = type.name;
        for (let y = 0; y < 2; y++) {
          for (let x = 0; x < 4; x++) tiles.append(type.getTile({x, y: y + 512}, 10, document));
        }
      }
    };
  }
  window.google = {maps: {Map: ResultMap, ControlPosition: {}, Size: class {}}};

  // The fake response supplies decoded Terrarium pixels as an image source.
  // This avoids racing asynchronous PNG compression against Chrome virtual time.
  // Real createImageBitmap, slope calculations and canvas painting still run.
  window.fetch = async url => {
    if (url === '/api/v3/games/example') {
      return Response.json({player: {guesses: [{}]}, rounds: [{countryCode: 'au'}]});
    }
    const match = url.match(/terrarium\/10\/(\d+)\/(\d+)\.png$/);
    if (!match) throw new Error('Unexpected request in fixture');
    const ctx = new OffscreenCanvas(256, 256).getContext('2d');
    const img = ctx.createImageData(256, 256);
    for (let i = 0; i < 256 * 256; i++) {
      const x = Number(match[1]) * 256 + i % 256;
      const y = (Number(match[2]) - 512) * 256 + Math.floor(i / 256);
      const ridge = x + 0.58*y + 30*Math.sin(y/38) + 10*Math.cos(x/16 + y/8);
      const h = 70 + 1780*Math.exp(-(((ridge - 878)/126)**2))
        + 625*Math.exp(-(((ridge - 398)/135)**2)) + 40*Math.sin(x/37 + y/23);
      img.data.set([128 + Math.floor(h/256), Math.floor(h)%256, 0, 255], i*4);
    }
    ctx.putImageData(img, 0, 0);
    return {ok: true, blob: async () => ctx.canvas};
  };
}

async function check() {
  const find = selector => document.querySelector(selector);
  const expect = (condition, message) => { if (!condition) throw new Error(message); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(fn, message) {
    for (let i = 0; i < 120; i++) {
      if (fn()) return;
      await sleep(20);
    }
    throw new Error(message);
  }
  const toggle = key => find('[data-toggle="' + key + '"]').click();
  const header = find('header');
  const tiles = find('#tiles');
  const panel = () => find('.meridian-layers');
  const map = new google.maps.Map();
  await sleep(400);
  expect(!panel(), 'controls during play');
  await fetch('/api/v3/games/example', {method: 'POST'});
  header.dataset.qa = 'result-view-top';
  await until(() => find('a[href="https://www.plonkit.net/australia"]'), 'answer guide missing');
  toggle('terrain');
  const pixel = canvas => canvas.getContext('2d').getImageData(128, 128, 1, 1).data;
  await until(() => tiles.children.length === 8 && [...tiles.children].every(c => pixel(c)[3]), 'elevation paint');
  expect(tiles.dataset.layer === 'meridian-elevation', 'wrong first layer');
  toggle('terrain');
  expect(tiles.dataset.layer === 'meridian-rugged', 'missing ruggedness');
  await until(() => [...tiles.children].some(c => pixel(c)[3]), 'slope paint');
  toggle('terrain');
  expect(!tiles.children.length, 'terrain stayed on');
  // Simulate Better Breakdown mounting after our toolbar, then leaving.
  const buttons = ['sv-coverage-toggle', 'map-type-toggle', 'path-focus'].map((id, i) => {
    const button = document.createElement('button');
    button.id = id;
    button.style.cssText = 'position:absolute;top:16px;width:36px;height:36px;left:' + (16 + 44*i) + 'px';
    map.getDiv().append(button);
    return button;
  });
  const right = buttons.at(-1).getBoundingClientRect().right;
  const bottom = buttons[0].getBoundingClientRect().bottom;
  const beside = map.getDiv().clientWidth >= right + 16 + 268;
  toggle('settings');
  await until(() => {
    const rect = panel().getBoundingClientRect();
    return beside ? rect.left >= right : rect.top >= bottom;
  }, 'Better Breakdown overlap');
  expect(panel().getBoundingClientRect().right <= map.getDiv().getBoundingClientRect().right, 'toolbar overflow');
  buttons.forEach(button => button.remove());
  await until(() => panel().style.left === '16px' && panel().style.top === '16px', 'toolbar did not return');
  function select(selector, value) {
    const field = find(selector);
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event('change', {bubbles:true}));
    expect(find(selector).value === value && find(selector) === document.activeElement, 'setting or focus lost');
  }
  select('[data-units]', 'imperial');
  select('[data-opacity]', '50');
  toggle('terrain');
  expect(tiles.firstChild.style.opacity === '0.5', 'terrain opacity');
  const terrainFeature = () => find('[data-feature="terrain"]');
  terrainFeature().click();
  expect(!find('[data-toggle="terrain"]') && !terrainFeature().checked && !tiles.children.length &&
    find('[data-opacity]').disabled, 'hiding terrain must retire active tiles and disable opacity');
  terrainFeature().click();
  expect(find('[data-toggle="terrain"]') && terrainFeature().checked && !tiles.children.length &&
    !find('[data-opacity]').disabled, 'restoring terrain must leave the layer off');
  toggle('terrain');
  find('[data-opacity]').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
  expect(!find('[data-units]') && document.activeElement.dataset.toggle === 'settings', 'dismiss settings');
  toggle('ruler');
  find('[data-toggle="settings"]').click();
  find('[data-feature="ruler"]').click();
  expect(!document.documentElement.dataset.meridianTool && find('[data-units]').disabled, 'ruler still active');
  find('[data-feature="ruler"]').click();
  expect(!find('[data-units]').disabled, 'ruler units unavailable');
  find('[data-feature="plonkit"]').click();
  expect(!panel().querySelector('a'), 'guide still visible');
  find('[data-feature="plonkit"]').click();
  expect(panel().querySelector('a'), 'confirmed guide missing');
  toggle('ruler');
  header.dataset.qa = 'perform-guess';
  await sleep(0);
  expect(!panel() && !tiles.children.length && !document.documentElement.dataset.meridianTool, 'cleanup on return to play');

  await fetch('/api/v3/games/example', {method: 'POST'});
  header.dataset.qa = 'result-view-top';
  await until(() => find('[data-toggle="settings"]'), 'second result');
  toggle('settings');
  expect(find('[data-units]').value === 'imperial', 'lost units');
  find('[data-reset]').click();
  expect(!tiles.children.length && find('[data-units]').value === 'metric', 'reset preferences');
  toggle('terrain');
  await until(() => tiles.children.length === 8 && [...tiles.children].every(c => pixel(c)[3]), 'restored tiles');
  if (window.location.hash === '#rugged') {
    toggle('settings');
    toggle('terrain');
    await until(() => [...tiles.children].some(c => pixel(c)[3]), 'rugged preview');
  }
  const bounds = panel().getBoundingClientRect();
  const box = map.getDiv().getBoundingClientRect();
  expect(bounds.right <= box.right && bounds.bottom <= box.bottom && panel().scrollWidth <= panel().clientWidth, 'clipped panel');
  document.body.dataset.test = 'pass';
}

const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-map-'));
try {
  const html = path.join(dir, 'fixture.html');
  fs.writeFileSync(html, page + `<script>(${fixture})();</script>
    <script>(function (unsafeWindow, location) {
      ${build()}
    })(window, new URL('https://example.invalid/game/example'));</script>
    <script>(${check})().catch(err => document.body.dataset.test = 'failed ' + err.message);</script>`);
  for (const size of ['320,350', '1024,580']) {
    const args = ['--headless', '--disable-background-networking', '--no-first-run', '--force-device-scale-factor=1',
      '--user-data-dir=' + path.join(dir, 'profile'), '--window-size=' + size, '--virtual-time-budget=12000'];
    const run = (flag, hash = '') => execFileSync(chrome, [...args, flag, pathToFileURL(html).href + hash],
      {encoding:'utf8', maxBuffer:8 * 1024 * 1024, timeout:30000, stdio:['ignore','pipe','pipe']});
    const result = run('--dump-dom').match(/<body data-test="([^"]+)"/)?.[1];
    if (result !== 'pass') throw new Error('Map UI ' + size + ' ' + (result || 'did not finish'));
    console.log('Map UI passed at ' + size);
    if (process.argv.includes('--screenshot') && size === '1024,580') {
      run('--screenshot=' + path.resolve(__dirname, '../docs/map-tools.png'));
      run('--screenshot=' + path.resolve(__dirname, '../docs/ruggedness.png'), '#rugged');
    }
  }
} finally {
  fs.rmSync(dir, {recursive:true, force:true});
}
