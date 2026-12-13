(function (root) {
  'use strict';
  // Pure helpers for Meridian's in-game map layers (map-layers.js): distances,
  // guide links and when layers may show.

  const R = 6371008.8;
  const rad = d => d * Math.PI / 180;

  function distance(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  const pathLength = points => points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0);

  function formatDistance(m) {
    if (!Number.isFinite(m)) return '';
    if (m < 1000) return `${Math.round(m)} m`;
    if (m < 100000) return `${(m / 1000).toFixed(1)} km`;
    return `${Math.round(m / 1000).toLocaleString('en-US')} km`;
  }

  // ---------- when layers may show ----------
  // Never while a round is played. Duels only on the final summary (between
  // rounds of a duel is still play). Otherwise round results and summaries.
  // page.guessing is read last: in the page it costs a layout check, so it's skipped when the path or
  // the result screen already say no.
  function layersAllowed(pathname, page) {
    const parts = String(pathname || '/').split('/').filter(Boolean);
    if (/^[a-z]{2}$/i.test(parts[0] ?? '')) parts.shift();
    if (parts[0] === 'multiplayer') parts.shift();
    const duel = ['duels', 'duel', 'team-duels', 'battle-royale', 'live-challenge'].includes(parts[0]);
    const summary = parts[parts.length - 1] === 'summary';
    let shown;
    if (duel) shown = summary;
    else if (parts[0] === 'results' || (summary && ['game', 'challenge'].includes(parts[0]))) shown = true;
    else shown = ['game', 'challenge'].includes(parts[0]) && Boolean(page.roundResult || page.gameEnd);
    return shown && !page.guessing;
  }


  // Plonkit's country guides (plonkit.net/<slug>), by GeoGuessr country code. From plonkit.net/api/guides,
  // December 2026. Alaska, Hawaii, the Azores and Madeira have guides of their own, picked by region.
  const PLONKIT = {
    AD: 'andorra', AE: 'united-arab-emirates', AL: 'albania', AQ: 'antarctica', AR: 'argentina', AS: 'american-samoa',
    AT: 'austria', AU: 'australia', BD: 'bangladesh', BE: 'belgium', BG: 'bulgaria', BM: 'bermuda',
    BO: 'bolivia', BR: 'brazil', BT: 'bhutan', BW: 'botswana', BY: 'belarus', CA: 'canada',
    CC: 'cocos-islands', CH: 'switzerland', CL: 'chile', CN: 'china', CO: 'colombia', CR: 'costa-rica',
    CW: 'curacao', CX: 'christmas-island', CY: 'cyprus', CZ: 'czechia', DE: 'germany', DK: 'denmark',
    DO: 'dominican-republic', EC: 'ecuador', EE: 'estonia', EG: 'egypt', ES: 'spain', FI: 'finland',
    FK: 'falkland-islands', FO: 'faroe-islands', FR: 'france', GB: 'united-kingdom', GH: 'ghana', GI: 'gibraltar',
    GL: 'greenland', GR: 'greece', GS: 'south-georgia-sandwich-islands', GT: 'guatemala', GU: 'guam', HK: 'hong-kong',
    HR: 'croatia', HU: 'hungary', ID: 'indonesia', IE: 'ireland', IL: 'israel-west-bank', IM: 'isle-of-man',
    IN: 'india', IO: 'british-indian-ocean-territory', IQ: 'iraq', IS: 'iceland', IT: 'italy', JE: 'jersey',
    JO: 'jordan', JP: 'japan', KE: 'kenya', KG: 'kyrgyzstan', KH: 'cambodia', KR: 'south-korea',
    KZ: 'kazakhstan', LA: 'laos', LB: 'lebanon', LI: 'liechtenstein', LK: 'sri-lanka', LS: 'lesotho',
    LT: 'lithuania', LU: 'luxembourg', LV: 'latvia', MC: 'monaco', ME: 'montenegro', MG: 'madagascar',
    MK: 'north-macedonia', ML: 'mali', MN: 'mongolia', MO: 'macau', MP: 'northern-mariana-islands', MQ: 'martinique',
    MT: 'malta', MX: 'mexico', MY: 'malaysia', NA: 'namibia', NG: 'nigeria', NL: 'netherlands',
    NO: 'norway', NP: 'nepal', NZ: 'new-zealand', OM: 'oman', PA: 'panama', PE: 'peru',
    PH: 'philippines', PK: 'pakistan', PL: 'poland', PM: 'saint-pierre-and-miquelon', PN: 'pitcairn-islands', PR: 'puerto-rico',
    PS: 'israel-west-bank', PT: 'portugal', 'PT-AZ': 'azores', 'PT-MA': 'madeira', QA: 'qatar', RE: 'reunion',
    RO: 'romania', RS: 'serbia', RU: 'russia', RW: 'rwanda', SE: 'sweden', SG: 'singapore',
    SI: 'slovenia', SJ: 'svalbard', SK: 'slovakia', SM: 'san-marino', SN: 'senegal', ST: 'sao-tome-and-principe',
    SZ: 'eswatini', TH: 'thailand', TN: 'tunisia', TR: 'turkey', TW: 'taiwan', TZ: 'tanzania',
    UA: 'ukraine', UG: 'uganda', UM: 'us-minor-outlying-islands', 'UM-MQ': 'us-minor-outlying-islands', US: 'united-states', 'US-AK': 'alaska',
    'US-HI': 'hawaii', UY: 'uruguay', VI: 'us-virgin-islands', VN: 'vietnam', VU: 'vanuatu', ZA: 'south-africa'
  };
  const PLONKIT_REGIONS = [['US', /alaska/i, 'US-AK', 'Alaska'], ['US', /hawai/i, 'US-HI', 'Hawaii'], ['PT', /a[cç]ores|azores/i, 'PT-AZ', 'the Azores'], ['PT', /madeira/i, 'PT-MA', 'Madeira']];
  // The Plonkit guide for a round's country: {url, guide, place?} (guide false: no guide, the link is the guide
  // list; place: the region with its own guide).
  function plonkitLink(code, region = '') {
    const cc = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) return null;
    const special = PLONKIT_REGIONS.find(([c, re]) => c === cc && re.test(String(region || '')));
    const slug = PLONKIT[special ? special[2] : cc];
    return slug ? {url: `https://www.plonkit.net/${slug}`, guide: true, ...(special ? {place: special[3]} : {})} : {url: 'https://www.plonkit.net/guide', guide: false};
  }
  // The terrain button cycles: off, elevation, ruggedness, off.
  function nextTerrain(prefs) {
    if (prefs.elevation) return {elevation: false, rugged: true};
    if (prefs.rugged) return {elevation: false, rugged: false};
    return {elevation: true, rugged: false};
  }

  const terrain = root.MeridianTerrain || require('../packages/terrain');
  const api = {...terrain, distance, pathLength, formatDistance, layersAllowed, plonkitLink, nextTerrain};
  root.MeridianMapLayersCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
