const fs = require('node:fs');
const path = require('node:path');
const {version} = require('../package.json');

const inputs = [
  'packages/terrain/index.js',
  'src/map-layers-core.js', 'src/tips.js', 'src/round-data.js', 'src/camera-probe.js', 'src/results.js', 'src/history-near.js',
  'src/terrain.js', 'src/overlays.js', 'src/map-style.js',
  'src/sv.js', 'src/streetview-panel.js', 'src/pin-peek.js', 'src/round-focus.js', 'src/saved.js', 'src/path.js',
  'src/ruler.js', 'src/map-layers.js'
];
function build() {
  const license = fs.readFileSync(path.join(__dirname, '../LICENSE'), 'utf8');
  const sources = inputs.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
  return `// ==UserScript==
// @name         Meridian Map Tools
// @namespace    meridian-tools/map-tools
// @version      ${version}
// @description  Review terrain, measure distances and open Plonkit guides after a GeoGuessr guess.
// @license      MIT
// @homepageURL  https://github.com/tacksam/meridian-map-tools
// @supportURL   https://github.com/tacksam/meridian-map-tools/issues
// @downloadURL  https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js
// @updateURL    https://github.com/tacksam/meridian-map-tools/releases/latest/download/meridian-map-tools.user.js
// @match        https://www.geoguessr.com/*
// @run-at       document-start
// @noframes
// @grant        unsafeWindow
// ==/UserScript==

/*
${license}*/
(function (window, globalThis, module) {
"use strict";
if (window.top !== window) return;
const MERIDIAN_TERRAIN_SOURCE = ${JSON.stringify(sources[0])};
${sources.join('\n')}
})(unsafeWindow, {});
`;
}

module.exports = build;
module.exports.inputs = inputs;
if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, '../userscript/meridian-map-tools.user.js'), build());
}
