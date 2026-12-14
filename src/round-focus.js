(function (root) {
  'use strict';
  // The round chooser on summaries (1–5, All) and the "your history" line.
  // Uses only our own RoundSet; GeoGuessr's pins and result list stay as they are.

  const finite = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
  const pointsOf = round => [round?.answer, round?.guess].filter(finite).map(p => ({lat: p.lat, lng: p.lng}));

  // Rounds worth choosing: at least one point on the map.
  const choosable = roundSet => (roundSet?.rounds || []).filter(r => pointsOf(r).length);
  // The chooser shows on summaries with more than one round.
  const showChooser = roundSet => !!roundSet && roundSet.current == null && choosable(roundSet).length > 1;

  // n: a round number, or 'all'.
  function focusPoints(roundSet, n) {
    const rounds = n === 'all' ? choosable(roundSet) : choosable(roundSet).filter(r => r.n === n);
    return rounds.flatMap(pointsOf);
  }

  function chooserHtml(roundSet, selected) {
    if (!showChooser(roundSet)) return '';
    const items = choosable(roundSet).map(r => [r.n, String(r.n), `Round ${r.n}`]);
    items.push(['all', 'All', 'All rounds']);
    return `<div class="meridian-layers-rounds" role="group" aria-label="Focus the map on a round">${items.map(([n, text, label]) =>
      `<button type="button" data-round="${n}" aria-pressed="${selected === n}" aria-label="${label}" title="${label}">${text}</button>`).join('')}</div>`;
  }

  // Fit the map to a round's guess and answer, through the page's own map.
  function focus(map, roundSet, n, maps = root.google?.maps) {
    const points = focusPoints(roundSet, n);
    if (!points.length || !map) return false;
    if (points.length === 1 || !maps?.LatLngBounds) {
      map.panTo?.(points[0]);
      if ((map.getZoom?.() ?? 0) < 12) map.setZoom?.(12);
      return true;
    }
    const bounds = new maps.LatLngBounds();
    for (const p of points) bounds.extend(p);
    map.fitBounds(bounds, {top: 70, right: 50, bottom: 70, left: 50});
    return true;
  }

  // "14 of your rounds within 300 km · avg 2,914 · right country 64% · often guessed: BR 6, AR 3"
  function historyText(near, radiusKm = 300) {
    if (!near || !Number.isFinite(near.count)) return '';
    if (near.count === 0) return `None of your rounds within ${radiusKm} km`;
    const n = v => Math.round(v).toLocaleString('en-US');
    const parts = [`${n(near.count)} of your rounds within ${radiusKm} km`];
    if (Number.isFinite(near.avgScore)) parts.push(`avg ${n(near.avgScore)}`);
    if (Number.isFinite(near.rightCountryPct)) parts.push(`right country ${n(near.rightCountryPct)}%`);
    const top = (near.topGuessed || []).filter(t => /^[A-Za-z]{2}(-[A-Za-z0-9]+)?$/.test(String(t?.code)) && Number.isFinite(t.n)).slice(0, 3);
    if (top.length) parts.push('often guessed: ' + top.map(t => `${String(t.code).toUpperCase()} ${t.n}`).join(', '));
    return parts.join(' · ');
  }

  const api = {focusPoints, chooserHtml, focus, historyText, showChooser, choosable};
  root.MeridianRoundFocus = api;
  root.createRoundFocus = () => api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
